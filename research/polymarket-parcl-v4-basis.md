# Why real-world prediction markets drift 100 to 360 bps from their own settlement oracle

*An empirical microstructure study of Polymarket housing brackets vs. Parcl V4 perpetuals across Q4 2026 (716 city-days, 14,632 market-hours of on-chain funding, 8 U.S. markets).*

> Open-source quantitative research for educational and engineering purposes only. Not financial advice. Data captured December 30, 2026 from public, unauthenticated Polymarket and Parcl V4 mainnet APIs.

---

Polymarket's U.S. housing markets and Parcl V4's residential real estate perpetuals settle against the same Parcl Labs daily price indices across eight markets: USA, NYC, Chicago, Los Angeles, Miami, Austin, Washington DC, and San Francisco. Parcl V4 quotes directly in dollars per square foot (`$/sqft`). Each Polymarket contract hardcodes that `parcl_id`'s median square footage $M$ in its resolution rules (listed in Table 1) and settles at `index_per_sqft * M`. Dividing Polymarket's implied home value by $M$ puts both venues on the same `$/sqft` scale.

Four findings emerged across 716 city-days from October 2 through December 30, 2026:

- More than half the quarter was un-priceable from Polymarket's bracket grid alone. A total of 40.9% of city-days (293/716) went tail-censored as autocorrelated housing indices drifted past static 90-day strikes, and another 11.6% (83/716) had broken probability sums outside 92% to 112% (mostly launch-week initialization averaging 115.6%).
- Across the 340 valid uncensored city-days, 37.1% still sat at least 100 bps off the Parcl V4 spot oracle, peaking at 364 bps in Chicago, 345 bps in NYC, and 331 bps in Miami. On 65.7% of `>= 100 bps` days after day 14, Polymarket traded below falling spot, pricing December 31 forward decay.
- Crossing both books loses money (-64.9 bps mean, -49.7 bps median with realized on-chain funding). Passive 0%-fee quoting on Polymarket hedged on Parcl V4 turns positive (+50.1 bps mean, +62.3 bps median, 67% win rate), yielding +2.43% median ROE per trade at 5x operational leverage on Parcl V4.
- Integrating actual hourly on-chain Parcl V4 funding (8,638 observed trade-hours) more than doubles the passive median (+30.1 to +62.3 bps) while flipping San Francisco (-28.9%/yr Q4 funding) from +248 bps to -80 bps across two trades. Market-wide capacity stays small at ~$140 to $230/day gross across all eight cities at 3% to 5% share capture.

---

## 1. Serial autocorrelation breaks static housing brackets

Daily Parcl Labs index volatility looks small on paper. Across Q4 2026, daily oracle return standard deviation ranged from 3.5 bps/day in USA to 17.8 bps/day in Miami, with a pooled 8-city figure of 11.4 bps/day (2.2% annualized daily return vol).

| Market | Med. sqft (M) | Daily oracle SD | Lag-1 autocorr AC(1) | 14d variance ratio | Q4 total move | Polymarket grid span | Tail-censored days |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| USA | 2,000 | 3.5 bps | +0.65 | 2.2x | -347 bps | 5.0% | 14 / 90 |
| Chicago | 1,500 | 5.8 bps | +0.65 | 3.0x | -402 bps | 7.6% | 0 / 90 |
| Los Angeles | 1,900 | 7.4 bps | +0.72 | 4.6x | -459 bps | 4.8% | 55 / 90 |
| San Francisco | 1,700 | 7.4 bps | +0.77 | 6.2x | -1,116 bps | 10.3% | 71 / 90 |
| Austin | 2,100 | 8.9 bps | +0.85 | 6.0x | -694 bps | 12.7% | 64 / 86 |
| Washington DC | 1,800 | 8.9 bps | +0.73 | 3.3x | -665 bps | 3.8% | 80 / 90 |
| NYC | 1,000 | 15.3 bps | +0.73 | 4.2x | -721 bps | 14.6% | 4 / 90 |
| Miami | 2,100 | 17.8 bps | +0.88 | 7.0x | +356 bps | 12.1% | 5 / 90 |

