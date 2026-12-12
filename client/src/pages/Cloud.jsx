import React, { useRef, useState } from 'react';
import { api, uploadToCloud, fmtSize } from '../api.js';
import { useApp, useLoad, PageHead, Empty, Modal, Field, fmtDate, confirmAsk } from '../ui.jsx';
import { ImageViewer } from './Chat.jsx';
import CloudFileModal, { NEW_KINDS } from '../FileEditor.jsx';

export function QuotaBar({ used, quota }) {
  const pct = quota ? Math.min(100, (used / quota) * 100) : 100;
  return <div className={`quota ${pct >= 100 ? 'full' : pct >= 85 ? 'warn' : ''}`} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin="0" aria-valuemax="100"><i style={{ width: `${pct}%` }} /></div>;
}

export default function Cloud() {
  const { toast } = useApp();
  const [data, error, reload, setData] = useLoad(() => api('/cloud'), []);
  const [folder, setFolder] = useState('');
  const [over, setOver] = useState(false);
  const [uploads, setUploads] = useState([]);
  const [edit, setEdit] = useState(null);
  const [q, setQ] = useState('');
  const [view, setView] = useState(null);
  const [doc, setDoc] = useState(null);
  const [creating, setCreating] = useState(null);
  const input = useRef(null);
  if (error) return <p className="error-text">{error}</p>;
  if (!data) return <p className="muted">Načítavam…</p>;

  const folders = [...new Set(data.files.map((f) => f.folder).filter(Boolean))].sort();
  const files = data.files.filter((f) => (folder === '' || (folder === '__none' ? !f.folder : f.folder === folder)) && (!q || f.name.toLowerCase().includes(q.toLowerCase())));
  const free = data.quota - data.used;

  const upload = async (list) => {
    const items = [...list];
    if (!items.length) return;
    const need = items.reduce((s, f) => s + f.size, 0);
    if (need > free) return toast(`Nemáte dosť miesta. Voľných ${fmtSize(Math.max(0, free))}, súbory majú ${fmtSize(need)}.`, 'err');
    const big = items.find((f) => f.size > data.maxFile);
    if (big) return toast(`Súbor „${big.name}“ je väčší ako ${fmtSize(data.maxFile)}.`, 'err');
    for (const f of items) {
      const key = Math.random();
      setUploads((u) => [...u, { key, name: f.name, p: 0 }]);
      try {
        await uploadToCloud(f, { folder: folder && folder !== '__none' ? folder : '', onProgress: (p) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, p } : x))) });
      } catch (e) { toast(e.message, 'err'); }
      setUploads((u) => u.filter((x) => x.key !== key));
      reload();
    }
  };
  const del = async (f) => {
    if (!confirmAsk(`Zmazať „${f.name}“? Ak bol poslaný v chate, ostatní ho už neuvidia.`)) return;
    try { await api(`/cloud/files/${f.id}`, { method: 'DELETE' }); toast('Súbor zmazaný'); reload(); } catch (e) { toast(e.message, 'err'); }
  };
  const save = async () => {
    try { await api(`/cloud/files/${edit.id}`, { method: 'PATCH', body: { name: edit.name, folder: edit.folder } }); setEdit(null); reload(); toast('Uložené'); } catch (e) { toast(e.message, 'err'); }
  };
  const create = async () => {
    try {
      const { file } = await api('/cloud/create', { method: 'POST', body: { kind: creating.kind, name: creating.name.trim() || 'Nový dokument', folder: folder && folder !== '__none' ? folder : '' } });
      setCreating(null); reload(); setDoc({ id: file.id });
    } catch (e) { toast(e.message, 'err'); }
  };
  const openFile = (f) => (isImg(f) ? setView(f) : kindOk(f) ? setDoc({ id: f.id }) : window.open(`/api/cloud/files/${f.id}`, '_blank', 'noopener'));
  const kindOk = (f) => /\.(txt|md|log|json|xml|ini|ya?ml|srt|csv|xlsx|docx|pdf)$/i.test(f.name);
  const isImg = (f) => /^image\/(png|jpe?g|gif|webp)$/.test(f.mime || '');

  return (
    <>
      <PageHead title="Môj cloud" sub="Vaše súkromné úložisko. Súbory, ktoré pošlete v chate, sa ukladajú sem do priečinka Chat.">
        <button className="btn ghost" onClick={() => setCreating({ kind: 'docx', name: '' })}>Nový dokument</button>
        <button className="btn" onClick={() => input.current.click()}>Nahrať súbory</button>
        <input ref={input} type="file" multiple hidden onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
      </PageHead>

      <section className="panel" style={{ marginBottom: 16 }}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
          <b>{fmtSize(data.used)} z {fmtSize(data.quota)}</b>
          <span className="muted">{free > 0 ? `voľných ${fmtSize(free)}` : 'Úložisko je plné'}</span>
        </div>
        <QuotaBar used={data.used} quota={data.quota} />
        {data.used >= data.quota * 0.85 && <p className="muted" style={{ margin: '8px 0 0', fontSize: 13 }}>Miesta ubúda. Zmažte nepotrebné súbory alebo požiadajte servisného admina o väčší limit.</p>}
      </section>

      <div className={`cloud-drop ${over ? 'over' : ''}`} style={{ marginBottom: 16 }}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); upload(e.dataTransfer.files); }}>
        {uploads.length ? uploads.map((u) => <div key={u.key}>Nahrávam {u.name}: {Math.round(u.p * 100)} %</div>) : 'Pretiahnite sem súbory, PDF alebo fotky'}
      </div>

      <div className="filters" style={{ marginBottom: 12 }}>
        <input type="search" placeholder="Hľadať v cloude" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Hľadať v cloude" />
        <select value={folder} onChange={(e) => setFolder(e.target.value)} aria-label="Priečinok">
          <option value="">Všetky priečinky</option>
          <option value="__none">Bez priečinka</option>
          {folders.map((f) => <option key={f}>{f}</option>)}
        </select>
      </div>

      {files.length === 0 ? <Empty title="Žiadne súbory">Nahrajte prvý cez tlačidlo hore alebo ho pretiahnite do rámčeka.</Empty> : (<>
        <div className="cloud-cards">
          {files.map((f) => (
            <div className="cloud-card" key={f.id}>
              <button className="cc-main" onClick={() => openFile(f)}>
                {isImg(f) ? <img className="thumb" src={`/api/cloud/files/${f.id}`} alt="" loading="lazy" /> : <span className={`ico ${f.mime === 'application/pdf' ? 'pdf' : ''}`}>{(f.name.split('.').pop() || '').slice(0, 4).toUpperCase()}</span>}
                <span className="cc-t"><b>{f.name}</b><small>{fmtSize(f.size)} · {fmtDate(f.created_at)}{f.folder ? ` · ${f.folder}` : ''}{f.ver > 1 ? ` · v${f.ver}` : ''}{f.shared ? ' · zdieľané' : ''}</small></span>
              </button>
              <div className="cc-actions">
                <a className="btn ghost small" href={`/api/cloud/files/${f.id}?download=1`}>Stiahnuť</a>
                <button className="btn ghost small" onClick={() => setEdit({ ...f })}>Upraviť</button>
                <button className="btn ghost small danger" onClick={() => del(f)}>Odstrániť</button>
              </div>
            </div>
          ))}
        </div>
        <div className="table-wrap cloud-table">
          <table>
            <thead><tr><th>Súbor</th><th>Priečinok</th><th className="num">Veľkosť</th><th>Nahraté</th><th /></tr></thead>
            <tbody>{files.map((f) => (
              <tr key={f.id}>
                <td><div className="row" style={{ flexWrap: 'nowrap', gap: 10 }}>
                  {isImg(f) ? <button className="img-btn" onClick={() => setView(f)} aria-label={`Zobraziť ${f.name}`}><img className="thumb" src={`/api/cloud/files/${f.id}`} alt="" loading="lazy" /></button> : <span className="file-card" style={{ padding: 0, border: 0, background: 'none' }}><span className={`ico ${f.mime === 'application/pdf' ? 'pdf' : ''}`} style={{ height: 40 }}>{(f.name.split('.').pop() || '').slice(0, 4).toUpperCase()}</span></span>}
                  <button className="link-btn" onClick={() => openFile(f)}><b>{f.name}</b></button></div></td>
                <td>{f.folder || <span className="muted">–</span>}</td>
                <td className="num">{fmtSize(f.size)}</td>
                <td>{fmtDate(f.created_at)}</td>
                <td className="num">
                  <a className="btn ghost small" href={`/api/cloud/files/${f.id}?download=1`}>Stiahnuť</a>{' '}
                  <button className="btn ghost small" onClick={() => setEdit({ ...f })}>Upraviť</button>{' '}
                  <button className="icon-btn" aria-label={`Zmazať ${f.name}`} onClick={() => del(f)}>✕</button>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </>)}
      {data.shared?.length > 0 && (
        <section className="panel" style={{ marginTop: 16 }}>
          <h3 style={{ marginTop: 0 }}>Zdieľané so mnou</h3>
          <ul className="list">
            {data.shared.map((f) => (
              <li key={f.id}><button className="link-btn" onClick={() => setDoc({ id: f.id })}><b>{f.name}</b></button> <span className="muted">{f.owner_name} · v{f.ver} · {fmtSize(f.size)}</span></li>
            ))}
          </ul>
        </section>
      )}
      {doc && <CloudFileModal id={doc.id} onClose={() => setDoc(null)} onChanged={reload} />}
      {creating && (
        <Modal title="Nový dokument" onClose={() => setCreating(null)} footer={<><button className="btn ghost" onClick={() => setCreating(null)}>Zrušiť</button><button className="btn" onClick={create}>Vytvoriť</button></>}>
          <Field label="Typ"><select value={creating.kind} onChange={(e) => setCreating({ ...creating, kind: e.target.value })}>{NEW_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}</select></Field>
          <Field label="Názov"><input type="text" value={creating.name} onChange={(e) => setCreating({ ...creating, name: e.target.value })} placeholder="Napr. Zápis z porady" autoFocus /></Field>
        </Modal>
      )}
      {view && <ImageViewer f={view} onClose={() => setView(null)} />}

      {edit && (
        <Modal title="Upraviť súbor" onClose={() => setEdit(null)} footer={<><button className="btn ghost" onClick={() => setEdit(null)}>Zrušiť</button><button className="btn" onClick={save} disabled={!edit.name.trim()}>Uložiť</button></>}>
          <Field label="Názov"><input type="text" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="Priečinok" hint="Nechajte prázdne pre súbor bez priečinka."><input type="text" list="fl" value={edit.folder} onChange={(e) => setEdit({ ...edit, folder: e.target.value })} /><datalist id="fl">{folders.map((f) => <option key={f} value={f} />)}</datalist></Field>
        </Modal>
      )}
    </>
  );
}
