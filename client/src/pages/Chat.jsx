import React, { useEffect, useRef, useState } from 'react';
import { api, uploadToCloud, fmtSize, sendVoice } from '../api.js';
import CloudFileModal from '../FileEditor.jsx';
import { useApp, useLoad, Avatar, Modal, Field, DeptTag, fmtDate, pad } from '../ui.jsx';

export function ImageViewer({ f, onClose }) {
  const [zoom, setZoom] = useState(false);
  const src = `/api/cloud/files/${f.id}`;
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, []); // eslint-disable-line
  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={f.name} onClick={onClose}>
      <div className="lb-bar" onClick={(e) => e.stopPropagation()}>
        <span className="lb-name">{f.name}{f.size ? <small>{fmtSize(f.size)}{f.created_at ? ` · nahraté ${fmtDate(f.created_at)}` : ''}</small> : null}</span>
        <a className="btn ghost small" href={`${src}?download=1`} download={f.name}>Stiahnuť</a>
        <button className="btn small" onClick={onClose} aria-label="Zavrieť">✕ Zavrieť</button>
      </div>
      <div className={`lb-stage ${zoom ? 'zoomed' : ''}`}>
        <img src={src} alt={f.name} onClick={(e) => { e.stopPropagation(); setZoom(!zoom); }} />
      </div>
    </div>
  );
}

function Lightbox({ f }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="img-btn" onClick={() => setOpen(true)} title={f.name} aria-label={`Zväčšiť obrázok ${f.name}`}>
        <img className="msg-img" src={`/api/cloud/files/${f.id}`} alt={f.name} decoding="async" />
      </button>
      {open && <ImageViewer f={f} onClose={() => setOpen(false)} />}
    </>
  );
}

export function FileView({ f }) {
  const isImg = /^image\/(png|jpe?g|gif|webp)$/.test(f.mime || '');
  if (f.deleted) return <span className="file-card gone"><span className="ico">?</span><span className="t"><b>Súbor bol zmazaný</b></span></span>;
  if (isImg) return <Lightbox f={f} />;
  const ext = (f.name.split('.').pop() || '').slice(0, 4).toUpperCase();
  return (
    <a className="file-card" href={`/api/cloud/files/${f.id}`} target="_blank" rel="noreferrer" title={f.name}>
      <span className={`ico ${f.mime === 'application/pdf' ? 'pdf' : ''}`}>{ext || 'SÚB'}</span>
      <span className="t"><b>{f.name}</b><span>{fmtSize(f.size)}</span>{f.created_at && <span>nahraté {fmtDate(f.created_at)}</span>}</span>
    </a>
  );
}

// odkazy na úlohy a prílohy: [[task:12|Názov]] / [[file:34|subor.pdf]]
const REF_SPLIT = /(\[\[(?:task|file):\d+\|[^\]]*\]\])/;
const REF_ONE = /^\[\[(task|file|cloud):(\d+)(?:@(\d+))?\|([^\]]*)\]\]$/;
const plainRefs = (t) => String(t || '').replace(/\[\[(?:task|file|cloud):\d+(?:@\d+)?\|([^\]]*)\]\]/g, '#$1');
const refLabel = (n) => `#${n.replace(/\s+/g, ' ').trim()}`;

const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// "/dôležité text" (aj bez diakritiky) označí správu ako dôležitú
export function parseImportant(text) {
  const m = /^(\/\S+)\s+([\s\S]*)$/.exec(text);
  if (m && /^\/dolezit[ey]?$/.test(norm(m[1]))) return { important: true, body: m[2] };
  return { important: false, body: text };
}

function Receipt({ m, recips, teamById, group }) {
  if (!recips.length) return <small className="receipt">✓ Odoslané</small>;
  const read = recips.filter((r) => r.read >= m.id);
  const delivered = recips.filter((r) => r.delivered >= m.id);
  const n = recips.length;
  const names = (list) => list.map((r) => teamById[r.id]?.name.split(' ')[0]).join(', ');
  if (!group || n === 1) {
    const st = read.length ? ['✓✓', 'Prečítané', 'read'] : delivered.length ? ['✓✓', 'Doručené', 'del'] : ['✓', 'Odoslané', ''];
    return <small className={`receipt ${st[2]}`} title={st[1]}>{st[0]} {st[1]}</small>;
  }
  const cls = read.length === n ? 'read' : delivered.length ? 'del' : '';
  return (
    <small className={`receipt ${cls}`}>
      {read.length === n ? '✓✓ Prečítali všetci' : read.length ? `✓✓ Prečítalo ${read.length} z ${n}` : delivered.length ? `✓✓ Doručené ${delivered.length} z ${n}` : '✓ Odoslané'}
      {read.length > 0 && read.length < n && <span className="muted"> · {names(read)}</span>}
      {read.length < n && delivered.length > read.length && read.length === 0 && <span className="muted"> · bez prečítania</span>}
      {read.length > 0 && <details className="receipt-det"><summary>Kto čo</summary>
        <div><b>Prečítali:</b> {names(read)}</div>
        {n - read.length > 0 && <div><b>Ešte nie:</b> {names(recips.filter((r) => r.read < m.id))}</div>}
      </details>}
    </small>
  );
}

let nowPlaying = null;
const RATES = [1, 1.5, 2];
const fmtSecs = (n) => `${Math.floor(n / 60)}:${String(Math.max(0, Math.floor(n % 60))).padStart(2, '0')}`;
const FLAT = Array.from({ length: 40 }, (_, i) => 18 + ((i * 37) % 23));

function Wave({ peaks, progress, onSeek }) {
  const bars = peaks?.length ? peaks : FLAT;
  const seek = (e) => { const r = e.currentTarget.getBoundingClientRect(); onSeek?.(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))); };
  return (
    <div className="wave" onClick={seek} role="slider" aria-label="Priebeh nahrávky" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
      {bars.map((h, i) => <i key={i} className={i / bars.length < progress ? 'on' : ''} style={{ height: `${Math.max(12, h)}%` }} />)}
    </div>
  );
}

