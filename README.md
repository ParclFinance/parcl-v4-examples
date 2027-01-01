# Parcl V4 Trading & Monitoring Bots

Zero-dependency TypeScript bots for trading, market-making, and monitoring **Parcl V4** US residential real estate index perpetuals (`USA`, `NYC`, `Miami`, `SanFrancisco`, `LosAngeles`, `Chicago`, `Austin`, `WashingtonDC`) and crypto perpetuals (`SOL-PERP`).

- **Node 24+ native TypeScript** — runs directly via `node`, zero `npm install`, zero runtime dependencies.
- **Direct Validator Execution (`POST /v1/tx`)** — local Ed25519 Agent Key signing via `node:crypto` (with hosted `X-API-Key` fallback).
- **Protocol-safe by default** — pinned `chain_id` verification via `GET /v1/node/info`, fail-closed `oracleStatus === "Active"` guards, exact `1e8`/`1e6`/`1e9` fixed-point math, tick alignment, and price-band clamping.

---

## Repository Layout

```text
parcl-v4-examples/
├── SKILL.md                             # Drop-in agent skill for Claude Code / Codex / OpenCode
├── shared/
│   └── parcl-v4.ts                      # Zero-dep client, Ed25519 AgentKeySigner, tx builders & event parser
├── research/
│   ├── polymarket-parcl-v4-basis.md     # Q4 2026 empirical Polymarket <-> Parcl V4 housing basis study + charts
│   └── charts/                          # High-DPI PNG charts (convergence, execution regimes, 8-city edge map)
├── arena/
│   ├── runner.ts                        # AI Housing Arena: 4 frontier LLMs vs RuleBot across all 8 U.S. housing perps
│   ├── web/                             # Standalone static Parcl V4 terminal leaderboard (index.html + arena-state.json)
│   └── README.md                        # Arena setup, risk limits & live scheduling instructions
├── bots/
│   ├── housing-momentum/                # 14d/30d ROC + 20d SMA trend bot (--dry-run, --live, --roundtrip-test, --loop)
│   ├── passive-market-maker/            # Post-only 2-sided quoter with inventory skew & ModifyOrder hygiene
│   ├── daily-alpha-scanner/             # 7:50 AM ET oracle print & Long/Short city pair-trade scanner
│   └── polymarket-arb/                  # Polymarket <-> Parcl V4 housing arb scanner & historical backtester
└── test/
    ├── parcl-v4.test.ts                 # Native `node --test` unit suite covering shared lib & core bots
    ├── polymarket-arb.test.ts           # Unit suite for Polymarket <-> Parcl V4 parsers, books, fees & backtester
    └── arena.test.ts                    # Unit suite for AI Housing Arena risk gate, RuleBot & JSON decision parser
```

---

## Quickstart (No Keys Needed)

Requires **Node.js 24+**. Clone and run immediately against live devnet market data:

```bash
# 1. Run the full unit test suite
npm test

# 2. Scan all Real Estate markets for 7d/14d/30d/90d momentum, carry & top Long/Short city spreads
npm run scan
# Markdown or JSON output for desks / webhooks / Discord:
node bots/daily-alpha-scanner/index.ts --mainnet --format md
node bots/daily-alpha-scanner/index.ts --devnet --format json --top-pairs 3

# 3. Dry-run the Housing Index Momentum bot
npm run momentum
node bots/housing-momentum/index.ts --mainnet --dry-run --notional 250 --max-positions 3

# 4. Dry-run the Passive Market Maker on NYC or SOL-PERP
npm run mm
node bots/passive-market-maker/index.ts --market SOL-PERP --spread-bps 40 --size-usd 150 --dry-run

# 5. Scan live Polymarket <-> Parcl V4 housing basis & run historical backtest (public mainnet APIs)
npm run arb
npm run arb:backtest
node bots/polymarket-arb/index.ts --mode live --notional 500 --min-edge-bps 75 --format md
node bots/polymarket-arb/index.ts --mode backtest --max-events 8 --notional 500

# 6. Dry-run the AI Housing Arena (4 LLMs vs RuleBot across all 8 U.S. housing markets)
npm run arena:dry-run
npx serve arena/web
```

