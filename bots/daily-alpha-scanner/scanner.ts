import {
  computeSpreadBps,
  fundingRateToAnnualPct,
  isMarketTradable,
  priceToNumber,
  sizeToNumber,
  type Market,
  type OracleHistoryPoint,
} from "../../shared/parcl-v4.ts";

export interface CityScanRow {
  marketId: number;
  name: string;
  status: string;
  oracleStatus: string;
  tradable: boolean;
  oracleUsd: number;
  markUsd: number;
  basisBps: number;
  spreadBps: number | null;
  annualFundingPct: number;
  openInterestUsd: number;
  oiLongSharePct: number;
  historyDays: number;
  lastOracleTimeSec: number | null;
  lastOraclePrintEt: string;
  roc7dBps: number | null;
  roc14dBps: number | null;
  roc30dBps: number | null;
  roc90dBps: number | null;
  vsSma20Bps: number | null;
  compositeMomentumBps: number | null;
}

export interface PairTradeIdea {
  label: string;
  longCity: string;
  shortCity: string;
  longMarketId: number;
  shortMarketId: number;
  momentumSpreadBps: number;
  roc30dSpreadBps: number | null;
  /** Net annualized funding carry: positive means the pair EARNS carry (shortFunding - longFunding). */
  netFundingCarryAnnualPct: number;
  combinedBookSpreadBps: number | null;
  pairScore: number;
}

export interface AlphaScanReport {
  generatedAtIso: string;
  generatedAtEt: string;
  environment: string;
  chainId: string;
  blockHeight: number | null;
  marketsScanned: number;
  tradableMarkets: number;
  rows: CityScanRow[];
  topPairs: PairTradeIdea[];
}

export function formatEasternTime(unixMs: number): string {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZoneName: "short",
  });
  return fmt.format(new Date(unixMs));
}

export function formatEasternDate(unixMs: number): string {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return fmt.format(new Date(unixMs));
}

/**
 * Compute lookback return in basis points over N daily oracle points.
 */
export function computeWindowRocBps(prices: number[], lookbackDays: number): number | null {
  if (prices.length <= lookbackDays) return null;
  const latest = prices[prices.length - 1]!;
  const ref = prices[prices.length - 1 - lookbackDays]!;
  if (ref <= 0) return null;
  return ((latest - ref) / ref) * 10_000;
}

/**
 * Analyze a single Real Estate market and its daily oracle history.
 */
export function analyzeCityMarket(
  market: Market,
  history: OracleHistoryPoint[],
): CityScanRow {
  const sorted = [...history].sort((a, b) => a.time - b.time);
  const prices = sorted.map((p) => priceToNumber(p.price));

  const oracleUsd = priceToNumber(market.oraclePrice);
  const markUsd = priceToNumber(market.markPrice);
  const basisBps = oracleUsd > 0 ? ((markUsd - oracleUsd) / oracleUsd) * 10_000 : 0;
  const spreadBps = computeSpreadBps(market);
  const annualFundingPct = fundingRateToAnnualPct(market.fundingRate);

  const oiLong = sizeToNumber(market.openInterestLong);
  const oiShort = sizeToNumber(market.openInterestShort);
  const totalOiUnits = oiLong + oiShort;
  const openInterestUsd = ((oiLong + oiShort) / 2) * oracleUsd;
  const oiLongSharePct = totalOiUnits > 0 ? (oiLong / totalOiUnits) * 100 : 50;

  const roc7dBps = computeWindowRocBps(prices, 7);
  const roc14dBps = computeWindowRocBps(prices, 14);
  const roc30dBps = computeWindowRocBps(prices, 30);
  const roc90dBps = computeWindowRocBps(prices, 90);

  let vsSma20Bps: number | null = null;
  if (prices.length >= 20) {
    const sma20 =
      prices.slice(prices.length - 20).reduce((acc, v) => acc + v, 0) / 20;
    const latest = prices[prices.length - 1]!;
    if (sma20 > 0) {
      vsSma20Bps = ((latest - sma20) / sma20) * 10_000;
    }
  }

  // Weighted multi-horizon composite momentum score (14d + 30d + 90d when available)
  let compositeMomentumBps: number | null = null;
  if (roc14dBps !== null && roc30dBps !== null) {
    compositeMomentumBps =
      roc90dBps !== null
        ? 0.45 * roc14dBps + 0.35 * roc30dBps + 0.2 * roc90dBps
        : 0.6 * roc14dBps + 0.4 * roc30dBps;
  } else if (roc7dBps !== null) {
    compositeMomentumBps = roc7dBps;
  }

  const lastPoint = sorted[sorted.length - 1];
  const lastOracleTimeSec = lastPoint ? lastPoint.time : null;
  const lastPrintMs =
    market.lastOracleTimestamp ??
    (lastOracleTimeSec !== null ? lastOracleTimeSec * 1000 : null);

  return {
    marketId: market.marketId,
    name: market.name,
    status: market.status,
    oracleStatus: market.oracleStatus,
    tradable: isMarketTradable(market),
    oracleUsd,
    markUsd,
    basisBps,
    spreadBps,
    annualFundingPct,
    openInterestUsd,
    oiLongSharePct,
    historyDays: sorted.length,
    lastOracleTimeSec,
    lastOraclePrintEt: lastPrintMs ? formatEasternTime(lastPrintMs) : "n/a",
    roc7dBps,
    roc14dBps,
    roc30dBps,
    roc90dBps,
    vsSma20Bps,
    compositeMomentumBps,
  };
}

