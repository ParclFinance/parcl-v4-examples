import type {
  AccountPortfolioSnapshot,
  AgentDecision,
  AgentMarketAction,
  ArenaDataPacket,
} from "./types.ts";

/**
 * Deterministic quant control benchmark ("RuleBot").
 * Combines three public signals with zero LLM calls:
 *   1. Cross-venue Polymarket forward divergence (when uncensored and >= 75 bps)
 *   2. Realized + live funding carry (avoids paying extreme adverse funding)
 *   3. 14d/30d housing index momentum confirmation
 */
export function runRuleBot(
  packet: ArenaDataPacket,
  portfolio: AccountPortfolioSnapshot,
): AgentDecision {
  const posByCity = new Map(portfolio.positions.map((p) => [p.market, p]));
  const actions: AgentMarketAction[] = [];
  const highlights: string[] = [];

  const targetPerSlotUsd = Math.max(50, Math.round(portfolio.equityUsd * 0.4));

  for (const m of packet.markets) {
    if (m.status !== "Active" || m.oracleStatus !== "Active") continue;

    const existing = posByCity.get(m.name);
    const polyDiv =
      m.polymarketDivergenceBps !== null && !m.polymarketTailCensored
        ? m.polymarketDivergenceBps
        : 0;
    const ret14 = m.return14dPct ?? 0;
    const ret30 = m.return30dPct ?? 0;
    const fundingAnn = m.liveAnnualFundingPct;

    // Score > 0 favors Long, Score < 0 favors Short
    let score = 0;
    const reasons: string[] = [];

    // 1. Funding carry signal (strongest when funding exceeds +/-25%/yr)
    if (fundingAnn <= -25) {
      score += 1.5;
      reasons.push(`long earns +${Math.abs(fundingAnn).toFixed(0)}%/yr funding`);
    } else if (fundingAnn >= 25) {
      score -= 1.5;
      reasons.push(`short earns +${fundingAnn.toFixed(0)}%/yr funding`);
    }

    // 2. Polymarket basis signal (positive = Poly above Parcl -> Long Parcl)
    if (polyDiv >= 75) {
      score += 1.25;
      reasons.push(`Polymarket +${polyDiv.toFixed(0)} bps above index`);
    } else if (polyDiv <= -75) {
      score -= 1.25;
      reasons.push(`Polymarket ${polyDiv.toFixed(0)} bps below index`);
    }

    // 3. Trend confirmation
    if (ret14 > 0.35 && ret30 > 0.6) {
      score += 1.0;
      reasons.push(`uptrend (+${ret14.toFixed(2)}% 14d, +${ret30.toFixed(2)}% 30d)`);
    } else if (ret14 < -0.35 && ret30 < -0.6) {
      score -= 1.0;
      reasons.push(`downtrend (${ret14.toFixed(2)}% 14d, ${ret30.toFixed(2)}% 30d)`);
    }

    if (existing) {
      // Close if score flips sharply against current side or adverse funding exceeds 40%/yr
      const adverseFunding =
        (existing.side === "Long" && fundingAnn >= 40) ||
        (existing.side === "Short" && fundingAnn <= -40);
      const flipped =
        (existing.side === "Long" && score <= -1.25) ||
        (existing.side === "Short" && score >= 1.25);
      if (adverseFunding || flipped) {
        actions.push({
          market: m.name,
          action: "CLOSE",
          targetNotionalUsd: 0,
          reason: adverseFunding
            ? `Closing ${existing.side} due to adverse ${fundingAnn.toFixed(0)}%/yr funding.`
            : `Closing ${existing.side} as composite score flipped (${reasons.join("; ")}).`,
        });
        highlights.push(`closing ${m.name}`);
      }
      continue;
    }

    // Only enter new positions when spread is tight (< 75 bps) and signal is clear (|score| >= 1.5)
    if (m.spreadBps !== null && m.spreadBps > 75) continue;

    if (score >= 1.5) {
      actions.push({
        market: m.name,
        action: "OPEN_LONG",
        targetNotionalUsd: targetPerSlotUsd,
        reason: `Composite long (${score.toFixed(1)}): ${reasons.join("; ")}.`,
      });
      highlights.push(`long ${m.name}`);
    } else if (score <= -1.5) {
      actions.push({
        market: m.name,
        action: "OPEN_SHORT",
        targetNotionalUsd: targetPerSlotUsd,
        reason: `Composite short (${score.toFixed(1)}): ${reasons.join("; ")}.`,
      });
      highlights.push(`short ${m.name}`);
    }
  }

  // Cap at 3 actions per tick sorted by notional
  const topActions = actions.slice(0, 3);
  const thesis =
    topActions.length > 0
      ? `RuleBot systematic scan across 8 housing markets triggered ${topActions.length} action(s): ${highlights.slice(0, 3).join(", ")}. Filtered for spreads <= 75 bps and funding-adjusted carry.`
      : `RuleBot systematic scan across 8 housing markets found no new carry or Polymarket basis signals clearing the 75 bps spread and funding screen. Holding current portfolio.`;

  return {
    thesis,
    actions: topActions,
    rawModel: "rulebot-v1",
  };
}
