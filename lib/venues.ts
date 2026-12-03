/** Live market data from Polymarket and Kalshi public APIs (no keys needed). */

export type Venue = "polymarket" | "kalshi";

export const CATEGORIES = [
  "Politics",
  "World",
  "Economics",
  "Crypto",
  "Sports",
  "Tech & Science",
  "Culture",
  "Climate",
  "Other",
] as const;
export type Category = (typeof CATEGORIES)[number];

export interface Market {
  venue: Venue;
  id: string;
  /** Product type: what the underlying market is about. */
  category: Category;
  title: string;
  subtitle: string | null;
  /** YES price in [0,1]: the mid when the book is tight, else last trade. */
  price: number;
  bid: number | null;
  ask: number | null;
  volume24h: number;
  /** Scheduled close, epoch seconds. */
  endTs: number | null;
  url: string;
  resolved: boolean;
  /** Venue-specific handle needed for price history. */
  ref: string | null;
}

export interface PricePoint {
  t: number;
  p: number;
}

const GAMMA = "https://gamma-api.polymarket.com";
const CLOB = "https://clob.polymarket.com";
const KALSHI = "https://api.elections.kalshi.com/trade-api/v2";

// ---------- small TTL cache (survives dev hot reloads) ----------

type Entry = { t: number; v: Promise<unknown> };
const g = globalThis as unknown as {
  __venueCache?: Map<string, Entry>;
  __kalshiMeta?: Map<string, { series: string | null; category: Category }>;
};
const cache = (g.__venueCache ??= new Map());
const kalshiMeta = (g.__kalshiMeta ??= new Map());

export function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const prev = cache.get(key);
  if (prev && Date.now() - prev.t < ttlMs) return prev.v as Promise<T>;
  const v = fn().catch((err) => {
    // Fall back to the stale value if we have one; otherwise don't cache the failure.
    if (prev) {
      cache.set(key, prev);
      return prev.v as Promise<T>;
    }
    cache.delete(key);
    throw err;
  });
  cache.set(key, { t: Date.now(), v });
  return v;
}

async function getJson(url: string) {
  const res = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}`);
  return res.json();
}

const toTs = (iso: unknown) => {
  if (typeof iso !== "string") return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
};

const num = (x: unknown) => {
  const n = typeof x === "number" ? x : parseFloat(String(x ?? ""));
  return Number.isFinite(n) ? n : null;
};

// ---------- Polymarket ----------

/* eslint-disable @typescript-eslint/no-explicit-any */

const has = (tags: string[], ...words: string[]) =>
  tags.some((t) => words.some((w) => t === w || t.split(/[^a-z0-9]+/).includes(w)));

function polymarketCategory(m: any): Category {
  const tags: string[] = (m.tags ?? []).map((t: any) => String(t.label ?? "").toLowerCase());
  if (has(tags, "sports", "esports", "games", "soccer", "nba", "nfl", "mlb", "nhl", "tennis", "ufc")) return "Sports";
  if (has(tags, "crypto", "bitcoin", "ethereum", "solana", "defi")) return "Crypto";
  if (has(tags, "economy", "finance", "fed", "business", "stocks", "inflation", "commodities", "ipos")) return "Economics";
  if (has(tags, "tech", "ai", "science", "space", "health")) return "Tech & Science";
  if (has(tags, "weather", "climate")) return "Climate";
  if (has(tags, "culture", "movies", "music", "entertainment", "celebrities", "awards", "tv")) return "Culture";
  if (has(tags, "elections", "election")) return "Politics";
  if (has(tags, "geopolitics", "world")) return "World";
  if (has(tags, "politics")) return "Politics";
  return "Other";
}

const KALSHI_CATEGORY: Record<string, Category> = {
  Politics: "Politics",
  Elections: "Politics",
  World: "World",
  Economics: "Economics",
  Financials: "Economics",
  Companies: "Economics",
  Crypto: "Crypto",
  Sports: "Sports",
  "Science and Technology": "Tech & Science",
  Health: "Tech & Science",
  Entertainment: "Culture",
  "Climate and Weather": "Climate",
};
const kalshiCategory = (raw: unknown): Category => KALSHI_CATEGORY[String(raw ?? "")] ?? "Other";

function parsePolymarket(m: any): Market | null {
  let prices: string[];
  let outcomes: string[];
  let tokens: string[];
  try {
    prices = JSON.parse(m.outcomePrices);
    outcomes = JSON.parse(m.outcomes);
    tokens = JSON.parse(m.clobTokenIds);
  } catch {
    return null;
  }
  const last = num(prices?.[0]);
  if (last === null || outcomes?.length !== 2) return null;
  const bid = num(m.bestBid);
  const ask = num(m.bestAsk);
  const resolved = m.closed === true;
  const tight = bid !== null && ask !== null && ask > bid && ask - bid <= 0.1;
  const isYesNo = outcomes[0].toLowerCase() === "yes";
  const slug = m.events?.[0]?.slug;
  return {
    venue: "polymarket",
    id: String(m.id),
    category: polymarketCategory(m),
    title: m.question,
    subtitle: isYesNo ? null : `Priced on "${outcomes[0]}"`,
    price: resolved || !tight ? last : (bid + ask) / 2,
    bid,
    ask,
    volume24h: num(m.volume24hr) ?? 0,
    endTs: toTs(m.endDate),
    url: slug
      ? `https://polymarket.com/event/${slug}`
      : `https://polymarket.com/market/${m.slug}`,
    resolved,
    ref: tokens?.[0] ?? null,
  };
}