/**
 * Rank cross-city Long/Short relative-value pair trades (strongest vs. weakest markets).
 * Excludes any non-tradable or stale-oracle markets.
 */
export function buildPairTradeIdeas(
  rows: CityScanRow[],
  topN = 5,
): PairTradeIdea[] {
  const eligible = rows
    .filter((r) => r.tradable && r.compositeMomentumBps !== null)
    .sort((a, b) => (b.compositeMomentumBps ?? 0) - (a.compositeMomentumBps ?? 0));

  if (eligible.length < 2) return [];

  const ideas: PairTradeIdea[] = [];
  for (let i = 0; i < eligible.length; i++) {
    for (let j = eligible.length - 1; j > i; j--) {
      const longRow = eligible[i]!;
      const shortRow = eligible[j]!;
      const momentumSpreadBps =
        (longRow.compositeMomentumBps ?? 0) - (shortRow.compositeMomentumBps ?? 0);
      if (momentumSpreadBps <= 0) continue;

      const roc30dSpreadBps =
        longRow.roc30dBps !== null && shortRow.roc30dBps !== null
          ? longRow.roc30dBps - shortRow.roc30dBps
          : null;

      // Positive funding means Longs pay Shorts.
      // Pair carry = (funding received on Short leg) - (funding paid on Long leg)
      const netFundingCarryAnnualPct =
        shortRow.annualFundingPct - longRow.annualFundingPct;

      const combinedBookSpreadBps =
        longRow.spreadBps !== null && shortRow.spreadBps !== null
          ? longRow.spreadBps + shortRow.spreadBps
          : null;

      // Score rewards momentum divergence + positive carry, penalizes wide crossing spreads
      const carryBonusBps = netFundingCarryAnnualPct * 1.5;
      const spreadPenaltyBps =
        combinedBookSpreadBps !== null ? combinedBookSpreadBps * 0.25 : 50;
      const pairScore = momentumSpreadBps + carryBonusBps - spreadPenaltyBps;

      ideas.push({
        label: `Long ${longRow.name} / Short ${shortRow.name}`,
        longCity: longRow.name,
        shortCity: shortRow.name,
        longMarketId: longRow.marketId,
        shortMarketId: shortRow.marketId,
        momentumSpreadBps,
        roc30dSpreadBps,
        netFundingCarryAnnualPct,
        combinedBookSpreadBps,
        pairScore,
      });
    }
  }

  return ideas.sort((a, b) => b.pairScore - a.pairScore).slice(0, topN);
}

export function buildAlphaScanReport(params: {
  environment: string;
  chainId: string;
  blockHeight: number | null;
  marketsWithHistory: Array<{ market: Market; history: OracleHistoryPoint[] }>;
  topPairsCount?: number;
  nowMs?: number;
}): AlphaScanReport {
  const nowMs = params.nowMs ?? Date.now();
  const rows = params.marketsWithHistory
    .map(({ market, history }) => analyzeCityMarket(market, history))
    .sort((a, b) => (b.compositeMomentumBps ?? -Infinity) - (a.compositeMomentumBps ?? -Infinity));

  const topPairs = buildPairTradeIdeas(rows, params.topPairsCount ?? 5);

  return {
    generatedAtIso: new Date(nowMs).toISOString(),
    generatedAtEt: formatEasternTime(nowMs),
    environment: params.environment,
    chainId: params.chainId,
    blockHeight: params.blockHeight,
    marketsScanned: rows.length,
    tradableMarkets: rows.filter((r) => r.tradable).length,
    rows,
    topPairs,
  };
}

function pad(str: string, width: number, right = false): string {
  if (str.length >= width) return str.slice(0, width);
  return right ? str.padStart(width) : str.padEnd(width);
}

function fmtBps(v: number | null): string {
  if (v === null) return "n/a";
  const sign = v > 0 ? "+" : "";
  return `${sign}${v.toFixed(0)}`;
}

