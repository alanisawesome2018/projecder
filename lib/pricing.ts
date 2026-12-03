/**
 * Option pricing for an underlying that is a probability (a prediction-market
 * YES price in (0,1)).
 *
 * Model: the log-odds X = logit(p) follow a Brownian motion with volatility
 * `sigma` (annualised, in log-odds units). The drift is not a free parameter:
 * a prediction-market price is a martingale, so we solve for the drift that
 * makes E[p_T] = p_0. Prices are then plain expectations of the payoff
 * (interest rates are taken as zero), computed by quadrature.
 *
 * This is Black-Scholes with the log transform swapped for logit, which keeps
 * the price inside (0,1) and gives the right bimodal behaviour near resolution.
 */

/**
 * call / put: vanilla options paying the distance between price and strike.
 * above / below: binary options paying a flat $1 if the YES price finishes
 * at or above (respectively below) the strike.
 */
export type OptionType = "call" | "put" | "above" | "below";
export const OPTION_TYPES: OptionType[] = ["call", "put", "above", "below"];
export const isBinary = (t: OptionType) => t === "above" || t === "below";

export const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
export const logit = (p: number) => Math.log(p / (1 - p));
const clampP = (p: number) => Math.min(0.999, Math.max(0.001, p));

// Simpson quadrature nodes over a standard normal, z in [-7, 7].
const NODES = 401;
const ZMAX = 7;
const Z: number[] = [];
const W: number[] = [];
{
  const dz = (2 * ZMAX) / (NODES - 1);
  let total = 0;
  for (let i = 0; i < NODES; i++) {
    const z = -ZMAX + i * dz;
    const simpson = i === 0 || i === NODES - 1 ? 1 : i % 2 === 1 ? 4 : 2;
    const w = simpson * Math.exp(-0.5 * z * z);
    Z.push(z);
    W.push(w);
    total += w;
  }
  for (let i = 0; i < NODES; i++) W[i] /= total;
}

function meanPrice(m: number, s: number) {
  let acc = 0;
  for (let i = 0; i < NODES; i++) acc += W[i] * sigmoid(m + s * Z[i]);
  return acc;
}

const driftCache = new Map<string, number>();

/** Mean of X_T such that E[sigmoid(X_T)] = p0, where X_T ~ N(m, s^2). */
function solveMean(p0: number, s: number) {
  const key = `${p0.toFixed(6)}|${s.toFixed(6)}`;
  const hit = driftCache.get(key);
  if (hit !== undefined) return hit;
  const bound = Math.abs(logit(p0)) * (1 + s) + 5 * s + 10;
  let lo = -bound;
  let hi = bound;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (meanPrice(mid, s) < p0) lo = mid;
    else hi = mid;
  }
  const m = (lo + hi) / 2;
  if (driftCache.size > 20000) driftCache.clear();
  driftCache.set(key, m);
  return m;
}

/** Fair value of a European call paying max(p_T - K, 0). tYears >= 0. */
function callValue(p0: number, K: number, sigma: number, tYears: number) {
  p0 = clampP(p0);
  const s = sigma * Math.sqrt(Math.max(tYears, 0));
  if (s < 1e-4) return Math.max(p0 - K, 0);
  const m = solveMean(p0, s);
  let acc = 0;
  for (let i = 0; i < NODES; i++) {
    const payoff = sigmoid(m + s * Z[i]) - K;
    if (payoff > 0) acc += W[i] * payoff;
  }
  return Math.max(acc, p0 - K, 0);
}

/** Standard normal CDF (Abramowitz-Stegun 7.1.26, error below 1e-7). */
function normCdf(x: number) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) * Math.SQRT1_2);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-0.5 * x * x);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/** Probability that the price finishes at or above K: the value of an "above" binary. */
function aboveValue(p0: number, K: number, sigma: number, tYears: number) {
  p0 = clampP(p0);
  const s = sigma * Math.sqrt(Math.max(tYears, 0));
  if (s < 1e-4) return p0 >= K ? 1 : 0;
  return normCdf((solveMean(p0, s) - logit(K)) / s);
}

export function optionValue(
  type: OptionType,
  p0: number,
  K: number,
  sigma: number,
  tYears: number,
) {
  if (type === "above") return aboveValue(p0, K, sigma, tYears);
  if (type === "below") return 1 - aboveValue(p0, K, sigma, tYears);
  const call = callValue(p0, K, sigma, tYears);
  if (type === "call") return call;
  // Put-call parity holds exactly because the underlying is a martingale.
  return Math.max(call - clampP(p0) + K, 0);
}

export function payoff(type: OptionType, K: number, settle: number) {
  switch (type) {
    case "call":
      return Math.max(settle - K, 0);
    case "put":
      return Math.max(K - settle, 0);
    case "above":
      return settle >= K - 1e-9 ? 1 : 0;
    case "below":
      return settle >= K - 1e-9 ? 0 : 1;
  }
}

export const maxPayoff = (type: OptionType, K: number) =>
  type === "call" ? 1 - K : type === "put" ? K : 1;

export interface Greeks {
  /** Change in option value per $1 change in the underlying. */
  delta: number;
  gamma: number;
  /** Change in option value per 1 vol point (0.01 of sigma). */
  vega: number;
  /** Change in option value per day of time passing. */
  theta: number;
}

const YEAR = 365 * 24 * 3600;

export function greeks(
  type: OptionType,
  p0: number,
  K: number,
  sigma: number,
  tYears: number,
): Greeks {
  p0 = clampP(p0);
  const h = Math.min(0.01, p0 / 2, (1 - p0) / 2);
  const v0 = optionValue(type, p0, K, sigma, tYears);
  const up = optionValue(type, p0 + h, K, sigma, tYears);
  const dn = optionValue(type, p0 - h, K, sigma, tYears);
  const dSigma = 0.1;
  const vUp = optionValue(type, p0, K, sigma + dSigma, tYears);
  const day = 86400 / YEAR;
  const dt = Math.min(day, tYears / 2);
  const later = optionValue(type, p0, K, sigma, tYears - dt);
  return {
    delta: (up - dn) / (2 * h),
    gamma: (up - 2 * v0 + dn) / (h * h),
    vega: ((vUp - v0) / dSigma) * 0.01,
    // An option cannot lose more than it is worth in a day.
    theta: dt > 0 ? Math.max(((later - v0) / dt) * day, -v0) : 0,
  };
}

/**
 * Realised volatility of the log-odds, annualised, from a price history.
 * Uses actual time gaps so irregular sampling is fine.
 */
export function realisedVol(history: { t: number; p: number }[]) {
  const DEFAULT = 5;
  if (history.length < 12) return DEFAULT;
  let sumSq = 0;
  let sumT = 0;
  for (let i = 1; i < history.length; i++) {
    const dt = history[i].t - history[i - 1].t;
    if (dt <= 0) continue;
    const a = logit(Math.min(0.99, Math.max(0.01, history[i - 1].p)));
    const b = logit(Math.min(0.99, Math.max(0.01, history[i].p)));
    sumSq += (b - a) * (b - a);
    sumT += dt;
  }
  if (sumT <= 0) return DEFAULT;
  const vol = Math.sqrt(sumSq / (sumT / YEAR));
  return Math.min(20, Math.max(1, vol));
}

export const yearsBetween = (fromTs: number, toTs: number) =>
  Math.max(toTs - fromTs, 0) / YEAR;