The critical number is lag-1 daily autocorrelation ($\phi$), which sat between +0.65 and +0.88 across all eight cities. Housing indices are smoothed rolling feeds built from transaction and listing streams, so daily moves persist in the same direction.

Multi-month variance therefore compounds far faster than $\sqrt{T}$. Under a stationary AR(1) process, asymptotic multi-horizon variance inflates by $(1 + \phi) / (1 - \phi)$, scaling standard deviation by 2.2x to 4.0x over a random walk. Empirically, 14-day Lo-MacKinlay variance ratios ran 2.2x (USA) to 7.0x (Miami), and 30-day variance ratios reached 5.8x in Los Angeles, 7.2x in Austin, and 8.7x in San Francisco (2.4x to 2.9x higher 30-day volatility than $\sigma\sqrt{T}$).

San Francisco shows what this does to static brackets. Under an i.i.d. random walk, 7.4 bps/day implies a 1-sigma move of about 70 bps over 89 days (and ~194 bps after inflating by the AR(1) factor of 2.77x). In Q4, San Francisco fell 1,116 bps (-11.2%), a 16-sigma random-walk move and a 5.8-sigma zero-mean AR(1) move, pointing to directional seasonal drift on top of rolling-kernel persistence. It blew straight past Polymarket's entire 10.3%-wide bracket grid ($1,062k to $1,165k) and left the market tail-censored for 71 of 90 days. Washington DC (-665 bps against a 3.8% grid, 80/90 days stranded), Austin (-694 bps, 64/86 days), and Los Angeles (-459 bps against a 4.8% grid, 55/90 days) followed the same path.

![Polymarket Dec 31 forward vs. Parcl V4 spot oracle (Q4 2026)](./charts/01-basis-convergence-timeseries.png)

Once San Francisco dropped below Polymarket's lowest strike (top-right panel), the bracket-implied mean flattened into an artificial floor while the underlying Parcl Labs index kept falling. That floor breaks price discovery and breaks static cross-venue hedges simultaneously.

---

## 2. Dated-forward parity, collar convexity, and linear-notional costs

Two structural mechanics separate a Polymarket bracket strip from a Parcl V4 perpetual.

First, Polymarket's December 31 contract is a dated forward ($F_{t,T}$), while Parcl V4's oracle is spot ($S_t$). Across the 102 valid city-days after day 14 (once a 14-day trailing trend exists) with at least 100 bps of divergence, Polymarket lagged the trailing oracle trend on only 35 days (34.3%; mostly rising Miami, where it lagged 92% of the time). On the other 67 days (65.7%, including 93% in Chicago, 86% in LA, and 68% in NYC), Polymarket traded below falling spot, pricing seasonal Q4 forward decay. On a perpetual, forward drift lives inside cumulative funding:

$$F_{t,T} \approx S_t \cdot \exp\left(\int_t^T f(u)\,du\right)$$

Locking in a Polymarket forward discount via Short Parcl V4 / Long Polymarket is a dated-forward vs. perpetual-funding carry trade. It profits only if realized Parcl V4 funding paid over the hold is smaller than the forward discount.

Second, a static Polymarket strip does not replicate an unbounded linear perpetual. To compute Polymarket's implied `$/sqft` ($I$), each interior bracket is weighted at its midpoint and open edge brackets sit half a step outside the outer strikes ($K_{\min}$ and $K_{\max}$, the synthetic outer centers divided by $M$). Given Parcl V4 spot `$/sqft` ($S$), replicating $1 of linear home-index exposure across $[K_{\min}, K_{\max}]$ deploys capital ratio $\kappa = (I - K_{\min}) / S$ when buying linear exposure or $\kappa = (K_{\max} - I) / S$ when selling it. Because Q4 grids spanned 3.8% to 14.6% of home value, $\kappa$ averaged 5.8% across triggered trades (median 5.0%, ~17x delta leverage on share premium: $500 of linear housing exposure deploys ~$29 of Polymarket binary shares).

