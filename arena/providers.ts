import type {
  AccountPortfolioSnapshot,
  AgentDecision,
  AgentMarketAction,
  ArenaDataPacket,
  ArenaRiskLimits,
  CompetitorConfig,
  DecisionActionType,
} from "./types.ts";

const VALID_ACTIONS = new Set<DecisionActionType>([
  "OPEN_LONG",
  "OPEN_SHORT",
  "CLOSE",
  "HOLD",
]);

export function buildArenaSystemPrompt(limits: ArenaRiskLimits): string {
  return [
    "You are an autonomous portfolio manager competing in the Parcl V4 AI Housing Arena.",
    "You trade ONLY the 8 U.S. real estate perpetual markets on Parcl V4: USA, NYC, Chicago, LosAngeles, Miami, Austin, WashingtonDC, SanFrancisco.",
    "Each market tracks a daily Parcl Labs $/sqft index (published around 7:50 AM ET) with hourly funding rates (positive = longs pay shorts, negative = shorts pay longs).",
    `Hard risk limits enforced by the exchange harness: max gross leverage ${limits.maxGrossLeverage}x, max ${Math.round(limits.maxMarketNotionalPct * 100)}% of equity (or $${limits.maxMarketNotionalUsd}) per city, min trade $${limits.minTradeUsd}, max spread ${limits.maxSpreadBps} bps.`,
    "To reverse an existing position, send CLOSE on this tick first.",
    "Consider index momentum, funding carry (high negative funding pays longs; high positive funding pays shorts), Polymarket forward divergence, book spread cost, and the 30-year U.S. mortgage rate.",
    "Respond with STRICT valid JSON only (no markdown fences, no commentary outside JSON) matching this schema:",
    '{"thesis":"2-3 concise sentences explaining your current U.S. housing view and positioning.","actions":[{"market":"Miami","action":"OPEN_SHORT","targetNotionalUsd":250,"reason":"1 concise sentence"}]}',
    "If no trade has positive expected value after spread and funding, return an empty actions array and explain why in thesis.",
  ].join("\n");
}

export function buildArenaUserPrompt(
  packet: ArenaDataPacket,
  portfolio: AccountPortfolioSnapshot,
): string {
  const payload = {
    timestampIso: packet.timestampIso,
    macro: packet.macro,
    yourPortfolio: {
      equityUsd: Number(portfolio.equityUsd.toFixed(2)),
      availableCollateralUsd: Number(portfolio.availableCollateralUsd.toFixed(2)),
      grossLeverage: Number(portfolio.grossLeverage.toFixed(2)),
      positions: portfolio.positions.map((p) => ({
        market: p.market,
        side: p.side,
        notionalUsd: Number(p.notionalUsd.toFixed(2)),
        entryPriceUsd: Number(p.entryPriceUsd.toFixed(2)),
        markPriceUsd: Number(p.markPriceUsd.toFixed(2)),
        unrealizedPnlUsd: Number(p.unrealizedPnlUsd.toFixed(2)),
      })),
    },
    housingMarkets: packet.markets.map((m) => ({
      market: m.name,
      indexPriceUsd: Number(m.indexPriceUsd.toFixed(2)),
      markPriceUsd: Number(m.markPriceUsd.toFixed(2)),
      spreadBps: m.spreadBps !== null ? Number(m.spreadBps.toFixed(1)) : null,
      liveAnnualFundingPct: Number(m.liveAnnualFundingPct.toFixed(1)),
      realized7dAnnualFundingPct:
        m.realized7dAnnualFundingPct !== null
          ? Number(m.realized7dAnnualFundingPct.toFixed(1))
          : null,
      return7dPct: m.return7dPct !== null ? Number(m.return7dPct.toFixed(2)) : null,
      return14dPct: m.return14dPct !== null ? Number(m.return14dPct.toFixed(2)) : null,
      return30dPct: m.return30dPct !== null ? Number(m.return30dPct.toFixed(2)) : null,
      return90dPct: m.return90dPct !== null ? Number(m.return90dPct.toFixed(2)) : null,
      polymarketDivergenceBps:
        m.polymarketDivergenceBps !== null && !m.polymarketTailCensored
          ? Number(m.polymarketDivergenceBps.toFixed(0))
          : null,
      openInterestUsd: Number(m.openInterestUsd.toFixed(0)),
    })),
  };
  return `Live Parcl V4 housing snapshot:\n${JSON.stringify(payload, null, 2)}\n\nOutput your JSON decision now.`;
}

/**
 * Extract and validate strict AgentDecision JSON from raw LLM text output.
 */
