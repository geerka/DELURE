import React, { useEffect, useRef, useState } from 'react';
import { api, fmtSize } from './api.js';
import { useApp, Modal, fmtDate } from './ui.jsx';

export const NEW_KINDS = [
  { kind: 'docx', label: 'Word dokument (.docx)' },
  { kind: 'xlsx', label: 'Tabuľka Excel (.xlsx)' },
  { kind: 'csv', label: 'Tabuľka CSV (.csv)' },
  { kind: 'pdf', label: 'PDF z textu (.pdf)' },
  { kind: 'txt', label: 'Textový súbor (.txt)' },
  { kind: 'md', label: 'Poznámky Markdown (.md)' },
];

// povolí len bezpečné značky z Wordu
const ALLOWED = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'UL', 'OL', 'LI', 'B', 'STRONG', 'I', 'EM', 'U', 'BR', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'A', 'IMG', 'SUB', 'SUP', 'S']);
export function cleanHtml(html) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const walk = (node) => {
    for (const el of [...node.children]) {
      if (!ALLOWED.has(el.tagName)) { el.replaceWith(...el.childNodes); continue; }
      for (const a of [...el.attributes]) {
        const ok = (el.tagName === 'A' && a.name === 'href' && /^(https?:|mailto:)/i.test(a.value)) || (el.tagName === 'IMG' && (a.name === 'src' && /^data:image\//i.test(a.value) || a.name === 'alt')) || ((el.tagName === 'TD' || el.tagName === 'TH') && (a.name === 'colspan' || a.name === 'rowspan'));
        if (!ok) el.removeAttribute(a.name);
      }
      walk(el);
    }
  };
  // zanorené nepovolené značky sa rozbalia opakovane
  for (let i = 0; i < 3; i++) walk(doc.body);
  return doc.body.innerHTML;
}

function SheetGrid({ sheets, setSheets, readOnly }) {
  const [si, setSi] = useState(0);
  const sh = sheets[si] || sheets[0];
  const width = Math.max(1, ...sh.rows.map((r) => r.length));
  const colName = (i) => { let s = ''; let n = i; do { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1; } while (n >= 0); return s; };
  const upd = (rows) => setSheets(sheets.map((s, i) => (i === si ? { ...s, rows } : s)));
  const setCell = (r, c, v) => upd(sh.rows.map((row, ri) => (ri === r ? Array.from({ length: width }, (_, ci) => (ci === c ? v : row[ci] ?? '')) : row)));
  return (
    <div className="fe-sheet">
      {sheets.length > 1 && <div className="fe-tabs">{sheets.map((s, i) => <button key={i} className={i === si ? 'on' : ''} onClick={() => setSi(i)}>{s.name}</button>)}</div>}
      <div className="fe-grid-wrap">
        <table className="fe-grid">
          <thead><tr><th />{Array.from({ length: width }, (_, c) => <th key={c}>{colName(c)}</th>)}</tr></thead>
          <tbody>
            {sh.rows.map((row, r) => (
              <tr key={r}>
                <th>{r + 1}</th>
                {Array.from({ length: width }, (_, c) => (
                  <td key={c}><input value={row[c] ?? ''} readOnly={readOnly} onChange={(e) => setCell(r, c, e.target.value)} aria-label={`${colName(c)}${r + 1}`} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!readOnly && (
        <div className="row" style={{ gap: 8, marginTop: 8 }}>
          <button className="btn ghost small" onClick={() => upd([...sh.rows, Array(width).fill('')])}>＋ Riadok</button>
          <button className="btn ghost small" onClick={() => upd(sh.rows.map((r) => [...Array.from({ length: width }, (_, i) => r[i] ?? ''), '']))}>＋ Stĺpec</button>
          <button className="btn ghost small" disabled={sh.rows.length < 2} onClick={() => upd(sh.rows.slice(0, -1))}>− Posledný riadok</button>
          <button className="btn ghost small" disabled={width < 2} onClick={() => upd(sh.rows.map((r) => Array.from({ length: width - 1 }, (_, i) => r[i] ?? '')))}>− Posledný stĺpec</button>
          <span className="muted" style={{ fontSize: 12.5 }}>Vzorec začnite znakom =</span>
        </div>
      )}
    </div>
  );
}

function RichEditor({ html, onChange, readOnly }) {
  const ref = useRef(null);
  useEffect(() => { if (ref.current) ref.current.innerHTML = cleanHtml(html); }, []); // eslint-disable-line
  const cmd = (c, v) => { ref.current?.focus(); document.execCommand(c, false, v); onChange(ref.current.innerHTML); };
  const B = ({ c, v, children, title }) => <button type="button" className="btn ghost small" title={title} onMouseDown={(e) => { e.preventDefault(); cmd(c, v); }}>{children}</button>;
  return (
    <div className="fe-rich">
      {!readOnly && (
        <div className="fe-bar">
          <B c="formatBlock" v="h1" title="Nadpis 1">H1</B><B c="formatBlock" v="h2" title="Nadpis 2">H2</B><B c="formatBlock" v="p" title="Odsek">¶</B>
          <B c="bold" title="Tučné"><b>B</b></B><B c="italic" title="Kurzíva"><i>I</i></B><B c="underline" title="Podčiarknuté"><u>U</u></B>
          <B c="insertUnorderedList" title="Zoznam">• ≡</B><B c="insertOrderedList" title="Číslovaný zoznam">1. ≡</B>
          <B c="undo" title="Späť">↶</B><B c="redo" title="Znova">↷</B>
          <button type="button" className="btn ghost small" title="Vložiť tabuľku" onMouseDown={(e) => { e.preventDefault(); cmd('insertHTML', '<table><tbody><tr><td><p>&nbsp;</p></td><td><p>&nbsp;</p></td></tr><tr><td><p>&nbsp;</p></td><td><p>&nbsp;</p></td></tr></tbody></table><p></p>'); }}>▦ Tabuľka</button>
        </div>
      )}
      <div ref={ref} className="fe-page" contentEditable={!readOnly} suppressContentEditableWarning onInput={() => onChange(ref.current.innerHTML)} spellCheck lang="sk" />
    </div>
  );
}

function ShareModal({ info, onClose, onDone }) {
  const { team, toast } = useApp();
  const [sel, setSel] = useState(info.editors);
  const save = async () => {
    try { await api(`/cloud/files/${info.file.id}/editors`, { method: 'PUT', body: { user_ids: sel } }); toast('Zdieľanie uložené'); onDone(); onClose(); } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <Modal title="Kto môže súbor upravovať" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Zrušiť</button><button className="btn" onClick={save}>Uložiť</button></>}>
      <p className="muted" style={{ marginTop: 0 }}>Vybraní ľudia môžu súbor otvoriť, upravovať a vkladať nové verzie. Ostatní ho uvidia len vtedy, ak naň odkážete v chate.</p>
      <div className="perm-list">
        {team.filter((u) => u.active && u.id !== info.file.user_id).map((u) => (
          <label key={u.id}><input type="checkbox" checked={sel.includes(u.id)} onChange={() => setSel(sel.includes(u.id) ? sel.filter((x) => x !== u.id) : [...sel, u.id])} /> {u.name} <span className="muted">{u.title}</span></label>
        ))}
      </div>
    </Modal>
  );
}

export default function CloudFileModal({ id, version, onClose, onChanged }) {
  const { toast } = useApp();
  const [info, setInfo] = useState(null);
  const [content, setContent] = useState(null);
  const [err, setErr] = useState('');
  const [v, setV] = useState(version || null);
  const [edit, setEdit] = useState(null); // upravovaná podoba (text | sheets | html | source)
  const [dirty, setDirty] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [share, setShare] = useState(false);
  const [showVers, setShowVers] = useState(false);
  const [rev, setRev] = useState(0);
  const fileIn = useRef(null);

  const loadInfo = () => api(`/cloud/files/${id}/info`).then(setInfo).catch((e) => setErr(e.message));
  useEffect(() => { loadInfo(); }, [id, rev]); // eslint-disable-line
  useEffect(() => {
    if (!info) return;
    setContent(null); setEdit(null); setDirty(false);
    if (!info.kind) return;
    api(`/cloud/files/${id}/content${v ? `?v=${v}` : ''}`).then((c) => {
      setContent(c);
      setEdit(c.kind === 'text' ? c.text : c.kind === 'docx' ? c.html : c.kind === 'pdf' ? (c.source ?? null) : c.sheets);
    }).catch((e) => setErr(e.message));
  }, [info?.latest, v, id]); // eslint-disable-line
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') tryClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }); // eslint-disable-line
  const tryClose = () => { if (dirty && !window.confirm('Máte neuložené zmeny. Zavrieť bez uloženia?')) return; onClose(); };

  const curN = v || info?.latest;
  const isLatest = info && (!v || v === info.latest);
  const canSave = info?.can_edit && isLatest && info.kind && !(info.kind === 'pdf' && edit === null);
  const change = (x) => { setEdit(x); setDirty(true); };
  const save = async () => {
    setBusy(true);
    try {
      const k = info.kind;
      const body = { base: content.latest, note, ...(k === 'text' ? { text: edit } : k === 'docx' ? { html: edit } : k === 'pdf' ? { source: edit } : { sheets: edit, delim: content.delim }) };
      const r = await api(`/cloud/files/${id}/content`, { method: 'PUT', body });
      toast(`Uložené ako verzia ${r.n}`); setNote(''); setV(null); setDirty(false); setRev((x) => x + 1); onChanged?.();
    } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  const restore = async () => {
    setBusy(true);
    try { const r = await api(`/cloud/files/${id}/restore`, { method: 'POST', body: { n: v } }); toast(`Obnovené ako verzia ${r.n}`); setV(null); setRev((x) => x + 1); onChanged?.(); } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  const uploadVersion = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/cloud/files/${id}/versions?note=${encodeURIComponent(`Nahrané: ${file.name}`)}`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream', 'X-File-Type': file.type || 'application/octet-stream' }, body: file });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Nahrávanie zlyhalo.');
      toast(`Nahraté ako verzia ${d.n}`); setV(null); setRev((x) => x + 1); onChanged?.();
    } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };

  const ro = !canSave;
  let body = null;
  if (err) body = <p className="error-text">{err}</p>;
  else if (!info) body = <p className="muted">Načítavam…</p>;
  else if (!info.kind) body = <div className="empty"><strong>Tento typ súboru sa v aplikácii upraviť nedá</strong><p>Môžete si ho stiahnuť, alebo nahrať novú verziu zhora.</p></div>;
  else if (!content) body = <p className="muted">Načítavam obsah…</p>;
  else if (info.kind === 'text') body = <textarea className="fe-text" value={edit ?? ''} readOnly={ro} onChange={(e) => change(e.target.value)} spellCheck={false} />;
  else if (info.kind === 'csv' || info.kind === 'xlsx') body = <SheetGrid key={`${v}-${info.latest}`} sheets={edit} setSheets={change} readOnly={ro} />;
  else if (info.kind === 'docx') body = (<>
    {!ro && <p className="muted fe-warn">Úprava v aplikácii môže zjednodušiť zložité formátovanie Wordu (hlavičky, zalomenia, vlastné štýly). Pôvodná verzia ostáva v histórii.</p>}
    <RichEditor key={`${v}-${info.latest}-${content.n}`} html={edit || ''} onChange={change} readOnly={ro} />
  </>);
  else if (info.kind === 'pdf') body = edit === null ? (
    <>
      <p className="muted fe-warn">Tento PDF vznikol mimo aplikácie, jeho text sa upraviť nedá. Môžete ho prezerať a nahrať novú verziu. PDF vytvorené v aplikácii (Nový dokument → PDF) sa dá upravovať.</p>
      <iframe className="fe-pdf" title="PDF" src={`/api/cloud/files/${id}?v=${curN}`} />
    </>
  ) : (
    <div className="fe-split">
      <div>
        <p className="muted fe-warn" style={{ marginTop: 0 }}>Píšte text. Riadok začínajúci „# “ je nadpis, „## “ menší nadpis. Po uložení sa PDF vygeneruje.</p>
        <textarea className="fe-text" value={edit} readOnly={ro} onChange={(e) => change(e.target.value)} />
      </div>
      <iframe className="fe-pdf" title="Náhľad PDF" src={`/api/cloud/files/${id}?v=${curN}#toolbar=0`} key={`${curN}-${rev}`} />
    </div>
  );

  const cur = info?.versions.find((x) => x.n === curN);
  return (
    <div className="fe-scrim" role="dialog" aria-modal="true" aria-label={info?.file.name || 'Súbor'}>
      <div className="fe">
        <header className="fe-head">
          <div className="fe-title">
            <b>{info?.file.name || 'Súbor'}</b>
            {info && <small>{info.file.owner_name} · {fmtSize(info.file.size)}{!info.can_edit ? ' · len na čítanie' : ''}</small>}
          </div>
          <div className="fe-actions">
            {info && <button className="btn ghost small" onClick={() => setShowVers(!showVers)}>Verzia {curN}{!isLatest ? ` z ${info.latest}` : ''} ▾</button>}
            {info && <a className="btn ghost small" href={`/api/cloud/files/${id}?v=${curN}&download=1`}>Stiahnuť</a>}
            {info?.can_edit && <><button className="btn ghost small" onClick={() => fileIn.current.click()} disabled={busy}>Nahrať novú verziu</button><input ref={fileIn} type="file" hidden onChange={(e) => { uploadVersion(e.target.files[0]); e.target.value = ''; }} /></>}
            {info?.is_owner && <button className="btn ghost small" onClick={() => setShare(true)}>Zdieľať</button>}
            <button className="btn small" onClick={tryClose}>✕ Zavrieť</button>
          </div>
        </header>
        {showVers && info && (
          <ul className="fe-vers">
            {info.versions.map((x) => (
              <li key={x.n} className={x.n === curN ? 'on' : ''}>
                <button onClick={() => { if (dirty && !window.confirm('Neuložené zmeny sa stratia. Pokračovať?')) return; setV(x.n === info.latest ? null : x.n); setShowVers(false); }}>
                  <b>v{x.n}</b>{x.n === info.latest ? ' (aktuálna)' : ''} · {x.user_name || '–'} · {fmtDate(x.created_at)} · {fmtSize(x.size)}{x.note ? ` · ${x.note}` : ''}
                </button>
              </li>
            ))}
          </ul>
        )}
        {info && !isLatest && (
          <div className="fe-banner">
            Pozeráte staršiu verziu (v{curN}{cur ? `, ${fmtDate(cur.created_at)}` : ''}). Aktuálna je v{info.latest}.
            <button className="btn small" onClick={() => setV(null)}>Otvoriť aktuálnu</button>
            {info.can_edit && <button className="btn ghost small" onClick={restore} disabled={busy}>Obnoviť túto verziu</button>}
          </div>
        )}
        <div className="fe-body">{body}</div>
        {canSave && (
          <footer className="fe-foot">
            <input type="text" placeholder="Poznámka k verzii (voliteľné)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
            <span className="muted">{dirty ? 'Neuložené zmeny' : 'Bez zmien'}</span>
            <button className="btn" onClick={save} disabled={busy || !dirty}>{busy ? 'Ukladám…' : 'Uložiť ako novú verziu'}</button>
          </footer>
        )}
      </div>
      {share && info && <ShareModal info={info} onClose={() => setShare(false)} onDone={() => setRev((x) => x + 1)} />}
    </div>
  );
}
