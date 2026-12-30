import fs from "node:fs";
import {
  ParclV4Client,
  type FundingHistoryPoint,
  type Market,
  type OracleHistoryPoint,
  type OrderbookResponse,
} from "../../shared/parcl-v4.ts";
import {
  DISCLAIMER_TEXT,
  analyzeLiveOpportunity,
  computeDistributionSummary,
  discoverPolymarketHousingEvents,
  fetchParclFeeTiers,
  fetchPolymarketEventDetail,
  fetchPolymarketFeeRate,
  fetchPolymarketOrderbook,
  fetchPolymarketPriceHistoryChunked,
  formatBacktestMarkdown,
  formatBacktestTable,
  formatLiveMarkdown,
  formatLiveTable,
  parsePolymarketEvent,
  simulateEventBacktest,
  summarizeBacktest,
  walkParclOrderbook,
  walkPolymarketOrderbook,
  type BacktestConfig,
  type BacktestEventResult,
  type BacktestReport,
  type LiveArbitrageOpportunity,
  type LiveScanReport,
  type ParsedPolymarketEvent,
  type PolymarketPricePoint,
} from "./analyzer.ts";

type RunMode = "live" | "backtest";
type OutputFormat = "table" | "md" | "json";

interface CliOptions {
  mode: RunMode;
  notionalUsd: number;
  minEdgeBps: number;
  maxEvents: number;
  parclMaker: boolean;
  polyMaker: boolean;
  excludeFunding: boolean;
  minProbSum: number;
  maxProbSum: number;
  parclFeeOverrideBps: number | null;
  polyFeeOverrideBps: number | null;
  format: OutputFormat;
  outPath: string | null;
}

function parseNumberArg(val: string | undefined, fallback: number): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function parseArgs(argv: string[]): CliOptions {
  let mode: RunMode = "live";
  let notionalUsd = 500;
  let minEdgeBps = 75;
  let maxEvents = 10;
  let parclMaker = false;
  let polyMaker = false;
  let excludeFunding = false;
  let minProbSum = 0.92;
  let maxProbSum = 1.12;
  let parclFeeOverrideBps: number | null = null;
  let polyFeeOverrideBps: number | null = null;
  let format: OutputFormat = "table";
  let outPath: string | null = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    switch (arg) {
      case "--mode":
        if (next === "live" || next === "backtest") mode = next;
        i++;
        break;
      case "--notional":
        notionalUsd = Math.max(10, parseNumberArg(next, 500));
        i++;
        break;
      case "--min-edge-bps":
        minEdgeBps = Math.max(0, parseNumberArg(next, 75));
        i++;
        break;
      case "--max-events":
        maxEvents = Math.max(1, Math.floor(parseNumberArg(next, 10)));
        i++;
        break;
      case "--parcl-maker":
        parclMaker = true;
        break;
      case "--poly-maker":
        polyMaker = true;
        break;
      case "--ex-funding":
        excludeFunding = true;
        break;
      case "--min-prob-sum":
        minProbSum = Math.max(0.5, parseNumberArg(next, 0.92));
        i++;
        break;
      case "--max-prob-sum":
        maxProbSum = Math.max(1.0, parseNumberArg(next, 1.12));
        i++;
        break;
      case "--parcl-fee-bps":
        parclFeeOverrideBps = Math.max(0, parseNumberArg(next, 10));
        i++;
        break;
      case "--poly-fee-bps":
        polyFeeOverrideBps = Math.max(0, parseNumberArg(next, 0));
        i++;
        break;
      case "--format":
        if (next === "table" || next === "md" || next === "json") format = next;
        i++;
        break;
      case "--out":
        outPath = next ?? null;
        i++;
        break;
      case "--help":
      case "-h":
        printHelp();
        process.exit(0);
    }
  }

  return {
    mode,
    notionalUsd,
    minEdgeBps,
    maxEvents,
    parclMaker,
    polyMaker,
    excludeFunding,
    minProbSum,
    maxProbSum,
    parclFeeOverrideBps,
    polyFeeOverrideBps,
    format,
    outPath,
  };
}

