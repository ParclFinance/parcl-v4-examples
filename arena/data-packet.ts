import {
  computeDistributionSummary,
  discoverPolymarketHousingEvents,
  fetchPolymarketEventDetail,
  parsePolymarketEvent,
} from "../bots/polymarket-arb/analyzer.ts";
import {
  FUNDING_SCALE,
  ParclV4Client,
  computeSpreadBps,
  fundingRateToAnnualPct,
  priceToNumber,
  sizeToNumber,
  usdcToNumber,
  type Market,
  type OracleHistoryPoint,
  type OrderbookResponse,
} from "../shared/parcl-v4.ts";
import {
  ARENA_HOUSING_MARKETS,
  type AccountPortfolioSnapshot,
  type ArenaDataPacket,
  type ArenaHousingMarket,
  type HousingMarketSnapshot,
  type LivePositionSnapshot,
  type MacroSnapshot,
} from "./types.ts";

const HOUSING_SET = new Set<string>(ARENA_HOUSING_MARKETS);
const FRED_MORTGAGE30_CSV =
  "https://fred.stlouisfed.org/graph/fredgraph.csv?id=MORTGAGE30US";

function computeReturnPct(
  sortedPrices: Array<{ time: number; price: number }>,
  lookbackDays: number,
): number | null {
  if (sortedPrices.length < 2) return null;
  const latest = sortedPrices[sortedPrices.length - 1];
  const targetSec = latest.time - lookbackDays * 86_400;
  let ref = sortedPrices[0];
  for (const pt of sortedPrices) {
    if (pt.time <= targetSec) {
      ref = pt;
    } else {
      break;
    }
  }
  if (!ref || ref.price <= 0 || latest.time - ref.time < lookbackDays * 86_400 * 0.5) {
    return null;
  }
  return ((latest.price - ref.price) / ref.price) * 100;
}

function computeDepthWithinPct(
  book: OrderbookResponse,
  midUsd: number,
  pct: number,
): { bidDepthUsd: number; askDepthUsd: number } {
  if (midUsd <= 0) return { bidDepthUsd: 0, askDepthUsd: 0 };
  const minBid = midUsd * (1 - pct);
  const maxAsk = midUsd * (1 + pct);
  let bidDepthUsd = 0;
  let askDepthUsd = 0;
  for (const b of book.bids ?? []) {
    const p = priceToNumber(b.price);
    if (p >= minBid) bidDepthUsd += p * sizeToNumber(b.size);
  }
  for (const a of book.asks ?? []) {
    const p = priceToNumber(a.price);
    if (p <= maxAsk) askDepthUsd += p * sizeToNumber(a.size);
  }
  return { bidDepthUsd, askDepthUsd };
}

export async function fetchFredMortgage30y(): Promise<MacroSnapshot> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await fetch(FRED_MORTGAGE30_CSV, { signal: controller.signal });
    if (!res.ok) return { mortgage30yPct: null, mortgage30yDate: null, mortgage30yChangeBps4w: null };
    const text = await res.text();
    const rows = text
      .trim()
      .split(/\r?\n/)
      .slice(1)
      .map((line) => {
        const [date, val] = line.split(",");
        return { date, val: Number(val) };
      })
      .filter((r) => r.date && Number.isFinite(r.val));
    if (rows.length === 0) {
      return { mortgage30yPct: null, mortgage30yDate: null, mortgage30yChangeBps4w: null };
    }
    const latest = rows[rows.length - 1];
    const prior = rows.length >= 5 ? rows[rows.length - 5] : null;
    return {
      mortgage30yPct: latest.val,
      mortgage30yDate: latest.date,
      mortgage30yChangeBps4w: prior ? Math.round((latest.val - prior.val) * 100) : null,
    };
  } catch {
    return { mortgage30yPct: null, mortgage30yDate: null, mortgage30yChangeBps4w: null };
  } finally {
    clearTimeout(timer);
  }
}

interface PolyCityOverlay {
  impliedUsd: number;
  divergenceBps: number;
  probAboveIndex: number;
  settlementIso: string;
  tailCensored: boolean;
}

