import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, fileToPayload } from '../api.js';
import {
  useApp, useLoad, Avatar, DeptTag, Modal, Field, Empty, STATUSES, PRIORITIES, DEPT_COLOR,
  fmtDate, fmtDateShort, fmtDateTime, fmtH, daysSince, todayIso, confirmAsk,
} from '../ui.jsx';
import FileThread from '../FileThread.jsx';

const LABEL_SUGGEST = ['Nábor', 'Zmluvy', 'Dovolenky', 'Školenia', 'BOZP', 'Vybavenie', 'Výjazdy', 'Financie', 'Žiadosť'];

function Card({ t, onOpen, onDragStart, onDragEnd, dragging }) {
  const { teamById, depts } = useApp();
  const asg = teamById[t.assignee_id];
  const late = t.due && t.status !== 'done' && t.due < todayIso();
  const done = t.checklist.filter((c) => c.done).length;
  const showHand = t.status === 'waiting' || (t.holder_dept && t.holder_dept !== t.owner_dept && t.status !== 'done');
  const age = t.waiting_since ? daysSince(t.waiting_since) : 0;
  return (
    <button
      className={`card ${dragging ? 'dragging' : ''}`} draggable data-id={t.id}
      style={{ '--c': DEPT_COLOR[t.owner_dept] || '#888' }}
      onClick={() => onOpen(t.id)} onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(t.id)); onDragStart(t.id); }} onDragEnd={onDragEnd}
    >
      {t.labels.length > 0 && <div className="labels">{t.labels.map((l) => <span className="chip" key={l}>{l}</span>)}</div>}
      <h4>{t.confidential && <span title="Dôverná úloha">🔒 </span>}{t.title}</h4>
      {showHand && (
        <div className="hand" style={{ '--from': DEPT_COLOR[t.owner_dept] || '#888', '--to': DEPT_COLOR[t.holder_dept] || '#888' }}>
          <b>{depts[t.owner_dept] || '—'}</b><span className="arrow">→</span><b>{depts[t.holder_dept] || '—'}</b>
          {t.status === 'waiting' && <span className={`age ${age >= 3 ? 'late' : ''}`}>{age === 0 ? 'dnes' : `${age} d`}</span>}
        </div>
      )}
      {t.checklist.length > 0 && <div className="progress" title={`${done} z ${t.checklist.length} hotových`}><i style={{ width: `${(done / t.checklist.length) * 100}%` }} /></div>}
      <div className="meta">
        {t.due && <span className={`due ${late ? 'late' : ''}`}>{late ? 'Po termíne ' : ''}{fmtDateShort(t.due)}</span>}
        {(t.priority === 'urgent' || t.priority === 'high') && <span className={`prio-${t.priority}`}>{PRIORITIES[t.priority]}</span>}
        {t.logged > 0 && <span title="Odpracované">{fmtH(t.logged)}{t.estimate_h ? ` / ${fmtH(t.estimate_h)}` : ''}</span>}
        {t.ncomments > 0 && <span title="Komentáre">💬 {t.ncomments}</span>}
        {t.nfiles > 0 && <span title="Prílohy">📎 {t.nfiles}</span>}
        {asg && <span className="push"><Avatar user={asg} size={22} /></span>}
      </div>
    </button>
  );
}

function renderMentions(text) {
  return text.split(/(@[a-z0-9._-]+)/gi).map((p, i) => (p.startsWith('@') ? <span className="mention" key={i}>{p}</span> : p));
}

