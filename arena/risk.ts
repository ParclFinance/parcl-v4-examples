import {
  clampToPriceBand,
  isMarketTradable,
  notionalUsdToSizeRaw,
  numberToPriceRaw,
  numberToSizeRaw,
  priceToNumber,
  type Market,
} from "../shared/parcl-v4.ts";
import {
  ARENA_HOUSING_MARKETS,
  type AccountPortfolioSnapshot,
  type AgentDecision,
  type ArenaHousingMarket,
  type ArenaRiskLimits,
  type HousingMarketSnapshot,
  type PlannedOrder,
  type RiskCheckResult,
} from "./types.ts";

const ALLOWED_MARKETS = new Set<string>(ARENA_HOUSING_MARKETS);

export const DEFAULT_ARENA_RISK_LIMITS: ArenaRiskLimits = {
  maxGrossLeverage: 3.0,
  maxMarketNotionalPct: 0.75,
  maxMarketNotionalUsd: 750,
  maxSpreadBps: 150,
  minTradeUsd: 25,
  maxSlippageBps: 75,
  postOnly: false,
};

/**
 * Deterministic pre-trade risk gate enforced in code before any order is signed.
 * Protects agent accounts from hallucinated tickers, stale oracles, wide spreads,
 * dust churn, and excessive leverage.
 */
export function evaluateDecisionRisk(params: {
  decision: AgentDecision;
  portfolio: AccountPortfolioSnapshot;
  snapshots: Map<ArenaHousingMarket, HousingMarketSnapshot>;
  rawMarkets: Map<ArenaHousingMarket, Market>;
  limits: ArenaRiskLimits;
}): RiskCheckResult {
  const { decision, portfolio, snapshots, rawMarkets, limits } = params;
  const planned: PlannedOrder[] = [];
  const rejected: RiskCheckResult["rejected"] = [];

  const equityUsd = Math.max(0, portfolio.equityUsd);
  const maxTotalNotionalUsd = equityUsd * limits.maxGrossLeverage;
  const maxPerMarketUsd = Math.min(
    limits.maxMarketNotionalUsd,
    equityUsd * limits.maxMarketNotionalPct,
  );

  // Track projected notional per city as we validate actions in order
  const posByCity = new Map(portfolio.positions.map((p) => [p.market, p]));
  let projectedGrossNotionalUsd = portfolio.grossNotionalUsd;
  const seenCities = new Set<string>();

  for (const act of decision.actions ?? []) {
    if (act.action === "HOLD") continue;

    if (!ALLOWED_MARKETS.has(act.market)) {
      rejected.push({
        market: act.market,
        action: act.action,
        reason: "Market not in 8-city U.S. housing whitelist",
      });
      continue;
    }

    const city = act.market as ArenaHousingMarket;
    if (seenCities.has(city)) {
      rejected.push({
        market: city,
        action: act.action,
        reason: "Duplicate action for same city in single tick",
      });
      continue;
    }
    seenCities.add(city);

    const snap = snapshots.get(city);
    const rawMarket = rawMarkets.get(city);
    if (!snap || !rawMarket) {
      rejected.push({ market: city, action: act.action, reason: "Market data unavailable" });
      continue;
    }

    if (!isMarketTradable(rawMarket)) {
      rejected.push({
        market: city,
        action: act.action,
        reason: `Fail-closed: status=${rawMarket.status}, oracleStatus=${rawMarket.oracleStatus}`,
      });
      continue;
    }

    const tickSize = BigInt(rawMarket.tickSize);
    const oracleRaw = BigInt(rawMarket.oraclePrice);
    const refPriceUsd = snap.markPriceUsd > 0 ? snap.markPriceUsd : snap.indexPriceUsd;
    if (refPriceUsd <= 0) {
      rejected.push({ market: city, action: act.action, reason: "Invalid reference price" });
      continue;
    }

    const existing = posByCity.get(city);

    // 1. Handle CLOSE (reduce-only)
    if (act.action === "CLOSE") {
      if (!existing || existing.sizeSqft <= 0) {
        rejected.push({ market: city, action: act.action, reason: "No open position to close" });
        continue;
      }
      const closeSide = existing.side === "Long" ? "Short" : "Long";
      const sizeRaw = numberToSizeRaw(existing.sizeSqft);
      const limitPriceRaw = computeOrderPriceRaw({
        rawMarket,
        snap,
        side: closeSide,
        postOnly: limits.postOnly,
        maxSlippageBps: limits.maxSlippageBps,
        tickSize,
        oracleRaw,
      });

      projectedGrossNotionalUsd = Math.max(0, projectedGrossNotionalUsd - existing.notionalUsd);
      planned.push({
        marketId: rawMarket.marketId,
        market: city,
        action: "CLOSE",
        side: closeSide,
        reduceOnly: true,
        notionalUsd: existing.notionalUsd,
        sizeRaw,
        limitPriceRaw,
        orderType: limits.postOnly ? "Limit" : "Market",
        postOnly: limits.postOnly,
        reason: act.reason,
      });
      continue;
    }

    // 2. Handle OPEN_LONG / OPEN_SHORT
    if (snap.spreadBps !== null && snap.spreadBps > limits.maxSpreadBps && !limits.postOnly) {
      rejected.push({
        market: city,
        action: act.action,
        reason: `Spread ${snap.spreadBps.toFixed(1)} bps exceeds max ${limits.maxSpreadBps} bps`,
      });
      continue;
    }

    const desiredSide = act.action === "OPEN_LONG" ? "Long" : "Short";
    const requestedUsd = Number(act.targetNotionalUsd);
    if (!Number.isFinite(requestedUsd) || requestedUsd < limits.minTradeUsd) {
      rejected.push({
        market: city,
        action: act.action,
        reason: `Requested notional $${requestedUsd} below minimum $${limits.minTradeUsd}`,
      });
      continue;
    }

    // Cap target notional to per-market limit and remaining portfolio leverage headroom
    const existingSameSideUsd =
      existing && existing.side === desiredSide ? existing.notionalUsd : 0;
    const existingOppositeUsd =
      existing && existing.side !== desiredSide ? existing.notionalUsd : 0;

    // Require an explicit CLOSE before flipping direction to keep accounting clean
    if (existingOppositeUsd > 0) {
      rejected.push({
        market: city,
        action: act.action,
        reason: `Already holding ${existing?.side} $${existingOppositeUsd.toFixed(0)}; send CLOSE before reversing`,
      });
      continue;
    }

    const perMarketHeadroomUsd = Math.max(0, maxPerMarketUsd - existingSameSideUsd);
    const portfolioHeadroomUsd = Math.max(0, maxTotalNotionalUsd - projectedGrossNotionalUsd);
    const allowedUsd = Math.min(requestedUsd, perMarketHeadroomUsd, portfolioHeadroomUsd);

    if (allowedUsd < limits.minTradeUsd) {
      rejected.push({
        market: city,
        action: act.action,
        reason: `Insufficient risk headroom (allowed $${allowedUsd.toFixed(2)} < min $${limits.minTradeUsd})`,
      });
      continue;
    }

    const limitPriceRaw = computeOrderPriceRaw({
      rawMarket,
      snap,
      side: desiredSide,
      postOnly: limits.postOnly,
      maxSlippageBps: limits.maxSlippageBps,
      tickSize,
      oracleRaw,
    });

    const refPriceRaw =
      limitPriceRaw > 0n ? limitPriceRaw : numberToPriceRaw(refPriceUsd);
    const sizeRaw = notionalUsdToSizeRaw(allowedUsd, refPriceRaw);
    if (sizeRaw <= 0n) {
      rejected.push({ market: city, action: act.action, reason: "Computed contract size <= 0" });
      continue;
    }

    projectedGrossNotionalUsd += allowedUsd;
    planned.push({
      marketId: rawMarket.marketId,
      market: city,
      action: act.action,
      side: desiredSide,
      reduceOnly: false,
      notionalUsd: allowedUsd,
      sizeRaw,
      limitPriceRaw,
      orderType: limits.postOnly ? "Limit" : "Market",
      postOnly: limits.postOnly,
      reason: act.reason,
    });
  }

  return { planned, rejected };
}