export function parseAgentDecisionJson(rawText: string, modelName?: string): AgentDecision {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const startIdx = cleaned.indexOf("{");
  const endIdx = cleaned.lastIndexOf("}");
  if (startIdx === -1 || endIdx <= startIdx) {
    throw new Error(`Model ${modelName ?? "unknown"} returned non-JSON output`);
  }

  const parsed = JSON.parse(cleaned.slice(startIdx, endIdx + 1)) as {
    thesis?: unknown;
    actions?: unknown;
  };

  const thesis =
    typeof parsed.thesis === "string" && parsed.thesis.trim()
      ? parsed.thesis.trim().slice(0, 600)
      : "No thesis provided.";

  const rawActions = Array.isArray(parsed.actions) ? parsed.actions : [];
  const actions: AgentMarketAction[] = [];

  for (const item of rawActions) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const market = typeof rec.market === "string" ? rec.market.trim() : "";
    const action = typeof rec.action === "string" ? rec.action.trim().toUpperCase() : "";
    if (!market || !VALID_ACTIONS.has(action as DecisionActionType)) continue;
    const targetNotionalUsd = Number(rec.targetNotionalUsd ?? 0);
    const reason =
      typeof rec.reason === "string" && rec.reason.trim()
        ? rec.reason.trim().slice(0, 240)
        : "Model decision.";
    actions.push({
      market,
      action: action as DecisionActionType,
      targetNotionalUsd: Number.isFinite(targetNotionalUsd) ? Math.max(0, targetNotionalUsd) : 0,
      reason,
    });
  }

  return { thesis, actions, rawModel: modelName };
}