function printHelp(): void {
  console.log(`
Polymarket <-> Parcl V4 Housing Arbitrage & Cross-Venue Pricing Research Tool + Backtester

Zero auth, zero npm dependencies. Queries public Parcl V4 Mainnet & Polymarket Gamma/CLOB/Data APIs
to compare Polymarket median-home-value bracket distributions against Parcl V4 housing perpetuals,
net of L2 orderbook spreads/slippage, fees, and funding carry.

${DISCLAIMER_TEXT}

Usage:
  node bots/polymarket-arb/index.ts [options]

Options:
  --mode <live|backtest>  Run live scanner (default) or historical backtester
  --notional <USD>        Trade size in USD for L2 book walks & PnL (default: 500)
  --min-edge-bps <N>      Minimum net edge / entry divergence in bps (default: 75)
  --max-events <N>        Max matched Polymarket events to replay in backtest (default: 10)
  --parcl-maker           Assume post-only maker fills on Parcl V4 (maker fee & 0 crossing slip)
  --poly-maker            Assume 0%-fee resting maker fills on Polymarket (0 fee & 0 crossing slip)
  --ex-funding            Set funding carry cost to 0 bps in backtest (avoid back-projecting live rates)
  --min-prob-sum <N>      Minimum raw YES probability sum for valid backtest days (default: 0.92)
  --max-prob-sum <N>      Maximum raw YES probability sum for valid backtest days (default: 1.12)
  --parcl-fee-bps <N>     Override per-side Parcl V4 fee in bps (default: live /v1/fee-tiers)
  --poly-fee-bps <N>      Override Polymarket fee with flat bps on notional (default: live /fee-rate curve)
  --format <table|md|json> Output format (default: table)
  --out <path>            Optionally write the formatted report to a file
  -h, --help              Show this help message
`);
}

