import React, { useState } from 'react';
import { api, fileToPayload } from '../api.js';
import { useApp, useLoad, PageHead, Modal, Field, Empty, DeptTag, Avatar, Segmented, fmtDate, todayIso, addDays, confirmAsk } from '../ui.jsx';

const STATUS = { active: 'Aktívny', candidate: 'Kandidát', left: 'Odišiel' };

function certState(c) {
  if (!c.valid_to) return ['', 'Bez expirácie'];
  if (c.valid_to < todayIso()) return ['bad', `Vypršalo ${fmtDate(c.valid_to)}`];
  if (c.valid_to <= addDays(todayIso(), 45)) return ['warn', `Do ${fmtDate(c.valid_to)}`];
  return ['ok', `Do ${fmtDate(c.valid_to)}`];
}

function PersonModal({ person, onClose, onSaved }) {
  const { me, team, depts, toast } = useApp();
  const isNew = !person.id;
  const [f, setF] = useState({ name: '', position: '', dept: 'technik', phone: '', email: '', start_date: '', end_date: '', contract: '', hourly_rate: '', status: 'active', note: '', user_id: '', ...person });
  const [cert, setCert] = useState({ name: '', valid_to: '' });
  const [files, , reloadFiles] = useLoad(() => (person.id ? api(`/people/${person.id}/files`) : Promise.resolve({ files: [] })), [person.id]);
  const [busy, setBusy] = useState(false);
  const [certs, setCerts] = useState(person.certs || []);
  const canEdit = me.perms.peopleEdit;
  const set = (k, v) => setF({ ...f, [k]: v });
  const save = async () => {
    setBusy(true);
    try {
      const body = { ...f, user_id: f.user_id ? Number(f.user_id) : null };
      await api(isNew ? '/people' : `/people/${person.id}`, { method: isNew ? 'POST' : 'PATCH', body });
      toast('Uložené'); onSaved(); onClose();
    } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  const del = async () => {
    if (!confirmAsk('Zmazať zamestnanca? Nedá sa vrátiť späť. Ak odišiel, radšej mu nastavte stav „Odišiel“.')) return;
    try { await api(`/people/${person.id}`, { method: 'DELETE' }); toast('Zmazané'); onSaved(); onClose(); } catch (e) { toast(e.message, 'err'); }
  };
  const refreshCerts = async () => { const d = await api('/people'); setCerts(d.people.find((x) => x.id === person.id)?.certs || []); onSaved(); };
  const addCert = async () => { try { await api(`/people/${person.id}/certs`, { method: 'POST', body: cert }); setCert({ name: '', valid_to: '' }); await refreshCerts(); } catch (e) { toast(e.message, 'err'); } };
  const delCert = async (id) => { try { await api(`/certs/${id}`, { method: 'DELETE' }); await refreshCerts(); } catch (e) { toast(e.message, 'err'); } };
  const upload = async (e) => {
    try { for (const file of e.target.files) await api(`/people/${person.id}/files`, { method: 'POST', body: await fileToPayload(file) }); e.target.value = ''; reloadFiles(); toast('Súbor nahraný'); onSaved(); } catch (err) { toast(err.message, 'err'); }
  };
  const delFile = async (id) => { if (confirmAsk('Zmazať súbor?')) { await api(`/files/${id}`, { method: 'DELETE' }); reloadFiles(); onSaved(); } };

  return (
    <Modal wide title={isNew ? 'Nový zamestnanec' : person.name} onClose={onClose}
      footer={<>{!isNew && canEdit && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={del}>Zmazať</button>}<button className="btn ghost" onClick={onClose}>Zavrieť</button>{canEdit && <button className="btn" onClick={save} disabled={busy || !f.name.trim()}>Uložiť</button>}</>}>
      <div className="split">
        <div className="form-grid" style={{ alignContent: 'start' }}>
          <Field label="Meno a priezvisko" span={2}><input type="text" disabled={!canEdit} value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
          <Field label="Pozícia"><input type="text" disabled={!canEdit} value={f.position || ''} onChange={(e) => set('position', e.target.value)} /></Field>
          <Field label="Oddelenie"><select disabled={!canEdit} value={f.dept || ''} onChange={(e) => set('dept', e.target.value)}>{Object.entries(depts).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="Telefón"><input type="tel" disabled={!canEdit} value={f.phone || ''} onChange={(e) => set('phone', e.target.value)} /></Field>
          <Field label="E-mail"><input type="email" disabled={!canEdit} value={f.email || ''} onChange={(e) => set('email', e.target.value)} /></Field>
          <Field label="Nástup"><input type="date" disabled={!canEdit} value={f.start_date || ''} onChange={(e) => set('start_date', e.target.value)} /></Field>
          <Field label="Koniec pomeru"><input type="date" disabled={!canEdit} value={f.end_date || ''} onChange={(e) => set('end_date', e.target.value)} /></Field>
          <Field label="Druh zmluvy"><input type="text" disabled={!canEdit} value={f.contract || ''} onChange={(e) => set('contract', e.target.value)} placeholder="Pracovná zmluva, dohoda…" /></Field>
          <Field label="Stav"><select disabled={!canEdit} value={f.status} onChange={(e) => set('status', e.target.value)}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          {me.perms.payroll && <Field label="Hodinová sadzba (€)" hint="Použije sa pri príprave výplat."><input type="number" min="0" step="0.1" disabled={!canEdit} value={f.hourly_rate ?? ''} onChange={(e) => set('hourly_rate', e.target.value)} /></Field>}
          <Field label="Prihlasovací účet" hint="Prepojí zamestnanca s účtom, aby videl svoje výplaty a hodiny."><select disabled={!canEdit} value={f.user_id || ''} onChange={(e) => set('user_id', e.target.value)}><option value="">Bez účtu</option>{team.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
          <Field label="Poznámka" span={2}><textarea disabled={!canEdit} value={f.note || ''} onChange={(e) => set('note', e.target.value)} /></Field>
        </div>
        {!isNew && (
          <div className="side-meta">
            <div>
              <div className="section-title">Školenia a oprávnenia</div>
              <ul className="list">
                {certs.length === 0 && <li className="muted">Zatiaľ žiadne.</li>}
                {certs.map((c) => { const [k, t] = certState(c); return (
                  <li key={c.id}><span className="grow"><b>{c.name}</b><br /><span className={`chip ${k}`}>{t}</span></span>{canEdit && <button className="icon-btn" aria-label="Odstrániť" onClick={() => delCert(c.id)}>✕</button>}</li>
                ); })}
              </ul>
              {canEdit && (
                <div className="form-grid" style={{ marginTop: 8 }}>
                  <input type="text" placeholder="Názov (napr. BOZP)" value={cert.name} onChange={(e) => setCert({ ...cert, name: e.target.value })} aria-label="Názov školenia" />
                  <input type="date" value={cert.valid_to} onChange={(e) => setCert({ ...cert, valid_to: e.target.value })} aria-label="Platné do" />
                  <button className="btn ghost" onClick={addCert} disabled={!cert.name.trim()} style={{ gridColumn: '1 / -1' }}>Pridať školenie</button>
                </div>
              )}
            </div>
            <div>
              <div className="section-title">Dokumenty zamestnanca {canEdit && <label className="btn ghost small" style={{ cursor: 'pointer' }}>Nahrať<input type="file" multiple hidden onChange={upload} /></label>}</div>
              <div className="files">
                {(files?.files || []).length === 0 && <span className="muted">Žiadne súbory (zmluva, potvrdenia…).</span>}
                {(files?.files || []).map((x) => <a key={x.id} href={`/api/files/${x.id}`} target="_blank" rel="noreferrer"><span className="grow">📎 {x.name}</span><span className="file-meta"><span>{Math.max(1, Math.round(x.size / 1024))} kB</span><span title="Nahraté">{fmtDate(x.created_at)}</span></span>{canEdit && <button className="icon-btn" aria-label="Zmazať" onClick={(e) => { e.preventDefault(); delFile(x.id); }}>✕</button>}</a>)}
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

function Directory() {
  const { team, depts } = useApp();
  return (
    <>
      <PageHead title="Tím" sub="Kontakty na kolegov." />
      <div className="grid cols-3">
        {team.filter((u) => u.active).map((u) => (
          <div className="panel" key={u.id} style={{ display: 'flex', gap: 12 }}>
            <Avatar user={u} size={44} />
            <div style={{ minWidth: 0 }}>
              <b>{u.name}</b><div className="muted">{u.title}</div><DeptTag dept={u.dept} />
              <div style={{ marginTop: 6, fontSize: 13 }}>{u.phone && <div>{u.phone}</div>}{u.email && <div style={{ overflowWrap: 'anywhere' }}>{u.email}</div>}</div>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

export default function People() {
  const { me } = useApp();
  const [data, error, reload] = useLoad(() => (me.perms.people ? api('/people') : Promise.resolve(null)), []);
  const [tab, setTab] = useState('active');
  const [view, setView] = useState('table');
  const [edit, setEdit] = useState(null);
  if (!me.perms.people) return <Directory />;
  if (error) return <p className="error-text">{error}</p>;
  if (!data) return <p className="muted">Načítavam…</p>;
  const list = data.people.filter((p) => p.status === tab);
  const soon = addDays(todayIso(), 45);
  const expiring = data.people.filter((p) => p.status === 'active').flatMap((p) => p.certs.filter((c) => c.valid_to && c.valid_to <= soon).map((c) => ({ ...c, person: p.name })));

  return (
    <>
      <PageHead title="Zamestnanci" sub="Údaje o ľuďoch, zmluvy a platnosť školení. Vidia ich len oprávnení.">
        <Segmented value={view} onChange={setView} options={[{ value: 'table', label: 'Zoznam' }, { value: 'team', label: 'Kontakty' }]} />
        {me.perms.peopleEdit && <button className="btn" onClick={() => setEdit({})}>Pridať zamestnanca</button>}
      </PageHead>
      {expiring.length > 0 && (
        <div className="panel" style={{ marginBottom: 16, borderColor: '#d9c18a' }}>
          <div className="head"><h3>Končí platnosť školení</h3></div>
          <div className="pill-list">{expiring.map((c) => { const [k, t] = certState(c); return <span key={c.id} className={`chip ${k}`}>{c.person}: {c.name} · {t}</span>; })}</div>
        </div>
      )}
      <div className="tabs">{Object.entries(STATUS).map(([k, v]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{v} ({data.people.filter((p) => p.status === k).length})</button>)}</div>
      {list.length === 0 ? <Empty title="Nikto v tejto skupine">{tab === 'candidate' ? 'Sem pridajte uchádzačov o prácu.' : ''}</Empty> : view === 'table' ? (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Meno</th><th>Oddelenie</th><th>Kontakt</th><th>Nástup</th><th>Školenia</th></tr></thead>
            <tbody>{list.map((p) => (
              <tr key={p.id} className="click" onClick={() => setEdit(p)}>
                <td><b>{p.name}</b><div className="muted" style={{ fontSize: 12.5 }}>{p.position}</div></td>
                <td><DeptTag dept={p.dept} /></td>
                <td>{p.phone}<div className="muted" style={{ fontSize: 12.5 }}>{p.email}</div></td>
                <td>{fmtDate(p.start_date)}</td>
                <td><div className="pill-list">{p.certs.map((c) => <span key={c.id} className={`chip ${certState(c)[0]}`} title={certState(c)[1]}>{c.name}</span>)}</div></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : (
        <div className="grid cols-3">{list.map((p) => (
          <button key={p.id} className="panel" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => setEdit(p)}>
            <b>{p.name}</b><div className="muted">{p.position}</div><DeptTag dept={p.dept} />
            <div style={{ marginTop: 6, fontSize: 13 }}>{p.phone}<br />{p.email}</div>
          </button>
        ))}</div>
      )}
      {edit && <PersonModal person={edit} onClose={() => setEdit(null)} onSaved={reload} />}
    </>
  );
}
