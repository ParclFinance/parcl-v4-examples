import crypto from "node:crypto";

// ---------------------------------------------------------------------------
// Protocol Scales & Environments (from https://docs.v4.parcl.co)
// ---------------------------------------------------------------------------

export const PRICE_SCALE = 100_000_000n; // 1e8 (PRICE_EXPO = -8)
export const SIZE_SCALE = 1_000_000n; // 1e6 (SIZE_EXPO = -6)
export const USDC_SCALE = 1_000_000n; // 1e6
export const FUNDING_SCALE = 1_000_000_000; // 1e9 (1 bp/hr = 100_000)

export const ENVIRONMENTS = {
  devnet: {
    chainId: "parcl-v4:devnet:chain-2",
    validatorUrl: "https://v4-api.dev.parcllabs.com",
    restUrl: "https://v4-rest-api.dev.parcllabs.com",
    wsUrl: "wss://v4-api.dev.parcllabs.com/v1/ws",
  },
  mainnet: {
    chainId: "parcl-v4:mainnet:chain-1",
    validatorUrl: "https://validator.v4.parcl.co",
    restUrl: "https://api.v4.parcl.co",
    wsUrl: "wss://validator.v4.parcl.co/v1/ws",
  },
} as const;

export type EnvironmentName = keyof typeof ENVIRONMENTS;
export type OrderSide = "Long" | "Short";
export type OrderType = "Limit" | "Market" | "StopLimit" | "StopMarket";
export type TimeInForce = "GTC" | "IOC" | "FOK";

// ---------------------------------------------------------------------------
// Validator & REST API Types
// ---------------------------------------------------------------------------

export interface MarginTier {
  notionalFloor: string;
  maxLeverage: number;
  maintenanceMarginRatioBps: number;
  maintenanceDeduction: string;
}

export interface Market {
  marketId: number;
  name: string;
  status: string;
  markPrice: string;
  bestBid: string | null;
  bestAsk: string | null;
  oraclePrice: string;
  oracleStatus: string;
  fundingRate: string; // hourly estimate in 1e-9 units (1 bp = 100_000)
  openInterestLong: string;
  openInterestShort: string;
  maxOpenInterest: string;
  initialMarginRatioBps: number;
  maintenanceMarginRatioBps: number;
  tickSize: string;
  assetClass: string;
  priceBandBps: number;
  isolatedOnly: boolean;
  marginTiers: MarginTier[];
  lastOracleTimestamp?: number;
  oracleValidUntil?: number;
  fundingIntervalSecs?: number;
  maxFundingRateBps?: number;
}

export interface OracleHistoryPoint {
  time: number; // Unix seconds
  price: string; // 8-decimal integer string
}

export interface FundingHistoryPoint {
  marketId: number;
  timestamp: number; // Unix ms
  fundingRate: string; // hourly rate in 1e-9 units (1 bp/hr = 100_000)
  fundingRateDecimal: string;
}

export interface OracleHistoryResponse {
  chainId: string;
  marketId: number;
  source: string;
  priceFeedTypeId: number;
  prices: OracleHistoryPoint[];
}

export interface OrderbookLevel {
  price: string;
  size: string;
  orderCount: number;
}

export interface OrderbookResponse {
  marketId: number;
  bids: OrderbookLevel[];
  asks: OrderbookLevel[];
}

export interface Position {
  marketId: number;
  side: OrderSide;
  size: string;
  entryPrice: string;
  unrealizedPnl: string;
  margin_mode?: "Cross" | "Isolated";
  leverage?: number;
  isolated_margin?: string;
}

export interface RawOpenOrder {
  orderId?: number;
  order_id?: number;
  marketId?: number;
  market_id?: number;
  side: OrderSide;
  price: string | number;
  size: string | number;
  remainingSize?: string | number;
  remaining_size?: string | number;
  reduceOnly?: boolean;
  reduce_only?: boolean;
  postOnly?: boolean;
  post_only?: boolean;
}

export interface OpenOrder {
  orderId: number;
  marketId: number;
  side: OrderSide;
  priceRaw: bigint;
  sizeRaw: bigint;
  reduceOnly: boolean;
  postOnly: boolean;
}

