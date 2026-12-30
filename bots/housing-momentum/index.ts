import {
  ParclV4Client,
  buildCancelOrderTx,
  buildPlaceOrderTx,
  clampToPriceBand,
  isMarketTradable,
  loadAuthFromEnv,
  notionalUsdToSizeRaw,
  priceToNumber,
  sizeToNumber,
  usdcToNumber,
  type AuthCredentials,
  type EnvironmentName,
  type Position,
} from "../../shared/parcl-v4.ts";
import {
  DEFAULT_MOMENTUM_CONFIG,
  evaluateMarketMomentum,
  planRebalanceOrders,
  type MomentumConfig,
} from "./strategy.ts";

interface CliOptions {
  env: EnvironmentName;
  live: boolean;
  roundtripTest: boolean;
  loopSeconds: number;
  config: MomentumConfig;
}

function parseArgs(argv: string[]): CliOptions {
  let env: EnvironmentName = "devnet";
  let live = false;
  let roundtripTest = false;
  let loopSeconds = 0;
  const config: MomentumConfig = { ...DEFAULT_MOMENTUM_CONFIG };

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
      case "--roundtrip-test":
        roundtripTest = true;
        live = true;
        break;
      case "--loop":
        loopSeconds = Number(next);
        i++;
        break;
      case "--fast-days":
        config.fastDays = Number(next);
        i++;
        break;
      case "--slow-days":
        config.slowDays = Number(next);
        i++;
        break;
      case "--sma-days":
        config.smaDays = Number(next);
        i++;
        break;
      case "--threshold-bps":
        config.entryThresholdBps = Number(next);
        i++;
        break;
      case "--notional":
        config.notionalPerPositionUsd = Number(next);
        i++;
        break;
      case "--max-positions":
        config.maxPositions = Number(next);
        i++;
        break;
      case "--leverage":
        config.leverage = Number(next);
        i++;
        break;
      case "--market-orders":
        config.orderMode = "market";
        break;
      case "--limit-orders":
        config.orderMode = "limit";
        break;
      case "--help":
      case "-h":
        printHelp();
        process.exit(0);
    }
  }

  return { env, live, roundtripTest, loopSeconds, config };
}

function printHelp(): void {
  console.log(`
Parcl V4 Housing Index Momentum Bot (Zero Dependencies)

Usage:
  node bots/housing-momentum/index.ts [options]

Options:
  --dry-run                Evaluate live markets & print planned orders (default)
  --live                   Submit orders (requires PARCL_ACCOUNT_ID + key env var)
  --roundtrip-test         Place a safe out-of-the-money post-only limit order on
                           devnet and immediately cancel it to verify E2E execution
  --devnet                 Target Parcl V4 devnet (default)
  --mainnet                Target Parcl V4 mainnet
  --fast-days <N>          Fast ROC lookback days (default: 14)
  --slow-days <N>          Slow ROC lookback days (default: 30)
  --sma-days <N>           SMA trend filter days (default: 20)
  --threshold-bps <N>      Entry momentum threshold in bps (default: 40 = 0.40%)
  --notional <USD>         USD notional per position (default: 100)
  --max-positions <N>      Max simultaneous city positions (default: 3)
  --leverage <N>           Order leverage cap (default: 2)
  --limit-orders           Post-only GTC limit at best bid/ask (default)
  --market-orders          IOC market orders with max_slippage_bps guard
  --loop <seconds>         Re-run continuously every N seconds

Environment variables for --live / --roundtrip-test:
  PARCL_ACCOUNT_ID             Numeric trading account ID
  PARCL_AGENT_PRIVATE_KEY_HEX  64-hex Ed25519 agent key seed (preferred, direct /v1/tx)
  PARCL_API_KEY                Hosted API key (fallback, /tx/sign-and-submit)
`);
}

function pad(str: string, width: number, right = false): string {
  if (str.length >= width) return str.slice(0, width);
  return right ? str.padStart(width) : str.padEnd(width);
}

