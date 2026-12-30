import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  FundingHistoryPoint,
  Market,
  OracleHistoryPoint,
  OrderbookResponse,
} from "../shared/parcl-v4.ts";
import {
  analyzeLiveOpportunity,
  computeDistributionSummary,
  computeParclFundingCarryCostBps,
  computePolymarketFeeUsd,
  computeRealizedFundingCarryCostBps,
  lookupPriceAtOrBefore,
  parseBracketBounds,
  parseCityToParclMarket,
  parsePolymarketEvent,
  parseSettlementDate,
  parseSqftMultiplier,
  simulateEventBacktest,
  summarizeBacktest,
  walkOrderbookUsd,
  walkParclOrderbook,
  walkPolymarketOrderbook,
  type BacktestConfig,
  type GammaEventRaw,
  type ParsedBracket,
  type PolymarketBookResponse,
  type PolymarketPricePoint,
} from "../bots/polymarket-arb/analyzer.ts";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeParclMarket(overrides: Partial<Market> = {}): Market {
  return {
    marketId: 65537,
    name: "NYC",
    status: "Active",
    markPrice: "45000000000", // $450.00
    bestBid: "44900000000",
    bestAsk: "45100000000",
    oraclePrice: "45000000000", // $450.00
    oracleStatus: "Active",
    fundingRate: "100000", // +1.00 bp/hr (Long pays Short)
    openInterestLong: "10000000",
    openInterestShort: "10000000",
    maxOpenInterest: "100000000",
    initialMarginRatioBps: 1000,
    maintenanceMarginRatioBps: 500,
    tickSize: "1000000",
    assetClass: "RealEstate",
    priceBandBps: 1000,
    isolatedOnly: false,
    marginTiers: [],
    ...overrides,
  };
}