function fmtPct(v: number): string {
  const sign = v > 0 ? "+" : "";
  return `${sign}${v.toFixed(1)}%`;
}

export function formatTerminalReport(report: AlphaScanReport): string {
  const lines: string[] = [];
  lines.push(
    `Parcl V4 Daily Oracle & Cross-City Alpha Scanner | ${report.environment.toUpperCase()} (${report.chainId})`,
  );
  lines.push(
    `Scan Time: ${report.generatedAtEt} | Block: ${report.blockHeight ?? "?"} | Active Markets: ${report.tradableMarkets}/${report.marketsScanned} (Daily Oracle Print: 07:50 ET)`,
  );
  lines.push("");

  lines.push(
    [
      pad("City", 14),
      pad("Oracle", 9, true),
      pad("7d bp", 7, true),
      pad("14d bp", 7, true),
      pad("30d bp", 7, true),
      pad("90d bp", 7, true),
      pad("Score", 7, true),
      pad("Basis", 7, true),
      pad("Spread", 7, true),
      pad("Fund/yr", 8, true),
      pad("Status", 8),
    ].join("  "),
  );
  lines.push("-".repeat(106));

  for (const r of report.rows) {
    lines.push(
      [
        pad(r.name, 14),
        pad(`$${r.oracleUsd.toFixed(2)}`, 9, true),
        pad(fmtBps(r.roc7dBps), 7, true),
        pad(fmtBps(r.roc14dBps), 7, true),
        pad(fmtBps(r.roc30dBps), 7, true),
        pad(fmtBps(r.roc90dBps), 7, true),
        pad(fmtBps(r.compositeMomentumBps), 7, true),
        pad(fmtBps(r.basisBps), 7, true),
        pad(r.spreadBps !== null ? `${r.spreadBps.toFixed(0)}bp` : "n/a", 7, true),
        pad(fmtPct(r.annualFundingPct), 8, true),
        pad(r.tradable ? "Active" : r.oracleStatus, 8),
      ].join("  "),
    );
  }

  lines.push("");
  lines.push("Top Cross-City Pair Trade Spreads (Strongest Long vs. Weakest Short):");
  if (report.topPairs.length === 0) {
    lines.push("  None (need at least 2 active Real Estate markets with divergent momentum).");
  } else {
    report.topPairs.forEach((p, idx) => {
      const spreadStr =
        p.combinedBookSpreadBps !== null
          ? `${p.combinedBookSpreadBps.toFixed(0)}bp book`
          : "n/a book";
      const roc30Str =
        p.roc30dSpreadBps !== null ? ` | 30d diff ${fmtBps(p.roc30dSpreadBps)}bp` : "";
      lines.push(
        `  ${idx + 1}. ${pad(p.label, 34)} | MomSpread ${fmtBps(p.momentumSpreadBps)}bp${roc30Str} | NetCarry ${fmtPct(p.netFundingCarryAnnualPct)}/yr | ${spreadStr}`,
      );
    });
  }

  return lines.join("\n");
}

export function formatMarkdownReport(report: AlphaScanReport): string {
  const lines: string[] = [];
  lines.push(`# Parcl V4 Daily Real Estate Alpha Scan (${report.generatedAtEt})`);
  lines.push("");
  lines.push(
    `- **Environment:** \`${report.environment}\` (\`${report.chainId}\`, block \`${report.blockHeight ?? "?"}\`)`,
  );
  lines.push(
    `- **Active Real Estate Markets:** ${report.tradableMarkets}/${report.marketsScanned} (Daily Parcl Labs oracle print: 07:50 ET)`,
  );
  lines.push("");
  lines.push("## City Index Momentum & Carry");
  lines.push("");
  lines.push(
    "| City | Oracle | 7d (bps) | 14d (bps) | 30d (bps) | 90d (bps) | Score | Basis (bps) | Book Spread | Funding (%/yr) | Oracle |",
  );
  lines.push(
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  );

  for (const r of report.rows) {
    lines.push(
      `| **${r.name}** | $${r.oracleUsd.toFixed(2)} | ${fmtBps(r.roc7dBps)} | ${fmtBps(r.roc14dBps)} | ${fmtBps(r.roc30dBps)} | ${fmtBps(r.roc90dBps)} | ${fmtBps(r.compositeMomentumBps)} | ${fmtBps(r.basisBps)} | ${r.spreadBps !== null ? `${r.spreadBps.toFixed(0)} bps` : "n/a"} | ${fmtPct(r.annualFundingPct)} | ${r.tradable ? "Active" : r.oracleStatus} |`,
    );
  }

  lines.push("");
  lines.push("## Top Cross-City Pair Trades");
  lines.push("");
  if (report.topPairs.length === 0) {
    lines.push("_No qualifying pair spreads found._");
  } else {
    lines.push(
      "| Rank | Pair | Composite Spread | 30d Spread | Net Carry (%/yr) | Combined Book Spread |",
    );
    lines.push("| ---: | --- | ---: | ---: | ---: | ---: |");
    report.topPairs.forEach((p, idx) => {
      lines.push(
        `| ${idx + 1} | **${p.label}** | ${fmtBps(p.momentumSpreadBps)} bps | ${fmtBps(p.roc30dSpreadBps)} bps | ${fmtPct(p.netFundingCarryAnnualPct)} | ${p.combinedBookSpreadBps !== null ? `${p.combinedBookSpreadBps.toFixed(0)} bps` : "n/a"} |`,
      );
    });
  }

  return lines.join("\n");
}

