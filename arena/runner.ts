#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AgentKeySigner,
  ParclV4Client,
  buildPlaceOrderTx,
  priceToNumber,
  type EnvironmentName,
} from "../shared/parcl-v4.ts";
import { collectArenaDataPacket, fetchCompetitorPortfolio } from "./data-packet.ts";
import { buildMockLlmDecision, callLlmCompetitor } from "./providers.ts";
import { DEFAULT_ARENA_RISK_LIMITS, evaluateDecisionRisk } from "./risk.ts";
import { runRuleBot } from "./rule-bot.ts";
import type {
  AgentDecision,
  ArenaConfig,
  ArenaState,
  CompetitorConfig,
  CompetitorState,
  DecisionFeedEntry,
  ExecutedOrderRecord,
  HousingMarketSnapshot,
} from "./types.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CONFIG_PATH = path.join(__dirname, "arena.config.example.json");
const DEFAULT_STATE_PATH = path.join(__dirname, "web", "data", "arena-state.json");

const ARENA_DISCLAIMER =
  "Open-source engineering benchmark comparing autonomous LLM agents and a deterministic quant control on Parcl V4 U.S. housing perpetuals. Educational and research purposes only. Not financial advice.";

interface CliOpts {
  envOverride: EnvironmentName | null;
  configPath: string;
  statePath: string;
  execute: boolean;
  mockLlms: boolean;
  refreshOnly: boolean;
}

function parseArgs(argv: string[]): CliOpts {
  let envOverride: EnvironmentName | null = null;
  let configPath = DEFAULT_CONFIG_PATH;
  let statePath = DEFAULT_STATE_PATH;
  let execute = false;
  let mockLlms = false;
  let refreshOnly = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = argv[i + 1];
    switch (a) {
      case "--env":
        if (next === "devnet" || next === "mainnet") envOverride = next;
        i++;
        break;
      case "--config":
        if (next) configPath = path.resolve(next);
        i++;
        break;
      case "--state":
        if (next) statePath = path.resolve(next);
        i++;
        break;
      case "--execute":
        execute = true;
        break;
      case "--dry-run":
        execute = false;
        break;
      case "--mock-llms":
        mockLlms = true;
        break;
      case "--refresh-only":
        refreshOnly = true;
        break;
      case "--help":
      case "-h":
        console.log(`
Parcl V4 AI Housing Arena Runner

Usage:
  node arena/runner.ts [options]

Options:
  --env <devnet|mainnet>  Override environment from config
  --config <path>         Path to arena config JSON (default: arena/arena.config.example.json)
  --state <path>          Output Arena state JSON for web UI (default: arena/web/data/arena-state.json)
  --dry-run               Simulate decisions & orders without broadcasting transactions (default)
  --execute               Broadcast real signed Ed25519 agent-key orders via POST /v1/tx
  --mock-llms             Use deterministic live-data mock LLM decisions (zero LLM API cost)
  --refresh-only          Refresh live market tape & on-chain account equity without calling LLMs
`);
        process.exit(0);
    }
  }

  return { envOverride, configPath, statePath, execute, mockLlms, refreshOnly };
}

function loadExistingState(statePath: string): ArenaState | null {
  if (!fs.existsSync(statePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(statePath, "utf8")) as ArenaState;
  } catch {
    return null;
  }
}

function resolveAccountId(comp: CompetitorConfig): number | null {
  const envName = `ARENA_${comp.id.toUpperCase()}_ACCOUNT_ID`;
  const envVal = process.env[envName];
  if (envVal && /^\d+$/.test(envVal.trim())) {
    return Number(envVal.trim());
  }
  return comp.accountId;
}