That static strip replicates a stepped, collared payoff capped at $K_{\min}$ and $K_{\max}$, with $\pm \text{step}/2$ ($\pm 40$ to $\pm 145$ bps) discretization residual inside the grid and embedded OTM options at the collar boundaries:
- Short Parcl / Long Polymarket is long an OTM put at $K_{\min}$ and short an OTM call at $K_{\max}$.
- Long Parcl / Short Polymarket is short an OTM put at $K_{\min}$ and long an OTM call at $K_{\max}$.

Holding the first valid `>= 50 bps` trade in each city to December 31 settlement broke the collar on 5 of 8 cities (USA, LA, Austin, DC, SF). In Washington DC, a Long Parcl / Short Polymarket trade entered on October 4 at +63 bps hit the lower collar as DC fell 665 bps past $503k, capping the Polymarket short while Long Parcl bled to -541 bps net.

Binary share percentages and home-index basis points are different units; subtracting one from the other produces nonsense. Polymarket's housing CLOB charges a dynamic taker fee (`base_fee = 1000`, `fee = shares * (base / 1e4) * p * (1 - p)`), whose probability-weighted strip average across triggered entries was 759.7 bps of binary share premium. In our Q4 replay, 15 of 18 trades unwind early on convergence (`|div| <= 25 bps` or sign flip on a valid uncensored day) and therefore pay Polymarket crossing costs twice. Scaling Polymarket fees by $\kappa = 5.8\%$, walking the ~$29 strip share size across all 7 brackets, and adding realized on-chain Parcl V4 funding (Section 3) puts every leg on the same linear home-index yardstick (components rounded to 0.1 bp, P&L-signed where `+` is earned and `-` is paid):

| Component ($500 linear notional, n = 18 valid trades, >=50 bps) | Linear home-index bps |
| :--- | ---: |
| Average gross basis convergence (median +103.7 bps) | +147.7 bps |
| Polymarket linear-scaled dynamic taker fee (759.7 bps strip fee x 5.8% `kappa`, 2x early) | -78.1 bps |
| Parcl V4 L2 spread and slippage ($500 round-trip walk) | -61.9 bps |
| Polymarket linear-scaled L2 book shift (~$29 strip share walk, 2x early) | -36.9 bps |
| Parcl V4 Tier-0 taker fee (10 bps per side, 20 bps round-trip) | -20.0 bps |
| Realized on-chain Parcl V4 funding (8,638 observed trade-hours; med +5.8 bps earned) | -15.7 bps |
| **Net cross-venue taker P&L (Regime 1, funding-adjusted)** | **-64.9 bps** |

Total cross-venue taker drag is 212.6 bps (115.0 bps Polymarket, 81.9 bps Parcl V4 execution, 15.7 bps mean realized funding) against 147.7 bps gross convergence: -64.9 bps mean, -49.7 bps median, 28% win rate (-49.1 bps mean ex-funding). Using Polymarket purely as a directional signal on Parcl V4 (Regime 2) averages +20.7 bps with a -30.4 bps median (39% win rate).

![Cross-venue costs and funding-adjusted execution regimes](./charts/02-execution-cost-waterfall.png)

Polymarket charges 0% fees to resting makers. Moving the Polymarket leg from taker to passive maker removes the 115.0 bps Polymarket crossing drag and leaves Parcl V4's 81.9 bps average hedge cost plus realized funding (Regime 3: +50.1 bps mean, +62.3 bps median, 67% win rate). Resting post-only limits on both venues (Regime 4: 0% Polymarket maker + 1 bp/side Parcl V4 maker + realized funding) sets an idealized upper bound of +130.0 bps mean (+124.7 bps median, 89% win rate).

---

## 3. On-chain realized funding, threshold sensitivity, leveraged ROE, and capacity

### Actual on-chain Q4 funding vs. live snapshot proxies

