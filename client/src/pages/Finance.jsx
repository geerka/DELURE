import React, { useMemo, useState } from 'react';
import { api } from '../api.js';
import { BarChart, LineChart, Donut, HBars, SERIES_COLORS } from '../charts.jsx';
import {
  useApp, useLoad, PageHead, Modal, Field, Empty, Segmented, downloadCsv,
  fmtEur, fmtDate, fmtDateShort, todayIso, monthLabel, monthShort, pad, confirmAsk,
} from '../ui.jsx';

const INCOME = '#2E7358';
const EXPENSE = '#C0453A';
const PAYROLL = '#8B3F6D';
const STATUS = { new: ['Nová', ''], review: ['Na kontrole', 'warn'], approved: ['Schválená', 'info'], paid: ['Uhradená', 'ok'], rejected: ['Zamietnutá', 'bad'] };
const CAT_SUGGEST = ['Servis', 'Opravy', 'Materiál', 'Vozidlá', 'Prenájom', 'Školenia', 'Vybavenie', 'Energie', 'Marketing', 'Poplatky'];

const monthsBack = (n) => {
  const out = []; const d = new Date(); d.setDate(1);
  for (let i = n - 1; i >= 0; i--) { const x = new Date(d.getFullYear(), d.getMonth() - i, 1); out.push(`${x.getFullYear()}-${pad(x.getMonth() + 1)}`); }
  return out;
};