async function fetchPolymarketOverlays(
  marketByCity: Map<ArenaHousingMarket, Market>,
): Promise<Map<ArenaHousingMarket, PolyCityOverlay>> {
  const overlays = new Map<ArenaHousingMarket, PolyCityOverlay>();
  try {
    const rawEvents = await discoverPolymarketHousingEvents();
    const activeRaw = rawEvents.filter((e) => !e.closed && e.active !== false);
    const details = await Promise.all(
      activeRaw.map((e) => fetchPolymarketEventDetail(String(e.id)).catch(() => null)),
    );

    const nowMs = Date.now();
    // Prefer the nearest future settlement per city
    const candidates = details
      .map((d) => (d ? parsePolymarketEvent(d) : null))
      .filter((e): e is NonNullable<typeof e> => e !== null && Date.parse(e.settlementDateIso) > nowMs)
      .sort((a, b) => Date.parse(a.settlementDateIso) - Date.parse(b.settlementDateIso));

    for (const ev of candidates) {
      if (overlays.has(ev.city)) continue;
      const m = marketByCity.get(ev.city);
      if (!m) continue;
      const oracleUsd = priceToNumber(m.oraclePrice);
      const markUsd = priceToNumber(m.markPrice);
      if (oracleUsd <= 0) continue;

      const dist = computeDistributionSummary({
        brackets: ev.brackets.map((b) => ({
          label: b.label,
          lowUsd: b.lowUsd,
          highUsd: b.highUsd,
          midProb: b.outcomeYesPrice,
        })),
        sqftMultiplier: ev.sqftMultiplier,
        parclOraclePerSqft: oracleUsd,
        parclMarkPerSqft: markUsd,
      });

      if (dist.structuralBasisMismatch || dist.rawProbSum < 0.85 || dist.rawProbSum > 1.2) {
        continue;
      }

      overlays.set(ev.city, {
        impliedUsd: dist.impliedMidPerSqft,
        divergenceBps: ((dist.impliedMidPerSqft - oracleUsd) / oracleUsd) * 10_000,
        probAboveIndex: dist.probAboveOracle,
        settlementIso: ev.settlementDateIso,
        tailCensored: dist.isTailCensored,
      });
    }
  } catch {
    // Polymarket overlay is optional enrichment; keep Arena runner resilient
  }
  return overlays;
}

export async function collectArenaDataPacket(
  client: ParclV4Client,
  opts?: { includePolymarket?: boolean; includeMacro?: boolean },
): Promise<{ packet: ArenaDataPacket; rawMarkets: Map<ArenaHousingMarket, Market>; rawBooks: Map<ArenaHousingMarket, OrderbookResponse> }> {
  const allMarkets = await client.getMarkets();
  const housingMarkets = allMarkets.filter(
    (m) => m.assetClass === "RealEstate" && HOUSING_SET.has(m.name),
  );

  const rawMarkets = new Map<ArenaHousingMarket, Market>();
  for (const m of housingMarkets) {
    rawMarkets.set(m.name as ArenaHousingMarket, m);
  }

  const nowMs = Date.now();
  const start30dMs = nowMs - 30 * 86_400_000;
  const start7dMs = nowMs - 7 * 86_400_000;

  const [macro, polyOverlays, perMarketData] = await Promise.all([
    opts?.includeMacro === false
      ? Promise.resolve<MacroSnapshot>({ mortgage30yPct: null, mortgage30yDate: null, mortgage30yChangeBps4w: null })
      : fetchFredMortgage30y(),
    opts?.includePolymarket === false
      ? Promise.resolve(new Map<ArenaHousingMarket, PolyCityOverlay>())
      : fetchPolymarketOverlays(rawMarkets),
    Promise.all(
      ARENA_HOUSING_MARKETS.map(async (city) => {
        const m = rawMarkets.get(city);
        if (!m) return null;
        const [book, oracleHist, fundHist] = await Promise.all([
          client.getOrderbook(m.marketId).catch(
            (): OrderbookResponse => ({ marketId: m.marketId, bids: [], asks: [] }),
          ),
          client
            .getOracleHistory(m.marketId)
            .then((r) => r.prices)
            .catch((): OracleHistoryPoint[] => []),
          client
            .getFundingHistory(m.marketId, { startTime: start30dMs, limit: 1000 })
            .catch(() => []),
        ]);
        return { city, m, book, oracleHist, fundHist };
      }),
    ),
  ]);

  const rawBooks = new Map<ArenaHousingMarket, OrderbookResponse>();
  const markets: HousingMarketSnapshot[] = [];

  for (const item of perMarketData) {
    if (!item) continue;
    const { city, m, book, oracleHist, fundHist } = item;
    rawBooks.set(city, book);

    const indexPriceUsd = priceToNumber(m.oraclePrice);
    const markPriceUsd = priceToNumber(m.markPrice);
    const bestBidUsd = m.bestBid ? priceToNumber(m.bestBid) : null;
    const bestAskUsd = m.bestAsk ? priceToNumber(m.bestAsk) : null;
    const spreadBps = computeSpreadBps(m);
    const midUsd =
      bestBidUsd && bestAskUsd && bestAskUsd >= bestBidUsd
        ? (bestBidUsd + bestAskUsd) / 2
        : markPriceUsd || indexPriceUsd;
    const { bidDepthUsd, askDepthUsd } = computeDepthWithinPct(book, midUsd, 0.01);

    const sortedPrices = [...oracleHist]
      .map((p) => ({ time: p.time, price: priceToNumber(p.price) }))
      .filter((p) => p.price > 0)
      .sort((a, b) => a.time - b.time);

    const avgAnnual = (pts: typeof fundHist): number | null => {
      if (pts.length === 0) return null;
      const meanHourly =
        pts.reduce((s, x) => s + Number(BigInt(x.fundingRate)) / FUNDING_SCALE, 0) /
        pts.length;
      return meanHourly * 24 * 365 * 100;
    };
    const pts7d = fundHist.filter((p) => p.timestamp >= start7dMs);
    const poly = polyOverlays.get(city);

    markets.push({
      marketId: m.marketId,
      name: city,
      status: m.status,
      oracleStatus: m.oracleStatus,
      indexPriceUsd,
      markPriceUsd,
      bestBidUsd,
      bestAskUsd,
      spreadBps,
      bidDepth1PctUsd: bidDepthUsd,
      askDepth1PctUsd: askDepthUsd,
      markVsIndexBps: indexPriceUsd > 0 ? ((markPriceUsd - indexPriceUsd) / indexPriceUsd) * 10_000 : 0,
      liveAnnualFundingPct: fundingRateToAnnualPct(m.fundingRate),
      realized7dAnnualFundingPct: avgAnnual(pts7d),
      realized30dAnnualFundingPct: avgAnnual(fundHist),
      return7dPct: computeReturnPct(sortedPrices, 7),
      return14dPct: computeReturnPct(sortedPrices, 14),
      return30dPct: computeReturnPct(sortedPrices, 30),
      return90dPct: computeReturnPct(sortedPrices, 90),
      openInterestUsd: sizeToNumber(m.openInterestLong) * indexPriceUsd,
      polymarketImpliedUsd: poly?.impliedUsd ?? null,
      polymarketDivergenceBps: poly?.divergenceBps ?? null,
      polymarketProbAboveIndex: poly?.probAboveIndex ?? null,
      polymarketSettlementIso: poly?.settlementIso ?? null,
      polymarketTailCensored: poly?.tailCensored ?? false,
    });
  }

  return {
    packet: {
      timestampIso: new Date().toISOString(),
      env: client.env,
      macro,
      markets,
    },
    rawMarkets,
    rawBooks,
  };
}