function VoiceMsg({ m, mine, canServer }) {
  const v = m.voice;
  const [showT, setShowT] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [prog, setProg] = useState(0);
  const [cur, setCur] = useState(0);
  const [rate, setRate] = useState(1);
  const [err, setErr] = useState('');
  const au = useRef(null);
  useEffect(() => () => { if (au.current) { au.current.pause(); if (nowPlaying === au.current) nowPlaying = null; } }, []);
  const getAudio = () => {
    if (au.current) return au.current;
    const a = new Audio(`/api/voice/${m.id}`);
    a.preload = 'auto'; a.playsInline = true;
    a.ontimeupdate = () => { setCur(a.currentTime); setProg(Math.min(1, a.currentTime / (v.secs || a.duration || 1))); };
    a.onended = () => { setPlaying(false); setProg(0); setCur(0); a.currentTime = 0; };
    a.onpause = () => setPlaying(false);
    a.onplay = () => setPlaying(true);
    a.onerror = () => { setPlaying(false); setErr('Nahrávku sa nepodarilo prehrať.'); };
    au.current = a; return a;
  };
  const toggle = async () => {
    const a = getAudio(); setErr('');
    if (!a.paused) { a.pause(); return; }
    if (nowPlaying && nowPlaying !== a) nowPlaying.pause();
    nowPlaying = a; a.playbackRate = rate;
    try { await a.play(); } catch { setErr('Nahrávku sa nepodarilo prehrať.'); }
  };
  const seek = (f) => { const a = getAudio(); try { a.currentTime = f * (v.secs || a.duration || 0); setProg(f); } catch { /* nič */ } };
  const cycle = () => { const n = RATES[(RATES.indexOf(rate) + 1) % RATES.length]; setRate(n); if (au.current) au.current.playbackRate = n; };
  const retry = () => api(`/voice/${m.id}/retry`, { method: 'POST' }).catch((e) => setErr(e.message));

  const tState = v.transcript ? 'done' : v.state;
  const tBox = (
    <div className="transcript" aria-live="polite">
      {tState === 'done' ? v.transcript
        : tState === 'pending' ? <span className="muted">Prepisujem do textu <span className="dots"><i /><i /><i /></span></span>
        : tState === 'failed' ? <span className="muted">Prepis sa nepodaril{v.err ? ` (${v.err})` : ''}. {!v.expired && canServer && <button className="link-btn" onClick={retry}>Skúsiť znova</button>}</span>
        : <span className="muted">{v.expired ? 'Prepis nie je k dispozícii.' : 'Prepis zatiaľ nie je k dispozícii.'}</span>}
    </div>
  );

  if (v.expired) {
    return (
      <div className="voice expired">
        <div className="voice-note">🎙 Hlasová správa · {fmtSecs(v.secs)} <small>zvuk sa po 24 h zmazal, ostal prepis</small></div>
        {tBox}
      </div>
    );
  }
  return (
    <div className="voice">
      <div className={`voice-pill ${mine ? 'mine' : ''}`}>
        <button className="vp-play" onClick={toggle} aria-label={playing ? 'Pozastaviť' : 'Prehrať hlasovú správu'}>{playing ? '❚❚' : '▶'}</button>
        <Wave peaks={v.peaks} progress={prog} onSeek={seek} />
        <span className="vp-time">{fmtSecs(playing || cur > 0 ? cur : v.secs)}</span>
        {(playing || cur > 0) && <button className="vp-rate" onClick={cycle} aria-label="Rýchlosť prehrávania">{rate}×</button>}
        <button className={`vp-t ${showT ? 'on' : ''}`} onClick={() => setShowT(!showT)} aria-expanded={showT} aria-label="Prepis" title="Prepis do textu">Aa</button>
      </div>
      {err && <small className="err-text">{err}</small>}
      {showT && tBox}
    </div>
  );
}

const isAppleSafari = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/^((?!chrome|android|crios|edg).)*safari/i.test(navigator.userAgent));

const useRecorder = ({ onDone, onError, getUseSR }) => {
  const st = useRef({});
  const [secs, setSecs] = useState(0);
  const [on, setOn] = useState(false);
  const [levels, setLevels] = useState([]);
  const supported = typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
  const cleanup = () => {
    const r = st.current;
    clearInterval(r.timer); clearInterval(r.lvl);
    r.stream?.getTracks().forEach((t) => t.stop());
    try { r.sr?.stop(); } catch { /* nič */ }
    try { r.ctx?.close(); } catch { /* nič */ }
    st.current = {}; setOn(false); setSecs(0); setLevels([]);
  };
  const summarize = (all, n = 48) => {
    if (!all.length) return [];
    const out = [];
    for (let i = 0; i < n; i++) {
      const a = Math.floor((i * all.length) / n); const b = Math.max(a + 1, Math.floor(((i + 1) * all.length) / n));
      out.push(Math.max(...all.slice(a, b)));
    }
    const top = Math.max(...out, 0.05);
    return out.map((x) => Math.round(Math.max(10, (x / top) * 100)));
  };
  const start = async () => {
    if (st.current.rec) return;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      onError(e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'Mikrofón nie je povolený. Povoľte ho v nastaveniach prehliadača pre túto stránku.' : e?.name === 'NotFoundError' ? 'Nenašiel sa žiadny mikrofón.' : `Mikrofón sa nepodarilo spustiť (${e?.name || 'chyba'}).`);
      return;
    }
    try {
      const mime = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const r = { stream, rec, chunks: [], text: '', t0: Date.now(), cancelled: false, all: [] };
      st.current = r;
      rec.ondataavailable = (e) => { if (e.data && e.data.size) r.chunks.push(e.data); };
      rec.onerror = () => { onError('Nahrávanie sa prerušilo.'); r.cancelled = true; cleanup(); };
      rec.onstop = () => {
        const { cancelled } = r; const text = r.text.trim();
        const type = (rec.mimeType || mime || 'audio/webm').split(';')[0];
        const blob = new Blob(r.chunks, { type });
        const s = Math.max(1, Math.round((Date.now() - r.t0) / 1000));
        const peaks = summarize(r.all);
        cleanup();
        if (cancelled) return;
        if (blob.size < 200) { onError('Nahrávka je prázdna. Skontrolujte mikrofón a skúste znova.'); return; }
        onDone(blob, { secs: s, mime: type, peaks, text });
      };
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        const ctx = new AC(); const src = ctx.createMediaStreamSource(stream); const an = ctx.createAnalyser(); an.fftSize = 512; src.connect(an);
        const buf = new Uint8Array(an.fftSize); r.ctx = ctx;
        r.lvl = setInterval(() => {
          an.getByteTimeDomainData(buf);
          let sum = 0; for (let i = 0; i < buf.length; i++) { const x = (buf[i] - 128) / 128; sum += x * x; }
          const lv = Math.min(1, Math.sqrt(sum / buf.length) * 3.2);
          r.all.push(lv); setLevels((l) => [...l.slice(-39), lv]);
        }, 100);
      } catch { /* bez vizualizácie */ }
      if (getUseSR() && !isAppleSafari()) {
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (SR) {
          try {
            const sr = new SR(); sr.lang = 'sk-SK'; sr.continuous = true; sr.interimResults = false;
            sr.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) r.text += `${e.results[i][0].transcript} `; };
            sr.onend = () => { if (st.current === r && !r.cancelled && rec.state === 'recording') { try { sr.start(); } catch { /* nič */ } } };
            sr.onerror = () => {};
            sr.start(); r.sr = sr;
          } catch { /* prepis v prehliadači nie je dostupný */ }
        }
      }
      rec.start(500);
      r.timer = setInterval(() => { const s = Math.round((Date.now() - r.t0) / 1000); setSecs(s); if (s >= 300) stop(); }, 250);
      setOn(true);
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop()); cleanup();
      onError(`Nahrávanie sa nepodarilo spustiť (${e?.name || 'chyba'}).`);
    }
  };
  const stop = () => { const r = st.current; if (r.rec && r.rec.state !== 'inactive') { try { r.sr?.stop(); } catch { /* nič */ } r.rec.stop(); } };
  const cancel = () => { const r = st.current; if (r.rec) { r.cancelled = true; if (r.rec.state !== 'inactive') r.rec.stop(); else cleanup(); } };
  useEffect(() => () => { const r = st.current; if (r.rec) { r.cancelled = true; try { r.rec.stop(); } catch { /* nič */ } } }, []);
  return { supported, on, secs, levels, start, stop, cancel };
};

