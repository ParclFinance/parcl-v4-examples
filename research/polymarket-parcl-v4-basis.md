# Why real-world prediction markets drift 100 to 360 bps from their own settlement oracle

*An empirical microstructure study of Polymarket housing brackets vs. Parcl V4 perpetuals across Q4 2026 (716 city-days, 8 U.S. markets).*

> Open-source quantitative research for educational and engineering purposes only. Not financial advice. Data snapshot captured December 30, 2026 from public, unauthenticated Polymarket and Parcl V4 mainnet APIs.

---

Polymarket's U.S. housing brackets and Parcl V4's residential real estate perpetuals settle against the same Parcl Labs daily price indices across 8 markets: USA, NYC, Chicago, Los Angeles, Miami, Austin, Washington DC, and San Francisco. Parcl V4 quotes directly in dollars per square foot (`$/sqft`), while each Polymarket contract hardcodes that `parcl_id`'s median square footage $M$ in its resolution rules (`NYC: 1,000`, `Chicago: 1,500`, `San Francisco: 1,700`, `Washington DC: 1,800`, `Los Angeles: 1,900`, `USA: 2,000`, `Austin: 2,100`, `Miami: 2,100`) and settles at `index_per_sqft * M`. Dividing Polymarket's implied home value by $M$ puts both venues in `$/sqft`.

