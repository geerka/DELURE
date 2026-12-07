import React, { useState } from 'react';
import { api } from '../api.js';
import {
  useApp, useLoad, PageHead, Modal, Field, Segmented, EVENT_TYPES, MONTHS, DAYS_SHORT, DEPT_COLOR,
  iso, todayIso, parseIso, addDays, fmtDate, fmtTime, confirmAsk,
} from '../ui.jsx';

function EventModal({ ev, onClose, onSaved }) {
  const { me, team, teamById, toast, admin } = useApp();
  const isNew = !ev.id;
  const [f, setF] = useState({
    title: ev.title || '', type: ev.type || 'meeting', user_id: ev.user_id || '', start: (ev.start || todayIso()).slice(0, 10),
    time: ev.start && ev.start.length > 10 ? ev.start.slice(11, 16) : '', end: ev.end ? ev.end.slice(0, 10) : '', note: ev.note || '',
  });
  const [busy, setBusy] = useState(false);
  const canEdit = isNew || admin || ev.created_by === me.id || me.perms.approve;
  const set = (k, v) => setF({ ...f, [k]: v });
  const body = () => ({ title: f.title, type: f.type, user_id: f.user_id ? Number(f.user_id) : null, start: f.time ? `${f.start}T${f.time}` : f.start, end: f.end || null, note: f.note });
  const save = async () => {
    setBusy(true);
    try {
      await api(isNew ? '/events' : `/events/${ev.id}`, { method: isNew ? 'POST' : 'PATCH', body: body() });
      toast('Udalosť uložená'); onSaved(); onClose();
    } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  const del = async () => {
    if (!confirmAsk('Zmazať túto udalosť?')) return;
    try { await api(`/events/${ev.id}`, { method: 'DELETE' }); toast('Udalosť zmazaná'); onSaved(); onClose(); } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <Modal
      title={isNew ? 'Nová udalosť' : 'Udalosť'} onClose={onClose}
      footer={(
        <>
          {!isNew && canEdit && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={del}>Zmazať</button>}
          <button className="btn ghost" onClick={onClose}>Zavrieť</button>
          {canEdit && <button className="btn" onClick={save} disabled={busy || !f.title.trim()}>Uložiť</button>}
        </>
      )}
    >
      <Field label="Názov"><input type="text" value={f.title} disabled={!canEdit} onChange={(e) => set('title', e.target.value)} placeholder="Napr. Porada alebo Dovolenka" /></Field>
      <div className="form-grid">
        <Field label="Druh"><select value={f.type} disabled={!canEdit} onChange={(e) => set('type', e.target.value)}>{Object.entries(EVENT_TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Field>
        <Field label="Týka sa"><select value={f.user_id} disabled={!canEdit} onChange={(e) => set('user_id', e.target.value)}><option value="">Všetkých</option>{team.filter((u) => u.active).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
        <Field label="Od"><input type="date" value={f.start} disabled={!canEdit} onChange={(e) => set('start', e.target.value)} /></Field>
        <Field label="Čas začiatku" hint="Nechajte prázdne pre celý deň."><input type="time" value={f.time} disabled={!canEdit} onChange={(e) => set('time', e.target.value)} /></Field>
        <Field label="Do (nepovinné)"><input type="date" value={f.end} min={f.start} disabled={!canEdit} onChange={(e) => set('end', e.target.value)} /></Field>
      </div>
      <Field label="Poznámka"><textarea value={f.note} disabled={!canEdit} onChange={(e) => set('note', e.target.value)} /></Field>
      {!isNew && <p className="muted" style={{ margin: 0, fontSize: 13 }}>Vytvoril: {teamById[ev.created_by]?.name || '—'}</p>}
    </Modal>
  );
}

export default function CalendarPage() {
  const { go, team, teamById } = useApp();
  const [view, setView] = useState('month');
  const [cursor, setCursor] = useState(todayIso());
  const [who, setWho] = useState('');
  const [showTasks, setShowTasks] = useState(true);
  const [editing, setEditing] = useState(null);

  const c = parseIso(cursor);
  let from; let to;
  if (view === 'month') {
    const first = new Date(c.getFullYear(), c.getMonth(), 1);
    const offset = (first.getDay() + 6) % 7;
    from = addDays(iso(first), -offset);
    to = addDays(from, 41);
  } else {
    const offset = (c.getDay() + 6) % 7;
    from = addDays(cursor, -offset);
    to = addDays(from, 6);
  }
  const [evData, , reloadEv] = useLoad(() => api(`/events?from=${from}&to=${to}`), [from, to], 30000);
  const [taskData, , reloadTasks] = useLoad(() => api('/tasks'), [], 60000);
  const events = (evData?.events || []).filter((e) => !who || String(e.user_id) === who || !e.user_id);
  const tasks = showTasks ? (taskData?.tasks || []).filter((t) => t.due && t.status !== 'done' && (!who || String(t.assignee_id) === who)) : [];

  const days = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const forDay = (d) => events.filter((e) => e.start.slice(0, 10) <= d && (e.end || e.start).slice(0, 10) >= d);
  const tasksFor = (d) => tasks.filter((t) => t.due === d);
  const shift = (n) => {
    const d = parseIso(cursor);
    if (view === 'month') d.setMonth(d.getMonth() + n); else d.setDate(d.getDate() + 7 * n);
    setCursor(iso(d));
  };
  const title = view === 'month' ? `${MONTHS[c.getMonth()]} ${c.getFullYear()}` : `${fmtDate(from)} – ${fmtDate(to)}`;
  const reload = () => { reloadEv(); reloadTasks(); };
  const t0 = todayIso();

  const EvBtn = ({ e }) => (
    <button className="ev" style={{ '--c': EVENT_TYPES[e.type].color }} onClick={(ev) => { ev.stopPropagation(); setEditing(e); }}
      title={`${EVENT_TYPES[e.type].label}${e.user_id ? ` – ${teamById[e.user_id]?.name}` : ''}`}>
      {fmtTime(e.start)} {e.user_id && ['vacation', 'sick'].includes(e.type) ? `${teamById[e.user_id]?.name.split(' ')[0]}: ` : ''}{e.title}
    </button>
  );
  const TaskBtn = ({ t }) => (
    <button className="ev task" style={{ '--c': DEPT_COLOR[t.owner_dept] }} onClick={(ev) => { ev.stopPropagation(); go(`/board?task=${t.id}`); }} title="Termín úlohy">▢ {t.title}</button>
  );

  return (
    <>
      <PageHead title="Kalendár" sub="Dovolenky, PN, školenia, výjazdy, porady a termíny úloh.">
        <button className="btn" onClick={() => setEditing({ start: cursor })}>Nová udalosť</button>
      </PageHead>
      <div className="row" style={{ marginBottom: 14, justifyContent: 'space-between' }}>
        <div className="row">
          <button className="btn ghost" onClick={() => shift(-1)} aria-label="Späť">‹</button>
          <button className="btn ghost" onClick={() => setCursor(t0)}>Dnes</button>
          <button className="btn ghost" onClick={() => shift(1)} aria-label="Ďalej">›</button>
          <h2 style={{ fontSize: 22, marginLeft: 6, textTransform: 'capitalize' }}>{title}</h2>
        </div>
        <div className="row">
          <select value={who} onChange={(e) => setWho(e.target.value)} style={{ width: 'auto' }} aria-label="Osoba">
            <option value="">Všetci</option>{team.filter((u) => u.active).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={showTasks} onChange={(e) => setShowTasks(e.target.checked)} /> Termíny úloh</label>
          <Segmented value={view} onChange={setView} options={[{ value: 'month', label: 'Mesiac' }, { value: 'week', label: 'Týždeň' }]} />
        </div>
      </div>

      {view === 'month' ? (
        <div className="cal">
          <div className="cal-head">{DAYS_SHORT.map((d) => <div key={d}>{d}</div>)}</div>
          <div className="cal-grid">
            {days.map((d) => {
              const evs = forDay(d); const ts = tasksFor(d);
              const items = [...evs.map((e) => <EvBtn key={`e${e.id}`} e={e} />), ...ts.map((t) => <TaskBtn key={`t${t.id}`} t={t} />)];
              const dow = (parseIso(d).getDay() + 6) % 7;
              return (
                <div key={d} role="button" tabIndex={0} className={`cal-cell ${parseIso(d).getMonth() !== c.getMonth() ? 'other' : ''} ${dow > 4 ? 'weekend' : ''} ${d === t0 ? 'today' : ''}`}
                  onClick={() => setEditing({ start: d })} onKeyDown={(e) => e.key === 'Enter' && setEditing({ start: d })} aria-label={`Pridať udalosť ${fmtDate(d)}`}>
                  <span className="dn">{Number(d.slice(8))}</span>
                  {items.slice(0, 3)}
                  {items.length > 3 && <button className="ev more" onClick={(e) => { e.stopPropagation(); setView('week'); setCursor(d); }}>+ {items.length - 3} ďalších</button>}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="week">
          {days.map((d, i) => (
            <div key={d} className={`day ${d === t0 ? 'today' : ''}`}>
              <h4>{DAYS_SHORT[i]} <span className="muted">{fmtDate(d).slice(0, -5)}</span></h4>
              {forDay(d).map((e) => <EvBtn key={e.id} e={e} />)}
              {tasksFor(d).map((t) => <TaskBtn key={t.id} t={t} />)}
              <button className="btn ghost small" style={{ marginTop: 'auto' }} onClick={() => setEditing({ start: d })}>+ Pridať</button>
            </div>
          ))}
        </div>
      )}
      <div className="legend-inline" style={{ marginTop: 12 }}>
        {Object.values(EVENT_TYPES).map((t) => <span key={t.label}><i style={{ '--c': t.color }} />{t.label}</span>)}
      </div>
      {editing && <EventModal ev={editing} onClose={() => setEditing(null)} onSaved={reload} />}
    </>
  );
}
