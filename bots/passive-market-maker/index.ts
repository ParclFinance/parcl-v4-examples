import {
  ParclV4Client,
  buildCancelAllOrdersTx,
  loadAuthFromEnv,
  normalizeOpenOrder,
  priceToNumber,
  sizeToNumber,
  usdcToNumber,
  type EnvironmentName,
  type Market,
  type OpenOrder,
  type Position,
} from "../../shared/parcl-v4.ts";
import {
  DEFAULT_MM_CONFIG,
  computeTwoSidedQuotes,
  planQuoteUpdates,
  type MarketMakerConfig,
  type PriceAnchor,
} from "./strategy.ts";

interface CliOptions {
  env: EnvironmentName;
  live: boolean;
  marketQuery: string;
  loopSeconds: number;
  cancelOnExit: boolean;
  config: MarketMakerConfig;
}

function parseArgs(argv: string[]): CliOptions {
  let env: EnvironmentName = "devnet";
  let live = false;
  let marketQuery = "NYC";
  let loopSeconds = 0;
  let cancelOnExit = true;
  const config: MarketMakerConfig = { ...DEFAULT_MM_CONFIG };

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
      case "--live":
        live = true;
        break;
      case "--dry-run":
        live = false;
        break;
      case "--market":
        marketQuery = next ?? "NYC";
        i++;
        break;
      case "--half-spread-bps":
        config.halfSpreadBps = Number(next);
        i++;
        break;
      case "--spread-bps":
        config.halfSpreadBps = Number(next) / 2;
        i++;
        break;
      case "--size-usd":
        config.orderNotionalUsd = Number(next);
        i++;
        break;
      case "--max-inventory-usd":
        config.maxInventoryUsd = Number(next);
        i++;
        break;
      case "--skew-bps":
        config.maxInventorySkewBps = Number(next);
        i++;
        break;
      case "--requote-bps":
        config.requoteThresholdBps = Number(next);
        i++;
        break;
      case "--anchor":
        if (next === "oracle" || next === "mid" || next === "blend") {
          config.anchor = next as PriceAnchor;
        }
        i++;
        break;
      case "--leverage":
        config.leverage = Number(next);
        i++;
        break;
      case "--loop":
        loopSeconds = Number(next);
        i++;
        break;
      case "--no-cancel-on-exit":
        cancelOnExit = false;
        break;
      case "--help":
      case "-h":
        printHelp();
        process.exit(0);
    }
  }

  return { env, live, marketQuery, loopSeconds, cancelOnExit, config };
}

function printHelp(): void {
  console.log(`
Parcl V4 Passive Two-Sided Market Maker (Post-Only, Zero Dependencies)

Supports both US Real Estate indices (NYC, Miami, USA, ...) and SOL-PERP
(automatically sets margin_mode: "Isolated" when isolatedOnly === true).

Usage:
  node bots/passive-market-maker/index.ts [options]

Options:
  --market <name|id>         Target market name or numeric ID (default: NYC)
  --dry-run                  Compute quotes & print planned txs (default)
  --live                     Submit PlaceOrder / ModifyOrder / CancelAllOrders
  --devnet                   Target Parcl V4 devnet (default)
  --mainnet                  Target Parcl V4 mainnet
  --half-spread-bps <N>      Half-spread per side in bps (default: 35)
  --spread-bps <N>           Total spread across bid/ask in bps (default: 70)
  --size-usd <USD>           Quote size per side in USD notional (default: 100)
  --max-inventory-usd <USD>  Hard inventory cap in USD (default: 500)
  --skew-bps <N>             Max quote skew at full inventory in bps (default: 40)
  --requote-bps <N>          Min price drift in bps before ModifyOrder (default: 5)
  --anchor <mode>            Fair price anchor: oracle | mid | blend (default: blend)
  --leverage <N>             Order leverage cap (default: 3)
  --loop <seconds>           Continuously refresh quotes every N seconds
  --no-cancel-on-exit        Skip CancelAllOrders cleanup on SIGINT/SIGTERM

Environment variables for --live:
  PARCL_ACCOUNT_ID             Numeric trading account ID
  PARCL_AGENT_PRIVATE_KEY_HEX  64-hex Ed25519 agent key seed (preferred, direct /v1/tx)
  PARCL_API_KEY                Hosted API key (fallback, /tx/sign-and-submit)
`);
}

function resolveMarket(markets: Market[], query: string): Market {
  const numeric = Number(query);
  if (Number.isInteger(numeric) && numeric > 0) {
    const byId = markets.find((m) => m.marketId === numeric);
    if (byId) return byId;
  }
  const lower = query.trim().toLowerCase();
  const exact = markets.find((m) => m.name.toLowerCase() === lower);
  if (exact) return exact;
  const partial = markets.find((m) => m.name.toLowerCase().includes(lower));
  if (partial) return partial;
  const available = markets.map((m) => `${m.name}(${m.marketId})`).join(", ");
  throw new Error(`Market "${query}" not found. Available: ${available}`);
}