async function run(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const rawConfig = JSON.parse(fs.readFileSync(opts.configPath, "utf8")) as ArenaConfig;
  const env: EnvironmentName = opts.envOverride ?? rawConfig.env ?? "mainnet";
  const risk = { ...DEFAULT_ARENA_RISK_LIMITS, ...(rawConfig.risk ?? {}) };

  const client = new ParclV4Client({
    env,
    validatorUrl: process.env.PARCL_VALIDATOR_URL,
    restUrl: process.env.PARCL_REST_URL,
  });

  if (opts.execute) {
    await client.verifyChainId();
  }

  const { packet, rawMarkets } = await collectArenaDataPacket(client);
  const snapshotsByCity = new Map(packet.markets.map((m) => [m.name, m]));
  const snapshotsById = new Map<number, HousingMarketSnapshot>(
    packet.markets.map((m) => [m.marketId, m]),
  );

  const prevState = loadExistingState(opts.statePath);
  const prevById = new Map((prevState?.competitors ?? []).map((c) => [c.id, c]));
  const feed: DecisionFeedEntry[] = [...(prevState?.feed ?? [])];
  const competitorsOut: CompetitorState[] = [];

  console.log(
    `[Arena] ${packet.timestampIso} | env=${env} | mode=${opts.execute ? "LIVE" : "DRY_RUN"} | refreshOnly=${opts.refreshOnly} | markets=${packet.markets.length} | mortgage30y=${packet.macro.mortgage30yPct ?? "n/a"}%`,
  );

  for (const comp of rawConfig.competitors) {
    const accountId = resolveAccountId(comp);
    const prev = prevById.get(comp.id);
    const portfolio = await fetchCompetitorPortfolio(
      client,
      accountId,
      comp.startingEquityUsd,
      snapshotsById,
    );

    let lastThesis = prev?.lastThesis ?? null;
    let totalDecisions = prev?.totalDecisions ?? 0;
    let totalOrdersSubmitted = prev?.totalOrdersSubmitted ?? 0;

    if (!opts.refreshOnly) {
      let decision: AgentDecision;
      try {
        if (comp.kind === "rulebot") {
          decision = runRuleBot(packet, portfolio);
        } else if (opts.mockLlms) {
          decision = buildMockLlmDecision(comp, packet, portfolio);
        } else {
          decision = await callLlmCompetitor({
            competitor: comp,
            packet,
            portfolio,
            limits: risk,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[Arena][${comp.name}] decision error: ${msg}`);
        decision = {
          thesis: `Decision skipped due to provider error (${msg.slice(0, 120)}). Holding existing positions.`,
          actions: [],
          rawModel: comp.model,
        };
      }

      const checked = evaluateDecisionRisk({
        decision,
        portfolio,
        snapshots: snapshotsByCity,
        rawMarkets,
        limits: risk,
      });

      const executedOrders: ExecutedOrderRecord[] = [];
      let signer: AgentKeySigner | null = null;
      if (opts.execute && comp.agentPrivateKeyEnv && process.env[comp.agentPrivateKeyEnv]) {
        signer = new AgentKeySigner(process.env[comp.agentPrivateKeyEnv] as string);
      }

      for (const order of checked.planned) {
        const rawMarket = rawMarkets.get(order.market);
        const priceUsd = priceToNumber(order.limitPriceRaw);
        if (!opts.execute || !rawMarket || !accountId || !signer) {
          executedOrders.push({
            market: order.market,
            action: order.action,
            side: order.side,
            notionalUsd: Number(order.notionalUsd.toFixed(2)),
            priceUsd: Number(priceUsd.toFixed(2)),
            status: "simulated",
            txHash: null,
            error:
              opts.execute && (!accountId || !signer)
                ? "Missing accountId or agent key env; simulated only"
                : null,
            reason: order.reason,
          });
          continue;
        }

        const tx = buildPlaceOrderTx({
          accountId,
          market: rawMarket,
          side: order.side,
          orderType: order.orderType,
          priceRaw: order.limitPriceRaw,
          sizeRaw: order.sizeRaw,
          reduceOnly: order.reduceOnly,
          postOnly: order.postOnly,
          timeInForce: order.postOnly ? "GTC" : "IOC",
          maxSlippageBps: order.orderType === "Market" ? risk.maxSlippageBps : undefined,
          marginMode: rawMarket.isolatedOnly ? "Isolated" : "Cross",
        });

        try {
          const res = await client.submitWithAgentKey(signer, tx);
          const ok = res.status >= 200 && res.status < 300 && res.parsed.status === "success";
          const hasFill = res.parsed.fills.length > 0;
          if (ok) totalOrdersSubmitted++;
          executedOrders.push({
            market: order.market,
            action: order.action,
            side: order.side,
            notionalUsd: Number(order.notionalUsd.toFixed(2)),
            priceUsd: Number(priceUsd.toFixed(2)),
            status: !ok ? "failed" : hasFill ? "filled" : "submitted",
            txHash: res.parsed.hash,
            error: ok ? null : res.parsed.error ?? `HTTP ${res.status}`,
            reason: order.reason,
          });
        } catch (err) {
          executedOrders.push({
            market: order.market,
            action: order.action,
            side: order.side,
            notionalUsd: Number(order.notionalUsd.toFixed(2)),
            priceUsd: Number(priceUsd.toFixed(2)),
            status: "failed",
            txHash: null,
            error: err instanceof Error ? err.message : String(err),
            reason: order.reason,
          });
        }
      }

      lastThesis = decision.thesis;
      totalDecisions++;

      feed.unshift({
        id: `${comp.id}-${Date.now()}`,
        timestampIso: packet.timestampIso,
        competitorId: comp.id,
        competitorName: comp.name,
        competitorColor: comp.color,
        model: decision.rawModel ?? comp.model,
        thesis: decision.thesis,
        orders: executedOrders,
        rejectedCount: checked.rejected.length,
      });

      console.log(
        `  [${comp.name}] equity=$${portfolio.equityUsd.toFixed(2)} | orders=${executedOrders.length} | rejected=${checked.rejected.length} | thesis="${decision.thesis.slice(0, 90)}"`,
      );
    }

    // Re-fetch account equity after live execution so leaderboard reflects immediate fills
    const finalPortfolio =
      opts.execute && accountId && !opts.refreshOnly
        ? await fetchCompetitorPortfolio(client, accountId, comp.startingEquityUsd, snapshotsById)
        : portfolio;

    const returnPct =
      comp.startingEquityUsd > 0
        ? ((finalPortfolio.equityUsd - comp.startingEquityUsd) / comp.startingEquityUsd) * 100
        : 0;

    const history = [...(prev?.equityHistory ?? [])];
    history.push({
      timestampIso: packet.timestampIso,
      equityUsd: Number(finalPortfolio.equityUsd.toFixed(2)),
      returnPct: Number(returnPct.toFixed(3)),
      grossLeverage: Number(finalPortfolio.grossLeverage.toFixed(2)),
    });
    // Retain up to 1,500 snapshots (~60 days of hourly refreshes)
    const trimmedHistory = history.slice(-1500);

    competitorsOut.push({
      id: comp.id,
      name: comp.name,
      kind: comp.kind,
      model: comp.model,
      color: comp.color,
      tagline: comp.tagline,
      accountId,
      startingEquityUsd: comp.startingEquityUsd,
      portfolio: finalPortfolio,
      returnPct: Number(returnPct.toFixed(3)),
      totalDecisions,
      totalOrdersSubmitted,
      lastThesis,
      lastUpdatedIso: packet.timestampIso,
      equityHistory: trimmedHistory,
    });
  }

  // Sort leaderboard highest return % first
  competitorsOut.sort((a, b) => b.returnPct - a.returnPct);

  const nextState: ArenaState = {
    schemaVersion: 1,
    arenaTitle: rawConfig.arenaTitle || "Parcl V4 AI Housing Arena",
    env,
    mode: opts.execute ? "live" : "dry_run",
    disclaimer: ARENA_DISCLAIMER,
    updatedAtIso: packet.timestampIso,
    macro: packet.macro,
    markets: packet.markets,
    competitors: competitorsOut,
    feed: feed.slice(0, 200),
  };

  fs.mkdirSync(path.dirname(opts.statePath), { recursive: true });
  fs.writeFileSync(opts.statePath, `${JSON.stringify(nextState, null, 2)}\n`, "utf8");
  console.log(`[Arena] State written to ${opts.statePath}`);
}

run().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
