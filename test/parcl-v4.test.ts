import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, it } from "node:test";
import {
  AgentKeySigner,
  buildCancelAllOrdersTx,
  buildCancelOrderTx,
  buildModifyOrderTx,
  buildPlaceOrderTx,
  clampToPriceBand,
  computeSpreadBps,
  fundingRateToAnnualPct,
  normalizeOpenOrder,
  notionalUsdToSizeRaw,
  parseTxEvents,
  priceToNumber,
  roundToTick,
  sizeToNumber,
  usdcToNumber,
  type Market,
  type OpenOrder,
  type OracleHistoryPoint,
} from "../shared/parcl-v4.ts";
import {
  DEFAULT_MOMENTUM_CONFIG,
  evaluateMarketMomentum,
  planRebalanceOrders,
} from "../bots/housing-momentum/strategy.ts";
import {
  DEFAULT_MM_CONFIG,
  computeReferencePriceRaw,
  computeTwoSidedQuotes,
  planQuoteUpdates,
} from "../bots/passive-market-maker/strategy.ts";
import {
  analyzeCityMarket,
  buildAlphaScanReport,
  buildPairTradeIdeas,
  buildWebhookPayload,
  formatMarkdownReport,
  formatTerminalReport,
  formatXPost,
  postWebhook,
} from "../bots/daily-alpha-scanner/scanner.ts";

// ---------------------------------------------------------------------------
// Test Fixtures
// ---------------------------------------------------------------------------

function makeMarket(overrides: Partial<Market> = {}): Market {
  return {
    marketId: 65540,
    name: "Miami",
    status: "Active",
    markPrice: "40669000000",
    bestBid: "40600000000",
    bestAsk: "40700000000",
    oraclePrice: "40669000000",
    oracleStatus: "Active",
    fundingRate: "8000", // 0.08 bp/hr
    openInterestLong: "10000000",
    openInterestShort: "10000000",
    maxOpenInterest: "100000000",
    initialMarginRatioBps: 1000, // 10x max leverage
    maintenanceMarginRatioBps: 500,
    tickSize: "1000000", // $0.01
    assetClass: "RealEstate",
    priceBandBps: 1000, // +/- 10%
    isolatedOnly: false,
    marginTiers: [],
    lastOracleTimestamp: 1_792_065_000_000,
    ...overrides,
  };
}

function makeHistory(
  startUsd: number,
  dailyStepUsd: number,
  days: number,
): OracleHistoryPoint[] {
  const baseTime = 1_790_000_000;
  return Array.from({ length: days }, (_, i) => ({
    time: baseTime + i * 86_400,
    price: String(Math.round((startUsd + i * dailyStepUsd) * 1e8)),
  }));
}

// ---------------------------------------------------------------------------
// 1. Shared Client, Signer, Builders & Event Parser Tests
// ---------------------------------------------------------------------------