const typingLabel = (list, teamById) => {
  if (!list.length) return '';
  const names = list.map((t) => teamById[t.id]?.name.split(' ')[0]).filter(Boolean);
  const voice = list.every((t) => t.kind === 'voice');
  if (voice) return `${names.join(', ')} ${names.length > 1 ? 'nahrávajú' : 'nahráva'} hlasovú správu`;
  return names.length > 3 ? 'Niekoľko ľudí píše' : `${names.join(', ')} ${names.length > 1 ? 'píšu' : 'píše'}`;
};

function PollMsg({ m, me, teamById, isAdminUser, onChange }) {
  const p = m.poll;
  const total = new Set(p.options.flatMap((o) => o.votes)).size;
  const [busy, setBusy] = useState(false);
  const vote = async (o) => {
    if (p.closed || busy) return;
    setBusy(true);
    try { const d = await api(`/polls/${p.id}/vote`, { method: 'POST', body: { option_id: o.id } }); onChange(d.poll); } catch (e) { onChange(null, e.message); }
    setBusy(false);
  };
  const toggleClose = async () => {
    try { const d = await api(`/polls/${p.id}/close`, { method: 'POST', body: { open: p.closed } }); onChange(d.poll); } catch (e) { onChange(null, e.message); }
  };
  return (
    <div className={`poll ${p.closed ? 'closed' : ''}`}>
      <div className="poll-q"><span aria-hidden="true">📊</span> {p.question}</div>
      <div className="poll-hint">{p.closed ? 'Anketa je ukončená' : p.multi ? 'Môžete vybrať viac možností' : 'Vyberte jednu možnosť'}</div>
      {p.options.map((o) => {
        const n = o.votes.length; const pct = total ? Math.round((n / total) * 100) : 0; const mine = o.votes.includes(me.id);
        return (
          <button key={o.id} className={`poll-opt ${mine ? 'mine' : ''}`} onClick={() => vote(o)} disabled={p.closed}
            title={o.votes.map((id) => teamById[id]?.name).filter(Boolean).join(', ') || 'Zatiaľ nikto'} aria-pressed={mine}>
            <i className="fill" style={{ width: `${pct}%` }} />
            <span className="chk" aria-hidden="true">{mine ? '✓' : ''}</span>
            <span className="t">{o.text}</span>
            <b>{n}{total ? <small> · {pct} %</small> : null}</b>
          </button>
        );
      })}
      <div className="poll-foot">
        <span>{total === 0 ? 'Zatiaľ nikto nehlasoval' : `Hlasovalo ${total} ${total === 1 ? 'človek' : total < 5 ? 'ľudia' : 'ľudí'}`}</span>
        {isAdminUser && <button className="link-btn" onClick={toggleClose}>{p.closed ? 'Znovu otvoriť' : 'Ukončiť anketu'}</button>}
      </div>
    </div>
  );
}

function NewPoll({ channelId, onClose, onDone }) {
  const { toast } = useApp();
  const [q, setQ] = useState('');
  const [opts, setOpts] = useState(['', '']);
  const [multi, setMulti] = useState(false);
  const [busy, setBusy] = useState(false);
  const filled = opts.map((o) => o.trim()).filter(Boolean);
  const save = async () => {
    setBusy(true);
    try { const { message } = await api(`/channels/${channelId}/poll`, { method: 'POST', body: { question: q, options: opts, multi } }); onDone(message); onClose(); } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  return (
    <Modal title="Nová anketa" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Zrušiť</button><button className="btn" onClick={save} disabled={busy || !q.trim() || filled.length < 2}>Odoslať anketu</button></>}>
      <Field label="Otázka"><input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Napr. Kedy bude porada?" maxLength={200} autoFocus /></Field>
      <div className="poll-edit">
        <b style={{ fontSize: 13 }}>Možnosti</b>
        {opts.map((o, i) => (
          <div className="row" key={i} style={{ gap: 6 }}>
            <input type="text" value={o} onChange={(e) => setOpts(opts.map((x, j) => (j === i ? e.target.value : x)))} placeholder={`Možnosť ${i + 1}`} maxLength={100} />
            {opts.length > 2 && <button className="icon-btn" aria-label="Odstrániť možnosť" onClick={() => setOpts(opts.filter((_, j) => j !== i))}>✕</button>}
          </div>
        ))}
        {opts.length < 8 && <button className="btn ghost small" onClick={() => setOpts([...opts, ''])}>＋ Pridať možnosť</button>}
        <label className="check"><input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} /> Dovoliť vybrať viac možností</label>
      </div>
    </Modal>
  );
}

const EMOJIS = ['👍', '❤️'];
function Reactions({ m, me, teamById, onToggle }) {
  const groups = EMOJIS.map((e) => ({ e, users: m.reactions.filter((r) => r.emoji === e).map((r) => r.user_id) })).filter((g) => g.users.length);
  return (
    <div className="reacts">
      {groups.map((g) => (
        <button key={g.e} className={`react ${g.users.includes(me.id) ? 'mine' : ''}`} onClick={() => onToggle(g.e)}
          title={g.users.map((id) => teamById[id]?.name).filter(Boolean).join(', ')} aria-label={`${g.e} ${g.users.length}`}>
          <span>{g.e}</span><b>{g.users.length}</b>
        </button>
      ))}
    </div>
  );
}

const timeOf = (s) => { const d = new Date(s); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

function RefChip({ tok, go }) {
  const [, kind, id, ver, name] = REF_ONE.exec(tok);
  const [open, setOpen] = useState(false);
  const isImg = /\.(png|jpe?g|gif|webp)$/i.test(name);
  const click = async () => {
    if (kind === 'task') { go(`/board?task=${id}`); return; }
    if (kind === 'cloud') { setOpen(true); return; }
    try { const d = await api(`/files/${id}/thread`); go(`/board?task=${d.task.id}&file=${id}`); } catch { /* bez prístupu */ }
  };
  return (
    <>
      <button type="button" className="ref-chip" onClick={click} title={kind === 'task' ? 'Otvoriť úlohu' : kind === 'cloud' ? `Otvoriť súbor${ver ? ` (verzia ${ver})` : ''}` : 'Otvoriť súbor'}>
        <span aria-hidden="true">{kind === 'task' ? '▢' : '📎'}</span>{name}{kind === 'cloud' && ver ? <small className="ref-ver">v{ver}</small> : null}
      </button>
      {open && (isImg ? <ImageViewer f={{ id, name }} onClose={() => setOpen(false)} /> : <CloudFileModal id={Number(id)} version={ver ? Number(ver) : null} onClose={() => setOpen(false)} />)}
    </>
  );
}

function NewChannel({ onClose, onDone }) {
  const { depts, toast } = useApp();
  const [name, setName] = useState('');
  const [sel, setSel] = useState([]);
  const save = async () => {
    try { await api('/channels', { method: 'POST', body: { name, depts: sel } }); onDone(); onClose(); } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <Modal title="Nový kanál" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Zrušiť</button><button className="btn" onClick={save} disabled={!name.trim()}>Vytvoriť kanál</button></>}>
      <Field label="Názov"><input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Napr. Dovolenky leto" /></Field>
      <div className="perm-list">
        <b style={{ fontSize: 13 }}>Kto ho uvidí</b>
        <span className="muted" style={{ fontSize: 13 }}>Ak nič nevyberiete, kanál uvidia všetci. Administrátori vidia vždy všetky kanály.</span>
        {Object.entries(depts).map(([k, v]) => (
          <label key={k}><input type="checkbox" checked={sel.includes(k)} onChange={() => setSel(sel.includes(k) ? sel.filter((x) => x !== k) : [...sel, k])} /> {v}</label>
        ))}
      </div>
    </Modal>
  );
}

