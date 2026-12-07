import React from 'react';
import { fmtEur } from './ui.jsx';

const niceMax = (v) => {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
};
const short = (v) => (Math.abs(v) >= 1000 ? `${Math.round(v / 100) / 10} k` : String(Math.round(v)));

export function BarChart({ data, series, height = 260, format = fmtEur }) {
  const W = 720; const H = height; const L = 48; const R = 8; const T = 12; const B = 28;
  const max = niceMax(Math.max(1, ...data.flatMap((d) => d.values)));
  const iw = W - L - R; const ih = H - T - B;
  const gw = iw / Math.max(1, data.length);
  const bw = Math.min(26, (gw * 0.7) / series.length);
  const y = (v) => T + ih - (v / max) * ih;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Stĺpcový graf">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="grid" />
          <text x={L - 8} y={y(t) + 4} textAnchor="end" className="axis">{short(t)}</text>
        </g>
      ))}
      {data.map((d, i) => {
        const cx = L + gw * i + gw / 2;
        const x0 = cx - (bw * series.length) / 2;
        return (
          <g key={d.label}>
            {d.values.map((v, j) => (
              <rect key={j} x={x0 + j * bw} y={y(v)} width={bw - 2} height={Math.max(0, T + ih - y(v))} rx="2" fill={series[j].color}>
                <title>{`${d.label} – ${series[j].label}: ${format(v)}`}</title>
              </rect>
            ))}
            <text x={cx} y={H - 9} textAnchor="middle" className="axis">{d.label}</text>
          </g>
        );
      })}
    </svg>
  );
}

export function LineChart({ points, color = '#2A5C8E', height = 200, format = fmtEur, zero = true }) {
  const W = 720; const H = height; const L = 48; const R = 12; const T = 12; const B = 28;
  const vals = points.map((p) => p.value);
  const lo = Math.min(zero ? 0 : Infinity, ...vals);
  const hi = Math.max(1, ...vals);
  const span = hi - lo || 1;
  const iw = W - L - R; const ih = H - T - B;
  const x = (i) => L + (points.length === 1 ? iw / 2 : (i / (points.length - 1)) * iw);
  const y = (v) => T + ih - ((v - lo) / span) * ih;
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p.value)}`).join(' ');
  const ticks = [0, 0.5, 1].map((t) => lo + t * span);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Čiarový graf">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="grid" />
          <text x={L - 8} y={y(t) + 4} textAnchor="end" className="axis">{short(t)}</text>
        </g>
      ))}
      {lo < 0 && <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} stroke="#18211E" strokeWidth="1" />}
      <path d={`${path} L${x(points.length - 1)},${y(Math.max(lo, 0))} L${x(0)},${y(Math.max(lo, 0))} Z`} fill={color} opacity="0.12" />
      <path d={path} fill="none" stroke={color} strokeWidth="2.5" strokeLinejoin="round" />
      {points.map((p, i) => (
        <g key={p.label}>
          <circle cx={x(i)} cy={y(p.value)} r="4" fill="#F6F7F3" stroke={color} strokeWidth="2"><title>{`${p.label}: ${format(p.value)}`}</title></circle>
          <text x={x(i)} y={H - 9} textAnchor="middle" className="axis">{p.label}</text>
        </g>
      ))}
    </svg>
  );
}

export function Donut({ parts, size = 170, format = fmtEur, center }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  const r = 62; const c = 2 * Math.PI * r;
  let acc = 0;
  return (
    <div className="donut">
      <svg viewBox="0 0 170 170" width={size} height={size} role="img" aria-label="Koláčový graf">
        <circle cx="85" cy="85" r={r} fill="none" stroke="#DDE2DB" strokeWidth="26" />
        {total > 0 && parts.map((p) => {
          const len = (p.value / total) * c;
          const el = (
            <circle key={p.label} cx="85" cy="85" r={r} fill="none" stroke={p.color} strokeWidth="26"
              strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-acc} transform="rotate(-90 85 85)">
              <title>{`${p.label}: ${format(p.value)}`}</title>
            </circle>
          );
          acc += len;
          return el;
        })}
        <text x="85" y="82" textAnchor="middle" className="donut-n">{center?.[0]}</text>
        <text x="85" y="100" textAnchor="middle" className="axis">{center?.[1]}</text>
      </svg>
      <ul className="legend">
        {parts.map((p) => (
          <li key={p.label}>
            <i style={{ background: p.color }} />
            <span>{p.label}</span>
            <b>{format(p.value)}</b>
            <em>{total ? Math.round((p.value / total) * 100) : 0} %</em>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function HBars({ rows, format = (v) => String(v), max }) {
  const m = max || Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="hbars">
      {rows.map((r) => (
        <li key={r.label}>
          <span className="hb-label">{r.label}</span>
          <span className="hb-track">
            <span className="hb-fill" style={{ width: `${Math.min(100, (r.value / m) * 100)}%`, background: r.color || '#2A5C8E' }} />
            {r.marker != null && <span className="hb-marker" style={{ left: `${Math.min(100, (r.marker / m) * 100)}%` }} title={r.markerLabel} />}
          </span>
          <b>{format(r.value)}</b>
        </li>
      ))}
    </ul>
  );
}

export const SERIES_COLORS = ['#2A5C8E', '#8B3F6D', '#2E7358', '#B7791F', '#C0453A', '#5B6761', '#4F8FB0', '#A06A9A'];
