import fs from "node:fs";
import {
  ParclV4Client,
  type Market,
  type OracleHistoryPoint,
  type OrderbookResponse,
} from "../../shared/parcl-v4.ts";
import {
  DISCLAIMER_TEXT,
  analyzeLiveOpportunity,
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

    const polyExecutions = event.brackets.map((b, idx) => {
      const weight =
        rawProbSum > 0 ? Math.max(0, b.outcomeYesPrice) / rawProbSum : 1 / event.brackets.length;
      // Size each bracket walk proportionally to its weight (min $10 to probe real top depth)
      const bracketNotional = Math.max(10, opts.notionalUsd * weight);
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

  // Cache Parcl V4 oracle histories and live orderbooks per marketId
  const oracleCache = new Map<number, Promise<OracleHistoryPoint[]>>();
  const parclBookCache = new Map<number, Promise<OrderbookResponse>>();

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

  const config: BacktestConfig = {
    notionalUsd: opts.notionalUsd,
    minEdgeBps: opts.minEdgeBps,
    parclMaker: opts.parclMaker,
    parclFeePerSideBps,
    polyFeeOverrideBps: opts.polyFeeOverrideBps,
    defaultParclSpreadSlipBps: 50,
    defaultPolySpreadSlipBps: 150,
    defaultPolyBaseFeeBps: 1000,
    maxTailMassPct: 50,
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

    // Estimate Polymarket CLOB spread & fee rate from dominant bracket if active, else fallback
    let polySpreadSlipBps = config.defaultPolySpreadSlipBps;
    let polyBaseFeeBps =
      event.brackets.find((b) => b.takerBaseFee > 0)?.takerBaseFee ?? config.defaultPolyBaseFeeBps;

    const dominant = [...event.brackets].sort(
      (a, b) => b.outcomeYesPrice - a.outcomeYesPrice,
    )[0];
    if (dominant && !event.closed) {
      const [domBook, domFeeRate] = await Promise.all([
        fetchPolymarketOrderbook(dominant.yesTokenId),
        fetchPolymarketFeeRate(dominant.yesTokenId),
      ]);
      if (domFeeRate !== null) {
        polyBaseFeeBps = domFeeRate;
        observedBaseFeeBps = domFeeRate;
      }
      if (domBook) {
        const exec = walkPolymarketOrderbook(dominant, domBook, opts.notionalUsd, domFeeRate);
        if (exec.bestBid !== null && exec.bestAsk !== null && exec.midPrice > 0) {
          const halfSpreadBps =
            (((exec.bestAsk - exec.bestBid) / 2) / Math.max(exec.midPrice, 0.05)) * 10_000;
          if (Number.isFinite(halfSpreadBps) && halfSpreadBps > 0) {
            polySpreadSlipBps = halfSpreadBps;
          }
        }
      }
    }

    const settleSec = Math.floor(Date.parse(event.settlementDateIso) / 1000);
    const startSec = event.startDateIso
      ? Math.floor(Date.parse(event.startDateIso) / 1000)
      : settleSec - 92 * 86_400;
    const endSec = Math.min(settleSec + 3600, nowSec);

    // Fetch chunked v2 price history for all brackets of this event
    const bracketHistories = new Map<string, PolymarketPricePoint[]>();
    const histList = await Promise.all(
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
    );
    for (const [tokenId, pts] of histList) {
      bracketHistories.set(tokenId, pts);
    }

    const result = simulateEventBacktest({
      event,
      oracleHistory,
      bracketHistories,
      fundingRateRaw: market.fundingRate,
      parclSpreadSlipBps,
      polySpreadSlipBps,
      polyBaseFeeBps,
      config,
      nowSec,
    });
    eventResults.push(result);
  }

  const summary = summarizeBacktest(eventResults, opts.notionalUsd);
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