/**
 * Format a concise, developer/quant X (Twitter) post summarizing the daily
 * 7:50 AM ET Parcl V4 oracle print, top/bottom city movers (14d/30d/90d),
 * annualized funding carry, and the #1 cross-city pair spread.
 */
export function formatXPost(report: AlphaScanReport): string {
  const parsedMs = Date.parse(report.generatedAtIso);
  const dateLabel = Number.isFinite(parsedMs)
    ? formatEasternDate(parsedMs)
    : report.generatedAtEt;
  const envTag =
    report.environment.toLowerCase() === "mainnet"
      ? ""
      : ` [${report.environment}]`;

  const lines: string[] = [];
  lines.push(`Parcl V4 7:50 ET oracle print (${dateLabel})${envTag}`);

  const active = report.rows.filter((r) => r.tradable);
  const pool = active.length > 0 ? active : report.rows;

  lines.push("");
  if (pool.length === 0) {
    lines.push("No active Real Estate markets scanned.");
  } else {
    const topCount = Math.min(2, Math.ceil(pool.length / 2));
    const bottomCount = Math.min(2, pool.length - topCount);
    const selected = [
      ...pool.slice(0, topCount),
      ...(bottomCount > 0 ? pool.slice(pool.length - bottomCount) : []),
    ];

    lines.push("Movers (14d/30d/90d bps | fund/yr):");
    for (const r of selected) {
      const returns = `${fmtBps(r.roc14dBps)}/${fmtBps(r.roc30dBps)}/${fmtBps(r.roc90dBps)}`;
      lines.push(
        `${r.name} $${r.oracleUsd.toFixed(2)}: ${returns} | ${fmtPct(r.annualFundingPct)}`,
      );
    }
  }

  const topPair = report.topPairs[0];
  lines.push("");
  if (!topPair) {
    lines.push("#1 pair: none (need >=2 active markets with divergent momentum)");
  } else {
    const roc30Part =
      topPair.roc30dSpreadBps !== null
        ? ` (30d ${fmtBps(topPair.roc30dSpreadBps)}bp)`
        : "";
    const bookPart =
      topPair.combinedBookSpreadBps !== null
        ? ` | Book ${topPair.combinedBookSpreadBps.toFixed(0)}bp`
        : "";
    lines.push(`#1 pair: ${topPair.label}`);
    lines.push(
      `Spread ${fmtBps(topPair.momentumSpreadBps)}bp${roc30Part} | Net carry ${fmtPct(topPair.netFundingCarryAnnualPct)}/yr${bookPart}`,
    );
  }

  return lines.join("\n");
}

const DISCORD_MAX_CONTENT_LEN = 2000;

export function buildWebhookPayload(
  webhookUrl: string,
  message: string,
): { content: string } | { text: string } {
  const parsed = new URL(webhookUrl);
  const host = parsed.hostname.toLowerCase();
  const isSlack =
    host === "hooks.slack.com" ||
    host.endsWith(".slack.com") ||
    host.endsWith(".slack-gov.com") ||
    parsed.pathname.startsWith("/services/");

  if (isSlack) {
    return { text: message };
  }

  const isDiscord =
    host === "discord.com" ||
    host === "discordapp.com" ||
    host.endsWith(".discord.com") ||
    host.endsWith(".discordapp.com");

  const content =
    isDiscord && message.length > DISCORD_MAX_CONTENT_LEN
      ? `${message.slice(0, DISCORD_MAX_CONTENT_LEN - 15)}\n...(truncated)`
      : message;

  return { content };
}

export async function postWebhook(
  webhookUrl: string,
  message: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const parsed = new URL(webhookUrl);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Unsupported webhook URL protocol: ${parsed.protocol}`);
  }

  const payload = buildWebhookPayload(webhookUrl, message);
  const res = await fetchImpl(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Webhook POST failed (${res.status} ${res.statusText})${errText ? `: ${errText.slice(0, 200)}` : ""}`,
    );
  }
}
