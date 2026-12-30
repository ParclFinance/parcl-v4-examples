import {
  FUNDING_SCALE,
  priceToNumber,
  sizeToNumber,
  type FundingHistoryPoint,
  type Market,
  type OracleHistoryPoint,
  type OrderbookResponse,
} from "../../shared/parcl-v4.ts";

// ---------------------------------------------------------------------------
// Public API Endpoints & Constants
// ---------------------------------------------------------------------------

export const GAMMA_API_URL = "https://gamma-api.polymarket.com";
export const CLOB_API_URL = "https://clob.polymarket.com";
export const DATA_API_URL = "https://data-api.polymarket.com";

export const PARCL_REAL_ESTATE_CITIES = [
  "USA",
  "NYC",
  "Chicago",
  "LosAngeles",
  "Miami",
  "Austin",
  "WashingtonDC",
  "SanFrancisco",
] as const;

export type ParclCityMarket = (typeof PARCL_REAL_ESTATE_CITIES)[number];

export const DISCLAIMER_TEXT =
  "DISCLAIMER: Open-source research & backtesting tool for educational purposes only — NOT financial advice. " +
  "Cross-venue housing pricing carries material basis risk (open-ended bracket tail censoring, Parcl City vs. Metro index definitions, " +
  "discretization between binary brackets and linear perpetuals), hourly funding-rate carry risk, " +
  "and thin orderbook liquidity limits on both venues. Verify exact contract specs before trading.";

// ---------------------------------------------------------------------------
// External API Response Shapes
// ---------------------------------------------------------------------------

export interface ParclFeeTier {
  asset_class: string;
  maker_fee_bps: number;
  taker_fee_bps: number;
  min_volume_30d: number;
  min_volume_30d_usd: string;
}

export interface ParclFeeTiersResponse {
  tier_count: number;
  tiers: ParclFeeTier[];
}

export interface GammaMarketRaw {
  id: string;
  question?: string;
  groupItemTitle?: string;
  clobTokenIds?: string | string[];
  outcomePrices?: string | string[];
  bestBid?: number | string | null;
  bestAsk?: number | string | null;
  makerBaseFee?: number | null;
  takerBaseFee?: number | null;
  feeType?: string | null;
  feesEnabled?: boolean;
  closed?: boolean;
  active?: boolean;
}

export interface GammaEventRaw {
  id: string;
  slug?: string;
  title?: string;
  description?: string;
  startDate?: string;
  endDate?: string;
  closed?: boolean;
  active?: boolean;
  markets?: GammaMarketRaw[];
}

export interface PolymarketBookLevel {
  price: string;
  size: string;
}

export interface PolymarketBookResponse {
  market?: string;
  asset_id?: string;
  bids: PolymarketBookLevel[];
  asks: PolymarketBookLevel[];
  tick_size?: string;
  min_order_size?: string;
  neg_risk?: boolean;
}

export interface PolymarketFeeRateResponse {
  base_fee: number;
}

export interface PolymarketPricePoint {
  timestamp: number; // Unix seconds
  price: number; // 0..1
  resolution_seconds?: number;
}

// ---------------------------------------------------------------------------
// Parsed Domain Types
// ---------------------------------------------------------------------------

export interface BracketBounds {
  lowUsd: number | null; // null => lower open tail (< highUsd)
  highUsd: number | null; // null => upper open tail (> lowUsd)
}

export interface ParsedBracket {
  marketId: string;
  label: string;
  question: string;
  lowUsd: number | null;
  highUsd: number | null;
  yesTokenId: string;
  noTokenId: string | null;
  outcomeYesPrice: number;
  gammaBestBid: number | null;
  gammaBestAsk: number | null;
  takerBaseFee: number;
  feesEnabled: boolean;
  closed: boolean;
}

export interface ParsedPolymarketEvent {
  eventId: string;
  slug: string;
  title: string;
  description: string;
  city: ParclCityMarket;
  sqftMultiplier: number;
  startDateIso: string | null;
  settlementDateIso: string;
  endDateIso: string | null;
  closed: boolean;
  active: boolean;
  brackets: ParsedBracket[];
}

// ---------------------------------------------------------------------------
// Orderbook Walking Types
// ---------------------------------------------------------------------------

export interface BookLevelNumeric {
  price: number;
  size: number;
}

export interface BookWalkResult {
  side: "buy" | "sell";
  requestedNotionalUsd: number;
  filledNotionalUsd: number;
  filledShares: number;
  fillRatio: number;
  bestPrice: number | null;
  vwapPrice: number | null;
  worstFillPrice: number | null;
  levelsConsumed: number;
  slippageFromBestBps: number | null;
  totalBookDepthUsd: number;
}

export interface ParclBookExecution {
  side: "Long" | "Short";
  bestBid: number | null;
  bestAsk: number | null;
  midPrice: number | null;
  topSpreadBps: number | null;
  entryWalk: BookWalkResult;
  exitWalk: BookWalkResult;
  entryHalfSpreadAndSlippageBps: number;
  exitHalfSpreadAndSlippageBps: number;
  roundTripSpreadAndSlippageBps: number;
}

export interface PolymarketBracketExecution {
  bracket: ParsedBracket;
  bestBid: number | null;
  bestAsk: number | null;
  midPrice: number;
  topSpreadProb: number | null;
  buyWalk: BookWalkResult;
  sellWalk: BookWalkResult;
  baseFeeBps: number;
  tickSize: number | null;
  minOrderSize: number | null;
}

// ---------------------------------------------------------------------------
// Distribution, Cost Model & Opportunity Types
// ---------------------------------------------------------------------------

export interface DistributionSummary {
  stepUsd: number;
  minBoundaryUsd: number;
  maxBoundaryUsd: number;
  rawProbSum: number;
  impliedMidPerSqft: number;
  impliedBuyPerSqft: number;
  impliedSellPerSqft: number;
  impliedStdDevPerSqft: number;
  probAboveOracle: number;
  probBelowOracle: number;
  probAboveMark: number;
  probBelowMark: number;
  tailMassPct: number;
  isTailCensored: boolean;
  structuralBasisMismatch: boolean;
  structuralBasisGapPct: number;
  dominantBracketLabel: string;
  dominantBracketProb: number;
}

export interface CostBreakdown {
  parclFeePerSideBps: number;
  parclRoundTripFeeBps: number;
  parclBookSpreadSlipBps: number;
  parclFundingHourlyBps: number;
  hoursToSettlement: number;
  parclFundingCarryCostBps: number; // positive = cost, negative = carry earned
  polyBookSpreadSlipBps: number;
  polyImpliedShiftBps: number;
  polyFeeModel: string;
  polyFeeBps: number;
  totalParclOnlyCostBps: number;
  totalCrossVenueCostBps: number;
}

export interface LiveArbitrageOpportunity {
  eventId: string;
  title: string;
  city: ParclCityMarket;
  parclMarketId: number;
  sqftMultiplier: number;
  settlementDateIso: string;
  daysToSettlement: number;
  notionalUsd: number;
  parclOraclePerSqft: number;
  parclMarkPerSqft: number;
  parclBestBidPerSqft: number | null;
  parclBestAskPerSqft: number | null;
  parclAnnualFundingPct: number;
  distribution: DistributionSummary;
  direction: "LONG_PARCL_SHORT_POLY" | "SHORT_PARCL_LONG_POLY" | "NEUTRAL";
  grossDivergenceBps: number; // signed: (polyMid - parclMark) / parclMark * 10_000
  grossEdgeBps: number; // abs(grossDivergenceBps)
  costs: CostBreakdown;
  netParclOnlyEdgeBps: number;
  netCrossVenueEdgeBps: number;
  netCrossVenueUsd: number;
  parclFillRatio: number;
  polyAvgFillRatio: number;
  flags: string[];
  actionable: boolean;
}

export interface LiveScanReport {
  timestampIso: string;
  mode: "live";
  disclaimer: string;
  config: {
    notionalUsd: number;
    minEdgeBps: number;
    parclMaker: boolean;
    parclFeePerSideBps: number;
    parclFeeSource: string;
    polyFeeOverrideBps: number | null;
    polyFeeModelSummary: string;
  };
  eventsScanned: number;
  eventsMatched: number;
  opportunities: LiveArbitrageOpportunity[];
}

// ---------------------------------------------------------------------------
// Backtest Types
// ---------------------------------------------------------------------------

export interface BacktestConfig {
  notionalUsd: number;
  minEdgeBps: number;
  parclMaker: boolean;
  polyMaker?: boolean;
  excludeFunding?: boolean;
  parclFeePerSideBps: number;
  polyFeeOverrideBps: number | null;
  defaultParclSpreadSlipBps: number;
  defaultPolySpreadSlipBps: number;
  defaultPolyBaseFeeBps: number;
  maxTailMassPct: number;
  minProbSum?: number;
  maxProbSum?: number;
}

export interface BacktestDailyPoint {
  dateIso: string;
  timestampSec: number;
  parclOraclePerSqft: number;
  polyImpliedPerSqft: number;
  divergenceBps: number; // (poly - oracle) / oracle * 10_000
  probAboveOracle: number;
  tailMassPct: number;
  isTailCensored: boolean;
  rawProbSum: number;
  dominantBracketProb: number;
  weightedOneMinusP: number;
}

export interface BacktestTrade {
  eventId: string;
  city: ParclCityMarket;
  settlementDateIso: string;
  settlementStatus: "SETTLED" | "MTM_ACTIVE";
  entryDateIso: string;
  exitDateIso: string;
  holdingDays: number;
  direction: "LONG_PARCL_SHORT_POLY" | "SHORT_PARCL_LONG_POLY";
  entryOraclePerSqft: number;
  entryPolyImpliedPerSqft: number;
  exitOraclePerSqft: number;
  exitPolyImpliedPerSqft: number;
  entryGrossDivergenceBps: number;
  stripCapitalRatio: number;
  isEarlyExit: boolean;
  polyLegs: number;
  parclGrossPnlBps: number;
  basisGrossConvergenceBps: number;
  parclFeeBps: number;
  parclSpreadSlipBps: number;
  fundingCarryCostBps: number;
  fundingSource: "onchain_hourly" | "live_proxy" | "excluded";
  fundingObservedHours: number;
  polySpreadSlipBps: number;
  polyFeeBps: number;
  parclOnlyNetPnlBps: number;
  parclOnlyNetPnlUsd: number;
  crossVenueNetPnlBps: number;
  crossVenueNetPnlUsd: number;
}

export interface BacktestEventResult {
  eventId: string;
  title: string;
  city: ParclCityMarket;
  sqftMultiplier: number;
  settlementDateIso: string;
  settlementStatus: "SETTLED" | "MTM_ACTIVE";
  daysObserved: number;
  maxAbsDivergenceBps: number;
  meanAbsDivergenceBps: number;
  finalOraclePerSqft: number | null;
  finalOracleHomeUsd: number | null;
  winningOrLeadingBracket: string | null;
  settlementMatchesBracket: boolean | null;
  skippedReason: string | null;
  trades: BacktestTrade[];
  dailySeries: BacktestDailyPoint[];
}

export interface BacktestSummary {
  totalEventsEvaluated: number;
  eventsWithData: number;
  totalTrades: number;
  notionalPerTradeUsd: number;
  avgEntryGrossEdgeBps: number;
  avgParclGrossPnlBps: number;
  avgBasisGrossConvergenceBps: number;
  avgTotalCostParclOnlyBps: number;
  avgTotalCostCrossVenueBps: number;
  avgParclOnlyNetPnlBps: number;
  medianParclOnlyNetPnlBps: number;
  totalParclOnlyNetPnlUsd: number;
  parclOnlyWinRatePct: number;
  avgCrossVenueNetPnlBps: number;
  medianCrossVenueNetPnlBps: number;
  totalCrossVenueNetPnlUsd: number;
  crossVenueWinRatePct: number;
  maxDrawdownCrossVenueUsd: number;
}

