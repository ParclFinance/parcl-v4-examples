---
name: parcl-v4
description: >-
  Programmatic trading, market data, and bot development for Parcl V4 perpetual
  futures on US city real estate price indices (USA, NYC, Chicago, LosAngeles,
  Miami, Austin, WashingtonDC, SanFrancisco) and crypto perps. Use when a user
  asks to fetch real estate index prices, analyze housing index momentum or
  funding rates, check orderbooks, or build trading/market-making bots on Parcl V4.
---

# Parcl V4 Trading & Market Data Skill

Parcl V4 is a perpetual futures exchange for US residential real estate price indices (`assetClass: "RealEstate"`, daily oracle sourced from Parcl Labs) and crypto perpetuals (`SOL-PERP`).

Full live docs: `https://docs.v4.parcl.co/llms-full.txt`

## 1. Environments & Chain IDs

Always pin `chain_id` via `GET /v1/node/info` before signing any transaction.

| Environment | Validator API (Live State + `/v1/tx`) | REST API (Hosted Sign + History) | WebSocket | Chain ID |
| --- | --- | --- | --- | --- |
| Devnet (default for testing) | `https://v4-api.dev.parcllabs.com` | `https://v4-rest-api.dev.parcllabs.com` | `wss://v4-api.dev.parcllabs.com/v1/ws` | `parcl-v4:devnet:chain-2` |
| Mainnet | `https://validator.v4.parcl.co` | `https://api.v4.parcl.co` | `wss://validator.v4.parcl.co/v1/ws` | `parcl-v4:mainnet:chain-1` |

## 2. Scales & Fixed-Point Rules

- **Prices:** 8 decimals (`1e8`, `PRICE_EXPO = -8`). Example: `44648000000` = `$446.48`. Round limit prices to each market's `tickSize`.
- **Sizes:** 6 decimals (`1e6`, `SIZE_EXPO = -6`). Example: `100000` = `0.1` units.
- **USDC amounts:** 6 decimals (`1e6`).
- **Funding rate:** hourly estimate in `1e-9` units (`100000` = `1 bp/hr`). Annualized % = `(fundingRate / 1e9) * 24 * 365 * 100`.
- **Notional:** `(size / 1e6) * (price / 1e8)` in USD.

## 3. Public Read Endpoints (Zero Auth Required)

All served from the Validator API host:
- `GET /v1/node/info` — verify `chain_id` and `capabilities`.
- `GET /v1/markets` — active markets (`marketId`, `name`, `assetClass`, `status`, `oracleStatus`, `oraclePrice`, `markPrice`, `bestBid`, `bestAsk`, `fundingRate`, `tickSize`, `priceBandBps`, `isolatedOnly`, `maxOpenInterest`).
- `GET /v1/markets/{id}/orderbook` — full L2 orderbook (`bids`, `asks`).
- `GET /v1/oracle/{id}/history` — historical daily oracle prices (`{ time, price }[]`, up to ~366 days for real estate markets).
- `GET /v1/accounts/{id}` — collateral, `availableCollateral`, `positions`, `openOrders`.
- `GET /v1/accounts/by-owner/{pubkey}` — resolve `accountId` from owner pubkey.
- `GET /v1/fee-tiers` — canonical volume-tiered maker/taker fee schedule.

## 4. Direct Trading via Agent Key (`POST /v1/tx`) — Preferred for Bots

Create an Ed25519 Agent Key at `https://devnet.v4.parcl.co/profile/keys` (devnet) or `https://v4.parcl.co/profile/keys` (mainnet). Agent keys can `PlaceOrder`, `CancelOrder`, `CancelAllOrders`, `ModifyOrder`, and `AdjustIsolatedMargin`, and **cannot withdraw or transfer funds**.

Sign the exact UTF-8 bytes of:
```text
JSON.stringify([chainId, transaction, nonce, timestamp])
```
- `nonce`: unique Unix milliseconds (`u64`), strictly monotonic per key.
- `timestamp`: Unix seconds (`Math.floor(nonce / 1000)`).
- **Critical:** Serialize `transaction` once and submit those exact bytes; changing key order or whitespace invalidates the signature.

Envelope submitted to `POST /v1/tx`:
```json
{
  "transaction": {
    "PlaceOrder": {
      "account_id": 27,
      "market_id": 65537,
      "side": "Long",
      "order_type": "Limit",
      "price": 44500000000,
      "size": 100000,
      "trigger_price": null,
      "reduce_only": false,
      "post_only": true,
      "time_in_force": "GTC",
      "take_profit": null,
      "stop_loss": null
    }
  },
  "chain_id": "parcl-v4:devnet:chain-2",
  "signer": [/* 32-byte Ed25519 pubkey */],
  "signature": [/* 64-byte Ed25519 signature */],
  "nonce": 1777725953635,
  "timestamp": 1777725953
}
```

## 5. Hosted API Key Fallback (`POST /tx/sign-and-submit`)

Send `{ transaction, nonce, timestamp }` to the REST API host with header `X-API-Key: prcl_sk_...`.

## 6. Critical Protocol Gotchas

1. **Fail closed on oracle health:** Always check `market.status === "Active"` and `market.oracleStatus === "Active"` before opening/increasing exposure. Only allow `reduce_only: true` exits and cancellations when stale/halted.
2. **Never send `null` for defaulted fields:** Omit `margin_mode` (default `"Cross"`) and `leverage` (default max) when unset; sending explicit `null` returns HTTP `400`. On `isolatedOnly: true` markets (e.g., `SOL-PERP`), explicitly pass `"margin_mode": "Isolated"`.
3. **Price bands:** Limit orders are rejected outside `oraclePrice ± priceBandBps` (typically ±10% on Real Estate, ±5% on Crypto). Market orders send `price: 0` and `time_in_force: "IOC"`.
4. **Parsing responses:** `POST /v1/tx` returns `{ finalized_height, status, hash, events, error? }`. Extract resting order IDs from `events[].OrderPlaced.order_id` and fills from `events[].Fill`.
5. **WebSocket orderbooks:** `orderbookSnapshot` sends full book snapshots on every change—replace local state completely (no incremental deltas).