async function runCycle(
  client: ParclV4Client,
  opts: CliOptions,
  accountId: number,
  auth: ReturnType<typeof loadAuthFromEnv>,
): Promise<Market> {
  const markets = await client.getMarkets();
  const market = resolveMarket(markets, opts.marketQuery);

  let position: Position | null = null;
  let openOrders: OpenOrder[] = [];

  if (accountId > 0) {
    const acct = await client.getAccount(accountId);
    position = acct.positions.find((p) => p.marketId === market.marketId) ?? null;
    openOrders = acct.openOrders
      .map(normalizeOpenOrder)
      .filter((o): o is OpenOrder => o !== null);
    console.log(
      `Account #${acct.accountId} | Collateral=$${usdcToNumber(acct.collateral).toFixed(2)} | Avail=$${usdcToNumber(acct.availableCollateral).toFixed(2)} | OpenOrders=${openOrders.filter((o) => o.marketId === market.marketId).length}`,
    );
  }

  const quote = computeTwoSidedQuotes(market, position, opts.config);
  const bestBidStr = market.bestBid ? `$${priceToNumber(market.bestBid).toFixed(2)}` : "none";
  const bestAskStr = market.bestAsk ? `$${priceToNumber(market.bestAsk).toFixed(2)}` : "none";

  console.log(
    `\n[${market.name} #${market.marketId}] assetClass=${market.assetClass} isolatedOnly=${market.isolatedOnly} status=${market.status} oracleStatus=${market.oracleStatus}`,
  );
  console.log(
    `  Oracle=$${priceToNumber(market.oraclePrice).toFixed(2)} | Book=${bestBidStr} / ${bestAskStr} | Ref(${opts.config.anchor})=$${priceToNumber(quote.referencePriceRaw).toFixed(2)}`,
  );
  console.log(
    `  Inventory=$${quote.netInventoryUsd.toFixed(2)} | Skew=${quote.inventorySkewBps.toFixed(1)}bps | Status: ${quote.reason}`,
  );
  console.log(
    `  Target Bid=${quote.bidPriceRaw ? `$${priceToNumber(quote.bidPriceRaw).toFixed(2)} (${sizeToNumber(quote.bidSizeRaw).toFixed(4)})` : "OFF"} | Target Ask=${quote.askPriceRaw ? `$${priceToNumber(quote.askPriceRaw).toFixed(2)} (${sizeToNumber(quote.askSizeRaw).toFixed(4)})` : "OFF"}`,
  );

  const actions = planQuoteUpdates({
    accountId: accountId || 999999,
    market,
    quote,
    openOrders,
    cfg: opts.config,
  });

  if (actions.length === 0) {
    console.log("  Actions: none");
    return market;
  }

  for (const action of actions) {
    console.log(`  [${action.kind}] ${action.note}`);
    if (!action.transaction) continue;
    if (!opts.live) {
      console.log(`    DRY-RUN tx: ${JSON.stringify(action.transaction)}`);
    } else {
      const res = await client.submitTx(
        { signer: auth.signer, apiKey: auth.apiKey },
        action.transaction,
      );
      const placedId = res.parsed.orderPlaced[0]?.order_id;
      const canceledCount = res.parsed.orderCanceled.length;
      console.log(
        `    LIVE HTTP ${res.status} | status=${res.parsed.status} | placed=${placedId ?? "none"} | canceled=${canceledCount}${res.parsed.error ? ` | error=${res.parsed.error}` : ""}`,
      );
    }
  }

  return market;
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const client = new ParclV4Client({
    env: opts.env,
    validatorUrl: process.env.PARCL_VALIDATOR_URL,
    restUrl: process.env.PARCL_REST_URL,
  });

  const nodeInfo = await client.verifyChainId();
  const accountScopedCancelAll = Boolean(nodeInfo.capabilities?.accountScopedCancelAll);
  console.log(
    `Connected to ${opts.env.toUpperCase()} | chain_id=${nodeInfo.chain_id} | block=${nodeInfo.block_height ?? "?"} | accountScopedCancelAll=${accountScopedCancelAll} | mode=${opts.live ? "LIVE" : "DRY-RUN"}`,
  );

  const auth = loadAuthFromEnv();
  if (opts.live && (!auth.accountId || (!auth.signer && !auth.apiKey))) {
    throw new Error(
      "--live requires PARCL_ACCOUNT_ID and either PARCL_AGENT_PRIVATE_KEY_HEX or PARCL_API_KEY",
    );
  }

  let activeMarketId: number | null = null;
  let shuttingDown = false;

  const cleanup = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (opts.live && opts.cancelOnExit && activeMarketId !== null && auth.accountId > 0) {
      console.log(`\n[${signal}] Pulling resting quotes via CancelAllOrders (market ${activeMarketId})...`);
      try {
        const res = await client.submitTx(
          { signer: auth.signer, apiKey: auth.apiKey },
          buildCancelAllOrdersTx(auth.accountId, activeMarketId),
        );
        console.log(
          `[${signal}] CancelAllOrders HTTP ${res.status} | status=${res.parsed.status} | canceled=${res.parsed.orderCanceled.length}`,
        );
      } catch (err) {
        console.error(`[${signal}] Failed to cancel orders on exit:`, err);
      }
    }
    process.exit(0);
  };

  process.on("SIGINT", () => void cleanup("SIGINT"));
  process.on("SIGTERM", () => void cleanup("SIGTERM"));

  if (opts.loopSeconds > 0) {
    while (!shuttingDown) {
      try {
        const market = await runCycle(client, opts, auth.accountId, auth);
        activeMarketId = market.marketId;
      } catch (err) {
        console.error("Quote cycle error:", err);
      }
      await new Promise((r) => setTimeout(r, opts.loopSeconds * 1000));
    }
  } else {
    await runCycle(client, opts, auth.accountId, auth);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