All eight real estate markets were live on Parcl V4 mainnet from September 1, 2026, settling funding hourly on-chain (`UserFundingApplied`, publicly indexed via `api.v4.parcl.co/explorer`). Aggregating market-level hourly settlement rates across Q4 yielded 14,632 market-hours overall and covered 8,638 of 10,560 simulated trade-hours (81.8%), including 100% hourly coverage on 13 of 18 trades (all of USA, NYC, Austin, San Francisco's 79-day hold, and Miami's two main holds).

Because `UserFundingApplied` only emits on hours with nonzero open interest, early October hours before initial OI in Chicago (pre-Oct 27), Los Angeles (pre-Oct 28), and Washington DC (pre-Oct 22) have no recorded funding events, and early-October resting depth is unobserved. Leaving those pre-OI hours at 0 bps is conservative against Parcl V4's +7.0%/yr zero-premium base rate: filling them at +7.0%/yr lifts Regime 3's mean from +50.1 to +58.1 bps while leaving the median unchanged at +62.3 bps. An actual early short on a thin October book could also have pushed `impact_mid` below oracle and altered realized funding.

| Market | Trades (n) | On-chain Q4 hours | Realized Q4 avg funding | Dec 30 live snapshot | R3 ex-fund | R3 funding-adjusted |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| USA | 1 | 2,181 / 2,181 (100%) | +1.3%/yr | +7.0%/yr | +13.8 bps | +47.7 bps |
| NYC | 7 | 2,181 / 2,181 (100%) | +3.9%/yr | -37.2%/yr | +15.8 bps | +39.3 bps |
| Austin | 2 | 2,181 / 2,181 (100%) | +0.3%/yr | +7.0%/yr | +95.3 bps | +103.9 bps |
| San Francisco | 2 | 2,007 / 2,181 (92%) | -28.9%/yr | -30.5%/yr | +247.8 bps | -80.2 bps |
| Miami | 3 | 1,998 / 2,181 (92%) | +14.5%/yr | +29.1%/yr | +1.7 bps | +81.8 bps |
| Washington DC | 1 | 1,671 / 2,181 (77%) | -14.1%/yr | -47.3%/yr | -30.0 bps | -30.0 bps |
| Chicago | 1 | 1,314 / 2,181 (60%) | -13.5%/yr | +7.0%/yr | +300.7 bps | +122.5 bps |
| Los Angeles | 1 | 1,099 / 2,181 (50%) | +8.5%/yr | +44.6%/yr | +99.6 bps | +194.2 bps |

Two results stand out from the on-chain series.

First, live funding snapshots get the sign wrong on multi-month replays. On December 30, NYC printed -37.2%/yr while its actual Q4 on-chain average was +3.9%/yr. Shorts earned +37.7 bps on Oct 23 to Nov 20 and +110.2 bps on Nov 21 to Dec 8, lifting 6 of 7 NYC trades. Chicago printed +7.0%/yr on December 30 while its realized on-chain rate averaged -13.5%/yr, costing shorts 178.2 bps and cutting Chicago's Regime 3 gain from +300.7 bps down to +122.5 bps.

Second, realized funding splits the portfolio in two directions. Parcl V4's base interest rate is +7.0%/yr (longs pay shorts), and 13 of 18 trades were Short Parcl / Long Polymarket. Positive carry lifted the typical trade: Regime 3's median more than doubled from +30.1 bps to +62.3 bps, and win rate climbed from 56% to 67%. Across the 13 trades with 100% hourly coverage, median jumped from +13.8 bps to +47.7 bps (69% win rate).

San Francisco pulled the mean the other way. Its 79-day hold (one of two SF trades) averaged -30.6%/yr across all 1,896 hours, costing shorts 661.3 bps. That flipped the 79-day trade from +406.1 bps ex-funding to -255.2 bps realized, pulling San Francisco's two-trade average from +247.8 to -80.2 bps and lowering the overall Regime 3 mean from +65.9 to +50.1 bps.

