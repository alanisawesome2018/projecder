"use client";

import Link from "next/link";
import { useState } from "react";
import { usePortfolio } from "@/components/Providers";
import { VenueBadge } from "@/components/VenueBadge";
import { cents, dateTime, optionLabel, signedUsd, timeLeft, usd } from "@/lib/format";

const pnlClass = (x: number | null) => (x == null || x === 0 ? "" : x > 0 ? "text-good" : "text-bad");

function Card({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded border border-line bg-surface px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={`num mt-1 text-xl ${tone ?? ""}`}>{value}</div>
    </div>
  );
}

export default function PortfolioPage() {
  const { portfolio: p, refresh, reset } = usePortfolio();
  const [closing, setClosing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  if (!p) return <p className="py-16 text-center text-muted">Loading portfolio…</p>;

  const now = p.now;
  const total = p.equity - p.startingCash;

  const close = async (pos: (typeof p.open)[number]) => {
    setClosing(pos.key);
    setError(null);
    try {
      const res = await fetch("/api/trade", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          venue: pos.venue,
          marketId: pos.marketId,
          type: pos.type,
          strike: pos.strike,
          expiry: pos.expiry,
          side: pos.qty > 0 ? "sell" : "buy",
          qty: Math.abs(pos.qty),
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Could not close the position");
      await refresh();
    } catch (err) {
      setError(`${optionLabel(pos.type, pos.strike)}: ${(err as Error).message}`);
    } finally {
      setClosing(null);
    }
  };

  const th = "px-3 py-2 font-normal";
  const td = "px-3 py-2.5";

  return (
    <div>
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight">Portfolio</h1>
        {confirmReset ? (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted">Erase all positions and history?</span>
            <button
              onClick={async () => {
                await reset();
                setConfirmReset(false);
              }}
              className="rounded border border-bad px-2.5 py-1 text-bad"
            >
              Reset account
            </button>
            <button onClick={() => setConfirmReset(false)} className="rounded border border-line px-2.5 py-1">
              Cancel
            </button>
          </div>
        ) : (
          <button
            onClick={() => setConfirmReset(true)}
            className="rounded border border-line px-2.5 py-1 text-sm text-muted hover:text-ink"
          >
            Reset paper account
          </button>
        )}
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card label="Equity" value={usd(p.equity)} />
        <Card label="Total profit or loss" value={signedUsd(total)} tone={pnlClass(total)} />
        <Card label="Free cash" value={usd(p.free)} />
        <Card label="Collateral locked" value={usd(p.locked)} />
      </div>

      {error && <p className="mt-3 rounded border border-line bg-surface px-3 py-2 text-sm text-bad">✕ {error}</p>}

      <h2 className="mt-7 text-sm font-medium">Open positions</h2>
      <div className="mt-2 overflow-x-auto rounded border border-line bg-surface">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted">
            <tr className="border-b border-line">
              <th className={th}>Market</th>
              <th className={th}>Option</th>
              <th className={`${th} text-right`}>Expires in</th>
              <th className={`${th} text-right`}>Contracts</th>
              <th className={`${th} text-right`}>Spot</th>
              <th className={`${th} text-right`}>Mark</th>
              <th className={`${th} text-right`}>Value</th>
              <th className={`${th} text-right`}>Profit or loss</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {p.open.map((pos) => (
              <tr key={pos.key} className="border-b border-line last:border-0">
                <td className={`${td} max-w-xs`}>
                  <div className="flex items-center gap-2">
                    <VenueBadge venue={pos.venue} />
                    <Link
                      href={`/market/${pos.venue}/${encodeURIComponent(pos.marketId)}`}
                      className="truncate hover:text-accent"
                      title={pos.title}
                    >
                      {pos.title}
                    </Link>
                  </div>
                </td>
                <td className={`${td} whitespace-nowrap`}>{optionLabel(pos.type, pos.strike)}</td>
                <td className={`${td} num text-right`} title={dateTime(pos.expiry)}>
                  {timeLeft(pos.expiry, now)}
                </td>
                <td className={`${td} num text-right`}>{pos.qty > 0 ? `+${pos.qty}` : `−${-pos.qty}`}</td>
                <td className={`${td} num text-right text-muted`}>{cents(pos.spot)}</td>
                <td className={`${td} num text-right`}>{cents(pos.mark)}</td>
                <td className={`${td} num text-right`}>{usd(pos.value)}</td>
                <td className={`${td} num text-right ${pnlClass(pos.pnl)}`}>{signedUsd(pos.pnl)}</td>
                <td className={`${td} text-right`}>
                  <button
                    onClick={() => close(pos)}
                    disabled={closing === pos.key || pos.expiry - now < 300}
                    title={pos.expiry - now < 300 ? "Trading has stopped; this settles at expiry" : undefined}
                    className="rounded border border-line px-2.5 py-1 text-xs hover:border-accent hover:text-accent disabled:opacity-40"
                  >
                    {closing === pos.key ? "Closing…" : "Close"}
                  </button>
                </td>
              </tr>
            ))}
            {!p.open.length && (
              <tr>
                <td colSpan={9} className="px-3 py-8 text-center text-muted">
                  No open positions.{" "}
                  <Link href="/" className="text-accent">
                    Browse markets
                  </Link>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {p.closed.length > 0 && (
        <>
          <h2 className="mt-7 text-sm font-medium">Closed and settled</h2>
          <div className="mt-2 overflow-x-auto rounded border border-line bg-surface">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted">
                <tr className="border-b border-line">
                  <th className={th}>Market</th>
                  <th className={th}>Option</th>
                  <th className={th}>Outcome</th>
                  <th className={`${th} text-right`}>Profit or loss</th>
                </tr>
              </thead>
              <tbody>
                {p.closed.map((c) => (
                  <tr key={c.key} className="border-b border-line last:border-0">
                    <td className={`${td} max-w-md truncate`} title={c.title}>
                      {c.title}
                    </td>
                    <td className={`${td} whitespace-nowrap`}>{optionLabel(c.type, c.strike)}</td>
                    <td className={`${td} text-muted`}>
                      {c.settlePrice == null
                        ? "Closed before expiry"
                        : `Settled at ${cents(c.settlePrice)}, ${c.qty > 0 ? "+" : "−"}${Math.abs(c.qty)} contracts paid ${signedUsd(c.payout)}`}
                    </td>
                    <td className={`${td} num text-right ${pnlClass(c.pnl)}`}>{signedUsd(c.pnl)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {p.trades.length > 0 && (
        <>
          <h2 className="mt-7 text-sm font-medium">Recent trades</h2>
          <div className="mt-2 overflow-x-auto rounded border border-line bg-surface">
            <table className="w-full text-sm">
              <tbody>
                {(p.trades as { id: number; title: string; type: string; strike: number; side: string; qty: number; price: number; ts: number }[]).map((t) => (
                  <tr key={t.id} className="border-b border-line last:border-0">
                    <td className={`${td} whitespace-nowrap text-muted`}>{dateTime(t.ts)}</td>
                    <td className={`${td} whitespace-nowrap`}>
                      {t.side === "buy" ? "Bought" : "Sold"} {t.qty} × {optionLabel(t.type, t.strike)}
                    </td>
                    <td className={`${td} max-w-md truncate text-muted`} title={t.title}>
                      {t.title}
                    </td>
                    <td className={`${td} num text-right`}>{cents(t.price)}</td>
                    <td className={`${td} num text-right`}>{usd(t.qty * t.price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
