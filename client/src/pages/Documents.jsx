import React, { useRef, useState } from 'react';
import { api, fileToPayload } from '../api.js';
import { useApp, useLoad, PageHead, Modal, Field, Empty, fmtDate, confirmAsk } from '../ui.jsx';

const VIS = { all: 'Všetci', technik: 'Technik', administrativa: 'Administratíva', financie: 'Financie', vedenie: 'Len vedenie' };
const CATS = ['Zmluvy', 'Smernice', 'Formuláre', 'Bezpečnosť a BOZP', 'Návody', 'Financie', 'Iné'];

function Upload({ onClose, onSaved }) {
  const { toast } = useApp();
  const [f, setF] = useState({ title: '', category: 'Zmluvy', visibility: 'all', note: '' });
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await api('/documents', { method: 'POST', body: { ...f, file: await fileToPayload(file) } }); toast('Dokument nahraný'); onSaved(); onClose(); } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  return (
    <Modal title="Nový dokument" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Zrušiť</button><button className="btn" disabled={busy || !file || !f.title.trim()} onClick={save}>Nahrať</button></>}>
      <Field label="Súbor" hint="Najviac 14 MB."><input type="file" onChange={(e) => { const x = e.target.files[0]; setFile(x); if (x && !f.title) setF({ ...f, title: x.name.replace(/\.[^.]+$/, '') }); }} /></Field>
      <Field label="Názov"><input type="text" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
      <div className="form-grid">
        <Field label="Kategória"><select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{CATS.map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Kto ho uvidí"><select value={f.visibility} onChange={(e) => setF({ ...f, visibility: e.target.value })}>{Object.entries(VIS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      </div>
      <Field label="Poznámka"><input type="text" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
    </Modal>
  );
}

export default function Documents() {
  const { me, toast, teamById } = useApp();
  const [data, error, reload] = useLoad(() => api('/documents'), []);
  const [up, setUp] = useState(false);
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const verRef = useRef(null);
  const [verFor, setVerFor] = useState(null);
  const can = me.perms.documents;
  if (error) return <p className="error-text">{error}</p>;
  if (!data) return <p className="muted">Načítavam…</p>;
  const docs = data.documents.filter((d) => (!cat || d.category === cat) && (!q || `${d.title} ${d.note || ''}`.toLowerCase().includes(q.toLowerCase())));
  const cats = [...new Set(data.documents.map((d) => d.category).filter(Boolean))];

  const newVersion = async (e) => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    try { await api(`/documents/${verFor}/version`, { method: 'POST', body: { file: await fileToPayload(file) } }); toast('Nová verzia nahraná'); reload(); } catch (err) { toast(err.message, 'err'); }
  };
  const del = async (d) => { if (confirmAsk(`Zmazať dokument „${d.title}“ aj so všetkými verziami?`)) { try { await api(`/documents/${d.id}`, { method: 'DELETE' }); toast('Dokument zmazaný'); reload(); } catch (e) { toast(e.message, 'err'); } } };

  return (
    <>
      <PageHead title="Dokumenty" sub="Zmluvy, smernice a formuláre na jednom mieste. Každý dokument vidia len tí, ktorým ho sprístupníte.">
        {can && <button className="btn" onClick={() => setUp(true)}>Nahrať dokument</button>}
      </PageHead>
      <div className="filters" style={{ marginBottom: 14 }}>
        <input type="search" placeholder="Hľadať dokument" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Hľadať dokument" />
        <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Kategória"><option value="">Všetky kategórie</option>{cats.map((c) => <option key={c}>{c}</option>)}</select>
      </div>
      <input ref={verRef} type="file" hidden onChange={newVersion} />
      {docs.length === 0 ? <Empty title="Žiadne dokumenty">{can ? 'Nahrajte prvý cez tlačidlo hore.' : 'Zatiaľ vám nikto nič nesprístupnil.'}</Empty> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Dokument</th><th>Kategória</th><th>Kto vidí</th><th>Verzia</th><th>Zmenené</th><th /></tr></thead>
            <tbody>{docs.map((d) => (
              <tr key={d.id}>
                <td><b>{d.files[0] ? <a href={`/api/files/${d.files[0].id}`} target="_blank" rel="noreferrer">{d.title}</a> : d.title}</b><div className="muted" style={{ fontSize: 12.5 }}>{d.note} {d.files[0] && `· ${d.files[0].name}`}</div>
                  {d.files.length > 1 && <details style={{ fontSize: 12.5 }}><summary>Staršie verzie ({d.files.length - 1})</summary>{d.files.slice(1).map((f, i) => <div key={f.id}><a href={`/api/files/${f.id}`} target="_blank" rel="noreferrer">v{d.files.length - 1 - i} · {f.name}</a> <span className="muted">{fmtDate(f.created_at)}</span></div>)}</details>}</td>
                <td>{d.category}</td>
                <td><span className="chip">{VIS[d.visibility]}</span></td>
                <td>v{d.version}</td>
                <td>{fmtDate(d.updated_at)}<div className="muted" style={{ fontSize: 12.5 }}>{teamById[d.uploaded_by]?.name}</div></td>
                <td className="num">{can && <><button className="btn ghost small" onClick={() => { setVerFor(d.id); setTimeout(() => verRef.current.click(), 0); }}>Nová verzia</button> <button className="icon-btn" aria-label="Zmazať dokument" onClick={() => del(d)}>✕</button></>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {up && <Upload onClose={() => setUp(false)} onSaved={reload} />}
    </>
  );
}