async function runRoundtripTest(
  client: ParclV4Client,
  accountId: number,
  auth: AuthCredentials,
): Promise<void> {
  if (client.chainId !== "parcl-v4:devnet:chain-2") {
    throw new Error("--roundtrip-test is restricted to devnet for safety.");
  }

  const [allMarkets, acct] = await Promise.all([
    client.getMarkets(),
    client.getAccount(accountId),
  ]);
  const markets = allMarkets.filter(
    (m) => m.assetClass === "RealEstate" && isMarketTradable(m),
  );
  const occupiedMarketIds = new Set(
    acct.positions
      .filter((p) => BigInt(p.size) > 0n)
      .map((p) => p.marketId),
  );
  const market =
    markets.find((m) => !occupiedMarketIds.has(m.marketId)) ?? markets[0];
  if (!market) throw new Error("No active RealEstate markets found on devnet.");

  const oracleRaw = BigInt(market.oraclePrice);
  const tickSize = BigInt(market.tickSize);
  const safePrice = clampToPriceBand(
    (oracleRaw * 95n) / 100n,
    oracleRaw,
    market.priceBandBps,
    tickSize,
    "down",
  );
  const tinySize = notionalUsdToSizeRaw(25, safePrice);

  const placeTx = buildPlaceOrderTx({
    accountId,
    market,
    side: "Long",
    orderType: "Limit",
    priceRaw: safePrice,
    sizeRaw: tinySize,
    reduceOnly: false,
    postOnly: true,
    timeInForce: "GTC",
    leverage: 2,
  });

  console.log(
    `\n[Roundtrip Test] Placing post-only Long limit on ${market.name} (${market.marketId}) @ $${priceToNumber(safePrice).toFixed(2)} for ${sizeToNumber(tinySize).toFixed(4)} units...`,
  );

  const placeRes = await client.submitTx(auth, placeTx);
  console.log(
    `[Roundtrip Test] PlaceOrder HTTP ${placeRes.status} | status=${placeRes.parsed.status} | height=${placeRes.parsed.finalizedHeight ?? "null"}`,
  );
  if (placeRes.parsed.status !== "success") {
    throw new Error(
      `PlaceOrder failed: ${placeRes.parsed.error ?? JSON.stringify(placeRes.body)}`,
    );
  }

  const orderId: number | null = placeRes.parsed.orderPlaced[0]?.order_id ?? null;
  if (orderId === null) {
    throw new Error("PlaceOrder succeeded but no OrderPlaced event was returned.");
  }

  console.log(`[Roundtrip Test] Cancelling order #${orderId}...`);
  const cancelRes = await client.submitTx(auth, buildCancelOrderTx(orderId));
  const cancelReason = cancelRes.parsed.orderCanceled[0]?.reason ?? "n/a";
  console.log(
    `[Roundtrip Test] CancelOrder HTTP ${cancelRes.status} | status=${cancelRes.parsed.status} | reason=${cancelReason}`,
  );
  if (cancelRes.parsed.status !== "success") {
    throw new Error(
      `CancelOrder failed: ${cancelRes.parsed.error ?? JSON.stringify(cancelRes.body)}`,
    );
  }
}

