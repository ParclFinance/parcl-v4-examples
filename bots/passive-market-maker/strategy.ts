import {
  buildCancelAllOrdersTx,
  buildCancelOrderTx,
  buildModifyOrderTx,
  buildPlaceOrderTx,
  clampToPriceBand,
  isMarketTradable,
  notionalUsdToSizeRaw,
  priceToNumber,
  roundToTick,
  sizeRawToNotionalUsd,
  sizeToNumber,
  type Market,
  type OpenOrder,
  type OrderSide,
  type Position,
} from "../../shared/parcl-v4.ts";

export type PriceAnchor = "oracle" | "mid" | "blend";

export interface MarketMakerConfig {
  /** Half-spread on each side of fair value in basis points (total quoted spread = 2 * halfSpreadBps). */
  halfSpreadBps: number;
  /** Target USD notional per quoted side (bid and ask each). */
  orderNotionalUsd: number;
  /** Hard net inventory cap in USD notional. Once reached, the bot stops quoting the accumulating side. */
  maxInventoryUsd: number;
  /** Maximum quote shift in bps at 100% of maxInventoryUsd (shifts both bid & ask against inventory). */
  maxInventorySkewBps: number;
  /** Minimum price move in bps before modifying an existing resting order (prevents churn). */
  requoteThresholdBps: number;
  /** Reference price anchor: "oracle", "mid" (book mid), or "blend" (50/50 oracle + book mid). */
  anchor: PriceAnchor;
  /** Optional leverage cap for placed orders. */
  leverage?: number;
}

export const DEFAULT_MM_CONFIG: MarketMakerConfig = {
  halfSpreadBps: 35, // 70 bps total quoted spread
  orderNotionalUsd: 100,
  maxInventoryUsd: 500,
  maxInventorySkewBps: 40,
  requoteThresholdBps: 5,
  anchor: "blend",
  leverage: 3,
};

export interface TwoSidedQuote {
  tradable: boolean;
  reason: string;
  referencePriceRaw: bigint;
  netInventoryUsd: number;
  inventorySkewBps: number;
  bidPriceRaw: bigint | null;
  bidSizeRaw: bigint;
  askPriceRaw: bigint | null;
  askSizeRaw: bigint;
}

export interface QuoteAction {
  kind: "PLACE" | "MODIFY" | "CANCEL" | "CANCEL_ALL" | "KEEP";
  side?: OrderSide;
  orderId?: number;
  priceRaw?: bigint;
  sizeRaw?: bigint;
  transaction: Record<string, unknown> | null;
  note: string;
}

/**
 * Compute reference fair price (8-decimal raw integer) from oracle and/or top-of-book mid.
 */
export function computeReferencePriceRaw(
  market: Pick<Market, "oraclePrice" | "bestBid" | "bestAsk">,
  anchor: PriceAnchor,
): bigint {
  const oracleRaw = BigInt(market.oraclePrice);
  if (anchor === "oracle" || !market.bestBid || !market.bestAsk) {
    return oracleRaw;
  }
  const bestBid = BigInt(market.bestBid);
  const bestAsk = BigInt(market.bestAsk);
  if (bestBid <= 0n || bestAsk <= 0n || bestAsk < bestBid) {
    return oracleRaw;
  }
  const midRaw = (bestBid + bestAsk) / 2n;
  if (anchor === "mid") return midRaw;
  return (oracleRaw + midRaw) / 2n;
}

/**
 * Signed net inventory in USD (+long, -short) at oracle price.
 */
export function computeNetInventoryUsd(
  position: Position | null | undefined,
  oraclePriceRaw: bigint,
): number {
  if (!position) return 0;
  const sizeRaw = BigInt(position.size);
  if (sizeRaw <= 0n) return 0;
  const notional = sizeRawToNotionalUsd(sizeRaw, oraclePriceRaw);
  return position.side === "Long" ? notional : -notional;
}

/**
 * Compute inventory-skewed, tick-aligned, band-clamped, post-only-safe bid and ask quotes.
 * Fails closed when market.status !== "Active" or market.oracleStatus !== "Active".
 */