Duration determines whether funding matters. On 3-to-6-day convergence turns, funding is minor: NYC (Oct 8 to 11) breaks even at -87%/yr adverse funding, and Austin (Oct 4 to 7) breaks even at +248%/yr. On 30-to-80-day holds, realized funding dominates the trade (San Francisco broke even at -19%/yr; Chicago at -14%/yr).

### City hedge-cost tiers and threshold sensitivity

Parcl V4 hedge costs split into two tiers on December 30 L2 books ($500 round-trip walk plus 20 bps Tier-0 taker fee). Tight books sit at 21 to 67 bps RT (USA, Chicago, Austin, Miami), while wide books sit at 99 to 105 bps RT (San Francisco, NYC, Los Angeles, Washington DC; exact per-city RT values are shown in Chart 3).

![How realized on-chain funding reshapes per-city edge](./charts/03-city-edge-matrix.png)

| Entry threshold | Trades (n) | Median hold | R1 funding-adj (mean / med) | R3 ex-fund (mean / med) | R3 funding-adj (mean / med, WR) | R4 funding-adj (mean / med) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| `>= 50 bps` | 18 | 9d | -64.9 / -49.7 bps | +65.9 / +30.1 bps | +50.1 / +62.3 bps (67%) | +130.0 / +124.7 bps |
| `>= 75 bps` | 16 | 13d | -51.8 / -21.6 bps | +79.7 / +59.7 bps | +60.7 / +96.2 bps (69%) | +137.8 / +163.4 bps |
| `>= 100 bps` | 12 | 15d | -12.4 / +4.0 bps | +126.6 / +84.1 bps | +97.2 / +108.9 bps (83%) | +176.4 / +194.6 bps |
| `>= 125 bps` | 10 | 22d | +1.3 / +6.9 bps | +160.6 / +94.6 bps | +116.7 / +122.7 bps (90%) | +197.4 / +219.3 bps |

Treat these sample sizes with caution: this is a single bearish quarter in which 7 of 8 cities fell, NYC accounts for 7 of 18 trades (39%), and four cities have `n = 1`.

### Cross-venue leverage and ROE economics

Polymarket requires 100% upfront USDC with zero margin leverage, yet its 3.8% to 14.6% bracket grids create ~17x structural delta leverage ($\kappa \approx 5.8\%$). Polymarket is therefore the smaller equity bucket (~$580 per $10,000 of linear housing exposure), while Parcl V4's margin leverage (up to 10x Tier-0 initial margin up to $500k notional, 5% maintenance margin) governs cross-venue capital efficiency:

| Parcl V4 leverage | Mean equity / $1 linear | Mean ROE mult | R3 ex-fund ROE / trade (mean / med) | R3 funding-adj ROE / trade (mean / med) |
| :--- | ---: | ---: | ---: | ---: |
| 1x unlevered baseline | 1.058x | 0.95x | +0.63% / +0.28% | +0.48% / +0.59% |
| 5x operational (20% buffer) | 0.258x | 3.9x | +2.67% / +1.08% | +2.01% / +2.43% |
| 10x Tier-0 max IM (10% IM) | 0.158x | 6.3x | +4.47% / +1.72% | +3.38% / +4.03% |

