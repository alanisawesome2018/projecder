"use client";

/** Multi-select chips. An empty selection means "all". */
export function Chips<T extends string>({
  label,
  options,
  selected,
  onChange,
  names,
}: {
  label: string;
  options: readonly T[];
  selected: T[];
  onChange: (next: T[]) => void;
  names?: Record<string, string>;
}) {
  const toggle = (o: T) =>
    onChange(selected.includes(o) ? selected.filter((s) => s !== o) : [...selected, o]);
  const chip = (active: boolean) =>
    `rounded-full border px-3 py-1 text-xs ${
      active ? "border-accent bg-accent/15 text-ink" : "border-line text-muted hover:text-ink"
    }`;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 w-28 shrink-0 text-xs text-muted">{label}</span>
      <button onClick={() => onChange([])} aria-pressed={!selected.length} className={chip(!selected.length)}>
        All
      </button>
      {options.map((o) => (
        <button key={o} onClick={() => toggle(o)} aria-pressed={selected.includes(o)} className={chip(selected.includes(o))}>
          {names?.[o] ?? o}
        </button>
      ))}
    </div>
  );
}

export function Select({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: [value: string, name: string][];
}) {
  return (
    <label className="flex items-center gap-2 text-xs text-muted">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="rounded border border-line bg-surface px-2 py-1.5 text-sm text-ink outline-none focus:border-accent"
      >
        {options.map(([v, name]) => (
          <option key={v} value={v}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Segmented({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  options: [value: string, name: string][];
}) {
  return (
    <div className="flex rounded border border-line p-0.5 text-sm">
      {options.map(([v, name]) => (
        <button
          key={v}
          onClick={() => onChange(v)}
          aria-pressed={value === v}
          className={`rounded px-3 py-1 ${value === v ? "bg-raised text-ink" : "text-muted hover:text-ink"}`}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

export const VENUE_OPTIONS: [string, string][] = [
  ["all", "All venues"],
  ["polymarket", "Polymarket"],
  ["kalshi", "Kalshi"],
];