describe("shared/parcl-v4: AgentKeySigner", () => {
  it("signs exact UTF-8 bytes of [chainId, transaction, nonce, timestamp] with Ed25519", () => {
    const signer = new AgentKeySigner("01".repeat(32));
    assert.equal(signer.publicKeyBytes.length, 32);
    assert.equal(signer.publicKeyHex.length, 64);

    const tx = buildPlaceOrderTx({
      accountId: 27,
      market: makeMarket(),
      side: "Long",
      orderType: "Limit",
      priceRaw: 40_600_000_000n,
      sizeRaw: 250_000n,
      reduceOnly: false,
      postOnly: true,
      timeInForce: "GTC",
      leverage: 2,
    });

    const chainId = "parcl-v4:devnet:chain-2";
    const env = signer.signEnvelope(chainId, tx, 1_798_650_000_000);
    const parsed = JSON.parse(env.bodyJson);

    assert.equal(parsed.chain_id, chainId);
    assert.equal(parsed.signer.length, 32);
    assert.equal(parsed.signature.length, 64);
    assert.equal(parsed.nonce, 1_798_650_000_000);
    assert.equal(parsed.timestamp, 1_798_650_000);

    const spkiPrefix = Buffer.from("302a300506032b6570032100", "hex");
    const pubKey = crypto.createPublicKey({
      key: Buffer.concat([spkiPrefix, Buffer.from(parsed.signer)]),
      format: "der",
      type: "spki",
    });
    const signedBytes = Buffer.from(
      JSON.stringify([
        parsed.chain_id,
        parsed.transaction,
        parsed.nonce,
        parsed.timestamp,
      ]),
      "utf8",
    );
    assert.equal(
      crypto.verify(null, signedBytes, pubKey, Buffer.from(parsed.signature)),
      true,
    );
  });

  it("allocates strictly monotonic nonces within the same millisecond and rejects malformed keys", () => {
    const signer = new AgentKeySigner(`0x${"ab".repeat(32)}`);
    const n1 = signer.nextNonce(1_798_650_000_000);
    const n2 = signer.nextNonce(1_798_650_000_000);
    const n3 = signer.nextNonce(1_798_650_000_000);
    assert.equal(n2, n1 + 1);
    assert.equal(n3, n1 + 2);

    assert.throws(() => new AgentKeySigner("short"), /64-char hex/);
  });
});

