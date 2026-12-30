import {
  buildPlaceOrderTx,
  clampToPriceBand,
  computeSpreadBps,
  fundingRateToAnnualPct,
  isMarketTradable,
  notionalUsdToSizeRaw,
  priceToNumber,
  sizeToNumber,
  type Market,
  type OracleHistoryPoint,
  type OrderSide,
  type Position,
} from "../../shared/parcl-v4.ts";

export interface MomentumConfig {
  fastDays: number;
  slowDays: number;
  smaDays: number;
  entryThresholdBps: number; // e.g. 40 bps = 0.40%
  exitThresholdBps: number; // e.g. 10 bps = 0.10%
  maxSpreadBps: number; // e.g. 300 bps = 3.00%
  maxAdverseFundingAnnualPct: number; // e.g. 50% annualized
  maxPositions: number;
  notionalPerPositionUsd: number;
  leverage?: number;
  orderMode: "market" | "limit";
  maxSlippageBps: number;
}

export const DEFAULT_MOMENTUM_CONFIG: MomentumConfig = {
  fastDays: 14,
  slowDays: 30,
  smaDays: 20,
  entryThresholdBps: 40,
  exitThresholdBps: 10,
  maxSpreadBps: 300,
  maxAdverseFundingAnnualPct: 50,
  maxPositions: 3,
  notionalPerPositionUsd: 100,
  leverage: 2,
  orderMode: "limit",
  maxSlippageBps: 200,
};

export type SignalDirection = "Long" | "Short" | "Flat";

export interface MarketSignal {
  market: Market;
  oracleUsd: number;
  historyPoints: number;
  fastRocBps: number | null;
  slowRocBps: number | null;
  smaUsd: number | null;
  compositeScoreBps: number | null;
  spreadBps: number | null;
  annualFundingPct: number;
  signal: SignalDirection;
  eligible: boolean;
  reason: string;
}

export interface PlannedOrder {
  marketId: number;
  marketName: string;
  action: "OPEN" | "CLOSE" | "FLIP";
  side: OrderSide;
  sizeRaw: bigint;
  priceRaw: bigint;
  reduceOnly: boolean;
  transaction: Record<string, unknown>;
  note: string;
}

/**
 * Evaluate dual-horizon (14d / 30d ROC) + 20d SMA trend signal for a Real Estate market,
 * gated by fail-closed oracle health, orderbook spread, and adverse funding carry.
 */