export default function Chat() {
  const { me, team, teamById, route, go, toast, poll, doPoll, depts } = useApp();
  const [chs, , reloadChs] = useLoad(() => api('/channels'), [poll.chat], 15000);
  const [active, setActive] = useState(route.query.ch ? Number(route.query.ch) : null);
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState('');
  const [newDm, setNewDm] = useState(false);
  const [newCh, setNewCh] = useState(false);
  const [pending, setPending] = useState([]);
  const [sending, setSending] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [recips, setRecips] = useState([]);
  const [replyTo, setReplyTo] = useState(null);
  const [typing, setTyping] = useState([]);
  const [menu, setMenu] = useState(null);
  const [editing, setEditing] = useState(null);
  const [caret, setCaret] = useState(0);
  const [newPoll, setNewPoll] = useState(false);
  const [mi, setMi] = useState(0);
  const [refs, setRefs] = useState([]);
  const [refRes, setRefRes] = useState({ tasks: [], files: [], cloud: [] });
  const [ri, setRi] = useState(0);
  const press = useRef({});
  const lastTyping = useRef(0);
  const [voiceSending, setVoiceSending] = useState(false);
  const [canServer, setCanServer] = useState(false);
  const canServerRef = useRef(false);
  const [tick, setTick] = useState(0);
  const ta = useRef(null);
  const fileInput = useRef(null);
  const box = useRef(null);
  const lastId = useRef(0);
  const toBottom = () => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; };
  const stick = useRef(true);

  const channels = chs?.channels || [];
  const lastKey = `delure.lastChat.${me.id}`;
  useEffect(() => {
    if (active || !channels.length || route.query.ch) return;
    let saved = null;
    try { saved = Number(localStorage.getItem(lastKey)) || null; } catch { /* nič */ }
    const target = channels.find((c) => c.id === saved);
    if (target) setActive(target.id);
    else if (window.innerWidth > 760) setActive(channels.find((c) => c.kind === 'channel')?.id || channels[0].id);
  }, [channels.length]); // eslint-disable-line
  useEffect(() => { if (active) { try { localStorage.setItem(lastKey, String(active)); } catch { /* nič */ } } }, [active]); // eslint-disable-line
  const backToList = () => { try { localStorage.removeItem(lastKey); } catch { /* nič */ } setActive(null); };
  useEffect(() => { if (route.query.ch) setActive(Number(route.query.ch)); }, [route.query.ch]);

  useEffect(() => {
    if (!active) return undefined;
    let alive = true; lastId.current = 0; setMsgs([]); setRecips([]); setTyping([]); stick.current = true;
    const load = async () => {
      try {
        const firstLoad = !lastId.current;
        const d = await api(`/channels/${active}/messages${lastId.current ? `?after=${lastId.current}` : ''}`);
        if (!alive) return;
        if (d.recipients) setRecips(d.recipients);
        setTyping(d.typing || []);
        canServerRef.current = !!d.transcribe; setCanServer(!!d.transcribe);
        if (d.voices?.length) setMsgs((m) => (m.some((x) => x.voice && d.voices.some((v) => v.id === x.id && (v.transcript !== x.voice.transcript || v.expired !== x.voice.expired || v.state !== x.voice.state || v.err !== x.voice.err)))
          ? m.map((x) => { const v = x.voice && d.voices.find((y) => y.id === x.id); return v ? { ...x, voice: { ...x.voice, transcript: v.transcript, expired: v.expired, state: v.state, err: v.err } } : x; }) : m));
        if (d.reacts) setMsgs((m) => { let ch = false; const n = m.map((x) => { const r = d.reacts[x.id] || []; if (JSON.stringify(r) !== JSON.stringify(x.reactions || [])) { ch = true; return { ...x, reactions: r }; } return x; }); return ch ? n : m; });
        if (d.polls) setMsgs((m) => { let ch = false; const n = m.map((x) => { const p = d.polls[x.id]; if (p && JSON.stringify(p) !== JSON.stringify(x.poll)) { ch = true; return { ...x, poll: p }; } return x; }); return ch ? n : m; });
        if (d.edited?.length) setMsgs((m) => (m.some((x) => d.edited.some((e) => e.id === x.id && (e.body !== x.body || e.edited_at !== x.edited_at)))
          ? m.map((x) => { const e = d.edited.find((y) => y.id === x.id); return e ? { ...x, body: e.body, edited_at: e.edited_at } : x; }) : m));
        if (d.deleted?.length) setMsgs((m) => (m.some((x) => d.deleted.includes(x.id) && !x.deleted) ? m.map((x) => (d.deleted.includes(x.id) ? { ...x, deleted: 1, body: '', files: [], important: 0, reply: null } : x)) : m));
        if (!d.messages.length) return;
        lastId.current = d.messages[d.messages.length - 1].id;
        if (firstLoad) { stick.current = true; requestAnimationFrame(toBottom); setTimeout(toBottom, 120); setTimeout(toBottom, 450); }
        setMsgs((m) => { const seen = new Set(m.map((x) => x.id)); return [...m, ...d.messages.filter((x) => !seen.has(x.id))]; });
        reloadChs(); doPoll();
      } catch { /* ďalší pokus */ }
    };
    load();
    const id = setInterval(() => !document.hidden && load(), 2500);
    return () => { alive = false; clearInterval(id); };
  }, [active]); // eslint-disable-line

  useEffect(() => { const id = setInterval(() => setTick((t) => t + 1), 15000); return () => clearInterval(id); }, []);
  useEffect(() => { setReplyTo(null); setEditing(null); }, [active]);
  useEffect(() => {
    const el = ta.current; if (!el) return;
    el.style.height = 'auto';
    if (text) el.style.height = `${Math.min(el.scrollHeight + 2, 168)}px`;
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [text, active]);
  useEffect(() => { if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight; }, [msgs, typing.length, replyTo, editing]);
  useEffect(() => {
    // keď sa zmení výška okna správ (klávesnica, panel odpovede…), kto bol dole, ostane dole
    const el = box.current; if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => { if (stick.current) toBottom(); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [active, channels.length]); // eslint-disable-line
  useEffect(() => {
    const vv = window.visualViewport; if (!vv) return undefined;
    const on = () => { if (stick.current) { toBottom(); setTimeout(toBottom, 120); } };
    vv.addEventListener('resize', on);
    return () => vv.removeEventListener('resize', on);
  }, []); // eslint-disable-line

  const addFiles = (list) => {
    const items = [...list].map((file) => ({ key: `${file.name}-${file.size}-${Math.random()}`, file, progress: 0 }));
    if (items.length) setPending((p) => [...p, ...items].slice(0, 10));
  };
  const sendTyping = (kind = 'text') => {
    if (!active || Date.now() - lastTyping.current < 3000) return;
    lastTyping.current = Date.now();
    api(`/channels/${active}/typing`, { method: 'POST', body: { kind } }).catch(() => {});
  };
  const recorder = useRecorder({
    getUseSR: () => !canServerRef.current,
    onError: (msg) => toast(msg, 'err'),
    onDone: async (blob, info) => {
      setVoiceSending(true);
      try {
        const { message } = await sendVoice(active, blob, info);
        lastId.current = Math.max(lastId.current, message.id); stick.current = true;
        setMsgs((m) => (m.some((x) => x.id === message.id) ? m : [...m, message]));
        if (info.text && !canServerRef.current) {
          api(`/voice/${message.id}/transcript`, { method: 'POST', body: { text: info.text } })
            .then(() => setMsgs((m) => m.map((x) => (x.id === message.id ? { ...x, voice: { ...x.voice, transcript: info.text, state: 'done' } } : x)))).catch(() => {});
        }
        reloadChs();
      } catch (e) { toast(e.message, 'err'); }
      setVoiceSending(false);
    },
  });
  useEffect(() => {
    if (!recorder.on || !active) return undefined;
    sendTyping('voice');
    const id = setInterval(() => sendTyping('voice'), 3200);
    return () => { clearInterval(id); api(`/channels/${active}/typing`, { method: 'POST', body: { stop: true } }).catch(() => {}); };
  }, [recorder.on]); // eslint-disable-line
  const toTokens = (t) => {
    let out = t;
    for (const r of refs) if (out.includes(r.label)) out = out.replace(r.label, r.token);
    return out;
  };
  const parsed = parseImportant(text);
  const send = async () => {
    if (editing) {
      const nb = text.trim();
      if (!nb && !editing.files?.length) return;
      setSending(true);
      try {
        const { message } = await api(`/channels/${active}/messages/${editing.id}`, { method: 'PATCH', body: { body: toTokens(nb) } });
        setMsgs((l) => l.map((x) => (x.id === message.id ? { ...x, body: message.body, edited_at: message.edited_at } : x)));
        setEditing(null); setText(''); setRefs([]); reloadChs();
      } catch (e) { toast(e.message, 'err'); }
      setSending(false);
      return;
    }
    const body = toTokens(parsed.body).trim();
    if ((!body && !pending.length) || sending) return;
    if (parsed.important && !body && !pending.length) return;
    setSending(true);
    const ids = [];
    try {
      if (pending.length) {
        const info = await api('/cloud');
        const need = pending.reduce((s, x) => s + x.file.size, 0);
        if (need > info.quota - info.used) throw new Error(`V cloude nemáte dosť miesta (voľných ${fmtSize(Math.max(0, info.quota - info.used))}, súbory majú ${fmtSize(need)}). Zmažte niečo v Mojom cloude alebo požiadajte servisného admina o väčší limit.`);
        const big = pending.find((x) => x.file.size > info.maxFile);
        if (big) throw new Error(`Súbor „${big.file.name}“ je väčší ako ${fmtSize(info.maxFile)}.`);
      }
      for (const item of pending) {
        const r = await uploadToCloud(item.file, { folder: 'Chat', onProgress: (v) => setPending((p) => p.map((x) => (x.key === item.key ? { ...x, progress: v } : x))) });
        ids.push(r.file.id);
      }
      const { message } = await api(`/channels/${active}/messages`, { method: 'POST', body: { body, attachments: ids, important: parsed.important, reply_to: replyTo?.id } });
      lastId.current = message.id; stick.current = true;
      setMsgs((m) => [...m, message]);
      setText(''); setPending([]); setReplyTo(null); setRefs([]);
      reloadChs();
    } catch (e) {
      toast(e.message, 'err');
    }
    setSending(false);
  };
  const onDrop = (e) => { e.preventDefault(); setDropping(false); if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); };
  const onPaste = (e) => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) { e.preventDefault(); addFiles(fs); } };
  const startDm = async (uid) => {
    try { const { id } = await api('/channels/dm', { method: 'POST', body: { user_id: Number(uid) } }); setNewDm(false); await reloadChs(); setActive(id); } catch (e) { toast(e.message, 'err'); }
  };

  const pressProps = (m) => ({
    onTouchStart: (e) => {
      if (e.touches.length !== 1 || e.target.closest('audio, a, button, summary')) return;
      const t = e.touches[0]; press.current = { x: t.clientX, y: t.clientY };
      clearTimeout(press.current.timer);
      press.current.timer = setTimeout(() => { navigator.vibrate?.(12); window.getSelection?.()?.removeAllRanges(); setMenu(m); }, 450);
    },
    onTouchMove: (e) => { const t = e.touches[0]; if (Math.abs(t.clientX - press.current.x) > 10 || Math.abs(t.clientY - press.current.y) > 10) clearTimeout(press.current.timer); },
    onTouchEnd: () => clearTimeout(press.current.timer),
    onTouchCancel: () => clearTimeout(press.current.timer),
    onContextMenu: (e) => { if (e.target.closest('audio, a')) return; e.preventDefault(); setMenu(m); },
  });
  const copyText = async (m) => {
    const t = plainRefs(m.body) || m.voice?.transcript || '';
    try { await navigator.clipboard.writeText(t); toast('Skopírované.'); } catch { toast('Kopírovanie sa nepodarilo.', 'err'); }
  };
  const react = async (m, emoji) => {
    setMenu(null);
    setMsgs((l) => l.map((x) => { if (x.id !== m.id) return x; const rs = x.reactions || []; const mine = rs.find((r) => r.user_id === me.id); const rest = rs.filter((r) => r.user_id !== me.id); return { ...x, reactions: mine?.emoji === emoji ? rest : [...rest, { user_id: me.id, emoji }] }; }));
    try { const d = await api(`/channels/${active}/messages/${m.id}/react`, { method: 'POST', body: { emoji } }); setMsgs((l) => l.map((x) => (x.id === m.id ? { ...x, reactions: d.reactions } : x))); } catch (e) { toast(e.message, 'err'); }
  };
  const canEdit = (m) => m.user_id === me.id && !m.voice && !m.poll && !m.deleted && Date.now() - new Date(m.created_at).getTime() < 300000;
  const startEdit = (m) => {
    const found = [];
    const t = (m.body || '').replace(/\[\[(?:task|file|cloud):\d+(?:@\d+)?\|[^\]]*\]\]/g, (tok) => { const x = REF_ONE.exec(tok); const label = refLabel(x[4]); found.push({ token: tok, label }); return label; });
    setRefs(found); setEditing(m); setReplyTo(null); setText(t); setTimeout(() => ta.current?.focus(), 0);
  };
  const startReply = (m) => { setReplyTo(m); setTimeout(() => ta.current?.focus(), 0); };
  const remove = async (m) => {
    if (!window.confirm('Zmazať túto správu pre všetkých?')) return;
    try {
      await api(`/channels/${active}/messages/${m.id}`, { method: 'DELETE' });
      setMsgs((l) => l.map((x) => (x.id === m.id ? { ...x, deleted: 1, body: '', files: [], important: 0, reply: null } : x)));
      reloadChs();
    } catch (e) { toast(e.message, 'err'); }
  };
  const jumpTo = (id) => { const el = box.current?.querySelector(`[data-mid="${id}"]`); if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1400); } };
  useEffect(() => {
    // na dotykových zariadeniach dlhé podržanie otvára menu, nie označovanie textu
    if (!window.matchMedia?.('(pointer: coarse)').matches) return undefined;
    const block = (e) => { if (e.target?.closest?.('.msgs .msg')) e.preventDefault(); };
    document.addEventListener('selectstart', block);
    return () => document.removeEventListener('selectstart', block);
  }, []);
  const jumped = useRef('');
  useEffect(() => {
    const id = route.query.m;
    if (!id || jumped.current === `${active}:${id}`) return;
    const el = box.current?.querySelector(`[data-mid="${id}"]`);
    if (el) { jumped.current = `${active}:${id}`; stick.current = false; setTimeout(() => jumpTo(id), 50); }
  }, [route.query.m, msgs.length, active]); // eslint-disable-line
  const snippet = (r) => (r.deleted ? 'Správa bola zmazaná' : plainRefs(r.body) || (r.voice ? '🎙 Hlasová správa' : r.poll ? '📊 Anketa' : r.files ? '📎 Súbor' : ''));
  const showMenu = !editing && /^\/[^\s]*$/.test(text) && norm('/dolezite').startsWith(norm(text)) ;
  const applyCmd = () => setText('/dôležité ');
  const cur = channels.find((c) => c.id === active);
  const mm = /(^|\s)@([a-z0-9._-]*)$/i.exec(text.slice(0, caret));
  const mentionList = mm && cur ? team.filter((u) => u.active && u.id !== me.id && u.username
    && (cur.kind === 'dm' ? u.id === cur.peer : u.role !== 'member' || !cur.depts.length || cur.depts.includes(u.dept))
    && (norm(u.name).includes(norm(mm[2])) || u.username.toLowerCase().startsWith(mm[2].toLowerCase()))).slice(0, 6) : [];
  const showMention = !editing && mentionList.length > 0;
  const hm = !showMention ? /(^|\s)#([^\s#]*)$/.exec(text.slice(0, caret)) : null;
  const hq = hm ? hm[2] : null;
  useEffect(() => {
    if (hq === null) return undefined;
    let alive = true;
    const id = setTimeout(() => { api(`/refs?q=${encodeURIComponent(hq)}`).then((d) => { if (alive) { setRefRes(d); setRi(0); } }).catch(() => {}); }, 150);
    return () => { alive = false; clearTimeout(id); };
  }, [hq]);
  const refItems = hm ? [...refRes.tasks.map((t) => ({ kind: 'task', id: t.id, name: t.title, sub: t.status === 'done' ? 'Úloha · hotová' : 'Úloha' })),
    ...(refRes.cloud || []).map((f) => ({ kind: 'cloud', id: f.id, ver: f.n, name: f.name, sub: `Môj cloud · verzia ${f.n}` })),
    ...refRes.files.map((f) => ({ kind: 'file', id: f.id, name: f.name, sub: `Príloha · ${f.task_title}` }))] : [];
  const showRef = hm && refItems.length > 0;
  const pickRef = (it) => {
    const start = caret - hm[2].length - 1;
    const label = refLabel(it.name);
    const token = `[[${it.kind}:${it.id}${it.ver ? `@${it.ver}` : ''}|${it.name.replace(/[\[\]|]/g, ' ')}]]`;
    setRefs((r) => [...r.filter((x) => x.label !== label), { label, token }]);
    const next = `${text.slice(0, start)}${label} ${text.slice(caret)}`;
    const pos = start + label.length + 1;
    setText(next); setRi(0);
    setTimeout(() => { ta.current?.focus(); ta.current?.setSelectionRange(pos, pos); setCaret(pos); }, 0);
  };
  const pickMention = (u) => {
    const start = caret - mm[2].length - 1;
    const next = `${text.slice(0, start)}@${u.username} ${text.slice(caret)}`;
    const pos = start + u.username.length + 2;
    setText(next); setMi(0);
    setTimeout(() => { ta.current?.focus(); ta.current?.setSelectionRange(pos, pos); setCaret(pos); }, 0);
  };
  const rooms = channels.filter((c) => c.kind === 'channel');
  const dms = channels.filter((c) => c.kind === 'dm');
  const Item = ({ c }) => (
    <button className={`chat-item ${c.id === active ? 'on' : ''}`} onClick={() => { setActive(c.id); go('/chat'); }}>
      {c.kind === 'dm' ? <Avatar user={teamById[c.peer]} size={30} /> : <span className="avatar" style={{ width: 30, height: 30, background: '#3b3f46' }}>#</span>}
      <span className="txt"><b>{c.name}</b><span>{c.last ? `${c.last.user_name.split(' ')[0]}: ${c.last.body}` : 'Zatiaľ bez správ'}</span></span>
      {c.unread > 0 && <span className="badge">{c.unread}</span>}
    </button>
  );
  let lastDay = '';

  return (
    <div className={`chat ${active ? 'has-open' : ''}`}>
      <aside className="chat-list">
        <div className="row" style={{ justifyContent: 'space-between', padding: '0 4px 6px' }}>
          <b style={{ fontFamily: 'var(--font-head)', fontSize: 19 }}>Chat</b>
          {me.perms.manageUsers && <button className="btn ghost small" onClick={() => setNewCh(true)}>Nový kanál</button>}
        </div>
        <h4>Kanály</h4>
        {rooms.map((c) => <Item key={c.id} c={c} />)}
        <h4 style={{ display: 'flex', justifyContent: 'space-between' }}>Priame správy <button className="icon-btn" aria-label="Nová priama správa" onClick={() => setNewDm(true)} style={{ padding: 0 }}>＋</button></h4>
        {dms.length === 0 && <p className="muted" style={{ fontSize: 13, padding: '0 10px' }}>Napíšte kolegovi priamo cez tlačidlo +.</p>}
        {dms.map((c) => <Item key={c.id} c={c} />)}
      </aside>
      <section className={`chat-pane ${dropping ? 'dropping' : ''}`}
        onDragOver={(e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); setDropping(true); } }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDropping(false); }}
        onDrop={onDrop}>
        {cur ? (
          <>
            <div className="chat-title">
              <button className="icon-btn chat-back" onClick={backToList} aria-label="Späť na zoznam">‹</button>
              <h2>{cur.kind === 'dm' ? cur.name : `# ${cur.name}`}</h2>
              {cur.kind === 'channel' && <span className="muted">{cur.depts.length ? 'Viditeľné pre vybrané oddelenia' : 'Všetci'}</span>}
              {cur.kind === 'dm' && teamById[cur.peer] && <DeptTag dept={teamById[cur.peer].dept} />}
            </div>
            <div className="msgs" ref={box} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
              {msgs.length === 0 && <p className="muted">Zatiaľ tu nikto nič nenapísal. Začnite vy.</p>}
              {msgs.map((m) => {
                const day = m.created_at.slice(0, 10);
                const sep = day !== lastDay ? <div className="day-sep" key={`d${m.id}`}>{fmtDate(day)}</div> : null;
                lastDay = day;
                const u = teamById[m.user_id];
                return (
                  <React.Fragment key={m.id}>
                    {sep}
                    <div className={`msg ${m.important ? 'important' : ''} ${m.deleted ? 'gone' : ''} ${menu?.id === m.id ? 'picked' : ''}`} data-mid={m.id} {...(m.deleted ? {} : pressProps(m))}>
                      <Avatar user={u} size={32} />
                      {m.deleted ? <div className="b"><b>{u?.name}</b><small>{timeOf(m.created_at)}</small><div className="muted"><i>Správa bola zmazaná</i></div></div> : (<>
                      <div className="b"><b>{u?.name}</b><small>{timeOf(m.created_at)}</small>{m.edited_at && <small className="edited">upravené</small>}{m.reply && <button className="reply-quote" onClick={() => jumpTo(m.reply.id)}><b>{teamById[m.reply.user_id]?.name || 'Používateľ'}</b><span>{snippet(m.reply)}</span></button>}{m.important ? <span className="imp-tag">Dôležité</span> : null}{m.body && <div>{m.body.split(/(\[\[(?:task|file|cloud):\d+(?:@\d+)?\|[^\]]*\]\]|@[a-z0-9._-]+)/gi).map((p, i) => (REF_ONE.test(p) ? <RefChip key={i} tok={p} go={go} /> : p.startsWith('@') ? (() => { const mu = team.find((t) => t.username?.toLowerCase() === p.slice(1).toLowerCase()); return <span className={`mention ${mu?.id === me.id ? 'me' : ''}`} key={i} title={mu ? mu.name : undefined}>{mu ? `@${mu.name}` : p}</span>; })() : p))}</div>}{m.poll && <PollMsg m={m} me={me} teamById={teamById} isAdminUser={me.role !== 'member'} onChange={(p, err) => (err ? toast(err, 'err') : setMsgs((l) => l.map((x) => (x.id === m.id ? { ...x, poll: p } : x))))} />}{m.corrected && m.user_id === me.id && <details className="orig"><summary>autokorekcia</summary><div>Pôvodne: {m.orig}</div></details>}{m.voice && <VoiceMsg m={m} mine={m.user_id === me.id} canServer={canServer} />}{m.files?.length > 0 && <div className="msg-files">{m.files.map((f) => <FileView key={f.id} f={f} />)}</div>}{m.reactions?.length > 0 && <Reactions m={m} me={me} teamById={teamById} onToggle={(e) => react(m, e)} />}{m.user_id === me.id && <Receipt m={m} recips={recips} teamById={teamById} group={cur.kind === 'channel'} />}</div>
                      <div className="msg-actions">
                        {EMOJIS.map((e) => <button key={e} className="icon-btn" title="Reagovať" aria-label={`Reagovať ${e}`} onClick={() => react(m, e)}>{e}</button>)}
                        <button className="icon-btn" title="Odpovedať" aria-label="Odpovedať na správu" onClick={() => startReply(m)}>↩</button>
                        {canEdit(m) && <button className="icon-btn" title="Upraviť (do 5 minút od odoslania)" aria-label="Upraviť správu" onClick={() => startEdit(m)}>✎</button>}
                        {m.user_id === me.id && Date.now() - new Date(m.created_at).getTime() < 300000 && <button className="icon-btn" title="Zmazať (do 5 minút od odoslania)" aria-label="Zmazať správu" onClick={() => remove(m)}>🗑</button>}
                      </div></>)}
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
            {pending.length > 0 && (
              <div className="attach-row">
                {pending.map((x) => (
                  <span className="attach-chip" key={x.key}>
                    {x.file.type.startsWith('image/') && <img src={URL.createObjectURL(x.file)} alt="" />}
                    <span className="n">{x.file.name} <span className="muted">{fmtSize(x.file.size)}</span></span>
                    {sending ? <span className="bar"><i style={{ width: `${Math.round(x.progress * 100)}%` }} /></span>
                      : <button className="icon-btn" style={{ padding: 2 }} aria-label={`Odstrániť ${x.file.name}`} onClick={() => setPending(pending.filter((y) => y.key !== x.key))}>✕</button>}
                  </span>
                ))}
              </div>
            )}
            {editing && (
              <div className="reply-bar">
                <span className="t"><b>Úprava správy</b><span>{plainRefs(editing.body)}</span></span>
                <button className="icon-btn" aria-label="Zrušiť úpravu" onClick={() => { setEditing(null); setText(''); }}>✕</button>
              </div>
            )}
            {replyTo && (
              <div className="reply-bar">
                <span className="t">Odpoveď pre <b>{teamById[replyTo.user_id]?.name}</b><span>{plainRefs(replyTo.body) || (replyTo.voice ? '🎙 Hlasová správa' : replyTo.files?.length ? '📎 Súbor' : '')}</span></span>
                <button className="icon-btn" aria-label="Zrušiť odpoveď" onClick={() => setReplyTo(null)}>✕</button>
              </div>
            )}
            {typing.length > 0 && <div className="typing" aria-live="polite"><span className="dots"><i /><i /><i /></span>{typingLabel(typing, teamById)}…</div>}
            {(recorder.on || voiceSending) ? (
              <div className="composer recording">
                {voiceSending ? <span className="muted">Odosielam hlasovú správu…</span> : (<>
                  <button className="icon-btn" onClick={recorder.cancel} aria-label="Zrušiť nahrávanie" title="Zahodiť">🗑</button>
                  <span className="rec-dot" aria-hidden="true" />
                  <span className="rec-time">{Math.floor(recorder.secs / 60)}:{String(recorder.secs % 60).padStart(2, '0')}</span>
                  <div className="rec-wave grow" aria-hidden="true">{Array.from({ length: 40 }, (_, i) => { const lv = recorder.levels[recorder.levels.length - 40 + i] ?? 0; return <i key={i} style={{ height: `${Math.max(10, lv * 100)}%` }} />; })}</div>
                  <button className="btn send-voice" onClick={recorder.stop} aria-label="Odoslať hlasovú správu">➤</button>
                </>)}
              </div>
            ) : (
            <div className="composer" style={pending.length ? { borderTop: 0 } : undefined}>
              <input ref={fileInput} type="file" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
              <button className="icon-btn" onClick={() => fileInput.current.click()} aria-label="Pripojiť súbor" title="Pripojiť súbor, PDF alebo fotku" disabled={sending}>📎</button>
              {me.role !== 'member' && <button className="icon-btn" onClick={() => setNewPoll(true)} aria-label="Vytvoriť anketu" title="Vytvoriť anketu (len administrátori)" disabled={sending}>📊</button>}
              <div className="grow" style={{ position: 'relative' }}>
                {showMention && (
                  <div className="cmd-menu mention-menu" role="listbox" aria-label="Označiť osobu">
                    {mentionList.map((u, i) => (
                      <button key={u.id} role="option" aria-selected={i === mi} className={i === mi ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); pickMention(u); }}>
                        <Avatar user={u} size={28} /><span className="mn"><b>{u.name}</b><span>@{u.username} · {u.title || depts[u.dept] || ''}</span></span>
                      </button>
                    ))}
                  </div>
                )}
                {showRef && (
                  <div className="cmd-menu mention-menu" role="listbox" aria-label="Odkaz na úlohu alebo súbor">
                    {refItems.map((it, i) => (
                      <button key={`${it.kind}${it.id}`} role="option" aria-selected={i === ri} className={i === ri ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); pickRef(it); }}>
                        <span className="ref-ico" aria-hidden="true">{it.kind === 'task' ? '▢' : '📎'}</span><span className="mn"><b>{it.name}</b><span>{it.sub}</span></span>
                      </button>
                    ))}
                  </div>
                )}
                {showMenu && (
                  <div className="cmd-menu" role="listbox">
                    <button role="option" aria-selected="true" className="on" onMouseDown={(e) => { e.preventDefault(); applyCmd(); }}>
                      <b>/dôležité</b><span>Správa s okamžitým upozornením. Príde hneď e-mailom aj na telefón, bez čakania 30 minút.</span>
                    </button>
                  </div>
                )}
                {!editing && parsed.important && <div className="imp-hint">Dôležitá správa: príjemcovia dostanú upozornenie okamžite. <button className="link-btn" onClick={() => setText(parsed.body)}>Zrušiť</button></div>}
                <textarea ref={ta} onFocus={() => { const el = box.current; if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 300) stick.current = true; [60, 200, 450, 800].forEach((t) => setTimeout(() => { if (stick.current) toBottom(); }, t)); }} value={text} onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart); setMi(0); if (e.target.value.trim()) sendTyping(); }} onClick={(e) => setCaret(e.target.selectionStart)} onKeyUp={(e) => { if (e.key.startsWith('Arrow') && !showMention && !showRef) setCaret(e.target.selectionStart); }} placeholder="Napíšte správu…  (@ označí, # odkaz, / príkazy)" rows={1} onPaste={onPaste}
                  onKeyDown={(e) => {
                    if (showMention) {
                      if (e.key === 'ArrowDown') { e.preventDefault(); setMi((mi + 1) % mentionList.length); return; }
                      if (e.key === 'ArrowUp') { e.preventDefault(); setMi((mi + mentionList.length - 1) % mentionList.length); return; }
                      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickMention(mentionList[mi] || mentionList[0]); return; }
                      if (e.key === 'Escape') { e.preventDefault(); setCaret(0); return; }
                    }
                    if (showRef) {
                      if (e.key === 'ArrowDown') { e.preventDefault(); setRi((ri + 1) % refItems.length); return; }
                      if (e.key === 'ArrowUp') { e.preventDefault(); setRi((ri + refItems.length - 1) % refItems.length); return; }
                      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickRef(refItems[ri] || refItems[0]); return; }
                      if (e.key === 'Escape') { e.preventDefault(); setCaret(0); return; }
                    }
                    if (showMenu && (e.key === 'Tab' || e.key === 'Enter')) { e.preventDefault(); applyCmd(); return; }
                    if (showMenu && e.key === 'Escape') { setText(''); return; }
                    if (editing && e.key === 'Escape') { setEditing(null); setText(''); return; }
                    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
                  }} aria-label="Správa" />
              </div>
              {!text.trim() && !pending.length && recorder.supported
                ? <button className="btn mic" onClick={recorder.start} aria-label="Nahrať hlasovú správu" title="Nahrať hlasovú správu">🎙</button>
                : <button className="btn" onMouseDown={(e) => e.preventDefault()} onClick={() => { send(); ta.current?.focus(); }} disabled={sending || (!text.trim() && !pending.length)}>{sending ? 'Odosielam…' : editing ? 'Uložiť' : 'Odoslať'}</button>}
            </div>
            )}
          </>
        ) : <div className="empty" style={{ margin: 'auto' }}><strong>Vyberte kanál</strong><p>Alebo napíšte kolegovi priamo.</p></div>}
      </section>
      {menu && (
        <div className="sheet-back" onClick={() => setMenu(null)} role="presentation">
          <div className="sheet" role="menu" aria-label="Akcie so správou" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-react" role="group" aria-label="Reakcia">
              {EMOJIS.map((e) => <button key={e} role="menuitem" className={menu.reactions?.some((r) => r.user_id === me.id && r.emoji === e) ? 'on' : ''} onClick={() => react(menu, e)} aria-label={`Reagovať ${e}`}>{e}</button>)}
            </div>
            <div className="sheet-msg"><b>{teamById[menu.user_id]?.name}</b><span>{plainRefs(menu.body) || (menu.voice ? '🎙 Hlasová správa' : menu.poll ? `📊 ${menu.poll.question}` : '📎 Súbor')}</span></div>
            <button role="menuitem" onClick={() => { startReply(menu); setMenu(null); }}><span className="ic">↩</span>Odpovedať</button>
            {canEdit(menu) && <button role="menuitem" onClick={() => { startEdit(menu); setMenu(null); }}><span className="ic">✎</span>Upraviť<small>do 5 min od odoslania</small></button>}
            {(menu.body || menu.voice?.transcript) && <button role="menuitem" onClick={() => { copyText(menu); setMenu(null); }}><span className="ic">⧉</span>Kopírovať text</button>}
            {menu.user_id === me.id && Date.now() - new Date(menu.created_at).getTime() < 300000 && <button role="menuitem" className="danger" onClick={() => { const m = menu; setMenu(null); remove(m); }}><span className="ic">🗑</span>Odstrániť<small>do 5 min od odoslania</small></button>}
            <button role="menuitem" className="cancel" onClick={() => setMenu(null)}>Zrušiť</button>
          </div>
        </div>
      )}
      {newDm && (
        <Modal title="Nová priama správa" onClose={() => setNewDm(false)}>
          <ul className="list">
            {team.filter((u) => u.active && u.id !== me.id).map((u) => (
              <li key={u.id}><Avatar user={u} /><button className="link" onClick={() => startDm(u.id)}><b>{u.name}</b> <span className="muted">{u.title}</span></button><DeptTag dept={u.dept} /></li>
            ))}
          </ul>
        </Modal>
      )}
      {newPoll && <NewPoll channelId={active} onClose={() => setNewPoll(false)} onDone={(message) => { lastId.current = Math.max(lastId.current, message.id); stick.current = true; setMsgs((m) => (m.some((x) => x.id === message.id) ? m : [...m, message])); reloadChs(); }} />}
      {newCh && <NewChannel onClose={() => setNewCh(false)} onDone={reloadChs} />}
    </div>
  );
}