export function TaskModal({ taskId, initial, onClose, onChanged, openFile }) {
  const { me, team, teamById, depts, toast, admin } = useApp();
  const isNew = !taskId;
  const [detail, , reload] = useLoad(() => (taskId ? api(`/tasks/${taskId}`) : Promise.resolve(null)), [taskId]);
  const [f, setF] = useState(null);
  const [comment, setComment] = useState('');
  const [newCheck, setNewCheck] = useState('');
  const [handDept, setHandDept] = useState('');
  const [handNote, setHandNote] = useState('');
  const [wl, setWl] = useState({ day: todayIso(), hours: '', note: '' });
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const [thread, setThread] = useState(openFile || null);
  const [counts, setCounts] = useState({});
  useEffect(() => { if (openFile) setThread(openFile); }, [openFile]);

  useEffect(() => {
    if (isNew) {
      setF({ title: '', description: '', priority: 'normal', assignee_id: '', due: '', estimate_h: '', labels: [], checklist: [], confidential: false, status: 'new', holder_dept: '', ...(initial || {}) });
    } else if (detail) {
      const t = detail.task;
      setF({ ...t, assignee_id: t.assignee_id || '', due: t.due || '', estimate_h: t.estimate_h ?? '', description: t.description || '' });
    }
  }, [detail, isNew]); // eslint-disable-line
  if (!f) return <Modal title="Úloha" onClose={onClose}><p className="muted">Načítavam…</p></Modal>;

  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const canDelete = !isNew && (admin || f.creator_id === me.id);
  const run = async (fn, okMsg) => {
    setBusy(true);
    try { await fn(); if (okMsg) toast(okMsg); } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  const payload = () => ({
    title: f.title, description: f.description, priority: f.priority, assignee_id: f.assignee_id ? Number(f.assignee_id) : null,
    due: f.due || null, estimate_h: f.estimate_h || null, labels: f.labels, checklist: f.checklist, confidential: f.confidential,
    status: f.status, ...(f.holder_dept ? { holder_dept: f.holder_dept } : {}),
  });
  const save = () => run(async () => {
    if (isNew) await api('/tasks', { method: 'POST', body: payload() });
    else await api(`/tasks/${taskId}`, { method: 'PATCH', body: payload() });
    onChanged(); onClose();
  }, isNew ? 'Úloha vytvorená' : 'Úloha uložená');
  const remove = () => confirmAsk('Naozaj zmazať túto úlohu aj s komentármi a prílohami? Nedá sa vrátiť späť.') &&
    run(async () => { await api(`/tasks/${taskId}`, { method: 'DELETE' }); onChanged(); onClose(); }, 'Úloha zmazaná');
  const handoff = () => run(async () => {
    await api(`/tasks/${taskId}/handoff`, { method: 'POST', body: { dept: handDept, note: handNote } });
    onChanged(); onClose();
  }, `Úloha odovzdaná oddeleniu ${depts[handDept]}`);
  const addComment = () => comment.trim() && run(async () => { await api(`/tasks/${taskId}/comments`, { method: 'POST', body: { body: comment } }); setComment(''); reload(); onChanged(); });
  const addLog = () => run(async () => { await api('/worklogs', { method: 'POST', body: { ...wl, task_id: taskId } }); setWl({ ...wl, hours: '', note: '' }); reload(); onChanged(); }, 'Hodiny zapísané');
  const upload = (e) => run(async () => {
    for (const file of e.target.files) await api(`/tasks/${taskId}/files`, { method: 'POST', body: await fileToPayload(file) });
    e.target.value = ''; reload(); onChanged();
  }, 'Príloha nahraná');
  const delFile = (id) => confirmAsk('Zmazať prílohu?') && run(async () => { await api(`/files/${id}`, { method: 'DELETE' }); reload(); onChanged(); });
  const delLog = (id) => run(async () => { await api(`/worklogs/${id}`, { method: 'DELETE' }); reload(); onChanged(); });
  const addCheck = () => { if (newCheck.trim()) { set('checklist', [...f.checklist, { text: newCheck.trim(), done: false }]); setNewCheck(''); } };
  const toggleLabel = (l) => set('labels', f.labels.includes(l) ? f.labels.filter((x) => x !== l) : [...f.labels, l]);

  const otherDepts = Object.keys(depts).filter((d) => d !== me.dept);

  return (
    <>
    {thread && <FileThread key={thread} fileId={thread} onClose={() => setThread(null)} onCount={(id, n) => setCounts((c) => ({ ...c, [id]: n }))} />}
    <Modal
      wide title={isNew ? 'Nová úloha' : `Úloha #${taskId}`} onClose={onClose}
      footer={(
        <>
          {canDelete && <button className="btn danger" onClick={remove} disabled={busy} style={{ marginRight: 'auto' }}>Zmazať úlohu</button>}
          <button className="btn ghost" onClick={onClose}>Zavrieť</button>
          <button className="btn" onClick={save} disabled={busy || !f.title.trim()}>{isNew ? 'Vytvoriť úlohu' : 'Uložiť zmeny'}</button>
        </>
      )}
    >
      <div className="split">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Field label="Názov"><input type="text" value={f.title} onChange={(e) => set('title', e.target.value)} placeholder="Čo treba urobiť?" maxLength={200} /></Field>
          <Field label="Popis"><textarea value={f.description} onChange={(e) => set('description', e.target.value)} placeholder="Podrobnosti, kontext, čo presne druhá strana potrebuje." /></Field>
          <div>
            <div className="section-title">Kontrolný zoznam {f.checklist.length > 0 && <span className="muted">{f.checklist.filter((c) => c.done).length} z {f.checklist.length}</span>}</div>
            <div className="checklist">
              {f.checklist.map((c, i) => (
                <label key={i} className={c.done ? 'done' : ''}>
                  <input type="checkbox" checked={c.done} onChange={() => set('checklist', f.checklist.map((x, j) => (j === i ? { ...x, done: !x.done } : x)))} />
                  <span className="grow">{c.text}</span>
                  <button type="button" className="icon-btn" aria-label="Odstrániť položku" onClick={(e) => { e.preventDefault(); set('checklist', f.checklist.filter((_, j) => j !== i)); }}>✕</button>
                </label>
              ))}
              <div className="add">
                <input type="text" value={newCheck} onChange={(e) => setNewCheck(e.target.value)} placeholder="Pridať krok" onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addCheck())} />
                <button className="btn ghost" type="button" onClick={addCheck}>Pridať</button>
              </div>
            </div>
          </div>

          {!isNew && detail && (
            <>
              <div>
                <div className="section-title">Komentáre</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {detail.comments.length === 0 && <p className="muted" style={{ margin: 0 }}>Zatiaľ žiadny komentár. Označte kolegu cez @meno a dostane oznámenie.</p>}
                  {detail.comments.map((c) => (
                    <div className="comment" key={c.id}>
                      <Avatar user={teamById[c.user_id]} />
                      <div className="bubble"><small><b>{teamById[c.user_id]?.name}</b> · {fmtDateTime(c.created_at)}</small>{renderMentions(c.body)}</div>
                    </div>
                  ))}
                  <div className="row" style={{ alignItems: 'flex-end' }}>
                    <textarea className="grow" style={{ minHeight: 56 }} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Napíšte komentár. Napr. @jana prosím o potvrdenie." />
                    <button className="btn" onClick={addComment} disabled={busy || !comment.trim()}>Odoslať</button>
                  </div>
                </div>
              </div>
              <div>
                <div className="section-title">Prílohy <button className="btn ghost small" onClick={() => fileRef.current.click()}>Nahrať súbor</button></div>
                <input ref={fileRef} type="file" multiple hidden onChange={upload} />
                <div className="att-list">
                  {detail.files.length === 0 && <p className="muted" style={{ margin: 0 }}>Žiadne prílohy.</p>}
                  {detail.files.map((x) => {
                    const by = teamById[x.uploaded_by];
                    const n = counts[x.id] ?? x.ncomments;
                    return (
                      <div className="att" key={x.id}>
                        <a className="att-main" href={`/api/files/${x.id}`} target="_blank" rel="noreferrer">
                          <span className={`att-ico ${x.mime === 'application/pdf' ? 'pdf' : ''}`}>{(x.name.includes('.') ? x.name.split('.').pop() : '📎').slice(0, 4).toUpperCase()}</span>
                          <span className="att-t">
                            <b>{x.name}</b>
                            <small>{by?.name || 'Neznámy'} · {fmtDate(x.created_at)} · {Math.max(1, Math.round(x.size / 1024))} kB</small>
                          </span>
                        </a>
                        <button type="button" className={`att-chat ${n ? 'has' : ''}`} onClick={() => setThread(x.id)} aria-label={`Diskusia k súboru ${x.name}`}>
                          💬 <span>{n ? `Diskusia (${n})` : 'Diskutovať'}</span>
                        </button>
                        <button type="button" className="icon-btn" aria-label="Zmazať prílohu" onClick={() => delFile(x.id)}>✕</button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="side-meta">
          <Field label="Stav">
            <select value={f.status} onChange={(e) => set('status', e.target.value)}>{STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select>
          </Field>
          <Field label="Zodpovedný">
            <select value={f.assignee_id} onChange={(e) => set('assignee_id', e.target.value)}>
              <option value="">Nikto</option>
              {team.filter((u) => u.active).map((u) => <option key={u.id} value={u.id}>{u.name} ({depts[u.dept]})</option>)}
            </select>
          </Field>
          <Field label="U koho je teraz" hint="Oddelenie, ktoré má na úlohe pracovať.">
            <select value={f.holder_dept || ''} onChange={(e) => set('holder_dept', e.target.value)}>
              <option value="">{isNew ? 'Moje oddelenie' : '—'}</option>
              {Object.entries(depts).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <div className="form-grid">
            <Field label="Termín"><input type="date" value={f.due} onChange={(e) => set('due', e.target.value)} /></Field>
            <Field label="Odhad (h)"><input type="number" min="0" step="0.5" value={f.estimate_h} onChange={(e) => set('estimate_h', e.target.value)} /></Field>
          </div>
          <Field label="Priorita">
            <select value={f.priority} onChange={(e) => set('priority', e.target.value)}>{Object.entries(PRIORITIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </Field>
          <div>
            <div className="section-title">Štítky</div>
            <div className="pill-list">
              {[...new Set([...LABEL_SUGGEST, ...f.labels])].map((l) => (
                <button key={l} type="button" className={`chip ${f.labels.includes(l) ? 'info' : ''}`} style={{ border: 0 }} aria-pressed={f.labels.includes(l)} onClick={() => toggleLabel(l)}>{l}</button>
              ))}
            </div>
          </div>
          <label className="row" style={{ gap: 8 }}>
            <input type="checkbox" style={{ width: 16, height: 16 }} checked={f.confidential} onChange={(e) => set('confidential', e.target.checked)} />
            <span>Dôverná úloha <span className="muted">(vidí ju len autor, zodpovedný a administrátori)</span></span>
          </label>

          {!isNew && (
            <>
              <div className="panel" style={{ padding: 12 }}>
                <div className="section-title">Odovzdať druhej strane</div>
                <p className="muted" style={{ margin: '0 0 8px', fontSize: 13 }}>Úloha sa presunie do stĺpca „Čaká na druhú stranu“ a dotknutí dostanú oznámenie.</p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <select value={handDept} onChange={(e) => setHandDept(e.target.value)} aria-label="Oddelenie">
                    <option value="">Vyberte oddelenie</option>
                    {otherDepts.map((d) => <option key={d} value={d}>{depts[d]}</option>)}
                  </select>
                  <input type="text" value={handNote} onChange={(e) => setHandNote(e.target.value)} placeholder="Správa k odovzdaniu (nepovinné)" />
                  <button className="btn" onClick={handoff} disabled={busy || !handDept}>Odovzdať</button>
                </div>
              </div>
              <div className="panel" style={{ padding: 12 }}>
                <div className="section-title">Odpracované hodiny <span className="muted">{fmtH(f.logged)}{f.estimate_h ? ` z ${fmtH(f.estimate_h)}` : ''}</span></div>
                <div className="form-grid">
                  <input type="date" value={wl.day} onChange={(e) => setWl({ ...wl, day: e.target.value })} aria-label="Dátum" />
                  <input type="number" min="0" max="24" step="0.25" value={wl.hours} onChange={(e) => setWl({ ...wl, hours: e.target.value })} placeholder="Hodiny" aria-label="Hodiny" />
                </div>
                <div className="row" style={{ marginTop: 8 }}>
                  <input className="grow" type="text" value={wl.note} onChange={(e) => setWl({ ...wl, note: e.target.value })} placeholder="Čo sa robilo" />
                  <button className="btn ghost" onClick={addLog} disabled={busy || !wl.hours}>Zapísať</button>
                </div>
                <ul className="list" style={{ marginTop: 8 }}>
                  {detail?.worklogs.slice(0, 8).map((w) => (
                    <li key={w.id}>
                      <span className="grow">{fmtDateShort(w.day)} · <b>{fmtH(w.hours)}</b> <span className="muted">{teamById[w.user_id]?.name}{w.note ? ` · ${w.note}` : ''}</span></span>
                      {(w.user_id === me.id || me.perms.hoursAll) && <button className="icon-btn" aria-label="Zmazať záznam" onClick={() => delLog(w.id)}>✕</button>}
                    </li>
                  ))}
                </ul>
              </div>
              <p className="muted" style={{ fontSize: 12.5, margin: 0 }}>
                Zadal: {teamById[f.creator_id]?.name} (<DeptTag dept={f.owner_dept} />)<br />Vytvorené {fmtDate(f.created_at)}
              </p>
            </>
          )}
        </div>
      </div>
    </Modal>
    </>
  );
}

export default function Board() {
  const { route, go, depts, team, me, poll } = useApp();
  const [data, error, reload, setData] = useLoad(() => api('/tasks'), [poll.rev], 15000);
  const [creating, setCreating] = useState(null);
  const [drag, setDrag] = useState(null);
  const [over, setOver] = useState(null);
  const [filters, setFilters] = useState({ q: '', dept: '', who: '', label: '', mine: false });
  const openId = route.query.task ? Number(route.query.task) : null;

  const tasks = data?.tasks || [];
  const allLabels = useMemo(() => [...new Set(tasks.flatMap((t) => t.labels))].sort(), [tasks]);
  const visible = tasks.filter((t) => {
    if (filters.q && !`${t.title} ${t.description || ''}`.toLowerCase().includes(filters.q.toLowerCase())) return false;
    if (filters.dept && t.owner_dept !== filters.dept && t.holder_dept !== filters.dept) return false;
    if (filters.who && String(t.assignee_id) !== filters.who) return false;
    if (filters.label && !t.labels.includes(filters.label)) return false;
    if (filters.mine && t.assignee_id !== me.id) return false;
    return true;
  });
  const byStatus = (s) => visible.filter((t) => t.status === s).sort((a, b) => a.position - b.position);

  const drop = async (e, status) => {
    e.preventDefault();
    setOver(null);
    const id = Number(e.dataTransfer.getData('text/plain')) || drag;
    setDrag(null);
    if (!id) return;
    const col = e.currentTarget.querySelector('.col-body');
    const cards = [...col.querySelectorAll('.card')].filter((c) => Number(c.dataset.id) !== id);
    let idx = cards.findIndex((c) => { const r = c.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    if (idx < 0) idx = cards.length;
    const ids = cards.map((c) => Number(c.dataset.id));
    ids.splice(idx, 0, id);
    setData((d) => ({ tasks: d.tasks.map((t) => (t.id === id ? { ...t, status, position: idx - 0.5 } : t)) }));
    try { await api('/tasks/reorder', { method: 'POST', body: { status, ids } }); } catch { /* obnoví sa nižšie */ }
    reload();
  };

  return (
    <>
      <div className="board-bar">
        <h1>Kanban</h1>
        <div className="filters">
          <input type="search" placeholder="Hľadať v úlohách" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} aria-label="Hľadať v úlohách" />
          <select value={filters.dept} onChange={(e) => setFilters({ ...filters, dept: e.target.value })} aria-label="Oddelenie">
            <option value="">Všetky oddelenia</option>{Object.entries(depts).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select value={filters.who} onChange={(e) => setFilters({ ...filters, who: e.target.value })} aria-label="Zodpovedný">
            <option value="">Všetci ľudia</option>{team.filter((u) => u.active).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          <select value={filters.label} onChange={(e) => setFilters({ ...filters, label: e.target.value })} aria-label="Štítok">
            <option value="">Všetky štítky</option>{allLabels.map((l) => <option key={l}>{l}</option>)}
          </select>
          <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={filters.mine} onChange={(e) => setFilters({ ...filters, mine: e.target.checked })} /> Len moje</label>
          <button className="btn" onClick={() => setCreating({})}>Nová úloha</button>
        </div>
      </div>
      {error && <p className="error-text" style={{ padding: '0 24px' }}>{error}</p>}
      <div className="board">
        {STATUSES.map((s) => {
          const list = byStatus(s.key);
          return (
            <section
              key={s.key} className={`column ${over === s.key ? 'over' : ''}`} aria-label={s.label}
              onDragOver={(e) => { e.preventDefault(); if (over !== s.key) setOver(s.key); }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(null); }}
              onDrop={(e) => drop(e, s.key)}
            >
              <div className={`col-head ${s.key}`}>{s.label}<span className="count">{list.length}</span></div>
              <div className="col-body">
                {list.map((t) => <Card key={t.id} t={t} dragging={drag === t.id} onOpen={(id) => go(`/board?task=${id}`)} onDragStart={setDrag} onDragEnd={() => { setDrag(null); setOver(null); }} />)}
                {list.length === 0 && <p className="muted" style={{ margin: '6px 4px', fontSize: 13 }}>{data ? 'Presuňte sem kartu.' : 'Načítavam…'}</p>}
              </div>
              <button className="col-add" onClick={() => setCreating({ status: s.key })}>+ Pridať úlohu</button>
            </section>
          );
        })}
      </div>
      {openId && <TaskModal key={openId} taskId={openId} openFile={Number(route.query.file) || null} onClose={() => go('/board')} onChanged={reload} />}
      {creating && <TaskModal initial={creating} onClose={() => setCreating(null)} onChanged={reload} />}
    </>
  );
}
