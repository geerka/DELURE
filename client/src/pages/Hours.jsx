import React, { useMemo, useState } from 'react';
import { api } from '../api.js';
import { BarChart, Donut, HBars, SERIES_COLORS } from '../charts.jsx';
import {
  useApp, useLoad, PageHead, Field, Empty, Segmented, DEPT_COLOR, downloadCsv,
  fmtDate, fmtDateShort, fmtH, todayIso, monthLabel, confirmAsk, parseIso, pad,
} from '../ui.jsx';

export default function Hours() {
  const { me, team, teamById, depts, toast } = useApp();
  const [tab, setTab] = useState('mine');
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [form, setForm] = useState({ day: todayIso(), hours: '', task_id: '', note: '', user_id: '' });
  const [busy, setBusy] = useState(false);
  const from = `${month}-01`;
  const last = new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate();
  const to = `${month}-${pad(last)}`;
  const [data, error, reload] = useLoad(() => api(`/worklogs?from=${from}&to=${to}`), [month]);
  const [tasksData] = useLoad(() => api('/tasks'), []);
  const rows = data?.worklogs || [];
  const mine = rows.filter((r) => r.user_id === me.id);

  const add = async () => {
    setBusy(true);
    try {
      await api('/worklogs', { method: 'POST', body: { day: form.day, hours: form.hours, note: form.note, task_id: form.task_id ? Number(form.task_id) : null, user_id: form.user_id ? Number(form.user_id) : undefined } });
      setForm({ ...form, hours: '', note: '' }); toast('Hodiny zapísané'); reload();
    } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  const del = async (id) => { if (confirmAsk('Zmazať tento záznam?')) { try { await api(`/worklogs/${id}`, { method: 'DELETE' }); reload(); } catch (e) { toast(e.message, 'err'); } } };

  const stats = useMemo(() => {
    const total = rows.reduce((s, r) => s + r.hours, 0);
    const by = (keyFn, labelFn) => {
      const m = new Map();
      rows.forEach((r) => { const k = keyFn(r); m.set(k, { label: labelFn(r), value: (m.get(k)?.value || 0) + r.hours }); });
      return [...m.values()].sort((a, b) => b.value - a.value);
    };
    const days = [];
    for (let i = 1; i <= last; i++) {
      const d = `${month}-${pad(i)}`;
      days.push({ label: String(i), values: [rows.filter((r) => r.day === d).reduce((s, r) => s + r.hours, 0)] });
    }
    return {
      total,
      people: by((r) => r.user_id, (r) => r.user_name),
      tasks: by((r) => r.task_id || 0, (r) => r.task_title || 'Bez úlohy'),
      depts: by((r) => r.user_dept, (r) => depts[r.user_dept] || r.user_dept),
      days,
      workDays: new Set(rows.map((r) => r.day)).size,
    };
  }, [rows, month]); // eslint-disable-line

  const shiftMonth = (n) => { const d = new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + n, 1); setMonth(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`); };
  const exportCsv = () => downloadCsv(`hodiny-${month}.csv`, [['Dátum', 'Zamestnanec', 'Oddelenie', 'Úloha', 'Hodiny', 'Poznámka'], ...rows.map((r) => [r.day, r.user_name, depts[r.user_dept], r.task_title || '', String(r.hours).replace('.', ','), r.note || ''])]);
  const openTasks = (tasksData?.tasks || []).filter((t) => t.status !== 'done');

  return (
    <>
      <PageHead title="Hodiny" sub="Kto na čom koľko pracoval. Hodiny sa počítajú do výplat a do prehľadu nákladov.">
        <div className="row">
          <button className="btn ghost" onClick={() => shiftMonth(-1)} aria-label="Predošlý mesiac">‹</button>
          <b style={{ minWidth: 120, textAlign: 'center', textTransform: 'capitalize' }}>{monthLabel(month)}</b>
          <button className="btn ghost" onClick={() => shiftMonth(1)} aria-label="Nasledujúci mesiac">›</button>
          <button className="btn ghost" onClick={exportCsv} disabled={!rows.length}>Export do CSV</button>
        </div>
      </PageHead>
      <div className="row" style={{ marginBottom: 16 }}>
        <Segmented value={tab} onChange={setTab} options={[{ value: 'mine', label: 'Môj výkaz' }, { value: 'overview', label: me.perms.hoursAll ? 'Prehľad všetkých' : 'Prehľad' }]} />
      </div>
      {error && <p className="error-text">{error}</p>}

      {tab === 'mine' && (
        <div className="grid cols-21">
          <section className="panel">
            <div className="head"><h3>Zapísať hodiny</h3></div>
            <div className="form-grid">
              <Field label="Dátum"><input type="date" value={form.day} onChange={(e) => setForm({ ...form, day: e.target.value })} /></Field>
              <Field label="Hodiny"><input type="number" min="0" max="24" step="0.25" value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} placeholder="napr. 2,5" /></Field>
              <Field label="Úloha" span={2}>
                <select value={form.task_id} onChange={(e) => setForm({ ...form, task_id: e.target.value })}>
                  <option value="">Bez úlohy (všeobecná práca)</option>
                  {openTasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
                </select>
              </Field>
              {me.perms.hoursAll && (
                <Field label="Za koho" span={2}><select value={form.user_id} onChange={(e) => setForm({ ...form, user_id: e.target.value })}><option value="">Za mňa</option>{team.filter((u) => u.active && u.id !== me.id).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
              )}
              <Field label="Čo sa robilo" span={2}><input type="text" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
            </div>
            <div className="row end" style={{ marginTop: 12 }}><button className="btn" onClick={add} disabled={busy || !form.hours}>Zapísať</button></div>
          </section>
          <section className="panel">
            <div className="head"><h3>Tento mesiac</h3></div>
            <div className="stat" style={{ padding: 0 }}><b>{fmtH(mine.reduce((s, r) => s + r.hours, 0))}</b><span>{new Set(mine.map((r) => r.day)).size} odpracovaných dní</span></div>
          </section>
          <section className="panel" style={{ gridColumn: '1 / -1' }}>
            {mine.length === 0 ? <Empty title="V tomto mesiaci nemáte žiadne záznamy">Zapíšte prvé hodiny vo formulári hore.</Empty> : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Dátum</th><th>Úloha</th><th>Poznámka</th><th className="num">Hodiny</th><th /></tr></thead>
                  <tbody>{mine.map((r) => (
                    <tr key={r.id}><td>{fmtDate(r.day)}</td><td>{r.task_title || <span className="muted">Všeobecná práca</span>}</td><td>{r.note}</td><td className="num">{fmtH(r.hours)}</td><td className="num"><button className="icon-btn" aria-label="Zmazať záznam" onClick={() => del(r.id)}>✕</button></td></tr>
                  ))}</tbody>
                  <tfoot><tr><td colSpan="3">Spolu</td><td className="num">{fmtH(mine.reduce((s, r) => s + r.hours, 0))}</td><td /></tr></tfoot>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'overview' && (rows.length === 0 ? <Empty title="V tomto mesiaci nie sú žiadne hodiny">Zvoľte iný mesiac alebo zapíšte hodiny.</Empty> : (
        <div className="grid">
          <div className="grid cols-4">
            <div className="panel stat"><b>{fmtH(stats.total)}</b><span>spolu za {monthLabel(month)}</span></div>
            <div className="panel stat"><b>{stats.people.length}</b><span>ľudí so záznamom</span></div>
            <div className="panel stat"><b>{fmtH(stats.people.length ? stats.total / stats.people.length : 0)}</b><span>priemer na človeka</span></div>
            <div className="panel stat"><b>{stats.workDays}</b><span>dní so záznamom</span></div>
          </div>
          <section className="panel"><div className="head"><h3>Hodiny po dňoch</h3></div><BarChart data={stats.days} series={[{ label: 'Hodiny', color: '#2A5C8E' }]} height={220} format={fmtH} /></section>
          <div className="grid cols-2">
            <section className="panel"><div className="head"><h3>Kto koľko pracoval</h3></div><HBars rows={stats.people.map((p, i) => ({ ...p, color: SERIES_COLORS[i % 8] }))} format={fmtH} /></section>
            <section className="panel"><div className="head"><h3>Podľa oddelenia</h3></div>
              <Donut parts={stats.depts.map((d) => ({ ...d, color: DEPT_COLOR[Object.keys(depts).find((k) => depts[k] === d.label)] || '#777' }))} format={fmtH} center={[fmtH(stats.total), 'spolu']} /></section>
          </div>
          <section className="panel"><div className="head"><h3>Na čom sa pracovalo</h3></div><HBars rows={stats.tasks.slice(0, 12).map((p, i) => ({ ...p, color: p.label === 'Bez úlohy' ? '#9aa59d' : SERIES_COLORS[i % 8] }))} format={fmtH} /></section>
          <section className="panel">
            <div className="head"><h3>Všetky záznamy</h3></div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Dátum</th><th>Zamestnanec</th><th>Úloha</th><th>Poznámka</th><th className="num">Hodiny</th></tr></thead>
                <tbody>{rows.slice(0, 200).map((r) => <tr key={r.id}><td>{fmtDateShort(r.day)}</td><td>{r.user_name}</td><td>{r.task_title || <span className="muted">Všeobecná práca</span>}</td><td>{r.note}</td><td className="num">{fmtH(r.hours)}</td></tr>)}</tbody>
              </table>
            </div>
            {rows.length > 200 && <p className="muted">Zobrazených je prvých 200 záznamov. Celý zoznam získate exportom do CSV.</p>}
          </section>
        </div>
      ))}
    </>
  );
}