Across 716 city-days from October 2 through December 30, 2026 (into Polymarket's December 31 settlement), more than half the quarter was un-priceable from Polymarket's bracket grid alone. A total of 293 city-days (40.9%) were tail-censored, with over 50% of probability mass piled into an open-ended `<$X` or `>$X` edge bracket. Another 83 uncensored days (11.6%) had broken probability sums below 92% or above 112%, concentrated in launch-week initialization (Week-1 raw YES sums averaged 115.6%, peaking at 189.0% in San Francisco on October 2) and thin-market bracket dropouts.

Across the remaining 340 valid uncensored city-days, Polymarket's bracket-implied mid sat at least 50 bps off the Parcl V4 oracle on 221 days (65.0%), at least 100 bps off on 126 days (37.1%), and at least 200 bps off on 28 days (8.2%). Valid peaks reached 364 bps in Chicago (50 valid days above 100 bps), 345 bps in NYC (32 days), 331 bps in Miami (24 days), 267 bps in Austin, 211 bps in San Francisco, and 149 bps in Los Angeles.

---

## 1. Serial autocorrelation breaks static housing brackets

Daily Parcl Labs index volatility looks small on paper. Across Q4 2026, daily oracle return standard deviation ranged from 3.5 bps/day in USA to 17.8 bps/day in Miami, with a pooled 8-city figure of 11.4 bps/day (2.2% annualized daily return vol).

| Market | Daily oracle SD | Lag-1 autocorr AC(1) | 14d variance ratio | Q4 total move | Polymarket grid span | Tail-censored days |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| USA | 3.5 bps | +0.65 | 2.2x | -347 bps | 5.0% | 14 / 90 |
| Chicago | 5.8 bps | +0.65 | 3.0x | -402 bps | 7.6% | 0 / 90 |
| Los Angeles | 7.4 bps | +0.72 | 4.6x | -459 bps | 4.8% | 55 / 90 |
| San Francisco | 7.4 bps | +0.77 | 6.2x | -1,116 bps | 10.3% | 71 / 90 |
| Austin | 8.9 bps | +0.85 | 6.0x | -694 bps | 12.7% | 64 / 86 |
| Washington DC | 8.9 bps | +0.73 | 3.3x | -665 bps | 3.8% | 80 / 90 |
| NYC | 15.3 bps | +0.73 | 4.2x | -721 bps | 14.6% | 4 / 90 |
| Miami | 17.8 bps | +0.88 | 7.0x | +356 bps | 12.1% | 5 / 90 |

The critical number is the third column. Lag-1 daily autocorrelation ($\phi$) sat between +0.65 and +0.88 across all eight cities. Housing indices are smoothed rolling feeds built from transaction and listing streams, so daily moves persist in the same direction.

Multi-month variance compounds far faster than $\sqrt{T}$. Under a stationary AR(1) process, asymptotic multi-horizon variance inflates by $(1 + \phi) / (1 - \phi)$, scaling standard deviation by 2.2x to 4.0x over a random walk. Empirically, 14-day Lo-MacKinlay variance ratios ran 2.2x (USA) to 7.0x (Miami), and 30-day variance ratios reached 5.8x in Los Angeles, 7.2x in Austin, and 8.7x in San Francisco (2.4x to 2.9x higher 30-day volatility than $\sigma\sqrt{T}$).

San Francisco shows what this does to static brackets. Under an i.i.d. random walk, 7.4 bps/day implies a 1-sigma move of about 70 bps over 89 days (and ~194 bps even after inflating by the AR(1) factor of 2.77x). In Q4, San Francisco fell 1,116 bps (-11.2%), a 16-sigma random-walk move and a 5.8-sigma zero-mean AR(1) move, pointing to directional seasonal drift on top of rolling-kernel persistence. It blew straight past Polymarket's entire 10.3%-wide bracket grid ($1,062k to $1,165k) and left the market tail-censored for 71 of 90 days. Washington DC (-665 bps against a 3.8% grid, 80/90 days stranded), Austin (-694 bps, 64/86 days), and Los Angeles (-459 bps against a 4.8% grid, 55/90 days) followed the same path.

![Polymarket Dec 31 forward vs. Parcl V4 spot oracle (Q4 2026)](./charts/01-basis-convergence-timeseries.png)

Once San Francisco dropped below Polymarket's lowest strike (top-right panel), the bracket-implied mean flattened into an artificial floor while the underlying Parcl Labs index kept falling. That floor breaks price discovery and breaks static cross-venue hedges simultaneously.

---

## 2. Dated-forward parity, collar convexity, and linear-notional costs

Before pricing cross-venue arbitrage, two structural realities separate a Polymarket bracket strip from a Parcl V4 perpetual.

First, Polymarket's December 31 market is a dated forward ($F_{t,T}$), while Parcl V4's oracle is spot ($S_t$). Across the 102 valid city-days (`t >= 14`) with at least 100 bps of divergence, Polymarket was lagging the 14-day oracle trend on only 35 days (34.3%; mostly rising Miami, where it lagged 92% of the time). On the other 67 days (65.7%, including 93% in Chicago, 86% in LA, and 68% in NYC), Polymarket traded below falling spot, pricing seasonal Q4 forward decay. On a perpetual, forward drift lives inside the funding rate:

$$F_{t,T} \approx S_t \cdot \exp\left(\int_t^T f(u)\,du\right)$$

On December 30 live Parcl V4 markets, rising Miami carried +29.1%/yr annualized funding (+7.3%/quarter, longs paying shorts), while falling NYC (-37.2%/yr), San Francisco (-30.5%/yr), and Washington DC (-47.3%/yr) carried deep negative funding (-7.6% to -11.8%/quarter, shorts paying longs). Locking in a Polymarket forward discount via Short Parcl V4 / Long Polymarket is a dated-forward vs. perpetual-funding carry trade. It profits only if realized Parcl V4 funding over the hold is less negative than the forward discount.

Second, a static Polymarket strip does not replicate an unbounded linear perpetual. Computing Polymarket's implied $/sqft assigns each interior bracket its midpoint and places open edge brackets half a step outside the outer strikes ($K_{\min}$ and $K_{\max}$, the synthetic outer centers divided by $M$). Replicating $1 of linear home-index exposure across $[K_{\min}, K_{\max}]$ requires deploying capital ratio $\kappa = (I - K_{\min}) / S$ when buying linear exposure or $\kappa = (K_{\max} - I) / S$ when selling it. Because Q4 grids spanned 3.8% to 14.6% of home value, $\kappa$ averaged 5.8% across triggered trades (median 5.0%, ~17x delta leverage on share premium: $500 of linear housing exposure deploys ~$29 of Polymarket binary shares).

That static strip replicates a stepped, collared payoff $\text{clip}(c(S_T), K_{\min}, K_{\max})$ with $\pm \text{step}/2$ ($\pm 40$ to $\pm 145$ bps) discretization residual and embedded OTM options at the collar boundaries:
- Short Parcl / Long Polymarket is long an OTM put at $K_{\min}$ and short an OTM call at $K_{\max}$.
- Long Parcl / Short Polymarket is short an OTM put at $K_{\min}$ and long an OTM call at $K_{\max}$.

Holding the first valid `>= 50 bps` trade in each city to December 31 settlement broke the collar on 5 of 8 cities (USA, LA, Austin, DC, SF). In Washington DC, a Long Parcl / Short Polymarket trade entered on October 4 at +63 bps hit the lower collar as DC fell 665 bps past $503k, capping the Polymarket short while Long Parcl bled to -541 bps net.

Binary share percentages and home-index basis points are different units; subtracting one from the other produces nonsense. Polymarket's housing CLOB charges a dynamic taker fee (`base_fee = 1000`, `fee = C * (base / 1e4) * p * (1 - p)`), whose probability-weighted strip average across triggered entries was 759.7 bps of binary share premium. Scaling that fee by $\kappa = 5.8\%$, walking the true ~$29 linear-strip Polymarket share size across all 7 brackets, and charging both entry and exit on the 15 of 18 trades that unwind early on convergence (`|div| <= 25 bps` or sign flip on a valid uncensored day) puts both venues on the same linear home-index yardstick:

| Component ($500 linear notional, n = 18 valid trades, >=50 bps, ex-funding) | Linear home-index bps |
| :--- | ---: |
| Average gross basis convergence (median +103.7 bps) | +147.7 bps |
| Polymarket linear-scaled dynamic taker fee (759.7 bps strip fee x 5.8% `kappa`, 2x early) | -78.1 bps |
| Parcl V4 L2 spread and slippage ($500 round-trip walk) | -61.9 bps |
| Polymarket linear-scaled L2 book shift (~$29 strip share walk, 2x early) | -36.9 bps |
| Parcl V4 Tier-0 taker fee (10 bps per side, 20 bps round-trip) | -20.0 bps |
| **Net cross-venue taker P&L (Regime 1, ex-funding)** | **-49.1 bps** |

Total taker drag is 196.9 bps (115.0 bps Polymarket, 81.9 bps Parcl V4) against 147.7 bps gross convergence: -49.1 bps mean, -87.6 bps median, 22% win rate. Using Polymarket purely as a directional signal on Parcl V4 (Regime 2) averages +36.4 bps with a -43.8 bps median (33% win rate, heavily skewed by bearish Q4 crash moves).

![Cross-venue taker friction vs. passive execution bounds](./charts/02-execution-cost-waterfall.png)

Polymarket charges 0% fees to resting makers. Moving the Polymarket leg from taker to passive maker removes the 115.0 bps Polymarket crossing drag and leaves Parcl V4's 81.9 bps average hedge cost (Regime 3: +65.9 bps mean, +30.1 bps median, ex-funding). Resting post-only limit orders on both venues (Regime 4: 0% Polymarket maker + 1 bp/side Parcl V4 maker) sets an idealized upper bound of +145.7 bps mean (+101.7 bps median, ex-funding).

---

## 3. Threshold sensitivity, funding carry, leveraged ROE, and capacity economics

Parcl V4 hedge costs split into two tiers on December 30 L2 books ($500 round-trip walk plus 20 bps Tier-0 taker fee):

- Tight books: USA (21 bps RT, 1.0 bp top spread), Chicago (40 bps RT, 3.3 bps), Austin (46 bps RT, 7.1 bps), and Miami (67 bps RT, 14.3 bps).
- Wide books: San Francisco (99 bps RT, 78.6 bps), NYC (102 bps RT, 81.1 bps), Los Angeles (104 bps RT, 83.6 bps), and Washington DC (105 bps RT, 84.4 bps).

That tier split drives the sequential 8-city replay (valid uncensored days, probability sum 92% to 112%, ex-funding):

![Entry threshold sensitivity and per-city Parcl V4 hedge cost](./charts/03-city-edge-matrix.png)

| Entry threshold | Trades (n) | Median hold | Avg gross conv | Regime 1 mean / med | Regime 3 mean / med (WR) | Regime 4 mean / med |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| `>= 50 bps` (all) | 18 | 9d | +147.7 bps | -49.1 / -87.6 bps | +65.9 / +30.1 bps (56%) | +145.7 / +101.7 bps |
| `>= 50 bps` (ex-Chicago) | 17 | 6d | +136.4 bps | -63.3 / -92.8 bps | +52.1 / +13.8 bps (53%) | +134.4 / +91.6 bps |
| `>= 75 bps` | 16 | 13d | +158.8 bps | -32.8 / -55.2 bps | +79.7 / +59.7 bps (69%) | +156.8 / +124.9 bps |
| `>= 100 bps` | 12 | 15d | +207.9 bps | +17.1 / -29.3 bps | +126.6 / +84.1 bps (92%) | +205.9 / +182.5 bps |
| `>= 125 bps` | 10 | 22d | +243.4 bps | +45.2 / -12.6 bps | +160.6 / +94.6 bps (100%) | +241.4 / +194.0 bps |

Treat these sample sizes with caution. This is one bearish quarter in which 7 of 8 cities fell, NYC accounts for 7 of 18 trades (39%), four cities have `n = 1`, and the high San Francisco and Los Angeles bars reflect long OTM put convexity below the lower collar on December 30. On wide Parcl V4 books, 50 to 90 bps signals still lose money when taker-hedged.

### Funding sensitivity and break-even carry

The tables above zero out funding via `--ex-funding` because Parcl V4's public endpoints expose current hourly funding rates (`/v1/markets/{id}/funding`) without a historical October through December hourly archive. Back-projecting December 30 live rates onto October trades is a sensitivity test, never realized Q4 funding, yet it reveals how sharply perpetual carry dominates multi-week holds.

| Regime ($500 linear, n = 18, >=50 bps) | Ex-funding mean / med (WR) | Live Dec 30 funding proxy mean / med (WR) |
| :--- | ---: | ---: |
| Regime 1 (cross-venue taker) | -49.1 / -87.6 bps (22%) | -20.2 / -71.3 bps (33%) |
| Regime 3 (Polymarket maker + Parcl taker) | +65.9 / +30.1 bps (56%) | +94.8 / +24.6 bps (56%) |
| Regime 4 (dual maker upper bound) | +145.7 / +101.7 bps (94%) | +174.7 / +116.6 bps (78%) |

On 3-to-6-day convergence turns, funding is secondary: NYC (Oct 8 to 11, 3d) breaks even at -87%/yr adverse funding, and Austin (Oct 4 to 7, 3d) breaks even at +248%/yr. On 30-to-80-day holds, Parcl V4 funding (`±7%` to `±47%/yr`, or `±175` to `±1,180 bps/quarter`) overwhelms the cross-venue basis:

- In San Francisco (Oct 12 to Dec 30, 79d, Short Parcl), ex-funding Regime 3 was +406.1 bps with a break-even adverse funding rate of -19%/yr. Applying SF's live -30.5%/yr rate (+660.9 bps cost paid by shorts) flips the trade to -254.8 bps.
- In NYC (Oct 23 to Nov 20, 28d, Short Parcl), ex-funding Regime 3 was +78.6 bps (break-even -10%/yr). Applying NYC's live -37.2%/yr rate (+285.5 bps cost) flips it to -206.9 bps.
- Carry-aligned shorts in positive-funding markets move the opposite way: Miami (Nov 25 to Dec 28, 33d, +29.1%/yr) earns +263.1 bps carry (climbing from +46.5 bps to +309.7 bps), Chicago (Oct 5 to Dec 23, 79d, +7.0%/yr) earns +151.7 bps (from +300.7 bps to +452.4 bps), and Los Angeles (87d at +44.6%/yr) adds +1,063.7 bps under the live proxy.

Across the full 18-trade sample, positive-funding cities lift Regime 3's mean from +65.9 bps to +94.8 bps under the live proxy, while negative-funding cities pull the median down from +30.1 bps to +24.6 bps and cut Regime 4's win rate from 94% to 78%. Any live strategy must screen entries by expected net carry (`gross_basis - hedge_cost - expected_funding_over_horizon`) and size down whenever funding runs against the Parcl leg.

### Cross-venue leverage and ROE economics

Polymarket requires 100% upfront USDC with zero margin leverage, yet its 3.8% to 14.6% bracket grids create ~17x structural delta leverage ($\kappa \approx 5.8\%$). Polymarket is therefore the smaller equity bucket (~$580 per $10,000 of linear housing exposure), while Parcl V4's margin leverage (up to 10x Tier-0 initial margin up to $500k notional, 5% maintenance margin) governs cross-venue capital efficiency:

| Parcl V4 leverage | Combined equity / $1 linear | ROE multiplier | Regime 3 ex-fund ROE / trade (mean / med) |
| :--- | ---: | ---: | ---: |
| 1x unlevered baseline | 1.058x | 0.95x | +0.63% / +0.28% |
| 5x operational (20% buffer) | 0.258x | 3.9x | +2.67% / +1.08% |
| 10x Tier-0 max IM (10% IM) | 0.158x | 6.3x | +4.47% / +1.72% |

Under the live Dec 30 funding proxy at 5x operational leverage, Regime 3 averages +3.97% ROE per trade (+0.93% median, median 9-day hold). The operational limit is siloed margin: Polymarket (Polygon) and Parcl V4 do not cross-margin. At 10x on Parcl V4 (10% IM, 5% MM), a 5% adverse move liquidates the Parcl hedge even while the Polymarket strip sits in the money, because Polymarket cash remains locked until unwind or settlement. Running 3x to 5x operational leverage on Parcl V4 (2.6x to 3.9x combined ROE multiplier) balances liquidation headroom against capital efficiency.

### Why no institutional desk is delta-hedging these books

Steady-state Weeks 2 through 13 raw YES sums averaged 101.8% across the eight markets (median 101.3%; 99.0% in Miami to 105.2% in San Francisco), consistent with wide passive quoting across 7 thin brackets. Capacity economics explain the absence of institutional delta-hedgers.

Cumulative Q4 Polymarket volume across all 8 housing events was $837k in binary share USDC ($73k to $154k per event, roughly $1,160 per city per day, with $0 to $2,125 in recent 24-hour volume). Staying strictly in Polymarket share dollars, even capturing an aggressive 300 to 500 bps (3% to 5%) net spread on Polymarket share notional across 50% of daily flow yields $17 to $29 per city per day ($140 to $230/day, or $50k to $85k/year gross across all eight markets) before adverse selection, engineering, and capital costs. Even at a 10% share capture on half of all volume, total market-wide gross revenue stays under $465/day.

The 17x delta leverage compounds that ceiling. Quoting $1,000 of Polymarket bracket risk requires $10,000 to $17,000 of linear Parcl V4 hedge notional, running straight into Parcl V4's ~$18k to $20k per-city resting book depth (~$156k across the 8 markets). At current liquidity, practical deployment sits around $500 to $5,000 per city.

---

## 4. What a quant needs to price and hedge this live

Running a live passive housing quoter across Polymarket and Parcl V4 comes down to five operational mechanics.

### 1. Price brackets with an AR(1) conditional drift and variance kernel
A single bracket $[L_i, H_i]$ is a digital call spread paying $1 if $S_T \in [L_i, H_i]$ and $0 otherwise. Plugging daily housing $\sigma$ (3.5 to 17.8 bps/day) into a Black-Scholes digital formula ($\sigma\sqrt{T-t}$) systematically underprices outer brackets. Fit an AR(1) process $r_t = \mu + \phi(r_{t-1} - \mu) + \varepsilon_t$ (incorporating Parcl V4's expected funding drift over remaining horizon $h = T - t$). Over horizon $h$, the conditional expected cumulative return carries momentum $\frac{\phi(1 - \phi^h)}{1 - \phi}(r_t - \mu)$ from the latest daily print, and cumulative variance inflates toward $\frac{1 + \phi}{1 - \phi}$ times random-walk variance. Compute numerical delta $\Delta_i = \partial p_i / \partial S_t$ (scaled by `sqftMultiplier` $M$ into Parcl V4 sqft) and gamma $\Gamma_i = \partial^2 p_i / \partial S_t^2$ from that distribution.

### 2. Quote the full strip with `negRisk` complete-set minting
Naked-shorting YES shares on Polymarket is impossible. Quoting passive asks across 7 brackets by posting NO-token bids locks $(1 - p_i)$ per outcome, requiring roughly $6.00 of USDC collateral per $1 share across a 7-bracket strip. Using Polymarket's `negRisk` CTF adapter to mint 1 complete set of all 7 YES shares for $1.00 creates zero net delta and lets a market maker rest 0%-fee asks across all 7 brackets simultaneously, a 6x capital-efficiency gain.

### 3. Hedge net portfolio delta and unwind dynamically at collar boundaries
Aggregate net portfolio delta $\Delta_{\text{net}} = \sum_i q_i \cdot (\partial p_i / \partial S_t)$ across filled brackets and hedge only $\Delta_{\text{net}}$ on Parcl V4 (`PlaceOrder` / `ModifyOrder` via `POST /v1/tx`, resting `post_only: true` on small inventory drift and crossing only when $|\Delta_{\text{net}}|$ breaches risk limits). Two boundary controls are required:
- Near expiry, widen quotes proportionally to $|\Gamma_i|$, cap single-bracket share inventory to the risk budget for a boundary jump, and switch to reduce-only when spot sits within one forecast standard deviation of a strike.
- Near the outer collar ($K_{\min}$ or $K_{\max}$), as the open tail bracket approaches $p \to 1$, its delta $\partial p / \partial S_t$ collapses toward zero. Dynamically unwind the Parcl V4 hedge before the grid saturates so the book is never left naked directional on Parcl V4.

### 4. Manage the 7:50 AM ET daily oracle cliff and Parcl V4 price bands
Parcl Labs publishes one daily index print at approximately 7:50 AM ET (12:50 UTC EST / 11:50 UTC EDT). Between prints, the oracle stays flat for 24 hours while Parcl V4 mark price (`impact_mid`) and Polymarket trade continuously. Pull or widen resting quotes on both venues immediately ahead of the 7:50 AM ET release to avoid stale-quote adverse selection on the daily jump. Keep Parcl V4 limit prices inside the protocol's `±10%` oracle price bands.

### 5. Budget for tick size, USDC opportunity cost, and `parcl_id` checks
On Polymarket, a `0.01` tick equals 100 bps of payout, which is a 1,000 bps minimum spread on a $0.10 share. At 6% risk-free USDC yield, holding the 20% Parcl V4 operational buffer plus 5.8% locked Polymarket strip capital costs about 38 bps of linear notional over a full 90-day hold, or ~6 bps across a 14-day convergence turn, on top of Parcl V4's variable funding rate. Verify exact city vs. metro `parcl_id` definitions and hardcoded `sqftMultiplier` $M$ in every Polymarket event description before linking a contract (older June and September NYC and DC events used different city-vs-metro feeds; our analyzer flags >15% structural gaps automatically).

---

## Backtest limitations

Five simplifications sit inside the Q4 replay above:
- Parcl V4 fills are simulated at `oraclePrice`, omitting historical mark-to-oracle basis and realized perpetual funding volatility (funding carry is set to zero via `--ex-funding` so December 30 live rates are never back-projected onto October trades).
- Orderbook depth (`parclBookSpreadSlipBps` and `polyImpliedShiftBps`) is measured from December 30 live L2 books and applied across Q4 because public APIs do not archive historical L2 depth.
- Polymarket hourly prints allow a 72-hour causal lookback window (`lookupPriceAtOrBefore` at `<=` the daily oracle timestamp), though the 92% to 112% probability-sum gate removes days with missing major brackets.
- The simulated exit triggers on the first valid uncensored day with `|div| <= 25 bps` or a sign flip (non-overlapping per event), holding to December 30 if no valid exit occurs.
- Regimes 3 and 4 assume 100% passive fill probability on both entry and exit with zero adverse selection. Realized live returns sit strictly below those curves.

---

## Structural takeaway

Binary event brackets are strips of digital options. In mature derivatives markets (CME index options, Deribit crypto options), tight option quoting depends on a continuous delta-one hedge underneath. Compressing real-world housing basis from 100 to 360 bps toward tight arbitrage bounds requires work on both layers: static 90-day binary grids on serially correlated macro indices lose price discovery whenever an index trends more than 4% in a quarter (40.9% of city-days in Q4) and need rolling or re-centered strike schedules to stay uncensored; underneath them, tight strip quoting requires deep delta-one liquidity, already workable on four of Parcl V4's eight housing books (21 to 67 bps RT) and still thin on the other four (99 to 105 bps RT). Until turnover and resting depth expand on both venues, cross-venue housing quoting remains a solo-quant niche.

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

# Regime 3 with live Dec 30 funding proxy (omit --ex-funding)
node bots/polymarket-arb/index.ts --mode backtest --notional 500 --min-edge-bps 50 --max-events 20 --poly-maker --format md

# Regime 4: Dual maker upper bound (0%-fee Poly maker + 1 bp/side Parcl V4 post-only)
node bots/polymarket-arb/index.ts --mode backtest --notional 500 --min-edge-bps 50 --max-events 20 --poly-maker --parcl-maker --ex-funding --format md

# Live cross-venue L2 scan
node bots/polymarket-arb/index.ts --mode live --notional 500 --min-edge-bps 75 --format table
```

Source code: [bots/polymarket-arb/analyzer.ts](../bots/polymarket-arb/analyzer.ts) · [bots/polymarket-arb/index.ts](../bots/polymarket-arb/index.ts) · [docs.v4.parcl.co](https://docs.v4.parcl.co) · [SKILL.md](../SKILL.md)