async function runLiveMode(opts: CliOptions): Promise<LiveScanReport> {
  const client = new ParclV4Client({
    env: "mainnet",
    validatorUrl: process.env.PARCL_VALIDATOR_URL,
    restUrl: process.env.PARCL_REST_URL,
  });

  const [markets, feeInfo, rawEvents] = await Promise.all([
    client.getMarkets(),
    fetchParclFeeTiers(client.validatorUrl),
    discoverPolymarketHousingEvents(),
  ]);

  const realEstateByName = new Map<string, Market>();
  for (const m of markets) {
    if (m.assetClass === "RealEstate") {
      realEstateByName.set(m.name, m);
    }
  }

  const parclFeePerSideBps =
    opts.parclFeeOverrideBps !== null
      ? opts.parclFeeOverrideBps
      : opts.parclMaker
        ? feeInfo.makerFeeBps
        : feeInfo.takerFeeBps;
  const parclFeeSource =
    opts.parclFeeOverrideBps !== null ? "CLI override (--parcl-fee-bps)" : feeInfo.source;

  const activeRawEvents = rawEvents.filter((e) => !e.closed && e.active !== false);

  // Fetch full event descriptions & brackets
  const detailedEvents = await Promise.all(
    activeRawEvents.map((e) => fetchPolymarketEventDetail(String(e.id)).catch(() => null)),
  );

  const matchedEvents: Array<{ event: ParsedPolymarketEvent; market: Market }> = [];
  for (const raw of detailedEvents) {
    if (!raw) continue;
    const parsed = parsePolymarketEvent(raw);
    if (!parsed) continue;
    const parclMarket = realEstateByName.get(parsed.city);
    if (!parclMarket) continue;
    matchedEvents.push({ event: parsed, market: parclMarket });
  }

  const parclBookCache = new Map<number, Promise<OrderbookResponse>>();
  const getParclBook = (marketId: number): Promise<OrderbookResponse> => {
    let p = parclBookCache.get(marketId);
    if (!p) {
      p = client.getOrderbook(marketId);
      parclBookCache.set(marketId, p);
    }
    return p;
  };

  const opportunities: LiveArbitrageOpportunity[] = [];
  const observedPolyFeeModels = new Set<string>();

  for (const { event, market } of matchedEvents) {
    const rawProbSum = event.brackets.reduce(
      (s, b) => s + Math.max(0, b.outcomeYesPrice),
      0,
    );

    const [parclOrderbook, polyBooks, polyFeeRates] = await Promise.all([
      getParclBook(market.marketId),
      Promise.all(event.brackets.map((b) => fetchPolymarketOrderbook(b.yesTokenId))),
      Promise.all(event.brackets.map((b) => fetchPolymarketFeeRate(b.yesTokenId))),
    ]);

    const oracleNowLive = Number(market.oraclePrice) / 1e8;
    const boundsLive = event.brackets.flatMap((b) => [b.lowUsd, b.highUsd]).filter((v): v is number => v !== null);
    const approxKappaLive =
      oracleNowLive > 0 && boundsLive.length >= 2
        ? Math.max(
            0.02,
            Math.min(0.5, (Math.max(...boundsLive) - Math.min(...boundsLive)) / (2 * oracleNowLive * event.sqftMultiplier)),
          )
        : 0.06;

    const polyExecutions = event.brackets.map((b, idx) => {
      const weight =
        rawProbSum > 0 ? Math.max(0, b.outcomeYesPrice) / rawProbSum : 1 / event.brackets.length;
      // Size each bracket walk to linear-strip Polymarket share capital (notional * kappa * weight, min $5)
      const bracketNotional = Math.max(5, opts.notionalUsd * approxKappaLive * weight);
      return walkPolymarketOrderbook(
        b,
        polyBooks[idx],
        bracketNotional,
        polyFeeRates[idx],
      );
    });

    const opp = analyzeLiveOpportunity({
      event,
      parclMarket: market,
      parclOrderbook,
      polyExecutions,
      notionalUsd: opts.notionalUsd,
      minEdgeBps: opts.minEdgeBps,
      parclMaker: opts.parclMaker,
      parclFeePerSideBps,
      polyFeeOverrideBps: opts.polyFeeOverrideBps,
    });

    observedPolyFeeModels.add(opp.costs.polyFeeModel);
    opportunities.push(opp);
  }

  // Sort: actionable first, then non-censored, then highest net cross-venue edge
  opportunities.sort((a, b) => {
    if (a.actionable !== b.actionable) return a.actionable ? -1 : 1;
    if (a.distribution.isTailCensored !== b.distribution.isTailCensored) {
      return a.distribution.isTailCensored ? 1 : -1;
    }
    return b.netCrossVenueEdgeBps - a.netCrossVenueEdgeBps;
  });

  const polyFeeModelSummary =
    opts.polyFeeOverrideBps !== null
      ? `flat override (${opts.polyFeeOverrideBps} bps on Polymarket notional)`
      : observedPolyFeeModels.size > 0
        ? Array.from(observedPolyFeeModels).join(" | ")
        : "CLOB dynamic curve (fee = shares * (base_fee/10000) * p * (1 - p))";

  return {
    timestampIso: new Date().toISOString(),
    mode: "live",
    disclaimer: DISCLAIMER_TEXT,
    config: {
      notionalUsd: opts.notionalUsd,
      minEdgeBps: opts.minEdgeBps,
      parclMaker: opts.parclMaker,
      parclFeePerSideBps,
      parclFeeSource,
      polyFeeOverrideBps: opts.polyFeeOverrideBps,
      polyFeeModelSummary,
    },
    eventsScanned: activeRawEvents.length,
    eventsMatched: matchedEvents.length,
    opportunities,
  };
}

