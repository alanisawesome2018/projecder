/** Paper-trading ledger: accounts, positions, trades and settlement (SQLite). */

import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { cookies } from "next/headers";
import { CUTOFF, isValidStrike, listExpiries, optionKey, quote } from "./options";
import { OPTION_TYPES, payoff, realisedVol, type OptionType } from "./pricing";
import { criticalPrices, type LegSpec } from "./strategies";
import { getHistory, getMarket, getPriceAt, type Market, type Venue } from "./venues";

export const STARTING_CASH = 10_000;
const MAX_QTY = 10_000;

const g = globalThis as unknown as { __db?: Database.Database };

function db() {
  if (g.__db) return g.__db;
  const dir = path.join(process.cwd(), "data");
  mkdirSync(dir, { recursive: true });
  const d = new Database(path.join(dir, "app.db"));
  d.pragma("journal_mode = WAL");
  d.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      cash REAL NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS positions (
      user_id TEXT NOT NULL,
      option_key TEXT NOT NULL,
      venue TEXT NOT NULL,
      market_id TEXT NOT NULL,
      market_title TEXT NOT NULL,
      type TEXT NOT NULL,
      strike REAL NOT NULL,
      expiry INTEGER NOT NULL,
      qty REAL NOT NULL,            -- signed: negative is a written (short) option
      cost REAL NOT NULL,           -- net cash paid into the position so far
      closed INTEGER NOT NULL DEFAULT 0,
      settle_price REAL,
      payout REAL NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, option_key)
    );
    CREATE TABLE IF NOT EXISTS trades (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      option_key TEXT NOT NULL,
      market_title TEXT NOT NULL,
      type TEXT NOT NULL,
      strike REAL NOT NULL,
      expiry INTEGER NOT NULL,
      side TEXT NOT NULL,
      qty REAL NOT NULL,
      price REAL NOT NULL,
      ts INTEGER NOT NULL
    );
  `);
  g.__db = d;
  return d;
}

const nowTs = () => Math.floor(Date.now() / 1000);

/** Anonymous per-browser account, identified by a cookie. */
export async function currentUserId() {
  const jar = await cookies();
  let id = jar.get("uid")?.value;
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) {
    id = crypto.randomUUID();
    jar.set("uid", id, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 365 * 86400 });
  }
  db()
    .prepare("INSERT OR IGNORE INTO users (id, cash, created_at) VALUES (?, ?, ?)")
    .run(id, STARTING_CASH, nowTs());
  return id;
}

interface PositionRow {
  user_id: string;
  option_key: string;
  venue: Venue;
  market_id: string;
  market_title: string;
  type: OptionType;
  strike: number;
  expiry: number;
  qty: number;
  cost: number;
  closed: number;
  settle_price: number | null;
  payout: number;
  updated_at: number;
}

/** Traders' aggregate net position per contract in one market (the maker holds the opposite). */
export function inventory(venue: Venue, marketId: string) {
  const rows = db()
    .prepare(
      "SELECT option_key AS k, SUM(qty) AS q FROM positions WHERE venue = ? AND market_id = ? AND closed = 0 GROUP BY option_key",
    )
    .all(venue, marketId) as { k: string; q: number }[];
  return new Map(rows.map((r) => [r.k, r.q]));
}

export async function marketContext(venue: Venue, id: string) {
  const market = await getMarket(venue, id);
  const history = await getHistory(market).catch(() => []);
  return { market, history, vol: realisedVol(history) };
}

/**
 * Cash that must stay in the account to cover written options.
 *
 * Positions on the same market and expiry settle against the same price, so
 * they are margined together: the requirement is the worst net payout across
 * all possible settlement prices. A spread therefore locks only its true
 * maximum loss, not the full payoff of its short leg.
 */
function lockedCollateral(userId: string) {
  const rows = db()
    .prepare("SELECT venue, market_id, expiry, type, strike, qty FROM positions WHERE user_id = ? AND closed = 0")
    .all(userId) as Pick<PositionRow, "venue" | "market_id" | "expiry" | "type" | "strike" | "qty">[];
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = `${r.venue}|${r.market_id}|${r.expiry}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  let locked = 0;
  for (const group of groups.values()) {
    if (!group.some((r) => r.qty < 0)) continue;
    let worst = 0;
    for (const settle of criticalPrices(group.map((r) => r.strike))) {
      const net = group.reduce((sum, r) => sum + r.qty * payoff(r.type, r.strike, settle), 0);
      worst = Math.min(worst, net);
    }
    locked += -worst;
  }
  return locked;
}

export class TradeError extends Error {}