async function listPolymarket(): Promise<Market[]> {
  const raw = await getJson(
    `${GAMMA}/markets?active=true&closed=false&order=volume24hr&ascending=false&limit=200&include_tag=true`,
  );
  return (raw as any[]).map(parsePolymarket).filter((m): m is Market => !!m);
}

// ---------- Kalshi ----------

function parseKalshi(m: any, seriesTicker: string | null, category: Category): Market | null {
  const bid = num(m.yes_bid_dollars);
  const ask = num(m.yes_ask_dollars);
  const last = num(m.last_price_dollars);
  const resolved = m.result === "yes" || m.result === "no";
  const tight = bid !== null && ask !== null && ask > bid && ask - bid <= 0.1;
  let price: number | null;
  if (resolved) price = m.result === "yes" ? 1 : 0;
  else if (tight) price = (bid + ask) / 2;
  else price = last && last > 0 ? last : bid !== null && ask !== null ? (bid + ask) / 2 : null;
  if (price === null) return null;
  kalshiMeta.set(m.ticker, { series: seriesTicker, category });
  const sub = typeof m.yes_sub_title === "string" ? m.yes_sub_title.trim() : "";
  return {
    venue: "kalshi",
    id: m.ticker,
    category,
    title: m.title,
    subtitle: sub && !String(m.title).includes(sub) ? sub : null,
    price,
    bid,
    ask,
    volume24h: num(m.volume_24h_fp) ?? 0,
    endTs: toTs(m.close_time),
    url: seriesTicker
      ? `https://kalshi.com/markets/${seriesTicker.toLowerCase()}`
      : "https://kalshi.com/markets",
    resolved,
    ref: seriesTicker,
  };
}

async function listKalshi(): Promise<Market[]> {
  // The markets endpoint cannot sort by volume, so sweep open events and rank locally.
  const out: Market[] = [];
  let cursor = "";
  for (let page = 0; page < 5; page++) {
    const d = await getJson(
      `${KALSHI}/events?status=open&limit=200&with_nested_markets=true${cursor ? `&cursor=${cursor}` : ""}`,
    );
    for (const e of d.events ?? []) {
      for (const m of e.markets ?? []) {
        const parsed = parseKalshi(m, e.series_ticker ?? null, kalshiCategory(e.category));
        const spread = (parsed?.ask ?? 1) - (parsed?.bid ?? 0);
        if (parsed && spread <= 0.06) out.push(parsed);
      }
    }
    cursor = d.cursor;
    if (!cursor) break;
  }
  return out;
}

// ---------- public API ----------

function tradable(m: Market, now: number) {
  if (m.resolved || m.price < 0.04 || m.price > 0.96) return false;
  // Skip markets about to close: there is no room for an option to expire first.
  if (m.endTs !== null && m.endTs > now - 2 * 86400 && m.endTs < now + 86400) return false;
  return true;
}