describe("shared/parcl-v4: fixed-point math & builders", () => {
  it("converts 1e8 prices, 1e6 sizes/USDC, 1e9 funding rates, and spread bps", () => {
    assert.equal(priceToNumber("44648000000"), 446.48);
    assert.equal(sizeToNumber("100000"), 0.1);
    assert.equal(usdcToNumber("250000000"), 250);
    // 100_000 = 1 bp/hr = 0.0001 * 24 * 365 * 100 = 87.6%
    assert.ok(Math.abs(fundingRateToAnnualPct("100000") - 87.6) < 1e-9);
    // $200 notional at $400/unit = 0.500000 units
    assert.equal(notionalUsdToSizeRaw(200, 40_000_000_000n), 500_000n);
    const spread = computeSpreadBps({
      bestBid: "40000000000",
      bestAsk: "40400000000",
    });
    assert.ok(spread !== null && Math.abs(spread - 99.5024875) < 1e-3);
  });

  it("rounds to tickSize and clamps inside oracle +/- priceBandBps", () => {
    const oracle = 40_000_000_000n; // $400.00
    const tick = 1_000_000n; // $0.01
    assert.equal(roundToTick(40_123_456_789n, tick, "down"), 40_123_000_000n);
    assert.equal(roundToTick(40_123_456_789n, tick, "up"), 40_124_000_000n);
    assert.equal(
      clampToPriceBand(50_000_000_000n, oracle, 1000, tick),
      44_000_000_000n,
    );
    assert.equal(
      clampToPriceBand(30_000_000_000n, oracle, 1000, tick),
      36_000_000_000n,
    );
  });

  it("builds protocol-compliant PlaceOrder, ModifyOrder, CancelOrder, CancelAllOrders", () => {
    // 1. Defaulted fields omitted on Cross market
    const crossTx = buildPlaceOrderTx({
      accountId: 12,
      market: makeMarket({ isolatedOnly: false }),
      side: "Long",
      orderType: "Market",
      priceRaw: 999n,
      sizeRaw: 100_000n,
      reduceOnly: false,
      postOnly: false,
      timeInForce: "IOC",
      maxSlippageBps: 150,
    }) as { PlaceOrder: Record<string, unknown> };
    assert.equal(crossTx.PlaceOrder.price, 0);
    assert.equal(crossTx.PlaceOrder.max_slippage_bps, 150);
    assert.equal("margin_mode" in crossTx.PlaceOrder, false);
    assert.equal("leverage" in crossTx.PlaceOrder, false);

    // 2. isolatedOnly market forces margin_mode: "Isolated" & caps leverage to 10_000 / IMR
    const solTx = buildPlaceOrderTx({
      accountId: 12,
      market: makeMarket({
        marketId: 131073,
        name: "SOL-PERP",
        assetClass: "Crypto",
        isolatedOnly: true,
        initialMarginRatioBps: 2000, // 5x max
      }),
      side: "Short",
      orderType: "Limit",
      priceRaw: 15_000_000_000n,
      sizeRaw: 500_000n,
      reduceOnly: false,
      postOnly: true,
      timeInForce: "GTC",
      leverage: 20, // should clamp to 5
    }) as { PlaceOrder: Record<string, unknown> };
    assert.equal(solTx.PlaceOrder.margin_mode, "Isolated");
    assert.equal(solTx.PlaceOrder.leverage, 5);

    // 3. ModifyOrder sends null for unchanged price/size and omits unset bool flags
    const modTx = buildModifyOrderTx({
      orderId: 555,
      newPriceRaw: 40_500_000_000n,
    }) as { ModifyOrder: Record<string, unknown> };
    assert.deepEqual(modTx.ModifyOrder, {
      order_id: 555,
      new_price: 40_500_000_000,
      new_size: null,
    });
    assert.equal("new_post_only" in modTx.ModifyOrder, false);

    // 4. CancelOrder & CancelAllOrders
    assert.deepEqual(buildCancelOrderTx(99), { CancelOrder: { order_id: 99 } });
    assert.deepEqual(buildCancelAllOrdersTx(27, 65537), {
      CancelAllOrders: { account_id: 27, market_id: 65537 },
    });
    assert.throws(() => buildCancelAllOrdersTx(0), /account_id/);
  });

  it("parses TxExecutionResponse events (OrderPlaced, Fill, OrderCanceled) and errors", () => {
    const okResp = {
      finalized_height: "69501878",
      status: "success",
      hash: "0xabc",
      events: [
        {
          OrderPlaced: {
            order_id: 12345,
            account_id: 27,
            market_id: 65537,
            side: "Long",
            price: 44648000000,
            size: 100000,
          },
        },
        {
          Fill: {
            market_id: 65537,
            price: 44648000000,
            size: 100000,
            taker_order_id: 12345,
            maker_order_id: 12300,
            taker_account_id: 27,
            maker_account_id: 5,
            taker_side: "Long",
            taker_fee: 22324,
            maker_fee: -4465,
            taker_realized_pnl: 0,
            maker_realized_pnl: 150000,
          },
        },
        {
          OrderCanceled: {
            order_id: 12345,
            account_id: 27,
            market_id: 65537,
            reason: "UserCanceled",
          },
        },
      ],
    };

    const parsed = parseTxEvents(okResp);
    assert.equal(parsed.status, "success");
    assert.equal(parsed.finalizedHeight, "69501878");
    assert.equal(parsed.orderPlaced.length, 1);
    assert.equal(parsed.orderPlaced[0]!.order_id, 12345);
    assert.equal(parsed.orderPlaced[0]!.price, 44_648_000_000n);
    assert.equal(parsed.fills.length, 1);
    assert.equal(parsed.fills[0]!.maker_fee, -4465n);
    assert.equal(parsed.fills[0]!.maker_realized_pnl, 150_000n);
    assert.equal(parsed.orderCanceled.length, 1);
    assert.equal(parsed.orderCanceled[0]!.reason, "UserCanceled");

    const errParsed = parseTxEvents({
      finalized_height: null,
      status: "failed",
      hash: "0x0",
      events: [],
      error: "rate limited",
      error_code: "KnownSignerNotReady",
      retry_after_ms: 1000,
    });
    assert.equal(errParsed.status, "failed");
    assert.equal(errParsed.error, "rate limited");
    assert.equal(errParsed.retryAfterMs, 1000);

    const normalized = normalizeOpenOrder({
      order_id: 77,
      market_id: 65537,
      side: "Short",
      price: "47000000000",
      remaining_size: "250000",
      size: "500000",
      post_only: true,
    });
    assert.equal(normalized?.orderId, 77);
    assert.equal(normalized?.sizeRaw, 250_000n);
    assert.equal(normalized?.postOnly, true);
  });
});