export interface OrderRequest {
  venue: Venue;
  marketId: string;
  expiry: number;
  /** Buying a product buys its +1 legs and writes its -1 legs; selling reverses every leg. */
  side: "buy" | "sell";
  qty: number;
  legs: LegSpec[];
}

/** Execute one or more legs against the market maker, all or nothing. */
export async function executeOrder(userId: string, req: OrderRequest) {
  const { venue, marketId, side } = req;
  const qty = Math.floor(req.qty);
  if (venue !== "polymarket" && venue !== "kalshi") throw new TradeError("Unknown venue");
  if (side !== "buy" && side !== "sell") throw new TradeError("Unknown side");
  if (!(qty >= 1 && qty <= MAX_QTY)) throw new TradeError(`Quantity must be 1 to ${MAX_QTY}`);
  if (!Array.isArray(req.legs) || req.legs.length < 1 || req.legs.length > 4) {
    throw new TradeError("An order needs one to four legs");
  }
  const legs = req.legs.map((l) => {
    if (!OPTION_TYPES.includes(l.type)) throw new TradeError("Unknown derivative type");
    if (!isValidStrike(l.strike)) throw new TradeError("Strike is not listed");
    if (l.dir !== 1 && l.dir !== -1) throw new TradeError("Bad leg direction");
    return { type: l.type, strike: Math.round(l.strike * 100) / 100, dir: l.dir };
  });
  if (new Set(legs.map((l) => `${l.type}|${l.strike}`)).size !== legs.length) {
    throw new TradeError("Duplicate legs");
  }

  const { market, vol } = await marketContext(venue, marketId);
  const now = nowTs();
  if (market.resolved) throw new TradeError("The underlying market has resolved");
  if (!listExpiries(now, market.endTs).includes(req.expiry) || req.expiry - now < CUTOFF) {
    throw new TradeError("This expiry is closed for trading");
  }
  const title = market.subtitle ? `${market.title} (${market.subtitle})` : market.title;
  const d = db();

  return d.transaction(() => {
    const user = d.prepare("SELECT cash FROM users WHERE id = ?").get(userId) as { cash: number };
    let cash = user.cash;
    const fills = [];
    for (const leg of legs) {
      const key = optionKey({ venue, marketId, type: leg.type, strike: leg.strike, expiry: req.expiry });
      const legSide = (side === "buy") === (leg.dir > 0) ? "buy" : "sell";
      const netLong = inventory(venue, marketId).get(key) ?? 0;
      const q = quote(leg.type, leg.strike, req.expiry, market.price, vol, now, netLong);
      const price = legSide === "buy" ? q.ask : q.bid;
      // A worthless leg may still be written as part of a strategy, but not sold on its own.
      if (legSide === "sell" && price <= 0 && legs.length === 1) throw new TradeError("No bid for this option");
      const signed = legSide === "buy" ? qty : -qty;
      const cashDelta = -signed * price;

      const pos = d
        .prepare("SELECT qty, cost FROM positions WHERE user_id = ? AND option_key = ?")
        .get(userId, key) as { qty: number; cost: number } | undefined;
      const newQty = (pos?.qty ?? 0) + signed;
      const newCost = (pos?.cost ?? 0) - cashDelta;
      d.prepare(
        `INSERT INTO positions (user_id, option_key, venue, market_id, market_title, type, strike, expiry, qty, cost, closed, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, option_key) DO UPDATE SET
           qty = excluded.qty, cost = excluded.cost, closed = excluded.closed,
           settle_price = NULL, payout = 0, updated_at = excluded.updated_at`,
      ).run(userId, key, venue, marketId, title, leg.type, leg.strike, req.expiry, newQty, newCost, newQty === 0 ? 1 : 0, now);
      d.prepare(
        "INSERT INTO trades (user_id, option_key, market_title, type, strike, expiry, side, qty, price, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(userId, key, title, leg.type, leg.strike, req.expiry, legSide, qty, price, now);
      cash += cashDelta;
      fills.push({ type: leg.type, strike: leg.strike, side: legSide, price, position: newQty });
    }
    d.prepare("UPDATE users SET cash = ? WHERE id = ?").run(cash, userId);

    if (cash - lockedCollateral(userId) < -1e-9) {
      // Throwing rolls the whole order back.
      throw new TradeError("Not enough free cash for this order, including collateral for written options");
    }
    // Net cash per unit: paid when buying, received when selling.
    const paid = user.cash - cash;
    const total = side === "buy" ? paid : -paid;
    return { side, qty, price: total / qty, total, cash, position: fills[0].position, fills };
  })();
}

/** Cash-settle every expired position of this user against the underlying's price at expiry. */
async function settleExpired(userId: string) {
  const d = db();
  const now = nowTs();
  const due = d
    .prepare("SELECT * FROM positions WHERE user_id = ? AND closed = 0 AND expiry <= ?")
    .all(userId, now) as PositionRow[];
  const prices = new Map<string, number | null>();
  for (const p of due) {
    const k = `${p.venue}|${p.market_id}|${p.expiry}`;
    if (!prices.has(k)) {
      let price: number | null = null;
      try {
        const market: Market = await getMarket(p.venue, p.market_id);
        // If the market resolved before the option expired, the final 0/1 price is the settlement.
        price = market.resolved ? market.price : ((await getPriceAt(market, p.expiry)) ?? market.price);
      } catch {
        price = null; // venue unreachable: leave unsettled and retry on the next load
      }
      prices.set(k, price);
    }
    const settle = prices.get(k);
    if (settle == null) continue;
    const payout = p.qty * payoff(p.type, p.strike, settle);
    d.transaction(() => {
      const res = d
        .prepare(
          "UPDATE positions SET closed = 1, settle_price = ?, payout = ?, updated_at = ? WHERE user_id = ? AND option_key = ? AND closed = 0",
        )
        .run(settle, payout, now, userId, p.option_key);
      if (res.changes) d.prepare("UPDATE users SET cash = cash + ? WHERE id = ?").run(payout, userId);
    })();
  }
}

export async function portfolio(userId: string) {
  await settleExpired(userId);
  const d = db();
  const now = nowTs();
  const user = d.prepare("SELECT cash FROM users WHERE id = ?").get(userId) as { cash: number };
  const rows = d
    .prepare("SELECT * FROM positions WHERE user_id = ? ORDER BY closed, expiry, updated_at DESC")
    .all(userId) as PositionRow[];

  const contexts = new Map<string, Awaited<ReturnType<typeof marketContext>> | null>();
  const open = [];
  for (const p of rows.filter((r) => !r.closed)) {
    const ck = `${p.venue}|${p.market_id}`;
    if (!contexts.has(ck)) {
      contexts.set(ck, await marketContext(p.venue, p.market_id).catch(() => null));
    }
    const ctx = contexts.get(ck);
    let mark: number | null = null;
    let spot: number | null = null;
    let delta: number | null = null;
    if (ctx) {
      const netLong = inventory(p.venue, p.market_id).get(p.option_key) ?? 0;
      const q = quote(p.type, p.strike, p.expiry, ctx.market.price, ctx.vol, now, netLong);
      // Mark at the price you could actually close at.
      mark = p.qty >= 0 ? q.bid : q.ask;
      spot = ctx.market.price;
      delta = q.greeks.delta * p.qty;
    }
    open.push({
      key: p.option_key,
      venue: p.venue,
      marketId: p.market_id,
      title: p.market_title,
      type: p.type,
      strike: p.strike,
      expiry: p.expiry,
      qty: p.qty,
      cost: p.cost,
      mark,
      spot,
      delta,
      value: mark === null ? null : p.qty * mark,
      pnl: mark === null ? null : p.qty * mark - p.cost,
    });
  }

  const closed = rows
    .filter((r) => r.closed)
    .sort((a, b) => b.updated_at - a.updated_at)
    .slice(0, 50)
    .map((p) => ({
      key: p.option_key,
      venue: p.venue,
      marketId: p.market_id,
      title: p.market_title,
      type: p.type,
      strike: p.strike,
      expiry: p.expiry,
      qty: p.qty,
      settlePrice: p.settle_price,
      payout: p.payout,
      pnl: p.payout - p.cost,
      closedAt: p.updated_at,
    }));

  const trades = d
    .prepare(
      "SELECT id, market_title AS title, type, strike, expiry, side, qty, price, ts FROM trades WHERE user_id = ? ORDER BY id DESC LIMIT 30",
    )
    .all(userId);

  const locked = lockedCollateral(userId);
  const positionsValue = open.reduce((s, p) => s + (p.value ?? 0), 0);
  return {
    now,
    cash: user.cash,
    locked,
    free: user.cash - locked,
    equity: user.cash + positionsValue,
    startingCash: STARTING_CASH,
    open,
    closed,
    trades,
  };
}

export function resetAccount(userId: string) {
  const d = db();
  d.transaction(() => {
    d.prepare("DELETE FROM positions WHERE user_id = ?").run(userId);
    d.prepare("DELETE FROM trades WHERE user_id = ?").run(userId);
    d.prepare("UPDATE users SET cash = ? WHERE id = ?").run(STARTING_CASH, userId);
  })();
}

export type Portfolio = Awaited<ReturnType<typeof portfolio>>;
