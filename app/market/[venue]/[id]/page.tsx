"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import { LineChart } from "@/components/LineChart";
import { usePoll, usePortfolio } from "@/components/Providers";
import { VenueBadge } from "@/components/VenueBadge";
import { cents, dateTime, optionLabel, signedUsd, timeLeft, usd } from "@/lib/format";
import type { Quote } from "@/lib/options";
import { isBinary, type OptionType } from "@/lib/pricing";
import {
  PRODUCT_TYPES,
  STRATEGIES,
  criticalPrices,
  isStrategy,
  legsFor,
  netQuote,
  productLabel,
  productPayoff,
  type LegSpec,
  type ProductType,
} from "@/lib/strategies";
import type { Market, PricePoint } from "@/lib/venues";

type Side = "buy" | "sell";
type Leg = Quote & { key: string };
type ChainRow = { strike: number } & Record<OptionType, Leg>;
type PricedLeg = LegSpec & { quote: Leg };
type Kind = "vanilla" | "binary" | "strategy";

interface MarketData {
  market: Market;
  history: PricePoint[];
  vol: number;
  now: number;
  expiries: { expiry: number; rows: ChainRow[] }[];
}
interface Selection {
  type: ProductType;
  strike: number;
  side: Side;
}

const KINDS: [Kind, string][] = [
  ["vanilla", "Calls and puts"],
  ["binary", "Binaries"],
  ["strategy", "Strategies"],
];
const kindOf = (t: ProductType): Kind =>
  isStrategy(t) ? "strategy" : isBinary(t) ? "binary" : "vanilla";
const DEFAULT_TYPE: Record<Kind, ProductType> = { vanilla: "call", binary: "above", strategy: "straddle" };

const fmtDelta = (d: number) => (Math.abs(d) < 0.005 ? "0.00" : d.toFixed(2));

/** A contract requested in the URL (links from the screener). */
function linkedContract(): { sel: Selection; expiry: number } | null {
  if (typeof window === "undefined") return null;
  const p = new URLSearchParams(window.location.search);
  const type = p.get("type") as ProductType | null;
  const strike = Number(p.get("strike"));
  const expiry = Number(p.get("expiry"));
  if (!type || !PRODUCT_TYPES.includes(type) || !strike || !expiry) return null;
  return { sel: { type, strike, side: "buy" }, expiry };
}

/** The legs of a product at a strike, with live quotes from the chain; null if not listed. */
function priceLegs(type: ProductType, strike: number, rows: ChainRow[]): PricedLeg[] | null {
  const legs = legsFor(type, strike, rows.map((r) => r.strike));
  if (!legs) return null;
  const out: PricedLeg[] = [];
  for (const l of legs) {
    const row = rows.find((r) => Math.abs(r.strike - l.strike) < 1e-9);
    if (!row) return null;
    out.push({ ...l, quote: row[l.type] });
  }
  return out;
}

const net = (legs: PricedLeg[]) =>
  netQuote(legs.map((l) => ({ dir: l.dir, bid: l.quote.bid, ask: l.quote.ask })));