---

## Live Devnet Execution & Roundtrip Verification

### 1. Create an Agent Key

Generate an Ed25519 Agent Key in the Parcl V4 UI:
- **Devnet:** `https://devnet.v4.parcl.co/profile/keys`
- **Mainnet:** `https://v4.parcl.co/profile/keys`

Agent keys can `PlaceOrder`, `ModifyOrder`, `CancelOrder`, `CancelAllOrders`, and `AdjustIsolatedMargin`. They **cannot withdraw or transfer collateral**.

### 2. Export Credentials

```bash
export PARCL_ACCOUNT_ID="27"
export PARCL_AGENT_PRIVATE_KEY_HEX="<64-hex-char-ed25519-seed>"
# Optional fallback if using a hosted API key instead of an Agent Key:
# export PARCL_API_KEY="prcl_sk_..."
```

### 3. Verify End-to-End Signing & Execution on Devnet

`--roundtrip-test` rests a small out-of-the-money `post_only` Long limit 5% below oracle on devnet, parses the `OrderPlaced` event ID, and immediately cancels it via `CancelOrder`:

```bash
node bots/housing-momentum/index.ts --roundtrip-test
```

### 4. Run Bots Live

```bash
# Housing Index Momentum — post-only GTC entries, hourly loop on devnet
node bots/housing-momentum/index.ts --devnet --live --notional 100 --max-positions 3 --loop 3600

# Passive Market Maker — 70 bps total spread on NYC, 10s quote loop, auto CancelAllOrders on Ctrl+C
node bots/passive-market-maker/index.ts --devnet --live --market NYC --spread-bps 70 --size-usd 100 --max-inventory-usd 500 --loop 10

# Passive Market Maker on SOL-PERP (automatically sets margin_mode: "Isolated")
node bots/passive-market-maker/index.ts --devnet --live --market SOL-PERP --spread-bps 40 --size-usd 100 --loop 5
```

---

## Strategy Overview

### 1. Housing Index Momentum (`bots/housing-momentum`)
- **Signal:** Dual-horizon rate of change (`14d` fast ROC + `30d` slow ROC) confirmed by `20d` SMA trend alignment on daily Parcl Labs oracle prints.
- **Guards:** Fail-closed on `status === "Active"` and `oracleStatus === "Active"`, max bid-ask spread cap (`300 bps` default), adverse annualized funding cap (`50%/yr` default), and live Open Interest headroom clamping.
- **Execution:** Post-only GTC limits at best bid/ask (or IOC market orders with `max_slippage_bps`), plus automatic `reduce_only: true` closes/flips when signals decay or reverse.

### 2. Passive Market Maker (`bots/passive-market-maker`)
- **Quoting:** Two-sided `post_only: true` GTC quotes around `oracle`, `mid`, or `blend` (50/50) fair value with linear inventory skew and hard per-side inventory caps.
- **Order Hygiene:** Reconciles resting orders each tick — keeps quotes within `requoteThresholdBps`, updates drifted quotes atomically with `ModifyOrder`, cancels duplicates, and pulls all quotes via market-scoped `CancelAllOrders` on stale/halted oracles or process exit (`SIGINT`/`SIGTERM`).
- **Cross & Isolated Support:** Automatically omits `margin_mode` on Cross markets and sets `"margin_mode": "Isolated"` on `isolatedOnly: true` markets like `SOL-PERP`.

