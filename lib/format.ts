/** Display helpers shared by the client pages. */

export const cents = (x: number | null | undefined, digits = 1) =>
  x == null ? "–" : `${(x * 100).toFixed(digits)}¢`;

export const usd = (x: number | null | undefined) =>
  x == null
    ? "–"
    : x.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 });

export const signedUsd = (x: number | null | undefined) =>
  x == null ? "–" : `${x >= 0 ? "+" : "−"}${usd(Math.abs(x))}`;

export const compact = (x: number) =>
  x.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 });

export function timeLeft(ts: number, now: number) {
  const s = ts - now;
  if (s <= 0) return "expired";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m`;
  return `${Math.floor(s / 86400)}d ${Math.round((s % 86400) / 3600)}h`;
}

export const dateTime = (ts: number) =>
  new Date(ts * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

export const venueName = (v: string) => (v === "polymarket" ? "Polymarket" : "Kalshi");

export const optionLabel = (type: string, strike: number) =>
  type === "above" || type === "below"
    ? `${type} ${Math.round(strike * 100)}¢ binary`
    : `${Math.round(strike * 100)}¢ ${type}`;

export const DERIVATIVE_NAMES: Record<string, string> = {
  call: "Calls",
  put: "Puts",
  above: "Binary above",
  below: "Binary below",
  straddle: "Straddles",
  strangle: "Strangles",
  "call-spread": "Call spreads",
  "put-spread": "Put spreads",
};
