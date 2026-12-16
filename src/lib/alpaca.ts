/** Minimal Alpaca REST client. PAPER ACCOUNT ONLY. */

const TRADING = process.env.ALPACA_BASE_URL ?? "https://paper-api.alpaca.markets";
const DATA = "https://data.alpaca.markets";

function guard() {
  if (!TRADING.startsWith("https://paper-api.alpaca.markets")) {
    throw new Error(`Refusing to run: ALPACA_BASE_URL is not the paper endpoint (${TRADING})`);
  }
  if (!process.env.ALPACA_KEY_ID || !process.env.ALPACA_SECRET_KEY) {
    throw new Error("Alpaca keys are not configured");
  }
}

export function alpacaConfigured() {
  return Boolean(process.env.ALPACA_KEY_ID && process.env.ALPACA_SECRET_KEY);
}

async function call<T>(base: string, path: string, init: RequestInit = {}): Promise<T> {
  guard();
  const res = await fetch(base + path, {
    ...init,
    headers: {
      "APCA-API-KEY-ID": process.env.ALPACA_KEY_ID!,
      "APCA-API-SECRET-KEY": process.env.ALPACA_SECRET_KEY!,
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
    cache: "no-store",
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Alpaca ${init.method ?? "GET"} ${path} -> ${res.status}: ${text}`);
  return (text ? JSON.parse(text) : null) as T;
}

const t = <T>(path: string, init?: RequestInit) => call<T>(TRADING, path, init);
const d = <T>(path: string) => call<T>(DATA, path);

export type Account = {
  equity: string;
  last_equity: string;
  cash: string;
  buying_power: string;
  long_market_value: string;
  status: string;
  trading_blocked: boolean;
};
export type Position = {
  symbol: string;
  qty: string;
  avg_entry_price: string;
  market_value: string;
  current_price: string;
  unrealized_pl: string;
  unrealized_plpc: string;
};
export type Order = {
  id: string;
  client_order_id: string;
  symbol: string;
  status: string;
  side: string;
  type: string;
  qty: string;
  filled_qty: string;
  filled_avg_price: string | null;
  filled_at: string | null;
  created_at: string;
  order_class: string;
  limit_price: string | null;
  stop_price: string | null;
  legs?: Order[] | null;
};

export const getAccount = () => t<Account>("/v2/account");
export const getClock = () =>
  t<{ is_open: boolean; timestamp: string; next_open: string; next_close: string }>("/v2/clock");
export const getCalendar = (start: string, end: string) =>
  t<{ date: string; open: string; close: string }[]>(`/v2/calendar?start=${start}&end=${end}`);
export const getPositions = () => t<Position[]>("/v2/positions");
export const getAsset = (symbol: string) =>
  t<{ symbol: string; tradable: boolean; status: string; exchange: string; class: string; name: string }>(
    `/v2/assets/${encodeURIComponent(symbol)}`,
  );
export const getOrderByClientId = (cid: string) =>
  t<Order>(`/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(cid)}`);
export const getOrder = (id: string) => t<Order>(`/v2/orders/${id}?nested=true`);
export const listOrders = (params: string) => t<Order[]>(`/v2/orders?${params}`);
export const cancelOrder = (id: string) => t<null>(`/v2/orders/${id}`, { method: "DELETE" });

/** Lock the account down: no margin, no shorting. Keeps "never run out of cash" provable. */
export const hardenAccount = () =>
  t<Record<string, unknown>>("/v2/account/configurations", {
    method: "PATCH",
    body: JSON.stringify({ no_shorting: true, max_margin_multiplier: "1", fractional_trading: false }),
  });

export function submitBracketBuy(o: {
  symbol: string;
  qty: number;
  limit: number;
  stop: number;
  target: number;
  clientOrderId: string;
}) {
  return t<Order>("/v2/orders", {
    method: "POST",
    body: JSON.stringify({
      symbol: o.symbol,
      qty: String(o.qty),
      side: "buy",
      type: "limit",
      // gtc so the stop-loss / take-profit legs survive overnight on multi-day holds.
      // Unfilled entries are cancelled by our own 30-minute rule.
      time_in_force: "gtc",
      limit_price: o.limit.toFixed(2),
      order_class: "bracket",
      take_profit: { limit_price: o.target.toFixed(2) },
      stop_loss: { stop_price: o.stop.toFixed(2) },
      client_order_id: o.clientOrderId,
    }),
  });
}

/** Protect a held position with a GTC stop-loss + take-profit pair (used after partial fills or failed exits). */
export function submitOcoExit(o: { symbol: string; qty: number; stop: number; target: number; clientOrderId: string }) {
  return t<Order>("/v2/orders", {
    method: "POST",
    body: JSON.stringify({
      symbol: o.symbol,
      qty: String(o.qty),
      side: "sell",
      type: "limit",
      time_in_force: "gtc",
      order_class: "oco",
      take_profit: { limit_price: o.target.toFixed(2) },
      stop_loss: { stop_price: o.stop.toFixed(2) },
      client_order_id: o.clientOrderId,
    }),
  });
}

/** Every order and nested leg, flattened. */
export const flattenOrders = (orders: Order[]): Order[] => orders.flatMap((o) => [o, ...flattenOrders(o.legs ?? [])]);

/** Filled sell orders for a symbol since a moment, newest first (bracket legs, OCO legs and our own exits). */
export async function filledSellsSince(symbol: string, sinceISO: string): Promise<Order[]> {
  const orders = await listOrders(
    `status=closed&symbols=${encodeURIComponent(symbol)}&after=${encodeURIComponent(sinceISO)}&direction=desc&nested=true&limit=100`,
  );
  return flattenOrders(orders)
    .filter((o) => o.side === "sell" && o.status === "filled" && o.filled_avg_price)
    .sort((a, b) => Date.parse(b.filled_at ?? "") - Date.parse(a.filled_at ?? ""));
}

/** Open sell orders (or legs) that still cover a symbol. */
export async function openSellQty(symbol: string): Promise<number> {
  const orders = flattenOrders(await listOrders(`status=open&symbols=${encodeURIComponent(symbol)}&nested=true&limit=100`));
  const live = ["new", "accepted", "held", "partially_filled", "pending_new", "accepted_for_bidding"];
  // An OCO / bracket pair covers the same shares twice; count the largest single order, not the sum.
  return Math.max(0, ...orders.filter((o) => o.side === "sell" && live.includes(o.status)).map((o) => Number(o.qty) - Number(o.filled_qty || 0)));
}

/** Cancel any open orders on the symbol (bracket legs), then market-sell the position. */
export async function closePosition(symbol: string, clientOrderId: string) {
  const open = await listOrders(`status=open&symbols=${encodeURIComponent(symbol)}&nested=true`);
  for (const o of open) await cancelOrder(o.id).catch(() => {});
  // brief wait for cancels to settle
  await new Promise((r) => setTimeout(r, 1500));
  const positions = await getPositions();
  const pos = positions.find((p) => p.symbol === symbol);
  if (!pos) return null;
  return t<Order>("/v2/orders", {
    method: "POST",
    body: JSON.stringify({
      symbol,
      qty: pos.qty,
      side: "sell",
      type: "market",
      time_in_force: "day",
      client_order_id: clientOrderId,
    }),
  });
}

// ---------- Market data ----------

export type Snapshot = {
  latestTrade?: { p: number; t: string };
  latestQuote?: { ap: number; bp: number };
  dailyBar?: { o: number; h: number; l: number; c: number; v: number };
  prevDailyBar?: { o: number; h: number; l: number; c: number; v: number };
};

export async function getSnapshots(symbols: string[]): Promise<Record<string, Snapshot>> {
  if (!symbols.length) return {};
  return d<Record<string, Snapshot>>(
    `/v2/stocks/snapshots?symbols=${symbols.map(encodeURIComponent).join(",")}&feed=iex`,
  );
}

/** 20-day average dollar volume from consolidated (SIP) daily bars, ending >15 min ago (free-plan rule). */
export async function getAvgDollarVolume(symbols: string[]): Promise<Record<string, number>> {
  if (!symbols.length) return {};
  const end = new Date(Date.now() - 20 * 60 * 1000).toISOString();
  const start = new Date(Date.now() - 40 * 86400 * 1000).toISOString();
  const out: Record<string, number> = {};
  const res = await d<{ bars: Record<string, { c: number; v: number }[]> }>(
    `/v2/stocks/bars?symbols=${symbols.map(encodeURIComponent).join(",")}&timeframe=1Day&start=${start}&end=${end}&feed=sip&limit=10000&adjustment=raw`,
  );
  for (const [sym, bars] of Object.entries(res.bars ?? {})) {
    const last = bars.slice(-20);
    out[sym] = last.length ? last.reduce((s, b) => s + b.c * b.v, 0) / last.length : 0;
  }
  return out;
}

/** Price at (or just after) a moment, from 1-minute IEX bars. */
export async function getPriceAt(symbol: string, at: Date): Promise<number | null> {
  const start = at.toISOString();
  const res = await d<{ bars: { c: number }[] | null }>(
    `/v2/stocks/${encodeURIComponent(symbol)}/bars?timeframe=1Min&start=${start}&limit=1&feed=iex`,
  );
  return res.bars?.[0]?.c ?? null;
}

export type AlpacaNews = {
  id: number;
  headline: string;
  summary: string;
  url: string;
  symbols: string[];
  created_at: string;
  updated_at: string;
  source: string;
};

export async function getNews(startISO: string): Promise<AlpacaNews[]> {
  const out: AlpacaNews[] = [];
  let token = "";
  for (let i = 0; i < 5; i++) {
    const res = await d<{ news: AlpacaNews[]; next_page_token: string | null }>(
      `/v1beta1/news?start=${encodeURIComponent(startISO)}&limit=50&sort=desc&include_content=false${token ? `&page_token=${token}` : ""}`,
    );
    out.push(...res.news);
    if (!res.next_page_token) break;
    token = res.next_page_token;
  }
  return out;
}