export interface AccountState {
  accountId: number;
  collateral: string;
  availableCollateral: string;
  positions: Position[];
  openOrders: RawOpenOrder[];
}

export interface NodeInfo {
  chain_id: string;
  block_height?: number;
  block_timestamp?: number;
  protocol_version?: string | number;
  capabilities?: {
    accountScopedCancelAll?: boolean;
    [key: string]: boolean | undefined;
  };
}

// ---------------------------------------------------------------------------
// TxExecutionResponse & Event Types
// ---------------------------------------------------------------------------

export interface OrderPlacedEvent {
  order_id: number;
  account_id: number;
  market_id: number;
  side: OrderSide;
  price: bigint;
  size: bigint;
}

export interface FillEvent {
  market_id: number;
  price: bigint;
  size: bigint;
  taker_order_id: number;
  maker_order_id: number;
  taker_account_id: number;
  maker_account_id: number;
  taker_side: OrderSide;
  taker_fee: bigint;
  maker_fee: bigint;
  taker_realized_pnl: bigint;
  maker_realized_pnl: bigint;
}

export interface OrderCanceledEvent {
  order_id: number;
  account_id: number;
  market_id: number;
  reason: string;
}

export interface TxExecutionResponse {
  finalized_height: string | null;
  status: "success" | "failed" | "timeout";
  hash: string;
  events: Array<Record<string, unknown>>;
  error?: string;
  error_code?: string;
  retry_after_ms?: number;
}

export interface ParsedTxEvents {
  status: "success" | "failed" | "timeout" | "unknown";
  finalizedHeight: string | null;
  hash: string | null;
  error: string | null;
  errorCode: string | null;
  retryAfterMs: number | null;
  orderPlaced: OrderPlacedEvent[];
  fills: FillEvent[];
  orderCanceled: OrderCanceledEvent[];
}

export interface TxSubmitResult {
  status: number;
  body: unknown;
  parsed: ParsedTxEvents;
}

// ---------------------------------------------------------------------------
// Fixed-Point & Market Helpers
// ---------------------------------------------------------------------------

export function priceToNumber(raw: string | bigint | number): number {
  return Number(BigInt(raw)) / Number(PRICE_SCALE);
}

export function sizeToNumber(raw: string | bigint | number): number {
  return Number(BigInt(raw)) / Number(SIZE_SCALE);
}

export function usdcToNumber(raw: string | bigint | number): number {
  return Number(BigInt(raw)) / Number(USDC_SCALE);
}

export function numberToPriceRaw(usd: number): bigint {
  return BigInt(Math.round(usd * Number(PRICE_SCALE)));
}

export function numberToSizeRaw(units: number): bigint {
  return BigInt(Math.round(units * Number(SIZE_SCALE)));
}

/**
 * Convert Parcl V4 hourly fundingRate (1e-9 units, 1 bp/hr = 100_000) to annualized %.
 */
export function fundingRateToAnnualPct(fundingRateRaw: string | bigint | number): number {
  const hourlyFraction = Number(BigInt(fundingRateRaw)) / FUNDING_SCALE;
  return hourlyFraction * 24 * 365 * 100;
}

/**
 * Compute top-of-book bid-ask spread in basis points.
 * Returns null if either side is empty or crossed.
 */
export function computeSpreadBps(market: Pick<Market, "bestBid" | "bestAsk">): number | null {
  if (!market.bestBid || !market.bestAsk) return null;
  const bid = priceToNumber(market.bestBid);
  const ask = priceToNumber(market.bestAsk);
  if (bid <= 0 || ask <= 0 || ask < bid) return null;
  const mid = (bid + ask) / 2;
  return ((ask - bid) / mid) * 10_000;
}

/**
 * Compute notional USD value for a given 6-decimal size and 8-decimal price.
 */
export function sizeRawToNotionalUsd(sizeRaw: bigint, priceRaw: bigint): number {
  return sizeToNumber(sizeRaw) * priceToNumber(priceRaw);
}

/**
 * Convert a target USD notional into 6-decimal contract size at an 8-decimal price:
 *   size_raw = round(notionalUsd * 1e6) * 1e8 / priceRaw
 */