// ---------------------------------------------------------------------------
// 2. Housing Index Momentum Bot Tests
// ---------------------------------------------------------------------------

describe("bots/housing-momentum", () => {
  it("generates Long on sustained uptrend and Short on sustained downtrend", () => {
    const up = evaluateMarketMomentum(
      makeMarket({ name: "Miami" }),
      makeHistory(400, 0.25, 35),
      DEFAULT_MOMENTUM_CONFIG,
    );
    assert.equal(up.signal, "Long");
    assert.equal(up.eligible, true);

    const down = evaluateMarketMomentum(
      makeMarket({ marketId: 65541, name: "Austin" }),
      makeHistory(200, -0.2, 35),
      DEFAULT_MOMENTUM_CONFIG,
    );
    assert.equal(down.signal, "Short");
    assert.equal(down.eligible, true);
  });

  it("blocks entries when oracleStatus is Stale, spread is too wide, or funding is adverse", () => {
    const stale = evaluateMarketMomentum(
      makeMarket({ oracleStatus: "Stale" }),
      makeHistory(400, 0.25, 35),
      DEFAULT_MOMENTUM_CONFIG,
    );
    assert.equal(stale.signal, "Flat");
    assert.equal(stale.eligible, false);

    const wideSpread = evaluateMarketMomentum(
      makeMarket({ bestBid: "38000000000", bestAsk: "43000000000" }),
      makeHistory(400, 0.25, 35),
      DEFAULT_MOMENTUM_CONFIG,
    );
    assert.equal(wideSpread.eligible, false);
    assert.match(wideSpread.reason, /spread/);

    const highFunding = evaluateMarketMomentum(
      makeMarket({ fundingRate: "100000" }), // +87.6%/yr > 50% max
      makeHistory(400, 0.25, 35),
      DEFAULT_MOMENTUM_CONFIG,
    );
    assert.equal(highFunding.eligible, false);
    assert.match(highFunding.reason, /adverse funding/);
  });

  it("plans reduce-only flips and caps new entries to OI headroom", () => {
    const miami = makeMarket({
      marketId: 65540,
      name: "Miami",
      openInterestLong: "99950000",
      maxOpenInterest: "100000000", // only 50_000 units headroom left
    });
    const austin = makeMarket({
      marketId: 65541,
      name: "Austin",
      oraclePrice: "18000000000",
      bestBid: "17950000000",
      bestAsk: "18050000000",
    });

    const signals = [
      evaluateMarketMomentum(miami, makeHistory(400, 0.25, 35), DEFAULT_MOMENTUM_CONFIG),
      evaluateMarketMomentum(austin, makeHistory(200, -0.2, 35), DEFAULT_MOMENTUM_CONFIG),
    ];

    const orders = planRebalanceOrders(
      signals,
      [
        {
          marketId: 65541,
          side: "Long",
          size: "500000",
          entryPrice: "19000000000",
          unrealizedPnl: "-5000000",
        },
      ],
      27,
      DEFAULT_MOMENTUM_CONFIG,
    );

    assert.equal(orders.length, 3);
    assert.equal(orders[0]!.action, "FLIP");
    assert.equal(orders[0]!.reduceOnly, true);
    assert.equal(orders[0]!.side, "Short");

    const miamiOpen = orders.find((o) => o.marketId === 65540);
    assert.ok(miamiOpen);
    assert.equal(miamiOpen.sizeRaw, 50_000n);
  });
});

// ---------------------------------------------------------------------------
// 3. Passive Market Maker Bot Tests
// ---------------------------------------------------------------------------