export interface MarketList {
  markets: Market[];
  errors: string[];
}

export function listMarkets(): Promise<MarketList> {
  return cached("list", 60_000, async () => {
    const now = Date.now() / 1000;
    const [pm, ks] = await Promise.allSettled([
      cached("list:pm", 60_000, listPolymarket),
      cached("list:kalshi", 300_000, listKalshi),
    ]);
    const errors: string[] = [];
    const pick = (r: PromiseSettledResult<Market[]>, name: string, n: number) => {
      if (r.status === "rejected") {
        errors.push(`${name}: ${String(r.reason?.message ?? r.reason)}`);
        return [];
      }
      return r.value
        .filter((m) => tradable(m, now))
        .sort((a, b) => b.volume24h - a.volume24h)
        .slice(0, n);
    };
    return { markets: [...pick(pm, "Polymarket", 60), ...pick(ks, "Kalshi", 60)], errors };
  });
}

export function getMarket(venue: Venue, id: string): Promise<Market> {
  return cached(`market:${venue}:${id}`, 8_000, async () => {
    if (venue === "polymarket") {
      const m = parsePolymarket(await getJson(`${GAMMA}/markets/${encodeURIComponent(id)}?include_tag=true`));
      if (!m) throw new Error("Unsupported Polymarket market");
      return m;
    }
    const d = await getJson(`${KALSHI}/markets/${encodeURIComponent(id)}`);
    let meta = kalshiMeta.get(id);
    if (!meta?.series && d.market?.event_ticker) {
      const e = await getJson(`${KALSHI}/events/${encodeURIComponent(d.market.event_ticker)}`);
      meta = { series: e.event?.series_ticker ?? null, category: kalshiCategory(e.event?.category) };
    }
    const m = parseKalshi(d.market, meta?.series ?? null, meta?.category ?? "Other");
    if (!m) throw new Error("Unsupported Kalshi market");
    return m;
  });
}

async function kalshiCandles(m: Market, startTs: number, endTs: number, minutes: number) {
  if (!m.ref) return [];
  const d = await getJson(
    `${KALSHI}/series/${encodeURIComponent(m.ref)}/markets/${encodeURIComponent(m.id)}/candlesticks?start_ts=${startTs}&end_ts=${endTs}&period_interval=${minutes}`,
  );
  const out: PricePoint[] = [];
  for (const c of d.candlesticks ?? []) {
    const close = num(c.price?.close_dollars);
    const b = num(c.yes_bid?.close_dollars);
    const a = num(c.yes_ask?.close_dollars);
    const p = b !== null && a !== null && a - b <= 0.1 ? (a + b) / 2 : (close ?? (b !== null && a !== null ? (a + b) / 2 : null));
    if (p !== null) out.push({ t: c.end_period_ts, p });
  }
  return out;
}

/** About a week of price history, used for the chart and the volatility estimate. */
export function getHistory(m: Market): Promise<PricePoint[]> {
  return cached(`hist:${m.venue}:${m.id}`, 300_000, async () => {
    if (m.venue === "polymarket") {
      if (!m.ref) return [];
      const d = await getJson(`${CLOB}/prices-history?market=${m.ref}&interval=1w&fidelity=30`);
      return ((d.history ?? []) as any[]).map((h) => ({ t: h.t, p: h.p }));
    }
    const now = Math.floor(Date.now() / 1000);
    return kalshiCandles(m, now - 7 * 86400, now, 60);
  });
}

/** Underlying price at a past moment (minute resolution), for settling options. */
export async function getPriceAt(m: Market, ts: number): Promise<number | null> {
  try {
    let pts: PricePoint[];
    if (m.venue === "polymarket") {
      if (!m.ref) return null;
      const d = await getJson(
        `${CLOB}/prices-history?market=${m.ref}&startTs=${ts - 3600}&endTs=${ts + 60}&fidelity=1`,
      );
      pts = ((d.history ?? []) as any[]).map((h) => ({ t: h.t, p: h.p }));
    } else {
      pts = await kalshiCandles(m, ts - 3600, ts, 1);
    }
    const before = pts.filter((p) => p.t <= ts + 60);
    return before.length ? before[before.length - 1].p : null;
  } catch {
    return null;
  }
}