export function notionalUsdToSizeRaw(notionalUsd: number, priceRaw: bigint): bigint {
  if (priceRaw <= 0n || notionalUsd <= 0) return 0n;
  const notionalUsdcRaw = BigInt(Math.round(notionalUsd * Number(USDC_SCALE)));
  return (notionalUsdcRaw * PRICE_SCALE) / priceRaw;
}

/**
 * Round a raw 8-decimal price to the market's tickSize.
 */
export function roundToTick(
  price: bigint,
  tickSize: bigint,
  direction: "down" | "up" | "nearest" = "nearest",
): bigint {
  if (tickSize <= 0n) return price;
  const rem = price % tickSize;
  if (rem === 0n) return price;
  if (direction === "down") return price - rem;
  if (direction === "up") return price + (tickSize - rem);
  return rem * 2n >= tickSize ? price + (tickSize - rem) : price - rem;
}

/**
 * Clamp a limit price inside the protocol price band: oracle +/- priceBandBps,
 * preserving tick alignment.
 */
export function clampToPriceBand(
  price: bigint,
  oraclePrice: bigint,
  priceBandBps: number,
  tickSize: bigint,
  direction: "down" | "up" | "nearest" = "nearest",
): bigint {
  const band = BigInt(priceBandBps);
  const minPrice = roundToTick(
    (oraclePrice * (10_000n - band)) / 10_000n,
    tickSize,
    "up",
  );
  const maxPrice = roundToTick(
    (oraclePrice * (10_000n + band)) / 10_000n,
    tickSize,
    "down",
  );
  const rounded = roundToTick(price, tickSize, direction);
  if (rounded < minPrice) return minPrice;
  if (rounded > maxPrice) return maxPrice;
  return rounded;
}

/**
 * Normalize camelCase / snake_case open orders returned by validator endpoints.
 */
export function normalizeOpenOrder(raw: RawOpenOrder): OpenOrder | null {
  const orderId = raw.orderId ?? raw.order_id;
  const marketId = raw.marketId ?? raw.market_id;
  if (typeof orderId !== "number" || typeof marketId !== "number") return null;
  const sizeVal = raw.remainingSize ?? raw.remaining_size ?? raw.size;
  return {
    orderId,
    marketId,
    side: raw.side,
    priceRaw: BigInt(raw.price),
    sizeRaw: BigInt(sizeVal),
    reduceOnly: Boolean(raw.reduceOnly ?? raw.reduce_only ?? false),
    postOnly: Boolean(raw.postOnly ?? raw.post_only ?? false),
  };
}

/**
 * Fail-closed market & oracle health guard.
 */
export function isMarketTradable(market: Pick<Market, "status" | "oracleStatus">): boolean {
  return market.status === "Active" && market.oracleStatus === "Active";
}

// ---------------------------------------------------------------------------
// Ed25519 Agent-Key Signer (Zero Dependencies via node:crypto)
// ---------------------------------------------------------------------------

// PKCS#8 DER prefix for a raw 32-byte Ed25519 private key seed (RFC 8410)
const ED25519_PKCS8_PREFIX = Buffer.from(
  "302e020100300506032b657004220420",
  "hex",
);

export class AgentKeySigner {
  private readonly privateKey: crypto.KeyObject;
  public readonly publicKeyBytes: Uint8Array;
  private lastNonce = 0;

  constructor(privateKeyHex: string) {
    const clean = privateKeyHex.trim().replace(/^0x/i, "");
    if (!/^[0-9a-f]{64}$/i.test(clean)) {
      throw new Error(
        "PARCL_AGENT_PRIVATE_KEY_HEX must be a 64-char hex string (32-byte Ed25519 seed)",
      );
    }
    const seed = Buffer.from(clean, "hex");
    const pkcs8Der = Buffer.concat([ED25519_PKCS8_PREFIX, seed]);
    this.privateKey = crypto.createPrivateKey({
      key: pkcs8Der,
      format: "der",
      type: "pkcs8",
    });
    const publicKey = crypto.createPublicKey(this.privateKey);
    const spkiDer = publicKey.export({ format: "der", type: "spki" });
    this.publicKeyBytes = new Uint8Array(spkiDer.subarray(spkiDer.length - 32));
  }

  public get publicKeyHex(): string {
    return Buffer.from(this.publicKeyBytes).toString("hex");
  }

