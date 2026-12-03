"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { Portfolio } from "@/lib/account";

interface Ctx {
  portfolio: Portfolio | null;
  refresh: () => Promise<void>;
  reset: () => Promise<void>;
}

const PortfolioContext = createContext<Ctx>({
  portfolio: null,
  refresh: async () => {},
  reset: async () => {},
});

export const usePortfolio = () => useContext(PortfolioContext);

export function Providers({ children }: { children: React.ReactNode }) {
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);

  const load = useCallback(async (method: "GET" | "DELETE") => {
    try {
      const res = await fetch("/api/portfolio", { method, cache: "no-store" });
      const data = await res.json();
      if (res.ok && !data.error) setPortfolio(data);
    } catch {
      // keep showing the last known state; the next poll retries
    }
  }, []);

  const refresh = useCallback(() => load("GET"), [load]);
  const reset = useCallback(() => load("DELETE"), [load]);

  useEffect(() => {
    const first = setTimeout(refresh, 0);
    const id = setInterval(refresh, 10_000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [refresh]);

  return (
    <PortfolioContext.Provider value={{ portfolio, refresh, reset }}>
      {children}
    </PortfolioContext.Provider>
  );
}

/** Poll a JSON endpoint. Returns the latest data and the latest error message. */
export function usePoll<T>(url: string | null, everyMs: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!url) return;
    try {
      const res = await fetch(url, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok || body.error) throw new Error(body.error ?? `Request failed (${res.status})`);
      setData(body);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [url]);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const id = setInterval(load, everyMs);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [load, everyMs]);

  return { data, error, reload: load };
}
