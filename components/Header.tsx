"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { usd } from "@/lib/format";
import { usePortfolio } from "./Providers";

export function Header() {
  const path = usePathname();
  const { portfolio } = usePortfolio();
  const link = (href: string, label: string, active: boolean) => (
    <Link
      href={href}
      className={`rounded px-3 py-1.5 text-sm ${active ? "bg-raised text-ink" : "text-muted hover:text-ink"}`}
    >
      {label}
    </Link>
  );
  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-3">
        <Link href="/" className="text-base font-semibold tracking-tight">
          Projecder
          <span className="ml-2 hidden text-xs font-normal text-muted sm:inline">
            options on prediction markets
          </span>
        </Link>
        <nav className="ml-4 flex gap-1">
          {link("/", "Markets", path === "/" || path.startsWith("/market"))}
          {link("/screener", "Screener", path.startsWith("/screener"))}
          {link("/portfolio", "Portfolio", path.startsWith("/portfolio"))}
        </nav>
        <div className="ml-auto flex items-center gap-5 text-sm">
          <span className="rounded border border-line px-2 py-0.5 text-xs text-muted">Paper trading</span>
          <div className="text-right">
            <div className="text-xs text-muted">Equity</div>
            <div className="num">{usd(portfolio?.equity)}</div>
          </div>
          <div className="hidden text-right sm:block">
            <div className="text-xs text-muted">Free cash</div>
            <div className="num">{usd(portfolio?.free)}</div>
          </div>
        </div>
      </div>
    </header>
  );
}
