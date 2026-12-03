"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Chips, Segmented, Select, VENUE_OPTIONS } from "@/components/Filters";
import { usePoll } from "@/components/Providers";
import { VenueBadge } from "@/components/VenueBadge";
import { DERIVATIVE_NAMES, cents, compact, timeLeft } from "@/lib/format";
import type { Contract } from "@/lib/screener";
import { PRODUCT_TYPES, type ProductType } from "@/lib/strategies";
import { CATEGORIES, type Category } from "@/lib/venues";

interface Result {
  now: number;
  total: number;
  markets: number;
  contracts: Contract[];
}

const MONEYNESS_NAMES: Record<string, string> = {
  itm: "In the money",
  atm: "At the money",
  otm: "Out of the money",
};

export default function ScreenerPage() {
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [types, setTypes] = useState<ProductType[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [venue, setVenue] = useState("all");
  const [maxDays, setMaxDays] = useState("");
  const [moneyness, setMoneyness] = useState("any");
  const [maxAsk, setMaxAsk] = useState("");
  const [sort, setSort] = useState("volume");

  useEffect(() => {
    const id = setTimeout(() => setDebounced(search.trim()), 250);
    return () => clearTimeout(id);
  }, [search]);

  const params = new URLSearchParams({
    q: debounced,
    types: types.join(","),
    categories: categories.join(","),
    venue,
    maxDays,
    moneyness,
    maxAsk,
    sort,
    limit: "150",
  });
  const { data, error } = usePoll<Result>(`/api/screener?${params}`, 20_000);

  const filtersOn =
    debounced || types.length || categories.length || venue !== "all" || maxDays || moneyness !== "any" || maxAsk;
  const clear = () => {
    setSearch("");
    setTypes([]);
    setCategories([]);
    setVenue("all");
    setMaxDays("");
    setMoneyness("any");
    setMaxAsk("");
  };

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Contract screener</h1>
      <p className="mt-1 max-w-3xl text-sm text-muted">
        Search every listed derivative across Polymarket and Kalshi markets. Filter by derivative type,
        product type, venue, expiry, moneyness and price.
      </p>

      <div className="mt-5 space-y-3 rounded border border-line bg-surface p-4">
        <div className="flex flex-wrap items-center gap-3">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by market, e.g. fed rates, election, bitcoin"
            className="w-full max-w-md rounded border border-line bg-bg px-3 py-2 text-sm outline-none placeholder:text-muted focus:border-accent"
          />
          <Segmented value={venue} onChange={setVenue} options={VENUE_OPTIONS} />
          {filtersOn ? (
            <button onClick={clear} className="text-xs text-muted underline hover:text-ink">
              Clear filters
            </button>
          ) : null}
        </div>
        <Chips label="Derivative type" options={PRODUCT_TYPES} selected={types} onChange={setTypes} names={DERIVATIVE_NAMES} />
        <Chips label="Product type" options={CATEGORIES} selected={categories} onChange={setCategories} />
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <Select
            label="Expires within"
            value={maxDays}
            onChange={setMaxDays}
            options={[
              ["", "Any time"],
              ["0.0417", "1 hour"],
              ["1.2", "1 day"],
              ["3.2", "3 days"],
              ["7.2", "1 week"],
            ]}
          />
          <Select
            label="Moneyness"
            value={moneyness}
            onChange={setMoneyness}
            options={[["any", "Any"], ...Object.entries(MONEYNESS_NAMES)] as [string, string][]}
          />
          <label className="flex items-center gap-2 text-xs text-muted">
            Max price
            <span className="flex items-center rounded border border-line bg-surface focus-within:border-accent">
              <input
                type="number"
                min={0}
                step={0.5}
                value={maxAsk}
                onChange={(e) => setMaxAsk(e.target.value)}
                placeholder="any"
                className="num w-16 bg-transparent px-2 py-1.5 text-sm text-ink outline-none placeholder:text-muted"
              />
              <span className="pr-2 text-sm">¢</span>
            </span>
          </label>
          <Select
            label="Sort by"
            value={sort}
            onChange={setSort}
            options={[
              ["volume", "Underlying volume"],
              ["expiry", "Soonest expiry"],
              ["cheapest", "Lowest price"],
              ["priciest", "Highest price"],
              ["delta", "Largest delta"],
            ]}
          />
        </div>
      </div>

      {error && (
        <p className="mt-3 rounded border border-line bg-surface px-3 py-2 text-sm text-bad">
          Could not load contracts ({error}). Retrying automatically.
        </p>
      )}

      <p className="mt-4 text-xs text-muted">
        {data
          ? `${data.total.toLocaleString()} contracts on ${data.markets} markets${
              data.total > data.contracts.length ? `, showing the first ${data.contracts.length}` : ""
            }`
          : "Pricing every contract on every market. The first load takes a few seconds…"}
      </p>

      <div className="mt-2 overflow-x-auto rounded border border-line bg-surface">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted">
            <tr className="border-b border-line">
              <th className="px-3 py-2 font-normal">Venue</th>
              <th className="px-3 py-2 font-normal">Market</th>
              <th className="px-3 py-2 font-normal">Product type</th>
              <th className="px-3 py-2 font-normal">Contract</th>
              <th className="px-3 py-2 text-right font-normal">Expires in</th>
              <th className="px-3 py-2 text-right font-normal">Spot</th>
              <th className="px-3 py-2 text-right font-normal">Bid</th>
              <th className="px-3 py-2 text-right font-normal">Ask</th>
              <th className="px-3 py-2 text-right font-normal">Delta</th>
              <th className="px-3 py-2 text-right font-normal">24h volume</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {data?.contracts.map((c) => {
              const href = `/market/${c.venue}/${encodeURIComponent(c.marketId)}?type=${c.type}&strike=${c.strike}&expiry=${c.expiry}`;
              return (
                <tr key={c.key} className="border-b border-line last:border-0 hover:bg-raised">
                  <td className="px-3 py-2">
                    <VenueBadge venue={c.venue} />
                  </td>
                  <td className="max-w-sm px-3 py-2">
                    <Link href={href} className="line-clamp-1 hover:text-accent" title={c.title}>
                      {c.title}
                    </Link>
                    {c.subtitle && <div className="text-xs text-muted">{c.subtitle}</div>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-muted">{c.category}</td>
                  <td className="whitespace-nowrap px-3 py-2" title={MONEYNESS_NAMES[c.moneyness]}>
                    {c.label}
                  </td>
                  <td className="num whitespace-nowrap px-3 py-2 text-right">{timeLeft(c.expiry, data.now)}</td>
                  <td className="num px-3 py-2 text-right text-muted">{cents(c.spot)}</td>
                  <td className="num px-3 py-2 text-right">{c.bid > 0 ? cents(c.bid) : "–"}</td>
                  <td className="num px-3 py-2 text-right">{cents(c.ask)}</td>
                  <td className="num px-3 py-2 text-right text-muted">
                    {Math.abs(c.delta) < 0.005 ? "0.00" : c.delta.toFixed(2)}
                  </td>
                  <td className="num px-3 py-2 text-right text-muted">{compact(c.volume24h)}</td>
                  <td className="px-3 py-2 text-right">
                    <Link
                      href={href}
                      className="whitespace-nowrap rounded border border-line px-2.5 py-1 text-xs hover:border-accent hover:text-accent"
                    >
                      Trade
                    </Link>
                  </td>
                </tr>
              );
            })}
            {!data?.contracts.length && (
              <tr>
                <td colSpan={11} className="px-3 py-10 text-center text-muted">
                  {data ? "No contracts match these filters." : "Loading contracts…"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