  /**
   * Allocate a strictly monotonic millisecond nonce tied to wall clock.
   */
  public nextNonce(nowMs: number = Date.now()): number {
    this.lastNonce = nowMs > this.lastNonce ? nowMs : this.lastNonce + 1;
    return this.lastNonce;
  }

  /**
   * Build and sign the direct validator envelope for POST /v1/tx.
   * Signs the exact UTF-8 bytes of JSON.stringify([chainId, transaction, nonce, timestamp]).
   * Serializes `transaction` once so signed and submitted bytes are guaranteed byte-identical.
   */
  public signEnvelope(
    chainId: string,
    transaction: Record<string, unknown>,
    nowMs: number = Date.now(),
  ): {
    bodyJson: string;
    nonce: number;
    timestamp: number;
    signature: number[];
    signer: number[];
  } {
    const nonce = this.nextNonce(nowMs);
    const timestamp = Math.floor(nonce / 1000);
    const txJson = JSON.stringify(transaction);
    const messageStr = `[${JSON.stringify(chainId)},${txJson},${nonce},${timestamp}]`;
    const sigBuf = crypto.sign(
      null,
      Buffer.from(messageStr, "utf8"),
      this.privateKey,
    );
    const signer = Array.from(this.publicKeyBytes);
    const signature = Array.from(sigBuf);
    const bodyJson =
      `{"transaction":${txJson}` +
      `,"chain_id":${JSON.stringify(chainId)}` +
      `,"signer":${JSON.stringify(signer)}` +
      `,"signature":${JSON.stringify(signature)}` +
      `,"nonce":${nonce}` +
      `,"timestamp":${timestamp}}`;
    return { bodyJson, nonce, timestamp, signature, signer };
  }
}

// ---------------------------------------------------------------------------
// Transaction Builders (Exact Parcl V4 Spec)
// ---------------------------------------------------------------------------

export interface PlaceOrderParams {
  accountId: number;
  market: Pick<Market, "marketId" | "isolatedOnly" | "initialMarginRatioBps">;
  side: OrderSide;
  orderType: OrderType;
  priceRaw: bigint;
  sizeRaw: bigint;
  reduceOnly: boolean;
  postOnly: boolean;
  timeInForce: TimeInForce;
  triggerPriceRaw?: bigint | null;
  maxSlippageBps?: number;
  marginMode?: "Cross" | "Isolated";
  leverage?: number;
}

export function buildPlaceOrderTx(params: PlaceOrderParams): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    account_id: params.accountId,
    market_id: params.market.marketId,
    side: params.side,
    order_type: params.orderType,
    price: params.orderType === "Market" ? 0 : Number(params.priceRaw),
    size: Number(params.sizeRaw),
    trigger_price:
      params.triggerPriceRaw !== undefined && params.triggerPriceRaw !== null
        ? Number(params.triggerPriceRaw)
        : null,
    reduce_only: params.reduceOnly,
    post_only: params.postOnly,
    time_in_force: params.timeInForce,
    take_profit: null,
    stop_loss: null,
  };

  if (params.orderType === "Market" && params.maxSlippageBps !== undefined) {
    payload.max_slippage_bps = params.maxSlippageBps;
  }

  // Never send explicit `null` for defaulted non-null fields (`margin_mode`, `leverage`).
  if (params.market.isolatedOnly) {
    payload.margin_mode = "Isolated";
  } else if (params.marginMode !== undefined) {
    payload.margin_mode = params.marginMode;
  }

  if (params.leverage !== undefined && params.leverage > 0) {
    const maxMarketLev =
      params.market.initialMarginRatioBps > 0
        ? Math.floor(10_000 / params.market.initialMarginRatioBps)
        : params.leverage;
    payload.leverage = Math.min(params.leverage, maxMarketLev);
  }

  return { PlaceOrder: payload };
}

export function buildCancelOrderTx(orderId: number): Record<string, unknown> {
  return { CancelOrder: { order_id: orderId } };
}

export function buildCancelAllOrdersTx(
  accountId: number,
  marketId: number | null = null,
): Record<string, unknown> {
  if (!Number.isInteger(accountId) || accountId <= 0) {
    throw new Error("CancelAllOrders requires a positive integer account_id");
  }
  return {
    CancelAllOrders: {
      account_id: accountId,
      market_id: marketId,
    },
  };
}

