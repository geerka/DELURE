import React, { useMemo, useState } from 'react';
import { api } from '../api.js';
import { BarChart, HBars, LineChart } from '../charts.jsx';
import {
  useApp, useLoad, PageHead, Modal, Field, Empty, downloadCsv, fmtEur, fmtH, fmtDate, todayIso, monthLabel, monthShort, pad, confirmAsk,
} from '../ui.jsx';

const ST = { draft: ['Rozpracovaná', 'warn'], approved: ['Schválená', 'info'], paid: ['Vyplatená', 'ok'] };

function EditModal({ row, rate, onClose, onSaved }) {
  const { toast } = useApp();
  const [f, setF] = useState({ base: row.base, hours: row.hours, bonus: row.bonus, deductions: row.deductions, levies: row.levies, note: row.note || '' });
  const [busy, setBusy] = useState(false);
  const locked = row.status === 'paid';
  const set = (k, v) => setF({ ...f, [k]: v });
  const gross = Number(f.base || 0) + Number(f.bonus || 0);
  const net = gross - Number(f.levies || 0) - Number(f.deductions || 0);
  const call = async (body, msg) => {
    setBusy(true);
    try { await api(`/payroll/${row.id}`, { method: 'PATCH', body }); toast(msg); onSaved(); onClose(); } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  const del = async () => {
    if (!confirmAsk('Zmazať tento rozpracovaný záznam?')) return;
    try { await api(`/payroll/${row.id}`, { method: 'DELETE' }); onSaved(); onClose(); } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <Modal title={`${row.person_name} · ${monthLabel(row.period)}`} onClose={onClose}
      footer={(
        <>
          {row.status === 'draft' && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={del}>Zmazať</button>}
          <button className="btn ghost" onClick={() => window.print()}>Vytlačiť</button>
          {row.status === 'paid' && <button className="btn ghost" disabled={busy} onClick={() => call({ status: 'approved' }, 'Vrátené do stavu schválená')}>Odomknúť</button>}
          {!locked && <button className="btn ghost" disabled={busy} onClick={() => call(f, 'Uložené')}>Uložiť</button>}
          {row.status === 'draft' && <button className="btn" disabled={busy} onClick={() => call({ ...f, status: 'approved' }, 'Výplata schválená')}>Schváliť</button>}
          {row.status === 'approved' && <button className="btn good" disabled={busy} onClick={() => call({ ...f, status: 'paid' }, 'Označené ako vyplatené')}>Označiť ako vyplatené</button>}
        </>
      )}>
      <div className="form-grid">
        <Field label="Základná mzda (hrubá, €)"><input type="number" min="0" step="0.01" disabled={locked} value={f.base} onChange={(e) => set('base', e.target.value)} /></Field>
        <Field label="Odpracované hodiny" hint="Z modulu Hodiny. Môžete upraviť."><input type="number" min="0" step="0.25" disabled={locked} value={f.hours} onChange={(e) => set('hours', e.target.value)} /></Field>
        <Field label="Odmena / prémia (€)"><input type="number" min="0" step="0.01" disabled={locked} value={f.bonus} onChange={(e) => set('bonus', e.target.value)} /></Field>
        <Field label="Odvody zamestnanca (€)"><input type="number" min="0" step="0.01" disabled={locked} value={f.levies} onChange={(e) => set('levies', e.target.value)} /></Field>
        <Field label="Iné zrážky (€)"><input type="number" min="0" step="0.01" disabled={locked} value={f.deductions} onChange={(e) => set('deductions', e.target.value)} /></Field>
      </div>
      <Field label="Poznámka"><input type="text" disabled={locked} value={f.note} onChange={(e) => set('note', e.target.value)} /></Field>
      <div className="slip">
        <dl>
          <dt>Hrubá mzda</dt><dd>{fmtEur(gross, 2)}</dd>
          <dt>Odvody zamestnanca</dt><dd>− {fmtEur(f.levies, 2)}</dd>
          <dt>Iné zrážky</dt><dd>− {fmtEur(f.deductions, 2)}</dd>
          <dt className="net">Čistá výplata</dt><dd className="net">{fmtEur(net, 2)}</dd>
          <dt className="muted">Celková cena práce pre firmu (odvody zamestnávateľa {Math.round(rate * 1000) / 10} %)</dt><dd className="muted">{fmtEur(gross * (1 + rate), 2)}</dd>
        </dl>
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>Sumy sú informatívne. Daň a odvody musí vypočítať účtovník alebo mzdový softvér.</p>
    </Modal>
  );
}

export default function Payroll() {
  const { toast } = useApp();
  const [data, error, reload] = useLoad(() => api('/payroll'), []);
  const [period, setPeriod] = useState(todayIso().slice(0, 7));
  const [edit, setEdit] = useState(null);
  const [busy, setBusy] = useState(false);
  const [rateDraft, setRateDraft] = useState(null);
  const rows = data?.payroll || [];
  const rate = data?.employerRate ?? 0.352;
  const cur = rows.filter((r) => r.period === period);

  const byPeriod = useMemo(() => {
    const m = {};
    rows.filter((r) => r.status !== 'draft').forEach((r) => { const x = (m[r.period] ||= { gross: 0, net: 0, cost: 0 }); x.gross += r.gross; x.net += r.net; x.cost += r.cost; });
    return Object.keys(m).sort().slice(-12).map((p) => ({ period: p, ...m[p] }));
  }, [rows]);

  if (error) return <p className="error-text">{error}</p>;
  if (!data) return <p className="muted">Načítavam…</p>;
  const sum = (k) => cur.reduce((s, r) => s + r[k], 0);
  const shift = (n) => { const d = new Date(Number(period.slice(0, 4)), Number(period.slice(5)) - 1 + n, 1); setPeriod(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`); };
  const generate = async () => {
    setBusy(true);
    try { const r = await api('/payroll/generate', { method: 'POST', body: { period } }); toast(r.created ? `Pripravených výplat: ${r.created}` : 'Pre všetkých aktívnych zamestnancov už výplata existuje'); reload(); } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  const saveRate = async () => {
    try { await api('/payroll/rate', { method: 'PUT', body: { rate: Number(String(rateDraft).replace(',', '.')) / 100 } }); toast('Sadzba uložená'); setRateDraft(null); reload(); } catch (e) { toast(e.message, 'err'); }
  };
  const exportCsv = () => downloadCsv(`vyplaty-${period}.csv`, [['Zamestnanec', 'Obdobie', 'Hodiny', 'Základ', 'Odmena', 'Hrubá', 'Odvody', 'Zrážky', 'Čistá', 'Cena práce', 'Stav'],
    ...cur.map((r) => [r.person_name, r.period, r.hours, r.base, r.bonus, r.gross, r.levies, r.deductions, r.net, Math.round(r.cost * 100) / 100, ST[r.status][0]].map((v) => (typeof v === 'number' ? String(v).replace('.', ',') : v)))]);

  return (
    <>
      <PageHead title="Výplaty" sub="Mzdy zamestnancov po mesiacoch. Základ sa predvyplní z odpracovaných hodín a hodinovej sadzby.">
        <div className="row">
          <button className="btn ghost" onClick={() => shift(-1)} aria-label="Predošlý mesiac">‹</button>
          <b style={{ minWidth: 130, textAlign: 'center', textTransform: 'capitalize' }}>{monthLabel(period)}</b>
          <button className="btn ghost" onClick={() => shift(1)} aria-label="Nasledujúci mesiac">›</button>
          <button className="btn ghost" onClick={exportCsv} disabled={!cur.length}>Export do CSV</button>
          <button className="btn" onClick={generate} disabled={busy}>Pripraviť výplaty</button>
        </div>
      </PageHead>

      <div className="grid cols-4" style={{ marginBottom: 16 }}>
        <div className="panel stat"><b>{fmtEur(sum('gross'))}</b><span>hrubé mzdy</span></div>
        <div className="panel stat"><b>{fmtEur(sum('net'))}</b><span>čisté na výplatu</span></div>
        <div className="panel stat"><b>{fmtEur(sum('cost'))}</b><span>celková cena práce</span></div>
        <div className="panel stat"><b>{cur.filter((r) => r.status === 'paid').length} z {cur.length}</b><span>vyplatených</span></div>
      </div>

      {cur.length === 0 ? (
        <Empty title={`Na ${monthLabel(period)} nie sú pripravené výplaty`}>Kliknite na Pripraviť výplaty. Vytvoria sa pre všetkých aktívnych zamestnancov.</Empty>
      ) : (
        <div className="table-wrap" style={{ marginBottom: 16 }}>
          <table>
            <thead><tr><th>Zamestnanec</th><th className="num">Hodiny</th><th className="num">Hrubá</th><th className="num">Odvody a zrážky</th><th className="num">Čistá</th><th className="num">Cena práce</th><th>Stav</th></tr></thead>
            <tbody>{cur.map((r) => (
              <tr key={r.id} className="click" onClick={() => setEdit(r)}>
                <td><b>{r.person_name}</b><div className="muted" style={{ fontSize: 12.5 }}>{r.person_position}</div></td>
                <td className="num">{fmtH(r.hours)}</td><td className="num">{fmtEur(r.gross, 2)}</td><td className="num">{fmtEur(r.levies + r.deductions, 2)}</td>
                <td className="num"><b>{fmtEur(r.net, 2)}</b></td><td className="num">{fmtEur(r.cost, 2)}</td>
                <td><span className={`chip ${ST[r.status][1]}`}>{ST[r.status][0]}</span>{r.paid_at && <div className="muted" style={{ fontSize: 12 }}>{fmtDate(r.paid_at)}</div>}</td>
              </tr>
            ))}</tbody>
            <tfoot><tr><td>Spolu</td><td className="num">{fmtH(sum('hours'))}</td><td className="num">{fmtEur(sum('gross'), 2)}</td><td className="num">{fmtEur(sum('levies') + sum('deductions'), 2)}</td><td className="num">{fmtEur(sum('net'), 2)}</td><td className="num">{fmtEur(sum('cost'), 2)}</td><td /></tr></tfoot>
          </table>
        </div>
      )}

      {byPeriod.length > 0 && (
        <div className="grid cols-2">
          <section className="panel"><div className="head"><h3>Mzdové náklady po mesiacoch</h3></div>
            <BarChart data={byPeriod.map((p) => ({ label: monthShort(p.period), values: [p.net, p.gross, p.cost] }))} series={[{ label: 'Čistá', color: '#2E7358' }, { label: 'Hrubá', color: '#2A5C8E' }, { label: 'Cena práce', color: '#8B3F6D' }]} height={230} />
            <div className="key" style={{ marginTop: 6 }}><span><i style={{ background: '#2E7358' }} />Čistá</span><span><i style={{ background: '#2A5C8E' }} />Hrubá</span><span><i style={{ background: '#8B3F6D' }} />Cena práce</span></div>
          </section>
          <section className="panel"><div className="head"><h3>{monthLabel(period)}: čistá výplata podľa ľudí</h3></div>
            {cur.length ? <HBars rows={cur.map((r) => ({ label: r.person_name, value: r.net, color: '#2E7358' })).sort((a, b) => b.value - a.value)} format={(v) => fmtEur(v)} /> : <Empty title="Bez údajov" />}
            <div style={{ marginTop: 14 }}><div className="section-title">Trend celkovej ceny práce</div><LineChart points={byPeriod.map((p) => ({ label: monthShort(p.period), value: p.cost }))} color="#8B3F6D" height={150} /></div>
          </section>
        </div>
      )}

      <section className="panel" style={{ marginTop: 16, maxWidth: 520 }}>
        <div className="head"><h3>Odvody zamestnávateľa</h3></div>
        <div className="row">
          <input type="text" inputMode="decimal" style={{ width: 100 }} aria-label="Sadzba v percentách" value={rateDraft ?? String(Math.round(rate * 1000) / 10).replace('.', ',')} onChange={(e) => setRateDraft(e.target.value)} /> %
          <button className="btn ghost" disabled={rateDraft == null} onClick={saveRate}>Uložiť</button>
        </div>
        <p className="muted" style={{ margin: '8px 0 0', fontSize: 13 }}>Používa sa na výpočet celkovej ceny práce. Predvolených 35,2 % je orientačná hodnota. Overte si ju u účtovníka.</p>
      </section>
      {edit && <EditModal row={edit} rate={rate} onClose={() => setEdit(null)} onSaved={reload} />}
    </>
  );
}
