import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, setUnauthorizedHandler } from './api.js';
import { AppCtx, Avatar, useToast, fmtDateTime, plural } from './ui.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Board from './pages/Board.jsx';
import CalendarPage from './pages/Calendar.jsx';
import Chat from './pages/Chat.jsx';
import Requests from './pages/Requests.jsx';
import Hours from './pages/Hours.jsx';
import Finance from './pages/Finance.jsx';
import Payroll from './pages/Payroll.jsx';
import People from './pages/People.jsx';
import Documents from './pages/Documents.jsx';
import Users from './pages/Users.jsx';
import Activity from './pages/Activity.jsx';
import Me from './pages/Me.jsx';
import Cloud from './pages/Cloud.jsx';

const ICONS = {
  home: 'M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z',
  board: 'M4 4h5v16H4zM10 4h5v10h-5zM16 4h4v13h-4z',
  cal: 'M4 5h16v15H4zM4 10h16M8 3v4M16 3v4',
  chat: 'M4 5h16v11H9l-5 4z',
  req: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7',
  clock: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5l3 2',
  money: 'M3 6h18v12H3zM12 9a3 3 0 100 6 3 3 0 000-6z',
  wallet: 'M3 7h16a2 2 0 012 2v9H5a2 2 0 01-2-2zM3 7l2-3h12M16 13h3',
  people: 'M9 11a3 3 0 100-6 3 3 0 000 6zM3 20c0-3.5 2.7-6 6-6s6 2.5 6 6M16 11a3 3 0 100-6M18 14c2 .7 3 2.8 3 6',
  doc: 'M5 3h10l4 4v14H5zM8 12h8M8 16h8',
  gear: 'M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',
  log: 'M4 5h16M4 10h16M4 15h10M4 20h7',
  user: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 3.5-7 8-7s8 3 8 7',
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-5-5',
  bell: 'M6 16V11a6 6 0 1112 0v5l2 2H4zM10 21h4',
  menu: 'M4 6h16M4 12h16M4 18h16',
  out: 'M10 4H5v16h5M15 8l4 4-4 4M19 12H9',
  cloud: 'M7 18a4 4 0 01-.5-7.97A5.5 5.5 0 0117 8.5a4.75 4.75 0 01.5 9.5z',
  link: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5',
};
export const Icon = ({ name }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={ICONS[name]} />
  </svg>
);

function parseHash() {
  const raw = window.location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  return { path: path || '/', query: Object.fromEntries(new URLSearchParams(qs || '')) };
}
export const go = (to) => { window.location.hash = to; };

function Login({ onLogin }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { onLogin((await api('/login', { method: 'POST', body: { username, password } })).user); }
    catch (err) { setError(err.message); }
    setBusy(false);
  };
  return (
    <div className="login">
      <div className="login-art">
        <div className="brand"><span className="mark"><i /><i /></span> Delure</div>
        <div>
          <h1>Servis a kancelária v jednom.</h1>
          <p>Úlohy, žiadosti, kalendár, hodiny a financie. Všetko, čo si technici a administratíva potrebujú povedať, na jednom mieste.</p>
        </div>
        <div className="rings" aria-hidden="true"><i /><i /><i /></div>
      </div>
      <form className="login-form" onSubmit={submit}>
        <h2>Prihlásenie</h2>
        <p className="sub">Použite meno a heslo od administrátora.</p>
        <label className="field"><span>Používateľské meno</span>
          <input type="text" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus required />
        </label>
        <label className="field"><span>Heslo</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="btn" disabled={busy}>{busy ? 'Prihlasujem…' : 'Prihlásiť sa'}</button>
      </form>
    </div>
  );
}