export interface ModifyOrderParams {
  orderId: number;
  newPriceRaw?: bigint | null;
  newSizeRaw?: bigint | null;
  newReduceOnly?: boolean;
  newPostOnly?: boolean;
}

export function buildModifyOrderTx(params: ModifyOrderParams): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    order_id: params.orderId,
    new_price:
      params.newPriceRaw !== undefined && params.newPriceRaw !== null
        ? Number(params.newPriceRaw)
        : null,
    new_size:
      params.newSizeRaw !== undefined && params.newSizeRaw !== null
        ? Number(params.newSizeRaw)
        : null,
  };
  // Omit new_reduce_only and new_post_only when unchanged (required by protocol).
  if (params.newReduceOnly !== undefined) {
    payload.new_reduce_only = params.newReduceOnly;
  }
  if (params.newPostOnly !== undefined) {
    payload.new_post_only = params.newPostOnly;
  }
  return { ModifyOrder: payload };
}

// ---------------------------------------------------------------------------
// TxExecutionResponse Event Parser
// ---------------------------------------------------------------------------

function toBigIntSafe(v: unknown, fallback = 0n): bigint {
  if (typeof v === "bigint") return v;
  if (typeof v === "number" && Number.isFinite(v)) return BigInt(Math.trunc(v));
  if (typeof v === "string" && /^-?\d+$/.test(v.trim())) return BigInt(v.trim());
  return fallback;
}

function toNumberSafe(v: unknown, fallback = 0): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) {
    return Number(v);
  }
  return fallback;
}

/**
 * Parse the canonical Parcl V4 TxExecutionResponse returned by both
 * POST /v1/tx and POST /tx/sign-and-submit into typed events.
 */
export function parseTxEvents(body: unknown): ParsedTxEvents {
  const empty: ParsedTxEvents = {
    status: "unknown",
    finalizedHeight: null,
    hash: null,
    error: null,
    errorCode: null,
    retryAfterMs: null,
    orderPlaced: [],
    fills: [],
    orderCanceled: [],
  };

  if (!body || typeof body !== "object") {
    if (typeof body === "string" && body.trim()) {
      empty.error = body.trim();
    }
    return empty;
  }

  const obj = body as Record<string, unknown>;
  const rawStatus = obj.status;
  if (rawStatus === "success" || rawStatus === "failed" || rawStatus === "timeout") {
    empty.status = rawStatus;
  }
  if (typeof obj.finalized_height === "string") {
    empty.finalizedHeight = obj.finalized_height;
  } else if (typeof obj.finalized_height === "number") {
    empty.finalizedHeight = String(obj.finalized_height);
  }
  if (typeof obj.hash === "string") empty.hash = obj.hash;
  if (typeof obj.error === "string") empty.error = obj.error;
  if (typeof obj.error_code === "string") empty.errorCode = obj.error_code;
  if (typeof obj.retry_after_ms === "number") empty.retryAfterMs = obj.retry_after_ms;

  const events = Array.isArray(obj.events) ? obj.events : [];
  for (const item of events) {
    if (!item || typeof item !== "object") continue;
    const ev = item as Record<string, unknown>;

    if (ev.OrderPlaced && typeof ev.OrderPlaced === "object") {
      const p = ev.OrderPlaced as Record<string, unknown>;
      empty.orderPlaced.push({
        order_id: toNumberSafe(p.order_id),
        account_id: toNumberSafe(p.account_id),
        market_id: toNumberSafe(p.market_id),
        side: p.side === "Short" ? "Short" : "Long",
        price: toBigIntSafe(p.price),
        size: toBigIntSafe(p.size),
      });
    }

    if (ev.Fill && typeof ev.Fill === "object") {
      const f = ev.Fill as Record<string, unknown>;
      empty.fills.push({
        market_id: toNumberSafe(f.market_id),
        price: toBigIntSafe(f.price),
        size: toBigIntSafe(f.size),
        taker_order_id: toNumberSafe(f.taker_order_id),
        maker_order_id: toNumberSafe(f.maker_order_id),
        taker_account_id: toNumberSafe(f.taker_account_id),
        maker_account_id: toNumberSafe(f.maker_account_id),
        taker_side: f.taker_side === "Short" ? "Short" : "Long",
        taker_fee: toBigIntSafe(f.taker_fee),
        maker_fee: toBigIntSafe(f.maker_fee),
        taker_realized_pnl: toBigIntSafe(f.taker_realized_pnl),
        maker_realized_pnl: toBigIntSafe(f.maker_realized_pnl),
      });
    }

    if (ev.OrderCanceled && typeof ev.OrderCanceled === "object") {
      const c = ev.OrderCanceled as Record<string, unknown>;
      empty.orderCanceled.push({
        order_id: toNumberSafe(c.order_id),
        account_id: toNumberSafe(c.account_id),
        market_id: toNumberSafe(c.market_id),
        reason: typeof c.reason === "string" ? c.reason : "Unknown",
      });
    }
  }

  return empty;
}

