import React, { createContext, useContext, useEffect, useRef, useState } from 'react';

export const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

export const DEPT_COLOR = { technik: '#2A5C8E', administrativa: '#8B3F6D', financie: '#2E7358', vedenie: '#3B3F46' };
export const STATUSES = [
  { key: 'new', label: 'Nové' },
  { key: 'doing', label: 'Rozpracované' },
  { key: 'waiting', label: 'Čaká na druhú stranu' },
  { key: 'review', label: 'Na schválenie' },
  { key: 'done', label: 'Hotové' },
];
export const PRIORITIES = { low: 'Nízka', normal: 'Bežná', high: 'Vysoká', urgent: 'Urgentná' };
export const EVENT_TYPES = {
  vacation: { label: 'Dovolenka', color: '#2E7358' },
  sick: { label: 'PN', color: '#C93A3A' },
  training: { label: 'Školenie', color: '#8B3F6D' },
  trip: { label: 'Výjazd', color: '#2A5C8E' },
  interview: { label: 'Pohovor', color: '#9A6B16' },
  meeting: { label: 'Porada', color: '#3B3F46' },
  deadline: { label: 'Termín', color: '#C93A3A' },
  other: { label: 'Iné', color: '#6B7570' },
};
export const MONTHS = ['január', 'február', 'marec', 'apríl', 'máj', 'jún', 'júl', 'august', 'september', 'október', 'november', 'december'];
export const DAYS_SHORT = ['Po', 'Ut', 'St', 'Št', 'Pi', 'So', 'Ne'];

export const pad = (n) => String(n).padStart(2, '0');
export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayIso = () => iso(new Date());
export const parseIso = (s) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (s, n) => { const d = parseIso(s); d.setDate(d.getDate() + n); return iso(d); };
export const fmtDate = (s) => (s ? (([y, m, d]) => `${Number(d)}. ${Number(m)}. ${y}`)(s.slice(0, 10).split('-')) : '');
export const fmtDateShort = (s) => (s ? (([, m, d]) => `${Number(d)}. ${Number(m)}.`)(s.slice(0, 10).split('-')) : '');
export const fmtTime = (s) => (s && s.length > 10 ? s.slice(11, 16) : '');
export const fmtDateTime = (s) => {
  if (!s) return '';
  const d = new Date(s);
  return `${d.getDate()}. ${d.getMonth() + 1}. ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const fmtEur = (n, digits = 0) => `${new Intl.NumberFormat('sk-SK', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Number(n) || 0)} €`;
export const fmtH = (n) => `${new Intl.NumberFormat('sk-SK', { maximumFractionDigits: 1 }).format(Number(n) || 0)} h`;
export const daysSince = (s) => Math.max(0, Math.floor((Date.now() - new Date(s).getTime()) / 864e5));
export const monthLabel = (ym) => { const [y, m] = ym.split('-'); return `${MONTHS[Number(m) - 1]} ${y}`; };
export const monthShort = (ym) => MONTHS[Number(ym.slice(5, 7)) - 1].slice(0, 3);
export const plural = (n, one, few, many) => (n === 1 ? one : n >= 2 && n <= 4 ? few : many);

export function downloadCsv(name, rows) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = `﻿${rows.map((r) => r.map(esc).join(';')).join('\r\n')}`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function Avatar({ user, size = 28 }) {
  if (!user) return null;
  const initials = user.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  return (
    <span className="avatar" title={user.name} style={{ width: size, height: size, background: DEPT_COLOR[user.dept] || '#555', fontSize: size * 0.4 }}>
      {initials}
    </span>
  );
}

export function DeptTag({ dept }) {
  const { depts } = useApp();
  if (!dept) return null;
  return (
    <span className="dept-tag" style={{ '--c': DEPT_COLOR[dept] }}>
      <i /> {depts[dept]}
    </span>
  );
}

export function Modal({ title, onClose, children, wide, footer }) {
  const ref = useRef(null);
  useEffect(() => {
    const prev = document.activeElement;
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    ref.current?.querySelector('input, textarea, select, button')?.focus();
    return () => { document.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, []); // eslint-disable-line
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header>
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Zavrieť">✕</button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

export function Field({ label, children, hint, span }) {
  return (
    <label className="field" style={span ? { gridColumn: `span ${span}` } : undefined}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Empty({ title, children }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}

export function Segmented({ value, onChange, options }) {
  return (
    <div className="segmented" role="tablist">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={value === o.value} className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function PageHead({ title, sub, children }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      <div className="page-actions">{children}</div>
    </div>
  );
}

export function useToast() {
  const [toast, setToast] = useState(null);
  const timer = useRef();
  const show = (text, kind = 'ok') => {
    clearTimeout(timer.current);
    setToast({ text, kind });
    timer.current = setTimeout(() => setToast(null), 3800);
  };
  const node = toast ? <div className={`toast ${toast.kind}`} role="status">{toast.text}</div> : null;
  return [show, node];
}

export function useLoad(fn, deps = [], refreshMs = 0) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    fn().then((d) => { if (alive) { setData(d); setError(''); } }).catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [...deps, tick]); // eslint-disable-line
  useEffect(() => {
    if (!refreshMs) return undefined;
    const id = setInterval(() => !document.hidden && setTick((t) => t + 1), refreshMs);
    return () => clearInterval(id);
  }, [refreshMs]);
  return [data, error, () => setTick((t) => t + 1), setData];
}

export const confirmAsk = (text) => window.confirm(text);
