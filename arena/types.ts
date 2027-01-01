import type { EnvironmentName, OrderSide } from "../shared/parcl-v4.ts";

export const ARENA_HOUSING_MARKETS = [
  "USA",
  "NYC",
  "Chicago",
  "LosAngeles",
  "Miami",
  "Austin",
  "WashingtonDC",
  "SanFrancisco",
] as const;

export type ArenaHousingMarket = (typeof ARENA_HOUSING_MARKETS)[number];

export type CompetitorKind = "claude" | "gpt" | "gemini" | "grok" | "rulebot";

export interface CompetitorConfig {
  id: string;
  name: string;
  kind: CompetitorKind;
  model: string;
  color: string;
  tagline: string;
  accountId: number | null;
  agentPrivateKeyEnv: string | null;
  apiKeyEnv: string | null;
  startingEquityUsd: number;
}

export interface ArenaRiskLimits {
  maxGrossLeverage: number;
  maxMarketNotionalPct: number;
  maxMarketNotionalUsd: number;
  maxSpreadBps: number;
  minTradeUsd: number;
  maxSlippageBps: number;
  postOnly: boolean;
}

export interface ArenaConfig {
  env: EnvironmentName;
  arenaTitle: string;
  risk: ArenaRiskLimits;
  competitors: CompetitorConfig[];
}

export interface HousingMarketSnapshot {
  marketId: number;
  name: ArenaHousingMarket;
  status: string;
  oracleStatus: string;
  indexPriceUsd: number;
  markPriceUsd: number;
  bestBidUsd: number | null;
  bestAskUsd: number | null;
  spreadBps: number | null;
  bidDepth1PctUsd: number;
  askDepth1PctUsd: number;
  markVsIndexBps: number;
  liveAnnualFundingPct: number;
  realized7dAnnualFundingPct: number | null;
  realized30dAnnualFundingPct: number | null;
  return7dPct: number | null;
  return14dPct: number | null;
  return30dPct: number | null;
  return90dPct: number | null;
  openInterestUsd: number;
  polymarketImpliedUsd: number | null;
  polymarketDivergenceBps: number | null;
  polymarketProbAboveIndex: number | null;
  polymarketSettlementIso: string | null;
  polymarketTailCensored: boolean;
}

export interface MacroSnapshot {
  mortgage30yPct: number | null;
  mortgage30yDate: string | null;
  mortgage30yChangeBps4w: number | null;
}

export interface ArenaDataPacket {
  timestampIso: string;
  env: EnvironmentName;
  macro: MacroSnapshot;
  markets: HousingMarketSnapshot[];
}

export interface LivePositionSnapshot {
  marketId: number;
  market: ArenaHousingMarket;
  side: OrderSide;
  sizeSqft: number;
  entryPriceUsd: number;
  markPriceUsd: number;
  notionalUsd: number;
  unrealizedPnlUsd: number;
  unrealizedPnlPct: number;
}

export interface AccountPortfolioSnapshot {
  accountId: number | null;
  collateralUsd: number;
  availableCollateralUsd: number;
  unrealizedPnlUsd: number;
  equityUsd: number;
  grossNotionalUsd: number;
  grossLeverage: number;
  positions: LivePositionSnapshot[];
}

export type DecisionActionType = "OPEN_LONG" | "OPEN_SHORT" | "CLOSE" | "HOLD";

export interface AgentMarketAction {
  market: string;
  action: DecisionActionType;
  targetNotionalUsd: number;
  reason: string;
}

export interface AgentDecision {
  thesis: string;
  actions: AgentMarketAction[];
  rawModel?: string;
}

export interface PlannedOrder {
  marketId: number;
  market: ArenaHousingMarket;
  action: Exclude<DecisionActionType, "HOLD">;
  side: OrderSide;
  reduceOnly: boolean;
  notionalUsd: number;
  sizeRaw: bigint;
  limitPriceRaw: bigint;
  orderType: "Limit" | "Market";
  postOnly: boolean;
  reason: string;
}

export interface RiskCheckResult {
  planned: PlannedOrder[];
  rejected: Array<{ market: string; action: string; reason: string }>;
}

export interface ExecutedOrderRecord {
  market: ArenaHousingMarket;
  action: Exclude<DecisionActionType, "HOLD">;
  side: OrderSide;
  notionalUsd: number;
  priceUsd: number;
  status: "simulated" | "submitted" | "filled" | "failed";
  txHash: string | null;
  error: string | null;
  reason: string;
}

export interface EquityPoint {
  timestampIso: string;
  equityUsd: number;
  returnPct: number;
  grossLeverage: number;
}

export interface DecisionFeedEntry {
  id: string;
  timestampIso: string;
  competitorId: string;
  competitorName: string;
  competitorColor: string;
  model: string;
  thesis: string;
  orders: ExecutedOrderRecord[];
  rejectedCount: number;
}

export interface CompetitorState {
  id: string;
  name: string;
  kind: CompetitorKind;
  model: string;
  color: string;
  tagline: string;
  accountId: number | null;
  startingEquityUsd: number;
  portfolio: AccountPortfolioSnapshot;
  returnPct: number;
  totalDecisions: number;
  totalOrdersSubmitted: number;
  lastThesis: string | null;
  lastUpdatedIso: string;
  equityHistory: EquityPoint[];
}

export interface ArenaState {
  schemaVersion: 1;
  arenaTitle: string;
  env: EnvironmentName;
  mode: "dry_run" | "live";
  disclaimer: string;
  updatedAtIso: string;
  macro: MacroSnapshot;
  markets: HousingMarketSnapshot[];
  competitors: CompetitorState[];
  feed: DecisionFeedEntry[];
}