async function runBacktestMode(opts: CliOptions): Promise<BacktestReport> {
  const client = new ParclV4Client({
    env: "mainnet",
    validatorUrl: process.env.PARCL_VALIDATOR_URL,
    restUrl: process.env.PARCL_REST_URL,
  });

  const [markets, feeInfo, rawEvents] = await Promise.all([
    client.getMarkets(),
    fetchParclFeeTiers(client.validatorUrl),
    discoverPolymarketHousingEvents(),
  ]);

  const realEstateByName = new Map<string, Market>();
  for (const m of markets) {
    if (m.assetClass === "RealEstate") {
      realEstateByName.set(m.name, m);
    }
  }

  const parclFeePerSideBps =
    opts.parclFeeOverrideBps !== null
      ? opts.parclFeeOverrideBps
      : opts.parclMaker
        ? feeInfo.makerFeeBps
        : feeInfo.takerFeeBps;
  const parclFeeSource =
    opts.parclFeeOverrideBps !== null ? "CLI override (--parcl-fee-bps)" : feeInfo.source;

  // Sort candidate events newest-first so we prioritize events with full Polymarket Data API v2 coverage
  const sortedRaw = [...rawEvents].sort((a, b) => {
    const aTime = Date.parse(a.endDate ?? a.startDate ?? "1970-01-01");
    const bTime = Date.parse(b.endDate ?? b.startDate ?? "1970-01-01");
    return bTime - aTime;
  });

  // Fetch event details sequentially/in small batches until we collect `maxEvents` matched Parcl V4 events
  const selectedEvents: Array<{ event: ParsedPolymarketEvent; market: Market }> = [];
  for (let i = 0; i < sortedRaw.length && selectedEvents.length < opts.maxEvents; i += 6) {
    const slice = sortedRaw.slice(i, i + 6);
    const details = await Promise.all(
      slice.map((e) => fetchPolymarketEventDetail(String(e.id)).catch(() => null)),
    );
    for (const det of details) {
      if (!det || selectedEvents.length >= opts.maxEvents) continue;
      const parsed = parsePolymarketEvent(det);
      if (!parsed) continue;
      const market = realEstateByName.get(parsed.city);
      if (!market) continue;
      selectedEvents.push({ event: parsed, market });
    }
  }

  // Cache Parcl V4 oracle histories, hourly funding histories, and live orderbooks per marketId
  const oracleCache = new Map<number, Promise<OracleHistoryPoint[]>>();
  const parclBookCache = new Map<number, Promise<OrderbookResponse>>();
  const fundingHistoryCache = new Map<string, Promise<FundingHistoryPoint[]>>();

  const getOracle = (marketId: number): Promise<OracleHistoryPoint[]> => {
    let p = oracleCache.get(marketId);
    if (!p) {
      p = client.getOracleHistory(marketId).then((r) => r.prices);
      oracleCache.set(marketId, p);
    }
    return p;
  };
  const getParclBook = (marketId: number): Promise<OrderbookResponse> => {
    let p = parclBookCache.get(marketId);
    if (!p) {
      p = client.getOrderbook(marketId);
      parclBookCache.set(marketId, p);
    }
    return p;
  };
  const getFundingHistory = (
    marketId: number,
    startSec: number,
    endSec: number,
  ): Promise<FundingHistoryPoint[]> => {
    const key = `${marketId}:${startSec}:${endSec}`;
    let p = fundingHistoryCache.get(key);
    if (!p) {
      p = client
        .getFundingHistoryRange(marketId, startSec * 1000, endSec * 1000)
        .catch(() => []);
      fundingHistoryCache.set(key, p);
    }
    return p;
  };

  const config: BacktestConfig = {
    notionalUsd: opts.notionalUsd,
    minEdgeBps: opts.minEdgeBps,
    parclMaker: opts.parclMaker,
    polyMaker: opts.polyMaker,
    excludeFunding: opts.excludeFunding,
    parclFeePerSideBps,
    polyFeeOverrideBps: opts.polyFeeOverrideBps,
    defaultParclSpreadSlipBps: 50,
    defaultPolySpreadSlipBps: 20,
    defaultPolyBaseFeeBps: 1000,
    maxTailMassPct: 50,
    minProbSum: opts.minProbSum,
    maxProbSum: opts.maxProbSum,
  };

  const nowSec = Math.floor(Date.now() / 1000);
  const eventResults: BacktestEventResult[] = [];
  let observedBaseFeeBps = config.defaultPolyBaseFeeBps;

  for (const { event, market } of selectedEvents) {
    const [oracleHistory, parclOrderbook] = await Promise.all([
      getOracle(market.marketId),
      getParclBook(market.marketId),
    ]);

    // Estimate Parcl V4 round-trip spread/slippage from live L2 book at `--notional`
    const longWalk = walkParclOrderbook(parclOrderbook, "Long", opts.notionalUsd);
    const shortWalk = walkParclOrderbook(parclOrderbook, "Short", opts.notionalUsd);
    const parclSpreadSlipBps =
      longWalk.roundTripSpreadAndSlippageBps > 0 || shortWalk.roundTripSpreadAndSlippageBps > 0
        ? (longWalk.roundTripSpreadAndSlippageBps + shortWalk.roundTripSpreadAndSlippageBps) / 2
        : config.defaultParclSpreadSlipBps;

    // Estimate Polymarket linear-notional implied-price shift (bps of home value per leg) across all brackets
    let polySpreadSlipBps = config.defaultPolySpreadSlipBps;
    let polyBaseFeeBps =
      event.brackets.find((b) => b.takerBaseFee > 0)?.takerBaseFee ?? config.defaultPolyBaseFeeBps;

    if (!event.closed && event.brackets.length > 0) {
      const rawProbSumNow = event.brackets.reduce(
        (s, b) => s + Math.max(0, b.outcomeYesPrice),
        0,
      );
      const oracleNow = Number(market.oraclePrice) / 1e8;
      const boundsNow = event.brackets
        .flatMap((b) => [b.lowUsd, b.highUsd])
        .filter((v): v is number => v !== null);
      const approxKappaNow =
        oracleNow > 0 && boundsNow.length >= 2
          ? Math.max(
              0.02,
              Math.min(0.5, (Math.max(...boundsNow) - Math.min(...boundsNow)) / (2 * oracleNow * event.sqftMultiplier)),
            )
          : 0.06;
      const bracketExecs = await Promise.all(
        event.brackets.map(async (b) => {
          const [book, feeRate] = await Promise.all([
            fetchPolymarketOrderbook(b.yesTokenId).catch(() => null),
            fetchPolymarketFeeRate(b.yesTokenId).catch(() => null),
          ]);
          if (feeRate !== null) {
            polyBaseFeeBps = feeRate;
            observedBaseFeeBps = feeRate;
          }
          const weight =
            rawProbSumNow > 0
              ? Math.max(0, b.outcomeYesPrice) / rawProbSumNow
              : 1 / event.brackets.length;
          // Walk actual linear-replicating share capital per bracket (notional * kappa * weight, min $5)
          const bracketNotional = Math.max(5, opts.notionalUsd * approxKappaNow * weight);
          return walkPolymarketOrderbook(b, book, bracketNotional, feeRate);
        }),
      );
      if (oracleNow > 0) {
        const distNow = computeDistributionSummary({
          brackets: bracketExecs.map((pe) => ({
            label: pe.bracket.label,
            lowUsd: pe.bracket.lowUsd,
            highUsd: pe.bracket.highUsd,
            midProb: pe.midPrice,
            execBidProb: pe.sellWalk.vwapPrice ?? pe.bestBid,
            execAskProb: pe.buyWalk.vwapPrice ?? pe.bestAsk,
          })),
          sqftMultiplier: event.sqftMultiplier,
          parclOraclePerSqft: oracleNow,
          parclMarkPerSqft: oracleNow,
        });
        const halfShiftBps =
          (((distNow.impliedBuyPerSqft - distNow.impliedSellPerSqft) / 2) / oracleNow) * 10_000;
        if (Number.isFinite(halfShiftBps) && halfShiftBps > 0) {
          polySpreadSlipBps = halfShiftBps;
        }
      }
    }

    const settleSec = Math.floor(Date.parse(event.settlementDateIso) / 1000);
    const startSec = event.startDateIso
      ? Math.floor(Date.parse(event.startDateIso) / 1000)
      : settleSec - 92 * 86_400;
    const endSec = Math.min(settleSec + 3600, nowSec);

    // Fetch historical hourly FundingApplied series & chunked Polymarket v2 price history in parallel
    const [fundingHistory, histList] = await Promise.all([
      opts.excludeFunding
        ? Promise.resolve<FundingHistoryPoint[]>([])
        : getFundingHistory(market.marketId, startSec - 86_400, endSec + 86_400),
      Promise.all(
        event.brackets.map(async (b) => {
          const pts = await fetchPolymarketPriceHistoryChunked({
            tokenId: b.yesTokenId,
            startSec,
            endSec,
            bucketSeconds: 3600,
            windowDays: 14,
          });
          return [b.yesTokenId, pts] as const;
        }),
      ),
    ]);

    const bracketHistories = new Map<string, PolymarketPricePoint[]>();
    for (const [tokenId, pts] of histList) {
      bracketHistories.set(tokenId, pts);
    }

    const result = simulateEventBacktest({
      event,
      oracleHistory,
      bracketHistories,
      fundingRateRaw: market.fundingRate,
      fundingHistory,
      parclSpreadSlipBps,
      polySpreadSlipBps,
      polyBaseFeeBps,
      config,
      nowSec,
    });
    eventResults.push(result);
  }

  const summary = summarizeBacktest(eventResults, opts.notionalUsd);
  const allTrades = eventResults.flatMap((e) => e.trades);
  const onchainTrades = allTrades.filter((t) => t.fundingSource === "onchain_hourly").length;
  const fundingSourceSummary = opts.excludeFunding
    ? "excluded (--ex-funding)"
    : allTrades.length > 0 && onchainTrades === allTrades.length
      ? "100% on-chain hourly via /v1/markets/:id/funding-history"
      : onchainTrades > 0
        ? `on-chain hourly (${onchainTrades}/${allTrades.length} trades; fallback live rate otherwise)`
        : "fallback live rate (historical endpoint returned no points)";
  const polyFeeModelSummary =
    opts.polyFeeOverrideBps !== null
      ? `flat override (${opts.polyFeeOverrideBps} bps on Polymarket notional)`
      : `CLOB dynamic curve (base_fee=${observedBaseFeeBps}, fee=C*(base/1e4)*p*(1-p))`;

  return {
    timestampIso: new Date().toISOString(),
    mode: "backtest",
    disclaimer: DISCLAIMER_TEXT,
    config: {
      ...config,
      maxEvents: opts.maxEvents,
      parclFeeSource,
      polyFeeModelSummary,
      fundingSourceSummary,
    },
    summary,
    events: eventResults,
  };
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));

  let output: string;
  if (opts.mode === "backtest") {
    const report = await runBacktestMode(opts);
    output =
      opts.format === "json"
        ? JSON.stringify(report, null, 2)
        : opts.format === "md"
          ? formatBacktestMarkdown(report)
          : formatBacktestTable(report);
  } else {
    const report = await runLiveMode(opts);
    output =
      opts.format === "json"
        ? JSON.stringify(report, null, 2)
        : opts.format === "md"
          ? formatLiveMarkdown(report)
          : formatLiveTable(report);
  }

  console.log(output);

  if (opts.outPath) {
    fs.writeFileSync(opts.outPath, `${output}\n`, "utf8");
    console.error(`Report written to ${opts.outPath}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