export function evaluateMarketMomentum(
  market: Market,
  history: OracleHistoryPoint[],
  cfg: MomentumConfig,
): MarketSignal {
  const sorted = [...history].sort((a, b) => a.time - b.time);
  const oracleUsd = priceToNumber(market.oraclePrice);
  const spreadBps = computeSpreadBps(market);
  const annualFundingPct = fundingRateToAnnualPct(market.fundingRate);

  if (!isMarketTradable(market)) {
    return {
      market,
      oracleUsd,
      historyPoints: sorted.length,
      fastRocBps: null,
      slowRocBps: null,
      smaUsd: null,
      compositeScoreBps: null,
      spreadBps,
      annualFundingPct,
      signal: "Flat",
      eligible: false,
      reason: `Blocked: status=${market.status}, oracleStatus=${market.oracleStatus}`,
    };
  }

  const minNeeded = Math.max(cfg.fastDays, cfg.slowDays, cfg.smaDays) + 1;
  if (sorted.length < minNeeded) {
    return {
      market,
      oracleUsd,
      historyPoints: sorted.length,
      fastRocBps: null,
      slowRocBps: null,
      smaUsd: null,
      compositeScoreBps: null,
      spreadBps,
      annualFundingPct,
      signal: "Flat",
      eligible: false,
      reason: `Insufficient oracle history (${sorted.length}/${minNeeded} days)`,
    };
  }

  const prices = sorted.map((p) => priceToNumber(p.price));
  const latest = prices[prices.length - 1]!;
  const fastRef = prices[prices.length - 1 - cfg.fastDays]!;
  const slowRef = prices[prices.length - 1 - cfg.slowDays]!;
  const fastRocBps = ((latest - fastRef) / fastRef) * 10_000;
  const slowRocBps = ((latest - slowRef) / slowRef) * 10_000;

  const smaSlice = prices.slice(prices.length - cfg.smaDays);
  const smaUsd = smaSlice.reduce((sum, v) => sum + v, 0) / smaSlice.length;
  const compositeScoreBps = 0.6 * fastRocBps + 0.4 * slowRocBps;

  let signal: SignalDirection = "Flat";
  let reason = "Neutral (within threshold)";

  if (
    fastRocBps >= cfg.entryThresholdBps &&
    slowRocBps >= cfg.entryThresholdBps &&
    latest > smaUsd
  ) {
    signal = "Long";
    reason = `Upward momentum (fast +${fastRocBps.toFixed(0)}bps, slow +${slowRocBps.toFixed(0)}bps, >SMA${cfg.smaDays})`;
  } else if (
    fastRocBps <= -cfg.entryThresholdBps &&
    slowRocBps <= -cfg.entryThresholdBps &&
    latest < smaUsd
  ) {
    signal = "Short";
    reason = `Downward momentum (fast ${fastRocBps.toFixed(0)}bps, slow ${slowRocBps.toFixed(0)}bps, <SMA${cfg.smaDays})`;
  }

  if (signal !== "Flat") {
    if (spreadBps === null) {
      return {
        market,
        oracleUsd,
        historyPoints: sorted.length,
        fastRocBps,
        slowRocBps,
        smaUsd,
        compositeScoreBps,
        spreadBps,
        annualFundingPct,
        signal: "Flat",
        eligible: false,
        reason: `Skipped ${signal}: missing bid/ask liquidity`,
      };
    }
    if (spreadBps > cfg.maxSpreadBps) {
      return {
        market,
        oracleUsd,
        historyPoints: sorted.length,
        fastRocBps,
        slowRocBps,
        smaUsd,
        compositeScoreBps,
        spreadBps,
        annualFundingPct,
        signal: "Flat",
        eligible: false,
        reason: `Skipped ${signal}: spread ${spreadBps.toFixed(0)}bps > max ${cfg.maxSpreadBps}bps`,
      };
    }
  }

  if (signal === "Long" && annualFundingPct > cfg.maxAdverseFundingAnnualPct) {
    return {
      market,
      oracleUsd,
      historyPoints: sorted.length,
      fastRocBps,
      slowRocBps,
      smaUsd,
      compositeScoreBps,
      spreadBps,
      annualFundingPct,
      signal: "Flat",
      eligible: false,
      reason: `Skipped Long: adverse funding +${annualFundingPct.toFixed(1)}%/yr`,
    };
  }

  if (signal === "Short" && annualFundingPct < -cfg.maxAdverseFundingAnnualPct) {
    return {
      market,
      oracleUsd,
      historyPoints: sorted.length,
      fastRocBps,
      slowRocBps,
      smaUsd,
      compositeScoreBps,
      spreadBps,
      annualFundingPct,
      signal: "Flat",
      eligible: false,
      reason: `Skipped Short: adverse funding ${annualFundingPct.toFixed(1)}%/yr`,
    };
  }

  return {
    market,
    oracleUsd,
    historyPoints: sorted.length,
    fastRocBps,
    slowRocBps,
    smaUsd,
    compositeScoreBps,
    spreadBps,
    annualFundingPct,
    signal,
    eligible: true,
    reason,
  };
}

/**
 * Convert ranked market signals and current open positions into exact Parcl V4 orders.
 */