function makeRawGammaEvent(): GammaEventRaw {
  return {
    id: "1116431",
    slug: "what-will-the-median-home-value-in-new-york-city-be-on-december-31",
    title: "What will the median home value in New York City be on December 31?",
    description:
      "This market will resolve according to the median home value in New York City, New York on December 31, 2026. " +
      "The settlement price will be calculated by multiplying the published price index value (price per square foot) by 1000 square feet.",
    startDate: "2026-10-01T23:00:00Z",
    endDate: "2027-01-11T04:59:00Z",
    closed: false,
    active: true,
    markets: [
      {
        id: "m3",
        groupItemTitle: "$470K+",
        question: "Will the median home value in NYC be more than $470,000 on December 31?",
        clobTokenIds: '["tok_hi_yes","tok_hi_no"]',
        outcomePrices: '["0.20","0.80"]',
        bestBid: 0.18,
        bestAsk: 0.22,
        takerBaseFee: 1000,
        feesEnabled: true,
      },
      {
        id: "m1",
        groupItemTitle: "<$450K",
        question: "Will the median home value in NYC be less than $450,000 on December 31?",
        clobTokenIds: '["tok_lo_yes","tok_lo_no"]',
        outcomePrices: '["0.10","0.90"]',
        bestBid: 0.08,
        bestAsk: 0.12,
        takerBaseFee: 1000,
        feesEnabled: true,
      },
      {
        id: "m2",
        groupItemTitle: "$450K - $470K",
        question: "Will the median home value in NYC be between $450,000 and $470,000 on December 31?",
        clobTokenIds: '["tok_mid_yes","tok_mid_no"]',
        outcomePrices: '["0.70","0.30"]',
        bestBid: 0.68,
        bestAsk: 0.72,
        takerBaseFee: 1000,
        feesEnabled: true,
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// 1. Parser Tests (City, Sqft, Settlement Date, Bracket Bounds)
// ---------------------------------------------------------------------------

describe("polymarket-arb: parsers", () => {
  it("maps all 8 Parcl V4 cities accurately and rejects unmapped cities", () => {
    assert.equal(
      parseCityToParclMarket("What will the median home value in New York City be on December 31?"),
      "NYC",
    );
    assert.equal(
      parseCityToParclMarket("What will the median home value in the San Francisco Metro area be on April 30?"),
      "SanFrancisco",
    );
    assert.equal(
      parseCityToParclMarket("What will the median home value in the SF Metro area be on December 31?"),
      "SanFrancisco",
    );
    assert.equal(
      parseCityToParclMarket("What will the median home value in the LA Metro area be on December 31?"),
      "LosAngeles",
    );
    assert.equal(
      parseCityToParclMarket("What will the median home value in the Los Angeles Metro area be on May 31?"),
      "LosAngeles",
    );
    assert.equal(
      parseCityToParclMarket("What will the median home value in the DC Metro area be on December 31?"),
      "WashingtonDC",
    );
    assert.equal(
      parseCityToParclMarket("What will the median home value in the US be on December 31?"),
      "USA",
    );
    assert.equal(
      parseCityToParclMarket("What will the median home value in Miami be on December 31?"),
      "Miami",
    );
    assert.equal(
      parseCityToParclMarket("What will the median home value in the Austin, Texas Metro area be on May 31?"),
      "Austin",
    );
    assert.equal(
      parseCityToParclMarket("What will the median home value in Chicago Metro be on December 31?"),
      "Chicago",
    );
    // Unmapped cities must return null (and must not falsely match "LA" in Dallas or "US" in Houston)
    assert.equal(
      parseCityToParclMarket("What will the median home value in the Dallas Metro area be on December 31?"),
      null,
    );
    assert.equal(
      parseCityToParclMarket("What will the median home value in Houston be on December 31?"),
      null,
    );
  });

  it("parses sqft multipliers across real Polymarket wording variations", () => {
    assert.equal(
      parseSqftMultiplier(
        "The settlement price will be calculated by multiplying the published price index value (price per square foot) by 2100, which is the median square footage in Miami.",
      ),
      2100,
    );
    assert.equal(
      parseSqftMultiplier(
        "calculated by multiplying the published price index value (price per square foot) by 1700 square feet, which is the median home size.",
      ),
      1700,
    );
    assert.equal(
      parseSqftMultiplier("multiplying the index by 1,950 sq. ft."),
      1950,
    );
    assert.equal(parseSqftMultiplier("No multiplier mentioned here."), null);
  });

  it("parses settlement dates preferring description date over grace-period endDate", () => {
    const d1 = parseSettlementDate(
      "What will the median home value in New York City be on December 31?",
      "This market will resolve according to the median home value in New York City on December 31, 2026.",
      "2027-01-11T04:59:00Z",
    );
    assert.ok(d1);
    assert.equal(d1.toISOString().slice(0, 10), "2026-12-31");

    // Title-only fallback handles Dec 31 -> Jan 11 year wrap
    const d2 = parseSettlementDate(
      "What will the median home value in Miami be on December 31?",
      "",
      "2027-01-11T04:59:00Z",
    );
    assert.ok(d2);
    assert.equal(d2.toISOString().slice(0, 10), "2026-12-31");
  });

  it("parses all Polymarket bracket bound formats including K/M and shared suffixes", () => {
    assert.deepEqual(parseBracketBounds("<$767K"), { lowUsd: null, highUsd: 767_000 });
    assert.deepEqual(parseBracketBounds("$809K - $830K"), {
      lowUsd: 809_000,
      highUsd: 830_000,
    });
    assert.deepEqual(parseBracketBounds(">$900K"), { lowUsd: 900_000, highUsd: null });
    assert.deepEqual(parseBracketBounds("$510K+"), { lowUsd: 510_000, highUsd: null });
    assert.deepEqual(parseBracketBounds("<$1.115M"), {
      lowUsd: null,
      highUsd: 1_115_000,
    });
    assert.deepEqual(parseBracketBounds("$1.115M - $1.126M"), {
      lowUsd: 1_115_000,
      highUsd: 1_126_000,
    });
    assert.deepEqual(parseBracketBounds("$1.168M+"), {
      lowUsd: 1_168_000,
      highUsd: null,
    });
    // Real-world lowercase shared-suffix format observed in SF April 30 event
    assert.deepEqual(parseBracketBounds("<1.154m"), {
      lowUsd: null,
      highUsd: 1_154_000,
    });
    assert.deepEqual(parseBracketBounds("1.154 - 1.172m"), {
      lowUsd: 1_154_000,
      highUsd: 1_172_000,
    });
    assert.deepEqual(parseBracketBounds(">1.262m"), {
      lowUsd: 1_262_000,
      highUsd: null,
    });
    // Question fallback with full dollar numbers
    assert.deepEqual(
      parseBracketBounds(
        "",
        "Will the median home value in NYC be between $445,000 and $458,000 on December 31?",
      ),
      { lowUsd: 445_000, highUsd: 458_000 },
    );
  });

  it("parses and sorts a complete Gamma event with brackets ascending", () => {
    const parsed = parsePolymarketEvent(makeRawGammaEvent());
    assert.ok(parsed);
    assert.equal(parsed.city, "NYC");
    assert.equal(parsed.sqftMultiplier, 1000);
    assert.equal(parsed.settlementDateIso.slice(0, 10), "2026-12-31");
    assert.deepEqual(
      parsed.brackets.map((b) => b.label),
      ["<$450K", "$450K - $470K", "$470K+"],
    );
  });
});

// ---------------------------------------------------------------------------
// 2. Orderbook Depth Walker Tests (Parcl V4 & Polymarket CLOB)
// ---------------------------------------------------------------------------

describe("polymarket-arb: orderbook walkers", () => {
  it("walks multi-level book with exact VWAP, slippage, and partial fill ratio", () => {
    // Deliberately pass unsorted asks
    const asks = [
      { price: 102, size: 5 }, // $510
      { price: 100, size: 2 }, // $200
      { price: 101, size: 3 }, // $303
    ];
    // Buy $503: fills full $200 @ 100 (2 sh) + full $303 @ 101 (3 sh) = 5 sh, VWAP = 100.60
    const walk = walkOrderbookUsd(asks, "buy", 503);
    assert.equal(walk.bestPrice, 100);
    assert.equal(walk.levelsConsumed, 2);
    assert.equal(walk.fillRatio, 1);
    assert.ok(walk.vwapPrice !== null);
    assert.ok(Math.abs(walk.vwapPrice - 100.6) < 1e-9);
    assert.ok(walk.slippageFromBestBps !== null);
    assert.ok(Math.abs(walk.slippageFromBestBps - 60) < 1e-6);

    // Request more than book depth ($1013 total)
    const partial = walkOrderbookUsd(asks, "buy", 2026);
    assert.ok(Math.abs(partial.fillRatio - 0.5) < 1e-9);
    assert.equal(partial.levelsConsumed, 3);
  });

  it("walks Parcl V4 1e8/1e6 orderbook and computes round-trip spread + slippage", () => {
    const ob: OrderbookResponse = {
      marketId: 65537,
      bids: [
        { price: "44900000000", size: "1000000", orderCount: 1 }, // $449 * 1 = $449
        { price: "44800000000", size: "5000000", orderCount: 1 }, // $448 * 5 = $2240
      ],
      asks: [
        { price: "45100000000", size: "1000000", orderCount: 1 }, // $451 * 1 = $451
        { price: "45200000000", size: "5000000", orderCount: 1 }, // $452 * 5 = $2260
      ],
    };

    const res = walkParclOrderbook(ob, "Long", 903);
    assert.equal(res.bestBid, 449);
    assert.equal(res.bestAsk, 451);
    assert.equal(res.midPrice, 450);
    // Entry buys $451 @ 451 (1 sh) + $452 @ 452 (1 sh) => VWAP = 451.50 => +33.33 bps from 450
    assert.ok(Math.abs((res.entryWalk.vwapPrice ?? 0) - 451.5) < 1e-9);
    assert.ok(Math.abs(res.entryHalfSpreadAndSlippageBps - (1.5 / 450) * 10_000) < 1e-6);
    // Exit sells $449 @ 449 (1 sh) + $454 @ 448 (1.01339 sh) => VWAP ~ 448.497
    assert.ok(res.roundTripSpreadAndSlippageBps > 65 && res.roundTripSpreadAndSlippageBps < 68);
  });

  it("correctly sorts Polymarket CLOB ascending bids and descending asks", () => {
    const bracket: ParsedBracket = {
      marketId: "m1",
      label: "$450K - $470K",
      question: "",
      lowUsd: 450_000,
      highUsd: 470_000,
      yesTokenId: "tok1",
      noTokenId: "tok2",
      outcomeYesPrice: 0.7,
      gammaBestBid: 0.68,
      gammaBestAsk: 0.72,
      takerBaseFee: 1000,
      feesEnabled: true,
      closed: false,
    };
    // Match exact Polymarket CLOB wire ordering (worst -> best)
    const book: PolymarketBookResponse = {
      tick_size: "0.001",
      min_order_size: "5",
      bids: [
        { price: "0.01", size: "1000" },
        { price: "0.66", size: "500" },
        { price: "0.68", size: "200" }, // best bid is LAST in Polymarket payload
      ],
      asks: [
        { price: "0.99", size: "1000" },
        { price: "0.74", size: "500" },
        { price: "0.72", size: "200" }, // best ask is LAST in Polymarket payload
      ],
    };

    const exec = walkPolymarketOrderbook(bracket, book, 100, 1000);
    assert.equal(exec.bestBid, 0.68);
    assert.equal(exec.bestAsk, 0.72);
    assert.ok(Math.abs(exec.midPrice - 0.7) < 1e-9);
    assert.equal(exec.buyWalk.bestPrice, 0.72);
    assert.equal(exec.sellWalk.bestPrice, 0.68);
  });
});

// ---------------------------------------------------------------------------
// 3. Distribution, Funding Carry & Polymarket Fee Curve Tests
// ---------------------------------------------------------------------------

describe("polymarket-arb: distribution, funding carry, and fees", () => {
  it("computes implied expected $/sqft, P(>oracle), and flags tail censoring", () => {
    const dist = computeDistributionSummary({
      brackets: [
        { label: "<$450K", lowUsd: null, highUsd: 450_000, midProb: 0.1, execBidProb: 0.08, execAskProb: 0.12 },
        { label: "$450K - $470K", lowUsd: 450_000, highUsd: 470_000, midProb: 0.7, execBidProb: 0.68, execAskProb: 0.72 },
        { label: "$470K+", lowUsd: 470_000, highUsd: null, midProb: 0.2, execBidProb: 0.18, execAskProb: 0.22 },
      ],
      sqftMultiplier: 1000,
      parclOraclePerSqft: 460, // $460K: dead center of middle bracket
      parclMarkPerSqft: 460,
    });

    // Centers: 440 (0.1) + 460 (0.7) + 480 (0.2) = 44 + 322 + 96 = 462 $/sqft
    assert.ok(Math.abs(dist.impliedMidPerSqft - 462) < 1e-9);
    assert.ok(dist.impliedBuyPerSqft >= dist.impliedMidPerSqft);
    assert.ok(dist.impliedSellPerSqft <= dist.impliedMidPerSqft);
    // P(> $460K) = 0.5 * 0.7 + 0.2 = 0.55
    assert.ok(Math.abs(dist.probAboveOracle - 0.55) < 1e-9);
    assert.ok(Math.abs(dist.probBelowOracle - 0.45) < 1e-9);
    assert.equal(dist.isTailCensored, false);
    assert.equal(dist.structuralBasisMismatch, false);

    // Tail censoring when >50% sits in open lower tail
    const censored = computeDistributionSummary({
      brackets: [
        { label: "<$400K", lowUsd: null, highUsd: 400_000, midProb: 0.95 },
        { label: "$400K - $410K", lowUsd: 400_000, highUsd: 410_000, midProb: 0.05 },
      ],
      sqftMultiplier: 2000,
      parclOraclePerSqft: 195,
      parclMarkPerSqft: 195,
    });
    assert.equal(censored.isTailCensored, true);
    assert.ok(censored.tailMassPct >= 94.9);

    // Structural basis mismatch (e.g. City vs Metro >15% outside brackets)
    const mismatch = computeDistributionSummary({
      brackets: [
        { label: "<$1.0M", lowUsd: null, highUsd: 1_000_000, midProb: 0.1 },
        { label: "$1.0M - $1.1M", lowUsd: 1_000_000, highUsd: 1_100_000, midProb: 0.9 },
      ],
      sqftMultiplier: 2100,
      parclOraclePerSqft: 390, // $819K vs $1.0M min boundary => 22% gap
      parclMarkPerSqft: 390,
    });
    assert.equal(mismatch.structuralBasisMismatch, true);
  });

  it("applies Parcl V4 funding carry with exact sign (positive = Long pays Short)", () => {
    // +100_000 = +1 bp/hr over 24h => Long pays +24 bps, Short receives -24 bps (rebate)
    const longPos = computeParclFundingCarryCostBps("100000", "Long", 24);
    assert.ok(Math.abs(longPos.hourlyFundingBps - 1) < 1e-9);
    assert.ok(Math.abs(longPos.carryCostBps - 24) < 1e-9);

    const shortPos = computeParclFundingCarryCostBps("100000", "Short", 24);
    assert.ok(Math.abs(shortPos.carryCostBps - -24) < 1e-9);

    // -50_000 = -0.5 bp/hr over 48h => Long receives -24 bps, Short pays +24 bps
    const longNeg = computeParclFundingCarryCostBps("-50000", "Long", 48);
    assert.ok(Math.abs(longNeg.carryCostBps - -24) < 1e-9);

    const shortNeg = computeParclFundingCarryCostBps("-50000", "Short", 48);
    assert.ok(Math.abs(shortNeg.carryCostBps - 24) < 1e-9);
  });

  it("computes Polymarket dynamic CLOB taker fee curve and flat override", () => {
    // At p = 0.50, base_fee = 1000 (feeRate = 0.10): 1000 shares * 0.10 * 0.5 * 0.5 = $25 (500 bps of $500)
    const midFee = computePolymarketFeeUsd({
      notionalUsd: 500,
      executionPrice: 0.5,
      baseFeeBps: 1000,
    });
    assert.ok(Math.abs(midFee.feeUsd - 25) < 1e-9);
    assert.ok(Math.abs(midFee.feeBpsOfNotional - 500) < 1e-9);

    // At p = 0.95, base_fee = 1000: fee = 500 * 0.10 * 0.05 = $2.50 (50 bps of $500)
    const highProbFee = computePolymarketFeeUsd({
      notionalUsd: 500,
      executionPrice: 0.95,
      baseFeeBps: 1000,
    });
    assert.ok(Math.abs(highProbFee.feeUsd - 2.5) < 1e-9);
    assert.ok(Math.abs(highProbFee.feeBpsOfNotional - 50) < 1e-9);

    // Fee-exempt market (base_fee = 0)
    const zeroFee = computePolymarketFeeUsd({
      notionalUsd: 500,
      executionPrice: 0.5,
      baseFeeBps: 0,
    });
    assert.equal(zeroFee.feeUsd, 0);

    // Flat CLI override (e.g. --poly-fee-bps 100)
    const flatFee = computePolymarketFeeUsd({
      notionalUsd: 500,
      executionPrice: 0.5,
      baseFeeBps: 1000,
      flatOverrideBps: 100,
    });
    assert.ok(Math.abs(flatFee.feeUsd - 5) < 1e-9);
    assert.equal(flatFee.feeBpsOfNotional, 100);
  });

  it("wires full live opportunity cost waterfall accurately (taker vs maker)", () => {
    const event = parsePolymarketEvent(makeRawGammaEvent());
    assert.ok(event);
    const parclMarket = makeParclMarket({
      markPrice: "45000000000", // $450.00 vs Poly implied $462.00 (+266.7 bps)
      oraclePrice: "45000000000",
      fundingRate: "100000", // +1 bp/hr
    });
    const parclOrderbook: OrderbookResponse = {
      marketId: 65537,
      bids: [{ price: "44950000000", size: "10000000", orderCount: 1 }],
      asks: [{ price: "45050000000", size: "10000000", orderCount: 1 }],
    };

    const polyExecutions = event.brackets.map((b) =>
      walkPolymarketOrderbook(
        b,
        {
          bids: [{ price: String(b.gammaBestBid), size: "5000" }],
          asks: [{ price: String(b.gammaBestAsk), size: "5000" }],
        },
        200,
        0, // zero poly fee to isolate spread + Parcl costs cleanly
      ),
    );

    const nowMs = Date.parse("2026-12-30T13:00:00Z"); // 24h before 2026-12-31T13:00:00Z
    const takerOpp = analyzeLiveOpportunity({
      event,
      parclMarket,
      parclOrderbook,
      polyExecutions,
      notionalUsd: 500,
      minEdgeBps: 75,
      parclMaker: false,
      parclFeePerSideBps: 10,
      polyFeeOverrideBps: null,
      nowMs,
    });

    assert.equal(takerOpp.direction, "LONG_PARCL_SHORT_POLY");
    assert.ok(Math.abs(takerOpp.grossEdgeBps - (12 / 450) * 10_000) < 0.5);
    assert.equal(takerOpp.costs.parclRoundTripFeeBps, 20);
    assert.ok(Math.abs(takerOpp.costs.parclFundingCarryCostBps - 24) < 0.5);
    assert.ok(takerOpp.costs.parclBookSpreadSlipBps > 20);
    assert.ok(takerOpp.netParclOnlyEdgeBps > takerOpp.netCrossVenueEdgeBps);

    const makerOpp = analyzeLiveOpportunity({
      event,
      parclMarket,
      parclOrderbook,
      polyExecutions,
      notionalUsd: 500,
      minEdgeBps: 75,
      parclMaker: true,
      parclFeePerSideBps: 1,
      polyFeeOverrideBps: null,
      nowMs,
    });
    assert.equal(makerOpp.costs.parclRoundTripFeeBps, 2);
    assert.equal(makerOpp.costs.parclBookSpreadSlipBps, 0);
    assert.ok(makerOpp.netCrossVenueEdgeBps > takerOpp.netCrossVenueEdgeBps);
  });
});

// ---------------------------------------------------------------------------
// 4. Historical Backtest & PnL Math Tests
// ---------------------------------------------------------------------------

describe("polymarket-arb: historical backtester", () => {
  it("enforces causal price lookup (no lookahead bias)", () => {
    const pts: PolymarketPricePoint[] = [
      { timestamp: 1000, price: 0.4 },
      { timestamp: 2000, price: 0.6 },
      { timestamp: 3000, price: 0.8 },
    ];
    assert.equal(lookupPriceAtOrBefore(pts, 999), null);
    assert.equal(lookupPriceAtOrBefore(pts, 1000), 0.4);
    assert.equal(lookupPriceAtOrBefore(pts, 2500), 0.6);
    assert.equal(lookupPriceAtOrBefore(pts, 3000), 0.8);
    // Respects maxStaleSec
    assert.equal(lookupPriceAtOrBefore(pts, 10_000, 3600), null);
  });

  it("simulates convergence trade gross vs net PnL and summarizes drawdown accurately", () => {
    const event = parsePolymarketEvent(makeRawGammaEvent());
    assert.ok(event);
    // Brackets: <$450K (center $440), $450K-$470K (center $460), $470K+ (center $480)
    // 5 daily prints:
    // Day 0: Oracle $450, Poly implies $462 (+266.7 bps -> enters LONG_PARCL_SHORT_POLY)
    // Day 1: Oracle $454, Poly implies $462 (+176.2 bps -> hold)
    // Day 2: Oracle $461, Poly implies $462 (+21.7 bps <= 25 bps -> EXITS!)
    // Day 3..4: Converged around $462
    const t0 = Math.floor(Date.parse("2026-12-26T13:00:00Z") / 1000);
    const oracleHistory: OracleHistoryPoint[] = [450, 454, 461, 462, 462].map(
      (price, idx) => ({
        time: t0 + idx * 86_400,
        price: String(price * 1e8),
      }),
    );

    const makeSeries = (vals: number[]): PolymarketPricePoint[] =>
      vals.map((p, idx) => ({ timestamp: t0 + idx * 86_400 - 3600, price: p }));

    // Weights [0.10, 0.70, 0.20] => implied = 440*0.1 + 460*0.7 + 480*0.2 = 462 every day
    const bracketHistories = new Map<string, PolymarketPricePoint[]>([
      ["tok_lo_yes", makeSeries([0.1, 0.1, 0.1, 0.1, 0.1])],
      ["tok_mid_yes", makeSeries([0.7, 0.7, 0.7, 0.7, 0.7])],
      ["tok_hi_yes", makeSeries([0.2, 0.2, 0.2, 0.2, 0.2])],
    ]);

    const config: BacktestConfig = {
      notionalUsd: 1000,
      minEdgeBps: 75,
      parclMaker: false,
      parclFeePerSideBps: 10, // 20 bps RT
      polyFeeOverrideBps: 50, // 50 bps flat
      defaultParclSpreadSlipBps: 30,
      defaultPolySpreadSlipBps: 100,
      defaultPolyBaseFeeBps: 1000,
      maxTailMassPct: 50,
    };

    const res = simulateEventBacktest({
      event,
      oracleHistory,
      bracketHistories,
      fundingRateRaw: "50000", // +0.5 bp/hr => 24 bps over 48h holding window
      parclSpreadSlipBps: 30,
      polySpreadSlipBps: 100,
      polyBaseFeeBps: 1000,
      config,
      nowSec: t0 + 5 * 86_400,
    });

    assert.equal(res.skippedReason, null);
    assert.equal(res.daysObserved, 5);
    assert.equal(res.trades.length, 1);

    const t = res.trades[0];
    assert.equal(t.direction, "LONG_PARCL_SHORT_POLY");
    assert.equal(t.holdingDays, 2);
    assert.equal(t.isEarlyExit, true);
    assert.equal(t.polyLegs, 2);
    // Strip capital ratio kappa = (kMax - I_entry) / O_entry = (480 - 462) / 450 = 0.04 (4%)
    assert.ok(Math.abs(t.stripCapitalRatio - 18 / 450) < 1e-6);
    // Parcl gross: (461 - 450) / 450 * 10_000 = +244.44 bps
    assert.ok(Math.abs(t.parclGrossPnlBps - (11 / 450) * 10_000) < 1e-6);
    // Basis gross: ((461 - 450) - (462 - 462)) / 450 * 10_000 = +244.44 bps
    assert.ok(Math.abs(t.basisGrossConvergenceBps - (11 / 450) * 10_000) < 1e-6);
    // Costs: Parcl fee 20 + Parcl slip 30 + Funding 24 = 74 bps (Parcl-only)
    // Plus Poly linear-scaled fee = kappa(0.04) * 50 bps * 2 legs = 4 bps, Poly linear slip = 100 * 2 legs = 200 bps
    // Total cross-venue cost = 74 + 200 + 4 = 278 bps
    assert.ok(Math.abs(t.fundingCarryCostBps - 24) < 1e-6);
    assert.ok(Math.abs(t.polyFeeBps - 4) < 1e-6);
    assert.ok(Math.abs(t.polySpreadSlipBps - 200) < 1e-6);
    assert.ok(Math.abs(t.parclOnlyNetPnlBps - (t.parclGrossPnlBps - 74)) < 1e-6);
    assert.ok(Math.abs(t.crossVenueNetPnlBps - (t.basisGrossConvergenceBps - 278)) < 1e-6);
    assert.ok(Math.abs(t.crossVenueNetPnlUsd - (1000 * t.crossVenueNetPnlBps) / 10_000) < 1e-6);

    const summary = summarizeBacktest([res], 1000);
    assert.equal(summary.totalTrades, 1);
    assert.equal(summary.crossVenueWinRatePct, 0);
    assert.ok(summary.maxDrawdownCrossVenueUsd > 0);
    assert.ok(Math.abs(summary.medianCrossVenueNetPnlBps - t.crossVenueNetPnlBps) < 1e-6);

    // Verify --poly-maker and --ex-funding options zero out Polymarket friction & funding carry
    const makerRes = simulateEventBacktest({
      event,
      oracleHistory,
      bracketHistories,
      fundingRateRaw: "50000",
      parclSpreadSlipBps: 30,
      polySpreadSlipBps: 100,
      polyBaseFeeBps: 1000,
      config: { ...config, polyMaker: true, excludeFunding: true },
      nowSec: t0 + 5 * 86_400,
    });
    assert.equal(makerRes.trades.length, 1);
    assert.equal(makerRes.trades[0].polyFeeBps, 0);
    assert.equal(makerRes.trades[0].polySpreadSlipBps, 0);
    assert.equal(makerRes.trades[0].fundingCarryCostBps, 0);
    assert.equal(makerRes.trades[0].fundingSource, "excluded");
    assert.ok(Math.abs(makerRes.trades[0].crossVenueNetPnlBps - (t.basisGrossConvergenceBps - 50)) < 1e-6);

    // Verify exact hourly FundingApplied integration over (entrySec, exitSec]
    const fundingHistory: FundingHistoryPoint[] = [
      // At exact entrySec -> excluded (funding already settled before entry)
      { marketId: 65537, timestamp: t0 * 1000, fundingRate: "999999", fundingRateDecimal: "0.000999999" },
      // 3 hourly prints inside (t0, t0 + 2 days]: +1.0 bp, -0.4 bp, +0.9 bp => net +1.5 bps for Long
      { marketId: 65537, timestamp: (t0 + 3600) * 1000, fundingRate: "100000", fundingRateDecimal: "0.0001" },
      { marketId: 65537, timestamp: (t0 + 7200) * 1000, fundingRate: "-40000", fundingRateDecimal: "-0.00004" },
      { marketId: 65537, timestamp: (t0 + 2 * 86_400) * 1000, fundingRate: "90000", fundingRateDecimal: "0.00009" },
      // After exit -> excluded
      { marketId: 65537, timestamp: (t0 + 2 * 86_400 + 3600) * 1000, fundingRate: "500000", fundingRateDecimal: "0.0005" },
    ];
    const realizedLong = computeRealizedFundingCarryCostBps({
      fundingHistory,
      fallbackFundingRateRaw: "50000",
      side: "Long",
      entrySec: t0,
      exitSec: t0 + 2 * 86_400,
    });
    assert.equal(realizedLong.source, "onchain_hourly");
    assert.equal(realizedLong.observedHours, 3);
    assert.ok(Math.abs(realizedLong.carryCostBps - 1.5) < 1e-9);

    const realizedShort = computeRealizedFundingCarryCostBps({
      fundingHistory,
      fallbackFundingRateRaw: "50000",
      side: "Short",
      entrySec: t0,
      exitSec: t0 + 2 * 86_400,
    });
    assert.ok(Math.abs(realizedShort.carryCostBps - -1.5) < 1e-9);

    const onchainRes = simulateEventBacktest({
      event,
      oracleHistory,
      bracketHistories,
      fundingRateRaw: "50000",
      fundingHistory,
      parclSpreadSlipBps: 30,
      polySpreadSlipBps: 100,
      polyBaseFeeBps: 1000,
      config,
      nowSec: t0 + 5 * 86_400,
    });
    assert.equal(onchainRes.trades.length, 1);
    assert.equal(onchainRes.trades[0].fundingSource, "onchain_hourly");
    assert.equal(onchainRes.trades[0].fundingObservedHours, 3);
    assert.ok(Math.abs(onchainRes.trades[0].fundingCarryCostBps - 1.5) < 1e-9);
  });
});
