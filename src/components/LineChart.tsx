"use client";

import { useEffect, useRef, useState } from "react";

type Point = { t: string; v: number | null };
type Series = { name: string; points: Point[]; tone: "hue" | "grey" };

/** Round "nice" step for 4–5 ticks. */
function niceStep(range: number, ticks = 4) {
  const raw = range / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const f = raw / mag;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag;
}

const fmtTick = (v: number, step: number) =>
  step >= 100
    ? `$${(v / 1000).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}k`
    : `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

const fmtX = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

/**
 * One question: how has the portfolio moved against the S&P 500 (rebased to the same start)?
 * Straight 2px segments, no markers, 4–5 faint gridlines, round ticks above the max, a dashed reference at the start value.
 */
export function LineChart({
  series,
  reference,
  height = 220,
  label,
}: {
  series: Series[];
  reference?: { value: number; label: string };
  height?: number;
  label: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    if (!wrap.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, []);

  const main = series[0].points;
  const all = series.flatMap((s) => s.points.map((p) => p.v)).filter((v): v is number => v !== null);
  if (reference) all.push(reference.value);
  const n = main.length;

  const padL = 64;
  const padR = 12;
  const padT = 12;
  const padB = 28;
  const w = width - padL - padR;
  const h = height - padT - padB;

  let lo = Math.min(...all);
  let hi = Math.max(...all);
  const minSpan = Math.abs(hi) * 0.004; // never zoom in past ±0.2% of the value
  if (hi - lo < minSpan) {
    const mid = (hi + lo) / 2;
    lo = mid - minSpan / 2;
    hi = mid + minSpan / 2;
  }
  const step = niceStep(hi - lo, 4);
  const y0 = Math.floor(lo / step) * step;
  let y1 = Math.ceil(hi / step) * step;
  if (y1 === hi) y1 += step; // top tick sits above the max
  const ticks: number[] = [];
  for (let v = y0; v <= y1 + 1e-6; v += step) ticks.push(v);

  const x = (i: number) => padL + (n <= 1 ? w / 2 : (i / (n - 1)) * w);
  const y = (v: number) => padT + h - ((v - y0) / (y1 - y0)) * h;

  const path = (pts: Point[]) => {
    let d = "";
    let pen = false;
    pts.forEach((p, i) => {
      if (p.v === null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };

  // x labels: one per distinct day, at its first point
  const xl: { i: number; text: string }[] = [];
  main.forEach((p, i) => {
    const text = fmtX(p.t);
    if (!xl.length || xl[xl.length - 1].text !== text) xl.push({ i, text });
  });
  const maxLabels = width < 480 ? 3 : 6;
  const every = Math.ceil(xl.length / maxLabels);
  const xLabels = xl.filter((_, k) => k % every === 0);

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left - padL;
    const i = Math.round((px / w) * (n - 1));
    setHover(i >= 0 && i < n ? i : null);
  };

  const hv = hover !== null ? main[hover] : null;

  return (
    <div ref={wrap} className="chart">
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={label}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={width - padR} y1={y(t)} y2={y(t)} className={t === y0 ? "c-base" : "c-grid"} />
            <text x={padL - 8} y={y(t)} className="c-tick" textAnchor="end" dominantBaseline="middle">
              {fmtTick(t, step)}
            </text>
          </g>
        ))}
        {reference && (
          <g>
            <line x1={padL} x2={width - padR} y1={y(reference.value)} y2={y(reference.value)} className="c-ref" />
          </g>
        )}
        {[...series].reverse().map((s) => (
          <path key={s.name} d={path(s.points)} className={s.tone === "hue" ? "c-line-hue" : "c-line-grey"} />
        ))}
        {xLabels.map(({ i, text }) => (
          <text
            key={i}
            x={Math.min(Math.max(x(i), padL + 24), width - padR - 24)}
            y={height - 8}
            className="c-tick"
            textAnchor="middle"
          >
            {text}
          </text>
        ))}
        {hover !== null && hv?.v !== null && hv && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={padT} y2={padT + h} className="c-cursor" />
            <circle cx={x(hover)} cy={y(hv.v as number)} r={4} className="c-dot" />
          </g>
        )}
      </svg>
      <p className="chart-readout num" aria-live="polite">
        {hv && hv.v !== null
          ? `${new Date(hv.t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" })} IST · ${series
              .map((s) => {
                const v = s.points[hover!]?.v;
                return `${s.name} ${v !== null && v !== undefined ? "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}`;
              })
              .join(" · ")}`
          : " "}
      </p>
    </div>
  );
}