export function computeTwoSidedQuotes(
  market: Market,
  position: Position | null | undefined,
  cfg: MarketMakerConfig,
): TwoSidedQuote {
  const oracleRaw = BigInt(market.oraclePrice);
  const tickSize = BigInt(market.tickSize);
  const referencePriceRaw = computeReferencePriceRaw(market, cfg.anchor);
  const netInventoryUsd = computeNetInventoryUsd(position, oracleRaw);

  // Fail-closed oracle & market status guard
  if (!isMarketTradable(market)) {
    return {
      tradable: false,
      reason: `Fail-closed halt: status=${market.status}, oracleStatus=${market.oracleStatus}`,
      referencePriceRaw,
      netInventoryUsd,
      inventorySkewBps: 0,
      bidPriceRaw: null,
      bidSizeRaw: 0n,
      askPriceRaw: null,
      askSizeRaw: 0n,
    };
  }

  // Linear inventory skew: positive inventory (Long) lowers both quotes to encourage sells
  const invRatio =
    cfg.maxInventoryUsd > 0
      ? Math.max(-1, Math.min(1, netInventoryUsd / cfg.maxInventoryUsd))
      : 0;
  const inventorySkewBps = invRatio * cfg.maxInventorySkewBps;

  // Apply half-spread and skew to reference price
  // Positive skew (Long) subtracts bps from both bid and ask
  const bidOffsetBps = -cfg.halfSpreadBps - inventorySkewBps;
  const askOffsetBps = cfg.halfSpreadBps - inventorySkewBps;

  const rawBid = BigInt(
    Math.round(Number(referencePriceRaw) * (1 + bidOffsetBps / 10_000)),
  );
  const rawAsk = BigInt(
    Math.round(Number(referencePriceRaw) * (1 + askOffsetBps / 10_000)),
  );

  // Round bid down, ask up, then clamp inside oracle +/- priceBandBps
  let bidPriceRaw: bigint | null = clampToPriceBand(
    rawBid,
    oracleRaw,
    market.priceBandBps,
    tickSize,
    "down",
  );
  let askPriceRaw: bigint | null = clampToPriceBand(
    rawAsk,
    oracleRaw,
    market.priceBandBps,
    tickSize,
    "up",
  );

  // Post-only anti-crossing protection against current top-of-book:
  // Bid must stay strictly below bestAsk; Ask must stay strictly above bestBid.
  if (market.bestAsk) {
    const bestAsk = BigInt(market.bestAsk);
    if (bidPriceRaw >= bestAsk) {
      const stepped = bestAsk - tickSize;
      bidPriceRaw = clampToPriceBand(
        stepped,
        oracleRaw,
        market.priceBandBps,
        tickSize,
        "down",
      );
      if (bidPriceRaw >= bestAsk) {
        bidPriceRaw = null;
      }
    }
  }

  if (market.bestBid) {
    const bestBid = BigInt(market.bestBid);
    if (askPriceRaw <= bestBid) {
      const stepped = bestBid + tickSize;
      askPriceRaw = clampToPriceBand(
        stepped,
        oracleRaw,
        market.priceBandBps,
        tickSize,
        "up",
      );
      if (askPriceRaw <= bestBid) {
        askPriceRaw = null;
      }
    }
  }

  // Prevent self-crossing after clamping/stepping
  if (bidPriceRaw !== null && askPriceRaw !== null && bidPriceRaw >= askPriceRaw) {
    const mid = roundToTick((bidPriceRaw + askPriceRaw) / 2n, tickSize, "down");
    bidPriceRaw = clampToPriceBand(
      mid - tickSize,
      oracleRaw,
      market.priceBandBps,
      tickSize,
      "down",
    );
    askPriceRaw = clampToPriceBand(
      mid + tickSize,
      oracleRaw,
      market.priceBandBps,
      tickSize,
      "up",
    );
    if (bidPriceRaw >= askPriceRaw) {
      bidPriceRaw = null;
      askPriceRaw = null;
    }
  }

  // Suppress accumulating side when hard inventory limit is reached
  const capReasons: string[] = [];
  if (cfg.maxInventoryUsd > 0 && netInventoryUsd >= cfg.maxInventoryUsd) {
    bidPriceRaw = null;
    capReasons.push("Long cap reached (bid suppressed)");
  }
  if (cfg.maxInventoryUsd > 0 && netInventoryUsd <= -cfg.maxInventoryUsd) {
    askPriceRaw = null;
    capReasons.push("Short cap reached (ask suppressed)");
  }

  const bidSizeRaw =
    bidPriceRaw !== null
      ? notionalUsdToSizeRaw(cfg.orderNotionalUsd, bidPriceRaw)
      : 0n;
  const askSizeRaw =
    askPriceRaw !== null
      ? notionalUsdToSizeRaw(cfg.orderNotionalUsd, askPriceRaw)
      : 0n;

  return {
    tradable: true,
    reason: capReasons.length > 0 ? capReasons.join("; ") : "Active two-sided quoting",
    referencePriceRaw,
    netInventoryUsd,
    inventorySkewBps,
    bidPriceRaw: bidSizeRaw > 0n ? bidPriceRaw : null,
    bidSizeRaw,
    askPriceRaw: askSizeRaw > 0n ? askPriceRaw : null,
    askSizeRaw,
  };
}