async function postJson(
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  timeoutMs = 45_000,
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}: ${text.slice(0, 300)}`);
    }
    return JSON.parse(text) as Record<string, unknown>;
  } finally {
    clearTimeout(timer);
  }
}

export async function callLlmCompetitor(params: {
  competitor: CompetitorConfig;
  packet: ArenaDataPacket;
  portfolio: AccountPortfolioSnapshot;
  limits: ArenaRiskLimits;
  env?: NodeJS.ProcessEnv;
}): Promise<AgentDecision> {
  const { competitor, packet, portfolio, limits } = params;
  const env = params.env ?? process.env;
  const apiKey = competitor.apiKeyEnv ? env[competitor.apiKeyEnv]?.trim() : undefined;
  if (!apiKey) {
    throw new Error(
      `Missing API key env ${competitor.apiKeyEnv ?? "(unset)"} for ${competitor.name}`,
    );
  }

  const systemPrompt = buildArenaSystemPrompt(limits);
  const userPrompt = buildArenaUserPrompt(packet, portfolio);

  if (competitor.kind === "claude") {
    const data = await postJson(
      "https://api.anthropic.com/v1/messages",
      {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      {
        model: competitor.model,
        max_tokens: 900,
        temperature: 0.2,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
      },
    );
    const blocks = Array.isArray(data.content) ? data.content : [];
    const text = blocks
      .map((b) => (b && typeof b === "object" && "text" in b ? String((b as { text: unknown }).text) : ""))
      .join("\n");
    return parseAgentDecisionJson(text, competitor.model);
  }

  if (competitor.kind === "gemini") {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(competitor.model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const data = await postJson(
      url,
      {},
      {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: "application/json",
        },
      },
    );
    const candidates = Array.isArray(data.candidates) ? data.candidates : [];
    const first = candidates[0] as { content?: { parts?: Array<{ text?: string }> } } | undefined;
    const text = (first?.content?.parts ?? []).map((p) => p.text ?? "").join("\n");
    return parseAgentDecisionJson(text, competitor.model);
  }

  // OpenAI GPT and xAI Grok both implement the OpenAI Chat Completions schema
  const baseUrl =
    competitor.kind === "grok"
      ? "https://api.x.ai/v1/chat/completions"
      : "https://api.openai.com/v1/chat/completions";
  const data = await postJson(
    baseUrl,
    { Authorization: `Bearer ${apiKey}` },
    {
      model: competitor.model,
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    },
  );
  const choices = Array.isArray(data.choices) ? data.choices : [];
  const first = choices[0] as { message?: { content?: string } } | undefined;
  return parseAgentDecisionJson(first?.message?.content ?? "", competitor.model);
}

/**
 * Deterministic mock decisions for zero-cost dry-run testing & UI verification.
 * Uses real live market snapshots so every reasoning note reflects live mainnet data.
 */
export function buildMockLlmDecision(
  competitor: CompetitorConfig,
  packet: ArenaDataPacket,
  portfolio: AccountPortfolioSnapshot,
): AgentDecision {
  const bySpread = [...packet.markets].filter((m) => (m.spreadBps ?? 999) <= 120);
  const highestFund = [...bySpread].sort((a, b) => b.liveAnnualFundingPct - a.liveAnnualFundingPct)[0];
  const lowestFund = [...bySpread].sort((a, b) => a.liveAnnualFundingPct - b.liveAnnualFundingPct)[0];
  const strongest30d = [...bySpread].sort((a, b) => (b.return30dPct ?? -99) - (a.return30dPct ?? -99))[0];
  const weakest30d = [...bySpread].sort((a, b) => (a.return30dPct ?? 99) - (b.return30dPct ?? 99))[0];
  const size = Math.max(50, Math.round(portfolio.equityUsd * 0.45));

  if (competitor.kind === "claude") {
    const actions: AgentMarketAction[] = [];
    if (strongest30d) {
      actions.push({
        market: strongest30d.name,
        action: "OPEN_LONG",
        targetNotionalUsd: size,
        reason: `Relative 30d strength (${(strongest30d.return30dPct ?? 0).toFixed(2)}%) with ${(strongest30d.spreadBps ?? 0).toFixed(1)} bps top spread.`,
      });
    }
    if (weakest30d && weakest30d.name !== strongest30d?.name) {
      actions.push({
        market: weakest30d.name,
        action: "OPEN_SHORT",
        targetNotionalUsd: Math.round(size * 0.8),
        reason: `Weakest 30d trajectory (${(weakest30d.return30dPct ?? 0).toFixed(2)}%) hedges national housing beta.`,
      });
    }
    return {
      thesis: `Running a regional dispersion pair across U.S. housing: favoring ${strongest30d?.name ?? "Miami"} over ${weakest30d?.name ?? "SanFrancisco"} while monitoring ${packet.macro.mortgage30yPct ? `${packet.macro.mortgage30yPct.toFixed(2)}% 30Y mortgage rates` : "funding spreads"}.`,
      actions,
      rawModel: `${competitor.model} (mock)`,
    };
  }

  if (competitor.kind === "gpt") {
    const actions: AgentMarketAction[] = [];
    if (highestFund && highestFund.liveAnnualFundingPct > 15) {
      actions.push({
        market: highestFund.name,
        action: "OPEN_SHORT",
        targetNotionalUsd: size,
        reason: `Collecting +${highestFund.liveAnnualFundingPct.toFixed(1)}%/yr positive funding on tight ${(highestFund.spreadBps ?? 0).toFixed(1)} bps book.`,
      });
    }
    return {
      thesis: `Targeting positive carry on Parcl V4 housing perps where longs overpay funding. ${highestFund ? `${highestFund.name} currently prints ${highestFund.liveAnnualFundingPct.toFixed(1)}%/yr annualized.` : "Holding cash until funding diverges."}`,
      actions,
      rawModel: `${competitor.model} (mock)`,
    };
  }

  if (competitor.kind === "gemini") {
    const actions: AgentMarketAction[] = [];
    if (lowestFund && lowestFund.liveAnnualFundingPct < -10) {
      actions.push({
        market: lowestFund.name,
        action: "OPEN_LONG",
        targetNotionalUsd: size,
        reason: `Contrarian carry long earning +${Math.abs(lowestFund.liveAnnualFundingPct).toFixed(1)}%/yr from deeply negative funding.`,
      });
    }
    return {
      thesis: `Fade crowded short positioning where negative funding compensates for spot drift. ${lowestFund ? `${lowestFund.name} shorts currently pay ${Math.abs(lowestFund.liveAnnualFundingPct).toFixed(1)}%/yr.` : "Waiting for wider dislocation."}`,
      actions,
      rawModel: `${competitor.model} (mock)`,
    };
  }

  // Grok
  const usa = packet.markets.find((m) => m.name === "USA");
  const actions: AgentMarketAction[] = usa
    ? [
        {
          market: "USA",
          action: (usa.return30dPct ?? 0) >= 0 ? "OPEN_LONG" : "OPEN_SHORT",
          targetNotionalUsd: Math.round(size * 1.1),
          reason: `Tightest national liquidity (${(usa.spreadBps ?? 0).toFixed(1)} bps spread) expressing macro housing view.`,
        },
      ]
    : [];
  return {
    thesis: `Concentrating risk in the tightest U.S. national index book (USA) to minimize execution drag while riding the 30-day macro housing trend.`,
    actions,
    rawModel: `${competitor.model} (mock)`,
  };
}