export interface BacktestReport {
  timestampIso: string;
  mode: "backtest";
  disclaimer: string;
  config: BacktestConfig & {
    maxEvents: number;
    parclFeeSource: string;
    polyFeeModelSummary: string;
    fundingSourceSummary: string;
  };
  summary: BacktestSummary;
  events: BacktestEventResult[];
}

// ---------------------------------------------------------------------------
// 1. Robust Parsers (City, Sqft Multiplier, Settlement Date, Bracket Bounds)
// ---------------------------------------------------------------------------

const CITY_PATTERNS: Array<{ city: ParclCityMarket; regex: RegExp }> = [
  { city: "NYC", regex: /\b(?:new\s+york\s+city|nyc)\b/i },
  { city: "SanFrancisco", regex: /\b(?:san\s+francisco|sf\s+metro|sf\s+bay)\b/i },
  { city: "LosAngeles", regex: /\b(?:los\s+angeles|la\s+metro)\b/i },
  {
    city: "WashingtonDC",
    regex: /\b(?:washington,?\s*d\.?c\.?|dc\s+metro|washington\s+dc)\b/i,
  },
  { city: "Miami", regex: /\bmiami\b/i },
  { city: "Austin", regex: /\baustin\b/i },
  { city: "Chicago", regex: /\bchicago\b/i },
  {
    city: "USA",
    regex: /\b(?:united\s+states|in\s+the\s+u\.?s\.?a?\.?|u\.s\.\s+median|usa)\b/i,
  },
];

export function parseCityToParclMarket(
  title: string,
  description = "",
): ParclCityMarket | null {
  for (const text of [title, description]) {
    if (!text) continue;
    for (const { city, regex } of CITY_PATTERNS) {
      if (regex.test(text)) return city;
    }
    // Secondary check for standalone "LA" or "DC" in title only
    if (text === title) {
      if (/\bLA\b/.test(text)) return "LosAngeles";
      if (/\bDC\b/.test(text)) return "WashingtonDC";
      if (/\bUS\b/.test(text)) return "USA";
    }
  }
  return null;
}

export function parseSqftMultiplier(description: string): number | null {
  if (!description) return null;
  const patterns = [
    /multiplying[^.]*?\bby\s+([\d,]+(?:\.\d+)?)\b/i,
    /\bby\s+([\d,]+(?:\.\d+)?)\s*(?:square\s*feet|sq\.?\s*ft\.?|sqft)\b/i,
    /median\s+(?:home\s+size|square\s+footage)[^.\d]*([\d,]+(?:\.\d+)?)\s*(?:square\s*feet|sq\.?\s*ft\.?|sqft)?/i,
  ];
  for (const regex of patterns) {
    const m = description.match(regex);
    if (m?.[1]) {
      const value = Number(m[1].replace(/,/g, ""));
      if (Number.isFinite(value) && value >= 100 && value <= 25_000) {
        return value;
      }
    }
  }
  return null;
}

const MONTH_INDEX: Record<string, number> = {
  january: 0,
  jan: 0,
  february: 1,
  feb: 1,
  march: 2,
  mar: 2,
  april: 3,
  apr: 3,
  may: 4,
  june: 5,
  jun: 5,
  july: 6,
  jul: 6,
  august: 7,
  aug: 7,
  september: 8,
  sep: 8,
  sept: 8,
  october: 9,
  oct: 9,
  november: 10,
  nov: 10,
  december: 11,
  dec: 11,
};

/**
 * Parse the Parcl Labs publication / settlement date.
 * Prefers the explicit "Month DD, YYYY" date in the description (e.g. December 31, 2026)
 * over Gamma's fallback `endDate` (which is often 10-11 days later for fallback grace periods).
 * Anchors to 13:00:00Z (~8:00 AM ET, right after the 7:50 AM ET Parcl Labs print).
 */
