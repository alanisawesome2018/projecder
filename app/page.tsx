"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Chips, Segmented, VENUE_OPTIONS } from "@/components/Filters";
import { usePoll } from "@/components/Providers";
import { VenueBadge } from "@/components/VenueBadge";
import { cents, compact } from "@/lib/format";
import { CATEGORIES, type Category, type Market, type MarketList } from "@/lib/venues";

function closes(m: Market) {
  if (!m.endTs || m.endTs * 1000 < Date.now()) return "Open-ended";
  return new Date(m.endTs * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default function MarketsPage() {
  const { data, error } = usePoll<MarketList>("/api/markets", 30_000);
  const [filter, setFilter] = useState("all");
  const [categories, setCategories] = useState<Category[]>([]);
  const [search, setSearch] = useState("");

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.markets ?? [])
      .filter((m) => filter === "all" || m.venue === filter)
      .filter((m) => !categories.length || categories.includes(m.category))
      .filter((m) => !q || `${m.title} ${m.subtitle ?? ""}`.toLowerCase().includes(q))
      .sort((a, b) => b.volume24h - a.volume24h);
  }, [data, filter, categories, search]);

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Trade options on prediction markets</h1>
      <p className="mt-1 max-w-3xl text-sm text-muted">
        Pick a live Polymarket or Kalshi market. Buy or write calls, puts and binaries on its YES
        price, quoted by an automated market maker and cash-settled at expiry.
      </p>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Segmented value={filter} onChange={setFilter} options={VENUE_OPTIONS} />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search markets"
          className="w-64 rounded border border-line bg-surface px-3 py-1.5 text-sm outline-none placeholder:text-muted focus:border-accent"
        />
        {data && <span className="text-xs text-muted">{rows.length} markets</span>}
        <Link href="/screener" className="ml-auto text-sm text-accent hover:underline">
          Search individual contracts →
        </Link>
      </div>
      <div className="mt-3">
        <Chips label="Product type" options={CATEGORIES} selected={categories} onChange={setCategories} />
      </div>

      {[...(data?.errors ?? []), ...(error ? [error] : [])].map((e) => (
        <p key={e} className="mt-3 rounded border border-line bg-surface px-3 py-2 text-sm text-bad">
          Could not load some markets ({e}). Retrying automatically.
        </p>
      ))}

      <div className="mt-4 overflow-x-auto rounded border border-line bg-surface">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted">
            <tr className="border-b border-line">
              <th className="px-3 py-2 font-normal">Venue</th>
              <th className="px-3 py-2 font-normal">Market</th>
              <th className="px-3 py-2 font-normal">Product type</th>
              <th className="px-3 py-2 text-right font-normal">YES price</th>
              <th className="px-3 py-2 text-right font-normal">24h volume</th>
              <th className="px-3 py-2 text-right font-normal">Closes</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => {
              const href = `/market/${m.venue}/${encodeURIComponent(m.id)}`;
              return (
                <tr key={`${m.venue}:${m.id}`} className="border-b border-line last:border-0 hover:bg-raised">
                  <td className="px-3 py-2.5">
                    <VenueBadge venue={m.venue} />
                  </td>
                  <td className="px-3 py-2.5">
                    <Link href={href} className="hover:text-accent">
                      {m.title}
                    </Link>
                    {m.subtitle && <span className="ml-2 text-xs text-muted">{m.subtitle}</span>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-muted">{m.category}</td>
                  <td className="num px-3 py-2.5 text-right">{cents(m.price)}</td>
                  <td className="num px-3 py-2.5 text-right text-muted">{compact(m.volume24h)}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right text-muted">{closes(m)}</td>
                  <td className="px-3 py-2.5 text-right">
                    <Link
                      href={href}
                      className="whitespace-nowrap rounded border border-line px-2.5 py-1 text-xs hover:border-accent hover:text-accent"
                    >
                      Options
                    </Link>
                  </td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={7} className="px-3 py-10 text-center text-muted">
                  {data ? "No markets match." : "Loading live markets…"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