describe("bots/passive-market-maker", () => {
  it("computes symmetric post-only quotes around oracle/mid and shifts with inventory skew", () => {
    const market = makeMarket({
      oraclePrice: "40000000000", // $400.00
      bestBid: "39900000000", // $399.00
      bestAsk: "40100000000", // $401.00
      tickSize: "1000000", // $0.01
    });

    assert.equal(computeReferencePriceRaw(market, "oracle"), 40_000_000_000n);
    assert.equal(computeReferencePriceRaw(market, "mid"), 40_000_000_000n);

    // Flat inventory -> symmetric around $400 with 50bp half-spread -> $398.00 / $402.00
    const cfg = {
      ...DEFAULT_MM_CONFIG,
      halfSpreadBps: 50,
      maxInventoryUsd: 1000,
      maxInventorySkewBps: 40,
      anchor: "oracle" as const,
    };
    const flatQuote = computeTwoSidedQuotes(market, null, cfg);
    assert.equal(flatQuote.tradable, true);
    assert.equal(flatQuote.bidPriceRaw, 39_800_000_000n);
    assert.equal(flatQuote.askPriceRaw, 40_200_000_000n);

    // +$500 Long inventory (50% of cap) -> +20bp skew shifts BOTH bid and ask down by $0.80
    const longPos = {
      marketId: market.marketId,
      side: "Long" as const,
      size: "1250000", // 1.25 units * $400 = $500
      entryPrice: "40000000000",
      unrealizedPnl: "0",
    };
    const skewedQuote = computeTwoSidedQuotes(market, longPos, cfg);
    assert.equal(skewedQuote.inventorySkewBps, 20);
    assert.equal(skewedQuote.bidPriceRaw, 39_720_000_000n); // $397.20
    assert.equal(skewedQuote.askPriceRaw, 40_120_000_000n); // $401.20
  });

  it("suppresses accumulating side at inventory cap and prevents post-only crossing", () => {
    const market = makeMarket({
      oraclePrice: "40000000000",
      bestBid: "39990000000", // tight book: $399.90 / $400.10
      bestAsk: "40010000000",
      tickSize: "1000000",
    });

    // Huge Long position at cap -> bid must be null, ask still active
    const cappedQuote = computeTwoSidedQuotes(
      market,
      {
        marketId: market.marketId,
        side: "Long",
        size: "2000000", // $800 > $500 maxInventoryUsd
        entryPrice: "40000000000",
        unrealizedPnl: "0",
      },
      { ...DEFAULT_MM_CONFIG, maxInventoryUsd: 500, halfSpreadBps: 2, maxInventorySkewBps: 50 },
    );
    assert.equal(cappedQuote.bidPriceRaw, null);
    assert.ok(cappedQuote.askPriceRaw !== null);
    // Ask must stay strictly above bestBid ($399.90) so post_only isn't rejected
    assert.ok(cappedQuote.askPriceRaw > 39_990_000_000n);
  });

  it("fails closed with CancelAllOrders when oracleStatus !== Active", () => {
    const staleMarket = makeMarket({ oracleStatus: "Stale" });
    const quote = computeTwoSidedQuotes(staleMarket, null, DEFAULT_MM_CONFIG);
    assert.equal(quote.tradable, false);
    assert.equal(quote.bidPriceRaw, null);
    assert.equal(quote.askPriceRaw, null);

    const openOrders: OpenOrder[] = [
      {
        orderId: 101,
        marketId: staleMarket.marketId,
        side: "Long",
        priceRaw: 40_000_000_000n,
        sizeRaw: 250_000n,
        reduceOnly: false,
        postOnly: true,
      },
    ];
    const actions = planQuoteUpdates({
      accountId: 27,
      market: staleMarket,
      quote,
      openOrders,
      cfg: DEFAULT_MM_CONFIG,
    });
    assert.equal(actions.length, 1);
    assert.equal(actions[0]!.kind, "CANCEL_ALL");
    assert.deepEqual(actions[0]!.transaction, {
      CancelAllOrders: { account_id: 27, market_id: staleMarket.marketId },
    });
  });

  it("keeps within threshold, uses ModifyOrder on drift, cancels duplicates, and handles SOL-PERP isolatedOnly", () => {
    const solMarket = makeMarket({
      marketId: 131073,
      name: "SOL-PERP",
      assetClass: "Crypto",
      isolatedOnly: true,
      oraclePrice: "15000000000", // $150.00
      bestBid: "14980000000",
      bestAsk: "15020000000",
      priceBandBps: 500, // +/- 5%
      tickSize: "1000000",
    });

    const cfg = {
      ...DEFAULT_MM_CONFIG,
      halfSpreadBps: 50, // $149.25 bid / $150.75 ask
      orderNotionalUsd: 150,
      requoteThresholdBps: 10,
      anchor: "oracle" as const,
    };
    const quote = computeTwoSidedQuotes(solMarket, null, cfg);
    assert.equal(quote.bidPriceRaw, 14_925_000_000n);
    assert.equal(quote.askPriceRaw, 15_075_000_000n);

    // Existing: 2 Long orders (primary within threshold + duplicate), 0 Short orders
    const existing: OpenOrder[] = [
      {
        orderId: 201,
        marketId: solMarket.marketId,
        side: "Long",
        priceRaw: 14_920_000_000n, // ~3.3 bps drift < 10 bps
        sizeRaw: quote.bidSizeRaw,
        reduceOnly: false,
        postOnly: true,
      },
      {
        orderId: 202,
        marketId: solMarket.marketId,
        side: "Long",
        priceRaw: 14_800_000_000n,
        sizeRaw: quote.bidSizeRaw,
        reduceOnly: false,
        postOnly: true,
      },
    ];

    const actions = planQuoteUpdates({
      accountId: 27,
      market: solMarket,
      quote,
      openOrders: existing,
      cfg,
    });

    assert.equal(actions.some((a) => a.kind === "CANCEL" && a.orderId === 202), true);
    assert.equal(actions.some((a) => a.kind === "KEEP" && a.orderId === 201), true);
    const placeAsk = actions.find((a) => a.kind === "PLACE" && a.side === "Short");
    assert.ok(placeAsk);
    const placePayload = (placeAsk.transaction as { PlaceOrder: Record<string, unknown> })
      .PlaceOrder;
    assert.equal(placePayload.post_only, true);
    assert.equal(placePayload.margin_mode, "Isolated");

    // Now simulate price drift > 10 bps -> ModifyOrder
    const driftedActions = planQuoteUpdates({
      accountId: 27,
      market: solMarket,
      quote,
      openOrders: [
        {
          orderId: 301,
          marketId: solMarket.marketId,
          side: "Long",
          priceRaw: 14_700_000_000n, // > 150 bps away
          sizeRaw: quote.bidSizeRaw,
          reduceOnly: false,
          postOnly: true,
        },
      ],
      cfg,
    });
    const mod = driftedActions.find((a) => a.kind === "MODIFY" && a.orderId === 301);
    assert.ok(mod);
    assert.deepEqual(mod.transaction, {
      ModifyOrder: {
        order_id: 301,
        new_price: 14_925_000_000,
        new_size: null,
      },
    });
  });
});