export default function MarketPage() {
  const params = useParams<{ venue: string; id: string }>();
  const id = decodeURIComponent(params.id);
  const { data, error, reload } = usePoll<MarketData>(
    `/api/market/${params.venue}/${encodeURIComponent(id)}`,
    5000,
  );
  const { portfolio, refresh } = usePortfolio();
  const [linked] = useState(linkedContract);
  const [expiryPick, setExpiryPick] = useState<number | null>(linked?.expiry ?? null);
  const [picked, setSel] = useState<Selection | null>(linked?.sel ?? null);
  const [kind, setKind] = useState<Kind>(linked ? kindOf(linked.sel.type) : "vanilla");

  const held = useMemo(
    () => new Map((portfolio?.open ?? []).map((p) => [p.key, p.qty])),
    [portfolio],
  );

  if (!data) {
    return <p className="py-16 text-center text-muted">{error ?? "Loading market…"}</p>;
  }

  const { market, history, vol, now, expiries } = data;
  const active = expiries.find((e) => e.expiry === expiryPick) ?? expiries[0] ?? null;
  const rows = active?.rows ?? [];

  // Until the user picks something (or if their pick is not listed in this view),
  // show a ticket for buying the product nearest the money.
  let sel: Selection | null = null;
  let selLegs: PricedLeg[] | null = null;
  if (picked && kindOf(picked.type) === kind) {
    selLegs = priceLegs(picked.type, picked.strike, rows);
    if (selLegs) sel = picked;
  }
  if (!sel && rows.length) {
    const nearest = rows.reduce((a, b) =>
      Math.abs(b.strike - market.price) < Math.abs(a.strike - market.price) ? b : a,
    );
    sel = { type: DEFAULT_TYPE[kind], strike: nearest.strike, side: "buy" };
    selLegs = priceLegs(sel.type, sel.strike, rows);
    if (!selLegs) sel = null;
  }

  const priceButton = (
    key: string,
    type: ProductType,
    strike: number,
    side: Side,
    price: number | null,
    title: string,
  ) => {
    const chosen = sel?.strike === strike && sel.type === type && sel.side === side;
    const disabled = price === null || (side === "sell" && price <= 0);
    return (
      <td key={key} className="p-1 text-right">
        <button
          disabled={disabled}
          onClick={() => setSel({ type, strike, side })}
          title={title}
          className={`num w-full rounded px-2 py-1 text-right ${
            chosen ? "bg-accent text-white" : disabled ? "text-muted/50" : "hover:bg-raised hover:text-accent"
          }`}
        >
          {disabled ? "–" : cents(price)}
        </button>
      </td>
    );
  };

  const cell = (row: ChainRow, type: OptionType, side: Side) =>
    priceButton(
      `${type}:${side}`,
      type,
      row.strike,
      side,
      side === "buy" ? row[type].ask : row[type].bid,
      `${side === "buy" ? "Buy" : "Sell"} the ${optionLabel(type, row.strike)}`,
    );

  const strategyCell = (row: ChainRow, type: ProductType) => {
    const legs = priceLegs(type, row.strike, rows);
    return priceButton(
      type,
      type,
      row.strike,
      "buy",
      legs ? net(legs).buy : null,
      legs ? `Buy the ${productLabel(type, legs)}` : "Needs a neighbouring strike",
    );
  };

  const heldBadge = (leg: Leg) => {
    const q = held.get(leg.key);
    if (!q) return null;
    return (
      <span className="num ml-1 rounded bg-raised px-1 text-[11px] text-muted" title="Your position">
        {q > 0 ? `+${q}` : `−${-q}`}
      </span>
    );
  };

  const [left, right]: [OptionType, OptionType] = kind === "binary" ? ["above", "below"] : ["call", "put"];
  const th = "px-3 py-1 text-right font-normal";

  return (
    <div>
      <Link href="/" className="text-sm text-muted hover:text-ink">
        ← All markets
      </Link>

      <div className="mt-3 flex flex-wrap items-start gap-x-8 gap-y-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <VenueBadge venue={market.venue} />
            <span className="text-xs text-muted">{market.category}</span>
            <a href={market.url} target="_blank" rel="noreferrer" className="text-xs text-muted hover:text-accent">
              View on venue ↗
            </a>
          </div>
          <h1 className="mt-2 text-xl font-semibold tracking-tight">{market.title}</h1>
          {market.subtitle && <p className="text-sm text-muted">{market.subtitle}</p>}
        </div>
        <Stat label="YES price" value={cents(market.price)} big />
        <Stat
          label="Bid / ask"
          value={market.bid != null && market.ask != null ? `${cents(market.bid)} / ${cents(market.ask)}` : "–"}
        />
        <Stat label="Volatility" value={`${(vol * 100).toFixed(0)}%`} hint="Annualised, on the log-odds, from the past week" />
      </div>

      {error && (
        <p className="mt-3 rounded border border-line bg-surface px-3 py-2 text-sm text-bad">
          Live update failed ({error}). Showing the last quotes; retrying.
        </p>
      )}

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          <section className="rounded border border-line bg-surface p-4">
            <h2 className="mb-2 text-sm font-medium">YES price, past week</h2>
            <LineChart
              data={history.map((h) => ({ x: h.t, y: h.p }))}
              xFormat={dateTime}
              yFormat={(y) => cents(y, 1)}
              ariaLabel="YES price over the past week"
            />
          </section>

          <section className="rounded border border-line bg-surface p-4">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-sm font-medium">Options chain</h2>
              <div className="flex rounded border border-line p-0.5 text-xs">
                {KINDS.map(([k, name]) => (
                  <button
                    key={k}
                    onClick={() => setKind(k)}
                    aria-pressed={kind === k}
                    className={`rounded px-2.5 py-1 ${kind === k ? "bg-raised text-ink" : "text-muted hover:text-ink"}`}
                  >
                    {name}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-1">
                {expiries.map((e) => (
                  <button
                    key={e.expiry}
                    onClick={() => setExpiryPick(e.expiry)}
                    title={`Expires ${dateTime(e.expiry)}`}
                    className={`rounded border px-2.5 py-1 text-xs ${
                      active?.expiry === e.expiry
                        ? "border-accent text-ink"
                        : "border-line text-muted hover:text-ink"
                    }`}
                  >
                    {timeLeft(e.expiry, now)}
                  </button>
                ))}
              </div>
              {active && <span className="text-xs text-muted">Expires {dateTime(active.expiry)}</span>}
            </div>

            {!active ? (
              <p className="py-8 text-center text-sm text-muted">
                {market.resolved
                  ? "This market has resolved. Open positions settle at the final price."
                  : "No expiries are listed: this market closes too soon."}
              </p>
            ) : kind === "strategy" ? (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm">
                  <thead className="text-xs text-muted">
                    <tr className="border-b border-line">
                      <th className="px-2 py-1 text-center font-normal">Strike</th>
                      {STRATEGIES.map((s) => (
                        <th key={s.id} className={th} title={s.blurb}>
                          {s.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.strike} className="border-b border-line/60 last:border-0">
                        <td className="num bg-raised px-2 py-1.5 text-center font-medium">
                          {Math.round(row.strike * 100)}¢
                        </td>
                        {STRATEGIES.map((s) => strategyCell(row, s.id))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <ul className="mt-3 space-y-0.5 text-xs text-muted">
                  {STRATEGIES.map((s) => (
                    <li key={s.id}>
                      <span className="text-ink">{s.name}:</span> {s.blurb}
                    </li>
                  ))}
                  <li>Prices are the net cost to buy one unit. All legs fill together or not at all.</li>
                </ul>
              </div>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm">
                  <thead className="text-xs text-muted">
                    <tr>
                      <th colSpan={3} className="pb-1 text-center font-normal">
                        {kind === "binary" ? "Above: pays $1 if YES is at or above the strike" : "Calls"}
                      </th>
                      <th />
                      <th colSpan={3} className="pb-1 text-center font-normal">
                        {kind === "binary" ? "Below: pays $1 if YES is below the strike" : "Puts"}
                      </th>
                    </tr>
                    <tr className="border-b border-line">
                      <th className="px-2 py-1 text-right font-normal">Delta</th>
                      <th className={th}>Bid</th>
                      <th className={th}>Ask</th>
                      <th className="px-2 py-1 text-center font-normal">Strike</th>
                      <th className={th}>Bid</th>
                      <th className={th}>Ask</th>
                      <th className="px-2 py-1 text-right font-normal">Delta</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.strike} className="border-b border-line/60 last:border-0">
                        <td className="num px-2 text-right text-muted">
                          {heldBadge(row[left])} {fmtDelta(row[left].greeks.delta)}
                        </td>
                        {cell(row, left, "sell")}
                        {cell(row, left, "buy")}
                        <td className="num bg-raised px-2 py-1.5 text-center font-medium">
                          {Math.round(row.strike * 100)}¢
                        </td>
                        {cell(row, right, "sell")}
                        {cell(row, right, "buy")}
                        <td className="num px-2 text-right text-muted">
                          {fmtDelta(row[right].greeks.delta)} {heldBadge(row[right])}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-xs text-muted">
                  Click an ask to buy or a bid to sell.{" "}
                  {kind === "binary"
                    ? "A binary pays a flat $1 per contract if the YES price finishes on its side of the strike, and nothing otherwise."
                    : "A call pays the YES price minus the strike at expiry, if positive; a put pays the strike minus the YES price."}{" "}
                  Trading stops 5 minutes before expiry.
                </p>
              </div>
            )}
          </section>
        </div>

        <aside className="lg:sticky lg:top-4 lg:self-start">
          {sel && selLegs && active ? (
            <Ticket
              key={`${sel.type}:${sel.strike}:${active.expiry}:${sel.side}`}
              market={market}
              type={sel.type}
              legs={selLegs}
              side={sel.side}
              expiry={active.expiry}
              now={now}
              position={selLegs.length === 1 ? (held.get(selLegs[0].quote.key) ?? 0) : 0}
              freeCash={portfolio?.free ?? 0}
              onSide={(side) => setSel({ type: sel.type, strike: sel.strike, side })}
              onDone={async () => {
                await Promise.all([reload(), refresh()]);
              }}
            />
          ) : (
            <div className="rounded border border-line bg-surface p-4 text-sm text-muted">
              No options are listed for this market right now.
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function Stat({ label, value, hint, big }: { label: string; value: string; hint?: string; big?: boolean }) {
  return (
    <div title={hint}>
      <div className="text-xs text-muted">{label}</div>
      <div className={`num ${big ? "text-2xl font-semibold" : "text-base"}`}>{value}</div>
    </div>
  );
}

function Ticket({
  market,
  type,
  legs,
  side,
  expiry,
  now,
  position,
  freeCash,
  onSide,
  onDone,
}: {
  market: Market;
  type: ProductType;
  legs: PricedLeg[];
  side: Side;
  expiry: number;
  now: number;
  position: number;
  freeCash: number;
  onSide: (s: Side) => void;
  onDone: () => Promise<void>;
}) {
  const [qtyText, setQtyText] = useState("100");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const label = productLabel(type, legs);
  const qty = Math.max(0, Math.floor(Number(qtyText) || 0));
  const buying = side === "buy";
  const quote = net(legs);
  const price = buying ? quote.buy : quote.sell;
  const canSell = quote.sell > 0;
  const total = qty * price;
  const sign = buying ? 1 : -1;
  const hasBinary = legs.some((l) => isBinary(l.type));

  // Profit or loss at expiry across settlement prices, with exact points at each strike.
  const xs = new Set<number>(criticalPrices(legs.map((l) => l.strike)));
  for (let i = 0; i <= 200; i++) xs.add(i / 200);
  const curve = [...xs]
    .sort((a, b) => a - b)
    .map((x) => ({ x, y: sign * qty * (productPayoff(legs, x) - price) }));

  const maxProfit = Math.max(...curve.map((p) => p.y));
  const maxLoss = -Math.min(...curve.map((p) => p.y));
  const breakevens: number[] = [];
  if (!hasBinary) {
    for (let i = 1; i < curve.length; i++) {
      const a = curve[i - 1];
      const b = curve[i];
      if ((a.y < 0 && b.y >= 0) || (a.y >= 0 && b.y < 0)) {
        breakevens.push(a.x + ((0 - a.y) / (b.y - a.y)) * (b.x - a.x));
      }
    }
  }
  const sum = (pick: (l: PricedLeg) => number) => legs.reduce((s, l) => s + l.dir * pick(l), 0);

  const submit = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/trade", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          venue: market.venue,
          marketId: market.id,
          expiry,
          side,
          qty,
          legs: legs.map((l) => ({ type: l.type, strike: l.strike, dir: l.dir })),
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Trade failed");
      setMsg({
        ok: true,
        text: `${buying ? "Bought" : "Sold"} ${body.qty} × ${label} at ${cents(body.price)} for ${usd(body.total)}.`,
      });
      await onDone();
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const row = (name: string, value: string) => (
    <div className="flex justify-between gap-3 py-1">
      <span className="text-muted">{name}</span>
      <span className="num text-right">{value}</span>
    </div>
  );

  return (
    <div className="rounded border border-line bg-surface p-4 text-sm">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-base font-medium">{label}</h2>
        <span className="whitespace-nowrap text-xs text-muted">expires in {timeLeft(expiry, now)}</span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-1 rounded border border-line p-0.5">
        {(["buy", "sell"] as Side[]).map((s) => (
          <button
            key={s}
            onClick={() => onSide(s)}
            disabled={s === "sell" && !canSell}
            className={`rounded py-1.5 disabled:opacity-40 ${side === s ? "bg-raised text-ink" : "text-muted hover:text-ink"}`}
          >
            {s === "buy" ? `Buy at ${cents(quote.buy)}` : canSell ? `Sell at ${cents(quote.sell)}` : "No bid"}
          </button>
        ))}
      </div>

      {legs.length > 1 && (
        <ul className="mt-3 space-y-1 rounded border border-line px-3 py-2 text-xs">
          {legs.map((l) => {
            const legBuy = l.dir > 0 === buying;
            return (
              <li key={`${l.type}:${l.strike}`} className="flex justify-between">
                <span>
                  {legBuy ? "Buy" : "Sell"} {optionLabel(l.type, l.strike)}
                </span>
                <span className="num text-muted">{cents(legBuy ? l.quote.ask : l.quote.bid)}</span>
              </li>
            );
          })}
        </ul>
      )}

      <label className="mt-3 block">
        <span className="text-xs text-muted">{legs.length > 1 ? "Units (contracts per leg)" : "Contracts"}</span>
        <input
          type="number"
          min={1}
          step={1}
          value={qtyText}
          onChange={(e) => setQtyText(e.target.value)}
          className="num mt-1 w-full rounded border border-line bg-bg px-3 py-2 outline-none focus:border-accent"
        />
      </label>
      <div className="mt-2 flex gap-1">
        {[10, 100, 500, 1000].map((n) => (
          <button
            key={n}
            onClick={() => setQtyText(String(n))}
            className="num flex-1 rounded border border-line py-1 text-xs text-muted hover:text-ink"
          >
            {n}
          </button>
        ))}
      </div>

      <div className="mt-3 border-t border-line pt-2">
        {row(buying ? "Cost" : "Premium received", usd(total))}
        {row("Max profit", usd(maxProfit))}
        {row("Max loss", usd(maxLoss))}
        {hasBinary && legs.length === 1
          ? row("Pays $1 each if YES is", `${type === "above" ? "at or above" : "below"} ${cents(legs[0].strike, 0)}`)
          : breakevens.length > 0 &&
            row(
              breakevens.length > 1 ? "Breakeven YES prices" : "Breakeven YES price",
              breakevens.map((b) => cents(b)).join(" and "),
            )}
        {position !== 0 && row("Your position", `${position > 0 ? "+" : "−"}${Math.abs(position)}`)}
        {row("Free cash", usd(freeCash))}
      </div>

      <div className="mt-3 border-t border-line pt-3">
        <div className="mb-1 text-xs text-muted">Profit or loss at expiry, by settlement YES price</div>
        <LineChart
          data={curve}
          height={170}
          xFormat={(x) => cents(x, 0)}
          yFormat={(y) => signedUsd(y).replace(".00", "")}
          marks={[{ x: market.price, label: `Spot ${cents(market.price)}` }]}
          zeroLine
          ariaLabel="Profit or loss at expiry by settlement price"
        />
      </div>

      <div className="mt-3 grid grid-cols-4 gap-2 border-t border-line pt-3 text-center">
        {(
          [
            ["Delta", fmtDelta(sum((l) => l.quote.greeks.delta)), "Price change per $1 move in the YES price"],
            ["Gamma", sum((l) => l.quote.greeks.gamma).toFixed(2), "Change in delta per $1 move in the YES price"],
            ["Theta", cents(sum((l) => l.quote.greeks.theta), 2), "Price change per day of time passing"],
            ["Vega", cents(sum((l) => l.quote.greeks.vega), 2), "Price change per one volatility point"],
          ] as const
        ).map(([name, value, hint]) => (
          <div key={name} title={hint}>
            <div className="text-xs text-muted">{name}</div>
            <div className="num text-xs">{value}</div>
          </div>
        ))}
      </div>

      <button
        onClick={submit}
        disabled={busy || qty < 1 || (!buying && !canSell)}
        className="mt-4 w-full rounded bg-accent py-2.5 font-medium text-white hover:brightness-110 disabled:opacity-40"
      >
        {busy ? "Placing…" : `${buying ? "Buy" : "Sell"} ${qty || ""} × ${label}`}
      </button>
      {msg && (
        <p className={`mt-2 text-xs ${msg.ok ? "text-ink" : "text-bad"}`} role="status">
          {msg.ok ? "✓ " : "✕ "}
          {msg.text}
        </p>
      )}
    </div>
  );
}
