"use client";

import { useEffect, useMemo, useRef, useState } from "react";

export interface Point {
  x: number;
  y: number;
}

interface Props {
  data: Point[];
  height?: number;
  xFormat: (x: number) => string;
  yFormat: (y: number) => string;
  /** Fixed y range; defaults to the data's range with a little padding. */
  yDomain?: [number, number];
  /** Labelled vertical reference lines (e.g. spot, strike). */
  marks?: { x: number; label: string }[];
  /** Draw an emphasised horizontal line at y = 0 (for profit and loss). */
  zeroLine?: boolean;
  ariaLabel: string;
}

const M = { top: 18, right: 14, bottom: 24, left: 52 };
const SERIES = "#338ced";
const GRID = "#2a2a2a";
const AXIS_TEXT = "#9c9c9c";

function niceTicks(lo: number, hi: number, count: number) {
  const span = hi - lo || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(v);
  return out;
}

export function LineChart({
  data,
  height = 220,
  xFormat,
  yFormat,
  yDomain,
  marks = [],
  zeroLine,
  ariaLabel,
}: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(240, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const geo = useMemo(() => {
    if (data.length < 2) return null;
    const xs = data.map((d) => d.x);
    const ys = data.map((d) => d.y);
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);
    let y0 = yDomain ? yDomain[0] : Math.min(...ys);
    let y1 = yDomain ? yDomain[1] : Math.max(...ys);
    if (!yDomain) {
      if (zeroLine) {
        y0 = Math.min(y0, 0);
        y1 = Math.max(y1, 0);
      }
      const pad = (y1 - y0 || Math.abs(y1) || 1) * 0.08;
      y0 -= pad;
      y1 += pad;
    }
    const iw = width - M.left - M.right;
    const ih = height - M.top - M.bottom;
    const sx = (x: number) => M.left + ((x - x0) / (x1 - x0 || 1)) * iw;
    const sy = (y: number) => M.top + (1 - (y - y0) / (y1 - y0 || 1)) * ih;
    const path = data.map((d, i) => `${i ? "L" : "M"}${sx(d.x).toFixed(1)},${sy(d.y).toFixed(1)}`).join("");
    return { x0, x1, y0, y1, sx, sy, path, iw, ih };
  }, [data, width, height, yDomain, zeroLine]);

  if (!geo) {
    return (
      <div ref={wrap} style={{ height }} className="flex items-center justify-center text-sm text-muted">
        Not enough data to chart yet
      </div>
    );
  }

  const { x0, x1, y0, y1, sx, sy, path, iw } = geo;
  const yTicks = niceTicks(y0, y1, 4);
  const xTicks = [0, 1, 2, 3].map((i) => x0 + ((x1 - x0) * i) / 3);
  const hp = hover === null ? null : data[hover];

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = x0 + ((e.clientX - rect.left - M.left) / iw) * (x1 - x0);
    let best = 0;
    for (let i = 1; i < data.length; i++) {
      if (Math.abs(data[i].x - x) < Math.abs(data[best].x - x)) best = i;
    }
    setHover(best);
  };

  return (
    <div ref={wrap} className="relative" style={{ height }}>
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={ariaLabel}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
        className="block touch-none select-none"
      >
        {yTicks.map((t) => (
          <g key={t}>
            <line x1={M.left} x2={width - M.right} y1={sy(t)} y2={sy(t)} stroke={GRID} strokeWidth={1} />
            <text x={M.left - 8} y={sy(t)} dy="0.32em" textAnchor="end" fontSize={11} fill={AXIS_TEXT}>
              {yFormat(t)}
            </text>
          </g>
        ))}
        {xTicks.map((t, i) => (
          <text
            key={i}
            x={sx(t)}
            y={height - 6}
            textAnchor={i === 0 ? "start" : i === 3 ? "end" : "middle"}
            fontSize={11}
            fill={AXIS_TEXT}
          >
            {xFormat(t)}
          </text>
        ))}
        {zeroLine && y0 < 0 && y1 > 0 && (
          <line x1={M.left} x2={width - M.right} y1={sy(0)} y2={sy(0)} stroke="#6b6b6b" strokeWidth={1} />
        )}
        {marks
          .filter((m) => m.x >= x0 && m.x <= x1)
          .map((m) => (
            <g key={m.label}>
              <line
                x1={sx(m.x)}
                x2={sx(m.x)}
                y1={M.top}
                y2={height - M.bottom}
                stroke="#6b6b6b"
                strokeWidth={1}
                strokeDasharray="3 3"
              />
              <text
                x={sx(m.x)}
                y={M.top - 6}
                textAnchor={sx(m.x) > width - 70 ? "end" : sx(m.x) < M.left + 40 ? "start" : "middle"}
                fontSize={11}
                fill={AXIS_TEXT}
              >
                {m.label}
              </text>
            </g>
          ))}
        <path d={path} fill="none" stroke={SERIES} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {hp && (
          <g pointerEvents="none">
            <line x1={sx(hp.x)} x2={sx(hp.x)} y1={M.top} y2={height - M.bottom} stroke="#8a8a8a" strokeWidth={1} />
            <circle cx={sx(hp.x)} cy={sy(hp.y)} r={5} fill={SERIES} stroke="#191919" strokeWidth={2} />
          </g>
        )}
      </svg>
      {hp && (
        <div
          className="pointer-events-none absolute z-10 rounded border border-line bg-raised px-2 py-1 text-xs shadow-lg"
          style={{
            top: Math.max(0, sy(hp.y) - 46),
            ...(sx(hp.x) > width / 2 ? { right: width - sx(hp.x) + 10 } : { left: sx(hp.x) + 10 }),
          }}
        >
          <div className="num font-medium text-ink">{yFormat(hp.y)}</div>
          <div className="whitespace-nowrap text-muted">{xFormat(hp.x)}</div>
        </div>
      )}
    </div>
  );
}