// ---------------------------------------------------------------------------
// 4. Daily Alpha & Cross-City Pair-Trade Scanner Tests
// ---------------------------------------------------------------------------

describe("bots/daily-alpha-scanner", () => {
  it("computes 7d/14d/30d/90d momentum, funding carry, and ranks cross-city pairs", () => {
    const miami = makeMarket({
      marketId: 65540,
      name: "Miami",
      oraclePrice: "43000000000",
      markPrice: "43100000000",
      bestBid: "42950000000",
      bestAsk: "43050000000",
      fundingRate: "2000", // +1.75%/yr (low funding to pay on Long)
    });
    const sf = makeMarket({
      marketId: 65543,
      name: "SanFrancisco",
      oraclePrice: "60000000000",
      markPrice: "59900000000",
      bestBid: "59900000000",
      bestAsk: "60100000000",
      fundingRate: "12000", // +10.51%/yr (high funding earned on Short!)
    });
    const staleCity = makeMarket({
      marketId: 65544,
      name: "Austin",
      oracleStatus: "Stale",
      oraclePrice: "20000000000",
    });

    const miamiRow = analyzeCityMarket(miami, makeHistory(400, 0.3, 95));
    assert.ok(miamiRow.roc7dBps !== null && miamiRow.roc7dBps > 0);
    assert.ok(miamiRow.roc14dBps !== null && miamiRow.roc14dBps > 0);
    assert.ok(miamiRow.roc30dBps !== null && miamiRow.roc30dBps > 0);
    assert.ok(miamiRow.roc90dBps !== null && miamiRow.roc90dBps > 0);

    const sfRow = analyzeCityMarket(sf, makeHistory(650, -0.5, 95));
    assert.ok(sfRow.roc30dBps !== null && sfRow.roc30dBps < 0);

    const staleRow = analyzeCityMarket(staleCity, makeHistory(250, -1.0, 95));
    assert.equal(staleRow.tradable, false);

    const pairs = buildPairTradeIdeas([miamiRow, sfRow, staleRow], 5);
    assert.equal(pairs.length, 1);
    assert.equal(pairs[0]!.label, "Long Miami / Short SanFrancisco");
    // Short SF earns +10.51%, Long Miami pays +1.75% -> positive net carry (~+8.76%/yr)
    assert.ok(pairs[0]!.netFundingCarryAnnualPct > 8);
    assert.ok(pairs[0]!.momentumSpreadBps > 0);

    const report = buildAlphaScanReport({
      environment: "devnet",
      chainId: "parcl-v4:devnet:chain-2",
      blockHeight: 123456,
      marketsWithHistory: [
        { market: miami, history: makeHistory(400, 0.3, 95) },
        { market: sf, history: makeHistory(650, -0.5, 95) },
        { market: staleCity, history: makeHistory(250, -1.0, 95) },
      ],
      nowMs: 1_792_065_000_000,
    });

    const term = formatTerminalReport(report);
    const md = formatMarkdownReport(report);
    const xPost = formatXPost(report);
    assert.match(term, /Long Miami \/ Short SanFrancisco/);
    assert.match(md, /\| \*\*Long Miami \/ Short SanFrancisco\*\* \|/);
    assert.match(xPost, /Parcl V4 7:50 ET oracle print \(\d{4}-\d{2}-\d{2}\) \[devnet\]/);
    assert.match(xPost, /#1 pair: Long Miami \/ Short SanFrancisco/);
  });

  it("formats concise --format x output with 14d/30d/90d movers, funding carry, and #1 pair", () => {
    const miami = makeMarket({
      marketId: 65540,
      name: "Miami",
      oraclePrice: "43000000000",
      bestBid: "42950000000",
      bestAsk: "43050000000",
      fundingRate: "2000", // +1.8%/yr
    });
    const nyc = makeMarket({
      marketId: 65541,
      name: "NewYork",
      oraclePrice: "52000000000",
      bestBid: "51950000000",
      bestAsk: "52050000000",
      fundingRate: "5000", // +4.4%/yr
    });
    const chicago = makeMarket({
      marketId: 65542,
      name: "Chicago",
      oraclePrice: "31000000000",
      bestBid: "30950000000",
      bestAsk: "31050000000",
      fundingRate: "1000", // +0.9%/yr
    });
    const denver = makeMarket({
      marketId: 65543,
      name: "Denver",
      oraclePrice: "35000000000",
      bestBid: "34950000000",
      bestAsk: "35050000000",
      fundingRate: "-3000", // -2.6%/yr
    });
    const sf = makeMarket({
      marketId: 65544,
      name: "SanFrancisco",
      oraclePrice: "60000000000",
      bestBid: "59900000000",
      bestAsk: "60100000000",
      fundingRate: "12000", // +10.5%/yr
    });
    const staleAustin = makeMarket({
      marketId: 65545,
      name: "Austin",
      oracleStatus: "Stale",
      oraclePrice: "20000000000",
    });

    const report = buildAlphaScanReport({
      environment: "mainnet",
      chainId: "parcl-v4:mainnet:chain-1",
      blockHeight: 900100,
      marketsWithHistory: [
        { market: miami, history: makeHistory(400, 0.35, 95) },
        { market: nyc, history: makeHistory(500, 0.2, 95) },
        { market: chicago, history: makeHistory(310, 0.01, 95) },
        { market: denver, history: makeHistory(370, -0.2, 95) },
        { market: sf, history: makeHistory(650, -0.5, 95) },
        { market: staleAustin, history: makeHistory(250, -1.0, 95) },
      ],
      nowMs: Date.UTC(2026, 9, 15, 11, 55, 0), // 2026-10-15 07:55 EDT
    });

    const post = formatXPost(report);
    // Mainnet omits [devnet] tag and prints ET date
    assert.match(post, /^Parcl V4 7:50 ET oracle print \(2026-10-15\)\n/);
    assert.doesNotMatch(post, /\[mainnet\]/);
    // Top 2 & bottom 2 active cities shown; middle city (Chicago) and stale city (Austin) omitted
    assert.match(post, /Miami \$430\.00: \+\d+\/\+\d+\/\+\d+ \| \+1\.8%/);
    assert.match(post, /NewYork \$520\.00: \+\d+\/\+\d+\/\+\d+ \| \+4\.4%/);
    assert.match(post, /Denver \$350\.00: -\d+\/-\d+\/-\d+ \| -2\.6%/);
    assert.match(post, /SanFrancisco \$600\.00: -\d+\/-\d+\/-\d+ \| \+10\.5%/);
    assert.doesNotMatch(post, /Chicago/);
    assert.doesNotMatch(post, /Austin/);
    // #1 pair spread, 30d diff, net carry, and book spread
    assert.match(post, /#1 pair: Long Miami \/ Short SanFrancisco/);
    assert.match(post, /Spread \+\d+bp \(30d \+\d+bp\) \| Net carry \+8\.8%\/yr \| Book \d+bp/);
    // Clean developer tone: no emojis or exclamation hype
    assert.doesNotMatch(post, /[\p{Extended_Pictographic}!]/u);
    assert.ok(post.length < 500, `expected concise post (<500 chars), got ${post.length}`);
  });

  it("builds Discord and Slack webhook payloads and POSTs via postWebhook", async () => {
    const discordPayload = buildWebhookPayload(
      "https://discord.com/api/webhooks/123456/secret-token",
      "hello",
    );
    assert.deepEqual(discordPayload, { content: "hello" });

    const longMsg = "x".repeat(2500);
    const truncated = buildWebhookPayload(
      "https://discord.com/api/webhooks/123456/secret-token",
      longMsg,
    ) as { content: string };
    assert.ok(truncated.content.length <= 2000);
    assert.match(truncated.content, /\.\.\.\(truncated\)$/);

    const slackPayload = buildWebhookPayload(
      "https://hooks.slack.com/services/T000/B000/XXXX",
      "hello slack",
    );
    assert.deepEqual(slackPayload, { text: "hello slack" });

    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;
    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(null, { status: 204 });
    };

    await postWebhook(
      "https://hooks.slack.com/services/T000/B000/XXXX",
      "daily print",
      mockFetch,
    );
    assert.equal(capturedUrl, "https://hooks.slack.com/services/T000/B000/XXXX");
    assert.equal(capturedInit?.method, "POST");
    assert.equal(capturedInit?.body, JSON.stringify({ text: "daily print" }));

    await assert.rejects(
      () =>
        postWebhook(
          "https://discord.com/api/webhooks/123/abc",
          "msg",
          async () => new Response("bad webhook", { status: 400, statusText: "Bad Request" }),
        ),
      /Webhook POST failed \(400 Bad Request\): bad webhook/,
    );
  });
});
