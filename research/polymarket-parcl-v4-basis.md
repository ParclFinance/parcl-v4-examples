# Why real-world prediction markets drift 100 to 360 bps from their own settlement oracle

*An empirical microstructure study of Polymarket housing brackets vs. Parcl V4 perpetuals across Q4 2026 (716 city-days, 8 U.S. markets).*

> Open-source quantitative research for educational and engineering purposes only. Not financial advice. Data snapshot captured December 30, 2026 from public, unauthenticated Polymarket and Parcl V4 mainnet APIs.

---

Polymarket's U.S. housing brackets and Parcl V4's residential real estate perpetuals settle against the same Parcl Labs daily price indices across 8 markets: USA, NYC, Chicago, Los Angeles, Miami, Austin, Washington DC, and San Francisco.

From October 2 through December 30, 2026 (into Polymarket's December 31 settlement), 716 city-days of paired pricing produced a counterintuitive result. More than half the quarter was un-priceable from Polymarket's bracket grid alone: 293 city-days (40.9%) were tail-censored (over 50% of probability mass piled into an open-ended `<$X` or `>$X` edge bracket), and another 83 uncensored days (11.6%) had broken probability sums below 92% or above 112%, concentrated in launch-week initialization (Week-1 raw YES sums averaged 115.6%, peaking at 189.0% in San Francisco on October 2) and thin-market bracket dropouts.

Even after stripping every tail-censored and broken-sum day, large gaps persisted across the remaining 340 valid uncensored city-days. Polymarket's bracket-implied mid sat at least 50 bps off the Parcl V4 oracle on 221 days (65.0%), at least 100 bps off on 126 days (37.1%), and at least 200 bps off on 28 days (8.2%). Valid peaks reached 364 bps in Chicago (50 valid days above 100 bps), 345 bps in NYC (32 days), 331 bps in Miami (24 days), 267 bps in Austin, 211 bps in San Francisco, and 149 bps in Los Angeles.

---

## 1. Serial autocorrelation breaks static housing brackets

Measured daily volatility on Parcl Labs housing indices looks tiny in isolation. Across Q4 2026, daily oracle return standard deviation ranged from 3.5 bps/day in USA to 17.8 bps/day in Miami, with a pooled 8-city figure of 11.4 bps/day (2.2% annualized daily return vol).

| Market | Daily oracle SD | Lag-1 autocorr AC(1) | Q4 total move | Polymarket grid span | Tail-censored days |
| :--- | ---: | ---: | ---: | ---: | ---: |
| USA | 3.5 bps | +0.65 | -347 bps | 5.0% | 14 / 90 |
| Chicago | 5.8 bps | +0.65 | -402 bps | 7.6% | 0 / 90 |
| Los Angeles | 7.4 bps | +0.72 | -459 bps | 4.8% | 55 / 90 |
| San Francisco | 7.4 bps | +0.77 | -1,116 bps | 10.3% | 71 / 90 |
| Austin | 8.9 bps | +0.85 | -694 bps | 12.7% | 64 / 86 |
| Washington DC | 8.9 bps | +0.73 | -665 bps | 3.8% | 80 / 90 |
| NYC | 15.3 bps | +0.73 | -721 bps | 14.6% | 4 / 90 |
| Miami | 17.8 bps | +0.88 | +356 bps | 12.1% | 5 / 90 |

The critical number is the second column. Lag-1 daily autocorrelation sat between +0.65 and +0.88 across all eight cities. Housing indices are smoothed rolling feeds built from transaction and listing streams, so daily moves persist in the same direction. They do not behave like a memoryless random walk.

Multi-month variance therefore compounds far faster than $\sqrt{T}$. Under an i.i.d. random walk, San Francisco's 7.4 bps/day standard deviation implies a 1-sigma move of about 70 bps over 89 days. In Q4, San Francisco fell 1,116 bps (-11.2%), a 16-sigma random-walk move. It blew straight past Polymarket's entire 10.3%-wide bracket grid ($1,062k to $1,165k) and left the market tail-censored for 71 of 90 days. Washington DC (-665 bps against a 3.8% grid, 80/90 days stranded), Austin (-694 bps, 64/86 days), and Los Angeles (-459 bps against a 4.8% grid, 55/90 days) followed the same pattern.

![Polymarket implied price vs. Parcl V4 oracle (Q4 2026)](./charts/01-basis-convergence-timeseries.png)

Once San Francisco fell below Polymarket's lowest bracket boundary (top-right panel), the bracket-implied mean flattened into an artificial floor while the underlying Parcl Labs index kept dropping. Static 90-day bracket grids lose price discovery almost every time a city trends more than 3% to 5% in a quarter.

---

## 2. Dimensionally consistent cross-venue friction

A common mistake when comparing binary prediction markets against linear perpetuals is subtracting binary-premium percentages directly from home-index basis points. Those are different units.

To compute Polymarket's implied $/sqft from discrete brackets, we weight each interior bracket at its midpoint, place open edge brackets half a step outside the outer strike, normalize by the raw YES sum, and divide by the contract's `sqftMultiplier`. Replicating $1 of linear home-index exposure statically across a city's bracket grid $[K_{\min}, K_{\max}]$ requires deploying capital ratio $\kappa = (I - K_{\min}) / S$ when buying linear exposure or $\kappa = (K_{\max} - I) / S$ when selling it.

Because Polymarket's Q4 housing grids spanned 3.8% to 14.6% of home value, $\kappa$ averaged just 5.8% across triggered trades (median 5.0%). That implies roughly 17x delta leverage on Polymarket share premium: replicating $500 of linear housing exposure deploys about $29 of Polymarket binary shares.

Polymarket's housing CLOB charges a dynamic taker fee (`base_fee = 1000`, `fee = C * (base / 1e4) * p * (1 - p)`), which averages 684 bps of share premium near `p = 0.32`. Scaled by $\kappa = 5.8\%$ into linear home-index bps, and charged on both entry and exit for early convergence unwinds (17 of 18 trades exit before December 31 settlement), both venues sit on the same yardstick:

| Component ($500 linear notional, n = 18 valid trades, >=50 bps, ex-funding) | Linear home-index bps |
| :--- | ---: |
| Average gross basis convergence (median +103.3 bps) | +126.1 bps |
| Polymarket linear-scaled L2 book shift (implied $/sqft walk, 2x early exits) | -103.7 bps |
| Polymarket linear-scaled dynamic taker fee (`kappa = 5.8%`, 2x early exits) | -74.4 bps |
| Parcl V4 L2 spread and slippage ($500 round-trip walk) | -61.9 bps |
| Parcl V4 Tier-0 taker fee (10 bps per side, 20 bps round-trip) | -20.0 bps |
| **Net cross-venue taker P&L (Regime 1, ex-funding)** | **-134.0 bps** |

Total cross-venue taker drag is 260.0 bps against 126.1 bps of gross convergence, yielding -134.0 bps mean and -156.0 bps median (11% win rate). Both venues contribute materially: Polymarket's taker leg costs 178.1 bps in linear terms, and Parcl V4's taker leg costs 81.9 bps on average. Using Polymarket purely as a directional signal on Parcl V4 (Regime 2, no Polymarket hedge) averages +1.1 bps with a -43.8 bps median (33% win rate).

![Cross-venue taker friction vs. passive execution bounds](./charts/02-execution-cost-waterfall.png)

Polymarket charges 0% fees to resting makers. Moving the Polymarket leg from taker to passive maker removes the 178.1 bps Polymarket crossing drag and leaves Parcl V4's execution cost as the remaining hurdle (Regime 3: +44.2 bps mean, +11.3 bps median). Resting post-only limit orders on both venues (Regime 4: 0% Polymarket maker + 1 bp/side Parcl V4 maker) sets an idealized upper bound of +124.1 bps mean (+101.3 bps median).

---

## 3. Threshold sensitivity, city tiers, and why nobody is running a desk here

All eight Parcl V4 housing markets do not share the same hedge cost. On December 30 live L2 books ($500 round-trip walk plus 20 bps Tier-0 taker fee), the markets split into two tiers:

- Tight books: USA (21 bps RT, 1.0 bp top spread), Chicago (40 bps RT, 3.3 bps), Austin (46 bps RT, 7.1 bps), and Miami (67 bps RT, 14.3 bps).
- Wide books: San Francisco (99 bps RT, 78.6 bps), NYC (102 bps RT, 81.1 bps), Los Angeles (104 bps RT, 83.6 bps), and Washington DC (105 bps RT, 84.4 bps).

That split shows up immediately in the sequential 8-city threshold replay (strict valid uncensored days, probability sum 92% to 112%, ex-funding):

![Entry threshold sensitivity and per-city Parcl V4 hedge cost](./charts/03-city-edge-matrix.png)

| Entry threshold | Trades (n) | Avg gross conv | Regime 1 mean / med | Regime 3 mean / med (WR) | Regime 4 mean / med |
| :--- | ---: | ---: | ---: | ---: | ---: |
| `>= 50 bps` (all) | 18 | +126.1 bps | -134.0 / -156.0 bps | +44.2 / +11.3 bps (56%) | +124.1 / +101.3 bps |
| `>= 50 bps` (ex-Chicago) | 17 | +113.5 bps | -150.6 / -164.1 bps | +29.1 / +9.4 bps (53%) | +111.5 / +91.6 bps |
| `>= 75 bps` | 16 | +134.5 bps | -120.0 / -145.2 bps | +55.3 / +43.9 bps (69%) | +132.5 / +111.4 bps |
| `>= 100 bps` | 12 | +175.4 bps | -80.3 / -96.6 bps | +94.1 / +75.7 bps (92%) | +173.4 / +158.2 bps |
| `>= 125 bps` | 10 | +204.1 bps | -56.7 / -96.6 bps | +121.4 / +84.1 bps (100%) | +202.1 / +182.5 bps |

At a 50 bps trigger, wide Parcl V4 books lose money on 50 to 90 bps signals, and dropping the single Chicago trade (+300.8 bps Regime 3) pulls the remaining 17-trade mean down from +44.2 bps to +29.1 bps (median +9.4 bps). Consistent taker-hedged medians emerge only at `>= 75` to `100 bps` or on the four tight-book cities.

### Why no institutional market maker is delta-hedging these books

Steady-state Weeks 2 through 13 raw YES sums averaged 101.8% across the eight markets (median 101.3%, ranging from 99.0% in Miami to 105.2% in San Francisco). A 1.3% to 5.2% multi-bracket overround is consistent with passive, wide quoting across 7 low-turnover brackets. It does not by itself prove nobody is quoting.

The actual reason no institutional desk runs a dedicated housing delta-hedger is capacity economics. Cumulative Q4 Polymarket volume across all 8 housing events was $837k ($73k to $154k per event, roughly $1,160 per city per day, with $0 to $2,125 in recent 24-hour volume). Capturing 100 to 200 bps net on 50% of daily flow generates $6 to $12 per city per day ($50 to $95/day across all eight markets) before engineering and capital costs.

The 17x delta leverage compounds that constraint. Quoting $1,000 of Polymarket bracket risk requires $10,000 to $17,000 of linear Parcl V4 hedge notional, running straight into Parcl V4's ~$18k to $20k per-city resting book depth (~$156k across the 8 markets). At current liquidity, practical deployment sits around $500 to $5,000 per city.

---

## 4. What a quant needs to price and hedge this live

If a solo quant or small bot wants to run a live passive quoter against Parcl V4, six mechanics matter more than the headline backtest curves.

### 1. Model serial correlation for bracket pricing
A single bracket $[L_i, H_i]$ is a digital call spread paying $1 if $S_T \in [L_i, H_i]$ and $0 otherwise. Plugging daily housing $\sigma$ (3.5 to 17.8 bps/day) into a standard Black-Scholes digital formula ($\sigma \sqrt{T-t}$) systematically underprices outer brackets because it ignores the +0.65 to +0.88 lag-1 autocorrelation. Price fair bracket probabilities from Parcl V4's live oracle and mark price using an AR(1) or trend-drift state-space model fitted to rolling daily index updates, then compute numerical delta $\Delta_i = \partial p_i / \partial S_t$ and gamma $\Gamma_i = \partial^2 p_i / \partial S_t^2$ across the strip.

### 2. Quote the full strip and hedge net portfolio delta
Individual brackets have zero delta near their midpoint and explosive binary discontinuity near boundaries $L_i$ and $H_i$ close to expiry. Quote passive 0%-fee bids and asks across all interior brackets, aggregate net portfolio delta $\Delta_{\text{net}} = \sum_i q_i \cdot (\partial p_i / \partial S_t)$, and hedge $\Delta_{\text{net}}$ on Parcl V4 (`PlaceOrder` / `ModifyOrder` via `POST /v1/tx`, resting `post_only: true` on small inventory drift and crossing only when $|\Delta_{\text{net}}|$ breaches risk limits). Near expiry, widen quotes proportionally to $|\Gamma_i|$, cap per-bracket share inventory so a single boundary jump stays inside the risk budget, and switch to reduce-only when spot sits within one forecast standard deviation of a boundary.

### 3. Pull or widen quotes around the 7:50 AM ET daily oracle cliff
Parcl Labs publishes one daily index print at approximately 7:50 AM ET (13:00 UTC). Between prints, the oracle is flat for 24 hours while Parcl V4 mark price (`impact_mid`) and Polymarket trade continuously. Pull or widen resting quotes on both venues immediately ahead of the 7:50 AM ET release to avoid stale-quote adverse selection on the daily jump. Respect Parcl V4's `±10%` oracle price bands when placing limits.

### 4. Account for `negRisk` collateral lockup, tick size, and funding carry
Polymarket multi-outcome housing markets run on the `negRisk` CTF adapter (allowing full-set mint/merge across mutually exclusive outcomes, with 100% upfront USDC funding and zero cross-margining against Parcl V4). On Polymarket, a `0.01` tick size equals 100 bps of payout, which is a 1,000 bps minimum spread on a $0.10 bracket. Across a 90-day hold at 6% risk-free USDC carry, opportunity cost on locked Polymarket capital ($\kappa \approx 5.8\%$) plus 20% Parcl V4 margin adds roughly 35 to 40 bps per quarter of linear notional, on top of Parcl V4's variable funding rate whenever mark diverges from oracle.

### 5. Verify index definitions and apply hard filters
Check exact city vs. metro Parcl Labs index specs and `sqftMultiplier` before linking any Polymarket event to a Parcl V4 perpetual (our analyzer flags >15% structural gaps automatically). Halt linear-mean pricing whenever edge-bracket mass exceeds 50% or raw YES sums drift outside 92% to 112%.

### 6. Backtest limitations to keep in mind
Four simplifications sit inside the Q4 replay above:
- Parcl V4 fills are simulated at `oraclePrice` rather than historical mark price, omitting historical mark-to-oracle basis and live funding volatility (funding carry is zeroed via `--ex-funding` rather than back-projecting December 30 rates).
- Orderbook depth (`parclBookSpreadSlipBps` and `polyImpliedShiftBps`) is measured from December 30 live L2 books and applied across Q4 because public APIs do not archive historical L2 depth.
- Polymarket hourly prints allow a 72-hour causal lookback window (`lookupPriceAtOrBefore`), though the 92% to 112% probability-sum gate removes days with missing major brackets.
- Regimes 3 and 4 assume 100% passive fill probability on both entry and convergence exit with zero adverse selection. Realized live returns sit strictly below those curves.

---

## Structural takeaway

Binary event brackets are strips of digital options. In every mature derivatives market (equity index options on CME, crypto options on Deribit), tight option pricing depends on a continuous delta-one futures or perpetual hedge underneath. Without a liquid delta-one hedge, option strips carry wide vol spreads, and static 90-day grids on serially correlated macro indices lose price discovery whenever the underlying trends past the outer strike (40.9% of city-days in Q4).

Prediction markets package binary questions for retail flow. Pricing and hedging continuous real-world macro assets requires a continuous linear perpetual underneath.

---

## Reproducibility

The analyzer and backtester run on Node.js 24+ against public endpoints (live orderbook spreads will differ from the December 30, 2026 snapshot used above):

```bash
git clone https://github.com/ParclFinance/parcl-v4-examples.git
cd parcl-v4-examples

# Regime 1: Cross-venue taker (ex-funding, strict 92%–112% prob-sum filter)
node bots/polymarket-arb/index.ts --mode backtest --notional 500 --min-edge-bps 50 --max-events 20 --ex-funding --format md

# Regime 3: 0%-fee Polymarket maker + Parcl V4 taker hedge (50 bps and 100 bps triggers)
node bots/polymarket-arb/index.ts --mode backtest --notional 500 --min-edge-bps 50 --max-events 20 --poly-maker --ex-funding --format md
node bots/polymarket-arb/index.ts --mode backtest --notional 500 --min-edge-bps 100 --max-events 20 --poly-maker --ex-funding --format md

# Regime 4: Dual maker upper bound (0%-fee Poly maker + 1 bp/side Parcl V4 post-only)
node bots/polymarket-arb/index.ts --mode backtest --notional 500 --min-edge-bps 50 --max-events 20 --poly-maker --parcl-maker --ex-funding --format md

# Live cross-venue L2 scan
node bots/polymarket-arb/index.ts --mode live --notional 500 --min-edge-bps 75 --format table
```

Source code: [bots/polymarket-arb/analyzer.ts](../bots/polymarket-arb/analyzer.ts) · [bots/polymarket-arb/index.ts](../bots/polymarket-arb/index.ts) · [docs.v4.parcl.co](https://docs.v4.parcl.co) · [SKILL.md](../SKILL.md)
