/** Every listed derivative contract across all markets, for search and filtering. */

import { inventory, marketContext } from "./account";
import { chainStrikes, listExpiries, optionKey, quote } from "./options";
import { OPTION_TYPES } from "./pricing";
import { STRATEGIES, legsFor, netQuote, productLabel, type ProductType } from "./strategies";
import { cached, listMarkets, type Category, type Venue } from "./venues";

export type Moneyness = "itm" | "atm" | "otm";

export interface Contract {
  key: string;
  venue: Venue;
  marketId: string;
  title: string;
  subtitle: string | null;
  category: Category;
  volume24h: number;
  /** A single contract type or a packaged strategy. */
  type: ProductType;
  label: string;
  /** Anchor strike (for strategies, the strike the legs are built around). */
  strike: number;
  expiry: number;
  spot: number;
  bid: number;
  ask: number;
  delta: number;
  moneyness: Moneyness;
}

function moneyness(type: ProductType, strike: number, spot: number): Moneyness {
  if (Math.abs(spot - strike) <= 0.015) return "atm";
  // Away from the money, a straddle or strangle always has one leg in the money.
  if (type === "straddle" || type === "strangle") return "itm";
  const bullish = type === "call" || type === "above" || type === "call-spread";
  return (bullish ? spot > strike : spot < strike) ? "itm" : "otm";
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>) {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

/** All contracts, rebuilt at most every 30 seconds. */
export function allContracts(): Promise<{ contracts: Contract[]; now: number }> {
  return cached("screener", 30_000, async () => {
    const { markets } = await listMarkets();
    const now = Math.floor(Date.now() / 1000);
    const perMarket = await mapLimit(markets, 8, async (m) => {
      const ctx = await marketContext(m.venue, m.id).catch(() => null);
      if (!ctx || ctx.market.resolved) return [];
      const { market, vol } = ctx;
      const inv = inventory(m.venue, m.id);
      const rows: Contract[] = [];
      const base = {
        venue: m.venue,
        marketId: m.id,
        title: market.title,
        subtitle: market.subtitle,
        category: market.category,
        volume24h: market.volume24h,
        spot: market.price,
      };
      for (const expiry of listExpiries(now, market.endTs)) {
        const strikes = chainStrikes(market.price, vol, expiry, now);
        const quotes = new Map<string, { bid: number; ask: number; delta: number }>();
        for (const strike of strikes) {
          for (const type of OPTION_TYPES) {
            const key = optionKey({ venue: m.venue, marketId: m.id, type, strike, expiry });
            const q = quote(type, strike, expiry, market.price, vol, now, inv.get(key) ?? 0);
            quotes.set(`${type}|${strike}`, { bid: q.bid, ask: q.ask, delta: q.greeks.delta });
          }
        }
        const products: ProductType[] = [...OPTION_TYPES, ...STRATEGIES.map((s) => s.id)];
        for (const strike of strikes) {
          for (const type of products) {
            const legs = legsFor(type, strike, strikes);
            if (!legs) continue;
            const priced = legs.map((l) => ({ ...l, ...quotes.get(`${l.type}|${l.strike}`)! }));
            const net = netQuote(priced);
            rows.push({
              ...base,
              key: `${m.venue}|${m.id}|${expiry}|${Math.round(strike * 100)}|${type}`,
              type,
              label: productLabel(type, legs),
              strike,
              expiry,
              bid: Math.max(net.sell, 0),
              ask: net.buy,
              delta: priced.reduce((sum, l) => sum + l.dir * l.delta, 0),
              moneyness: moneyness(type, strike, market.price),
            });
          }
        }
      }
      return rows;
    });
    return { contracts: perMarket.flat(), now };
  });
}

export interface ScreenerQuery {
  q?: string;
  types?: string[];
  categories?: string[];
  venue?: string;
  /** Only contracts expiring within this many days. */
  maxDays?: number;
  moneyness?: string;
  /** Only contracts whose ask is at most this, in dollars. */
  maxAsk?: number;
  sort?: string;
  limit?: number;
}

export async function searchContracts(query: ScreenerQuery) {
  const { contracts, now } = await allContracts();
  const words = (query.q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const horizon = query.maxDays ? now + query.maxDays * 86400 : Infinity;

  const matched = contracts.filter((c) => {
    if (query.types?.length && !query.types.includes(c.type)) return false;
    if (query.categories?.length && !query.categories.includes(c.category)) return false;
    if (query.venue && query.venue !== "all" && c.venue !== query.venue) return false;
    if (c.expiry > horizon) return false;
    if (query.moneyness && query.moneyness !== "any" && c.moneyness !== query.moneyness) return false;
    if (query.maxAsk !== undefined && c.ask > query.maxAsk + 1e-9) return false;
    if (words.length) {
      const text = `${c.title} ${c.subtitle ?? ""} ${c.category} ${c.venue} ${c.type}`.toLowerCase();
      if (!words.every((w) => text.includes(w))) return false;
    }
    return true;
  });

  const near = (c: Contract) => Math.abs(c.strike - c.spot);

  // Default order: rather than listing one busy market's whole chain first, deal the
  // results out in rounds. Each round takes every market's next few contracts (soonest
  // expiry, nearest the money first), with the busiest markets leading each round.
  const rank = new Map<string, number>();
  const seen = new Map<string, number>();
  for (const c of [...matched].sort((a, b) => a.expiry - b.expiry || near(a) - near(b))) {
    const m = `${c.venue}|${c.marketId}`;
    const i = seen.get(m) ?? 0;
    seen.set(m, i + 1);
    rank.set(c.key, i);
  }
  const sorters: Record<string, (a: Contract, b: Contract) => number> = {
    volume: (a, b) =>
      Math.floor(rank.get(a.key)! / 8) - Math.floor(rank.get(b.key)! / 8) ||
      b.volume24h - a.volume24h ||
      a.marketId.localeCompare(b.marketId) ||
      rank.get(a.key)! - rank.get(b.key)!,
    expiry: (a, b) => a.expiry - b.expiry || b.volume24h - a.volume24h || near(a) - near(b),
    cheapest: (a, b) => a.ask - b.ask || b.volume24h - a.volume24h,
    priciest: (a, b) => b.ask - a.ask || b.volume24h - a.volume24h,
    delta: (a, b) => Math.abs(b.delta) - Math.abs(a.delta) || b.volume24h - a.volume24h,
  };
  matched.sort(sorters[query.sort ?? "volume"] ?? sorters.volume);

  const limit = Math.min(Math.max(query.limit ?? 100, 1), 500);
  return {
    now,
    total: matched.length,
    markets: new Set(matched.map((c) => `${c.venue}|${c.marketId}`)).size,
    contracts: matched.slice(0, limit),
  };
}
