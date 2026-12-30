import fs from "node:fs";
import { ParclV4Client, type EnvironmentName } from "../../shared/parcl-v4.ts";
import {
  buildAlphaScanReport,
  formatMarkdownReport,
  formatTerminalReport,
  formatXPost,
  postWebhook,
} from "./scanner.ts";

type OutputFormat = "table" | "md" | "json" | "x";

interface CliOptions {
  env: EnvironmentName;
  format: OutputFormat;
  topPairs: number;
  outPath: string | null;
  webhookUrl: string | null;
}

function parseArgs(argv: string[]): CliOptions {
  let env: EnvironmentName = "devnet";
  let format: OutputFormat = "table";
  let topPairs = 5;
  let outPath: string | null = null;
  let webhookUrl: string | null = process.env.SCANNER_WEBHOOK_URL?.trim() || null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    switch (arg) {
      case "--mainnet":
        env = "mainnet";
        break;
      case "--devnet":
        env = "devnet";
        break;
      case "--format":
        if (next === "table" || next === "md" || next === "json" || next === "x") {
          format = next;
        }
        i++;
        break;
      case "--top-pairs":
        topPairs = Math.max(1, Number(next) || 5);
        i++;
        break;
      case "--out":
        outPath = next ?? null;
        i++;
        break;
      case "--webhook":
        webhookUrl = next?.trim() || null;
        i++;
        break;
      case "--help":
      case "-h":
        printHelp();
        process.exit(0);
    }
  }

  return { env, format, topPairs, outPath, webhookUrl };
}

function printHelp(): void {
  console.log(`
Parcl V4 Daily 7:50 AM ET Oracle Print & Cross-City Pair-Trade Scanner

Zero auth required. Scans all Real Estate markets on devnet or mainnet, computes
7d/14d/30d/90d momentum + annualized funding carry + top Long/Short city spreads.

Usage:
  node bots/daily-alpha-scanner/index.ts [options]

Options:
  --devnet            Scan Parcl V4 devnet (default)
  --mainnet           Scan Parcl V4 mainnet
  --format <fmt>      Output format: table | md | json | x (default: table)
  --top-pairs <N>     Number of top cross-city pair spreads to show (default: 5)
  --out <path>        Optionally write the formatted report to a file
  --webhook <url>     Optionally POST the formatted report to a Discord or Slack
                      webhook (fallback: SCANNER_WEBHOOK_URL env var)
`);
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const client = new ParclV4Client({
    env: opts.env,
    validatorUrl: process.env.PARCL_VALIDATOR_URL,
    restUrl: process.env.PARCL_REST_URL,
  });

  const nodeInfo = await client.verifyChainId();
  const markets = (await client.getMarkets()).filter(
    (m) => m.assetClass === "RealEstate",
  );

  const marketsWithHistory = await Promise.all(
    markets.map(async (market) => {
      const hist = await client.getOracleHistory(market.marketId);
      return { market, history: hist.prices };
    }),
  );

  const report = buildAlphaScanReport({
    environment: opts.env,
    chainId: nodeInfo.chain_id,
    blockHeight: nodeInfo.block_height ?? null,
    marketsWithHistory,
    topPairsCount: opts.topPairs,
  });

  const output =
    opts.format === "json"
      ? JSON.stringify(report, null, 2)
      : opts.format === "md"
        ? formatMarkdownReport(report)
        : opts.format === "x"
          ? formatXPost(report)
          : formatTerminalReport(report);

  console.log(output);

  if (opts.outPath) {
    fs.writeFileSync(opts.outPath, `${output}\n`, "utf8");
    console.error(`Report written to ${opts.outPath}`);
  }

  if (opts.webhookUrl) {
    await postWebhook(opts.webhookUrl, output);
    console.error("Report posted to webhook.");
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