async function runOnce(opts: CliOptions): Promise<void> {
  const client = new ParclV4Client({
    env: opts.env,
    validatorUrl: process.env.PARCL_VALIDATOR_URL,
    restUrl: process.env.PARCL_REST_URL,
  });

  const nodeInfo = await client.verifyChainId();
  console.log(
    `Connected to ${opts.env.toUpperCase()} | chain_id=${nodeInfo.chain_id} | block=${nodeInfo.block_height ?? "?"} | mode=${opts.live ? "LIVE" : "DRY-RUN"}`,
  );

  const { accountId, signer, apiKey } = loadAuthFromEnv();
  if (opts.live && (!accountId || (!signer && !apiKey))) {
    throw new Error(
      "--live requires PARCL_ACCOUNT_ID and either PARCL_AGENT_PRIVATE_KEY_HEX or PARCL_API_KEY",
    );
  }

  if (opts.roundtripTest) {
    await runRoundtripTest(client, accountId, { signer, apiKey });
    return;
  }

  const allMarkets = await client.getMarkets();
  const reMarkets = allMarkets.filter((m) => m.assetClass === "RealEstate");

  const signals = await Promise.all(
    reMarkets.map(async (market) => {
      const historyResp = await client.getOracleHistory(market.marketId);
      return evaluateMarketMomentum(market, historyResp.prices, opts.config);
    }),
  );

  console.log("\nReal Estate Index Momentum Scan:");
  console.log(
    [
      pad("Market", 14),
      pad("Oracle", 9, true),
      pad("Days", 6, true),
      pad(`${opts.config.fastDays}d bps`, 9, true),
      pad(`${opts.config.slowDays}d bps`, 9, true),
      pad("Score", 8, true),
      pad("Spread", 8, true),
      pad("Fund%/yr", 9, true),
      pad("Signal", 7),
      "Note",
    ].join("  "),
  );
  console.log("-".repeat(118));

  for (const s of signals) {
    console.log(
      [
        pad(s.market.name, 14),
        pad(`$${s.oracleUsd.toFixed(2)}`, 9, true),
        pad(String(s.historyPoints), 6, true),
        pad(s.fastRocBps !== null ? s.fastRocBps.toFixed(0) : "n/a", 9, true),
        pad(s.slowRocBps !== null ? s.slowRocBps.toFixed(0) : "n/a", 9, true),
        pad(
          s.compositeScoreBps !== null ? s.compositeScoreBps.toFixed(0) : "n/a",
          8,
          true,
        ),
        pad(s.spreadBps !== null ? `${s.spreadBps.toFixed(0)}bp` : "n/a", 8, true),
        pad(`${s.annualFundingPct.toFixed(1)}%`, 9, true),
        pad(s.signal, 7),
        s.reason,
      ].join("  "),
    );
  }

  let positions: Position[] = [];
  if (accountId > 0) {
    const acct = await client.getAccount(accountId);
    positions = acct.positions;
    console.log(
      `\nAccount #${acct.accountId} | Collateral: $${usdcToNumber(acct.collateral).toFixed(2)} | Available: $${usdcToNumber(acct.availableCollateral).toFixed(2)} | Open Positions: ${acct.positions.length}`,
    );
  }

  const planned = planRebalanceOrders(
    signals,
    positions,
    accountId || 999999,
    opts.config,
  );

  if (planned.length === 0) {
    console.log("\nPlanned Orders: none (no markets crossed threshold or already aligned).");
    return;
  }

  console.log(`\nPlanned Orders (${planned.length}):`);
  for (const order of planned) {
    console.log(
      `  [${order.action}] ${order.marketName} (${order.marketId}) ${order.side} | size=${sizeToNumber(order.sizeRaw).toFixed(4)} | ${order.note}`,
    );
    if (!opts.live) {
      console.log(`    DRY-RUN tx: ${JSON.stringify(order.transaction)}`);
    } else {
      const res = await client.submitTx({ signer, apiKey }, order.transaction);
      const placedId = res.parsed.orderPlaced[0]?.order_id;
      const fillCount = res.parsed.fills.length;
      console.log(
        `    LIVE HTTP ${res.status} | status=${res.parsed.status} | order_id=${placedId ?? "none"} | fills=${fillCount}${res.parsed.error ? ` | error=${res.parsed.error}` : ""}`,
      );
    }
  }
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.loopSeconds > 0) {
    while (true) {
      try {
        await runOnce(opts);
      } catch (err) {
        console.error("Loop iteration error:", err);
      }
      await new Promise((r) => setTimeout(r, opts.loopSeconds * 1000));
    }
  } else {
    await runOnce(opts);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
