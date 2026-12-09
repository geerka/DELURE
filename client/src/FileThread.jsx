import React, { useEffect, useRef, useState } from 'react';
import { api, fmtSize } from './api.js';
import { useApp, Avatar, fmtDate, fmtDateTime } from './ui.jsx';

const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Diskusia (vlákno) k jednej prílohe úlohy, s označovaním cez @.
export default function FileThread({ fileId, onClose, onCount }) {
  const { me, team, teamById, toast } = useApp();
  const [data, setData] = useState(null);
  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [mi, setMi] = useState(0);
  const [busy, setBusy] = useState(false);
  const list = useRef(null);
  const ta = useRef(null);
  const count = data?.comments.length ?? 0;

  useEffect(() => {
    let alive = true;
    const load = () => api(`/files/${fileId}/thread`)
      .then((d) => { if (alive) setData((p) => (p && p.comments.length === d.comments.length ? p : d)); })
      .catch((e) => { if (alive) { toast(e.message, 'err'); onClose(); } });
    load();
    const id = setInterval(() => !document.hidden && load(), 4000);
    return () => { alive = false; clearInterval(id); };
  }, [fileId]); // eslint-disable-line

  useEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; if (data) onCount?.(fileId, count); }, [count]); // eslint-disable-line
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  useEffect(() => {
    const el = ta.current; if (!el) return;
    el.style.height = 'auto';
    if (text) el.style.height = `${Math.min(el.scrollHeight + 2, 140)}px`;
  }, [text]);

  const mm = /(^|\s)@([a-z0-9._-]*)$/i.exec(text.slice(0, caret));
  const people = mm ? team.filter((u) => u.active && u.id !== me.id && u.username
    && (norm(u.name).includes(norm(mm[2])) || u.username.toLowerCase().startsWith(mm[2].toLowerCase()))).slice(0, 5) : [];
  const pick = (u) => {
    const start = caret - mm[2].length - 1;
    const pos = start + u.username.length + 2;
    setText(`${text.slice(0, start)}@${u.username} ${text.slice(caret)}`); setMi(0);
    setTimeout(() => { ta.current?.focus(); ta.current?.setSelectionRange(pos, pos); setCaret(pos); }, 0);
  };
  const send = async () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    try { setData(await api(`/files/${fileId}/thread`, { method: 'POST', body: { body } })); setText(''); } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  const render = (body) => body.split(/(@[a-z0-9._-]+)/gi).map((p, i) => {
    if (!p.startsWith('@')) return p;
    const u = team.find((t) => t.username?.toLowerCase() === p.slice(1).toLowerCase());
    return <span key={i} className={`mention ${u?.id === me.id ? 'me' : ''}`}>{u ? `@${u.name}` : p}</span>;
  });

  const f = data?.file;
  const by = f && teamById[f.uploaded_by];
  return (
    <div className="thread-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="thread" role="dialog" aria-modal="true" aria-label={f ? `Diskusia k súboru ${f.name}` : 'Diskusia k súboru'}>
        <header className="thread-head">
          <button className="icon-btn thread-x" onClick={onClose} aria-label="Zavrieť">‹</button>
          <div className="thread-file">
            <b>{f?.name || 'Načítavam…'}</b>
            {f && <span><Avatar user={by} size={18} /> {by?.name || 'Neznámy'} · {fmtDate(f.created_at)} · {fmtSize(f.size)}</span>}
          </div>
          {f && <a className="btn ghost small" href={`/api/files/${f.id}`} target="_blank" rel="noreferrer">Otvoriť</a>}
        </header>
        <div className="thread-list" ref={list}>
          {data && data.comments.length === 0 && <p className="muted thread-empty">K tomuto súboru zatiaľ nikto nič nenapísal.<br />Napíšte prvú správu, cez @ označíte kolegu.</p>}
          {data?.comments.map((c) => {
            const mine = c.user_id === me.id;
            return (
              <div key={c.id} className={`tmsg ${mine ? 'mine' : ''}`}>
                {!mine && <Avatar user={teamById[c.user_id]} size={28} />}
                <div className="tbubble">
                  <small>{mine ? '' : <b>{teamById[c.user_id]?.name} · </b>}{fmtDateTime(c.created_at)}</small>
                  <div>{render(c.body)}</div>
                </div>
              </div>
            );
          })}
        </div>
        <div className="thread-composer">
          {people.length > 0 && (
            <div className="cmd-menu mention-menu" role="listbox" aria-label="Označiť osobu">
              {people.map((u, i) => (
                <button key={u.id} role="option" aria-selected={i === mi} className={i === mi ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); pick(u); }}>
                  <Avatar user={u} size={28} /><span className="mn"><b>{u.name}</b><span>@{u.username}{u.title ? ` · ${u.title}` : ''}</span></span>
                </button>
              ))}
            </div>
          )}
          <textarea ref={ta} rows={1} value={text} placeholder="Správa k súboru… (@ označí)" aria-label="Správa k súboru"
            onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart); setMi(0); }}
            onClick={(e) => setCaret(e.target.selectionStart)}
            onKeyDown={(e) => {
              if (people.length) {
                if (e.key === 'ArrowDown') { e.preventDefault(); setMi((mi + 1) % people.length); return; }
                if (e.key === 'ArrowUp') { e.preventDefault(); setMi((mi + people.length - 1) % people.length); return; }
                if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(people[mi] || people[0]); return; }
              }
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
            }} />
          <button className="btn" onMouseDown={(e) => e.preventDefault()} onClick={send} disabled={busy || !text.trim()} aria-label="Odoslať">➤</button>
        </div>
      </div>
    </div>
  );
}