*(Per-trade ROE is computed from each trade's actual $\kappa_i$ via $\text{R3}_i / (\text{margin} + \kappa_i)$, then summarized across the 18 trades; column 2 shows portfolio mean equity at $\bar{\kappa} = 5.8\%$.)*

The operational limit is siloed margin: Polymarket (Polygon) and Parcl V4 do not cross-margin. At 10x on Parcl V4 (10% IM, 5% MM), a ~5% adverse move liquidates the Parcl hedge even while the Polymarket strip sits in the money, because Polymarket cash remains locked until unwind or settlement. Running 3x to 5x operational leverage on Parcl V4 (2.6x to 3.9x combined ROE multiplier) balances liquidation headroom against capital efficiency.

### Why no institutional desk is delta-hedging these books

Steady-state Weeks 2 through 13 raw YES sums averaged 101.8% across the eight markets (median 101.3%; 99.0% in Miami to 105.2% in San Francisco), consistent with wide passive quoting across 7 thin brackets. Capacity economics explain the absence of institutional delta-hedgers.

Cumulative Q4 Polymarket volume across all 8 housing events was $837k in binary share USDC ($73k to $154k per event, roughly $1,160 per city per day, with $0 to $2,125 in recent 24-hour volume). Staying strictly in Polymarket share dollars, capturing an aggressive 300 to 500 bps (3% to 5%) net spread on Polymarket share notional across 50% of daily flow yields $17 to $29 per city per day ($140 to $230/day, or $50k to $85k/year gross across all eight markets) before adverse selection, engineering, and capital costs. Even at a 10% share capture on half of all volume, total market-wide gross revenue stays under $465/day.

The 17x delta leverage compounds that ceiling. Quoting $1,000 of Polymarket bracket risk requires $10,000 to $17,000 of linear Parcl V4 hedge notional, running straight into Parcl V4's ~$18k to $20k per-city resting book depth (~$156k across the 8 markets). At current liquidity, practical deployment sits around $500 to $5,000 per city.

---

## 4. What a quant needs to price and hedge this live

Running a live passive housing quoter across Polymarket and Parcl V4 comes down to five operational mechanics.

### 1. Price brackets with an AR(1) conditional drift and variance kernel
A single bracket $[L_i, H_i]$ is a digital call spread paying $1 if $S_T \in [L_i, H_i]$ and $0 otherwise. Plugging daily housing $\sigma$ (3.5 to 17.8 bps/day) into a Black-Scholes digital formula ($\sigma\sqrt{T-t}$) systematically underprices outer brackets. Fit an AR(1) process $r_t = \mu + \phi(r_{t-1} - \mu) + \varepsilon_t$ (incorporating expected Parcl V4 funding drift over remaining horizon $h = T - t$). Over horizon $h$, conditional expected cumulative return carries momentum $\frac{\phi(1 - \phi^h)}{1 - \phi}(r_t - \mu)$ from the latest daily print, and cumulative variance inflates toward $\frac{1 + \phi}{1 - \phi}$ times random-walk variance. Compute numerical delta $\Delta_i = \partial p_i / \partial S_t$ (scaled by `sqftMultiplier` $M$ into Parcl V4 sqft) and gamma $\Gamma_i = \partial^2 p_i / \partial S_t^2$ from that distribution.

### 2. Quote the full strip with `negRisk` complete-set minting
Naked-shorting YES shares on Polymarket is impossible. Quoting passive asks across 7 brackets by posting NO-token bids locks $(1 - p_i)$ per outcome, requiring roughly $6.00 of USDC collateral per $1 share across a 7-bracket strip. Using Polymarket's `negRisk` CTF adapter to mint 1 complete set of all 7 YES shares for $1.00 creates zero net delta and lets a market maker rest 0%-fee asks across all 7 brackets simultaneously, a 6x capital-efficiency gain.

### 3. Hedge net portfolio delta and unwind dynamically at collar boundaries
Aggregate net portfolio delta $\Delta_{\text{net}} = \sum_i q_i \cdot (\partial p_i / \partial S_t)$ across filled brackets and hedge only $\Delta_{\text{net}}$ on Parcl V4 (`PlaceOrder` / `ModifyOrder` via `POST /v1/tx`, resting `post_only: true` on small inventory drift and crossing only when $|\Delta_{\text{net}}|$ breaches risk limits). Two boundary controls are required:
- Near expiry, widen quotes proportionally to $|\Gamma_i|$, cap single-bracket share inventory to the risk budget for a boundary jump, and switch to reduce-only when spot sits within one forecast standard deviation of a strike.
- Near the outer collar ($K_{\min}$ or $K_{\max}$), as the open tail bracket approaches $p \to 1$, its delta $\partial p / \partial S_t$ collapses toward zero. Dynamically unwind the Parcl V4 hedge before the grid saturates so the book is never left naked directional on Parcl V4.

### 4. Manage the 7:50 AM ET daily oracle cliff and Parcl V4 price bands
Parcl Labs publishes one daily index print at approximately 7:50 AM ET (12:50 UTC EST / 11:50 UTC EDT). Between prints, the oracle stays flat for 24 hours while Parcl V4 mark price (`impact_mid`) and Polymarket trade continuously. Pull or widen resting quotes on both venues immediately ahead of the 7:50 AM ET release to avoid stale-quote adverse selection on the daily jump. Keep Parcl V4 limit prices inside the protocol's `±10%` oracle price bands.

### 5. Screen for funding carry, tick size, USDC opportunity cost, and `parcl_id` specs
Screen every multi-week setup by expected net carry (`gross_basis - hedge_cost - expected_funding_over_horizon`), sizing down when funding runs against the Parcl leg (as in San Francisco's -30.6%/yr 79-day hold). On Polymarket, a `0.01` tick equals 100 bps of payout, which is a 1,000 bps minimum spread on a $0.10 share. At 6% risk-free USDC yield, holding the 20% Parcl V4 operational buffer plus 5.8% locked Polymarket strip capital costs about 38 bps of linear notional over a full 90-day hold, or ~6 bps across a 14-day turn. Verify exact city vs. metro `parcl_id` definitions and hardcoded `sqftMultiplier` $M$ in every Polymarket event description before linking a contract (older June and September NYC and DC events used different city-vs-metro feeds; our analyzer flags >15% structural gaps automatically).

---

## Backtest limitations

Five simplifications sit inside the Q4 replay above:
- Parcl V4 fills are simulated at `oraclePrice`, omitting historical mark-to-oracle execution basis. On-chain hourly funding covers 81.8% of trade-hours (100% on 13 of 18 trades), while pre-OI October hours in Chicago, Los Angeles, and Washington DC have no recorded funding events and unobserved early-October depth (left at 0 bps in the primary column and checked separately at the +7.0%/yr base rate).
- Orderbook depth (`parclBookSpreadSlipBps` and `polyImpliedShiftBps`) is measured from December 30 live L2 books and applied across Q4 because public APIs do not archive historical L2 depth.
- Polymarket hourly prints allow a 72-hour causal lookback window (`lookupPriceAtOrBefore` at `<=` the daily oracle timestamp), though the 92% to 112% probability-sum gate removes days with missing major brackets.
- The simulated exit triggers on the first valid uncensored day with `|div| <= 25 bps` or a sign flip (non-overlapping per event), holding to December 30 if no valid exit occurs.
- Regimes 3 and 4 assume 100% passive fill probability on both entry and exit with zero adverse selection. Realized live returns sit strictly below those curves.

---

## Structural takeaway

Binary event brackets are strips of digital options. In mature derivatives markets (CME index options, Deribit crypto options), tight option quoting depends on a continuous delta-one hedge underneath.

Compressing real-world housing basis from 100 to 360 bps toward tight arbitrage bounds requires work on both layers. Static 90-day binary grids on serially correlated macro indices lose price discovery whenever an index trends more than 4% in a quarter (40.9% of city-days in Q4), and need rolling or re-centered strike schedules to stay uncensored. Underneath them, tight strip quoting requires deep delta-one liquidity, already workable on four of Parcl V4's eight housing books (21 to 67 bps RT) and still thin on the other four (99 to 105 bps RT). Until turnover and resting depth expand on both venues, cross-venue housing quoting remains a solo-quant niche.

---

## Reproducibility

The CLI commands below reproduce the `--ex-funding` backtest columns directly on Node.js 24+ against live public endpoints (live orderbook spreads will differ from the December 30, 2026 snapshot above). Section 3's funding-adjusted columns integrate hourly `UserFundingApplied` settlements from `https://api.v4.parcl.co/explorer` over each trade's exact entry-to-exit window:

```bash
git clone https://github.com/ParclFinance/parcl-v4-examples.git
cd parcl-v4-examples

# Regime 1: Cross-venue taker (ex-funding, strict 92%-112% prob-sum filter)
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
