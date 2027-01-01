import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Market } from "../shared/parcl-v4.ts";
import { buildMockLlmDecision, parseAgentDecisionJson } from "../arena/providers.ts";
import { DEFAULT_ARENA_RISK_LIMITS, evaluateDecisionRisk } from "../arena/risk.ts";
import { runRuleBot } from "../arena/rule-bot.ts";
import type {
  AccountPortfolioSnapshot,
  ArenaDataPacket,
  ArenaHousingMarket,
  CompetitorConfig,
  HousingMarketSnapshot,
} from "../arena/types.ts";

function makeRawMarket(name: string, marketId: number, overrides: Partial<Market> = {}): Market {
  return {
    marketId,
    name,
    status: "Active",
    markPrice: "40000000000", // $400
    bestBid: "39950000000", // $399.50
    bestAsk: "40050000000", // $400.50 (25 bps spread)
    oraclePrice: "40000000000",
    oracleStatus: "Active",
    fundingRate: "0",
    openInterestLong: "1000000",
    openInterestShort: "1000000",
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

function makeSnap(
  name: ArenaHousingMarket,
  marketId: number,
  overrides: Partial<HousingMarketSnapshot> = {},
): HousingMarketSnapshot {
  return {
    marketId,
    name,
    status: "Active",
    oracleStatus: "Active",
    indexPriceUsd: 400,
    markPriceUsd: 400,
    bestBidUsd: 399.5,
    bestAskUsd: 400.5,
    spreadBps: 25,
    bidDepth1PctUsd: 10_000,
    askDepth1PctUsd: 10_000,
    markVsIndexBps: 0,
    liveAnnualFundingPct: 7.0,
    realized7dAnnualFundingPct: 5.0,
    realized30dAnnualFundingPct: 4.0,
    return7dPct: 0.1,
    return14dPct: 0.2,
    return30dPct: 0.5,
    return90dPct: 1.0,
    openInterestUsd: 1000,
    polymarketImpliedUsd: null,
    polymarketDivergenceBps: null,
    polymarketProbAboveIndex: null,
    polymarketSettlementIso: null,
    polymarketTailCensored: false,
    ...overrides,
  };
}

function makePortfolio(overrides: Partial<AccountPortfolioSnapshot> = {}): AccountPortfolioSnapshot {
  return {
    accountId: 100,
    collateralUsd: 500,
    availableCollateralUsd: 500,
    unrealizedPnlUsd: 0,
    equityUsd: 500,
    grossNotionalUsd: 0,
    grossLeverage: 0,
    positions: [],
    ...overrides,
  };
}

describe("arena: LLM decision JSON parser", () => {
  it("parses strict and markdown-fenced JSON decisions and strips invalid actions", () => {
    const fenced = '```json\n{"thesis":"Shorting Miami for carry.","actions":[{"market":"Miami","action":"OPEN_SHORT","targetNotionalUsd":250,"reason":"High funding"},{"market":"NYC","action":"INVALID","targetNotionalUsd":100,"reason":"bad"}]}\n```';
    const parsed = parseAgentDecisionJson(fenced, "claude-sonnet-4-5");
    assert.equal(parsed.thesis, "Shorting Miami for carry.");
    assert.equal(parsed.actions.length, 1);
    assert.equal(parsed.actions[0].market, "Miami");
    assert.equal(parsed.actions[0].action, "OPEN_SHORT");
    assert.equal(parsed.actions[0].targetNotionalUsd, 250);

    assert.throws(() => parseAgentDecisionJson("No JSON here at all", "gpt-4.1"));
  });
});

describe("arena: pre-trade risk gate", () => {
  it("rejects non-housing markets, stale oracles, wide spreads, and direct flips", () => {
    const rawMarkets = new Map<ArenaHousingMarket, Market>([
      ["Miami", makeRawMarket("Miami", 65540)],
      ["NYC", makeRawMarket("NYC", 65537, { oracleStatus: "Stale" })],
      ["SanFrancisco", makeRawMarket("SanFrancisco", 65543)],
    ]);
    const snapshots = new Map<ArenaHousingMarket, HousingMarketSnapshot>([
      ["Miami", makeSnap("Miami", 65540, { spreadBps: 10 })],
      ["NYC", makeSnap("NYC", 65537, { oracleStatus: "Stale", spreadBps: 20 })],
      ["SanFrancisco", makeSnap("SanFrancisco", 65543, { spreadBps: 220 })],
    ]);
    const portfolio = makePortfolio({
      grossNotionalUsd: 200,
      grossLeverage: 0.4,
      positions: [
        {
          marketId: 65540,
          market: "Miami",
          side: "Long",
          sizeSqft: 0.5,
          entryPriceUsd: 400,
          markPriceUsd: 400,
          notionalUsd: 200,
          unrealizedPnlUsd: 0,
          unrealizedPnlPct: 0,
        },
      ],
    });

    const result = evaluateDecisionRisk({
      decision: {
        thesis: "Testing guardrails",
        actions: [
          { market: "SOL-PERP", action: "OPEN_LONG", targetNotionalUsd: 200, reason: "crypto" },
          { market: "NYC", action: "OPEN_LONG", targetNotionalUsd: 200, reason: "stale" },
          { market: "SanFrancisco", action: "OPEN_SHORT", targetNotionalUsd: 200, reason: "wide" },
          { market: "Miami", action: "OPEN_SHORT", targetNotionalUsd: 200, reason: "direct flip" },
        ],
      },
      portfolio,
      snapshots,
      rawMarkets,
      limits: DEFAULT_ARENA_RISK_LIMITS,
    });

    assert.equal(result.planned.length, 0);
    assert.equal(result.rejected.length, 4);
  });

  it("caps position size to per-market and gross leverage headroom and supports reduce-only CLOSE", () => {
    const rawMarkets = new Map<ArenaHousingMarket, Market>([
      ["USA", makeRawMarket("USA", 65536)],
      ["Austin", makeRawMarket("Austin", 65541)],
    ]);
    const snapshots = new Map<ArenaHousingMarket, HousingMarketSnapshot>([
      ["USA", makeSnap("USA", 65536, { spreadBps: 15 })],
      ["Austin", makeSnap("Austin", 65541, { spreadBps: 30 })],
    ]);
    const portfolio = makePortfolio({
      equityUsd: 500,
      grossNotionalUsd: 200,
      grossLeverage: 0.4,
      positions: [
        {
          marketId: 65541,
          market: "Austin",
          side: "Short",
          sizeSqft: 0.5,
          entryPriceUsd: 400,
          markPriceUsd: 400,
          notionalUsd: 200,
          unrealizedPnlUsd: 0,
          unrealizedPnlPct: 0,
        },
      ],
    });

    const res = evaluateDecisionRisk({
      decision: {
        thesis: "Close Austin and open large USA long",
        actions: [
          { market: "Austin", action: "CLOSE", targetNotionalUsd: 0, reason: "take profit" },
          { market: "USA", action: "OPEN_LONG", targetNotionalUsd: 1000, reason: "oversized request" },
        ],
      },
      portfolio,
      snapshots,
      rawMarkets,
      limits: DEFAULT_ARENA_RISK_LIMITS, // 75% of $500 = $375 per market cap
    });

    assert.equal(res.rejected.length, 0);
    assert.equal(res.planned.length, 2);
    assert.equal(res.planned[0].action, "CLOSE");
    assert.equal(res.planned[0].side, "Long");
    assert.equal(res.planned[0].reduceOnly, true);
    assert.equal(res.planned[1].action, "OPEN_LONG");
    assert.equal(res.planned[1].notionalUsd, 375); // capped from $1000 to 75% of $500
    assert.ok(res.planned[1].sizeRaw > 0n);
  });
});

describe("arena: RuleBot & mock LLM providers", () => {
  it("generates deterministic carry + Polymarket signals on tight books", () => {
    const packet: ArenaDataPacket = {
      timestampIso: "2027-01-01T14:00:00Z",
      env: "mainnet",
      macro: { mortgage30yPct: 6.25, mortgage30yDate: "2026-12-31", mortgage30yChangeBps4w: -12 },
      markets: [
        makeSnap("Miami", 65540, {
          spreadBps: 5,
          liveAnnualFundingPct: 48.0,
          return14dPct: -0.5,
          return30dPct: -0.9,
        }),
        makeSnap("USA", 65536, {
          spreadBps: 18,
          liveAnnualFundingPct: -35.0,
          polymarketDivergenceBps: 110,
        }),
        makeSnap("NYC", 65537, {
          spreadBps: 105, // too wide for RuleBot (>75 bps)
          liveAnnualFundingPct: -80.0,
        }),
      ],
    };

    const decision = runRuleBot(packet, makePortfolio());
    assert.equal(decision.actions.length, 2);
    const byCity = Object.fromEntries(decision.actions.map((a) => [a.market, a]));
    assert.equal(byCity.Miami.action, "OPEN_SHORT");
    assert.equal(byCity.USA.action, "OPEN_LONG");
    assert.equal(byCity.NYC, undefined);

    const claudeCfg: CompetitorConfig = {
      id: "claude",
      name: "Claude",
      kind: "claude",
      model: "claude-sonnet-4-5",
      color: "#e8b96b",
      tagline: "Anthropic",
      accountId: null,
      agentPrivateKeyEnv: null,
      apiKeyEnv: null,
      startingEquityUsd: 500,
    };
    const mockDec = buildMockLlmDecision(claudeCfg, packet, makePortfolio());
    assert.ok(mockDec.thesis.length > 10);
    assert.ok(mockDec.actions.length >= 1);
  });
});
