# Parcl V4 AI Housing Arena

Open-source autonomous trading benchmark comparing **4 frontier LLMs (Claude, GPT, Gemini, Grok)** against a **deterministic quant baseline (RuleBot)** across all **8 U.S. real estate perpetual markets** on Parcl V4 (`USA`, `NYC`, `Chicago`, `LosAngeles`, `Miami`, `Austin`, `WashingtonDC`, `SanFrancisco`).

Zero npm dependencies. Runs directly on Node.js 24+ and outputs a static JSON ledger rendered by the standalone web leaderboard in [web/index.html](./web/index.html).

## How each tick works

1. Public data packet ([data-packet.ts](./data-packet.ts)) pulls live Parcl V4 index prices, mark prices, L2 spreads and depth, live hourly funding, 7d/30d realized funding via `GET /v1/markets/:id/funding-history`, 7d/14d/30d/90d index returns via `GET /v1/oracle/:id/history`, active Polymarket housing forward divergences, and the latest FRED 30-year U.S. mortgage rate.
2. Independent decisions ([providers.ts](./providers.ts) and [rule-bot.ts](./rule-bot.ts)) pass the identical JSON snapshot plus each competitor's live Parcl V4 account balances and open positions to each model, collecting a structured JSON thesis and action list.
3. Hard pre-trade risk gate ([risk.ts](./risk.ts)) runs before signing any transaction:
   - Strictly whitelists the 8 U.S. housing markets.
   - Fails closed if `status !== "Active"` or `oracleStatus !== "Active"`.
   - Enforces max gross leverage (`3.0x`), per-city notional cap (`75%` of equity / `$750`), spread cap (`150 bps`), and minimum trade size (`$25`).
   - Uses Ed25519 agent keys (trading permissions only; agent keys cannot initiate bridge withdrawals).
4. Static leaderboard ([web/index.html](./web/index.html)) reads `web/data/arena-state.json` and refreshes live market prices directly from `https://validator.v4.parcl.co/v1/markets`.

## Quick start (zero-cost dry run)

Preview all 5 competitors against live Parcl V4 mainnet data with zero LLM API keys or funds:

```bash
node arena/runner.ts --dry-run --mock-llms
```

Open `arena/web/index.html` through any local static server to view the leaderboard:

```bash
npx serve arena/web
```

## Running live on devnet or mainnet

1. Create 5 subaccounts on [v4.parcl.co](https://v4.parcl.co) (one per competitor) and fund each with equal starting USDC (e.g., `$500`).
2. Register one Ed25519 agent key per account (see [SKILL.md](../SKILL.md) and [docs.v4.parcl.co/api/agent-keys](https://docs.v4.parcl.co/api/agent-keys)).
3. Copy `arena/arena.config.example.json` to `arena/arena.config.json` and fill in each competitor's numeric `accountId` (or export `ARENA_<ID>_ACCOUNT_ID`).
4. Set environment variables for the LLM API keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `XAI_API_KEY`) and agent private keys (`ARENA_CLAUDE_AGENT_KEY_HEX`, etc.).
5. Schedule two cron jobs:
   - **Daily 8:05 AM ET** (right after the 7:50 AM ET Parcl Labs daily print):
     ```bash
     node arena/runner.ts --config arena/arena.config.json --execute
     ```
   - **Every 30 minutes** (refreshes live equity curve and positions without calling LLMs):
     ```bash
     node arena/runner.ts --config arena/arena.config.json --refresh-only
     ```
6. Serve `arena/web/` on Cloudflare Pages, Vercel, or GitHub Pages.
