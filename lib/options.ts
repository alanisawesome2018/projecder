/** Option contract specs and the automated market maker's quotes. */

import {
  greeks,
  isBinary,
  maxPayoff,
  optionValue,
  yearsBetween,
  type Greeks,
  type OptionType,
} from "./pricing";
import type { Venue } from "./venues";

export interface OptionSpec {
  venue: Venue;
  marketId: string;
  type: OptionType;
  /** Strike on the YES price, in dollars (whole cents). */
  strike: number;
  /** Expiry, epoch seconds. Cash-settled against the YES price at this moment. */
  expiry: number;
}

export const optionKey = (o: OptionSpec) =>
  `${o.venue}|${o.marketId}|${o.expiry}|${Math.round(o.strike * 100)}|${o.type}`;

/** Any whole-cent strike from 1¢ to 99¢ is a valid contract. */
export const isValidStrike = (k: number) => {
  const c = Math.round(k * 100);
  return Math.abs(k * 100 - c) < 1e-6 && c >= 1 && c <= 99;
};

/**
 * Strikes shown in the chain for one expiry: eleven, centred on spot, spaced
 * to match how far the price is expected to move by expiry (so short-dated
 * chains get 1¢ strikes and long-dated ones get 5¢ or 10¢ strikes).
 */
export function chainStrikes(spot: number, vol: number, expiry: number, now: number) {
  const expectedMove = vol * Math.sqrt(yearsBetween(now, expiry)) * spot * (1 - spot);
  const step = [1, 2, 5, 10].find((c) => c >= (expectedMove * 100) / 2.5) ?? 10;
  const centre = Math.round((spot * 100) / step) * step;
  const out: number[] = [];
  for (let i = -5; i <= 5; i++) {
    const c = centre + i * step;
    if (c >= 1 && c <= 99) out.push(c / 100);
  }
  return out;
}

/** Trading in an option stops this many seconds before it expires. */
export const CUTOFF = 300;

/**
 * Listed expiries: the next top of the hour, then UTC midnights roughly
 * 1, 3, 7 and 30 days out. Nothing is listed past the market's own close.
 */
export function listExpiries(now: number, marketEndTs: number | null) {
  const H = 3600;
  const D = 86400;
  const hourly = Math.ceil((now + CUTOFF) / H) * H;
  const midnight = Math.ceil((hourly + 3 * H) / D) * D;
  const all = [hourly, midnight, midnight + 2 * D, midnight + 6 * D, midnight + 29 * D];
  const limit = marketEndTs !== null && marketEndTs > now ? marketEndTs - 1800 : Infinity;
  return [...new Set(all)].filter((t) => t <= limit).sort((a, b) => a - b);
}

export interface Quote {
  bid: number;
  ask: number;
  /** Model fair value at the market maker's base volatility. */
  fair: number;
  greeks: Greeks;
}

const VOL_SPREAD = 0.08;
const MIN_HALF_SPREAD = 0.002;
const INVENTORY_SCALE = 5000;
const INVENTORY_SKEW = 0.3;

/**
 * Market-maker quote for one option.
 *
 * The maker prices at the underlying's realised volatility, marks that vol up
 * to sell and down to buy, and leans its vol with inventory: when traders are
 * net long an option (the maker is short), its prices drift up, and vice versa.
 * `netLong` is the traders' aggregate position in this exact contract.
 */
export function quote(
  type: OptionType,
  strike: number,
  expiry: number,
  spot: number,
  vol: number,
  now: number,
  netLong = 0,
): Quote {
  const t = yearsBetween(now, expiry);
  const lean = Math.max(-1, Math.min(1, netLong / INVENTORY_SCALE)) * INVENTORY_SKEW;
  const fair = optionValue(type, spot, strike, vol, t);

  if (isBinary(type)) {
    // A binary's value is not monotone in volatility, so spread and lean in price instead.
    const mid = Math.min(1, Math.max(0, fair + (lean / INVENTORY_SKEW) * 0.05));
    const half = Math.max(0.003, 0.03 * Math.sqrt(mid * (1 - mid)));
    const ask = Math.min(Math.ceil((mid + half) * 1000 - 1e-9) / 1000, 1);
    const bid = Math.max(Math.floor((mid - half) * 1000 + 1e-9) / 1000, 0);
    return { bid, ask, fair, greeks: greeks(type, spot, strike, vol, t) };
  }

  const centre = vol * (1 + lean);
  const mid = optionValue(type, spot, strike, centre, t);
  const cap = maxPayoff(type, strike);

  let ask = Math.max(optionValue(type, spot, strike, centre * (1 + VOL_SPREAD), t), mid + MIN_HALF_SPREAD);
  let bid = Math.min(optionValue(type, spot, strike, centre * (1 - VOL_SPREAD), t), mid - MIN_HALF_SPREAD);
  ask = Math.min(Math.ceil(ask * 1000 - 1e-9) / 1000, cap);
  bid = Math.max(Math.floor(bid * 1000 + 1e-9) / 1000, 0);
  if (bid >= ask) bid = Math.max(ask - 0.001, 0);

  return { bid, ask, fair, greeks: greeks(type, spot, strike, vol, t) };
}