function priceDiffBps(a: bigint, b: bigint): number {
  if (b <= 0n) return Number.POSITIVE_INFINITY;
  const diff = a >= b ? a - b : b - a;
  return (Number(diff) / Number(b)) * 10_000;
}

/**
 * Reconcile desired quotes against existing resting open orders on a market.
 * - If market/oracle is not Active, emits a single market-scoped CancelAllOrders.
 * - Uses ModifyOrder when a resting order drifted beyond requoteThresholdBps.
 * - Cancels duplicate/stray orders on each side and places post-only GTC orders when missing.
 */
export function planQuoteUpdates(params: {
  accountId: number;
  market: Market;
  quote: TwoSidedQuote;
  openOrders: OpenOrder[];
  cfg: MarketMakerConfig;
}): QuoteAction[] {
  const { accountId, market, quote, cfg } = params;
  const marketOrders = params.openOrders.filter(
    (o) => o.marketId === market.marketId,
  );

  // Fail-closed: pull all quotes immediately when oracle or market is not Active
  if (!quote.tradable) {
    if (marketOrders.length === 0) {
      return [];
    }
    return [
      {
        kind: "CANCEL_ALL",
        transaction: buildCancelAllOrdersTx(accountId, market.marketId),
        note: `CancelAllOrders on ${market.name} (${marketOrders.length} open): ${quote.reason}`,
      },
    ];
  }

  const actions: QuoteAction[] = [];
  const sides: Array<{
    side: OrderSide;
    targetPrice: bigint | null;
    targetSize: bigint;
  }> = [
    { side: "Long", targetPrice: quote.bidPriceRaw, targetSize: quote.bidSizeRaw },
    { side: "Short", targetPrice: quote.askPriceRaw, targetSize: quote.askSizeRaw },
  ];

  for (const { side, targetPrice, targetSize } of sides) {
    const existing = marketOrders
      .filter((o) => o.side === side && !o.reduceOnly)
      .sort((a, b) => a.orderId - b.orderId);

    // If this side is suppressed (e.g. inventory cap), cancel any resting quotes on it
    if (targetPrice === null || targetSize <= 0n) {
      for (const ord of existing) {
        actions.push({
          kind: "CANCEL",
          side,
          orderId: ord.orderId,
          transaction: buildCancelOrderTx(ord.orderId),
          note: `Cancel ${side} #${ord.orderId} (side suppressed)`,
        });
      }
      continue;
    }

    // Cancel any duplicate quotes on the same side beyond the primary resting order
    for (let i = 1; i < existing.length; i++) {
      const dup = existing[i]!;
      actions.push({
        kind: "CANCEL",
        side,
        orderId: dup.orderId,
        transaction: buildCancelOrderTx(dup.orderId),
        note: `Cancel duplicate ${side} #${dup.orderId}`,
      });
    }

    const primary = existing[0];
    if (!primary) {
      actions.push({
        kind: "PLACE",
        side,
        priceRaw: targetPrice,
        sizeRaw: targetSize,
        transaction: buildPlaceOrderTx({
          accountId,
          market,
          side,
          orderType: "Limit",
          priceRaw: targetPrice,
          sizeRaw: targetSize,
          reduceOnly: false,
          postOnly: true,
          timeInForce: "GTC",
          leverage: cfg.leverage,
        }),
        note: `Place post-only ${side} @ $${priceToNumber(targetPrice).toFixed(2)} x ${sizeToNumber(targetSize).toFixed(4)}`,
      });
      continue;
    }

    const driftBps = priceDiffBps(targetPrice, primary.priceRaw);
    const sizeChanged = primary.sizeRaw !== targetSize;
    if (driftBps < cfg.requoteThresholdBps && !sizeChanged) {
      actions.push({
        kind: "KEEP",
        side,
        orderId: primary.orderId,
        priceRaw: primary.priceRaw,
        sizeRaw: primary.sizeRaw,
        transaction: null,
        note: `Keep ${side} #${primary.orderId} @ $${priceToNumber(primary.priceRaw).toFixed(2)} (drift ${driftBps.toFixed(1)}bps < ${cfg.requoteThresholdBps}bps)`,
      });
      continue;
    }

    actions.push({
      kind: "MODIFY",
      side,
      orderId: primary.orderId,
      priceRaw: targetPrice,
      sizeRaw: targetSize,
      transaction: buildModifyOrderTx({
        orderId: primary.orderId,
        newPriceRaw: targetPrice !== primary.priceRaw ? targetPrice : null,
        newSizeRaw: sizeChanged ? targetSize : null,
      }),
      note: `Modify ${side} #${primary.orderId} -> $${priceToNumber(targetPrice).toFixed(2)} x ${sizeToNumber(targetSize).toFixed(4)} (drift ${driftBps.toFixed(1)}bps)`,
    });
  }

  return actions;
}
