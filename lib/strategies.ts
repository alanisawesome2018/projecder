/** Multi-leg strategies, built from the single-leg contracts in a chain. */

import { payoff, type OptionType } from "./pricing";

export type StrategyId = "straddle" | "strangle" | "call-spread" | "put-spread";
/** Anything tradable from one ticket: a single contract or a packaged strategy. */
export type ProductType = OptionType | StrategyId;

export const STRATEGIES: { id: StrategyId; name: string; blurb: string }[] = [
  { id: "straddle", name: "Straddle", blurb: "Call and put at one strike. Profits from a big move either way." },
  { id: "strangle", name: "Strangle", blurb: "Put below and call above. A cheaper bet on a big move." },
  { id: "call-spread", name: "Call spread", blurb: "Buy a call, sell the next strike up. A capped bet on YES rising." },
  { id: "put-spread", name: "Put spread", blurb: "Buy a put, sell the next strike down. A capped bet on YES falling." },
];

export const PRODUCT_TYPES: ProductType[] = [
  "call",
  "put",
  "above",
  "below",
  ...STRATEGIES.map((s) => s.id),
];

export const isStrategy = (t: string): t is StrategyId => STRATEGIES.some((s) => s.id === t);

export interface LegSpec {
  type: OptionType;
  strike: number;
  /** +1 if buying the product buys this leg, -1 if it sells (writes) it. */
  dir: 1 | -1;
}

/**
 * The legs of a product anchored at `strike`. Spreads and strangles use the
 * neighbouring listed strikes, so `strikes` is the chain's strike list.
 * Returns null when a needed neighbour is not listed.
 */
export function legsFor(product: ProductType, strike: number, strikes: number[]): LegSpec[] | null {
  if (!isStrategy(product)) return [{ type: product, strike, dir: 1 }];
  const sorted = [...strikes].sort((a, b) => a - b);
  const i = sorted.findIndex((k) => Math.abs(k - strike) < 1e-9);
  if (i < 0) return null;
  const up = sorted[i + 1];
  const down = sorted[i - 1];
  switch (product) {
    case "straddle":
      return [
        { type: "call", strike, dir: 1 },
        { type: "put", strike, dir: 1 },
      ];
    case "strangle":
      return up === undefined || down === undefined
        ? null
        : [
            { type: "put", strike: down, dir: 1 },
            { type: "call", strike: up, dir: 1 },
          ];
    case "call-spread":
      return up === undefined
        ? null
        : [
            { type: "call", strike, dir: 1 },
            { type: "call", strike: up, dir: -1 },
          ];
    case "put-spread":
      return down === undefined
        ? null
        : [
            { type: "put", strike, dir: 1 },
            { type: "put", strike: down, dir: -1 },
          ];
  }
}

const c = (k: number) => `${Math.round(k * 100)}`;

export function productLabel(product: ProductType, legs: LegSpec[]) {
  switch (product) {
    case "above":
    case "below":
      return `${product} ${c(legs[0].strike)}¢ binary`;
    case "straddle":
      return `${c(legs[0].strike)}¢ straddle`;
    case "strangle":
      return `${c(legs[0].strike)}/${c(legs[1].strike)}¢ strangle`;
    case "call-spread":
      return `${c(legs[0].strike)}/${c(legs[1].strike)}¢ call spread`;
    case "put-spread":
      return `${c(legs[0].strike)}/${c(legs[1].strike)}¢ put spread`;
    default:
      return `${c(legs[0].strike)}¢ ${product}`;
  }
}

/** Net price per unit: what you pay to buy the product and what you receive to sell it. */
export function netQuote(legs: { dir: 1 | -1; bid: number; ask: number }[]) {
  let buy = 0;
  let sell = 0;
  for (const l of legs) {
    buy += l.dir > 0 ? l.ask : -l.bid;
    sell += l.dir > 0 ? l.bid : -l.ask;
  }
  return { buy, sell };
}

/** Payoff at expiry of one unit of the product (long side). */
export const productPayoff = (legs: LegSpec[], settle: number) =>
  legs.reduce((sum, l) => sum + l.dir * payoff(l.type, l.strike, settle), 0);

/** Settlement prices worth checking for extremes: the ends, each strike, and just under each strike. */
export function criticalPrices(strikes: number[]) {
  const out = [0, 1];
  for (const k of strikes) out.push(k, Math.max(0, k - 1e-6));
  return out;
}
