# Pricing and hedging housing prediction markets with perpetual futures

*A Q4 2026 study of Polymarket housing brackets vs. Parcl V4 perpetuals across 8 U.S. markets (716 city-days, 14,632 market-hours of on-chain funding).*

> Open-source research for educational and engineering purposes only. Not financial advice. Data captured December 30, 2026 from public Polymarket and Parcl V4 mainnet APIs.

---

Polymarket's U.S. housing markets and Parcl V4's housing perpetuals settle on the exact same Parcl Labs daily price indices across eight markets: USA, NYC, Chicago, Los Angeles, Miami, Austin, Washington DC, and San Francisco.

Parcl V4 trades directly in dollars per square foot (`$/sqft`). Each Polymarket contract multiplies that index by a fixed median square footage $M$ written into its resolution rules (`index_per_sqft * M`). Dividing Polymarket's implied home value by $M$ puts both venues in `$/sqft` so you can compare them directly.

Across 90 days of Q4 2026 data (October 2 through December 30, into Polymarket's December 31 settlement), four practical results stand out:

- Polymarket's fixed brackets broke down over half the quarter. On 40.9% of city-days (293/716), home values drifted past the outer `<$X` or `>$X` strike, piling more than 50% of probability into an open-ended edge bucket. Another 11.6% (83/716) had broken probability sums outside 92% to 112%, mostly during launch week (Week-1 YES sums averaged 115.6%).
- Across the 340 remaining valid days, 37.1% still showed gaps of 100 bps or more between Polymarket and the Parcl Labs index price, peaking at 364 bps in Chicago, 345 bps in NYC, and 331 bps in Miami.
- Crossing both books loses money (-64.9 bps average, -49.7 bps median with real on-chain funding). Resting 0%-fee maker quotes on Polymarket and hedging on Parcl V4 flips positive (+50.1 bps average, +62.3 bps median, 67% win rate), translating to +2.43% median ROE per trade at 5x operational leverage on Parcl V4.
- Real on-chain funding changes the trade completely. Pulling 14,632 market-hours of actual hourly Parcl V4 funding from mainnet (8,638 observed trade-hours) more than doubled the passive median (+30.1 to +62.3 bps) while turning San Francisco (-28.9%/yr Q4 funding) from +248 bps to -80 bps across two trades. Total simulated Q4 profit at $500 per trade was +$45.12 in Regime 3 (+$117.00 in Regime 4, -$58.38 in Regime 1) on ~$903 of peak concurrent equity.

---

## 1. Where the pricing gaps showed up in Q4 2026

Polymarket lists seven fixed price brackets per city at the start of the quarter. When a housing market moves 5% to 11% over 90 days, prices slide past the outer strike and the bracket grid stops tracking the underlying index.

| Market | Med. sqft (M) | Q4 index move | Polymarket grid width | Days stuck on edge bucket | Peak valid gap |
| :--- | ---: | ---: | ---: | ---: | ---: |
| USA | 2,000 | -3.5% | 5.0% | 14 / 90 | 92 bps |
| Chicago | 1,500 | -4.0% | 7.6% | 0 / 90 | 364 bps |
| Los Angeles | 1,900 | -4.6% | 4.8% | 55 / 90 | 149 bps |
| San Francisco | 1,700 | -11.2% | 10.3% | 71 / 90 | 211 bps |
| Austin | 2,100 | -6.9% | 12.7% | 64 / 86 | 267 bps |
| Washington DC | 1,800 | -6.7% | 3.8% | 80 / 90 | 63 bps |
| NYC | 1,000 | -7.2% | 14.6% | 4 / 90 | 345 bps |
| Miami | 2,100 | +3.6% | 12.1% | 5 / 90 | 331 bps |

San Francisco (top-right chart below) shows the problem clearly. It fell 11.2% in Q4, blowing straight past Polymarket's entire 10.3%-wide grid ($1,062k to $1,165k). Once the index dropped below the lowest strike, Polymarket's implied price hit an artificial floor for 71 of 90 days while the Parcl Labs index kept moving lower. Washington DC (80/90 days), Austin (64/86 days), and Los Angeles (55/90 days) ran into the same wall.

![Polymarket Dec 31 forward vs. Parcl Labs index price (Q4 2026)](./charts/01-basis-convergence-timeseries.png)

Even on the 340 valid days when markets stayed inside their brackets and YES sums sat between 92% and 112%, Polymarket sat at least 50 bps off the Parcl Labs index price on 221 days (65.0%), at least 100 bps off on 126 days (37.1%), and at least 200 bps off on 28 days (8.2%).

---

## 2. What the cross-venue trade actually is (and why crossing both books fails)

Before looking at returns, three mechanics separate a Polymarket bracket trade from a Parcl V4 perpetual.

### Dated forward vs. spot plus funding
Polymarket's December 31 market is a dated forward price ($F_{t,T}$). The Parcl Labs index is today's spot price ($S_t$), and on Parcl V4 expected future moves show up in hourly funding:

$$F_{t,T} \approx S_t \cdot \exp\left(\int_t^T f(u)\,du\right)$$

On 65.7% of valid `>= 100 bps` days after day 14 (including 93% in Chicago, 86% in LA, and 68% in NYC), Polymarket traded below falling spot, pricing in expected Q4 declines before December 31. Going Short Parcl V4 / Long Polymarket to capture a forward discount is a dated-forward vs. perpetual-funding carry trade. You only win if the funding you pay on Parcl V4 over the hold is smaller than the discount you locked in.

### Implicit leverage and outer-boundary risk
To turn Polymarket's seven brackets into an implied `$/sqft` ($I$), each middle bracket is placed at its midpoint and the two open edge brackets sit half a step outside the outer strikes ($K_{\min}$ and $K_{\max}$, divided by $M$). Replicating $1 of linear home-index exposure across $[K_{\min}, K_{\max}]$ requires deploying a fraction $\kappa = (I - K_{\min}) / S$ when buying exposure or $\kappa = (K_{\max} - I) / S$ when selling it, where $S$ is Parcl V4 spot `$/sqft`.

Because Q4 grids spanned just 3.8% to 14.6% of home value, $\kappa$ averaged 5.8% across triggered trades (median 5.0%). That creates ~17x implicit leverage on Polymarket shares: replicating $500 of linear housing exposure uses only ~$29 of Polymarket binary shares.

The catch is that a static Polymarket strip stops paying past $K_{\min}$ and $K_{\max}$ (plus $\pm 40$ to $\pm 145$ bps of step-size rounding inside the grid). Paired against an unbounded Parcl V4 perpetual:
- Short Parcl / Long Polymarket acts like owning a downside put at $K_{\min}$ and selling an upside call at $K_{\max}$.
- Long Parcl / Short Polymarket acts like selling a downside put at $K_{\min}$ and owning an upside call at $K_{\max}$.

Holding the first valid `>= 50 bps` trade in each city to December 31 settlement broke past the outer strike on 5 of 8 cities (USA, LA, Austin, DC, SF). In Washington DC, a Long Parcl / Short Polymarket trade entered October 4 at +63 bps hit the bottom strike as DC dropped 6.7% past $503k. The Polymarket short stopped paying at the floor while Long Parcl bled to -541 bps net.

### Putting both venues on the same unit
Binary share percentages and home-index basis points are different units. Polymarket charges a dynamic taker fee (`base_fee = 1000`, `fee = shares * (base / 1e4) * p * (1 - p)`), which averaged 759.7 bps of binary share dollars across triggered entries.

In our Q4 replay, 15 of 18 trades exit early once the gap closes to `<= 25 bps` or flips sign on a valid day, paying Polymarket crossing costs twice. Scaling Polymarket's fee by $\kappa = 5.8\%$, walking the actual ~$29 strip share size across all seven Polymarket books, and adding actual on-chain hourly Parcl V4 funding (Section 3) puts every cost in matched linear home-index bps (`+` = earned, `-` = paid; components rounded to 0.1 bp):

| Component ($500 linear notional, n = 18 valid trades, >=50 bps) | Linear home-index bps |
| :--- | ---: |
| Average gross basis convergence (median +103.7 bps) | +147.7 bps |
| Polymarket dynamic taker fee (759.7 bps share fee x 5.8% `kappa`, 2x early) | -78.1 bps |
| Parcl V4 L2 spread and slippage ($500 round-trip walk) | -61.9 bps |
| Polymarket L2 book shift (~$29 strip share walk, 2x early) | -36.9 bps |
| Parcl V4 Tier-0 taker fee (10 bps per side, 20 bps round-trip) | -20.0 bps |
| Realized on-chain Parcl V4 funding (8,638 observed trade-hours; med +5.8 bps earned) | -15.7 bps |
| **Net cross-venue taker P&L (Regime 1, funding-adjusted)** | **-64.9 bps** |

Crossing both books costs 212.6 bps against 147.7 bps of gross convergence: -64.9 bps average, -49.7 bps median, 28% win rate (-49.1 bps ex-funding). Using Polymarket purely as a directional signal on Parcl V4 (Regime 2) averages +20.7 bps with a -30.4 bps median (39% win rate).

![Cross-venue costs and funding-adjusted execution regimes](./charts/02-execution-cost-waterfall.png)

Polymarket charges 0% fees to resting makers. Switching the Polymarket leg from taker to passive maker removes 115.0 bps of Polymarket crossing drag and leaves Parcl V4's 81.9 bps average hedge cost plus realized funding (Regime 3: +50.1 bps average, +62.3 bps median, 67% win rate). Posting passive limit orders on both venues (Regime 4: 0% Polymarket maker + 1 bp/side Parcl V4 maker + realized funding) sets an idealized upper bound of +130.0 bps average (+124.7 bps median, 89% win rate).

---

## 3. On-chain realized funding, leveraged ROE, and capacity

### Real on-chain Q4 funding vs. live snapshots

All eight real estate markets were live on Parcl V4 mainnet from September 1, 2026, settling funding hourly on-chain (`UserFundingApplied`, publicly indexed on `api.v4.parcl.co/explorer`). Pulling market-level hourly settlement rates across Q4 gave 14,632 market-hours overall and covered 8,638 of 10,560 simulated trade-hours (81.8%), including 100% hourly coverage on 13 of 18 trades.

Because `UserFundingApplied` only fires on hours with open interest, early October hours before initial OI in Chicago (pre-Oct 27), Los Angeles (pre-Oct 28), and Washington DC (pre-Oct 22) have no recorded funding events, and early-October resting depth is unobserved. Leaving those pre-OI hours at 0 bps is conservative against Parcl V4's +7.0%/yr base interest rate: filling them at +7.0%/yr lifts Regime 3's average from +50.1 to +58.1 bps while leaving the median at +62.3 bps. An actual early short on a thin October book could also have pushed mark below oracle and shifted realized funding.

| Market | Trades (n) | On-chain Q4 hours | Realized Q4 avg funding | Dec 30 live rate | R3 ex-fund | R3 funding-adjusted |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| USA | 1 | 2,181 / 2,181 (100%) | +1.3%/yr | +7.0%/yr | +13.8 bps | +47.7 bps |
| NYC | 7 | 2,181 / 2,181 (100%) | +3.9%/yr | -37.2%/yr | +15.8 bps | +39.3 bps |
| Austin | 2 | 2,181 / 2,181 (100%) | +0.3%/yr | +7.0%/yr | +95.3 bps | +103.9 bps |
| San Francisco | 2 | 2,007 / 2,181 (92%) | -28.9%/yr | -30.5%/yr | +247.8 bps | -80.2 bps |
| Miami | 3 | 1,998 / 2,181 (92%) | +14.5%/yr | +29.1%/yr | +1.7 bps | +81.8 bps |
| Washington DC | 1 | 1,671 / 2,181 (77%) | -14.1%/yr | -47.3%/yr | -30.0 bps | -30.0 bps |
| Chicago | 1 | 1,314 / 2,181 (60%) | -13.5%/yr | +7.0%/yr | +300.7 bps | +122.5 bps |
| Los Angeles | 1 | 1,099 / 2,181 (50%) | +8.5%/yr | +44.6%/yr | +99.6 bps | +194.2 bps |

Two lessons jump straight out of the on-chain data:

1. Live funding snapshots mislead multi-month backtests. On December 30, NYC printed -37.2%/yr, yet its actual Q4 on-chain average was +3.9%/yr. Shorts earned +37.7 bps on Oct 23 to Nov 20 and +110.2 bps on Nov 21 to Dec 8, lifting 6 of 7 NYC trades. Chicago did the opposite: December 30 printed +7.0%/yr, while actual Q4 funding averaged -13.5%/yr, costing shorts 178.2 bps and cutting Chicago's Regime 3 return from +300.7 bps down to +122.5 bps.
2. Realized funding lifted the typical trade while punishing the one runaway short. Because Parcl V4's base rate is +7.0%/yr (longs pay shorts) and 13 of 18 trades were Short Parcl / Long Polymarket, positive carry more than doubled Regime 3's median from +30.1 to +62.3 bps and raised win rate from 56% to 67% (on the 13 trades with 100% hourly coverage, median jumped from +13.8 to +47.7 bps, 69% win rate). Meanwhile, San Francisco's 79-day hold averaged -30.6%/yr across all 1,896 hours, costing shorts 661.3 bps. That flipped the 79-day trade from +406.1 bps ex-funding to -255.2 bps realized, pulling SF's two-trade average from +247.8 to -80.2 bps and bringing the portfolio mean down from +65.9 to +50.1 bps.

Hold time decides whether funding matters. On 3-to-6-day convergence trades, funding is tiny: NYC (Oct 8 to 11) breaks even at -87%/yr adverse funding, and Austin (Oct 4 to 7) at +248%/yr. On 30-to-80-day holds, funding drives the outcome (San Francisco broke even at -19%/yr; Chicago at -14%/yr).

### City hedge-cost tiers and entry thresholds

On December 30 live Parcl V4 books ($500 round-trip walk plus 20 bps Tier-0 taker fee), the eight markets split into two liquidity tiers. Tight books sit at 21 to 67 bps RT (USA, Chicago, Austin, Miami), while wide books sit at 99 to 105 bps RT (San Francisco, NYC, Los Angeles, Washington DC; exact per-city RT values are shown in Chart 3).

![How realized on-chain funding reshapes per-city edge](./charts/03-city-edge-matrix.png)

| Entry threshold | Trades (n) | Median hold | R1 funding-adj (mean / med) | R3 ex-fund (mean / med) | R3 funding-adj (mean / med, WR) | R4 funding-adj (mean / med) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| `>= 50 bps` | 18 | 9d | -64.9 / -49.7 bps | +65.9 / +30.1 bps | +50.1 / +62.3 bps (67%) | +130.0 / +124.7 bps |
| `>= 75 bps` | 16 | 13d | -51.8 / -21.6 bps | +79.7 / +59.7 bps | +60.7 / +96.2 bps (69%) | +137.8 / +163.4 bps |
| `>= 100 bps` | 12 | 15d | -12.4 / +4.0 bps | +126.6 / +84.1 bps | +97.2 / +108.9 bps (83%) | +176.4 / +194.6 bps |
| `>= 125 bps` | 10 | 22d | +1.3 / +6.9 bps | +160.6 / +94.6 bps | +116.7 / +122.7 bps (90%) | +197.4 / +219.3 bps |

Keep sample size in mind: this is one bearish quarter where 7 of 8 cities fell, NYC is 7 of 18 trades (39%), and four cities have `n = 1`.

### Why Parcl V4 leverage drives return on equity

Polymarket takes 100% upfront USDC with no margin leverage, yet its narrow 3.8% to 14.6% bracket grids create ~17x built-in share leverage ($\kappa \approx 5.8\%$). That makes Polymarket the smaller capital bucket (~$580 per $10,000 of home-index exposure), so Parcl V4's margin leverage (up to 10x Tier-0 initial margin under $500k notional, 5% maintenance margin) determines overall ROE:

| Parcl V4 leverage | Mean equity / $1 linear | Mean ROE mult | R3 ex-fund ROE / trade (mean / med) | R3 funding-adj ROE / trade (mean / med) |
| :--- | ---: | ---: | ---: | ---: |
| 1x unlevered baseline | 1.058x | 0.95x | +0.63% / +0.28% | +0.48% / +0.59% |
| 5x operational (20% buffer) | 0.258x | 3.9x | +2.67% / +1.08% | +2.01% / +2.43% |
| 10x Tier-0 max IM (10% IM) | 0.158x | 6.3x | +4.47% / +1.72% | +3.38% / +4.03% |

*(Per-trade ROE uses each trade's actual $\kappa_i$ via $\text{R3}_i / (\text{margin} + \kappa_i)$; column 2 shows portfolio average equity at $\bar{\kappa} = 5.8\%$.)*

The practical limit is separate margin accounts. Polymarket (Polygon) and Parcl V4 do not share margin. At 10x on Parcl V4 (10% IM, 5% MM), a ~5% move against the perp liquidates your Parcl hedge even while your Polymarket shares are in the money, because Polymarket cash stays locked until you exit or settle. Running 3x to 5x leverage on Parcl V4 (2.6x to 3.9x combined ROE multiplier) leaves room for price swings while still multiplying returns ~4x over unlevered spot.

### Why big desks aren't running this yet

Steady-state Weeks 2 through 13 raw YES sums averaged 101.8% across the eight markets (median 101.3%; 99.0% in Miami to 105.2% in San Francisco), which fits wide passive quoting on thin books. The real bottleneck is market size.

Total Q4 Polymarket volume across all eight housing markets was $837k ($73k to $154k per city, roughly $1,160 per city per day, with $0 to $2,125 in recent 24-hour volume). On Parcl V4, resting two-sided book depth is ~$18k to $20k per city (~$156k across all eight markets). Because of the 17x share leverage, quoting $1,000 of Polymarket bracket risk requires $10,000 to $17,000 of Parcl V4 hedge notional, running straight into current resting depth.

The simulated Q4 dollar P&L makes the capacity limit concrete. At $500 linear notional per trade across all 18 signals (~$129 average equity per trade at 5x Parcl leverage plus Polymarket shares, or ~$903 peak concurrent equity across 7 open cities), the entire 90-day quarter produced:
- Regime 1 (cross-venue taker): -$58.38 funding-adjusted (-$44.21 ex-funding).
- Regime 3 (Polymarket maker + Parcl taker hedge): +$45.12 funding-adjusted (+$59.29 ex-funding), or ~+5.0% on $903 peak concurrent equity before adverse selection.
- Regime 4 (dual maker upper bound): +$117.00 funding-adjusted (+$131.17 ex-funding), or ~+13.0% on $903 peak concurrent equity.

Even if those exact trades scaled linearly to $5,000 per city without extra slippage, the entire quarter would have produced ~$451 in Regime 3 and ~$1,170 in Regime 4. Percentage returns on equity are real, while absolute dollar capacity stays firmly in solo-bot territory ($500 to $5,000 per city) until liquidity grows.

---

## 4. What a trader or bot needs to run this live

Running a live passive housing quoter across Polymarket and Parcl V4 comes down to four practical rules.

### 1. Mint complete sets on `negRisk` to quote both sides
You cannot naked-short YES shares on Polymarket. Quoting asks across seven brackets by posting NO bids locks $(1 - p_i)$ per bracket, tying up roughly $6.00 of USDC per $1 share across all seven outcomes. Using Polymarket's `negRisk` CTF adapter to mint one complete set of all seven YES shares for $1.00 starts you delta-neutral and lets you rest 0%-fee asks across all seven brackets at once, cutting required Polymarket capital by 6x.

### 2. Hedge net portfolio delta on Parcl V4 and unwind near the outer strikes
Price the full bracket strip off the live Parcl Labs index, Parcl V4 mark price, and expected funding to settlement, quote 0%-fee bids and asks across all middle brackets, and hedge only your net portfolio delta $\Delta_{\text{net}} = \sum_i q_i \cdot (\partial p_i / \partial S_t)$ (scaled by $M$ into Parcl V4 sqft) via `POST /v1/tx` (`PlaceOrder` / `ModifyOrder`, resting `post_only: true` on small drift and crossing only when delta breaches risk limits). Two boundary guardrails matter:
- Near expiry, widen quotes near bracket strikes, cap per-bracket share inventory for a single-day jump across a strike, and switch to reduce-only when spot sits close to a boundary.
- Near the outer strikes ($K_{\min}$ or $K_{\max}$), once an open edge bucket climbs toward 100%, its delta drops toward zero. Unwind the Parcl V4 hedge before the grid saturates so you are never left unhedged on Parcl V4.

### 3. Pull or widen quotes around the 7:50 AM ET daily index print
Parcl Labs publishes one daily index print around 7:50 AM ET (12:50 UTC EST / 11:50 UTC EDT). Between prints, the index is flat for 24 hours while Parcl V4 mark price (`impact_mid`) and Polymarket trade continuously. Pull or widen resting quotes ahead of 7:50 AM ET to avoid getting picked off on the daily update, and keep Parcl V4 limit orders inside the protocol's `±10%` price bands around the index.

### 4. Screen for funding carry, tick size, USDC yield, and contract specs
Check expected net carry (`gross_basis - hedge_cost - expected_funding`) on every multi-week trade, and size down when funding runs against your Parcl leg (as in San Francisco's -30.6%/yr 79-day hold). Remember Polymarket's `0.01` tick is 100 bps of payout (a 1,000 bps minimum spread on a $0.10 share). At 6% USDC yield, holding a 20% Parcl V4 margin buffer plus 5.8% Polymarket capital costs ~38 bps over a full 90-day hold (~6 bps on a 14-day turn). Finally, verify exact city-vs-metro `parcl_id` definitions and hardcoded `sqftMultiplier` $M$ in every Polymarket event description before linking a market (older June and September NYC and DC events used different city-vs-metro feeds; our analyzer flags >15% gaps automatically).

---

## Backtest limitations

Five simplifications sit inside the Q4 replay:
- Parcl V4 fills are simulated at the daily Parcl Labs index (`oraclePrice` on Parcl V4), omitting historical mark-to-index execution basis. On-chain hourly funding covers 81.8% of trade-hours (100% on 13 of 18 trades), while pre-OI October hours in Chicago, LA, and DC have no recorded funding events and unobserved early-October book depth (left at 0 bps in the primary column and checked separately at the +7.0%/yr base rate).
- Orderbook depth (`parclBookSpreadSlipBps` and `polyImpliedShiftBps`) comes from December 30 live L2 books applied across Q4 because public APIs do not archive historical L2 depth.
- Polymarket hourly prints allow a 72-hour causal lookback (`lookupPriceAtOrBefore` at `<=` the daily Parcl Labs index timestamp), though the 92% to 112% probability-sum gate removes days with missing major brackets.
- Trades exit on the first valid uncensored day with `|div| <= 25 bps` or a sign flip (non-overlapping per event), holding to December 30 if no valid exit occurs.
- Passive maker regimes (Regimes 3 and 4) assume 100% fill rates on entry and exit with zero adverse selection. Live returns sit strictly below those curves.

---

## Bottom line

Binary housing brackets are strips of digital options. Just like index options on CME or crypto options on Deribit, tight pricing depends on a continuous linear hedge underneath.

Closing 100 to 360 bps housing gaps takes progress on both sides. Fixed 90-day binary grids go stale whenever a city moves more than 4% in a quarter (40.9% of city-days in Q4) and need rolling or re-centered strikes to stay tradeable. Underneath them, hedging requires deep, tight perpetual books, already workable on four of Parcl V4's eight housing markets (21 to 67 bps RT) and still thin on the other four (99 to 105 bps RT). Until volume and book depth grow on both venues, this stays a solo-quant passive quoting niche.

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
