# Cross-Venue Housing Basis: Polymarket Prediction Brackets vs. Parcl V4 Perpetuals (Q4 2026 Empirical Study)

> **Research Disclaimer:** This memo is an open-source quantitative study for educational and engineering purposes only. It is not financial, investment, or trading advice. Cross-venue housing strategies carry material basis risk (tail censoring on open-ended prediction brackets, metro vs. city index boundary differences, binary-to-linear replication error), thin book liquidity limits, adverse selection on passive quotes, and historical funding-rate approximation error. Verify all contract rules independently before trading.

---

## Executive Summary & Core Hypothesis

Both **Polymarket** (binary median-home-value bracket markets) and **Parcl V4** (linear onchain perpetual futures on U.S. housing indices) settle against the **same Parcl Labs residential real estate indices** across 8 major U.S. markets: **USA, NYC, Chicago, Los Angeles, Miami, Austin, Washington DC, and San Francisco**.

Because both venues share the exact same underlying price feed, cross-venue pricing gaps are structural basis dislocations rather than correlation bets. We collected 90 days of aligned daily pricing across all 8 markets (October 1 through December 30, 2026, covering Polymarket's December 31 settlement series) alongside live L2 order books and fee schedules from both venues to measure how large those dislocations get, why they persist, and where theoretical edge actually exists.

**Three empirical findings stand out:**

1. **Large dislocations persist even though both venues settle on the same index.** Across 25 basis dislocations (`>= 50 bps` entry threshold, `$500` notional), average entry divergence was **96.0 bps** and average gross basis convergence was **95.6 bps (99.6% convergence)**. Peak dislocations reached **345 bps (NYC)**, **353 bps (Miami)**, **431 bps (Chicago)**, **476 bps (San Francisco)**, and **539 bps (Washington DC)**. (Sanity-checking final December 30 prints against Polymarket's winning/leading brackets confirmed 8/8 index-mapping alignment.)
2. **Naive cross-venue taker arbitrage is structurally unprofitable (`-738.0 bps/trade`, 0% win rate).** Crossing Polymarket's housing CLOB incurs **~683.7 bps** from Polymarket's dynamic taker fee curve (`base_fee = 1000`, `fee = C * (base/1e4) * p * (1 - p)`) plus **~106.0 bps** of L2 book slippage (~**789.7 bps** total on the Polymarket leg alone). That fee wall overwhelms the 95.6 bps gross basis.
3. **Theoretical positive edge lives exclusively in maker execution on Polymarket hedged on Parcl V4.** Because Polymarket charges **0% maker fees** on resting quotes and Parcl V4 offers liquid order books (`1 bp` spread on USA, `3 bps` on Chicago, `7 bps` on Austin; `10 bps` Tier-0 taker fee, `1 bp` Tier-0 maker fee), flipping the Polymarket leg from taker to passive maker shifts theoretical net edge from **`-738.0 bps`** to **`+21.0 bps/trade` ex-funding** (`+51.7 bps/trade` including funding carry proxy) when hedging as a taker on Parcl V4, and up to **`+93.6 bps/trade` ex-funding** (`96%` win rate) under dual-maker execution.

**Testable Hypothesis:** *Market makers who quote passive 0%-fee liquidity on Polymarket housing brackets anchored to Parcl V4's real-time oracle and order book, and immediately delta-hedge filled inventory on Parcl V4 (particularly in tight-book markets like USA, Chicago, Austin, and Miami), can capture recurring 50 to 400 bps cross-venue basis dislocations that are inaccessible to taker-only arbitrageurs.*

---

## 1. Empirical Convergence Across 90 Days (Oct–Dec 2026)

For each city, we convert Polymarket's multi-bracket probability distribution into an implied linear price per square foot using each market's documented square-footage multiplier (`sqftMultiplier`, e.g., 1,000 sqft for NYC, 2,000 sqft for USA, 1,900 sqft for Los Angeles) and compare it daily against Parcl V4's `GET /v1/oracle/{id}/history` series.

![Polymarket Implied Price vs. Parcl V4 Oracle (Q4 2026)](./charts/01-basis-convergence-timeseries.png)

Key observations from the 90-day time series:

- **Persistent, slow-moving dislocations:** Housing oracle prints update once daily at 7:50 AM ET, while Polymarket bracket order books reprice sporadically on thin retail flow. That mismatch creates multi-day windows where Polymarket lags or overshoots the Parcl V4 oracle by 80 to 400+ bps before snapping back.
- **Tail censoring matters (see San Francisco, right edge):** When a city's index falls below Polymarket's lowest bracket boundary (or above its highest boundary), probability mass piles into the open-ended tail (`<$X` or `>$X`). A naive expected-value calculation then flattens into an artificial floor or ceiling. Any production signal must filter out tail-censored distributions (our scanner flags `TAIL_CENSORED` once tail mass exceeds 50%).

| City | Days Observed | Peak Divergence | Mean Abs Divergence | Trades (`>=50bp`) | Avg Hold | Final Oracle ($/sqft) | Leading / Settled Bracket | Bracket Match |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- | :---: |
| **NYC** | 90 | 345 bps | 123 bps | 8 | 8.8 d | $446.48 | `$445K - $458K` | Yes |
| **Miami** | 90 | 353 bps | 92 bps | 6 | 10.2 d | $406.69 | `$405K - $416K` | Yes |
| **USA** | 90 | 92 bps | 42 bps | 3 | 16.7 d | $200.05 | `<$403K` | Yes |
| **Austin** | 86 | 267 bps | 81 bps | 3 | 6.3 d | $183.31 | `<$372K` | Yes |
| **San Francisco** | 90 | 476 bps | 217 bps | 2 | 7.5 d | $590.62 | `<$1.12M` | Yes |
| **Chicago** | 90 | 431 bps | 145 bps | 1 | 82.0 d | $209.69 | `$420K - $432K` | Yes |
| **Los Angeles** | 90 | 216 bps | 108 bps | 1 | 58.0 d | $579.85 | `<$1.115M` | Yes |
| **Washington DC** | 90 | 539 bps | 156 bps | 1 | 4.0 d | $264.25 | `<$535K` | Yes |

---

## 2. Why Taker Arbitrage Fails, and Where Theoretical Edge Lives

Decomposing every trade's realized gross convergence against actual L2 order book walks and live venue fee schedules makes the market-structure bottleneck clear.

![Execution Cost and Net Edge Decomposition Across 4 Regimes](./charts/02-execution-cost-waterfall.png)

Across all **N = 25** Q4 2026 trades (`$500` notional, `>= 50 bps` entry divergence):

| Component / Execution Regime | Mean (bps / trade) | Win Rate | Total P&L ($500/trade) | Notes |
| :--- | ---: | ---: | ---: | :--- |
| **Gross Basis Convergence** | **+95.6 bps** | 96.0% | +$119.54 | 99.6% of avg 96.0 bps entry divergence |
| Polymarket Dynamic Taker Fee | -683.7 bps | | | Live CLOB `/fee-rate` (`base_fee = 1000`) |
| Polymarket L2 Book Slippage | -106.0 bps | | | Walking live CLOB bracket depth |
| Parcl V4 Taker Fee (Tier-0 RT) | -20.0 bps | | | 10 bps/side (drops to 6 bps or -4 bps maker rebate at higher tiers) |
| Parcl V4 L2 Spread + Slippage | -54.6 bps | | | Wide variation across cities (`1 bp` USA vs. `82 bps` NYC) |
| Funding Carry Proxy | +30.7 bps | | | Negative cost = carry earned; live rate proxy (see caveats) |
| **Regime 1: Cross-Venue Taker** | **-738.0 bps** | 0.0% | -$922.53 | Destroyed by Polymarket's 789.7 bps taker friction |
| **Regime 2: Parcl-Only Directional** | **+1.4 bps** | 32.0% | +$1.69 | Improves to `+9.6 bps` at `>= 75 bps` threshold; unhedged |
| **Regime 3: Poly Maker + Parcl Taker (Ex-Funding)** | **+21.0 bps** | 52.0% | +$26.25 | 0% Poly maker fee + immediate taker hedge on Parcl V4 |
| **Regime 3: Poly Maker + Parcl Taker (With Carry)** | **+51.7 bps** | 64.0% | +$64.60 | Same execution including funding carry proxy |
| **Regime 4: Dual Maker Ceiling (Ex-Funding)** | **+93.6 bps** | 96.0% | +$117.04 | Theoretical upper bound (0% Poly maker + 2 bps RT Parcl maker) |
| **Regime 4: Dual Maker Ceiling (With Carry)** | **+124.3 bps** | 88.0% | +$155.38 | Theoretical upper bound including funding carry proxy |

### The Structural Mechanism

1. **Polymarket's fee asymmetry creates a natural moat for passive makers.** Takers crossing Polymarket housing markets pay up to ~700 bps in dynamic fees plus 100+ bps of spread, so pure taker arbitrageurs cannot close 100 to 300 bps mispricings. Passive makers pay **0% fees** on Polymarket and earn the spread instead of paying it.
2. **Parcl V4 is the clean hedge venue.** Parcl V4 charges `10 bps` Tier-0 taker (`1 bp` maker, scaling to `-4 bps` maker rebates at higher 30-day volume tiers), settles linear exposure continuously without binary bracket discretization, and maintains tight spreads on core markets (`1 bp` USA, `3 bps` Chicago, `7 bps` Austin, `14 bps` Miami).
3. **Ex-funding isolation confirms the edge is not just a carry artifact.** Even after stripping out all funding carry (treating funding as zero), **Regime 3** remains **`+21.0 bps/trade`** and **Regime 4** remains **`+93.6 bps/trade` (96% win rate)**.

---

## 3. Per-City Edge Map: Where Parcl V4 Liquidity Matters Most

Not all 8 cities are equal under Regime 3 (Polymarket Maker + Parcl V4 Taker Hedge). When hedging passively filled Polymarket brackets via market orders on Parcl V4, the Parcl V4 L2 spread becomes the binding constraint.

![Per-City Theoretical Net Edge Across All 8 Housing Markets (Ex-Funding)](./charts/03-city-edge-matrix.png)

| City | Trades | Avg Convergence | Parcl V4 Fee + Slip (Taker RT) | Regime 3 Net (Ex-Funding) | Regime 4 Net (Ex-Funding) |
| :--- | ---: | ---: | ---: | ---: | ---: |
| **Chicago** | 1 | +382.9 bps | 39.5 bps | **+343.5 bps** | **+380.9 bps** |
| **San Francisco** | 2 | +168.7 bps | 99.1 bps | **+69.6 bps** | **+166.7 bps** |
| **USA** | 3 | +42.2 bps | 21.0 bps | **+21.2 bps** | **+40.2 bps** |
| **Austin** | 3 | +64.0 bps | 46.2 bps | **+17.8 bps** | **+62.0 bps** |
| **Miami** | 6 | +73.1 bps | 67.2 bps | **+5.9 bps** | **+71.1 bps** |
| **NYC** | 8 | +92.8 bps | 101.8 bps | -9.0 bps | **+90.8 bps** |
| **Los Angeles** | 1 | +86.3 bps | 103.6 bps | -17.3 bps | **+84.3 bps** |
| **Washington DC** | 1 | +84.6 bps | 105.4 bps | -20.8 bps | **+82.6 bps** |

**Practical takeaway from the per-city breakdown:**
- On tight-book Parcl V4 markets (**USA, Chicago, Austin, Miami**), even immediate taker hedging on Parcl V4 leaves positive ex-funding net edge.
- On wider-book markets (**NYC, Los Angeles, Washington DC**), a `~100 bps` Parcl V4 taker round-trip consumes typical 85 to 95 bps dislocations. Capturing those cities requires either a higher entry threshold (`>= 125 bps`), passive `post_only: true` hedging on Parcl V4 (Regime 4), or Tier-2/3 Parcl V4 maker rebates (`-2` to `-4 bps`).

---

## 4. Critical Limitations & Risks (What a Live Desk Must Model)

Backtesting passive maker strategies on daily data always overstates realizable returns relative to live execution. Four concrete frictions will reduce live net edge below the Regime 3/4 numbers above:

1. **Fill probability & adverse selection on Polymarket:** Resting quotes only fill when a counterparty trades into them. In thin prediction brackets, fills are skewed toward informed flow (adverse selection) and may sit unfilled while the basis closes on its own.
2. **Delta-hedging convexity & discretization risk:** Polymarket markets are binary step functions across discrete home-value brackets, while Parcl V4 is linear in `$/sqft`. Near a bracket boundary close to expiry, binary gamma spikes and a linear perpetual hedge cannot replicate the kink cleanly.
3. **Tail censoring:** Once a city moves outside Polymarket's bracket grid (as seen in San Francisco, Los Angeles, USA, and Austin late in Q4), the implied mean becomes biased. Live quoting engines must halt or switch to option-style tail pricing once tail mass exceeds 50%.
4. **Funding-rate approximation:** Our backtester applies current mainnet Parcl V4 funding rates as a constant historical proxy because historical hourly funding prints are not pulled for every past day. Treat the **ex-funding** numbers (`+21.0 bps` Regime 3, `+93.6 bps` Regime 4) as the conservative baseline, and monitor live Parcl V4 funding (`GET /v1/markets/{id}/funding`) before holding multi-week basis positions.

---

## 5. Reproduce This Study

Everything in this memo was generated from public, unauthenticated mainnet APIs using zero external dependencies (Node.js 24+):

```bash
git clone https://github.com/ParclFinance/parcl-v4-examples.git
cd parcl-v4-examples

# Run the exact Q4 2026 historical backtest used in this memo
node bots/polymarket-arb/index.ts --mode backtest --notional 500 --min-edge-bps 50 --max-events 20 --format md

# Scan live Polymarket <-> Parcl V4 dislocations and L2 books right now
node bots/polymarket-arb/index.ts --mode live --notional 500 --min-edge-bps 75 --format table
```

- **Parcl V4 API & Agent Docs:** [docs.v4.parcl.co](https://docs.v4.parcl.co) · [SKILL.md](../SKILL.md)
- **Scanner & Backtester Source:** [bots/polymarket-arb/analyzer.ts](../bots/polymarket-arb/analyzer.ts)