export function planRebalanceOrders(
  signals: MarketSignal[],
  currentPositions: Position[],
  accountId: number,
  cfg: MomentumConfig,
): PlannedOrder[] {
  const orders: PlannedOrder[] = [];
  const posByMarket = new Map<number, Position>(
    currentPositions.map((p) => [p.marketId, p]),
  );

  const topTargets = signals
    .filter((s) => s.eligible && s.signal !== "Flat" && s.compositeScoreBps !== null)
    .sort(
      (a, b) =>
        Math.abs(b.compositeScoreBps ?? 0) - Math.abs(a.compositeScoreBps ?? 0),
    )
    .slice(0, cfg.maxPositions);

  const targetByMarket = new Map<number, MarketSignal>(
    topTargets.map((s) => [s.market.marketId, s]),
  );

  // 1. Reduce-only close positions whose signal went flat, flipped, or fell below exit threshold
  for (const pos of currentPositions) {
    const sizeRaw = BigInt(pos.size);
    if (sizeRaw <= 0n) continue;
    const sig = signals.find((s) => s.market.marketId === pos.marketId);
    if (!sig) continue;
    const target = targetByMarket.get(pos.marketId);
    const shouldClose =
      !target ||
      target.signal !== pos.side ||
      (sig.compositeScoreBps !== null &&
        Math.abs(sig.compositeScoreBps) < cfg.exitThresholdBps);

    if (shouldClose) {
      const closeSide: OrderSide = pos.side === "Long" ? "Short" : "Long";
      const tx = buildPlaceOrderTx({
        accountId,
        market: sig.market,
        side: closeSide,
        orderType: "Market",
        priceRaw: 0n,
        sizeRaw,
        reduceOnly: true,
        postOnly: false,
        timeInForce: "IOC",
        maxSlippageBps: cfg.maxSlippageBps,
      });
      orders.push({
        marketId: pos.marketId,
        marketName: sig.market.name,
        action: target && target.signal !== pos.side ? "FLIP" : "CLOSE",
        side: closeSide,
        sizeRaw,
        priceRaw: 0n,
        reduceOnly: true,
        transaction: tx,
        note: `Reduce-only close existing ${pos.side} (${sizeToNumber(sizeRaw).toFixed(4)} units)`,
      });
    }
  }

  // 2. Open new positions for top-ranked signals not currently held in the same direction
  for (const target of topTargets) {
    const existing = posByMarket.get(target.market.marketId);
    if (existing && existing.side === target.signal && BigInt(existing.size) > 0n) {
      continue;
    }

    const m = target.market;
    const oracleRaw = BigInt(m.oraclePrice);
    const tickSize = BigInt(m.tickSize);
    const side = target.signal as OrderSide;

    const currentOi =
      side === "Long" ? BigInt(m.openInterestLong) : BigInt(m.openInterestShort);
    const maxOi = BigInt(m.maxOpenInterest);
    const oiHeadroom = maxOi > currentOi ? maxOi - currentOi : 0n;
    if (oiHeadroom <= 0n) continue;

    let priceRaw = 0n;
    let orderType: "Limit" | "Market" = "Market";
    let postOnly = false;
    let tif: "GTC" | "IOC" = "IOC";

    if (cfg.orderMode === "limit") {
      const rawRef =
        side === "Long"
          ? BigInt(m.bestBid ?? m.oraclePrice)
          : BigInt(m.bestAsk ?? m.oraclePrice);
      priceRaw = clampToPriceBand(
        rawRef,
        oracleRaw,
        m.priceBandBps,
        tickSize,
        side === "Long" ? "down" : "up",
      );
      orderType = "Limit";
      postOnly = true;
      tif = "GTC";
    }

    const refPriceForSize = priceRaw > 0n ? priceRaw : oracleRaw;
    let sizeRaw = notionalUsdToSizeRaw(cfg.notionalPerPositionUsd, refPriceForSize);
    if (sizeRaw > oiHeadroom) sizeRaw = oiHeadroom;
    if (sizeRaw <= 0n) continue;

    const tx = buildPlaceOrderTx({
      accountId,
      market: m,
      side,
      orderType,
      priceRaw,
      sizeRaw,
      reduceOnly: false,
      postOnly,
      timeInForce: tif,
      maxSlippageBps: orderType === "Market" ? cfg.maxSlippageBps : undefined,
      leverage: cfg.leverage,
    });

    orders.push({
      marketId: m.marketId,
      marketName: m.name,
      action: "OPEN",
      side,
      sizeRaw,
      priceRaw,
      reduceOnly: false,
      transaction: tx,
      note:
        orderType === "Limit"
          ? `Post-only ${side} limit @ $${priceToNumber(priceRaw).toFixed(2)} (~$${cfg.notionalPerPositionUsd.toFixed(0)} notional)`
          : `Market ${side} IOC (~$${cfg.notionalPerPositionUsd.toFixed(0)} notional)`,
    });
  }

  return orders;
}