export async function fetchCompetitorPortfolio(
  client: ParclV4Client,
  accountId: number | null,
  startingEquityUsd: number,
  marketsById: Map<number, HousingMarketSnapshot>,
): Promise<AccountPortfolioSnapshot> {
  if (!accountId) {
    return {
      accountId: null,
      collateralUsd: startingEquityUsd,
      availableCollateralUsd: startingEquityUsd,
      unrealizedPnlUsd: 0,
      equityUsd: startingEquityUsd,
      grossNotionalUsd: 0,
      grossLeverage: 0,
      positions: [],
    };
  }

  const acct = await client.getAccount(accountId);
  const collateralUsd = usdcToNumber(acct.collateral);
  const availableCollateralUsd = usdcToNumber(acct.availableCollateral);

  const positions: LivePositionSnapshot[] = [];
  let unrealizedPnlUsd = 0;
  let grossNotionalUsd = 0;

  for (const pos of acct.positions ?? []) {
    const m = marketsById.get(pos.marketId);
    if (!m) continue;
    const sizeSqft = sizeToNumber(pos.size);
    if (sizeSqft <= 0) continue;
    const entryPriceUsd = priceToNumber(pos.entryPrice);
    const markPriceUsd = m.markPriceUsd || m.indexPriceUsd;
    const pnlUsd = usdcToNumber(pos.unrealizedPnl);
    const notionalUsd = sizeSqft * markPriceUsd;
    const entryNotional = sizeSqft * entryPriceUsd;
    unrealizedPnlUsd += pnlUsd;
    grossNotionalUsd += notionalUsd;
    positions.push({
      marketId: pos.marketId,
      market: m.name,
      side: pos.side,
      sizeSqft,
      entryPriceUsd,
      markPriceUsd,
      notionalUsd,
      unrealizedPnlUsd: pnlUsd,
      unrealizedPnlPct: entryNotional > 0 ? (pnlUsd / entryNotional) * 100 : 0,
    });
  }

  const equityUsd = collateralUsd + unrealizedPnlUsd;
  return {
    accountId,
    collateralUsd,
    availableCollateralUsd,
    unrealizedPnlUsd,
    equityUsd,
    grossNotionalUsd,
    grossLeverage: equityUsd > 0 ? grossNotionalUsd / equityUsd : 0,
    positions,
  };
}