function ItemModal({ item, cats, onClose, onSaved }) {
  const { toast } = useApp();
  const [f, setF] = useState({ kind: 'expense', title: '', amount: '', category: '', supplier: '', day: todayIso(), due: '', status: 'new', note: '', ...item });
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF({ ...f, [k]: v });
  const save = async () => {
    setBusy(true);
    try { await api(item?.id ? `/finance/${item.id}` : '/finance', { method: item?.id ? 'PATCH' : 'POST', body: f }); toast('Položka uložená'); onSaved(); onClose(); } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  const del = async () => {
    if (!confirmAsk('Zmazať túto položku?')) return;
    try { await api(`/finance/${item.id}`, { method: 'DELETE' }); toast('Položka zmazaná'); onSaved(); onClose(); } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <Modal title={item?.id ? 'Upraviť položku' : 'Nová položka'} onClose={onClose}
      footer={<>{item?.id && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={del}>Zmazať</button>}<button className="btn ghost" onClick={onClose}>Zrušiť</button><button className="btn" onClick={save} disabled={busy || !f.title.trim() || f.amount === ''}>Uložiť</button></>}>
      <Segmented value={f.kind} onChange={(v) => set('kind', v)} options={[{ value: 'expense', label: 'Náklad' }, { value: 'income', label: 'Príjem' }]} />
      <Field label="Popis"><input type="text" value={f.title} onChange={(e) => set('title', e.target.value)} placeholder={f.kind === 'expense' ? 'Napr. Faktúra – náhradné diely' : 'Napr. Servisný paušál'} /></Field>
      <div className="form-grid">
        <Field label="Suma (€)"><input type="number" min="0" step="0.01" value={f.amount} onChange={(e) => set('amount', e.target.value)} /></Field>
        <Field label="Kategória"><input type="text" list="cats" value={f.category || ''} onChange={(e) => set('category', e.target.value)} /><datalist id="cats">{cats.map((c) => <option key={c} value={c} />)}</datalist></Field>
        <Field label={f.kind === 'expense' ? 'Dodávateľ' : 'Zákazník'}><input type="text" value={f.supplier || ''} onChange={(e) => set('supplier', e.target.value)} /></Field>
        <Field label="Stav"><select value={f.status} onChange={(e) => set('status', e.target.value)}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</select></Field>
        <Field label="Dátum dokladu"><input type="date" value={f.day || ''} onChange={(e) => set('day', e.target.value)} /></Field>
        <Field label="Splatnosť"><input type="date" value={f.due || ''} onChange={(e) => set('due', e.target.value)} /></Field>
      </div>
      <Field label="Poznámka"><textarea value={f.note || ''} onChange={(e) => set('note', e.target.value)} /></Field>
    </Modal>
  );
}

export default function Finance() {
  const { me, toast, teamById } = useApp();
  const [data, error, reload] = useLoad(() => api('/finance'), [], 30000);
  const [tab, setTab] = useState('overview');
  const [range, setRange] = useState(6);
  const [onlyPaid, setOnlyPaid] = useState(false);
  const [edit, setEdit] = useState(null);
  const [filter, setFilter] = useState({ kind: '', status: '', q: '' });
  const [budgetDraft, setBudgetDraft] = useState(null);
  const canEdit = me.perms.financeEdit;

  const items = data?.items || [];
  const months = useMemo(() => monthsBack(range), [range]);
  const counted = (i) => i.status !== 'rejected' && (!onlyPaid || i.status === 'paid');
  const cats = useMemo(() => [...new Set([...CAT_SUGGEST, ...items.map((i) => i.category).filter(Boolean)])].sort(), [items]);

  const calc = useMemo(() => {
    const mi = Object.fromEntries(months.map((m) => [m, { income: 0, expense: 0, payroll: 0 }]));
    const incCat = {}; const expCat = {};
    items.filter(counted).forEach((i) => {
      const m = (i.day || i.created_at).slice(0, 7);
      if (!mi[m]) return;
      const cat = i.category || 'Nezaradené';
      if (i.kind === 'income') { mi[m].income += i.amount; (incCat[cat] ||= {})[m] = (incCat[cat][m] || 0) + i.amount; }
      else { mi[m].expense += i.amount; (expCat[cat] ||= {})[m] = (expCat[cat][m] || 0) + i.amount; }
    });
    (data?.payroll || []).forEach((p) => {
      if (!mi[p.period]) return;
      mi[p.period].payroll += p.cost;
      (expCat['Mzdy (celková cena práce)'] ||= {})[p.period] = p.cost;
    });
    const tot = months.reduce((a, m) => ({ income: a.income + mi[m].income, expense: a.expense + mi[m].expense + mi[m].payroll }), { income: 0, expense: 0 });
    let cum = 0;
    const cumulative = months.map((m) => { cum += mi[m].income - mi[m].expense - mi[m].payroll; return { label: monthShort(m), value: cum }; });
    return { mi, incCat, expCat, tot, cumulative };
  }, [items, data, months, onlyPaid]); // eslint-disable-line

  if (error) return <p className="error-text">{error}</p>;
  if (!data) return <p className="muted">Načítavam…</p>;

  const profit = calc.tot.income - calc.tot.expense;
  const rowSum = (obj) => months.reduce((s, m) => s + (obj[m] || 0), 0);
  const expRows = Object.entries(calc.expCat).sort((a, b) => rowSum(b[1]) - rowSum(a[1]));
  const incRows = Object.entries(calc.incCat).sort((a, b) => rowSum(b[1]) - rowSum(a[1]));
  const cm = todayIso().slice(0, 7);
  const budgets = data.budgets || {};
  const budgetRows = Object.entries(budgets).map(([cat, b]) => ({ label: cat, value: calc.expCat[cat]?.[cm] || 0, marker: b, markerLabel: `Rozpočet ${fmtEur(b)}`, color: (calc.expCat[cat]?.[cm] || 0) > b ? EXPENSE : '#2A5C8E' }));
  const unpaid = items.filter((i) => i.kind === 'expense' && ['new', 'review', 'approved'].includes(i.status)).sort((a, b) => (a.due || '9') .localeCompare(b.due || '9'));
  const unpaidSum = unpaid.reduce((s, i) => s + i.amount, 0);

  const setStatus = async (i, status) => {
    try { await api(`/finance/${i.id}`, { method: 'PATCH', body: { status } }); toast(`${i.title}: ${STATUS[status][0].toLowerCase()}`); reload(); } catch (e) { toast(e.message, 'err'); }
  };
  const exportSheet = () => {
    const head = ['Kategória', ...months.map(monthLabel), 'Spolu'];
    const line = (n, o) => [n, ...months.map((m) => String(Math.round((o[m] || 0) * 100) / 100).replace('.', ',')), String(Math.round(rowSum(o) * 100) / 100).replace('.', ',')];
    downloadCsv('financny-harok.csv', [head, ['PRÍJMY'], ...incRows.map(([n, o]) => line(n, o)), ['NÁKLADY'], ...expRows.map(([n, o]) => line(n, o)),
      line('VÝSLEDOK', Object.fromEntries(months.map((m) => [m, calc.mi[m].income - calc.mi[m].expense - calc.mi[m].payroll])))]);
  };
  const exportItems = () => downloadCsv('financne-polozky.csv', [['Dátum', 'Druh', 'Popis', 'Kategória', 'Partner', 'Suma', 'Splatnosť', 'Stav'],
    ...items.map((i) => [i.day, i.kind === 'income' ? 'Príjem' : 'Náklad', i.title, i.category, i.supplier, String(i.amount).replace('.', ','), i.due, STATUS[i.status][0]])]);

  const shown = items.filter((i) => (!filter.kind || i.kind === filter.kind) && (!filter.status || i.status === filter.status)
    && (!filter.q || `${i.title} ${i.category} ${i.supplier}`.toLowerCase().includes(filter.q.toLowerCase())));

  const saveBudgets = async () => {
    try { await api('/finance/budgets', { method: 'PUT', body: budgetDraft }); toast('Rozpočet uložený'); setBudgetDraft(null); reload(); } catch (e) { toast(e.message, 'err'); }
  };

  const Cell = ({ v, cls = '' }) => <td className={`num ${v === 0 ? 'zero' : cls}`}>{v === 0 ? '–' : fmtEur(v)}</td>;

  return (
    <>
      <PageHead title="Financie" sub="Príjmy, náklady, faktúry na úhradu a výsledok hospodárenia. Mzdové náklady sa započítajú zo záložky Výplaty.">
        {canEdit && <button className="btn" onClick={() => setEdit({})}>Nová položka</button>}
      </PageHead>
      <div className="tabs">
        {[['overview', 'Prehľad'], ['sheet', 'Finančný hárok'], ['items', 'Položky'], ['budget', 'Rozpočet']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </div>

      {(tab === 'overview' || tab === 'sheet') && (
        <div className="row" style={{ marginBottom: 14 }}>
          <Segmented value={range} onChange={setRange} options={[{ value: 3, label: '3 mesiace' }, { value: 6, label: '6 mesiacov' }, { value: 12, label: '12 mesiacov' }]} />
          <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={onlyPaid} onChange={(e) => setOnlyPaid(e.target.checked)} /> Len uhradené položky</label>
        </div>
      )}

      {tab === 'overview' && (
        <div className="grid">
          <div className="grid cols-4">
            <div className="panel stat pos"><b>{fmtEur(calc.tot.income)}</b><span>príjmy</span></div>
            <div className="panel stat neg"><b>{fmtEur(calc.tot.expense)}</b><span>náklady vrátane miezd</span></div>
            <div className={`panel stat ${profit >= 0 ? 'pos' : 'neg'}`}><b>{fmtEur(profit)}</b><span>výsledok</span></div>
            <div className="panel stat"><b>{calc.tot.income ? `${Math.round((profit / calc.tot.income) * 100)} %` : '–'}</b><span>marža</span></div>
          </div>
          <section className="panel">
            <div className="head"><h3>Príjmy a náklady po mesiacoch</h3>
              <span className="key"><span><i style={{ background: INCOME }} />Príjmy</span><span><i style={{ background: EXPENSE }} />Náklady</span><span><i style={{ background: PAYROLL }} />Mzdy</span></span></div>
            <BarChart data={months.map((m) => ({ label: monthShort(m), values: [calc.mi[m].income, calc.mi[m].expense, calc.mi[m].payroll] }))}
              series={[{ label: 'Príjmy', color: INCOME }, { label: 'Náklady', color: EXPENSE }, { label: 'Mzdy', color: PAYROLL }]} />
          </section>
          <div className="grid cols-2">
            <section className="panel"><div className="head"><h3>Kumulatívny výsledok</h3></div><LineChart points={calc.cumulative} color={profit >= 0 ? INCOME : EXPENSE} zero /></section>
            <section className="panel"><div className="head"><h3>Kam idú náklady</h3></div>
              {expRows.length ? <Donut parts={expRows.map(([n, o], i) => ({ label: n, value: rowSum(o), color: n.startsWith('Mzdy') ? PAYROLL : SERIES_COLORS[i % 8] }))} center={[fmtEur(calc.tot.expense), 'náklady']} /> : <Empty title="Žiadne náklady v tomto období" />}</section>
          </div>
          <div className="grid cols-2">
            <section className="panel">
              <div className="head"><h3>Rozpočet – {monthLabel(cm)}</h3></div>
              {budgetRows.length ? <HBars rows={budgetRows} format={fmtEur} /> : <Empty title="Rozpočet nie je nastavený">Nastavte ho v záložke Rozpočet.</Empty>}
              <p className="muted" style={{ fontSize: 12.5, margin: '10px 0 0' }}>Čierna značka je plánovaný limit, červená farba znamená prekročenie.</p>
            </section>
            <section className="panel">
              <div className="head"><h3>Čaká na úhradu</h3><b>{fmtEur(unpaidSum)}</b></div>
              {unpaid.length === 0 ? <Empty title="Nič nečaká na úhradu" /> : (
                <ul className="list">{unpaid.slice(0, 7).map((i) => (
                  <li key={i.id}><button className="link" onClick={() => canEdit && setEdit(i)}><b>{i.title}</b><div className="muted" style={{ fontSize: 12.5 }}>{i.supplier} {i.due && <span className={i.due < todayIso() ? 'due late' : ''}>· splatné {fmtDateShort(i.due)}</span>}</div></button><b>{fmtEur(i.amount)}</b></li>
                ))}</ul>
              )}
            </section>
          </div>
        </div>
      )}

      {tab === 'sheet' && (
        <>
          <div className="row end" style={{ marginBottom: 10 }}><button className="btn ghost" onClick={exportSheet}>Export do CSV</button></div>
          <div className="sheet">
            <table>
              <thead><tr><th>Kategória</th>{months.map((m) => <th key={m} className="num" style={{ textTransform: 'capitalize' }}>{monthLabel(m)}</th>)}<th className="num">Spolu</th></tr></thead>
              <tbody>
                <tr className="group"><td colSpan={months.length + 2}>Príjmy</td></tr>
                {incRows.map(([n, o]) => <tr key={n}><td>{n}</td>{months.map((m) => <Cell key={m} v={o[m] || 0} />)}<Cell v={rowSum(o)} /></tr>)}
                <tr className="total"><td>Príjmy spolu</td>{months.map((m) => <Cell key={m} v={calc.mi[m].income} />)}<Cell v={calc.tot.income} /></tr>
                <tr className="group"><td colSpan={months.length + 2}>Náklady</td></tr>
                {expRows.map(([n, o]) => <tr key={n}><td>{n}</td>{months.map((m) => <Cell key={m} v={o[m] || 0} />)}<Cell v={rowSum(o)} /></tr>)}
                <tr className="total"><td>Náklady spolu</td>{months.map((m) => <Cell key={m} v={calc.mi[m].expense + calc.mi[m].payroll} />)}<Cell v={calc.tot.expense} /></tr>
                <tr className="group"><td>Výsledok</td>{months.map((m) => { const v = calc.mi[m].income - calc.mi[m].expense - calc.mi[m].payroll; return <td key={m} className={`num ${v < 0 ? 'neg' : 'pos'}`}>{fmtEur(v)}</td>; })}<td className={`num ${profit < 0 ? 'neg' : 'pos'}`}>{fmtEur(profit)}</td></tr>
              </tbody>
            </table>
          </div>
          {!data.payroll && <p className="muted" style={{ marginTop: 10 }}>Mzdové náklady v hárku nie sú, pretože nemáte oprávnenie vidieť výplaty.</p>}
        </>
      )}

      {tab === 'items' && (
        <>
          <div className="filters" style={{ marginBottom: 12 }}>
            <input type="search" placeholder="Hľadať" value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} aria-label="Hľadať" />
            <select value={filter.kind} onChange={(e) => setFilter({ ...filter, kind: e.target.value })} aria-label="Druh"><option value="">Príjmy aj náklady</option><option value="income">Príjmy</option><option value="expense">Náklady</option></select>
            <select value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })} aria-label="Stav"><option value="">Všetky stavy</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</select>
            <button className="btn ghost" onClick={exportItems}>Export do CSV</button>
          </div>
          {shown.length === 0 ? <Empty title="Žiadne položky">Zmeňte filter alebo pridajte novú položku.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Dátum</th><th>Popis</th><th>Kategória</th><th>Stav</th><th>Splatnosť</th><th className="num">Suma</th><th /></tr></thead>
                <tbody>{shown.slice(0, 300).map((i) => (
                  <tr key={i.id} className={canEdit ? 'click' : ''} onClick={() => canEdit && setEdit(i)}>
                    <td>{fmtDateShort(i.day)}</td>
                    <td><b>{i.title}</b><div className="muted" style={{ fontSize: 12.5 }}>{i.supplier}{i.requested_by ? ` · zadal ${teamById[i.requested_by]?.name}` : ''}</div></td>
                    <td>{i.category}</td>
                    <td><span className={`chip ${STATUS[i.status][1]}`}>{STATUS[i.status][0]}</span></td>
                    <td className={i.due && i.due < todayIso() && i.status !== 'paid' ? 'due late' : ''}>{i.due ? fmtDate(i.due) : ''}</td>
                    <td className="num" style={{ color: i.kind === 'income' ? INCOME : undefined }}>{i.kind === 'income' ? '+' : '−'}{fmtEur(i.amount, 2)}</td>
                    <td className="num" onClick={(e) => e.stopPropagation()}>
                      {canEdit && (i.status === 'new' || i.status === 'review') && <button className="btn small ghost" onClick={() => setStatus(i, 'approved')}>Schváliť</button>}{' '}
                      {canEdit && i.status === 'approved' && <button className="btn small" onClick={() => setStatus(i, 'paid')}>{i.kind === 'income' ? 'Prijaté' : 'Uhradiť'}</button>}
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </>
      )}

      {tab === 'budget' && (
        <section className="panel" style={{ maxWidth: 640 }}>
          <div className="head"><h3>Mesačný rozpočet nákladov</h3></div>
          <p className="muted" style={{ marginTop: 0 }}>Limit na mesiac pre každú kategóriu. Prehľad ho porovná so skutočnosťou.</p>
          {(() => {
            const draft = budgetDraft || budgets;
            const catsAll = [...new Set([...Object.keys(draft), ...cats])];
            return (
              <>
                <div className="form-grid">
                  {catsAll.map((c) => (
                    <Field key={c} label={c}><input type="number" min="0" step="10" disabled={!canEdit} value={draft[c] ?? ''} placeholder="bez limitu" onChange={(e) => setBudgetDraft({ ...draft, [c]: e.target.value })} /></Field>
                  ))}
                </div>
                {canEdit && <div className="row end" style={{ marginTop: 14 }}><button className="btn" disabled={!budgetDraft} onClick={saveBudgets}>Uložiť rozpočet</button></div>}
              </>
            );
          })()}
        </section>
      )}
      {edit && <ItemModal item={edit.id ? edit : null} cats={cats} onClose={() => setEdit(null)} onSaved={reload} />}
    </>
  );
}