// ---------------------------------------------------------------------------
// Zero-Dependency HTTP Client for Parcl V4 Validator & REST APIs
// ---------------------------------------------------------------------------

export interface AuthCredentials {
  signer?: AgentKeySigner | null;
  apiKey?: string | null;
}

export class ParclV4Client {
  public readonly env: EnvironmentName;
  public readonly chainId: string;
  public readonly validatorUrl: string;
  public readonly restUrl: string;
  public readonly wsUrl: string;

  constructor(opts: {
    env: EnvironmentName;
    validatorUrl?: string;
    restUrl?: string;
    wsUrl?: string;
  }) {
    const preset = ENVIRONMENTS[opts.env];
    this.env = opts.env;
    this.chainId = preset.chainId;
    this.validatorUrl = (opts.validatorUrl ?? preset.validatorUrl).replace(/\/$/, "");
    this.restUrl = (opts.restUrl ?? preset.restUrl).replace(/\/$/, "");
    this.wsUrl = (opts.wsUrl ?? preset.wsUrl).replace(/\/$/, "");
  }

  private async getJson<T>(url: string, headers?: Record<string, string>): Promise<T> {
    const res = await fetch(url, { headers });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`GET ${url} failed (${res.status}): ${text.slice(0, 300)}`);
    }
    return (await res.json()) as T;
  }

  public async verifyChainId(): Promise<NodeInfo> {
    const info = await this.getJson<NodeInfo>(`${this.validatorUrl}/v1/node/info`);
    if (info.chain_id !== this.chainId) {
      throw new Error(
        `Chain ID mismatch: expected "${this.chainId}", validator reported "${info.chain_id}"`,
      );
    }
    return info;
  }

  public async getMarkets(): Promise<Market[]> {
    return this.getJson<Market[]>(`${this.validatorUrl}/v1/markets`);
  }

  public async getMarket(marketId: number): Promise<Market> {
    return this.getJson<Market>(`${this.validatorUrl}/v1/markets/${marketId}`);
  }

  public async getOracleHistory(marketId: number): Promise<OracleHistoryResponse> {
    return this.getJson<OracleHistoryResponse>(
      `${this.validatorUrl}/v1/oracle/${marketId}/history`,
    );
  }

  public async getFundingHistory(
    marketId: number,
    opts?: { startTime?: number; endTime?: number; limit?: number },
  ): Promise<FundingHistoryPoint[]> {
    const params = new URLSearchParams();
    if (opts?.startTime !== undefined) params.set("startTime", String(Math.floor(opts.startTime)));
    if (opts?.endTime !== undefined) params.set("endTime", String(Math.floor(opts.endTime)));
    if (opts?.limit !== undefined) params.set("limit", String(Math.floor(opts.limit)));
    const qs = params.toString();
    const url = `${this.restUrl}/v1/markets/${marketId}/funding-history${qs ? `?${qs}` : ""}`;
    return this.getJson<FundingHistoryPoint[]>(url);
  }

  /**
   * Fetch all hourly FundingApplied events for a market in [startTimeMs, endTimeMs]
   * by paging forward in chunks of 2,500 hours (~104 days per page).
   */
  public async getFundingHistoryRange(
    marketId: number,
    startTimeMs: number,
    endTimeMs: number,
    maxPages = 20,
  ): Promise<FundingHistoryPoint[]> {
    if (endTimeMs < startTimeMs) return [];
    const byTs = new Map<number, FundingHistoryPoint>();
    let cursor = Math.floor(startTimeMs);
    const endMs = Math.floor(endTimeMs);

    for (let page = 0; page < maxPages; page++) {
      const batch = await this.getFundingHistory(marketId, {
        startTime: cursor,
        endTime: endMs,
        limit: 2500,
      });
      if (batch.length === 0) break;
      for (const pt of batch) {
        if (pt.timestamp >= startTimeMs && pt.timestamp <= endMs) {
          byTs.set(pt.timestamp, pt);
        }
      }
      const lastTs = batch[batch.length - 1].timestamp;
      if (batch.length < 2500 || lastTs >= endMs) break;
      cursor = lastTs + 1;
    }

    return Array.from(byTs.values()).sort((a, b) => a.timestamp - b.timestamp);
  }

  public async getOrderbook(marketId: number): Promise<OrderbookResponse> {
    return this.getJson<OrderbookResponse>(
      `${this.validatorUrl}/v1/markets/${marketId}/orderbook`,
    );
  }

  public async getAccount(accountId: number): Promise<AccountState> {
    return this.getJson<AccountState>(
      `${this.validatorUrl}/v1/accounts/${accountId}`,
    );
  }

  public async getAccountOrders(accountId: number): Promise<OpenOrder[]> {
    const raw = await this.getJson<RawOpenOrder[]>(
      `${this.validatorUrl}/v1/accounts/${accountId}/orders`,
    );
    return raw
      .map(normalizeOpenOrder)
      .filter((o): o is OpenOrder => o !== null);
  }

  public async getAccountPositions(accountId: number): Promise<Position[]> {
    return this.getJson<Position[]>(
      `${this.validatorUrl}/v1/accounts/${accountId}/positions`,
    );
  }

  public async submitWithAgentKey(
    signer: AgentKeySigner,
    transaction: Record<string, unknown>,
  ): Promise<TxSubmitResult> {
    const { bodyJson } = signer.signEnvelope(this.chainId, transaction);
    const res = await fetch(`${this.validatorUrl}/v1/tx`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: bodyJson,
    });
    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // keep raw text for diagnostics
    }
    return { status: res.status, body, parsed: parseTxEvents(body) };
  }

  public async submitWithApiKey(
    apiKey: string,
    transaction: Record<string, unknown>,
  ): Promise<TxSubmitResult> {
    const nonce = Date.now();
    const timestamp = Math.floor(nonce / 1000);
    const res = await fetch(`${this.restUrl}/tx/sign-and-submit`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": apiKey,
      },
      body: JSON.stringify({ transaction, nonce, timestamp }),
    });
    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // keep raw text for diagnostics
    }
    return { status: res.status, body, parsed: parseTxEvents(body) };
  }

  public async submitTx(
    auth: AuthCredentials,
    transaction: Record<string, unknown>,
  ): Promise<TxSubmitResult> {
    if (auth.signer) {
      return this.submitWithAgentKey(auth.signer, transaction);
    }
    if (auth.apiKey) {
      return this.submitWithApiKey(auth.apiKey, transaction);
    }
    throw new Error(
      "Missing signing credentials: provide PARCL_AGENT_PRIVATE_KEY_HEX or PARCL_API_KEY",
    );
  }
}

/**
 * Load optional signing credentials from standard environment variables.
 */
export function loadAuthFromEnv(env: NodeJS.ProcessEnv = process.env): {
  accountId: number;
  signer: AgentKeySigner | null;
  apiKey: string | null;
} {
  const accountId = env.PARCL_ACCOUNT_ID ? Number(env.PARCL_ACCOUNT_ID) : 0;
  const agentHex = env.PARCL_AGENT_PRIVATE_KEY_HEX?.trim() ?? "";
  const apiKey = env.PARCL_API_KEY?.trim() ?? "";
  const signer = agentHex ? new AgentKeySigner(agentHex) : null;
  return {
    accountId: Number.isFinite(accountId) ? accountId : 0,
    signer,
    apiKey: apiKey || null,
  };
}