function computeOrderPriceRaw(params: {
  rawMarket: Market;
  snap: HousingMarketSnapshot;
  side: "Long" | "Short";
  postOnly: boolean;
  maxSlippageBps: number;
  tickSize: bigint;
  oracleRaw: bigint;
}): bigint {
  const { rawMarket, snap, side, postOnly, maxSlippageBps, tickSize, oracleRaw } = params;
  const bandBps = rawMarket.priceBandBps || 1000;

  if (!postOnly) {
    // Market order uses price=0 on wire, but we compute a reference price for sizing & logging
    const refUsd =
      side === "Long"
        ? (snap.bestAskUsd ?? snap.markPriceUsd) * (1 + maxSlippageBps / 10_000)
        : (snap.bestBidUsd ?? snap.markPriceUsd) * (1 - maxSlippageBps / 10_000);
    return clampToPriceBand(
      numberToPriceRaw(refUsd),
      oracleRaw,
      bandBps,
      tickSize,
      side === "Long" ? "down" : "up",
    );
  }

  // Post-only: rest 1 tick inside best bid/ask without crossing the opposite side
  const bestBidRaw = rawMarket.bestBid ? BigInt(rawMarket.bestBid) : oracleRaw;
  const bestAskRaw = rawMarket.bestAsk ? BigInt(rawMarket.bestAsk) : oracleRaw;
  let targetRaw: bigint;
  if (side === "Long") {
    const candidate = bestBidRaw;
    targetRaw = candidate >= bestAskRaw ? bestAskRaw - tickSize : candidate;
  } else {
    const candidate = bestAskRaw;
    targetRaw = candidate <= bestBidRaw ? bestBidRaw + tickSize : candidate;
  }
  const safeRaw = targetRaw > 0n ? targetRaw : priceToNumber(oracleRaw) > 0 ? oracleRaw : tickSize;
  return clampToPriceBand(
    safeRaw,
    oracleRaw,
    bandBps,
    tickSize,
    side === "Long" ? "down" : "up",
  );
}