function Notifications({ unread, onChange }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const ref = useRef(null);
  const load = () => api('/notifications').then((d) => setItems(d.notifications)).catch(() => {});
  useEffect(() => {
    if (!open) return undefined;
    load();
    const close = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const click = async (n) => {
    if (!n.read) await api('/notifications/read', { method: 'POST', body: { id: n.id } });
    setOpen(false); onChange();
    if (n.link) go(n.link.replace(/^#/, ''));
  };
  const readAll = async () => { await api('/notifications/read', { method: 'POST', body: {} }); load(); onChange(); };
  return (
    <div className="bell" ref={ref}>
      <button className="icon-btn" onClick={() => setOpen(!open)} aria-label={`Oznámenia${unread ? `, nových: ${unread}` : ''}`} aria-expanded={open}>
        <span style={{ display: 'block', width: 22, height: 22 }}><Icon name="bell" /></span>
        {unread > 0 && <span className="badge">{unread}</span>}
      </button>
      {open && (
        <div className="popover" role="dialog" aria-label="Oznámenia">
          <header><b>Oznámenia</b><button className="btn ghost small" onClick={readAll} disabled={!unread}>Označiť všetko ako prečítané</button></header>
          {items.length === 0 && <div className="empty"><strong>Zatiaľ nič nové</strong><p>Upozorníme vás na nové úlohy, komentáre a schválenia.</p></div>}
          {items.map((n) => (
            <button key={n.id} className={`notif ${n.read ? '' : 'unread'} ${n.important ? 'imp' : ''}`} onClick={() => click(n)}>
              {n.text}<small>{fmtDateTime(n.created_at)}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Search() {
  const [q, setQ] = useState('');
  const [res, setRes] = useState(null);
  const ref = useRef(null);
  useEffect(() => {
    if (q.trim().length < 3) { setRes(null); return undefined; }
    const id = setTimeout(() => api(`/search?q=${encodeURIComponent(q.trim())}`).then(setRes).catch(() => {}), 250);
    return () => clearTimeout(id);
  }, [q]);
  useEffect(() => {
    const close = (e) => ref.current && !ref.current.contains(e.target) && setRes(null);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const to = (path) => { setRes(null); setQ(''); go(path); };
  const none = res && !res.tasks.length && !res.people.length && !res.documents.length;
  return (
    <div className="search" ref={ref}>
      <Icon name="search" />
      <input type="search" placeholder="Hľadať úlohy, ľudí a dokumenty" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Hľadať" />
      {res && (
        <div className="search-results">
          {none && <div className="empty">Nič sme nenašli. Skúste iné slovo.</div>}
          {res.tasks.length > 0 && <h4>Úlohy</h4>}
          {res.tasks.map((t) => <button key={t.id} onClick={() => to(`/board?task=${t.id}`)}>{t.title}</button>)}
          {res.people.length > 0 && <h4>Ľudia</h4>}
          {res.people.map((p) => <button key={p.id} onClick={() => to('/people')}>{p.name} <span className="muted">{p.position}</span></button>)}
          {res.documents.length > 0 && <h4>Dokumenty</h4>}
          {res.documents.map((d) => <button key={d.id} onClick={() => to('/documents')}>{d.title}</button>)}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [boot, setBoot] = useState(undefined);
  const [route, setRoute] = useState(parseHash());
  const [poll, setPoll] = useState({ notifications: 0, chat: 0, pending: 0, waiting: 0, rev: '' });
  const [menu, setMenu] = useState(false);
  const [toast, toastNode] = useToast();

  const loadBoot = useCallback(() => api('/bootstrap').then(setBoot).catch(() => setBoot(null)), []);
  useEffect(() => { setUnauthorizedHandler(() => setBoot(null)); loadBoot(); }, [loadBoot]);
  useEffect(() => {
    const on = () => { setRoute(parseHash()); setMenu(false); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return undefined;
    const onMsg = (e) => {
      if (e.data?.type !== 'open' || !e.data.url) return;
      try { const u = new URL(e.data.url, window.location.origin); if (u.origin === window.location.origin && u.hash) window.location.hash = u.hash.replace(/^#/, ''); } catch { /* nič */ }
    };
    navigator.serviceWorker.addEventListener('message', onMsg);
    return () => navigator.serviceWorker.removeEventListener('message', onMsg);
  }, []);
  const doPoll = useCallback(() => api('/poll').then(setPoll).catch(() => {}), []);
  useEffect(() => {
    if (!boot) return undefined;
    doPoll();
    const id = setInterval(() => !document.hidden && doPoll(), 8000);
    return () => clearInterval(id);
  }, [boot, doPoll]);

  // Na mobile (hlavne iPhone/iPad) sa výška riadi viditeľnou plochou nad klávesnicou, aby pole na písanie nezakryla.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return undefined;
    const root = document.documentElement;
    const upd = () => {
      root.style.setProperty('--app-h', `${Math.round(vv.height)}px`);
      root.classList.toggle('kb-open', window.innerHeight - vv.height > 140);
      if (vv.offsetTop > 0 || window.scrollY > 0) window.scrollTo(0, 0);
    };
    upd();
    vv.addEventListener('resize', upd); vv.addEventListener('scroll', upd);
    return () => { vv.removeEventListener('resize', upd); vv.removeEventListener('scroll', upd); root.style.removeProperty('--app-h'); root.classList.remove('kb-open'); };
  }, []);

  // Posun prstom z ľavého okraja otvorí menu (namiesto návratu späť v prehliadači), posun doľava ho zavrie.
  const menuRef = useRef(false);
  menuRef.current = menu;
  useEffect(() => {
    let g = null;
    const start = (e) => {
      if (window.innerWidth > 860 || e.touches.length !== 1) { g = null; return; }
      const t = e.touches[0];
      if (!menuRef.current && t.clientX <= 36) g = { x: t.clientX, y: t.clientY, mode: 'open' };
      else if (menuRef.current) g = { x: t.clientX, y: t.clientY, mode: 'close' };
      else g = null;
    };
    const move = (e) => {
      if (!g) return;
      const t = e.touches[0]; const dx = t.clientX - g.x; const dy = t.clientY - g.y;
      if (Math.abs(dy) > Math.abs(dx) * 1.2 && Math.abs(dy) > 12) { g = null; return; }
      if (g.mode === 'open' && dx > 8 && e.cancelable) e.preventDefault();
      if (g.mode === 'open' && dx > 50) { setMenu(true); g = null; }
      else if (g.mode === 'close' && dx < -50) { setMenu(false); g = null; }
    };
    const end = () => { g = null; };
    document.addEventListener('touchstart', start, { passive: true });
    document.addEventListener('touchmove', move, { passive: false });
    document.addEventListener('touchend', end, { passive: true });
    document.addEventListener('touchcancel', end, { passive: true });
    return () => { document.removeEventListener('touchstart', start); document.removeEventListener('touchmove', move); document.removeEventListener('touchend', end); document.removeEventListener('touchcancel', end); };
  }, []);

  if (boot === undefined) return null;
  if (!boot) return <Login onLogin={() => loadBoot()} />;

  const { me } = boot;
  const p = me.perms;
  const admin = me.role !== 'member';
  const logout = async () => { await api('/logout', { method: 'POST' }); setBoot(null); go('/'); };
  const teamById = Object.fromEntries(boot.team.map((u) => [u.id, u]));
  const ctx = { ...boot, teamById, toast, go, poll, doPoll, reloadBoot: loadBoot, route, admin };

  const nav = [
    { to: '/', icon: 'home', label: 'Prehľad' },
    { to: '/board', icon: 'board', label: 'Kanban', badge: poll.waiting, badgeTitle: 'Úlohy čakajú na vaše oddelenie' },
    { to: '/calendar', icon: 'cal', label: 'Kalendár' },
    { to: '/chat', icon: 'chat', label: 'Chat', badge: poll.chat },
    { to: '/requests', icon: 'req', label: 'Žiadosti', badge: poll.pending },
    { to: '/hours', icon: 'clock', label: 'Hodiny' },
    { to: '/cloud', icon: 'cloud', label: 'Môj cloud' },
    { group: 'Financie a ľudia' },
    p.finance && { to: '/finance', icon: 'money', label: 'Financie' },
    p.payroll && { to: '/payroll', icon: 'wallet', label: 'Výplaty' },
    { to: '/people', icon: 'people', label: p.people ? 'Zamestnanci' : 'Tím' },
    { to: '/documents', icon: 'doc', label: 'Dokumenty' },
    (boot.techUrl || boot.configUrl) && { group: 'Prepojené systémy' },
    boot.techUrl && { href: boot.techUrl, icon: 'link', label: 'Technický systém' },
    boot.configUrl && { href: boot.configUrl, icon: 'link', label: 'Konfigurátor ponúk' },
    (p.manageUsers || p.activity) && { group: 'Správa' },
    p.manageUsers && { to: '/users', icon: 'gear', label: 'Používatelia' },
    p.activity && { to: '/activity', icon: 'log', label: 'História zmien' },
  ].filter(Boolean);

  const page = (() => {
    switch (route.path) {
      case '/board': return <Board />;
      case '/calendar': return <CalendarPage />;
      case '/chat': return <Chat />;
      case '/requests': return <Requests />;
      case '/hours': return <Hours />;
      case '/finance': return p.finance ? <Finance /> : <Dashboard />;
      case '/payroll': return p.payroll ? <Payroll /> : <Dashboard />;
      case '/people': return <People />;
      case '/documents': return <Documents />;
      case '/users': return p.manageUsers ? <Users /> : <Dashboard />;
      case '/activity': return p.activity ? <Activity /> : <Dashboard />;
      case '/me': return <Me />;
      case '/cloud': return <Cloud />;
      default: return <Dashboard />;
    }
  })();
  const flush = route.path === '/board' || route.path === '/chat';

  return (
    <AppCtx.Provider value={ctx}>
      <div className="shell">
        {menu && <div className="rail-scrim" onClick={() => setMenu(false)} role="presentation" />}
        <nav className={`rail ${menu ? 'open' : ''}`} aria-label="Hlavná navigácia">
          <div className="brand"><span className="mark"><i /><i /></span> Delure<button className="icon-btn rail-close" onClick={() => setMenu(false)} aria-label="Zavrieť menu" title="Zavrieť menu">‹</button></div>
          {nav.map((n, i) => n.group
            ? <div className="nav-group" key={i}>{n.group}</div>
            : n.href ? (
              <a key={n.href} href={n.href} target="_blank" rel="noopener noreferrer" className="nav" title="Otvorí sa v novom okne">
                <Icon name={n.icon} /> {n.label}
              </a>
            ) : (
              <a key={n.to} href={`#${n.to}`} className={`nav ${route.path === n.to ? 'on' : ''}`} aria-current={route.path === n.to ? 'page' : undefined}>
                <Icon name={n.icon} /> {n.label}
                {n.badge > 0 && <span className="badge" title={n.badgeTitle}>{n.badge}</span>}
              </a>
            ))}
          <div className="rail-foot">
            <a href="#/me" aria-label="Môj profil"><Avatar user={me} size={34} /></a>
            <div className="who"><b>{me.name}</b><span>{me.role === 'superadmin' ? 'Servisný admin' : me.role === 'admin' ? 'Administrátor' : me.title || boot.depts[me.dept]}</span></div>
            <button className="icon-btn" onClick={logout} aria-label="Odhlásiť sa" title="Odhlásiť sa"><span style={{ display: 'block', width: 20, height: 20 }}><Icon name="out" /></span></button>
          </div>
        </nav>
        <div className="main">
          <div className="topbar">
            <button className="icon-btn menu-btn" onClick={() => setMenu(!menu)} aria-label="Menu"><span style={{ display: 'block', width: 22, height: 22 }}><Icon name="menu" /></span></button>
            <Search />
            <div className="grow" />
            <Notifications unread={poll.notifications} onChange={doPoll} />
          </div>
          {poll.urgent && (
            <div className="urgent-bar" role="alert">
              <b>Dôležité</b>
              <span className="grow">{poll.urgent.text.replace(/^Dôležité od /, 'od ')}</span>
              <button className="btn small" onClick={async () => { await api('/notifications/read', { method: 'POST', body: { id: poll.urgent.id } }); doPoll(); if (poll.urgent.link) go(poll.urgent.link.replace(/^#/, '')); }}>Otvoriť</button>
            </div>
          )}
          <main className={`content ${flush ? 'flush' : ''}`} key={route.path}>{page}</main>
        </div>
      </div>
      {toastNode}
    </AppCtx.Provider>
  );
}
