import { useEffect, useId, useState, type ReactNode } from "react";

export interface Segment { label: string; value: number; color: string }

/** Animated SVG donut. The segments sweep in on mount. */
export function Donut({ segments, size = 188, thickness = 18, label, center }: {
  segments: Segment[]; size?: number; thickness?: number; label: string; center: ReactNode;
}) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  let offset = 0;
  return (
    <div style={{ position: "relative", width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" style={{ stroke: "var(--neutral-bg)" }} strokeWidth={thickness} />
        {total > 0 && segments.map((s) => {
          const len = ready ? (s.value / total) * c : 0;
          const el = (
            <circle key={s.label} cx={size / 2} cy={size / 2} r={r} fill="none" style={{ stroke: s.color, transition: "stroke-dasharray 1.1s cubic-bezier(0.2, 0.7, 0.2, 1)" }}
              strokeWidth={thickness} strokeDasharray={`${Math.max(0, len - 0.01)} ${c}`}
              strokeDashoffset={-offset} strokeLinecap="butt" transform={`rotate(-90 ${size / 2} ${size / 2})`}
              />
          );
          offset += (s.value / total) * c;
          return el;
        })}
      </svg>
      <div className="sa-donut-center">{center}</div>
    </div>
  );
}

export interface Point { label: string; value: number }

/** Area chart with a gold line over a burgundy-to-transparent gradient. Values are percentages. */
export function AreaChart({ data, label }: { data: Point[]; label: string }) {
  const gradId = useId().replace(/:/g, "");
  const W = 640;
  const H = 240;
  const padL = 36;
  const padR = 14;
  const padT = 14;
  const padB = 34;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const n = data.length;
  const x = (i: number) => (n <= 1 ? padL + innerW / 2 : padL + (i * innerW) / (n - 1));
  const y = (v: number) => padT + innerH - (Math.min(100, Math.max(0, v)) / 100) * innerH;
  const line = data.map((d, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`).join(" ");
  const area = n ? `${line} L${x(n - 1).toFixed(1)},${padT + innerH} L${x(0).toFixed(1)},${padT + innerH} Z` : "";
  return (
    <svg className="sa-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style={{ stopColor: "var(--bg-3)", stopOpacity: 0.95 }} />
          <stop offset="100%" style={{ stopColor: "var(--bg-3)", stopOpacity: 0.05 }} />
        </linearGradient>
      </defs>
      {[0, 25, 50, 75, 100].map((g) => (
        <g key={g}>
          <line x1={padL} x2={W - padR} y1={y(g)} y2={y(g)} strokeDasharray="3 5" style={{ stroke: "var(--border)", strokeOpacity: 0.5 }} />
          <text x={padL - 8} y={y(g) + 4} textAnchor="end">{g}%</text>
        </g>
      ))}
      {n > 0 && <path d={area} fill={`url(#${gradId})`} />}
      {n > 0 && <path d={line} fill="none" style={{ stroke: "var(--gold-1)" }} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />}
      {data.map((d, i) => (
        <g key={d.label}>
          <circle cx={x(i)} cy={y(d.value)} r={5} style={{ fill: "var(--gold-1)", stroke: "var(--bg-1)" }} strokeWidth={2}>
            <title>{`${d.label}: ${d.value.toFixed(1)}%`}</title>
          </circle>
          <text x={x(i)} y={H - 10} textAnchor="middle">{d.label.length > 12 ? `${d.label.slice(0, 11)}…` : d.label}</text>
        </g>
      ))}
    </svg>
  );
}