### 3. Daily Alpha Scanner (`bots/daily-alpha-scanner`)
- **Oracle Print Monitor:** Built around the daily **7:50 AM ET** Parcl Labs housing index print; reports 7d/14d/30d/90d ROC, mark-vs-oracle basis, top-of-book spread, and annualized funding carry across every US city market.
- **Cross-City Pair Trades:** Ranks market-neutral Long/Short city spreads (e.g., `Long Miami / Short SanFrancisco`) by composite momentum divergence, net annualized funding carry (`shortFunding - longFunding`), and combined book crossing cost.
- **Outputs:** Aligned terminal table (`--format table`), Markdown brief (`--format md`), or structured JSON (`--format json`, optional `--out <file>`).

### 4. Polymarket ↔ Parcl V4 Housing Arbitrage Research Tool & Backtester (`bots/polymarket-arb`)
- **Clean-Room Public Data Pipeline:** Queries live public Parcl V4 Mainnet endpoints (`/v1/markets`, `/v1/markets/{id}/orderbook`, `/v1/oracle/{id}/history`, `/v1/fee-tiers`) alongside Polymarket public Gamma, CLOB (`/book`, `/fee-rate`), and Data API v2 (`/v2/prices-history`, chunked in 14-day windows).
- **Implied Distribution & L2 Depth Walking:** Parses each Polymarket housing event's city, `sqft` multiplier, settlement date, and bracket bounds (`<$X`, `$X - $Y`, `$Z+`, `K`/`M`), reconstructs Polymarket's implied expected settlement $/sqft and `P(settle > oracle)`, and walks real L2 orderbooks on both venues for `--notional` USD.
- **Full Cost Waterfall & Historical Replay:** Deducts live Parcl V4 taker/maker fees (configurable `--parcl-maker` / `--parcl-fee-bps`), Parcl L2 round-trip spread/slippage, signed Parcl funding carry to settlement, Polymarket CLOB spread/slippage, and Polymarket's dynamic taker fee curve (`shares * (base_fee / 10000) * p * (1 - p)`, overridable via `--poly-fee-bps`). Flags open-tail censoring (`TAIL_CENSORED`) and structural city-vs-metro index mismatches (`INDEX_BASIS_GAP`).
- **Disclaimer:** Research and backtesting tool only — not financial advice. Real-world execution faces basis risk (tail cutoffs, binary bracket discretization vs. linear perps, city vs. metro index specs), funding-rate variability, and thin orderbook depth.

### 5. AI Housing Arena (`arena`)
Autonomous benchmark comparing Claude, GPT, Gemini, and Grok against a deterministic quant control (`RuleBot`) across all 8 U.S. housing perpetuals (`USA`, `NYC`, `Chicago`, `LosAngeles`, `Miami`, `Austin`, `WashingtonDC`, `SanFrancisco`). Each tick builds an identical public data packet (Parcl V4 prices, L2 depth, 7d/30d realized funding, 7d-90d index momentum, active Polymarket housing overlays, and FRED 30Y mortgage rates), runs every model through a hard pre-trade risk gate, and writes `arena/web/data/arena-state.json` for the standalone static leaderboard in [`arena/web/index.html`](./arena/web/index.html). See [`arena/README.md`](./arena/README.md) for live devnet/mainnet setup.

---

## Install `SKILL.md` for Coding Agents

Drop [`SKILL.md`](./SKILL.md) into Claude Code, Codex, or OpenCode so your coding agent knows Parcl V4's endpoints, scales, signing contract, and protocol edge cases out of the box:

```bash
# Claude Code (project or global)
mkdir -p ~/.claude/skills/parcl-v4
cp SKILL.md ~/.claude/skills/parcl-v4/SKILL.md

# Codex / OpenCode (or fetch directly from docs)
curl -fsSL https://docs.v4.parcl.co/SKILL.md -o SKILL.md
```

Full protocol reference: [`https://docs.v4.parcl.co`](https://docs.v4.parcl.co) (`https://docs.v4.parcl.co/llms-full.txt`).

---

## Risk Notice

This repository is provided for educational and reference purposes under the MIT License. Test all configuration changes on **devnet** first (`parcl-v4:devnet:chain-2`) and size positions conservatively before running `--live` on mainnet.
