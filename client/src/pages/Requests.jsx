import React, { useState } from 'react';
import { api } from '../api.js';
import { useApp, useLoad, PageHead, Modal, Field, Empty, DeptTag, Avatar, fmtDate, fmtEur, fmtDateTime, todayIso } from '../ui.jsx';

const STATUS = {
  pending: ['Čaká na schválenie', 'warn'],
  approved: ['Schválená', 'ok'],
  rejected: ['Zamietnutá', 'bad'],
  returned: ['Vrátená na úpravu', 'info'],
};

function summary(r) {
  const d = r.data;
  const parts = [];
  if (d.from) parts.push(`${fmtDate(d.from)}${d.to && d.to !== d.from ? ` – ${fmtDate(d.to)}` : ''}`);
  if (d.amount) parts.push(fmtEur(d.amount, 2));
  if (d.date) parts.push(fmtDate(d.date));
  if (d.person) parts.push(d.person);
  if (d.position) parts.push(d.position);
  return parts.join(' · ');
}

function RequestForm({ types, initial, onClose, onSaved }) {
  const { toast } = useApp();
  const editing = !!initial;
  const [type, setType] = useState(initial?.type || 'vacation');
  const [title, setTitle] = useState(initial?.title || '');
  const [d, setD] = useState({ from: todayIso(), to: '', amount: '', date: '', person: '', position: '', note: '', ...(initial?.data || {}) });
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setD({ ...d, [k]: v });
  const dates = type === 'vacation' || type === 'timeoff';
  const money = type === 'equipment' || type === 'expense' || type === 'training';
  const people = type === 'hire' || type === 'offboard';
  const save = async () => {
    setBusy(true);
    try {
      const data = { note: d.note };
      if (dates) Object.assign(data, { from: d.from, to: d.to || '' });
      if (money) data.amount = d.amount;
      if (type === 'training') data.date = d.date;
      if (people) Object.assign(data, { person: d.person, position: d.position, date: d.date });
      if (editing) await api(`/requests/${initial.id}`, { method: 'PATCH', body: { title, data } });
      else await api('/requests', { method: 'POST', body: { type, title, data } });
      toast(editing ? 'Žiadosť odoslaná znova' : 'Žiadosť odoslaná'); onSaved(); onClose();
    } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  return (
    <Modal title={editing ? 'Upraviť žiadosť' : 'Nová žiadosť'} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Zrušiť</button><button className="btn" onClick={save} disabled={busy || !title.trim()}>{editing ? 'Odoslať znova' : 'Odoslať žiadosť'}</button></>}>
      <Field label="Druh žiadosti" hint={`Rozhoduje: ${types[type].approver === 'financie' ? 'Financie' : 'Administratíva'}`}>
        <select value={type} disabled={editing} onChange={(e) => setType(e.target.value)}>{Object.entries(types).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
      </Field>
      <Field label="Stručný názov"><input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={{ vacation: 'Letná dovolenka', equipment: 'Akumulátorový skrutkovač', expense: 'Cestovné – výjazd Nitra', hire: 'Nový servisný technik' }[type] || 'O čo žiadate?'} /></Field>
      {dates && <div className="form-grid"><Field label="Od"><input type="date" value={d.from} onChange={(e) => set('from', e.target.value)} /></Field><Field label="Do"><input type="date" min={d.from} value={d.to} onChange={(e) => set('to', e.target.value)} /></Field></div>}
      {money && <Field label="Suma (€)"><input type="number" min="0" step="0.01" value={d.amount} onChange={(e) => set('amount', e.target.value)} /></Field>}
      {type === 'training' && <Field label="Termín školenia"><input type="date" value={d.date} onChange={(e) => set('date', e.target.value)} /></Field>}
      {people && (
        <div className="form-grid">
          <Field label="Meno zamestnanca"><input type="text" value={d.person} onChange={(e) => set('person', e.target.value)} /></Field>
          <Field label="Pozícia"><input type="text" value={d.position} onChange={(e) => set('position', e.target.value)} /></Field>
          <Field label={type === 'hire' ? 'Dátum nástupu' : 'Posledný pracovný deň'}><input type="date" value={d.date} onChange={(e) => set('date', e.target.value)} /></Field>
        </div>
      )}
      <Field label="Poznámka"><textarea value={d.note} onChange={(e) => set('note', e.target.value)} placeholder="Doplňujúce informácie pre toho, kto rozhoduje." /></Field>
    </Modal>
  );
}

function Decide({ r, label, onClose, onSaved }) {
  const { toast } = useApp();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async (decision) => {
    setBusy(true);
    try { await api(`/requests/${r.id}/decide`, { method: 'POST', body: { decision, note } }); toast('Rozhodnutie uložené'); onSaved(); onClose(); } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  return (
    <Modal title="Rozhodnúť o žiadosti" onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Zavrieť</button><button className="btn danger" disabled={busy} onClick={() => go('reject')}>Zamietnuť</button><button className="btn ghost" disabled={busy} onClick={() => go('return')}>Vrátiť na úpravu</button><button className="btn good" disabled={busy} onClick={() => go('approve')}>Schváliť</button></>}>
      <div><b>{label}</b>: {r.title}<br /><span className="muted">{summary(r)}</span></div>
      {r.data.note && <p style={{ margin: 0 }}>{r.data.note}</p>}
      <Field label="Odkaz pre žiadateľa" hint="Povinné pri zamietnutí a vrátení. Pri schválení nepovinné.">
        <textarea value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Modal>
  );
}

export default function Requests() {
  const { me, teamById, admin, poll, doPoll } = useApp();
  const [data, error, reload] = useLoad(() => api('/requests'), [poll.pending], 20000);
  const [tab, setTab] = useState('');
  const [form, setForm] = useState(null);
  const [deciding, setDeciding] = useState(null);
  if (error) return <p className="error-text">{error}</p>;
  if (!data) return <p className="muted">Načítavam…</p>;
  const { requests, types } = data;
  const canDecide = (r) => r.status === 'pending' && (admin || (me.perms.approve && me.dept === r.approver_dept));
  const toDecide = requests.filter(canDecide);
  const mine = requests.filter((r) => r.requester_id === me.id);
  const active = tab || (toDecide.length ? 'decide' : 'mine');
  const list = active === 'decide' ? toDecide : active === 'mine' ? mine : requests;
  const done = () => { reload(); doPoll(); };

  return (
    <>
      <PageHead title="Žiadosti" sub="Dovolenky, vybavenie, školenia a náklady. Po odoslaní sa žiadosť objaví aj na kanbane.">
        <button className="btn" onClick={() => setForm({})}>Nová žiadosť</button>
      </PageHead>
      <div className="tabs">
        {(me.perms.approve || admin) && <button className={active === 'decide' ? 'on' : ''} onClick={() => setTab('decide')}>Na rozhodnutie {toDecide.length > 0 && <span className="badge">{toDecide.length}</span>}</button>}
        <button className={active === 'mine' ? 'on' : ''} onClick={() => setTab('mine')}>Moje žiadosti</button>
        {(me.perms.approve || admin) && <button className={active === 'all' ? 'on' : ''} onClick={() => setTab('all')}>Všetky</button>}
      </div>
      {list.length === 0 ? (
        <Empty title={active === 'decide' ? 'Nič nečaká na vaše rozhodnutie' : 'Zatiaľ žiadne žiadosti'}>{active === 'mine' ? 'Podajte prvú cez tlačidlo Nová žiadosť.' : ''}</Empty>
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Žiadosť</th><th>Podal</th><th>Rozhoduje</th><th>Stav</th><th /></tr></thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id}>
                  <td><b>{types[r.type]?.label}</b>: {r.title}<div className="muted" style={{ fontSize: 12.5 }}>{summary(r)}</div>{r.decision_note && <div style={{ fontSize: 12.5 }}>„{r.decision_note}“</div>}</td>
                  <td><div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}><Avatar user={teamById[r.requester_id]} size={24} />{teamById[r.requester_id]?.name}</div><span className="muted" style={{ fontSize: 12.5 }}>{fmtDateTime(r.created_at)}</span></td>
                  <td><DeptTag dept={r.approver_dept} /></td>
                  <td><span className={`chip ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</span>{r.decided_by && <div className="muted" style={{ fontSize: 12.5 }}>{teamById[r.decided_by]?.name}</div>}</td>
                  <td className="num">
                    {canDecide(r) && <button className="btn small" onClick={() => setDeciding(r)}>Rozhodnúť</button>}
                    {r.status === 'returned' && r.requester_id === me.id && <button className="btn small" onClick={() => setForm(r)}>Upraviť</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {form && <RequestForm types={types} initial={form.id ? form : null} onClose={() => setForm(null)} onSaved={done} />}
      {deciding && <Decide r={deciding} label={types[deciding.type]?.label} onClose={() => setDeciding(null)} onSaved={done} />}
    </>
  );
}