export function parseSettlementDate(
  title: string,
  description: string,
  fallbackEndDate?: string | null,
): Date | null {
  const fullDateRegex =
    /(?:on|for)\s+(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+(\d{1,2}),?\s+(\d{4})/i;
  for (const text of [description, title]) {
    const m = text.match(fullDateRegex);
    if (m) {
      const month = MONTH_INDEX[m[1].toLowerCase()];
      const day = Number(m[2]);
      const year = Number(m[3]);
      if (month !== undefined && day >= 1 && day <= 31 && year >= 2020) {
        return new Date(Date.UTC(year, month, day, 13, 0, 0));
      }
    }
  }

  // Fallback: Month + Day in title, year inferred from fallbackEndDate
  const shortDateRegex =
    /on\s+(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+(\d{1,2})\b/i;
  const sm = title.match(shortDateRegex);
  if (sm && fallbackEndDate) {
    const fallback = new Date(fallbackEndDate);
    if (!Number.isNaN(fallback.getTime())) {
      const month = MONTH_INDEX[sm[1].toLowerCase()];
      const day = Number(sm[2]);
      let year = fallback.getUTCFullYear();
      // Handle Dec 31 event whose fallbackEndDate is in January of the following year
      if (month === 11 && fallback.getUTCMonth() === 0) {
        year -= 1;
      }
      if (month !== undefined && day >= 1 && day <= 31) {
        return new Date(Date.UTC(year, month, day, 13, 0, 0));
      }
    }
  }

  if (fallbackEndDate) {
    const d = new Date(fallbackEndDate);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}

function parseDollarToken(
  rawNum: string,
  suffix: string | undefined,
  inheritedSuffix?: string,
): number | null {
  const num = Number(rawNum.replace(/,/g, ""));
  if (!Number.isFinite(num) || num < 0) return null;
  const effSuffix = (suffix || "").toLowerCase() || (inheritedSuffix || "").toLowerCase();
  if (effSuffix === "m") return num * 1_000_000;
  if (effSuffix === "k") return num * 1_000;
  return num;
}

/**
 * Parse Polymarket housing bracket labels and questions into USD [lowUsd, highUsd].
 * Handles:
 *   - "<$445K", "<$1.115M", "<1.154m", "less than $445,000"
 *   - "$445K - $458K", "$1.115M - $1.126M", "1.154 - 1.172m", "between $445,000 and $458,000"
 *   - ">$900K", ">1.262m", "$510K+", "$1.168M+", "$870K or more", "more than $900,000"
 */
export function parseBracketBounds(
  label: string,
  question = "",
): BracketBounds | null {
  const candidates = [label.trim(), question.trim()].filter(Boolean);

  for (const raw of candidates) {
    // 1. Range: "$445K - $458K", "1.154 - 1.172m", "between $445,000 and $458,000"
    const rangeMatch = raw.match(
      /(?:between\s+)?\$?\s*([\d,]+(?:\.\d+)?)\s*([kKmM])?\s*(?:-|–|—|\bto\b|\band\b)\s*\$?\s*([\d,]+(?:\.\d+)?)\s*([kKmM])?/i,
    );
    if (rangeMatch) {
      const leftRaw = rangeMatch[1];
      const leftSuf = rangeMatch[2];
      const rightRaw = rangeMatch[3];
      const rightSuf = rangeMatch[4];
      // Inherit suffix if left omitted it (e.g. "1.154 - 1.172m" or "809 - 830K")
      const leftValRaw = Number(leftRaw.replace(/,/g, ""));
      const inherited =
        !leftSuf && rightSuf && leftValRaw < 10_000 ? rightSuf : undefined;
      const lowUsd = parseDollarToken(leftRaw, leftSuf, inherited);
      const highUsd = parseDollarToken(rightRaw, rightSuf);
      if (lowUsd !== null && highUsd !== null && highUsd > lowUsd) {
        return { lowUsd, highUsd };
      }
    }

    // 2. Lower open tail: "<$445K", "<1.154m", "less than $445,000", "below $445K"
    const lowerMatch = raw.match(
      /(?:<=?|less\s+than|under|below)\s*\$?\s*([\d,]+(?:\.\d+)?)\s*([kKmM])?/i,
    );
    if (lowerMatch) {
      const highUsd = parseDollarToken(lowerMatch[1], lowerMatch[2]);
      if (highUsd !== null && highUsd > 0) {
        return { lowUsd: null, highUsd };
      }
    }

    // 3. Upper open tail: ">$900K", ">1.262m", "$510K+", "$1.168M+", "more than $900,000", "or more"
    const upperPrefixMatch = raw.match(
      /(?:>=?|more\s+than|greater\s+than|over|above|at\s+least)\s*\$?\s*([\d,]+(?:\.\d+)?)\s*([kKmM])?/i,
    );
    if (upperPrefixMatch) {
      const lowUsd = parseDollarToken(upperPrefixMatch[1], upperPrefixMatch[2]);
      if (lowUsd !== null && lowUsd > 0) {
        return { lowUsd, highUsd: null };
      }
    }

    const upperSuffixMatch = raw.match(
      /\$?\s*([\d,]+(?:\.\d+)?)\s*([kKmM])?\s*(?:\+|\bor\s+more\b|\bor\s+higher\b|\band\s+above\b)/i,
    );
    if (upperSuffixMatch) {
      const lowUsd = parseDollarToken(upperSuffixMatch[1], upperSuffixMatch[2]);
      if (lowUsd !== null && lowUsd > 0) {
        return { lowUsd, highUsd: null };
      }
    }
  }

  return null;
}

function parseJsonStringArray(val: string | string[] | undefined): string[] {
  if (Array.isArray(val)) return val.map(String);
  if (typeof val === "string" && val.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      return [];
    }
  }
  return [];
}

export function parsePolymarketEvent(raw: GammaEventRaw): ParsedPolymarketEvent | null {
  const title = raw.title ?? "";
  const description = raw.description ?? "";
  if (!/median\s+home\s+value/i.test(title) && !/parcl/i.test(description)) {
    return null;
  }

  const city = parseCityToParclMarket(title, description);
  const sqftMultiplier = parseSqftMultiplier(description);
  const settlementDate = parseSettlementDate(title, description, raw.endDate);
  if (!city || !sqftMultiplier || !settlementDate) return null;

  const parsedBrackets: ParsedBracket[] = [];
  for (const m of raw.markets ?? []) {
    const label = (m.groupItemTitle ?? "").trim();
    const question = (m.question ?? "").trim();
    const bounds = parseBracketBounds(label, question);
    const tokenIds = parseJsonStringArray(m.clobTokenIds);
    const prices = parseJsonStringArray(m.outcomePrices);
    if (!bounds || tokenIds.length === 0) continue;

    const yesPrice = Number(prices[0] ?? 0);
    const bestBid =
      m.bestBid !== undefined && m.bestBid !== null && Number.isFinite(Number(m.bestBid))
        ? Number(m.bestBid)
        : null;
    const bestAsk =
      m.bestAsk !== undefined && m.bestAsk !== null && Number.isFinite(Number(m.bestAsk))
        ? Number(m.bestAsk)
        : null;

    parsedBrackets.push({
      marketId: String(m.id),
      label: label || question,
      question,
      lowUsd: bounds.lowUsd,
      highUsd: bounds.highUsd,
      yesTokenId: tokenIds[0],
      noTokenId: tokenIds[1] ?? null,
      outcomeYesPrice: Number.isFinite(yesPrice) ? Math.max(0, Math.min(1, yesPrice)) : 0,
      gammaBestBid: bestBid,
      gammaBestAsk: bestAsk,
      takerBaseFee: typeof m.takerBaseFee === "number" ? m.takerBaseFee : 0,
      feesEnabled: m.feesEnabled !== false,
      closed: Boolean(m.closed),
    });
  }

  if (parsedBrackets.length < 2) return null;

  parsedBrackets.sort((a, b) => {
    const aLow = a.lowUsd ?? -Infinity;
    const bLow = b.lowUsd ?? -Infinity;
    if (aLow !== bLow) return aLow - bLow;
    return (a.highUsd ?? Infinity) - (b.highUsd ?? Infinity);
  });

  return {
    eventId: String(raw.id),
    slug: raw.slug ?? "",
    title,
    description,
    city,
    sqftMultiplier,
    startDateIso: raw.startDate ?? null,
    settlementDateIso: settlementDate.toISOString(),
    endDateIso: raw.endDate ?? null,
    closed: Boolean(raw.closed),
    active: Boolean(raw.active),
    brackets: parsedBrackets,
  };
}

// ---------------------------------------------------------------------------
// 2. Orderbook Depth Walkers (Parcl V4 L2 & Polymarket CLOB L2)
// ---------------------------------------------------------------------------

/**
 * Walk a numeric L2 orderbook side for a requested USD notional.
 * Always explicitly sorts asks ascending ("buy") and bids descending ("sell")
 * so callers never rely on API ordering (Polymarket CLOB returns bids ascending & asks descending).
 */
export function walkOrderbookUsd(
  levels: BookLevelNumeric[],
  side: "buy" | "sell",
  notionalUsd: number,
): BookWalkResult {
  const valid = levels
    .filter((l) => Number.isFinite(l.price) && l.price > 0 && Number.isFinite(l.size) && l.size > 0)
    .sort((a, b) => (side === "buy" ? a.price - b.price : b.price - a.price));

  const totalBookDepthUsd = valid.reduce((acc, l) => acc + l.price * l.size, 0);
  if (valid.length === 0 || notionalUsd <= 0) {
    return {
      side,
      requestedNotionalUsd: notionalUsd,
      filledNotionalUsd: 0,
      filledShares: 0,
      fillRatio: 0,
      bestPrice: valid[0]?.price ?? null,
      vwapPrice: null,
      worstFillPrice: null,
      levelsConsumed: 0,
      slippageFromBestBps: null,
      totalBookDepthUsd,
    };
  }

  let remainingUsd = notionalUsd;
  let filledUsd = 0;
  let filledShares = 0;
  let worstFillPrice = valid[0].price;
  let levelsConsumed = 0;

  for (const level of valid) {
    if (remainingUsd <= 1e-9) break;
    const levelUsd = level.price * level.size;
    levelsConsumed++;
    worstFillPrice = level.price;
    if (remainingUsd <= levelUsd) {
      filledShares += remainingUsd / level.price;
      filledUsd += remainingUsd;
      remainingUsd = 0;
      break;
    } else {
      filledShares += level.size;
      filledUsd += levelUsd;
      remainingUsd -= levelUsd;
    }
  }

  const bestPrice = valid[0].price;
  const vwapPrice = filledShares > 0 ? filledUsd / filledShares : null;
  const slippageFromBestBps =
    vwapPrice !== null && bestPrice > 0
      ? (Math.abs(vwapPrice - bestPrice) / bestPrice) * 10_000
      : null;

  return {
    side,
    requestedNotionalUsd: notionalUsd,
    filledNotionalUsd: filledUsd,
    filledShares,
    fillRatio: Math.min(1, filledUsd / notionalUsd),
    bestPrice,
    vwapPrice,
    worstFillPrice,
    levelsConsumed,
    slippageFromBestBps,
    totalBookDepthUsd,
  };
}

export function walkParclOrderbook(
  orderbook: OrderbookResponse,
  side: "Long" | "Short",
  notionalUsd: number,
): ParclBookExecution {
  const bids: BookLevelNumeric[] = (orderbook.bids ?? []).map((b) => ({
    price: priceToNumber(b.price),
    size: sizeToNumber(b.size),
  }));
  const asks: BookLevelNumeric[] = (orderbook.asks ?? []).map((a) => ({
    price: priceToNumber(a.price),
    size: sizeToNumber(a.size),
  }));

  const sortedBids = [...bids].sort((a, b) => b.price - a.price);
  const sortedAsks = [...asks].sort((a, b) => a.price - b.price);
  const bestBid = sortedBids[0]?.price ?? null;
  const bestAsk = sortedAsks[0]?.price ?? null;
  const midPrice =
    bestBid !== null && bestAsk !== null && bestAsk >= bestBid
      ? (bestBid + bestAsk) / 2
      : bestBid ?? bestAsk;
  const topSpreadBps =
    bestBid !== null && bestAsk !== null && midPrice && midPrice > 0
      ? ((bestAsk - bestBid) / midPrice) * 10_000
      : null;

  const entryWalk =
    side === "Long"
      ? walkOrderbookUsd(asks, "buy", notionalUsd)
      : walkOrderbookUsd(bids, "sell", notionalUsd);
  const exitWalk =
    side === "Long"
      ? walkOrderbookUsd(bids, "sell", notionalUsd)
      : walkOrderbookUsd(asks, "buy", notionalUsd);

  const entryHalfSpreadAndSlippageBps =
    entryWalk.vwapPrice !== null && midPrice && midPrice > 0
      ? (Math.abs(entryWalk.vwapPrice - midPrice) / midPrice) * 10_000
      : 0;
  const exitHalfSpreadAndSlippageBps =
    exitWalk.vwapPrice !== null && midPrice && midPrice > 0
      ? (Math.abs(exitWalk.vwapPrice - midPrice) / midPrice) * 10_000
      : 0;

  return {
    side,
    bestBid,
    bestAsk,
    midPrice,
    topSpreadBps,
    entryWalk,
    exitWalk,
    entryHalfSpreadAndSlippageBps,
    exitHalfSpreadAndSlippageBps,
    roundTripSpreadAndSlippageBps:
      entryHalfSpreadAndSlippageBps + exitHalfSpreadAndSlippageBps,
  };
}

export function walkPolymarketOrderbook(
  bracket: ParsedBracket,
  book: PolymarketBookResponse | null,
  notionalUsd: number,
  liveBaseFeeBps: number | null,
): PolymarketBracketExecution {
  const bids: BookLevelNumeric[] = (book?.bids ?? []).map((b) => ({
    price: Number(b.price),
    size: Number(b.size),
  }));
  const asks: BookLevelNumeric[] = (book?.asks ?? []).map((a) => ({
    price: Number(a.price),
    size: Number(a.size),
  }));

  const buyWalk = walkOrderbookUsd(asks, "buy", notionalUsd);
  const sellWalk = walkOrderbookUsd(bids, "sell", notionalUsd);

  const bestBid = sellWalk.bestPrice ?? bracket.gammaBestBid;
  const bestAsk = buyWalk.bestPrice ?? bracket.gammaBestAsk;
  const midPrice =
    bestBid !== null && bestAsk !== null && bestAsk >= bestBid
      ? (bestBid + bestAsk) / 2
      : bracket.outcomeYesPrice > 0
        ? bracket.outcomeYesPrice
        : bestBid ?? bestAsk ?? 0;

  const topSpreadProb =
    bestBid !== null && bestAsk !== null && bestAsk >= bestBid
      ? bestAsk - bestBid
      : null;

  const baseFeeBps =
    liveBaseFeeBps !== null
      ? liveBaseFeeBps
      : bracket.feesEnabled
        ? bracket.takerBaseFee
        : 0;

  return {
    bracket,
    bestBid,
    bestAsk,
    midPrice,
    topSpreadProb,
    buyWalk,
    sellWalk,
    baseFeeBps,
    tickSize: book?.tick_size ? Number(book.tick_size) : null,
    minOrderSize: book?.min_order_size ? Number(book.min_order_size) : null,
  };
}

// ---------------------------------------------------------------------------
// 3. Distribution, Implied $/sqft & Probability Calculator
// ---------------------------------------------------------------------------

export interface DistributionBracketInput {
  label: string;
  lowUsd: number | null;
  highUsd: number | null;
  midProb: number;
  execBidProb?: number | null;
  execAskProb?: number | null;
}

export function inferBracketStepUsd(brackets: DistributionBracketInput[]): number {
  const widths = brackets
    .filter((b) => b.lowUsd !== null && b.highUsd !== null && b.highUsd > b.lowUsd)
    .map((b) => (b.highUsd as number) - (b.lowUsd as number))
    .sort((a, b) => a - b);

  if (widths.length > 0) {
    return widths[Math.floor(widths.length / 2)];
  }
  const ref =
    brackets.find((b) => b.highUsd !== null)?.highUsd ??
    brackets.find((b) => b.lowUsd !== null)?.lowUsd ??
    100_000;
  return ref * 0.02;
}

export function bracketCenterUsd(
  bracket: Pick<DistributionBracketInput, "lowUsd" | "highUsd">,
  stepUsd: number,
): number {
  if (bracket.lowUsd !== null && bracket.highUsd !== null) {
    return (bracket.lowUsd + bracket.highUsd) / 2;
  }
  if (bracket.lowUsd === null && bracket.highUsd !== null) {
    return Math.max(0, bracket.highUsd - stepUsd / 2);
  }
  if (bracket.lowUsd !== null && bracket.highUsd === null) {
    return bracket.lowUsd + stepUsd / 2;
  }
  return 0;
}

function probAboveThreshold(
  brackets: DistributionBracketInput[],
  weights: number[],
  thresholdUsd: number,
  stepUsd: number,
): number {
  let above = 0;
  for (let i = 0; i < brackets.length; i++) {
    const b = brackets[i];
    const w = weights[i];
    if (w <= 0) continue;

    if (b.lowUsd !== null && b.highUsd !== null) {
      if (thresholdUsd <= b.lowUsd) {
        above += w;
      } else if (thresholdUsd < b.highUsd) {
        above += w * ((b.highUsd - thresholdUsd) / (b.highUsd - b.lowUsd));
      }
    } else if (b.lowUsd === null && b.highUsd !== null) {
      // Lower tail (< highUsd): approximate support as [max(0, highUsd - stepUsd), highUsd]
      if (thresholdUsd < b.highUsd) {
        const lowerEdge = Math.max(0, b.highUsd - stepUsd);
        if (thresholdUsd <= lowerEdge) {
          above += w;
        } else {
          above += w * ((b.highUsd - thresholdUsd) / Math.max(1e-9, b.highUsd - lowerEdge));
        }
      }
    } else if (b.lowUsd !== null && b.highUsd === null) {
      // Upper tail (> lowUsd): approximate support as [lowUsd, lowUsd + stepUsd]
      if (thresholdUsd <= b.lowUsd) {
        above += w;
      } else {
        const upperEdge = b.lowUsd + stepUsd;
        if (thresholdUsd < upperEdge) {
          above += w * ((upperEdge - thresholdUsd) / Math.max(1e-9, upperEdge - b.lowUsd));
        }
      }
    }
  }
  return Math.max(0, Math.min(1, above));
}

export function computeDistributionSummary(params: {
  brackets: DistributionBracketInput[];
  sqftMultiplier: number;
  parclOraclePerSqft: number;
  parclMarkPerSqft: number;
}): DistributionSummary {
  const { brackets, sqftMultiplier, parclOraclePerSqft, parclMarkPerSqft } = params;
  const stepUsd = inferBracketStepUsd(brackets);
  const centersPerSqft = brackets.map(
    (b) => bracketCenterUsd(b, stepUsd) / sqftMultiplier,
  );

  const rawProbs = brackets.map((b) => Math.max(0, b.midProb));
  const rawProbSum = rawProbs.reduce((a, b) => a + b, 0);
  const weights =
    rawProbSum > 0
      ? rawProbs.map((p) => p / rawProbSum)
      : brackets.map(() => 1 / Math.max(1, brackets.length));

  let impliedMidPerSqft = 0;
  for (let i = 0; i < brackets.length; i++) {
    impliedMidPerSqft += weights[i] * centersPerSqft[i];
  }

  let variance = 0;
  for (let i = 0; i < brackets.length; i++) {
    const diff = centersPerSqft[i] - impliedMidPerSqft;
    variance += weights[i] * diff * diff;
  }
  const impliedStdDevPerSqft = Math.sqrt(Math.max(0, variance));

  // Executable Buy (upper envelope) vs Executable Sell (lower envelope) implied $/sqft:
  // Buying upside tilts weights toward asks above mid and bids below mid; selling does the inverse.
  const buyRaw = brackets.map((b, i) => {
    const isUpper = centersPerSqft[i] >= impliedMidPerSqft;
    const p = isUpper
      ? b.execAskProb ?? b.midProb
      : b.execBidProb ?? b.midProb;
    return Math.max(0, p);
  });
  const sellRaw = brackets.map((b, i) => {
    const isUpper = centersPerSqft[i] >= impliedMidPerSqft;
    const p = isUpper
      ? b.execBidProb ?? b.midProb
      : b.execAskProb ?? b.midProb;
    return Math.max(0, p);
  });
  const buySum = buyRaw.reduce((a, b) => a + b, 0);
  const sellSum = sellRaw.reduce((a, b) => a + b, 0);

  const impliedBuyPerSqft =
    buySum > 0
      ? buyRaw.reduce((acc, p, i) => acc + (p / buySum) * centersPerSqft[i], 0)
      : impliedMidPerSqft;
  const impliedSellPerSqft =
    sellSum > 0
      ? sellRaw.reduce((acc, p, i) => acc + (p / sellSum) * centersPerSqft[i], 0)
      : impliedMidPerSqft;

  const oracleHomeUsd = parclOraclePerSqft * sqftMultiplier;
  const markHomeUsd = parclMarkPerSqft * sqftMultiplier;
  const probAboveOracle = probAboveThreshold(brackets, weights, oracleHomeUsd, stepUsd);
  const probAboveMark = probAboveThreshold(brackets, weights, markHomeUsd, stepUsd);

  let tailWeight = 0;
  let dominantIdx = 0;
  for (let i = 0; i < brackets.length; i++) {
    if (brackets[i].lowUsd === null || brackets[i].highUsd === null) {
      tailWeight += weights[i];
    }
    if (weights[i] > weights[dominantIdx]) {
      dominantIdx = i;
    }
  }

  const allBoundaries = brackets.flatMap((b) =>
    [b.lowUsd, b.highUsd].filter((v): v is number => v !== null),
  );
  const minBoundaryUsd = allBoundaries.length > 0 ? Math.min(...allBoundaries) : 0;
  const maxBoundaryUsd = allBoundaries.length > 0 ? Math.max(...allBoundaries) : 0;

  let structuralBasisGapPct = 0;
  if (oracleHomeUsd > 0 && minBoundaryUsd > 0 && maxBoundaryUsd > 0) {
    if (oracleHomeUsd < minBoundaryUsd) {
      structuralBasisGapPct = ((minBoundaryUsd - oracleHomeUsd) / oracleHomeUsd) * 100;
    } else if (oracleHomeUsd > maxBoundaryUsd) {
      structuralBasisGapPct = ((oracleHomeUsd - maxBoundaryUsd) / oracleHomeUsd) * 100;
    }
  }
  const structuralBasisMismatch = structuralBasisGapPct > 15;

  return {
    stepUsd,
    minBoundaryUsd,
    maxBoundaryUsd,
    rawProbSum,
    impliedMidPerSqft,
    impliedBuyPerSqft: Math.max(impliedMidPerSqft, impliedBuyPerSqft),
    impliedSellPerSqft: Math.min(impliedMidPerSqft, impliedSellPerSqft),
    impliedStdDevPerSqft,
    probAboveOracle,
    probBelowOracle: 1 - probAboveOracle,
    probAboveMark,
    probBelowMark: 1 - probAboveMark,
    tailMassPct: tailWeight * 100,
    isTailCensored: tailWeight * 100 >= 50,
    structuralBasisMismatch,
    structuralBasisGapPct,
    dominantBracketLabel: brackets[dominantIdx]?.label ?? "N/A",
    dominantBracketProb: weights[dominantIdx] ?? 0,
  };
}

// ---------------------------------------------------------------------------
// 4. Cost Model (Parcl Fees, Funding Carry, Polymarket Dynamic Fees & Spreads)
// ---------------------------------------------------------------------------

/**
 * Compute Parcl V4 funding carry cost in bps over `hoursToSettlement`.
 * Protocol convention: `fundingRate` is hourly in 1e-9 units (`100_000` = 1 bp/hr).
 * Positive fundingRate => Long pays Short.
 * Return value sign convention: positive = cost (drag on PnL), negative = carry earned.
 */
export function computeParclFundingCarryCostBps(
  fundingRateRaw: string | bigint | number,
  side: "Long" | "Short",
  hoursToSettlement: number,
): { hourlyFundingBps: number; carryCostBps: number } {
  const hourlyFraction = Number(BigInt(fundingRateRaw)) / FUNDING_SCALE;
  const hourlyFundingBps = hourlyFraction * 10_000;
  const hours = Math.max(0, hoursToSettlement);
  const signedCostBps =
    side === "Long" ? hourlyFundingBps * hours : -hourlyFundingBps * hours;
  return { hourlyFundingBps, carryCostBps: signedCostBps };
}

/**
 * Integrate realized Parcl V4 hourly FundingApplied events over (entrySec, exitSec].
 * Sign convention: positive = cost (drag on PnL), negative = carry earned.
 * Falls back to constant `fallbackFundingRateRaw` only when `fundingHistory` is omitted or empty.
 */
export function computeRealizedFundingCarryCostBps(params: {
  fundingHistory?: FundingHistoryPoint[];
  fallbackFundingRateRaw: string | bigint | number;
  side: "Long" | "Short";
  entrySec: number;
  exitSec: number;
}): {
  carryCostBps: number;
  source: "onchain_hourly" | "live_proxy";
  observedHours: number;
} {
  const { fundingHistory, fallbackFundingRateRaw, side, entrySec, exitSec } = params;
  const entryMs = entrySec * 1000;
  const exitMs = exitSec * 1000;

  if (fundingHistory && fundingHistory.length > 0 && exitMs > entryMs) {
    let sumRateBps = 0;
    let observedHours = 0;
    for (const pt of fundingHistory) {
      if (pt.timestamp > entryMs && pt.timestamp <= exitMs) {
        sumRateBps += (Number(BigInt(pt.fundingRate)) / FUNDING_SCALE) * 10_000;
        observedHours++;
      }
    }
    if (observedHours > 0) {
      return {
        carryCostBps: side === "Long" ? sumRateBps : -sumRateBps,
        source: "onchain_hourly",
        observedHours,
      };
    }
  }

  const holdingHours = Math.max(24, (exitSec - entrySec) / 3600);
  const fallback = computeParclFundingCarryCostBps(
    fallbackFundingRateRaw,
    side,
    holdingHours,
  );
  return {
    carryCostBps: fallback.carryCostBps,
    source: "live_proxy",
    observedHours: 0,
  };
}

/**
 * Polymarket standard CLOB dynamic taker fee formula:
 *   feeUsd = shares * feeRate * p * (1 - p), where feeRate = baseFeeBps / 10_000.
 * For a trade of `notionalUsd = shares * p`, this simplifies to:
 *   feeUsd = notionalUsd * feeRate * (1 - p), i.e., `feeBps = baseFeeBps * (1 - p)` on notional,
 *   or `baseFeeBps * p * (1 - p)` on $1 max payout.
 *
 * When `flatOverrideBps` is provided, charges a flat bps rate on trade notional instead.
 */
export function computePolymarketFeeUsd(params: {
  notionalUsd: number;
  executionPrice: number;
  baseFeeBps: number;
  flatOverrideBps?: number | null;
}): { feeUsd: number; feeBpsOfNotional: number } {
  const { notionalUsd, executionPrice, baseFeeBps, flatOverrideBps } = params;
  if (notionalUsd <= 0) return { feeUsd: 0, feeBpsOfNotional: 0 };

  if (flatOverrideBps !== undefined && flatOverrideBps !== null) {
    const feeUsd = notionalUsd * (flatOverrideBps / 10_000);
    return { feeUsd, feeBpsOfNotional: flatOverrideBps };
  }

  const p = Math.max(0.0001, Math.min(0.9999, executionPrice));
  const shares = notionalUsd / p;
  const feeRate = Math.max(0, baseFeeBps) / 10_000;
  const feeUsd = shares * feeRate * p * (1 - p);
  const feeBpsOfNotional = (feeUsd / notionalUsd) * 10_000;
  return { feeUsd, feeBpsOfNotional };
}

/**
 * Compute full live opportunity analysis for a matched Polymarket event + Parcl V4 market.
 */
export function analyzeLiveOpportunity(params: {
  event: ParsedPolymarketEvent;
  parclMarket: Market;
  parclOrderbook: OrderbookResponse;
  polyExecutions: PolymarketBracketExecution[];
  notionalUsd: number;
  minEdgeBps: number;
  parclMaker: boolean;
  parclFeePerSideBps: number;
  polyFeeOverrideBps: number | null;
  nowMs?: number;
}): LiveArbitrageOpportunity {
  const {
    event,
    parclMarket,
    parclOrderbook,
    polyExecutions,
    notionalUsd,
    minEdgeBps,
    parclMaker,
    parclFeePerSideBps,
    polyFeeOverrideBps,
  } = params;
  const nowMs = params.nowMs ?? Date.now();

  const parclOraclePerSqft = priceToNumber(parclMarket.oraclePrice);
  const parclMarkPerSqft = priceToNumber(parclMarket.markPrice);
  const parclBestBidPerSqft = parclMarket.bestBid ? priceToNumber(parclMarket.bestBid) : null;
  const parclBestAskPerSqft = parclMarket.bestAsk ? priceToNumber(parclMarket.bestAsk) : null;

  const distInputs: DistributionBracketInput[] = polyExecutions.map((pe) => ({
    label: pe.bracket.label,
    lowUsd: pe.bracket.lowUsd,
    highUsd: pe.bracket.highUsd,
    midProb: pe.midPrice,
    execBidProb: pe.sellWalk.vwapPrice ?? pe.bestBid,
    execAskProb: pe.buyWalk.vwapPrice ?? pe.bestAsk,
  }));

  const distribution = computeDistributionSummary({
    brackets: distInputs,
    sqftMultiplier: event.sqftMultiplier,
    parclOraclePerSqft,
    parclMarkPerSqft,
  });

  const grossDivergenceBps =
    parclMarkPerSqft > 0
      ? ((distribution.impliedMidPerSqft - parclMarkPerSqft) / parclMarkPerSqft) * 10_000
      : 0;
  const grossEdgeBps = Math.abs(grossDivergenceBps);

  const direction: LiveArbitrageOpportunity["direction"] =
    grossDivergenceBps > 1e-6
      ? "LONG_PARCL_SHORT_POLY"
      : grossDivergenceBps < -1e-6
        ? "SHORT_PARCL_LONG_POLY"
        : "NEUTRAL";
  const parclSide: "Long" | "Short" =
    direction === "SHORT_PARCL_LONG_POLY" ? "Short" : "Long";

  // 1. Parcl V4 orderbook walk
  const parclExec = walkParclOrderbook(parclOrderbook, parclSide, notionalUsd);
  const parclBookSpreadSlipBps = parclMaker ? 0 : parclExec.roundTripSpreadAndSlippageBps;
  const parclRoundTripFeeBps = 2 * parclFeePerSideBps;

  // 2. Parcl V4 funding carry over remaining hours to settlement
  const settlementMs = Date.parse(event.settlementDateIso);
  const hoursToSettlement = Math.max(0, (settlementMs - nowMs) / 3_600_000);
  const daysToSettlement = hoursToSettlement / 24;
  const { hourlyFundingBps, carryCostBps: parclFundingCarryCostBps } =
    computeParclFundingCarryCostBps(parclMarket.fundingRate, parclSide, hoursToSettlement);
  const parclAnnualFundingPct = (hourlyFundingBps / 10_000) * 24 * 365 * 100;

  // 3. Polymarket CLOB spread/slippage & dynamic fee drag scaled to linear home-index notional.
  // Replicating $1 of linear home-index exposure across [kMin, kMax] requires capital ratio
  // kappa = (I - kMin)/S (long Poly) or (kMax - I)/S (short Poly), typically 3%–10% of linear notional.
  const kMinPerSqft = (distribution.minBoundaryUsd - distribution.stepUsd / 2) / event.sqftMultiplier;
  const kMaxPerSqft = (distribution.maxBoundaryUsd + distribution.stepUsd / 2) / event.sqftMultiplier;
  const stripCapitalRatio =
    parclMarkPerSqft > 0
      ? Math.max(
          0.01,
          Math.min(
            1,
            direction === "SHORT_PARCL_LONG_POLY"
              ? (distribution.impliedMidPerSqft - kMinPerSqft) / parclMarkPerSqft
              : (kMaxPerSqft - distribution.impliedMidPerSqft) / parclMarkPerSqft,
          ),
        )
      : 0.05;

  const rawProbSum = polyExecutions.reduce((s, pe) => s + Math.max(0, pe.midPrice), 0);
  let polyTotalFeeUsd = 0;
  let polyWeightedFillRatio = 0;
  let observedBaseFeeBps = 0;

  for (const pe of polyExecutions) {
    const w = rawProbSum > 0 ? Math.max(0, pe.midPrice) / rawProbSum : 0;
    if (w <= 0) continue;
    observedBaseFeeBps = Math.max(observedBaseFeeBps, pe.baseFeeBps);

    // If Short Polymarket upside, we hit bids on upper/dominant brackets; if Long Polymarket, we lift asks.
    const polyWalk =
      direction === "LONG_PARCL_SHORT_POLY" ? pe.sellWalk : pe.buyWalk;
    const execPrice = polyWalk.vwapPrice ?? (direction === "LONG_PARCL_SHORT_POLY" ? pe.bestBid : pe.bestAsk) ?? pe.midPrice;

    polyWeightedFillRatio += w * (polyWalk.fillRatio > 0 ? polyWalk.fillRatio : 0);

    const allocNotional = notionalUsd * stripCapitalRatio * w;
    const { feeUsd } = computePolymarketFeeUsd({
      notionalUsd: allocNotional,
      executionPrice: execPrice,
      baseFeeBps: pe.baseFeeBps,
      flatOverrideBps: polyFeeOverrideBps,
    });
    polyTotalFeeUsd += feeUsd;
  }

  const polyImpliedShiftBps =
    parclMarkPerSqft > 0
      ? direction === "LONG_PARCL_SHORT_POLY"
        ? ((distribution.impliedMidPerSqft - distribution.impliedSellPerSqft) / parclMarkPerSqft) *
          10_000
        : ((distribution.impliedBuyPerSqft - distribution.impliedMidPerSqft) / parclMarkPerSqft) *
          10_000
      : 0;

  const polyBookSpreadSlipBps = Math.max(0, polyImpliedShiftBps);
  const polyFeeBps = notionalUsd > 0 ? (polyTotalFeeUsd / notionalUsd) * 10_000 : 0;
  const polyFeeModel =
    polyFeeOverrideBps !== null
      ? `flat override (${polyFeeOverrideBps} bps)`
      : `CLOB dynamic curve (base_fee=${observedBaseFeeBps}, fee=C*(base/1e4)*p*(1-p))`;

  const totalParclOnlyCostBps =
    parclRoundTripFeeBps + parclBookSpreadSlipBps + parclFundingCarryCostBps;
  const totalCrossVenueCostBps =
    totalParclOnlyCostBps + polyBookSpreadSlipBps + polyFeeBps;

  const netParclOnlyEdgeBps = grossEdgeBps - totalParclOnlyCostBps;
  const netCrossVenueEdgeBps = grossEdgeBps - totalCrossVenueCostBps;
  const netCrossVenueUsd = (notionalUsd * netCrossVenueEdgeBps) / 10_000;

  const flags: string[] = [];
  if (distribution.isTailCensored) {
    flags.push(`TAIL_CENSORED(${distribution.tailMassPct.toFixed(0)}%)`);
  }
  if (distribution.structuralBasisMismatch) {
    flags.push(`INDEX_BASIS_GAP(${distribution.structuralBasisGapPct.toFixed(1)}%)`);
  }
  if (parclExec.entryWalk.fillRatio < 0.99 || parclExec.exitWalk.fillRatio < 0.99) {
    flags.push(`THIN_PARCL_BOOK(${Math.round(Math.min(parclExec.entryWalk.fillRatio, parclExec.exitWalk.fillRatio) * 100)}%)`);
  }
  if (polyWeightedFillRatio < 0.95) {
    flags.push(`THIN_POLY_BOOK(${Math.round(polyWeightedFillRatio * 100)}%)`);
  }
  if (Math.abs(distribution.rawProbSum - 1) > 0.08) {
    flags.push(`POLY_SUM=${distribution.rawProbSum.toFixed(2)}`);
  }

  const actionable =
    netCrossVenueEdgeBps >= minEdgeBps &&
    !distribution.isTailCensored &&
    !distribution.structuralBasisMismatch &&
    parclExec.entryWalk.fillRatio >= 0.95;

  return {
    eventId: event.eventId,
    title: event.title,
    city: event.city,
    parclMarketId: parclMarket.marketId,
    sqftMultiplier: event.sqftMultiplier,
    settlementDateIso: event.settlementDateIso,
    daysToSettlement,
    notionalUsd,
    parclOraclePerSqft,
    parclMarkPerSqft,
    parclBestBidPerSqft,
    parclBestAskPerSqft,
    parclAnnualFundingPct,
    distribution,
    direction,
    grossDivergenceBps,
    grossEdgeBps,
    costs: {
      parclFeePerSideBps,
      parclRoundTripFeeBps,
      parclBookSpreadSlipBps,
      parclFundingHourlyBps: hourlyFundingBps,
      hoursToSettlement,
      parclFundingCarryCostBps,
      polyBookSpreadSlipBps,
      polyImpliedShiftBps,
      polyFeeModel,
      polyFeeBps,
      totalParclOnlyCostBps,
      totalCrossVenueCostBps,
    },
    netParclOnlyEdgeBps,
    netCrossVenueEdgeBps,
    netCrossVenueUsd,
    parclFillRatio: Math.min(parclExec.entryWalk.fillRatio, parclExec.exitWalk.fillRatio),
    polyAvgFillRatio: polyWeightedFillRatio,
    flags,
    actionable,
  };
}

// ---------------------------------------------------------------------------
// 5. Historical Backtest Engine (Pure Simulation + Replay)
// ---------------------------------------------------------------------------

/**
 * Find the latest price point at or before `targetSec`, within `maxStaleSec`.
 * Guarantees zero lookahead bias when aligning hourly Polymarket data to daily Parcl oracle prints.
 */
export function lookupPriceAtOrBefore(
  sortedPoints: PolymarketPricePoint[],
  targetSec: number,
  maxStaleSec = 48 * 3600,
): number | null {
  if (sortedPoints.length === 0) return null;
  let lo = 0;
  let hi = sortedPoints.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sortedPoints[mid].timestamp <= targetSec) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (best === -1) return null;
  const pt = sortedPoints[best];
  if (targetSec - pt.timestamp > maxStaleSec) return null;
  return pt.price;
}

export function simulateEventBacktest(params: {
  event: ParsedPolymarketEvent;
  oracleHistory: OracleHistoryPoint[];
  bracketHistories: Map<string, PolymarketPricePoint[]>;
  fundingRateRaw: string | bigint | number;
  fundingHistory?: FundingHistoryPoint[];
  parclSpreadSlipBps: number;
  polySpreadSlipBps: number;
  polyBaseFeeBps: number;
  config: BacktestConfig;
  nowSec?: number;
}): BacktestEventResult {
  const {
    event,
    oracleHistory,
    bracketHistories,
    fundingRateRaw,
    fundingHistory,
    parclSpreadSlipBps,
    polySpreadSlipBps,
    polyBaseFeeBps,
    config,
  } = params;
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const settlementSec = Math.floor(Date.parse(event.settlementDateIso) / 1000);
  const startSec = event.startDateIso
    ? Math.floor(Date.parse(event.startDateIso) / 1000)
    : settlementSec - 95 * 86_400;
  const settlementStatus: "SETTLED" | "MTM_ACTIVE" =
    event.closed || settlementSec <= nowSec ? "SETTLED" : "MTM_ACTIVE";

  // Sort oracle points ascending and filter to the event's active lifespan
  const sortedOracle = [...oracleHistory]
    .map((p) => ({ time: p.time, priceUsd: priceToNumber(p.price) }))
    .filter((p) => p.priceUsd > 0)
    .sort((a, b) => a.time - b.time);

  // Ensure every bracket history is sorted ascending by timestamp
  const sortedBracketHist = new Map<string, PolymarketPricePoint[]>();
  for (const [tokenId, pts] of bracketHistories.entries()) {
    sortedBracketHist.set(
      tokenId,
      [...pts].sort((a, b) => a.timestamp - b.timestamp),
    );
  }

  // Settlement oracle price: closest oracle print on/around settlementSec (or latest print if active)
  const cutoffSec = Math.min(settlementSec + 86_400, nowSec + 86_400);
  const relevantOracle = sortedOracle.filter(
    (p) => p.time >= startSec - 86_400 && p.time <= cutoffSec,
  );

  // Build daily aligned series (strictly causal: Polymarket point <= oracle print timestamp)
  const dailySeries: BacktestDailyPoint[] = [];
  for (const op of relevantOracle) {
    if (op.time > settlementSec) continue;

    const bracketInputs: DistributionBracketInput[] = [];
    let observedBrackets = 0;
    for (const b of event.brackets) {
      const hist = sortedBracketHist.get(b.yesTokenId) ?? [];
      const p = lookupPriceAtOrBefore(hist, op.time, 72 * 3600);
      if (p !== null) observedBrackets++;
      bracketInputs.push({
        label: b.label,
        lowUsd: b.lowUsd,
        highUsd: b.highUsd,
        midProb: p ?? 0,
      });
    }

    // Require at least half of brackets to have live price points and total prob mass >= 0.50
    if (observedBrackets < Math.ceil(event.brackets.length / 2)) continue;
    const rawProbSum = bracketInputs.reduce((s, b) => s + b.midProb, 0);
    if (rawProbSum < 0.5) continue;

    const dist = computeDistributionSummary({
      brackets: bracketInputs,
      sqftMultiplier: event.sqftMultiplier,
      parclOraclePerSqft: op.priceUsd,
      parclMarkPerSqft: op.priceUsd,
    });

    const divergenceBps =
      ((dist.impliedMidPerSqft - op.priceUsd) / op.priceUsd) * 10_000;
    const weightedOneMinusP = bracketInputs.reduce((acc, b) => {
      if (b.midProb <= 0) return acc;
      const w = b.midProb / rawProbSum;
      const clampedP = Math.max(0.05, Math.min(0.95, b.midProb));
      return acc + w * (1 - clampedP);
    }, 0);

    dailySeries.push({
      dateIso: new Date(op.time * 1000).toISOString().slice(0, 10),
      timestampSec: op.time,
      parclOraclePerSqft: op.priceUsd,
      polyImpliedPerSqft: dist.impliedMidPerSqft,
      divergenceBps,
      probAboveOracle: dist.probAboveOracle,
      tailMassPct: dist.tailMassPct,
      isTailCensored: dist.tailMassPct >= config.maxTailMassPct,
      rawProbSum: dist.rawProbSum,
      dominantBracketProb: dist.dominantBracketProb,
      weightedOneMinusP,
    });
  }

  // Determine final settlement oracle price & check bracket alignment
  const settlementOraclePoint =
    relevantOracle.filter((p) => p.time <= settlementSec + 86_400).slice(-1)[0] ?? null;
  const finalOraclePerSqft = settlementOraclePoint?.priceUsd ?? null;
  const finalOracleHomeUsd =
    finalOraclePerSqft !== null ? finalOraclePerSqft * event.sqftMultiplier : null;

  const winningBracket = [...event.brackets].sort(
    (a, b) => b.outcomeYesPrice - a.outcomeYesPrice,
  )[0];
  let settlementMatchesBracket: boolean | null = null;
  if (finalOracleHomeUsd !== null && winningBracket) {
    const lowOk = winningBracket.lowUsd === null || finalOracleHomeUsd >= winningBracket.lowUsd;
    const highOk = winningBracket.highUsd === null || finalOracleHomeUsd < winningBracket.highUsd;
    settlementMatchesBracket = lowOk && highOk;
  }

  // Detect structural index basis mismatch (e.g., Miami City vs Miami Metro >15% outside brackets)
  if (dailySeries.length < 2) {
    return {
      eventId: event.eventId,
      title: event.title,
      city: event.city,
      sqftMultiplier: event.sqftMultiplier,
      settlementDateIso: event.settlementDateIso,
      settlementStatus,
      daysObserved: dailySeries.length,
      maxAbsDivergenceBps: 0,
      meanAbsDivergenceBps: 0,
      finalOraclePerSqft,
      finalOracleHomeUsd,
      winningOrLeadingBracket: winningBracket?.label ?? null,
      settlementMatchesBracket,
      skippedReason: "Insufficient Polymarket v2 price history (<2 aligned days)",
      trades: [],
      dailySeries,
    };
  }

  const firstDistCheck = computeDistributionSummary({
    brackets: event.brackets.map((b) => ({
      label: b.label,
      lowUsd: b.lowUsd,
      highUsd: b.highUsd,
      midProb: 1 / event.brackets.length,
    })),
    sqftMultiplier: event.sqftMultiplier,
    parclOraclePerSqft: dailySeries[0].parclOraclePerSqft,
    parclMarkPerSqft: dailySeries[0].parclOraclePerSqft,
  });

  if (firstDistCheck.structuralBasisMismatch) {
    return {
      eventId: event.eventId,
      title: event.title,
      city: event.city,
      sqftMultiplier: event.sqftMultiplier,
      settlementDateIso: event.settlementDateIso,
      settlementStatus,
      daysObserved: dailySeries.length,
      maxAbsDivergenceBps: Math.max(...dailySeries.map((d) => Math.abs(d.divergenceBps))),
      meanAbsDivergenceBps:
        dailySeries.reduce((s, d) => s + Math.abs(d.divergenceBps), 0) / dailySeries.length,
      finalOraclePerSqft,
      finalOracleHomeUsd,
      winningOrLeadingBracket: winningBracket?.label ?? null,
      settlementMatchesBracket,
      skippedReason: `Structural index basis mismatch (${firstDistCheck.structuralBasisGapPct.toFixed(1)}% outside bracket range)`,
      trades: [],
      dailySeries,
    };
  }

  // Simulate non-overlapping hold-to-convergence / hold-to-settlement trades:
  // Enter when |divergenceBps| >= minEdgeBps, !isTailCensored, and rawProbSum in [minProbSum, maxProbSum].
  // Exit when divergence converges within 25 bps (or flips sign) on a valid day OR at final settlement day.
  const minProbSum = config.minProbSum ?? 0.92;
  const maxProbSum = config.maxProbSum ?? 1.12;
  const kMinPerSqft =
    (firstDistCheck.minBoundaryUsd - firstDistCheck.stepUsd / 2) / event.sqftMultiplier;
  const kMaxPerSqft =
    (firstDistCheck.maxBoundaryUsd + firstDistCheck.stepUsd / 2) / event.sqftMultiplier;
  const isValidSum = (sum: number): boolean => sum >= minProbSum && sum <= maxProbSum;

  const trades: BacktestTrade[] = [];
  const lastIdx = dailySeries.length - 1;
  let i = 0;

  while (i < lastIdx) {
    const entry = dailySeries[i];
    if (
      entry.isTailCensored ||
      !isValidSum(entry.rawProbSum) ||
      Math.abs(entry.divergenceBps) < config.minEdgeBps
    ) {
      i++;
      continue;
    }

    const direction: BacktestTrade["direction"] =
      entry.divergenceBps > 0 ? "LONG_PARCL_SHORT_POLY" : "SHORT_PARCL_LONG_POLY";
    const sideSign = direction === "LONG_PARCL_SHORT_POLY" ? 1 : -1;
    const parclSide: "Long" | "Short" = sideSign === 1 ? "Long" : "Short";

    // Walk forward to find exit: convergence (|div| <= 25 bps or sign flip) on a valid uncensored day or final day
    let exitIdx = lastIdx;
    for (let j = i + 1; j <= lastIdx; j++) {
      const pt = dailySeries[j];
      const sameSign = sideSign * pt.divergenceBps > 0;
      if (
        (!sameSign || Math.abs(pt.divergenceBps) <= 25) &&
        !pt.isTailCensored &&
        isValidSum(pt.rawProbSum)
      ) {
        exitIdx = j;
        break;
      }
    }

    const exit = dailySeries[exitIdx];
    const holdingHours = Math.max(24, (exit.timestampSec - entry.timestampSec) / 3600);
    const holdingDays = holdingHours / 24;
    const isEarlyExit = exitIdx < lastIdx;
    const polyLegs = isEarlyExit ? 2 : 1;

    const parclGrossPnlBps =
      (sideSign * (exit.parclOraclePerSqft - entry.parclOraclePerSqft) / entry.parclOraclePerSqft) *
      10_000;

    // Cross-venue linearized basis convergence:
    // Long Parcl + Short Poly Implied => ((O_exit - O_entry) - (I_exit - I_entry)) / O_entry
    const basisGrossConvergenceBps =
      (sideSign *
        ((exit.parclOraclePerSqft - entry.parclOraclePerSqft) -
          (exit.polyImpliedPerSqft - entry.polyImpliedPerSqft)) /
        entry.parclOraclePerSqft) *
      10_000;

    // Static linear-replicating strip capital ratio kappa = Poly USD deployed / $1 linear home notional
    const stripCapitalRatio = Math.max(
      0.01,
      Math.min(
        1,
        direction === "SHORT_PARCL_LONG_POLY"
          ? (entry.polyImpliedPerSqft - kMinPerSqft) / entry.parclOraclePerSqft
          : (kMaxPerSqft - entry.polyImpliedPerSqft) / entry.parclOraclePerSqft,
      ),
    );

    const parclFeeBps = 2 * config.parclFeePerSideBps;
    const effParclSpreadBps = config.parclMaker ? 0 : parclSpreadSlipBps;
    let fundingCarryCostBps = 0;
    let fundingSource: BacktestTrade["fundingSource"] = "excluded";
    let fundingObservedHours = 0;
    if (!config.excludeFunding) {
      const realized = computeRealizedFundingCarryCostBps({
        fundingHistory,
        fallbackFundingRateRaw: fundingRateRaw,
        side: parclSide,
        entrySec: entry.timestampSec,
        exitSec: exit.timestampSec,
      });
      fundingCarryCostBps = realized.carryCostBps;
      fundingSource = realized.source;
      fundingObservedHours = realized.observedHours;
    }

    // Probability-weighted strip taker fee across all brackets: sum_i w_i * base_fee * (1 - p_i)
    const polyFeePremBps =
      config.polyFeeOverrideBps !== null
        ? config.polyFeeOverrideBps
        : polyBaseFeeBps * entry.weightedOneMinusP;
    const effPolyFeeBps = config.polyMaker ? 0 : stripCapitalRatio * polyFeePremBps * polyLegs;
    const effPolySpreadSlipBps = config.polyMaker ? 0 : polySpreadSlipBps * polyLegs;

    const parclOnlyNetPnlBps =
      parclGrossPnlBps - parclFeeBps - effParclSpreadBps - fundingCarryCostBps;
    const crossVenueNetPnlBps =
      basisGrossConvergenceBps -
      parclFeeBps -
      effParclSpreadBps -
      fundingCarryCostBps -
      effPolySpreadSlipBps -
      effPolyFeeBps;

    trades.push({
      eventId: event.eventId,
      city: event.city,
      settlementDateIso: event.settlementDateIso,
      settlementStatus,
      entryDateIso: entry.dateIso,
      exitDateIso: exit.dateIso,
      holdingDays,
      direction,
      entryOraclePerSqft: entry.parclOraclePerSqft,
      entryPolyImpliedPerSqft: entry.polyImpliedPerSqft,
      exitOraclePerSqft: exit.parclOraclePerSqft,
      exitPolyImpliedPerSqft: exit.polyImpliedPerSqft,
      entryGrossDivergenceBps: Math.abs(entry.divergenceBps),
      stripCapitalRatio,
      isEarlyExit,
      polyLegs,
      parclGrossPnlBps,
      basisGrossConvergenceBps,
      parclFeeBps,
      parclSpreadSlipBps: effParclSpreadBps,
      fundingCarryCostBps,
      fundingSource,
      fundingObservedHours,
      polySpreadSlipBps: effPolySpreadSlipBps,
      polyFeeBps: effPolyFeeBps,
      parclOnlyNetPnlBps,
      parclOnlyNetPnlUsd: (config.notionalUsd * parclOnlyNetPnlBps) / 10_000,
      crossVenueNetPnlBps,
      crossVenueNetPnlUsd: (config.notionalUsd * crossVenueNetPnlBps) / 10_000,
    });

    // Advance past exit day (no overlapping trades in same event)
    i = exitIdx + 1;
  }

  return {
    eventId: event.eventId,
    title: event.title,
    city: event.city,
    sqftMultiplier: event.sqftMultiplier,
    settlementDateIso: event.settlementDateIso,
    settlementStatus,
    daysObserved: dailySeries.length,
    maxAbsDivergenceBps: Math.max(...dailySeries.map((d) => Math.abs(d.divergenceBps))),
    meanAbsDivergenceBps:
      dailySeries.reduce((s, d) => s + Math.abs(d.divergenceBps), 0) / dailySeries.length,
    finalOraclePerSqft,
    finalOracleHomeUsd,
    winningOrLeadingBracket: winningBracket?.label ?? null,
    settlementMatchesBracket,
    skippedReason: null,
    trades,
    dailySeries,
  };
}

export function summarizeBacktest(
  events: BacktestEventResult[],
  notionalPerTradeUsd: number,
): BacktestSummary {
  const allTrades = events.flatMap((e) => e.trades);
  const eventsWithData = events.filter((e) => e.daysObserved >= 2).length;
  const n = allTrades.length;

  if (n === 0) {
    return {
      totalEventsEvaluated: events.length,
      eventsWithData,
      totalTrades: 0,
      notionalPerTradeUsd,
      avgEntryGrossEdgeBps: 0,
      avgParclGrossPnlBps: 0,
      avgBasisGrossConvergenceBps: 0,
      avgTotalCostParclOnlyBps: 0,
      avgTotalCostCrossVenueBps: 0,
      avgParclOnlyNetPnlBps: 0,
      medianParclOnlyNetPnlBps: 0,
      totalParclOnlyNetPnlUsd: 0,
      parclOnlyWinRatePct: 0,
      avgCrossVenueNetPnlBps: 0,
      medianCrossVenueNetPnlBps: 0,
      totalCrossVenueNetPnlUsd: 0,
      crossVenueWinRatePct: 0,
      maxDrawdownCrossVenueUsd: 0,
    };
  }

  const avg = (fn: (t: BacktestTrade) => number) =>
    allTrades.reduce((s, t) => s + fn(t), 0) / n;
  const median = (vals: number[]) => {
    const sorted = [...vals].sort((a, b) => a - b);
    const m = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2;
  };

  // Compute equity curve drawdown sorted chronologically by exit date
  const chronological = [...allTrades].sort((a, b) =>
    a.exitDateIso.localeCompare(b.exitDateIso),
  );
  let equity = 0;
  let peak = 0;
  let maxDd = 0;
  for (const t of chronological) {
    equity += t.crossVenueNetPnlUsd;
    if (equity > peak) peak = equity;
    if (peak - equity > maxDd) maxDd = peak - equity;
  }

  const parclWins = allTrades.filter((t) => t.parclOnlyNetPnlUsd > 0).length;
  const crossWins = allTrades.filter((t) => t.crossVenueNetPnlUsd > 0).length;

  return {
    totalEventsEvaluated: events.length,
    eventsWithData,
    totalTrades: n,
    notionalPerTradeUsd,
    avgEntryGrossEdgeBps: avg((t) => t.entryGrossDivergenceBps),
    avgParclGrossPnlBps: avg((t) => t.parclGrossPnlBps),
    avgBasisGrossConvergenceBps: avg((t) => t.basisGrossConvergenceBps),
    avgTotalCostParclOnlyBps: avg(
      (t) => t.parclFeeBps + t.parclSpreadSlipBps + t.fundingCarryCostBps,
    ),
    avgTotalCostCrossVenueBps: avg(
      (t) =>
        t.parclFeeBps +
        t.parclSpreadSlipBps +
        t.fundingCarryCostBps +
        t.polySpreadSlipBps +
        t.polyFeeBps,
    ),
    avgParclOnlyNetPnlBps: avg((t) => t.parclOnlyNetPnlBps),
    medianParclOnlyNetPnlBps: median(allTrades.map((t) => t.parclOnlyNetPnlBps)),
    totalParclOnlyNetPnlUsd: allTrades.reduce((s, t) => s + t.parclOnlyNetPnlUsd, 0),
    parclOnlyWinRatePct: (parclWins / n) * 100,
    avgCrossVenueNetPnlBps: avg((t) => t.crossVenueNetPnlBps),
    medianCrossVenueNetPnlBps: median(allTrades.map((t) => t.crossVenueNetPnlBps)),
    totalCrossVenueNetPnlUsd: allTrades.reduce((s, t) => s + t.crossVenueNetPnlUsd, 0),
    crossVenueWinRatePct: (crossWins / n) * 100,
    maxDrawdownCrossVenueUsd: maxDd,
  };
}

// ---------------------------------------------------------------------------
// 6. Public API Fetchers (Zero Dependencies, Native Node 24 fetch)
// ---------------------------------------------------------------------------

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 15_000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`HTTP ${res.status} for ${url}: ${txt.slice(0, 200)}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchParclFeeTiers(
  validatorUrl = "https://validator.v4.parcl.co",
): Promise<{ takerFeeBps: number; makerFeeBps: number; source: string }> {
  try {
    const data = await fetchJsonWithTimeout<ParclFeeTiersResponse>(
      `${validatorUrl.replace(/\/$/, "")}/v1/fee-tiers`,
    );
    const tier0 = (data.tiers ?? []).find(
      (t) => t.asset_class === "RealEstate" && t.min_volume_30d === 0,
    );
    if (tier0) {
      return {
        takerFeeBps: tier0.taker_fee_bps,
        makerFeeBps: tier0.maker_fee_bps,
        source: "live /v1/fee-tiers (RealEstate Tier-0)",
      };
    }
  } catch {
    // fallback to documented Tier-0 schedule
  }
  return {
    takerFeeBps: 10,
    makerFeeBps: 1,
    source: "fallback default (RealEstate Tier-0: 10 bps taker / 1 bp maker)",
  };
}

/**
 * Discover Parcl housing events on Polymarket using Gamma public-search.
 * Queries both `q=Parcl` and `q=median home value` (deduplicated by event ID)
 * so all 8 Parcl V4 cities are captured beyond Gamma's 50-result search cap.
 */
export async function discoverPolymarketHousingEvents(): Promise<GammaEventRaw[]> {
  const queries = ["Parcl", "median home value"];
  const results = await Promise.all(
    queries.map((q) =>
      fetchJsonWithTimeout<{ events?: GammaEventRaw[] }>(
        `${GAMMA_API_URL}/public-search?q=${encodeURIComponent(q)}&limit_per_type=50`,
      ).catch(() => ({ events: [] })),
    ),
  );

  const byId = new Map<string, GammaEventRaw>();
  for (const res of results) {
    for (const ev of res.events ?? []) {
      if (!ev?.id) continue;
      if (!/median\s+home\s+value/i.test(ev.title ?? "")) continue;
      if (!byId.has(String(ev.id))) {
        byId.set(String(ev.id), ev);
      }
    }
  }
  return Array.from(byId.values());
}

export async function fetchPolymarketEventDetail(
  eventId: string,
): Promise<GammaEventRaw> {
  return fetchJsonWithTimeout<GammaEventRaw>(`${GAMMA_API_URL}/events/${eventId}`);
}

export async function fetchPolymarketOrderbook(
  tokenId: string,
): Promise<PolymarketBookResponse | null> {
  try {
    return await fetchJsonWithTimeout<PolymarketBookResponse>(
      `${CLOB_API_URL}/book?token_id=${encodeURIComponent(tokenId)}`,
    );
  } catch {
    return null;
  }
}

export async function fetchPolymarketFeeRate(tokenId: string): Promise<number | null> {
  try {
    const res = await fetchJsonWithTimeout<PolymarketFeeRateResponse>(
      `${CLOB_API_URL}/fee-rate?token_id=${encodeURIComponent(tokenId)}`,
    );
    return typeof res.base_fee === "number" && Number.isFinite(res.base_fee)
      ? res.base_fee
      : null;
  } catch {
    return null;
  }
}

/**
 * Fetch Polymarket Data API v2 hourly price history across an arbitrary time span
 * by chunking into <= 14-day windows (API enforces max 15 days per request).
 */
export async function fetchPolymarketPriceHistoryChunked(params: {
  tokenId: string;
  startSec: number;
  endSec: number;
  bucketSeconds?: number;
  windowDays?: number;
}): Promise<PolymarketPricePoint[]> {
  const { tokenId, startSec, endSec } = params;
  const bucketSeconds = params.bucketSeconds ?? 3600;
  const windowSec = Math.min(14, Math.max(1, params.windowDays ?? 14)) * 86_400;

  if (endSec <= startSec) return [];

  const windows: Array<{ s: number; e: number }> = [];
  for (let s = startSec; s < endSec; s += windowSec) {
    windows.push({ s, e: Math.min(endSec, s + windowSec) });
  }

  const allPoints = new Map<number, PolymarketPricePoint>();
  // Fetch in small parallel batches of 4 to stay fast and polite
  for (let i = 0; i < windows.length; i += 4) {
    const batch = windows.slice(i, i + 4);
    const responses = await Promise.all(
      batch.map(({ s, e }) =>
        fetchJsonWithTimeout<{ data?: PolymarketPricePoint[] }>(
          `${DATA_API_URL}/v2/prices-history?token_id=${encodeURIComponent(tokenId)}&start=${s}&end=${e}&bucket_seconds=${bucketSeconds}`,
        ).catch(() => ({ data: [] })),
      ),
    );
    for (const r of responses) {
      for (const pt of r.data ?? []) {
        if (typeof pt.timestamp === "number" && typeof pt.price === "number") {
          allPoints.set(pt.timestamp, pt);
        }
      }
    }
  }

  return Array.from(allPoints.values()).sort((a, b) => a.timestamp - b.timestamp);
}

// ---------------------------------------------------------------------------
// 7. Report Formatters (Terminal Table, Markdown, JSON)
// ---------------------------------------------------------------------------

function fmtSigned(val: number, decimals = 1, suffix = ""): string {
  const sign = val >= 0 ? "+" : "";
  return `${sign}${val.toFixed(decimals)}${suffix}`;
}

function padRight(str: string, width: number): string {
  return str.length >= width ? str.slice(0, width) : str + " ".repeat(width - str.length);
}

function padLeft(str: string, width: number): string {
  return str.length >= width ? str.slice(0, width) : " ".repeat(width - str.length) + str;
}

export function formatLiveTable(report: LiveScanReport): string {
  const lines: string[] = [];
  lines.push("=".repeat(118));
  lines.push("POLYMARKET <-> PARCL V4 HOUSING ARBITRAGE & CROSS-VENUE PRICING SCANNER (LIVE)");
  lines.push("=".repeat(118));
  lines.push(report.disclaimer);
  lines.push("-".repeat(118));
  lines.push(
    `Timestamp: ${report.timestampIso} | Notional: $${report.config.notionalUsd} | Min Net Edge: ${report.config.minEdgeBps} bps`,
  );
  lines.push(
    `Parcl V4 Fee: ${report.config.parclFeePerSideBps} bps/side (${report.config.parclMaker ? "Maker" : "Taker"}, ${report.config.parclFeeSource})`,
  );
  lines.push(`Polymarket Fee Model: ${report.config.polyFeeModelSummary}`);
  lines.push(
    `Events Discovered: ${report.eventsScanned} active housing | Matched to Parcl V4: ${report.eventsMatched}`,
  );
  lines.push("-".repeat(118));

  if (report.opportunities.length === 0) {
    lines.push("No active Polymarket housing events matched Parcl V4 markets.");
    return lines.join("\n");
  }

  const header = [
    padRight("City", 13),
    padRight("Settle", 10),
    padLeft("Parcl$", 8),
    padLeft("Poly$", 8),
    padLeft("P(>Orc)", 7),
    padLeft("Gross", 8),
    padLeft("PrclCost", 9),
    padLeft("FundCost", 9),
    padLeft("PolyCost", 9),
    padLeft("NetPrcl", 9),
    padLeft("NetXVen", 9),
    padRight("Status / Flags", 22),
  ].join(" ");
  lines.push(header);
  lines.push("-".repeat(118));

  for (const op of report.opportunities) {
    const parclExecCost = op.costs.parclRoundTripFeeBps + op.costs.parclBookSpreadSlipBps;
    const polyCost = op.costs.polyBookSpreadSlipBps + op.costs.polyFeeBps;
    const status = op.actionable
      ? `ARB (${op.direction === "LONG_PARCL_SHORT_POLY" ? "L-Prcl" : "S-Prcl"})`
      : op.flags.length > 0
        ? op.flags.join(",")
        : "NO_EDGE";

    lines.push(
      [
        padRight(op.city, 13),
        padRight(op.settlementDateIso.slice(0, 10), 10),
        padLeft(`$${op.parclMarkPerSqft.toFixed(2)}`, 8),
        padLeft(`$${op.distribution.impliedMidPerSqft.toFixed(2)}`, 8),
        padLeft(`${(op.distribution.probAboveOracle * 100).toFixed(0)}%`, 7),
        padLeft(fmtSigned(op.grossDivergenceBps, 0, "bp"), 8),
        padLeft(`${parclExecCost.toFixed(0)}bp`, 9),
        padLeft(fmtSigned(op.costs.parclFundingCarryCostBps, 0, "bp"), 9),
        padLeft(`${polyCost.toFixed(0)}bp`, 9),
        padLeft(fmtSigned(op.netParclOnlyEdgeBps, 0, "bp"), 9),
        padLeft(fmtSigned(op.netCrossVenueEdgeBps, 0, "bp"), 9),
        padRight(status, 22),
      ].join(" "),
    );
  }

  lines.push("-".repeat(118));
  lines.push("Column Guide:");
  lines.push(
    "  Parcl$   = Parcl V4 Mark $/sqft | Poly$ = Polymarket implied expected $/sqft (mid) | P(>Orc) = Poly prob of settling > Parcl oracle",
  );
  lines.push(
    "  Gross    = (Poly$ - Parcl$) / Parcl$ in bps | PrclCost = Parcl RT fee + L2 book slip | FundCost = Parcl carry to settle (+ = cost, - = earned)",
  );
  lines.push(
    "  PolyCost = Polymarket CLOB L2 spread/slip + Polymarket fee | NetPrcl = |Gross| - PrclCost - FundCost | NetXVen = NetPrcl - PolyCost",
  );
  return lines.join("\n");
}

export function formatLiveMarkdown(report: LiveScanReport): string {
  const lines: string[] = [];
  lines.push("# Polymarket ↔ Parcl V4 Housing Arbitrage Live Scan");
  lines.push("");
  lines.push(`> **${report.disclaimer}**`);
  lines.push("");
  lines.push(`- **Timestamp:** ${report.timestampIso}`);
  lines.push(
    `- **Notional:** $${report.config.notionalUsd} | **Min Net Edge:** ${report.config.minEdgeBps} bps`,
  );
  lines.push(
    `- **Parcl V4 Fee:** ${report.config.parclFeePerSideBps} bps/side (${report.config.parclMaker ? "Maker" : "Taker"}, ${report.config.parclFeeSource})`,
  );
  lines.push(`- **Polymarket Fee Model:** ${report.config.polyFeeModelSummary}`);
  lines.push("");
  lines.push(
    "| City | Settle | Parcl Mark | Poly Mid (Sell–Buy) | P(>Oracle) | Gross Div | Parcl Fee+Slip | Funding Carry | Poly Slip+Fee | Net Parcl-Only | Net Cross-Venue | Flags |",
  );
  lines.push("|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|");

  for (const op of report.opportunities) {
    const parclExecCost = op.costs.parclRoundTripFeeBps + op.costs.parclBookSpreadSlipBps;
    const polyCost = op.costs.polyBookSpreadSlipBps + op.costs.polyFeeBps;
    lines.push(
      `| ${op.city} | ${op.settlementDateIso.slice(0, 10)} | $${op.parclMarkPerSqft.toFixed(2)} | $${op.distribution.impliedMidPerSqft.toFixed(2)} ($${op.distribution.impliedSellPerSqft.toFixed(2)}–$${op.distribution.impliedBuyPerSqft.toFixed(2)}) | ${(op.distribution.probAboveOracle * 100).toFixed(1)}% | ${fmtSigned(op.grossDivergenceBps, 1, " bps")} | ${parclExecCost.toFixed(1)} bps | ${fmtSigned(op.costs.parclFundingCarryCostBps, 1, " bps")} | ${polyCost.toFixed(1)} bps | ${fmtSigned(op.netParclOnlyEdgeBps, 1, " bps")} | ${fmtSigned(op.netCrossVenueEdgeBps, 1, " bps")} | ${op.actionable ? "ACTIONABLE" : op.flags.join(", ") || "—"} |`,
    );
  }
  return lines.join("\n");
}

export function formatBacktestTable(report: BacktestReport): string {
  const lines: string[] = [];
  lines.push("=".repeat(120));
  lines.push("POLYMARKET <-> PARCL V4 HISTORICAL HOUSING ARBITRAGE BACKTEST");
  lines.push("=".repeat(120));
  lines.push(report.disclaimer);
  lines.push("-".repeat(120));
  lines.push(
    `Timestamp: ${report.timestampIso} | Notional/Trade: $${report.config.notionalUsd} | Min Entry Div: ${report.config.minEdgeBps} bps | Max Events: ${report.config.maxEvents}`,
  );
  lines.push(
    `Parcl V4 Fee: ${report.config.parclFeePerSideBps} bps/side (${report.config.parclMaker ? "Maker" : "Taker"}, ${report.config.parclFeeSource})`,
  );
  lines.push(`Parcl V4 Funding: ${report.config.fundingSourceSummary}`);
  lines.push(`Polymarket Fee Model: ${report.config.polyFeeModelSummary}`);
  lines.push("-".repeat(120));

  const s = report.summary;
  lines.push("BACKTEST SUMMARY:");
  lines.push(
    `  Events Evaluated: ${s.totalEventsEvaluated} (${s.eventsWithData} with >=2 aligned days) | Total Simulated Trades: ${s.totalTrades}`,
  );
  lines.push(
    `  Avg Entry Gross Div: ${s.avgEntryGrossEdgeBps.toFixed(1)} bps | Avg Basis Gross Convergence: ${fmtSigned(s.avgBasisGrossConvergenceBps, 1, " bps")} | Avg Parcl Directional Gross: ${fmtSigned(s.avgParclGrossPnlBps, 1, " bps")}`,
  );
  lines.push(
    `  Avg Cost Drag -> Parcl-Only: ${s.avgTotalCostParclOnlyBps.toFixed(1)} bps | Full Cross-Venue (Parcl+Poly): ${s.avgTotalCostCrossVenueBps.toFixed(1)} bps`,
  );
  lines.push(
    `  Parcl-Only Signal Net PnL:  mean ${fmtSigned(s.avgParclOnlyNetPnlBps, 1, " bps")} | med ${fmtSigned(s.medianParclOnlyNetPnlBps, 1, " bps")} | Total: ${fmtSigned(s.totalParclOnlyNetPnlUsd, 2, " USD")} | Win Rate: ${s.parclOnlyWinRatePct.toFixed(1)}%`,
  );
  lines.push(
    `  Cross-Venue Arb Net PnL:    mean ${fmtSigned(s.avgCrossVenueNetPnlBps, 1, " bps")} | med ${fmtSigned(s.medianCrossVenueNetPnlBps, 1, " bps")} | Total: ${fmtSigned(s.totalCrossVenueNetPnlUsd, 2, " USD")} | Win Rate: ${s.crossVenueWinRatePct.toFixed(1)}% | Max DD: -$${s.maxDrawdownCrossVenueUsd.toFixed(2)}`,
  );
  lines.push("-".repeat(120));

  lines.push("EVENT SUMMARY:");
  lines.push(
    [
      padRight("EventID", 9),
      padRight("City", 13),
      padRight("Settle", 10),
      padRight("Status", 10),
      padLeft("Days", 5),
      padLeft("MaxDiv", 8),
      padLeft("MeanDiv", 8),
      padLeft("Trades", 6),
      padRight("Final Oracle vs Bracket", 36),
    ].join(" "),
  );
  lines.push("-".repeat(120));

  for (const ev of report.events) {
    const settleInfo =
      ev.skippedReason
        ? ev.skippedReason
        : ev.finalOracleHomeUsd !== null
          ? `$${Math.round(ev.finalOracleHomeUsd / 1000)}K vs ${ev.winningOrLeadingBracket ?? "?"} (${ev.settlementMatchesBracket ? "MATCH" : "DIFF"})`
          : "N/A";
    lines.push(
      [
        padRight(ev.eventId, 9),
        padRight(ev.city, 13),
        padRight(ev.settlementDateIso.slice(0, 10), 10),
        padRight(ev.settlementStatus, 10),
        padLeft(String(ev.daysObserved), 5),
        padLeft(`${ev.maxAbsDivergenceBps.toFixed(0)}bp`, 8),
        padLeft(`${ev.meanAbsDivergenceBps.toFixed(0)}bp`, 8),
        padLeft(String(ev.trades.length), 6),
        padRight(settleInfo, 36),
      ].join(" "),
    );
  }

  const trades = report.events.flatMap((e) => e.trades);
  if (trades.length > 0) {
    lines.push("-".repeat(120));
    lines.push("SIMULATED TRADES (GROSS VS. NET OF SPREAD, FEES & FUNDING):");
    lines.push(
      [
        padRight("City", 12),
        padRight("Entry->Exit", 22),
        padRight("Side", 7),
        padLeft("EntryDiv", 9),
        padLeft("BasisGrs", 9),
        padLeft("PrclGrs", 8),
        padLeft("Fund", 7),
        padLeft("Fees+Slp", 9),
        padLeft("NetPrcl", 9),
        padLeft("NetXVen", 9),
        padLeft("XVen$", 8),
      ].join(" "),
    );
    lines.push("-".repeat(120));

    for (const t of trades) {
      const nonFundCost =
        t.parclFeeBps + t.parclSpreadSlipBps + t.polySpreadSlipBps + t.polyFeeBps;
      lines.push(
        [
          padRight(t.city, 12),
          padRight(`${t.entryDateIso}->${t.exitDateIso}`, 22),
          padRight(t.direction === "LONG_PARCL_SHORT_POLY" ? "L-Prcl" : "S-Prcl", 7),
          padLeft(`${t.entryGrossDivergenceBps.toFixed(0)}bp`, 9),
          padLeft(fmtSigned(t.basisGrossConvergenceBps, 0, "bp"), 9),
          padLeft(fmtSigned(t.parclGrossPnlBps, 0, "bp"), 8),
          padLeft(fmtSigned(t.fundingCarryCostBps, 0, "bp"), 7),
          padLeft(`${nonFundCost.toFixed(0)}bp`, 9),
          padLeft(fmtSigned(t.parclOnlyNetPnlBps, 0, "bp"), 9),
          padLeft(fmtSigned(t.crossVenueNetPnlBps, 0, "bp"), 9),
          padLeft(fmtSigned(t.crossVenueNetPnlUsd, 2), 8),
        ].join(" "),
      );
    }
  }

  return lines.join("\n");
}

export function formatBacktestMarkdown(report: BacktestReport): string {
  const s = report.summary;
  const lines: string[] = [];
  lines.push("# Polymarket ↔ Parcl V4 Housing Arbitrage Backtest");
  lines.push("");
  lines.push(`> **${report.disclaimer}**`);
  lines.push("");
  lines.push(
    `- **Events:** ${s.totalEventsEvaluated} evaluated (${s.eventsWithData} with aligned history) | **Trades:** ${s.totalTrades}`,
  );
  lines.push(
    `- **Avg Gross Entry Divergence:** ${s.avgEntryGrossEdgeBps.toFixed(1)} bps | **Avg Basis Convergence:** ${fmtSigned(s.avgBasisGrossConvergenceBps, 1, " bps")}`,
  );
  lines.push(
    `- **Avg Cost Drag:** Parcl-Only ${s.avgTotalCostParclOnlyBps.toFixed(1)} bps | Cross-Venue ${s.avgTotalCostCrossVenueBps.toFixed(1)} bps`,
  );
  lines.push(
    `- **Parcl-Only Signal Net PnL:** mean ${fmtSigned(s.avgParclOnlyNetPnlBps, 1, " bps/trade")}, median ${fmtSigned(s.medianParclOnlyNetPnlBps, 1, " bps/trade")} (${fmtSigned(s.totalParclOnlyNetPnlUsd, 2, " USD")}, ${s.parclOnlyWinRatePct.toFixed(1)}% win rate)`,
  );
  lines.push(
    `- **Cross-Venue Net PnL:** mean ${fmtSigned(s.avgCrossVenueNetPnlBps, 1, " bps/trade")}, median ${fmtSigned(s.medianCrossVenueNetPnlBps, 1, " bps/trade")} (${fmtSigned(s.totalCrossVenueNetPnlUsd, 2, " USD")}, ${s.crossVenueWinRatePct.toFixed(1)}% win rate, max DD -$${s.maxDrawdownCrossVenueUsd.toFixed(2)})`,
  );
  lines.push("");
  lines.push(
    "| City | Window | Side | Entry Div | Basis Gross | Parcl Gross | Funding | Fees+Slip | Net Parcl-Only | Net Cross-Venue | Cross-Venue USD |",
  );
  lines.push("|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|");

  for (const t of report.events.flatMap((e) => e.trades)) {
    const nonFundCost =
      t.parclFeeBps + t.parclSpreadSlipBps + t.polySpreadSlipBps + t.polyFeeBps;
    lines.push(
      `| ${t.city} | ${t.entryDateIso}→${t.exitDateIso} | ${t.direction === "LONG_PARCL_SHORT_POLY" ? "Long Parcl" : "Short Parcl"} | ${t.entryGrossDivergenceBps.toFixed(0)} bps | ${fmtSigned(t.basisGrossConvergenceBps, 0, " bps")} | ${fmtSigned(t.parclGrossPnlBps, 0, " bps")} | ${fmtSigned(t.fundingCarryCostBps, 0, " bps")} | ${nonFundCost.toFixed(0)} bps | ${fmtSigned(t.parclOnlyNetPnlBps, 0, " bps")} | ${fmtSigned(t.crossVenueNetPnlBps, 0, " bps")} | ${fmtSigned(t.crossVenueNetPnlUsd, 2, "")} |`,
    );
  }
  return lines.join("\n");
}
