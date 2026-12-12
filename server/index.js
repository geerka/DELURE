import express from 'express';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import crypto from 'crypto';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { all, get, run, tx, now, FILES_DIR, DATA_DIR, getSetting, setSetting, logActivity } from './db.js';
import {
  initAuth, login, authMiddleware, need, isAdmin, publicUser, hashPassword,
  COOKIE, DEPTS, PERMISSIONS, defaultPerms,
} from './auth.js';
import { mountCloudFiles, deleteCloudVersions } from './cloudfiles.js';
import { seedDefaults, seedDemo } from './seed.js';
import { startDigest, sendTest, sendImmediate, appUrl, vapidPublicKey, emailMode, digestMinutes, CATEGORIES, categoryOf, prefFor } from './notify.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.set('trust proxy', 1);
app.use(compression());
app.use(express.json({ limit: '20mb' }));
app.use(cookieParser());

initAuth();
seedDefaults();
if (process.env.SEED_DEMO === '1') seedDemo();

// ───────────────────────── pomocné funkcie ─────────────────────────
const TECH_URL = process.env.TECH_URL || 'https://web-production-b8312dd8.up.railway.app';
const CONFIG_URL = process.env.CONFIG_URL || 'https://konfigurator-production-68273403.up.railway.app/';
const today = () => new Date().toISOString().slice(0, 10);
const jp = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
const num = (v, d = 0) => (v === '' || v == null || Number.isNaN(Number(v)) ? d : Number(v));
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const STATUSES = ['new', 'doing', 'waiting', 'review', 'done'];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const DEPT_KEYS = Object.keys(DEPTS);

// Kto má práve otvorený a viditeľný ktorý chat (klient ho obnovuje každé 4 s, skrytá karta neobnovuje).
const watching = new Map();
const WATCH_MS = 15000;
const isWatching = (uid, channelId) => { const w = watching.get(uid); return !!w && w.ch === Number(channelId) && Date.now() - w.ts < WATCH_MS; };
const watchingLink = (uid, link) => { const m = /^#\/chat\?ch=(\d+)/.exec(link || ''); return !!m && isWatching(uid, m[1]); };

// Ak má používateľ pre tento druh oznámenia nastavené „hneď“, pošle sa e-mail a push okamžite.
function instantMaybe(uid, nid, text, link, nkey, important = 0) {
  try {
    const row = get('SELECT * FROM users WHERE id = ? AND active = 1', [uid]);
    if (!row || prefFor(row, categoryOf({ text, link, nkey, important })) !== 'instant') return;
    sendImmediate(row, { title: 'Delure', text, url: `${appUrl()}/${link || ''}`, tag: `delure-n-${nid}` })
      .then((ok) => { if (ok) run('UPDATE notifications SET digested = 1 WHERE id = ?', [nid]); })
      .catch((e) => console.error('[instant]', e.message));
  } catch (e) { console.error('[instant]', e.message); }
}

function notify(userIds, text, link, nkey = null, exceptId = null) {
  for (const uid of new Set(userIds)) {
    if (!uid || uid === exceptId) continue;
    let nid = null;
    const seen = watchingLink(uid, link);
    try {
      nid = run('INSERT INTO notifications (user_id, text, link, nkey, read, digested, created_at) VALUES (?,?,?,?,?,?,?)', [uid, text, link, nkey, seen ? 1 : 0, seen ? 1 : 0, now()]).id;
    } catch { /* duplicitný nkey – už upozornené */ }
    if (nid && !seen) instantMaybe(uid, nid, text, link, nkey);
  }
}
const deptUserIds = (dept, perm) =>
  all("SELECT * FROM users WHERE active = 1").map(publicUser)
    .filter((u) => (u.dept === dept || u.role !== 'member') && (!perm || u.perms[perm]))
    .map((u) => u.id);
const usersWith = (perm) => all('SELECT * FROM users WHERE active = 1').map(publicUser).filter((u) => u.perms[perm]).map((u) => u.id);

// Označí oznámenia s daným odkazom ako prečítané (používateľ sa na vec pozrel).
const markSeen = (userId, link) => run('UPDATE notifications SET read = 1 WHERE user_id = ? AND read = 0 AND link = ?', [userId, link]);

// Priama správa: jedno oznámenie na rozhovor, ktoré sa priebežne aktualizuje.
// ───────── autokorekcia pri odoslaní (slovenčina, cez LLM; voliteľné pre každého používateľa) ─────────
function llmChat() {
  if (process.env.GROQ_API_KEY) return { url: process.env.GROQ_CHAT_URL || 'https://api.groq.com/openai/v1/chat/completions', key: process.env.GROQ_API_KEY, model: process.env.CORRECT_MODEL || 'llama-3.3-70b-versatile' };
  if (process.env.OPENAI_API_KEY) return { url: process.env.OPENAI_CHAT_URL || 'https://api.openai.com/v1/chat/completions', key: process.env.OPENAI_API_KEY, model: process.env.CORRECT_MODEL || 'gpt-4o-mini' };
  return null;
}
const sig = (t) => [...(String(t).match(/@[a-z0-9._-]+|https?:\/\/\S+|\d+/gi) || [])].join('|').toLowerCase();
async function correctText(text) {
  const cfg = llmChat();
  if (!cfg || text.length < 4 || text.startsWith('/')) return null;
  try {
    const r = await fetch(cfg.url, {
      method: 'POST', headers: { Authorization: `Bearer ${cfg.key}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(4500),
      body: JSON.stringify({
        model: cfg.model, temperature: 0, max_tokens: Math.min(2000, text.length * 2 + 50),
        messages: [
          { role: 'system', content: 'Si korektor slovenčiny v pracovnom chate. Oprav v správe preklepy, chýbajúcu diakritiku, veľké a malé písmená a zjavné pravopisné chyby. Nemeň význam, slová, tón, hovorové výrazy ani emoji a nič nepridávaj ani nevysvetľuj. Odkazy, @označenia, čísla a nové riadky nechaj tak. Ak je text už v poriadku, vráť ho nezmenený. Vráť výlučne opravený text, bez úvodzoviek.' },
          { role: 'user', content: text },
        ],
      }),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    let out = String((await r.json()).choices?.[0]?.message?.content || '').trim();
    out = out.replace(/^["„“]+|["“”]+$/g, '').trim();
    if (!out || out === text) return null;
    const ratio = out.length / text.length;
    if (ratio < 0.7 || ratio > 1.4 || sig(out) !== sig(text)) return null; // model zmenil viac, než smie
    return out.slice(0, 4000);
  } catch (e) { console.error('[autokorekcia]', e.message); return null; }
}
const clip = (t, n = 90) => { const x = String(t || '').replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n - 1).trimEnd()}…` : x; };
function notifyDm(recipientId, senderName, channelId, preview = '') {
  if (isWatching(recipientId, channelId)) return; // práve to číta, správa sa mu zobrazí sama
  const nkey = `dm:${channelId}`;
  const link = `#/chat?ch=${channelId}`;
  const ex = get('SELECT * FROM notifications WHERE user_id = ? AND nkey = ?', [recipientId, nkey]);
  const unread = get('SELECT COUNT(*) AS n FROM messages m WHERE m.channel_id = ? AND m.user_id != ? AND m.id > COALESCE((SELECT last_read FROM channel_reads WHERE channel_id = ? AND user_id = ?), 0)', [channelId, recipientId, channelId, recipientId]).n;
  const more = unread > 4 ? ` (${unread} nových správ)` : unread > 1 ? ` (${unread} nové správy)` : '';
  const text = preview ? `${senderName}${more}: ${clip(preview)}` : `${senderName} vám poslal novú správu`;
  let nid;
  if (!ex) nid = run('INSERT INTO notifications (user_id, text, link, nkey, created_at) VALUES (?,?,?,?,?)', [recipientId, text, link, nkey, now()]).id;
  else if (ex.read) { run('UPDATE notifications SET text = ?, read = 0, digested = 0, created_at = ? WHERE id = ?', [text, now(), ex.id]); nid = ex.id; }
  else { run('UPDATE notifications SET text = ?, digested = 0 WHERE id = ?', [text, ex.id]); nid = ex.id; }
  instantMaybe(recipientId, nid, text, link, nkey);
}

function mentions(text) {
  const out = [];
  for (const m of String(text).matchAll(/@([a-z0-9._-]+)/gi)) {
    const u = get('SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND active = 1', [m[1]]);
    if (u) out.push(u.id);
  }
  return out;
}

const TASK_SQL = `SELECT t.*,
  COALESCE((SELECT SUM(hours) FROM worklogs w WHERE w.task_id = t.id), 0) AS logged,
  (SELECT COUNT(*) FROM comments c WHERE c.task_id = t.id) AS ncomments,
  (SELECT COUNT(*) FROM files f WHERE f.kind = 'task' AND f.ref_id = t.id) AS nfiles
  FROM tasks t`;
const taskOut = (t) => ({ ...t, labels: jp(t.labels, []), checklist: jp(t.checklist, []), confidential: !!t.confidential });
const canSeeTask = (u, t) => !t.confidential || isAdmin(u) || t.creator_id === u.id || t.assignee_id === u.id;

// odkazy v chate: [[task:12|Názov]] a [[file:34|nazov.pdf]] (názov sa vždy znovu načíta z databázy)
const refName = (s) => String(s || '').replace(/[\[\]|\n\r]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
const hasRefs = (text) => /\[\[(task|file|cloud):\d+[|@]/.test(text);
function cleanRefs(user, text) {
  return String(text).replace(/\[\[(task|file|cloud):(\d+)(?:@(\d+))?\|[^\]]*\]\]/g, (all0, kind, id, ver) => {
    if (kind === 'cloud') {
      const f = get('SELECT * FROM cloud_files WHERE id = ?', [id]);
      if (!f || !(f.user_id === user.id || get('SELECT 1 AS x FROM cloud_editors WHERE file_id = ? AND user_id = ?', [f.id, user.id]))) return '';
      const v = ver && get('SELECT n FROM cloud_versions WHERE file_id = ? AND n = ?', [f.id, ver]);
      return `[[cloud:${f.id}${v ? `@${v.n}` : ''}|${refName(f.name)}]]`;
    }
    if (kind === 'task') {
      const t = get('SELECT * FROM tasks WHERE id = ?', [id]);
      return t && !t.confidential && canSeeTask(user, t) ? `[[task:${t.id}|${refName(t.title)}]]` : '';
    }
    const f = get("SELECT * FROM files WHERE id = ? AND kind = 'task'", [id]);
    const t = f && get('SELECT * FROM tasks WHERE id = ?', [f.ref_id]);
    return t && !t.confidential && canSeeTask(user, t) ? `[[file:${f.id}|${refName(f.name)}]]` : '';
  });
}
const stripRefs = (text) => String(text || '').replace(/\[\[(?:task|file|cloud):\d+(?:@\d+)?\|([^\]]*)\]\]/g, (a, n) => `#${n}`);
const nextPos = (status) => (get('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM tasks WHERE status = ?', [status]).p);
const otherDept = (d) => (d === 'technik' ? 'administrativa' : 'technik');

function statusPatch(t, status, user) {
  const p = { status, position: nextPos(status) };
  p.done_at = status === 'done' ? now() : null;
  if (status === 'waiting') {
    p.waiting_since = now();
    if (!t.holder_dept || t.holder_dept === user.dept) {
      p.holder_dept = t.owner_dept && t.owner_dept !== user.dept ? t.owner_dept : otherDept(user.dept);
    }
  } else {
    p.waiting_since = null;
  }
  return p;
}
function applyTask(id, patch) {
  const keys = Object.keys(patch);
  if (!keys.length) return;
  run(`UPDATE tasks SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, [...keys.map((k) => patch[k]), now(), id]);
}

function saveFile(kind, refId, f, user) {
  if (!f?.name || !f?.data) throw new Error('Chýba súbor.');
  const buf = Buffer.from(String(f.data).split(',').pop(), 'base64');
  if (buf.length > 14 * 1024 * 1024) throw new Error('Súbor je väčší ako 14 MB.');
  const stored = crypto.randomBytes(16).toString('hex');
  fs.writeFileSync(path.join(FILES_DIR, stored), buf);
  const r = run('INSERT INTO files (kind, ref_id, name, mime, size, stored, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?)', [
    kind, refId, String(f.name).slice(0, 200), f.mime || 'application/octet-stream', buf.length, stored, user.id, now(),
  ]);
  return get('SELECT * FROM files WHERE id = ?', [r.id]);
}

// ───────── osobný cloud: kvóty ─────────
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB) || 500;
const defaultQuotaMb = () => num(getSetting('default_quota_mb'), 2048);
const quotaMbOf = (row) => (row.quota_mb == null ? defaultQuotaMb() : row.quota_mb);
const usedBytes = (uid) => get('SELECT COALESCE(SUM(v.size), 0) AS s FROM cloud_versions v JOIN cloud_files f ON f.id = v.file_id WHERE f.user_id = ?', [uid]).s;
const cleanName = (s) => String(s || 'súbor').replace(/[\\/\u0000-\u001f<>:"|?*]/g, '_').trim().slice(0, 200) || 'súbor';
const cleanFolder = (s) => String(s || '').replace(/[\\/\u0000-\u001f<>:"|?*]/g, '_').trim().slice(0, 60);

function pollOf(messageId) {
  const p = get('SELECT * FROM polls WHERE message_id = ?', [messageId]);
  if (!p) return null;
  const votes = all('SELECT option_id, user_id FROM poll_votes WHERE poll_id = ? ORDER BY created_at', [p.id]);
  return {
    id: p.id, question: p.question, multi: !!p.multi, closed: !!p.closed, created_by: p.created_by,
    options: all('SELECT id, text FROM poll_options WHERE poll_id = ? ORDER BY position, id', [p.id]).map((o) => ({ ...o, votes: votes.filter((v) => v.option_id === o.id).map((v) => v.user_id) })),
  };
}
const REACTIONS = ['👍', '❤️'];
const reactionsOf = (id) => all('SELECT user_id, emoji FROM message_reactions WHERE message_id = ? ORDER BY created_at', [id]);

function expandAttachments(rows) {
  return rows.map((m) => {
    const ids = jp(m.attachments, []);
    const files = ids.map((id) => {
      const f = get('SELECT id, name, mime, size, created_at FROM cloud_files WHERE id = ?', [id]);
      return f || { id, name: 'Súbor bol zmazaný', mime: '', size: 0, deleted: true };
    });
    const { attachments, audio_file, audio_mime, audio_peaks, transcript_state, transcript_err, transcript_started, body_orig, ...rest } = m;
    if (body_orig) { rest.corrected = true; rest.orig = body_orig; }
    if (m.audio_secs != null) rest.voice = { secs: m.audio_secs, expired: !audio_file, transcript: m.transcript || '', state: m.transcript_state || 'none', err: m.transcript_err || '', peaks: jp(m.audio_peaks, []) };
    let reply = null;
    if (m.reply_to && !m.deleted) {
      const r = get('SELECT id, user_id, body, attachments, deleted, audio_secs FROM messages WHERE id = ? AND channel_id = ?', [m.reply_to, m.channel_id]);
      if (r) reply = { id: r.id, user_id: r.user_id, deleted: !!r.deleted, body: r.deleted ? '' : r.body.slice(0, 140), files: r.deleted ? 0 : jp(r.attachments, []).length, voice: !r.deleted && r.audio_secs != null, poll: !r.deleted && !!get('SELECT 1 AS x FROM polls WHERE message_id = ?', [r.id]) };
    }
    return { ...rest, files, reply, reactions: reactionsOf(m.id), poll: pollOf(m.id) };
  });
}

const docVisible = (u, d) => isAdmin(u) || d.visibility === 'all' || d.visibility === u.dept || u.perms.documents;

// ───────────────────────── verejné ─────────────────────────
app.get('/api/health', (req, res) => res.json({ ok: true }));

const attempts = new Map();
app.post('/api/login', (req, res) => {
  const key = req.ip;
  const a = attempts.get(key) || { n: 0, t: Date.now() };
  if (Date.now() - a.t > 10 * 60 * 1000) { a.n = 0; a.t = Date.now(); }
  if (a.n >= 10) return bad(res, 'Príliš veľa pokusov. Skúste to o niekoľko minút.', 429);
  const r = login(req.body.username, req.body.password);
  if (!r) { a.n++; attempts.set(key, a); return bad(res, 'Nesprávne meno alebo heslo.', 401); }
  attempts.delete(key);
  res.cookie(COOKIE, r.token, {
    httpOnly: true, sameSite: 'lax', secure: process.env.COOKIE_SECURE === '1' || !!process.env.RAILWAY_ENVIRONMENT, maxAge: 14 * 24 * 3600 * 1000,
  });
  logActivity(r.user, 'Prihlásenie');
  res.json({ user: r.user });
});
app.post('/api/logout', (req, res) => { res.clearCookie(COOKIE); res.json({ ok: true }); });

app.use('/api', authMiddleware);

// ───────────────────────── ja / používatelia ─────────────────────────
const teamOut = (r) => {
  const u = publicUser(r);
  return { id: u.id, name: u.name, username: u.username, role: u.role, dept: u.dept, title: u.title, phone: u.phone, email: u.email, active: u.active };
};

app.get('/api/bootstrap', (req, res) => {
  res.json({
    me: req.user,
    team: all('SELECT * FROM users ORDER BY name').map(teamOut),
    depts: DEPTS,
    permissionLabels: PERMISSIONS,
    techUrl: req.user.perms.techApp ? TECH_URL : null,
    configUrl: req.user.perms.configApp ? CONFIG_URL : null,
  });
});

app.patch('/api/me', (req, res) => {
  const { name, phone, email } = req.body;
  run('UPDATE users SET name = COALESCE(?, name), phone = ?, email = ? WHERE id = ?', [name?.trim() || null, phone || null, email || null, req.user.id]);
  res.json({ me: publicUser(get('SELECT * FROM users WHERE id = ?', [req.user.id])) });
});
app.get('/api/me/writing', (req, res) => res.json({ autocorrect: !!get('SELECT autocorrect FROM users WHERE id = ?', [req.user.id])?.autocorrect, available: !!llmChat() }));
app.put('/api/me/writing', (req, res) => {
  run('UPDATE users SET autocorrect = ? WHERE id = ?', [req.body.autocorrect ? 1 : 0, req.user.id]);
  res.json({ autocorrect: !!req.body.autocorrect, available: !!llmChat() });
});

app.post('/api/me/password', (req, res) => {
  const { current, next } = req.body;
  const row = get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  if (!login(row.username, current)) return bad(res, 'Súčasné heslo nie je správne.');
  if (String(next || '').length < 8) return bad(res, 'Nové heslo musí mať aspoň 8 znakov.');
  run('UPDATE users SET password_hash = ? WHERE id = ?', [hashPassword(next), req.user.id]);
  logActivity(req.user, 'Zmena hesla');
  res.clearCookie(COOKIE);
  res.json({ ok: true });
});

app.get('/api/users', need('manageUsers'), (req, res) => {
  const rows = all('SELECT * FROM users ORDER BY active DESC, name');
  res.json({
    users: rows.map((r) => ({ ...publicUser(r), quotaMb: quotaMbOf(r), quotaCustom: r.quota_mb != null, usedBytes: usedBytes(r.id) })),
    defaultQuotaMb: defaultQuotaMb(), totalBytes: get('SELECT COALESCE(SUM(size), 0) AS s FROM cloud_versions').s,
  });
});
app.post('/api/users', need('manageUsers'), (req, res) => {
  const b = req.body;
  const role = b.role || 'member';
  if (!['admin', 'member'].includes(role)) return bad(res, 'Neplatná rola.');
  if (role === 'admin' && req.user.role !== 'superadmin') return bad(res, 'Administrátorov môže vytvárať len servisný admin.', 403);
  if (!/^[a-z0-9._-]{3,30}$/i.test(b.username || '')) return bad(res, 'Používateľské meno: 3–30 znakov (písmená, čísla, bodka, pomlčka).');
  if (String(b.password || '').length < 8) return bad(res, 'Heslo musí mať aspoň 8 znakov.');
  if (!b.name?.trim()) return bad(res, 'Zadajte meno.');
  if (!DEPT_KEYS.includes(b.dept)) return bad(res, 'Vyberte oddelenie.');
  if (get('SELECT id FROM users WHERE LOWER(username) = LOWER(?)', [b.username])) return bad(res, 'Toto používateľské meno už existuje.');
  const r = run(
    'INSERT INTO users (username, name, password_hash, role, dept, title, phone, email, perms, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    [b.username.trim(), b.name.trim(), hashPassword(b.password), role, b.dept, b.title || null, b.phone || null, b.email || null, JSON.stringify(b.perms || {}), req.user.id, now()],
  );
  logActivity(req.user, 'Nový používateľ', `${b.username} (${role}, ${b.dept})`);
  res.json({ user: publicUser(get('SELECT * FROM users WHERE id = ?', [r.id])) });
});
app.patch('/api/users/:id', need('manageUsers'), (req, res) => {
  const row = get('SELECT * FROM users WHERE id = ?', [req.params.id]);
  if (!row) return bad(res, 'Používateľ neexistuje.', 404);
  const b = req.body;
  const self = row.id === req.user.id;
  if (row.role === 'superadmin' && !self) return bad(res, 'Servisného admina nemôže meniť nikto iný.', 403);
  if (row.role === 'admin' && req.user.role !== 'superadmin' && !self) return bad(res, 'Administrátora môže meniť len servisný admin.', 403);
  const sets = {};
  for (const k of ['name', 'title', 'phone', 'email']) if (k in b) sets[k] = b[k] || null;
  if (b.name !== undefined && !String(b.name).trim()) return bad(res, 'Zadajte meno.');
  if (b.dept && row.role !== 'superadmin') { if (!DEPT_KEYS.includes(b.dept)) return bad(res, 'Neplatné oddelenie.'); sets.dept = b.dept; }
  if ('active' in b && !self) sets.active = b.active ? 1 : 0;
  if (b.role && row.role !== 'superadmin' && b.role !== row.role) {
    if (req.user.role !== 'superadmin') return bad(res, 'Rolu môže meniť len servisný admin.', 403);
    if (!['admin', 'member'].includes(b.role)) return bad(res, 'Neplatná rola.');
    sets.role = b.role;
  }
  if (b.perms && row.role !== 'superadmin') sets.perms = JSON.stringify(b.perms);
  if ('quota_gb' in b) {
    if (req.user.role !== 'superadmin') return bad(res, 'Limit cloudu môže meniť len servisný admin.', 403);
    if (b.quota_gb === '' || b.quota_gb === null) sets.quota_mb = null;
    else { const g = num(b.quota_gb, -1); if (!(g >= 0 && g <= 100000)) return bad(res, 'Zadajte limit v GB.'); sets.quota_mb = Math.round(g * 1024); }
  }
  if (b.password) {
    if (String(b.password).length < 8) return bad(res, 'Heslo musí mať aspoň 8 znakov.');
    sets.password_hash = hashPassword(b.password);
  }
  const keys = Object.keys(sets);
  if (keys.length) run(`UPDATE users SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => sets[k]), row.id]);
  logActivity(req.user, 'Úprava používateľa', `${row.username}: ${keys.filter((k) => k !== 'password_hash').join(', ')}${sets.password_hash ? ' + heslo' : ''}`);
  res.json({ user: publicUser(get('SELECT * FROM users WHERE id = ?', [row.id])) });
});
app.get('/api/defaults', need('manageUsers'), (req, res) => {
  const out = {};
  for (const r of ['admin', 'member']) for (const d of DEPT_KEYS) out[`${r}:${d}`] = defaultPerms(r, d);
  res.json(out);
});

// ───────────────────────── úlohy (kanban) ─────────────────────────
app.get('/api/tasks', (req, res) => {
  const rows = all(`${TASK_SQL} WHERE (t.status != 'done' OR t.done_at > date('now', '-45 day')) ORDER BY t.position`)
    .filter((t) => canSeeTask(req.user, t)).map(taskOut);
  res.json({ tasks: rows });
});

app.post('/api/tasks', (req, res) => {
  const b = req.body;
  if (!b.title?.trim()) return bad(res, 'Zadajte názov úlohy.');
  const status = STATUSES.includes(b.status) ? b.status : 'new';
  const holder = DEPT_KEYS.includes(b.holder_dept) ? b.holder_dept : null;
  const r = run(
    `INSERT INTO tasks (title, description, status, priority, owner_dept, holder_dept, assignee_id, creator_id, due, estimate_h, labels, checklist, confidential, position, waiting_since, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [b.title.trim(), b.description || null, status, PRIORITIES.includes(b.priority) ? b.priority : 'normal',
      req.user.dept, holder || req.user.dept, b.assignee_id || null, req.user.id, b.due || null, b.estimate_h ? num(b.estimate_h) : null,
      JSON.stringify(b.labels || []), JSON.stringify(b.checklist || []), b.confidential ? 1 : 0, nextPos(status),
      status === 'waiting' ? now() : null, now(), now()],
  );
  if (b.assignee_id) notify([b.assignee_id], `Dostali ste úlohu: ${b.title.trim()}`, `#/board?task=${r.id}`, null, req.user.id);
  if (holder && holder !== req.user.dept) notify(deptUserIds(holder), `${req.user.name} vám poslal úlohu: ${b.title.trim()}`, `#/board?task=${r.id}`, null, req.user.id);
  logActivity(req.user, 'Nová úloha', b.title);
  res.json({ task: taskOut(get(`${TASK_SQL} WHERE t.id = ?`, [r.id])) });
});

app.post('/api/tasks/reorder', (req, res) => {
  const { status, ids } = req.body;
  if (!STATUSES.includes(status) || !Array.isArray(ids)) return bad(res, 'Neplatné dáta.');
  tx(() => {
    ids.forEach((id, i) => {
      const t = get('SELECT * FROM tasks WHERE id = ?', [id]);
      if (!t || !canSeeTask(req.user, t)) return;
      if (t.status !== status) {
        const p = statusPatch(t, status, req.user);
        p.position = i;
        applyTask(id, p);
        logActivity(req.user, 'Presun úlohy', `${t.title} → ${status}`);
        if (status === 'waiting' && (p.holder_dept || t.holder_dept)) {
          notify(deptUserIds(p.holder_dept || t.holder_dept), `Úloha čaká na vás: ${t.title}`, `#/board?task=${id}`, null, req.user.id);
        }
        if (status === 'done') notify([t.creator_id], `Úloha je hotová: ${t.title}`, `#/board?task=${id}`, null, req.user.id);
      } else {
        run('UPDATE tasks SET position = ? WHERE id = ?', [i, id]);
      }
    });
  });
  res.json({ ok: true });
});

app.get('/api/tasks/:id', (req, res) => {
  const t = get(`${TASK_SQL} WHERE t.id = ?`, [req.params.id]);
  if (!t || !canSeeTask(req.user, t)) return bad(res, 'Úloha neexistuje.', 404);
  markSeen(req.user.id, `#/board?task=${t.id}`);
  res.json({
    task: taskOut(t),
    comments: all('SELECT * FROM comments WHERE task_id = ? ORDER BY id', [t.id]),
    files: all("SELECT id, name, mime, size, uploaded_by, created_at, (SELECT COUNT(*) FROM file_comments c WHERE c.file_id = files.id) AS ncomments FROM files WHERE kind = 'task' AND ref_id = ? ORDER BY id", [t.id]),
    worklogs: all('SELECT * FROM worklogs WHERE task_id = ? ORDER BY day DESC, id DESC', [t.id])
      .filter((w) => req.user.perms.hoursAll || w.user_id === req.user.id),
  });
});

app.patch('/api/tasks/:id', (req, res) => {
  const t = get('SELECT * FROM tasks WHERE id = ?', [req.params.id]);
  if (!t || !canSeeTask(req.user, t)) return bad(res, 'Úloha neexistuje.', 404);
  const b = req.body;
  const p = {};
  if ('title' in b) { if (!String(b.title).trim()) return bad(res, 'Zadajte názov úlohy.'); p.title = String(b.title).trim(); }
  if ('description' in b) p.description = b.description || null;
  if ('priority' in b && PRIORITIES.includes(b.priority)) p.priority = b.priority;
  if ('assignee_id' in b) p.assignee_id = b.assignee_id || null;
  if ('due' in b) p.due = b.due || null;
  if ('estimate_h' in b) p.estimate_h = b.estimate_h ? num(b.estimate_h) : null;
  if ('labels' in b) p.labels = JSON.stringify(b.labels || []);
  if ('checklist' in b) p.checklist = JSON.stringify(b.checklist || []);
  if ('confidential' in b) p.confidential = b.confidential ? 1 : 0;
  if ('holder_dept' in b && DEPT_KEYS.includes(b.holder_dept)) p.holder_dept = b.holder_dept;
  if (b.status && STATUSES.includes(b.status) && b.status !== t.status) Object.assign(p, statusPatch(t, b.status, req.user), p.holder_dept !== undefined ? { holder_dept: p.holder_dept } : {});
  applyTask(t.id, p);
  if (p.assignee_id && p.assignee_id !== t.assignee_id) notify([p.assignee_id], `Dostali ste úlohu: ${p.title || t.title}`, `#/board?task=${t.id}`, null, req.user.id);
  if (p.status === 'waiting') notify(deptUserIds(p.holder_dept || t.holder_dept), `Úloha čaká na vás: ${t.title}`, `#/board?task=${t.id}`, null, req.user.id);
  if (p.status === 'done') notify([t.creator_id, t.assignee_id], `Úloha je hotová: ${t.title}`, `#/board?task=${t.id}`, null, req.user.id);
  logActivity(req.user, 'Úprava úlohy', `${t.title}: ${Object.keys(p).join(', ')}`);
  res.json({ task: taskOut(get(`${TASK_SQL} WHERE t.id = ?`, [t.id])) });
});

app.post('/api/tasks/:id/handoff', (req, res) => {
  const t = get('SELECT * FROM tasks WHERE id = ?', [req.params.id]);
  if (!t || !canSeeTask(req.user, t)) return bad(res, 'Úloha neexistuje.', 404);
  const { dept, note } = req.body;
  if (!DEPT_KEYS.includes(dept)) return bad(res, 'Vyberte oddelenie.');
  applyTask(t.id, { status: 'waiting', holder_dept: dept, waiting_since: now(), position: nextPos('waiting'), done_at: null });
  if (note?.trim()) run('INSERT INTO comments (task_id, user_id, body, created_at) VALUES (?,?,?,?)', [t.id, req.user.id, note.trim(), now()]);
  notify(deptUserIds(dept), `${req.user.name} čaká na vás: ${t.title}`, `#/board?task=${t.id}`, null, req.user.id);
  logActivity(req.user, 'Odovzdanie úlohy', `${t.title} → ${DEPTS[dept]}`);
  res.json({ ok: true });
});

app.delete('/api/tasks/:id', (req, res) => {
  const t = get('SELECT * FROM tasks WHERE id = ?', [req.params.id]);
  if (!t) return bad(res, 'Úloha neexistuje.', 404);
  if (!isAdmin(req.user) && t.creator_id !== req.user.id) return bad(res, 'Úlohu môže zmazať jej autor alebo administrátor.', 403);
  tx(() => {
    for (const f of all("SELECT * FROM files WHERE kind = 'task' AND ref_id = ?", [t.id])) { fs.rmSync(path.join(FILES_DIR, f.stored), { force: true }); }
    run("DELETE FROM file_comments WHERE file_id IN (SELECT id FROM files WHERE kind = 'task' AND ref_id = ?)", [t.id]);
    run("DELETE FROM files WHERE kind = 'task' AND ref_id = ?", [t.id]);
    run('DELETE FROM comments WHERE task_id = ?', [t.id]);
    run('UPDATE worklogs SET task_id = NULL WHERE task_id = ?', [t.id]);
    run('DELETE FROM tasks WHERE id = ?', [t.id]);
  });
  logActivity(req.user, 'Zmazaná úloha', t.title);
  res.json({ ok: true });
});

app.post('/api/tasks/:id/comments', (req, res) => {
  const t = get('SELECT * FROM tasks WHERE id = ?', [req.params.id]);
  if (!t || !canSeeTask(req.user, t)) return bad(res, 'Úloha neexistuje.', 404);
  const body = String(req.body.body || '').trim();
  if (!body) return bad(res, 'Napíšte komentár.');
  const r = run('INSERT INTO comments (task_id, user_id, body, created_at) VALUES (?,?,?,?)', [t.id, req.user.id, body, now()]);
  const ment = mentions(body);
  notify(ment, `${req.user.name} vás spomenul pri úlohe „${clip(t.title, 40)}“: ${clip(body, 70)}`, `#/board?task=${t.id}`, null, req.user.id);
  notify([t.creator_id, t.assignee_id].filter((x) => !ment.includes(x)), `${req.user.name} pri úlohe „${clip(t.title, 40)}“: ${clip(body, 70)}`, `#/board?task=${t.id}`, null, req.user.id);
  applyTask(t.id, {});
  res.json({ comment: get('SELECT * FROM comments WHERE id = ?', [r.id]) });
});

app.post('/api/tasks/:id/files', (req, res) => {
  const t = get('SELECT * FROM tasks WHERE id = ?', [req.params.id]);
  if (!t || !canSeeTask(req.user, t)) return bad(res, 'Úloha neexistuje.', 404);
  try {
    const f = saveFile('task', t.id, req.body, req.user);
    res.json({ file: { id: f.id, name: f.name, mime: f.mime, size: f.size, uploaded_by: f.uploaded_by, created_at: f.created_at } });
  } catch (e) { bad(res, e.message); }
});

// ───────────────────────── osobný cloud ─────────────────────────
const cloudInfo = (uid) => {
  const row = get('SELECT * FROM users WHERE id = ?', [uid]);
  return { quota: quotaMbOf(row) * 1048576, used: usedBytes(uid), maxFile: MAX_UPLOAD_MB * 1048576 };
};
app.get('/api/cloud', (req, res) => {
  res.json({ ...cloudInfo(req.user.id), files: all('SELECT id, name, mime, size, folder, created_at, (SELECT COUNT(*) FROM cloud_editors e WHERE e.file_id = cloud_files.id) AS shared, (SELECT MAX(n) FROM cloud_versions v WHERE v.file_id = cloud_files.id) AS ver FROM cloud_files WHERE user_id = ? ORDER BY id DESC', [req.user.id]),
    shared: all('SELECT f.id, f.name, f.mime, f.size, f.created_at, u.name AS owner_name, (SELECT MAX(n) FROM cloud_versions v WHERE v.file_id = f.id) AS ver FROM cloud_files f JOIN cloud_editors e ON e.file_id = f.id JOIN users u ON u.id = f.user_id WHERE e.user_id = ? ORDER BY f.id DESC', [req.user.id]) });
});
app.post('/api/cloud/upload', async (req, res) => {
  const name = cleanName(req.query.name);
  const folder = cleanFolder(req.query.folder);
  const info = cloudInfo(req.user.id);
  const declared = Number(req.headers['content-length'] || 0);
  const free = info.quota - info.used;
  const limit = Math.min(free, info.maxFile);
  if (declared > limit) {
    res.setHeader('Connection', 'close');
    return bad(res, declared > info.maxFile ? `Súbor je väčší ako ${MAX_UPLOAD_MB} MB.` : 'V cloude nemáte dosť miesta. Zmažte niečo alebo požiadajte servisného admina o väčší limit.', 413);
  }
  const stored = crypto.randomBytes(16).toString('hex');
  const dest = path.join(FILES_DIR, stored);
  let size = 0;
  const counter = new Transform({
    transform(chunk, enc, cb) {
      size += chunk.length;
      if (size > limit) return cb(new Error('LIMIT'));
      cb(null, chunk);
    },
  });
  try {
    await pipeline(req, counter, fs.createWriteStream(dest));
  } catch (e) {
    fs.rmSync(dest, { force: true });
    return bad(res, e.message === 'LIMIT' ? 'V cloude nemáte dosť miesta alebo je súbor príliš veľký.' : 'Nahrávanie sa prerušilo. Skúste to znova.', 413);
  }
  if (size === 0) { fs.rmSync(dest, { force: true }); return bad(res, 'Súbor je prázdny.'); }
  let mime = String(req.headers['x-file-type'] || 'application/octet-stream').slice(0, 100);
  if (mime === 'application/octet-stream') {
    const ext = path.extname(name).slice(1).toLowerCase();
    mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf' }[ext] || mime;
  }
  const r = tx(() => {
    const fid = run('INSERT INTO cloud_files (user_id, name, mime, size, stored, folder, created_at) VALUES (?,?,?,?,?,?,?)', [req.user.id, name, mime, size, stored, folder, now()]).id;
    run('INSERT INTO cloud_versions (file_id, n, stored, size, mime, note, user_id, created_at) VALUES (?,?,?,?,?,?,?,?)', [fid, 1, stored, size, mime, 'Nahraté', req.user.id, now()]);
    return { id: fid };
  });
  res.json({ file: get('SELECT id, name, mime, size, folder, created_at FROM cloud_files WHERE id = ?', [r.id]), ...cloudInfo(req.user.id) });
});
function canOpenCloudFile(u, f) {
  if (f.user_id === u.id || u.role === 'superadmin') return true;
  if (get('SELECT 1 AS x FROM cloud_editors WHERE file_id = ? AND user_id = ?', [f.id, u.id])) return true;
  for (const m of all("SELECT channel_id FROM messages WHERE deleted = 0 AND (body LIKE ? OR body LIKE ?)", [`%[[cloud:${f.id}|%`, `%[[cloud:${f.id}@%`])) {
    const c = get('SELECT * FROM channels WHERE id = ?', [m.channel_id]);
    if (c && channelVisible(u, c)) return true;
  }
  for (const m of all('SELECT m.channel_id FROM messages m, json_each(m.attachments) j WHERE j.value = ?', [f.id])) {
    const c = get('SELECT * FROM channels WHERE id = ?', [m.channel_id]);
    if (c && channelVisible(u, c)) return true;
  }
  return false;
}
app.get('/api/cloud/files/:id', (req, res) => {
  const f = get('SELECT * FROM cloud_files WHERE id = ?', [req.params.id]);
  if (!f || !canOpenCloudFile(req.user, f)) return bad(res, 'Súbor neexistuje alebo k nemu nemáte prístup.', 404);
  const inline = /^(image\/(png|jpe?g|gif|webp)|application\/pdf)$/.test(f.mime || '');
  res.setHeader('Content-Type', f.mime || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `${inline && req.query.download !== '1' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  const ver = req.query.v ? get('SELECT * FROM cloud_versions WHERE file_id = ? AND n = ?', [f.id, Number(req.query.v)]) : null;
  if (ver) res.setHeader('Content-Type', ver.mime || f.mime || 'application/octet-stream');
  res.sendFile(path.join(FILES_DIR, ver ? ver.stored : f.stored));
});
app.patch('/api/cloud/files/:id', (req, res) => {
  const f = get('SELECT * FROM cloud_files WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!f) return bad(res, 'Súbor neexistuje.', 404);
  const name = 'name' in req.body ? cleanName(req.body.name) : f.name;
  const folder = 'folder' in req.body ? cleanFolder(req.body.folder) : f.folder;
  run('UPDATE cloud_files SET name = ?, folder = ? WHERE id = ?', [name, folder, f.id]);
  res.json({ ok: true });
});
app.delete('/api/cloud/files/:id', (req, res) => {
  const f = get('SELECT * FROM cloud_files WHERE id = ?', [req.params.id]);
  if (!f || (f.user_id !== req.user.id && req.user.role !== 'superadmin')) return bad(res, 'Súbor neexistuje.', 404);
  fs.rmSync(path.join(FILES_DIR, f.stored), { force: true });
  deleteCloudVersions(f.id);
  run('DELETE FROM cloud_files WHERE id = ?', [f.id]);
  logActivity(req.user, 'Zmazaný súbor z cloudu', f.name);
  res.json({ ok: true, ...cloudInfo(req.user.id) });
});
app.put('/api/cloud/default-quota', (req, res) => {
  if (req.user.role !== 'superadmin') return bad(res, 'Limit môže meniť len servisný admin.', 403);
  const gb = num(req.body.gb, -1);
  if (!(gb >= 0 && gb <= 100000)) return bad(res, 'Zadajte limit v GB.');
  setSetting('default_quota_mb', String(Math.round(gb * 1024)));
  logActivity(req.user, 'Predvolený limit cloudu', `${gb} GB`);
  res.json({ ok: true });
});

mountCloudFiles(app, { bad, cleanName, cleanFolder, cloudInfo, canOpenCloudFile });

// ───────── hľadanie odkazov do chatu (úlohy a ich prílohy) ─────────
app.get('/api/refs', (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const like = `%${q.replace(/[%_\\]/g, '')}%`;
  const tasks = all("SELECT id, title, status FROM tasks WHERE confidential = 0 AND LOWER(title) LIKE ? ORDER BY (status = 'done'), updated_at DESC LIMIT 6", [like]);
  const files = all("SELECT f.id, f.name, f.ref_id AS task_id, t.title AS task_title FROM files f JOIN tasks t ON t.id = f.ref_id WHERE f.kind = 'task' AND t.confidential = 0 AND LOWER(f.name) LIKE ? ORDER BY f.id DESC LIMIT 6", [like]);
  const cloud = all(`SELECT f.id, f.name, f.user_id, (SELECT MAX(n) FROM cloud_versions v WHERE v.file_id = f.id) AS n FROM cloud_files f
    WHERE LOWER(f.name) LIKE ? AND (f.user_id = ? OR f.id IN (SELECT file_id FROM cloud_editors WHERE user_id = ?)) ORDER BY f.id DESC LIMIT 6`, [like, req.user.id, req.user.id]);
  res.json({ tasks, files, cloud });
});

// ───────────────────────── súbory ─────────────────────────
app.get('/api/files/:id', (req, res) => {
  const f = get('SELECT * FROM files WHERE id = ?', [req.params.id]);
  if (!f) return bad(res, 'Súbor neexistuje.', 404);
  let ok = false;
  if (f.kind === 'task') { const t = get('SELECT * FROM tasks WHERE id = ?', [f.ref_id]); ok = !!t && canSeeTask(req.user, t); }
  else if (f.kind === 'document') { const d = get('SELECT * FROM documents WHERE id = ?', [f.ref_id]); ok = !!d && docVisible(req.user, d); }
  else if (f.kind === 'finance') ok = req.user.perms.finance;
  else if (f.kind === 'person') ok = req.user.perms.people;
  if (!ok) return bad(res, 'Nemáte prístup k tomuto súboru.', 403);
  const inline = /^(image\/(png|jpe?g|gif|webp)|application\/pdf)$/.test(f.mime || '');
  res.setHeader('Content-Type', f.mime || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  res.sendFile(path.join(FILES_DIR, f.stored));
});
// ───────── vlákno (diskusia) k prílohe úlohy ─────────
function threadFile(req, res) {
  const f = get("SELECT * FROM files WHERE id = ? AND kind = 'task'", [req.params.id]);
  const t = f && get('SELECT * FROM tasks WHERE id = ?', [f.ref_id]);
  if (!f || !t || !canSeeTask(req.user, t)) { bad(res, 'Súbor neexistuje alebo k nemu nemáte prístup.', 404); return null; }
  return { f, t };
}
const threadOut = (f, t) => ({
  file: { id: f.id, name: f.name, mime: f.mime, size: f.size, uploaded_by: f.uploaded_by, created_at: f.created_at },
  task: { id: t.id, title: t.title },
  comments: all('SELECT id, user_id, body, created_at FROM file_comments WHERE file_id = ? ORDER BY id', [f.id]),
});
app.get('/api/files/:id/thread', (req, res) => {
  const x = threadFile(req, res); if (!x) return;
  markSeen(req.user.id, `#/board?task=${x.t.id}&file=${x.f.id}`);
  res.json(threadOut(x.f, x.t));
});
app.post('/api/files/:id/thread', (req, res) => {
  const x = threadFile(req, res); if (!x) return;
  const body = String(req.body.body || '').trim().slice(0, 2000);
  if (!body) return bad(res, 'Napíšte správu.');
  const { f, t } = x;
  run('INSERT INTO file_comments (file_id, user_id, body, created_at) VALUES (?,?,?,?)', [f.id, req.user.id, body, now()]);
  const canSee = (id) => { const u = get('SELECT * FROM users WHERE id = ? AND active = 1', [id]); return !!u && canSeeTask(publicUser(u), t); };
  const link = `#/board?task=${t.id}&file=${f.id}`;
  const ment = mentions(body).filter(canSee);
  notify(ment, `${req.user.name} vás spomenul k súboru „${clip(f.name, 40)}“: ${clip(body, 70)}`, link, null, req.user.id);
  const others = [f.uploaded_by, ...all('SELECT DISTINCT user_id FROM file_comments WHERE file_id = ?', [f.id]).map((r) => r.user_id)]
    .filter((id) => id && !ment.includes(id) && canSee(id));
  notify(others, `${req.user.name} k súboru „${clip(f.name, 40)}“: ${clip(body, 70)}`, link, null, req.user.id);
  res.json(threadOut(f, t));
});
app.delete('/api/files/:id', (req, res) => {
  const f = get('SELECT * FROM files WHERE id = ?', [req.params.id]);
  if (!f) return bad(res, 'Súbor neexistuje.', 404);
  const allowed = isAdmin(req.user) || f.uploaded_by === req.user.id || (f.kind === 'document' && req.user.perms.documents)
    || (f.kind === 'finance' && req.user.perms.financeEdit) || (f.kind === 'person' && req.user.perms.peopleEdit);
  if (!allowed) return bad(res, 'Súbor môže zmazať ten, kto ho nahral, alebo administrátor.', 403);
  fs.rmSync(path.join(FILES_DIR, f.stored), { force: true });
  run('DELETE FROM file_comments WHERE file_id = ?', [f.id]);
  run('DELETE FROM files WHERE id = ?', [f.id]);
  res.json({ ok: true });
});

// ───────────────────────── odpracované hodiny ─────────────────────────
app.get('/api/worklogs', (req, res) => {
  const from = req.query.from || '0000-00-00';
  const to = req.query.to || '9999-99-99';
  let rows = all(
    `SELECT w.*, u.name AS user_name, u.dept AS user_dept, t.title AS task_title, t.labels AS task_labels
     FROM worklogs w JOIN users u ON u.id = w.user_id LEFT JOIN tasks t ON t.id = w.task_id
     WHERE w.day >= ? AND w.day <= ? ORDER BY w.day DESC, w.id DESC`, [from, to],
  );
  if (!req.user.perms.hoursAll) rows = rows.filter((r) => r.user_id === req.user.id);
  res.json({ worklogs: rows.map((r) => ({ ...r, task_labels: jp(r.task_labels, []) })) });
});
app.post('/api/worklogs', (req, res) => {
  const b = req.body;
  const hours = num(b.hours, NaN);
  if (!(hours > 0 && hours <= 24)) return bad(res, 'Hodiny musia byť číslo od 0 do 24.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.day || '')) return bad(res, 'Zadajte dátum.');
  const uid = b.user_id && req.user.perms.hoursAll ? b.user_id : req.user.id;
  if (b.task_id) { const t = get('SELECT * FROM tasks WHERE id = ?', [b.task_id]); if (!t || !canSeeTask(req.user, t)) return bad(res, 'Úloha neexistuje.', 404); }
  const r = run('INSERT INTO worklogs (user_id, task_id, day, hours, note, created_at) VALUES (?,?,?,?,?,?)', [uid, b.task_id || null, b.day, hours, b.note || null, now()]);
  res.json({ id: r.id });
});
app.delete('/api/worklogs/:id', (req, res) => {
  const w = get('SELECT * FROM worklogs WHERE id = ?', [req.params.id]);
  if (!w) return bad(res, 'Záznam neexistuje.', 404);
  if (w.user_id !== req.user.id && !req.user.perms.hoursAll) return bad(res, 'Cudzí záznam nemôžete zmazať.', 403);
  run('DELETE FROM worklogs WHERE id = ?', [w.id]);
  res.json({ ok: true });
});

// ───────────────────────── kalendár ─────────────────────────
const EVENT_TYPES = ['vacation', 'sick', 'training', 'trip', 'interview', 'meeting', 'deadline', 'other'];
app.get('/api/events', (req, res) => {
  markSeen(req.user.id, '#/calendar');
  const from = req.query.from || '0000-00-00';
  const to = req.query.to || '9999-99-99';
  res.json({
    events: all('SELECT * FROM events WHERE substr(start, 1, 10) <= ? AND substr(COALESCE(end, start), 1, 10) >= ? ORDER BY start', [to, from]),
  });
});
function eventBody(b, res) {
  if (!b.title?.trim()) { bad(res, 'Zadajte názov udalosti.'); return null; }
  if (!/^\d{4}-\d{2}-\d{2}/.test(b.start || '')) { bad(res, 'Zadajte začiatok.'); return null; }
  if (b.end && b.end < b.start) { bad(res, 'Koniec nemôže byť pred začiatkom.'); return null; }
  return {
    title: b.title.trim(), type: EVENT_TYPES.includes(b.type) ? b.type : 'other', start: b.start, end: b.end || null,
    user_id: b.user_id || null, note: b.note || null,
  };
}
app.post('/api/events', (req, res) => {
  const e = eventBody(req.body, res); if (!e) return;
  const r = run('INSERT INTO events (title, type, start, end, user_id, note, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)',
    [e.title, e.type, e.start, e.end, e.user_id, e.note, req.user.id, now()]);
  if (e.user_id) notify([e.user_id], `Pribudla udalosť v kalendári: ${e.title} (${e.start.slice(0, 10)})`, '#/calendar', null, req.user.id);
  res.json({ id: r.id });
});
app.patch('/api/events/:id', (req, res) => {
  const ev = get('SELECT * FROM events WHERE id = ?', [req.params.id]);
  if (!ev) return bad(res, 'Udalosť neexistuje.', 404);
  if (ev.created_by !== req.user.id && !isAdmin(req.user) && !req.user.perms.approve) return bad(res, 'Udalosť môže upraviť jej autor alebo administrátor.', 403);
  const e = eventBody({ ...ev, ...req.body }, res); if (!e) return;
  run('UPDATE events SET title=?, type=?, start=?, end=?, user_id=?, note=? WHERE id=?', [e.title, e.type, e.start, e.end, e.user_id, e.note, ev.id]);
  res.json({ ok: true });
});
app.delete('/api/events/:id', (req, res) => {
  const ev = get('SELECT * FROM events WHERE id = ?', [req.params.id]);
  if (!ev) return bad(res, 'Udalosť neexistuje.', 404);
  if (ev.created_by !== req.user.id && !isAdmin(req.user) && !req.user.perms.approve) return bad(res, 'Udalosť môže zmazať jej autor alebo administrátor.', 403);
  run('DELETE FROM events WHERE id = ?', [ev.id]);
  res.json({ ok: true });
});

// ───────────────────────── chat ─────────────────────────
function channelVisible(u, c) {
  if (c.kind === 'dm') return !!get('SELECT 1 AS x FROM channel_members WHERE channel_id = ? AND user_id = ?', [c.id, u.id]);
  const depts = jp(c.depts, []);
  return isAdmin(u) || !depts.length || depts.includes(u.dept);
}
// Príjemcovia správy v kanáli (všetci okrem odosielateľa, ktorí kanál vidia).
function recipientsOf(c, senderId) {
  if (c.kind === 'dm') {
    return all('SELECT u.* FROM channel_members m JOIN users u ON u.id = m.user_id WHERE m.channel_id = ? AND u.id != ? AND u.active = 1', [c.id, senderId]);
  }
  return all('SELECT * FROM users WHERE active = 1 AND id != ?', [senderId]).filter((r) => channelVisible(publicUser(r), c));
}
function markDelivered(userId, channelId) {
  const max = get('SELECT COALESCE(MAX(id), 0) AS m FROM messages WHERE channel_id = ?', [channelId]).m;
  if (!max) return;
  run('INSERT INTO channel_reads (channel_id, user_id, last_read, last_delivered) VALUES (?,?,0,?) ON CONFLICT(channel_id, user_id) DO UPDATE SET last_delivered = MAX(last_delivered, excluded.last_delivered)', [channelId, userId, max]);
}
function receiptsOf(c, senderId) {
  return recipientsOf(c, senderId).map((r) => {
    const cr = get('SELECT last_read, last_delivered FROM channel_reads WHERE channel_id = ? AND user_id = ?', [c.id, r.id]) || { last_read: 0, last_delivered: 0 };
    return { id: r.id, read: cr.last_read, delivered: Math.max(cr.last_read, cr.last_delivered) };
  });
}

// Dôležitá správa: oznámenie v aplikácii + okamžitý e-mail a push.
function sendImportant(c, sender, msg) {
  const preview = (msg.body || 'Súbor').replace(/\s+/g, ' ').slice(0, 140);
  const where = c.kind === 'dm' ? 'priama správa' : `kanál ${c.name}`;
  const title = `Dôležité od ${sender.name}`;
  const link = `#/chat?ch=${c.id}&m=${msg.id}`;
  for (const r of recipientsOf(c, sender.id)) {
    let nid = null;
    const seen = isWatching(r.id, c.id);
    try {
      nid = run('INSERT INTO notifications (user_id, text, link, nkey, important, read, digested, created_at) VALUES (?,?,?,?,1,?,?,?)', [r.id, `Dôležité od ${sender.name} (${where}): ${preview}`, link, `imp:${msg.id}`, seen ? 1 : 0, seen ? 1 : 0, now()]).id;
    } catch { /* duplicita */ }
    if (seen) continue;
    sendImmediate(r, { title: `${title} (${where})`, text: preview, url: `${appUrl()}/${link}`, tag: `delure-important-${msg.id}`, important: true })
      .then((ok) => { if (ok && nid) run('UPDATE notifications SET digested = 1 WHERE id = ?', [nid]); })
      .catch((e) => console.error('[important]', e.message));
  }
}

app.get('/api/channels', (req, res) => {
  const out = [];
  for (const c of all('SELECT * FROM channels ORDER BY kind, id')) {
    if (!channelVisible(req.user, c)) continue;
    const last = get('SELECT m.*, u.name AS user_name FROM messages m JOIN users u ON u.id = m.user_id WHERE channel_id = ? ORDER BY m.id DESC LIMIT 1', [c.id]);
    const lr = get('SELECT last_read FROM channel_reads WHERE channel_id = ? AND user_id = ?', [c.id, req.user.id])?.last_read || 0;
    const unread = get('SELECT COUNT(*) AS n FROM messages WHERE channel_id = ? AND id > ? AND user_id != ?', [c.id, lr, req.user.id]).n;
    let name = c.name;
    let peer = null;
    if (c.kind === 'dm') {
      peer = get('SELECT user_id FROM channel_members WHERE channel_id = ? AND user_id != ?', [c.id, req.user.id])?.user_id;
      name = get('SELECT name FROM users WHERE id = ?', [peer])?.name || 'Priamy rozhovor';
    }
    out.push({ id: c.id, name, kind: c.kind, depts: jp(c.depts, []), peer, unread, last: last ? { body: last.deleted ? 'správa bola zmazaná' : stripRefs(last.body) || (last.audio_secs != null ? '🎙 Hlasová správa' : get('SELECT question FROM polls WHERE message_id = ?', [last.id]) ? `📊 ${get('SELECT question FROM polls WHERE message_id = ?', [last.id]).question}` : '📎 Súbor'), user_name: last.user_name, created_at: last.created_at } : null });
  }
  res.json({ channels: out });
});
app.post('/api/channels', need('manageUsers'), (req, res) => {
  if (!req.body.name?.trim()) return bad(res, 'Zadajte názov kanála.');
  const depts = (req.body.depts || []).filter((d) => DEPT_KEYS.includes(d));
  const r = run('INSERT INTO channels (name, kind, depts, created_at) VALUES (?,?,?,?)', [req.body.name.trim(), 'channel', JSON.stringify(depts), now()]);
  res.json({ id: r.id });
});
app.post('/api/channels/dm', (req, res) => {
  const peer = Number(req.body.user_id);
  if (!peer || peer === req.user.id || !get('SELECT id FROM users WHERE id = ? AND active = 1', [peer])) return bad(res, 'Neplatný používateľ.');
  const ex = get(
    `SELECT c.id FROM channels c WHERE c.kind = 'dm'
     AND EXISTS (SELECT 1 FROM channel_members WHERE channel_id = c.id AND user_id = ?)
     AND EXISTS (SELECT 1 FROM channel_members WHERE channel_id = c.id AND user_id = ?)`, [req.user.id, peer],
  );
  if (ex) return res.json({ id: ex.id });
  const r = run("INSERT INTO channels (name, kind, depts, created_at) VALUES ('dm', 'dm', '[]', ?)", [now()]);
  run('INSERT INTO channel_members (channel_id, user_id) VALUES (?, ?), (?, ?)', [r.id, req.user.id, r.id, peer]);
  res.json({ id: r.id });
});
app.get('/api/channels/:id/messages', (req, res) => {
  const c = get('SELECT * FROM channels WHERE id = ?', [req.params.id]);
  if (!c || !channelVisible(req.user, c)) return bad(res, 'Kanál neexistuje.', 404);
  watching.set(req.user.id, { ch: c.id, ts: Date.now() });
  const after = num(req.query.after, 0);
  const rows = after
    ? all('SELECT * FROM messages WHERE channel_id = ? AND id > ? ORDER BY id', [c.id, after])
    : all('SELECT * FROM (SELECT * FROM messages WHERE channel_id = ? ORDER BY id DESC LIMIT 100) ORDER BY id', [c.id]);
  markSeen(req.user.id, `#/chat?ch=${c.id}`);
  run("UPDATE notifications SET read = 1 WHERE user_id = ? AND read = 0 AND link LIKE ?", [req.user.id, `#/chat?ch=${c.id}&%`]);
  run('UPDATE notifications SET read = 1 WHERE user_id = ? AND nkey = ?', [req.user.id, `dm:${c.id}`]);
  if (rows.length) {
    run('INSERT INTO channel_reads (channel_id, user_id, last_read) VALUES (?,?,?) ON CONFLICT(channel_id, user_id) DO UPDATE SET last_read = MAX(last_read, excluded.last_read)', [c.id, req.user.id, rows[rows.length - 1].id]);
  }
  const deleted = all('SELECT id FROM (SELECT id, deleted FROM messages WHERE channel_id = ? ORDER BY id DESC LIMIT 100) WHERE deleted = 1', [c.id]).map((x) => x.id);
  run("UPDATE messages SET transcript_state = 'failed', transcript_err = 'Služba neodpovedala včas.' WHERE transcript_state = 'pending' AND (transcript_started IS NULL OR transcript_started < ?)", [new Date(Date.now() - 90000).toISOString()]);
  const voices = all('SELECT id, transcript, audio_file, transcript_state, transcript_err FROM (SELECT id, transcript, audio_file, audio_secs, transcript_state, transcript_err FROM messages WHERE channel_id = ? ORDER BY id DESC LIMIT 100) WHERE audio_secs IS NOT NULL', [c.id])
    .map((v) => ({ id: v.id, transcript: v.transcript || '', expired: !v.audio_file, state: v.transcript_state, err: v.transcript_err || '' }));
  const edited = all('SELECT id, body, edited_at FROM (SELECT id, body, edited_at, deleted FROM messages WHERE channel_id = ? ORDER BY id DESC LIMIT 100) WHERE edited_at IS NOT NULL AND deleted = 0', [c.id]);
  const reacts = {};
  for (const r of all('SELECT message_id, user_id, emoji FROM message_reactions WHERE message_id IN (SELECT id FROM (SELECT id FROM messages WHERE channel_id = ? ORDER BY id DESC LIMIT 100)) ORDER BY created_at', [c.id])) (reacts[r.message_id] ||= []).push({ user_id: r.user_id, emoji: r.emoji });
  const polls = {};
  for (const r of all('SELECT id FROM (SELECT id FROM messages WHERE channel_id = ? ORDER BY id DESC LIMIT 100) WHERE id IN (SELECT message_id FROM polls)', [c.id])) polls[r.id] = pollOf(r.id);
  res.json({ messages: expandAttachments(rows), recipients: receiptsOf(c, req.user.id), deleted, voices, edited, reacts, polls, typing: typingIn(c.id, req.user.id), transcribe: !!transcriber() });
});
// ───────── indikátor písania ─────────
const typingMap = new Map(); // channelId -> Map(userId -> { ts, kind })
const TYPING_MS = 6000;
function typingIn(channelId, exceptId) {
  const m = typingMap.get(channelId);
  if (!m) return [];
  const out = [];
  for (const [uid, t] of m) {
    if (Date.now() - t.ts > TYPING_MS) { m.delete(uid); continue; }
    if (uid !== exceptId) out.push({ id: uid, kind: t.kind });
  }
  return out;
}
app.post('/api/channels/:id/typing', (req, res) => {
  const c = get('SELECT * FROM channels WHERE id = ?', [req.params.id]);
  if (!c || !channelVisible(req.user, c)) return bad(res, 'Kanál neexistuje.', 404);
  if (!typingMap.has(c.id)) typingMap.set(c.id, new Map());
  if (req.body.stop) typingMap.get(c.id).delete(req.user.id);
  else typingMap.get(c.id).set(req.user.id, { ts: Date.now(), kind: req.body.kind === 'voice' ? 'voice' : 'text' });
  res.json({ ok: true });
});

// ───────── hlasové správy ─────────
const VOICE_KEEP_MS = 24 * 3600 * 1000;
const MAX_VOICE_MB = 25;
// Prepis na serveri: Groq (zadarmo, rýchly) alebo OpenAI, oba s Whisperom. Nastavenie cez premenné prostredia.
function transcriber() {
  if (process.env.TRANSCRIBE_API_KEY) return { url: process.env.TRANSCRIBE_URL || 'https://api.openai.com/v1/audio/transcriptions', key: process.env.TRANSCRIBE_API_KEY, model: process.env.TRANSCRIBE_MODEL || 'whisper-1' };
  if (process.env.GROQ_API_KEY) return { url: process.env.GROQ_API_URL || 'https://api.groq.com/openai/v1/audio/transcriptions', key: process.env.GROQ_API_KEY, model: process.env.TRANSCRIBE_MODEL || 'whisper-large-v3' };
  if (process.env.OPENAI_API_KEY) return { url: process.env.OPENAI_API_URL || 'https://api.openai.com/v1/audio/transcriptions', key: process.env.OPENAI_API_KEY, model: process.env.TRANSCRIBE_MODEL || 'whisper-1' };
  return null;
}
async function transcribeServer(msgId) {
  const t = transcriber();
  const m = get('SELECT audio_file, audio_mime FROM messages WHERE id = ? AND deleted = 0', [msgId]);
  if (!t || !m?.audio_file) return;
  run("UPDATE messages SET transcript_state = 'pending', transcript_err = NULL, transcript_started = ? WHERE id = ?", [now(), msgId]);
  try {
    const mime = m.audio_mime || 'audio/webm';
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(path.join(FILES_DIR, m.audio_file))], { type: mime }), `hlas.${mime.includes('mp4') || mime.includes('m4a') ? 'm4a' : mime.includes('ogg') ? 'ogg' : mime.includes('mpeg') ? 'mp3' : mime.includes('wav') ? 'wav' : 'webm'}`);
    form.append('model', t.model);
    form.append('language', 'sk');
    form.append('temperature', '0');
    form.append('prompt', 'Hlasová správa v slovenčine. Dobrý deň, ďakujem, prosím, môžeme sa dohodnúť zajtra.');
    const r = await fetch(t.url, { method: 'POST', headers: { Authorization: `Bearer ${t.key}` }, body: form, signal: AbortSignal.timeout(60000) });
    if (!r.ok) {
      const raw = await r.text();
      let msg = raw; try { msg = JSON.parse(raw)?.error?.message || raw; } catch { /* surový text */ }
      throw new Error(`HTTP ${r.status}: ${String(msg).slice(0, 160)}`);
    }
    const text = String((await r.json()).text || '').trim().slice(0, 8000);
    run("UPDATE messages SET transcript = ?, transcript_state = ?, transcript_err = ? WHERE id = ? AND deleted = 0", [text, text ? 'done' : 'failed', text ? null : 'Služba vrátila prázdny text (možno tichá nahrávka).', msgId]);
  } catch (e) {
    console.error('[prepis]', e.message);
    run("UPDATE messages SET transcript_state = 'failed', transcript_err = ? WHERE id = ? AND transcript_state = 'pending'", [String(e.name === 'TimeoutError' ? 'Služba neodpovedala včas.' : e.message).slice(0, 200), msgId]);
  }
}
app.post('/api/channels/:id/voice', async (req, res) => {
  const c = get('SELECT * FROM channels WHERE id = ?', [req.params.id]);
  if (!c || !channelVisible(req.user, c)) return bad(res, 'Kanál neexistuje.', 404);
  const mime = String(req.headers['x-audio-type'] || 'audio/webm').split(';')[0].slice(0, 60);
  if (!/^audio\/(webm|ogg|mp4|mpeg|aac|x-m4a|wav)$/.test(mime)) return bad(res, 'Nepodporovaný zvukový formát.');
  const secs = Math.max(1, Math.min(600, Math.round(Number(req.headers['x-audio-secs']) || 1)));
  const peaks = String(req.headers['x-audio-peaks'] || '').split(',').slice(0, 120).map((x) => Math.max(0, Math.min(100, Math.round(Number(x)) || 0)));
  const stored = `voice-${crypto.randomBytes(12).toString('hex')}`;
  const dest = path.join(FILES_DIR, stored);
  let size = 0;
  const limit = MAX_VOICE_MB * 1024 * 1024;
  const counter = new Transform({ transform(chunk, enc, cb) { size += chunk.length; if (size > limit) return cb(new Error('LIMIT')); cb(null, chunk); } });
  try { await pipeline(req, counter, fs.createWriteStream(dest)); } catch (e) {
    fs.rmSync(dest, { force: true });
    return bad(res, e.message === 'LIMIT' ? 'Hlasová správa je príliš dlhá.' : 'Nahrávanie sa prerušilo.', 413);
  }
  if (!size) { fs.rmSync(dest, { force: true }); return bad(res, 'Nahrávka je prázdna.'); }
  const r = run('INSERT INTO messages (channel_id, user_id, body, attachments, important, audio_file, audio_mime, audio_secs, audio_peaks, transcript, transcript_state, created_at) VALUES (?,?,?,?,0,?,?,?,?,?,?,?)',
    [c.id, req.user.id, '', '[]', stored, mime, secs, JSON.stringify(peaks), '', transcriber() ? 'pending' : 'none', now()]);
  run('INSERT INTO channel_reads (channel_id, user_id, last_read) VALUES (?,?,?) ON CONFLICT(channel_id, user_id) DO UPDATE SET last_read = excluded.last_read', [c.id, req.user.id, r.id]);
  typingMap.get(c.id)?.delete(req.user.id);
  if (c.kind === 'dm') {
    const peer = get('SELECT user_id FROM channel_members WHERE channel_id = ? AND user_id != ?', [c.id, req.user.id])?.user_id;
    if (peer) notifyDm(peer, req.user.name, c.id, '🎙 Hlasová správa');
  }
  transcribeServer(r.id).catch((e) => console.error('[prepis]', e.message));
  res.json({ message: expandAttachments([get('SELECT * FROM messages WHERE id = ?', [r.id])])[0] });
});
// prepis z prehliadača odosielateľa (keď server nemá vlastný prepis)
app.post('/api/voice/:mid/transcript', (req, res) => {
  const m = get('SELECT * FROM messages WHERE id = ? AND user_id = ? AND audio_secs IS NOT NULL AND deleted = 0', [req.params.mid, req.user.id]);
  if (!m) return bad(res, 'Správa neexistuje.', 404);
  const text = String(req.body.text || '').trim().slice(0, 8000);
  if (text && m.transcript_state !== 'done' && m.transcript_state !== 'pending') run("UPDATE messages SET transcript = ?, transcript_state = 'done' WHERE id = ?", [text, m.id]);
  res.json({ ok: true });
});
app.post('/api/voice/:mid/retry', (req, res) => {
  const m = get('SELECT * FROM messages WHERE id = ? AND audio_file IS NOT NULL AND deleted = 0', [req.params.mid]);
  const c = m && get('SELECT * FROM channels WHERE id = ?', [m.channel_id]);
  if (!m || !c || !channelVisible(req.user, c)) return bad(res, 'Nahrávka už nie je dostupná.', 404);
  if (!transcriber()) return bad(res, 'Prepis na serveri nie je nastavený.');
  transcribeServer(m.id);
  res.json({ ok: true });
});
app.get('/api/voice/:mid', (req, res) => {
  const m = get('SELECT * FROM messages WHERE id = ?', [req.params.mid]);
  const c = m && get('SELECT * FROM channels WHERE id = ?', [m.channel_id]);
  if (!m || !c || !channelVisible(req.user, c) || !m.audio_file || m.deleted) return bad(res, 'Nahrávka už nie je dostupná.', 404);
  res.setHeader('Content-Type', m.audio_mime || 'audio/webm');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.sendFile(path.resolve(FILES_DIR, m.audio_file), { headers: { 'Content-Type': m.audio_mime || 'audio/webm' } });
});
function purgeVoice() {
  try {
    const cut = new Date(Date.now() - VOICE_KEEP_MS).toISOString();
    for (const m of all('SELECT id, audio_file FROM messages WHERE audio_file IS NOT NULL AND created_at < ?', [cut])) {
      fs.rmSync(path.join(FILES_DIR, m.audio_file), { force: true });
      run('UPDATE messages SET audio_file = NULL WHERE id = ?', [m.id]);
    }
  } catch (e) { console.error('[hlas]', e.message); }
}
setInterval(purgeVoice, 10 * 60 * 1000).unref();
purgeVoice();
run("UPDATE messages SET transcript_state = 'failed' WHERE transcript_state = 'pending'");

// ───────── ankety (vytvárajú len administrátori) ─────────
app.post('/api/channels/:id/poll', (req, res) => {
  const c = get('SELECT * FROM channels WHERE id = ?', [req.params.id]);
  if (!c || !channelVisible(req.user, c)) return bad(res, 'Kanál neexistuje.', 404);
  if (!isAdmin(req.user)) return bad(res, 'Anketu môžu vytvoriť len administrátori.', 403);
  const question = String(req.body.question || '').trim().slice(0, 200);
  const options = [...new Set((req.body.options || []).map((o) => String(o || '').trim().slice(0, 100)).filter(Boolean))].slice(0, 8);
  if (!question) return bad(res, 'Napíšte otázku.');
  if (options.length < 2) return bad(res, 'Anketa potrebuje aspoň dve rôzne možnosti.');
  const r = run("INSERT INTO messages (channel_id, user_id, body, attachments, created_at) VALUES (?,?,?,?,?)", [c.id, req.user.id, '', '[]', now()]);
  const p = run('INSERT INTO polls (message_id, question, multi, created_by, created_at) VALUES (?,?,?,?,?)', [r.id, question, req.body.multi ? 1 : 0, req.user.id, now()]);
  options.forEach((t, i) => run('INSERT INTO poll_options (poll_id, text, position) VALUES (?,?,?)', [p.id, t, i]));
  run('INSERT INTO channel_reads (channel_id, user_id, last_read) VALUES (?,?,?) ON CONFLICT(channel_id, user_id) DO UPDATE SET last_read = excluded.last_read', [c.id, req.user.id, r.id]);
  typingMap.get(c.id)?.delete(req.user.id);
  if (c.kind === 'dm') {
    const peer = get('SELECT user_id FROM channel_members WHERE channel_id = ? AND user_id != ?', [c.id, req.user.id])?.user_id;
    if (peer) notifyDm(peer, req.user.name, c.id, `📊 Anketa: ${question}`);
  }
  res.json({ message: expandAttachments([get('SELECT * FROM messages WHERE id = ?', [r.id])])[0] });
});
function pollFor(req, res) {
  const p = get('SELECT * FROM polls WHERE id = ?', [req.params.id]);
  const m = p && get('SELECT * FROM messages WHERE id = ? AND deleted = 0', [p.message_id]);
  const c = m && get('SELECT * FROM channels WHERE id = ?', [m.channel_id]);
  if (!p || !m || !c || !channelVisible(req.user, c)) { bad(res, 'Anketa neexistuje.', 404); return null; }
  return p;
}
app.post('/api/polls/:id/vote', (req, res) => {
  const p = pollFor(req, res); if (!p) return;
  if (p.closed) return bad(res, 'Anketa je ukončená.');
  const o = get('SELECT * FROM poll_options WHERE id = ? AND poll_id = ?', [Number(req.body.option_id), p.id]);
  if (!o) return bad(res, 'Neplatná možnosť.');
  const had = get('SELECT 1 AS x FROM poll_votes WHERE option_id = ? AND user_id = ?', [o.id, req.user.id]);
  if (had) run('DELETE FROM poll_votes WHERE option_id = ? AND user_id = ?', [o.id, req.user.id]);
  else {
    if (!p.multi) run('DELETE FROM poll_votes WHERE poll_id = ? AND user_id = ?', [p.id, req.user.id]);
    run('INSERT INTO poll_votes (poll_id, option_id, user_id, created_at) VALUES (?,?,?,?)', [p.id, o.id, req.user.id, now()]);
  }
  res.json({ poll: pollOf(p.message_id) });
});
app.post('/api/polls/:id/close', (req, res) => {
  const p = pollFor(req, res); if (!p) return;
  if (!isAdmin(req.user)) return bad(res, 'Anketu môže ukončiť len administrátor.', 403);
  run('UPDATE polls SET closed = ? WHERE id = ?', [req.body.open ? 0 : 1, p.id]);
  res.json({ poll: pollOf(p.message_id) });
});
app.post('/api/channels/:id/messages/:mid/react', (req, res) => {
  const c = get('SELECT * FROM channels WHERE id = ?', [req.params.id]);
  if (!c || !channelVisible(req.user, c)) return bad(res, 'Kanál neexistuje.', 404);
  const m = get('SELECT * FROM messages WHERE id = ? AND channel_id = ?', [req.params.mid, c.id]);
  if (!m || m.deleted) return bad(res, 'Správa neexistuje.', 404);
  const emoji = String(req.body.emoji || '');
  if (!REACTIONS.includes(emoji)) return bad(res, 'Nepodporovaná reakcia.');
  const cur = get('SELECT emoji FROM message_reactions WHERE message_id = ? AND user_id = ?', [m.id, req.user.id]);
  if (cur?.emoji === emoji) run('DELETE FROM message_reactions WHERE message_id = ? AND user_id = ?', [m.id, req.user.id]);
  else run('INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?,?,?,?) ON CONFLICT(message_id, user_id) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at', [m.id, req.user.id, emoji, now()]);
  res.json({ reactions: reactionsOf(m.id) });
});
app.patch('/api/channels/:id/messages/:mid', (req, res) => {
  const c = get('SELECT * FROM channels WHERE id = ?', [req.params.id]);
  if (!c || !channelVisible(req.user, c)) return bad(res, 'Kanál neexistuje.', 404);
  const m = get('SELECT * FROM messages WHERE id = ? AND channel_id = ?', [req.params.mid, c.id]);
  if (!m || m.deleted) return bad(res, 'Správa neexistuje.', 404);
  if (m.user_id !== req.user.id) return bad(res, 'Upraviť môžete len vlastnú správu.', 403);
  if (m.audio_secs != null) return bad(res, 'Hlasovú správu sa upraviť nedá.');
  if (Date.now() - new Date(m.created_at).getTime() > 5 * 60 * 1000) return bad(res, 'Správu je možné upraviť len do 5 minút od odoslania.', 403);
  const body = cleanRefs(req.user, String(req.body.body || '').trim()).trim().slice(0, 4000);
  if (!body && !jp(m.attachments, []).length) return bad(res, 'Správa nemôže byť prázdna.');
  if (body !== m.body) run('UPDATE messages SET body = ?, edited_at = ?, body_orig = NULL WHERE id = ?', [body, now(), m.id]);
  res.json({ message: expandAttachments([get('SELECT * FROM messages WHERE id = ?', [m.id])])[0] });
});
app.delete('/api/channels/:id/messages/:mid', (req, res) => {
  const c = get('SELECT * FROM channels WHERE id = ?', [req.params.id]);
  if (!c || !channelVisible(req.user, c)) return bad(res, 'Kanál neexistuje.', 404);
  const m = get('SELECT * FROM messages WHERE id = ? AND channel_id = ?', [req.params.mid, c.id]);
  if (!m) return bad(res, 'Správa neexistuje.', 404);
  if (m.user_id !== req.user.id) return bad(res, 'Zmazať môžete len vlastnú správu.', 403);
  if (m.deleted) return res.json({ ok: true });
  if (Date.now() - new Date(m.created_at).getTime() > 5 * 60 * 1000) return bad(res, 'Správu je možné zmazať len do 5 minút od odoslania.', 403);
  if (m.audio_file) fs.rmSync(path.join(FILES_DIR, m.audio_file), { force: true });
  run("UPDATE messages SET deleted = 1, body = '', attachments = '[]', important = 0, audio_file = NULL, audio_secs = NULL, audio_peaks = NULL, transcript = NULL WHERE id = ?", [m.id]);
  run('DELETE FROM message_reactions WHERE message_id = ?', [m.id]);
  const pl = get('SELECT id FROM polls WHERE message_id = ?', [m.id]);
  if (pl) { run('DELETE FROM poll_votes WHERE poll_id = ?', [pl.id]); run('DELETE FROM poll_options WHERE poll_id = ?', [pl.id]); run('DELETE FROM polls WHERE id = ?', [pl.id]); }
  res.json({ ok: true });
});
app.post('/api/channels/:id/messages', async (req, res) => {
  const c = get('SELECT * FROM channels WHERE id = ?', [req.params.id]);
  if (!c || !channelVisible(req.user, c)) return bad(res, 'Kanál neexistuje.', 404);
  let body = String(req.body.body || '').trim();
  let bodyOrig = null;
  const withRefs = hasRefs(body);
  if (withRefs) body = cleanRefs(req.user, body).trim();
  if (body && !withRefs && get('SELECT autocorrect FROM users WHERE id = ?', [req.user.id])?.autocorrect) {
    const fixed = await correctText(body);
    if (fixed) { bodyOrig = body; body = fixed; }
  }
  const att = [...new Set((req.body.attachments || []).map(Number))].filter((id) => get('SELECT id FROM cloud_files WHERE id = ? AND user_id = ?', [id, req.user.id])).slice(0, 10);
  if (!body && !att.length) return bad(res, 'Napíšte správu alebo pripojte súbor.');
  typingMap.get(c.id)?.delete(req.user.id);
  const important = req.body.important ? 1 : 0;
  const replyTo = req.body.reply_to ? get('SELECT id FROM messages WHERE id = ? AND channel_id = ?', [Number(req.body.reply_to), c.id])?.id || null : null;
  const r = run('INSERT INTO messages (channel_id, user_id, body, attachments, important, reply_to, body_orig, created_at) VALUES (?,?,?,?,?,?,?,?)', [c.id, req.user.id, body.slice(0, 4000), JSON.stringify(att), important, replyTo, bodyOrig, now()]);
  run('INSERT INTO channel_reads (channel_id, user_id, last_read) VALUES (?,?,?) ON CONFLICT(channel_id, user_id) DO UPDATE SET last_read = excluded.last_read', [c.id, req.user.id, r.id]);
  if (important) sendImportant(c, req.user, { id: r.id, body: stripRefs(body) });
  if (c.kind === 'dm' && !important) {
    const peer = get('SELECT user_id FROM channel_members WHERE channel_id = ? AND user_id != ?', [c.id, req.user.id])?.user_id;
    if (peer) notifyDm(peer, req.user.name, c.id, stripRefs(body) || '📎 Súbor');
  }
  notify(mentions(body).filter((id) => { const u = get('SELECT * FROM users WHERE id = ?', [id]); return u && channelVisible(publicUser(u), c); }),
    `${req.user.name} vás spomenul${c.kind === 'channel' ? ` v #${c.name}` : ''}: ${clip(stripRefs(body) || '📎 Súbor')}`, `#/chat?ch=${c.id}&m=${r.id}`, null, req.user.id);
  res.json({ message: expandAttachments([get('SELECT * FROM messages WHERE id = ?', [r.id])])[0] });
});

// ───────────────────────── žiadosti ─────────────────────────
const REQUEST_TYPES = {
  vacation: { label: 'Dovolenka', approver: 'administrativa' },
  timeoff: { label: 'Voľno / lekár', approver: 'administrativa' },
  equipment: { label: 'Vybavenie a náradie', approver: 'financie' },
  training: { label: 'Školenie', approver: 'administrativa' },
  expense: { label: 'Preplatenie nákladov', approver: 'financie' },
  hire: { label: 'Nový zamestnanec', approver: 'administrativa' },
  offboard: { label: 'Ukončenie pracovného pomeru', approver: 'administrativa' },
  other: { label: 'Iná žiadosť', approver: 'administrativa' },
};
const canDecide = (u, r) => isAdmin(u) || (u.perms.approve && u.dept === r.approver_dept);
const reqOut = (r) => ({ ...r, data: jp(r.data, {}) });

app.get('/api/requests', (req, res) => {
  markSeen(req.user.id, '#/requests');
  const rows = all('SELECT * FROM requests ORDER BY (status = \'pending\') DESC, id DESC').map(reqOut)
    .filter((r) => r.requester_id === req.user.id || canDecide(req.user, r) || req.user.perms.approve);
  res.json({ requests: rows, types: REQUEST_TYPES });
});
app.post('/api/requests', (req, res) => {
  const b = req.body;
  const type = REQUEST_TYPES[b.type] ? b.type : 'other';
  const d = b.data || {};
  if (!b.title?.trim()) return bad(res, 'Zadajte stručný názov žiadosti.');
  if (type === 'vacation' || type === 'timeoff') {
    if (!d.from) return bad(res, 'Zadajte začiatok.');
    if (d.to && d.to < d.from) return bad(res, 'Koniec nemôže byť pred začiatkom.');
  }
  const approver = REQUEST_TYPES[type].approver;
  const r = tx(() => {
    const rid = run('INSERT INTO requests (type, title, data, requester_id, approver_dept, created_at) VALUES (?,?,?,?,?,?)', [type, b.title.trim(), JSON.stringify(d), req.user.id, approver, now()]).id;
    const tid = run(
      `INSERT INTO tasks (title, description, status, priority, owner_dept, holder_dept, creator_id, labels, request_id, position, waiting_since, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [`${REQUEST_TYPES[type].label}: ${b.title.trim()}`, d.note || null, 'review', 'normal', req.user.dept, approver, req.user.id,
        JSON.stringify(['Žiadosť']), rid, nextPos('review'), now(), now(), now()],
    ).id;
    run('UPDATE requests SET task_id = ? WHERE id = ?', [tid, rid]);
    return rid;
  });
  notify(deptUserIds(approver, 'approve'), `Nová žiadosť na schválenie: ${REQUEST_TYPES[type].label} – ${b.title.trim()}`, '#/requests', null, req.user.id);
  logActivity(req.user, 'Nová žiadosť', `${REQUEST_TYPES[type].label}: ${b.title}`);
  res.json({ request: reqOut(get('SELECT * FROM requests WHERE id = ?', [r])) });
});
app.patch('/api/requests/:id', (req, res) => {
  const r = get('SELECT * FROM requests WHERE id = ?', [req.params.id]);
  if (!r) return bad(res, 'Žiadosť neexistuje.', 404);
  if (r.requester_id !== req.user.id) return bad(res, 'Žiadosť môže upraviť len ten, kto ju podal.', 403);
  if (r.status !== 'returned') return bad(res, 'Upraviť sa dá len vrátená žiadosť.');
  run("UPDATE requests SET title = ?, data = ?, status = 'pending', decision_note = NULL, decided_at = NULL WHERE id = ?", [req.body.title?.trim() || r.title, JSON.stringify(req.body.data || jp(r.data, {})), r.id]);
  if (r.task_id) applyTask(r.task_id, { status: 'review', holder_dept: r.approver_dept, waiting_since: now(), done_at: null });
  notify(deptUserIds(r.approver_dept, 'approve'), `Žiadosť bola upravená a čaká na schválenie: ${r.title}`, '#/requests', null, req.user.id);
  res.json({ ok: true });
});
app.post('/api/requests/:id/decide', (req, res) => {
  const r = get('SELECT * FROM requests WHERE id = ?', [req.params.id]);
  if (!r) return bad(res, 'Žiadosť neexistuje.', 404);
  if (!canDecide(req.user, r)) return bad(res, 'Túto žiadosť nemôžete rozhodnúť.', 403);
  if (r.status !== 'pending') return bad(res, 'Žiadosť už bola rozhodnutá.');
  const { decision, note } = req.body;
  const map = { approve: 'approved', reject: 'rejected', return: 'returned' };
  if (!map[decision]) return bad(res, 'Neplatné rozhodnutie.');
  if (decision !== 'approve' && !note?.trim()) return bad(res, 'Napíšte dôvod, aby žiadateľ vedel, čo má upraviť.');
  const d = jp(r.data, {});
  tx(() => {
    run('UPDATE requests SET status = ?, decided_by = ?, decision_note = ?, decided_at = ? WHERE id = ?', [map[decision], req.user.id, note?.trim() || null, now(), r.id]);
    if (r.task_id) {
      const t = get('SELECT * FROM tasks WHERE id = ?', [r.task_id]);
      if (t) applyTask(t.id, decision === 'return'
        ? { status: 'waiting', holder_dept: get('SELECT dept FROM users WHERE id = ?', [r.requester_id])?.dept, waiting_since: now(), done_at: null }
        : { status: 'done', done_at: now(), waiting_since: null });
    }
    if (decision === 'approve') {
      if ((r.type === 'vacation' || r.type === 'timeoff') && d.from) {
        run('INSERT INTO events (title, type, start, end, user_id, note, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)',
          [r.type === 'vacation' ? 'Dovolenka' : 'Voľno', r.type === 'vacation' ? 'vacation' : 'other', d.from, d.to || null, r.requester_id, d.note || null, req.user.id, now()]);
      }
      if ((r.type === 'equipment' || r.type === 'expense') && num(d.amount) > 0) {
        run("INSERT INTO finance_items (kind, title, amount, category, day, status, note, requested_by, decided_by, created_at, updated_at) VALUES ('expense',?,?,?,?,'approved',?,?,?,?,?)",
          [r.title, num(d.amount), r.type === 'equipment' ? 'Vybavenie' : 'Cestovné a náklady', today(), d.note || null, r.requester_id, req.user.id, now(), now()]);
      }
    }
  });
  const word = { approve: 'schválená', reject: 'zamietnutá', return: 'vrátená na úpravu' }[decision];
  notify([r.requester_id], `Vaša žiadosť „${r.title}“ bola ${word}${note?.trim() ? `: ${note.trim()}` : ''}`, '#/requests', null, req.user.id);
  logActivity(req.user, `Žiadosť ${word}`, r.title);
  res.json({ ok: true });
});

// ───────────────────────── financie ─────────────────────────
const FIN_STATUS = ['new', 'review', 'approved', 'paid', 'rejected'];
app.get('/api/finance', need('finance'), (req, res) => {
  markSeen(req.user.id, '#/finance');
  const out = {
    items: all('SELECT * FROM finance_items ORDER BY COALESCE(day, substr(created_at, 1, 10)) DESC, id DESC'),
    budgets: jp(getSetting('budgets'), {}),
  };
  if (req.user.perms.payroll) {
    const rate = num(getSetting('employer_rate'), 0.352);
    out.payroll = all("SELECT period, SUM(base + bonus) AS gross, SUM(base + bonus - levies - deductions) AS net FROM payroll WHERE status != 'draft' GROUP BY period ORDER BY period")
      .map((r) => ({ ...r, cost: r.gross * (1 + rate) }));
  }
  res.json(out);
});
function financeBody(b, res, cur = {}) {
  const m = { ...cur, ...b };
  if (!m.title?.trim()) { bad(res, 'Zadajte popis položky.'); return null; }
  if (!['income', 'expense'].includes(m.kind)) { bad(res, 'Vyberte príjem alebo náklad.'); return null; }
  if (!(num(m.amount, -1) >= 0)) { bad(res, 'Zadajte sumu.'); return null; }
  return {
    kind: m.kind, title: m.title.trim(), amount: num(m.amount), category: m.category || null, supplier: m.supplier || null,
    day: m.day || today(), due: m.due || null, status: FIN_STATUS.includes(m.status) ? m.status : 'new', note: m.note || null,
  };
}
app.post('/api/finance', need('financeEdit'), (req, res) => {
  const f = financeBody(req.body, res); if (!f) return;
  const r = run('INSERT INTO finance_items (kind, title, amount, category, supplier, day, due, status, note, requested_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    [f.kind, f.title, f.amount, f.category, f.supplier, f.day, f.due, f.status, f.note, req.user.id, now(), now()]);
  logActivity(req.user, 'Nová finančná položka', `${f.title} ${f.amount} €`);
  res.json({ id: r.id });
});
app.patch('/api/finance/:id', need('financeEdit'), (req, res) => {
  const cur = get('SELECT * FROM finance_items WHERE id = ?', [req.params.id]);
  if (!cur) return bad(res, 'Položka neexistuje.', 404);
  const f = financeBody(req.body, res, cur); if (!f) return;
  run('UPDATE finance_items SET kind=?, title=?, amount=?, category=?, supplier=?, day=?, due=?, status=?, note=?, paid_at=?, decided_by=?, updated_at=? WHERE id=?',
    [f.kind, f.title, f.amount, f.category, f.supplier, f.day, f.due, f.status, f.note, f.status === 'paid' ? (cur.paid_at || now()) : null, ['approved', 'paid', 'rejected'].includes(f.status) ? req.user.id : cur.decided_by, now(), cur.id]);
  if (f.status !== cur.status && cur.requested_by) notify([cur.requested_by], `Položka „${f.title}“: stav ${({ new: 'nová', review: 'na kontrole', approved: 'schválená', paid: 'uhradená', rejected: 'zamietnutá' })[f.status]}`, '#/finance', null, req.user.id);
  logActivity(req.user, 'Úprava finančnej položky', `${f.title}: ${cur.status} → ${f.status}`);
  res.json({ ok: true });
});
app.delete('/api/finance/:id', need('financeEdit'), (req, res) => {
  const cur = get('SELECT * FROM finance_items WHERE id = ?', [req.params.id]);
  if (!cur) return bad(res, 'Položka neexistuje.', 404);
  run('DELETE FROM finance_items WHERE id = ?', [cur.id]);
  logActivity(req.user, 'Zmazaná finančná položka', cur.title);
  res.json({ ok: true });
});
app.put('/api/finance/budgets', need('financeEdit'), (req, res) => {
  const b = {};
  for (const [k, v] of Object.entries(req.body || {})) if (k.trim() && num(v) > 0) b[k.trim()] = num(v);
  setSetting('budgets', JSON.stringify(b));
  res.json({ budgets: b });
});

// ───────────────────────── výplaty ─────────────────────────
const periodOk = (p) => /^\d{4}-(0[1-9]|1[0-2])$/.test(p || '');
const payOut = (r, rate) => {
  const gross = r.base + r.bonus;
  return { ...r, gross, net: gross - r.levies - r.deductions, cost: gross * (1 + rate) };
};
app.get('/api/payroll', need('payroll'), (req, res) => {
  const rate = num(getSetting('employer_rate'), 0.352);
  const rows = all('SELECT p.*, pe.name AS person_name, pe.position AS person_position, pe.dept AS person_dept FROM payroll p JOIN people pe ON pe.id = p.person_id ORDER BY p.period DESC, pe.name')
    .map((r) => payOut(r, rate));
  res.json({ payroll: rows, employerRate: rate });
});
app.get('/api/payroll/mine', (req, res) => {
  const rate = num(getSetting('employer_rate'), 0.352);
  const rows = all("SELECT p.*, pe.name AS person_name FROM payroll p JOIN people pe ON pe.id = p.person_id WHERE pe.user_id = ? AND p.status != 'draft' ORDER BY p.period DESC", [req.user.id])
    .map((r) => { const o = payOut(r, rate); delete o.cost; return o; });
  res.json({ payroll: rows });
});
app.put('/api/payroll/rate', need('payroll'), (req, res) => {
  const r = num(req.body.rate, -1);
  if (!(r >= 0 && r <= 1)) return bad(res, 'Sadzba musí byť medzi 0 a 1 (napr. 0.352).');
  setSetting('employer_rate', String(r));
  res.json({ ok: true });
});
app.post('/api/payroll/generate', need('payroll'), (req, res) => {
  const period = req.body.period;
  if (!periodOk(period)) return bad(res, 'Zadajte obdobie vo formáte RRRR-MM.');
  let created = 0;
  tx(() => {
    for (const p of all("SELECT * FROM people WHERE status = 'active'")) {
      if (get('SELECT id FROM payroll WHERE person_id = ? AND period = ?', [p.id, period])) continue;
      const hours = p.user_id
        ? get("SELECT COALESCE(SUM(hours), 0) AS h FROM worklogs WHERE user_id = ? AND substr(day, 1, 7) = ?", [p.user_id, period]).h : 0;
      const prev = get('SELECT base, levies, deductions FROM payroll WHERE person_id = ? ORDER BY period DESC LIMIT 1', [p.id]);
      const base = p.hourly_rate && hours > 0 ? Math.round(p.hourly_rate * hours * 100) / 100 : (prev?.base || 0);
      run('INSERT INTO payroll (person_id, period, base, hours, bonus, deductions, levies, created_by, created_at) VALUES (?,?,?,?,0,?,?,?,?)',
        [p.id, period, base, hours, prev?.deductions || 0, prev?.levies || 0, req.user.id, now()]);
      created++;
    }
  });
  logActivity(req.user, 'Príprava výplat', `${period}: ${created}`);
  res.json({ created });
});
app.patch('/api/payroll/:id', need('payroll'), (req, res) => {
  const cur = get('SELECT * FROM payroll WHERE id = ?', [req.params.id]);
  if (!cur) return bad(res, 'Záznam neexistuje.', 404);
  const b = req.body;
  if (cur.status === 'paid' && b.status !== 'approved') return bad(res, 'Vyplatený záznam sa nedá upraviť. Najprv ho vráťte do stavu schválený.');
  const m = { ...cur };
  for (const k of ['base', 'hours', 'bonus', 'deductions', 'levies']) if (k in b) { if (!(num(b[k], -1) >= 0)) return bad(res, 'Sumy musia byť nezáporné čísla.'); m[k] = num(b[k]); }
  if ('note' in b) m.note = b.note || null;
  if (b.status && ['draft', 'approved', 'paid'].includes(b.status)) m.status = b.status;
  run('UPDATE payroll SET base=?, hours=?, bonus=?, deductions=?, levies=?, note=?, status=?, paid_at=? WHERE id=?',
    [m.base, m.hours, m.bonus, m.deductions, m.levies, m.note, m.status, m.status === 'paid' ? (cur.paid_at || now()) : null, cur.id]);
  if (m.status !== cur.status) {
    logActivity(req.user, 'Výplata', `${cur.period} #${cur.id}: ${cur.status} → ${m.status}`);
    const uid = get('SELECT user_id FROM people WHERE id = ?', [cur.person_id])?.user_id;
    if (m.status === 'paid' && uid) notify([uid], `Výplata za ${cur.period} bola vyplatená.`, '#/me', null, req.user.id);
  }
  res.json({ ok: true });
});
app.delete('/api/payroll/:id', need('payroll'), (req, res) => {
  const cur = get('SELECT * FROM payroll WHERE id = ?', [req.params.id]);
  if (!cur) return bad(res, 'Záznam neexistuje.', 404);
  if (cur.status !== 'draft') return bad(res, 'Zmazať sa dá len rozpracovaný záznam.');
  run('DELETE FROM payroll WHERE id = ?', [cur.id]);
  res.json({ ok: true });
});

// ───────────────────────── ľudia (HR) ─────────────────────────
app.get('/api/people', need('people'), (req, res) => {
  markSeen(req.user.id, '#/people');
  const people = all('SELECT * FROM people ORDER BY (status = \'left\'), name').map((p) => {
    const o = { ...p, certs: all('SELECT * FROM certs WHERE person_id = ? ORDER BY valid_to', [p.id]), nfiles: get("SELECT COUNT(*) AS n FROM files WHERE kind = 'person' AND ref_id = ?", [p.id]).n };
    if (!req.user.perms.payroll) delete o.hourly_rate;
    return o;
  });
  res.json({ people });
});
function personBody(b, res, cur = {}) {
  const m = { ...cur, ...b };
  if (!m.name?.trim()) { bad(res, 'Zadajte meno.'); return null; }
  return {
    name: m.name.trim(), position: m.position || null, dept: DEPT_KEYS.includes(m.dept) ? m.dept : null, phone: m.phone || null, email: m.email || null,
    start_date: m.start_date || null, end_date: m.end_date || null, contract: m.contract || null,
    status: ['active', 'candidate', 'left'].includes(m.status) ? m.status : 'active', note: m.note || null, user_id: m.user_id || null,
    hourly_rate: m.hourly_rate === '' || m.hourly_rate == null ? null : num(m.hourly_rate),
  };
}
app.post('/api/people', need('peopleEdit'), (req, res) => {
  const p = personBody(req.body, res); if (!p) return;
  if (!req.user.perms.payroll) p.hourly_rate = null;
  const r = run('INSERT INTO people (name, position, dept, phone, email, start_date, end_date, contract, hourly_rate, status, note, user_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [p.name, p.position, p.dept, p.phone, p.email, p.start_date, p.end_date, p.contract, p.hourly_rate, p.status, p.note, p.user_id, now()]);
  logActivity(req.user, 'Nový zamestnanec', p.name);
  res.json({ id: r.id });
});
app.patch('/api/people/:id', need('peopleEdit'), (req, res) => {
  const cur = get('SELECT * FROM people WHERE id = ?', [req.params.id]);
  if (!cur) return bad(res, 'Záznam neexistuje.', 404);
  const p = personBody(req.body, res, cur); if (!p) return;
  if (!req.user.perms.payroll) p.hourly_rate = cur.hourly_rate;
  run('UPDATE people SET name=?, position=?, dept=?, phone=?, email=?, start_date=?, end_date=?, contract=?, hourly_rate=?, status=?, note=?, user_id=? WHERE id=?',
    [p.name, p.position, p.dept, p.phone, p.email, p.start_date, p.end_date, p.contract, p.hourly_rate, p.status, p.note, p.user_id, cur.id]);
  res.json({ ok: true });
});
app.delete('/api/people/:id', need('peopleEdit'), (req, res) => {
  const cur = get('SELECT * FROM people WHERE id = ?', [req.params.id]);
  if (!cur) return bad(res, 'Záznam neexistuje.', 404);
  if (get('SELECT id FROM payroll WHERE person_id = ? LIMIT 1', [cur.id])) return bad(res, 'Zamestnanec má výplaty. Namiesto zmazania ho nastavte na „odišiel“.');
  tx(() => {
    for (const f of all("SELECT * FROM files WHERE kind = 'person' AND ref_id = ?", [cur.id])) fs.rmSync(path.join(FILES_DIR, f.stored), { force: true });
    run("DELETE FROM files WHERE kind = 'person' AND ref_id = ?", [cur.id]);
    run('DELETE FROM certs WHERE person_id = ?', [cur.id]);
    run('DELETE FROM people WHERE id = ?', [cur.id]);
  });
  logActivity(req.user, 'Zmazaný zamestnanec', cur.name);
  res.json({ ok: true });
});
app.post('/api/people/:id/certs', need('peopleEdit'), (req, res) => {
  if (!req.body.name?.trim()) return bad(res, 'Zadajte názov školenia alebo oprávnenia.');
  run('INSERT INTO certs (person_id, name, valid_to) VALUES (?,?,?)', [req.params.id, req.body.name.trim(), req.body.valid_to || null]);
  res.json({ ok: true });
});
app.delete('/api/certs/:id', need('peopleEdit'), (req, res) => { run('DELETE FROM certs WHERE id = ?', [req.params.id]); res.json({ ok: true }); });
app.get('/api/people/:id/files', need('people'), (req, res) => {
  res.json({ files: all("SELECT id, name, mime, size, created_at FROM files WHERE kind = 'person' AND ref_id = ? ORDER BY id DESC", [req.params.id]) });
});
app.post('/api/people/:id/files', need('peopleEdit'), (req, res) => {
  try { saveFile('person', Number(req.params.id), req.body, req.user); res.json({ ok: true }); } catch (e) { bad(res, e.message); }
});

// ───────────────────────── dokumenty ─────────────────────────
app.get('/api/documents', (req, res) => {
  const docs = all('SELECT * FROM documents ORDER BY updated_at DESC').filter((d) => docVisible(req.user, d)).map((d) => ({
    ...d,
    files: all("SELECT id, name, mime, size, created_at FROM files WHERE kind = 'document' AND ref_id = ? ORDER BY id DESC", [d.id]),
  }));
  res.json({ documents: docs });
});
app.post('/api/documents', need('documents'), (req, res) => {
  const b = req.body;
  if (!b.title?.trim()) return bad(res, 'Zadajte názov dokumentu.');
  if (!b.file) return bad(res, 'Vyberte súbor.');
  try {
    const r = run('INSERT INTO documents (title, category, visibility, note, uploaded_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?)',
      [b.title.trim(), b.category || null, ['all', ...DEPT_KEYS].includes(b.visibility) ? b.visibility : 'all', b.note || null, req.user.id, now(), now()]);
    saveFile('document', r.id, b.file, req.user);
    logActivity(req.user, 'Nový dokument', b.title);
    res.json({ id: r.id });
  } catch (e) { bad(res, e.message); }
});
app.post('/api/documents/:id/version', need('documents'), (req, res) => {
  const d = get('SELECT * FROM documents WHERE id = ?', [req.params.id]);
  if (!d) return bad(res, 'Dokument neexistuje.', 404);
  try {
    saveFile('document', d.id, req.body.file, req.user);
    run('UPDATE documents SET version = version + 1, note = COALESCE(?, note), updated_at = ? WHERE id = ?', [req.body.note || null, now(), d.id]);
    logActivity(req.user, 'Nová verzia dokumentu', d.title);
    res.json({ ok: true });
  } catch (e) { bad(res, e.message); }
});
app.delete('/api/documents/:id', need('documents'), (req, res) => {
  const d = get('SELECT * FROM documents WHERE id = ?', [req.params.id]);
  if (!d) return bad(res, 'Dokument neexistuje.', 404);
  tx(() => {
    for (const f of all("SELECT * FROM files WHERE kind = 'document' AND ref_id = ?", [d.id])) fs.rmSync(path.join(FILES_DIR, f.stored), { force: true });
    run("DELETE FROM files WHERE kind = 'document' AND ref_id = ?", [d.id]);
    run('DELETE FROM documents WHERE id = ?', [d.id]);
  });
  logActivity(req.user, 'Zmazaný dokument', d.title);
  res.json({ ok: true });
});

// ───────────────────────── upozornenia mimo aplikácie ─────────────────────────
const categoriesFor = (row) => {
  const perms = publicUser(row).perms;
  return CATEGORIES.filter((c) => !c.perm || perms[c.perm]).map((c) => ({ key: c.key, label: c.label, hint: c.hint, mode: prefFor(row, c.key) }));
};
function applyPrefs(userId, prefs) {
  const row = get('SELECT notify_prefs FROM users WHERE id = ?', [userId]);
  const cur = jp(row.notify_prefs, {});
  for (const c of CATEGORIES) if (['instant', 'digest', 'off'].includes(prefs[c.key])) cur[c.key] = prefs[c.key];
  run('UPDATE users SET notify_prefs = ? WHERE id = ?', [JSON.stringify(cur), userId]);
}
app.get('/api/notify/settings', (req, res) => {
  const row = get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  res.json({
    email: !!row.notify_email, address: row.email || '', emailConfigured: !!emailMode(),
    vapidPublicKey: vapidPublicKey(), devices: get('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?', [req.user.id]).n,
    minutes: digestMinutes, categories: categoriesFor(row), locked: !!row.notify_locked,
  });
});
app.put('/api/notify/settings', (req, res) => {
  const row = get('SELECT notify_locked FROM users WHERE id = ?', [req.user.id]);
  if (req.body.prefs && row.notify_locked) return bad(res, 'Nastavenie upozornení vám určil servisný admin. Zmeniť ho môže len on.', 403);
  if ('email' in req.body) run('UPDATE users SET notify_email = ? WHERE id = ?', [req.body.email ? 1 : 0, req.user.id]);
  if (req.body.prefs && typeof req.body.prefs === 'object') applyPrefs(req.user.id, req.body.prefs);
  res.json({ ok: true });
});
// Servisný admin určuje iným, kedy im upozornenia chodia.
app.get('/api/users/:id/notify', (req, res) => {
  if (req.user.role !== 'superadmin') return bad(res, 'Toto môže robiť len servisný admin.', 403);
  const row = get('SELECT * FROM users WHERE id = ?', [req.params.id]);
  if (!row) return bad(res, 'Používateľ neexistuje.', 404);
  res.json({ categories: categoriesFor(row), locked: !!row.notify_locked, minutes: digestMinutes, email: !!row.notify_email, hasAddress: !!row.email });
});
app.put('/api/users/:id/notify', (req, res) => {
  if (req.user.role !== 'superadmin') return bad(res, 'Toto môže robiť len servisný admin.', 403);
  const row = get('SELECT * FROM users WHERE id = ?', [req.params.id]);
  if (!row) return bad(res, 'Používateľ neexistuje.', 404);
  if (req.body.prefs && typeof req.body.prefs === 'object') applyPrefs(row.id, req.body.prefs);
  if ('locked' in req.body) run('UPDATE users SET notify_locked = ? WHERE id = ?', [req.body.locked ? 1 : 0, row.id]);
  logActivity(req.user, 'Nastavenie upozornení', `${row.username}: ${JSON.stringify(req.body)}`);
  res.json({ ok: true });
});
app.post('/api/notify/push', (req, res) => {
  const s = req.body.subscription;
  if (!s?.endpoint || !s?.keys?.p256dh || !s?.keys?.auth) return bad(res, 'Neplatné prihlásenie zariadenia.');
  run('INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at) VALUES (?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth', [req.user.id, s.endpoint, s.keys.p256dh, s.keys.auth, now()]);
  res.json({ ok: true });
});
app.delete('/api/notify/push', (req, res) => {
  run('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?', [req.user.id, req.body.endpoint || '']);
  res.json({ ok: true });
});
app.post('/api/notify/test', async (req, res) => {
  const r = await sendTest(req.user);
  if (!r.attempted) return bad(res, 'Nemáte zapnutý žiadny kanál. Zapnite e-mail (s vyplnenou adresou) alebo upozornenia na tomto zariadení.');
  if (!r.delivered) return bad(res, 'Odoslanie zlyhalo. Skontrolujte nastavenie e-mailu na serveri.');
  res.json({ ok: true });
});

// ───────────────────────── oznámenia, prehľad, hľadanie ─────────────────────────
app.get('/api/notifications', (req, res) => {
  res.json({
    notifications: all('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 60', [req.user.id]),
    unread: get('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0', [req.user.id]).n,
  });
});
app.post('/api/notifications/read', (req, res) => {
  if (req.body.id) run('UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?', [req.body.id, req.user.id]);
  else run('UPDATE notifications SET read = 1 WHERE user_id = ?', [req.user.id]);
  res.json({ ok: true });
});
app.get('/api/poll', (req, res) => {
  const u = req.user;
  let chat = 0;
  for (const c of all('SELECT * FROM channels')) {
    if (!channelVisible(u, c)) continue;
    markDelivered(u.id, c.id);
    const lr = get('SELECT last_read FROM channel_reads WHERE channel_id = ? AND user_id = ?', [c.id, u.id])?.last_read || 0;
    chat += get('SELECT COUNT(*) AS n FROM messages WHERE channel_id = ? AND id > ? AND user_id != ?', [c.id, lr, u.id]).n;
  }
  const pending = all("SELECT * FROM requests WHERE status = 'pending'").filter((r) => canDecide(u, r)).length;
  const waiting = all("SELECT * FROM tasks WHERE status = 'waiting' AND holder_dept = ?", [u.dept]).length;
  res.json({
    notifications: get('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0', [u.id]).n,
    chat, pending, waiting,
    urgent: get('SELECT id, text, link FROM notifications WHERE user_id = ? AND read = 0 AND important = 1 ORDER BY id DESC LIMIT 1', [u.id]),
    rev: get('SELECT COALESCE(MAX(updated_at), \'\') AS r FROM tasks').r,
  });
});

app.get('/api/dashboard', (req, res) => {
  const u = req.user;
  const t0 = today();
  const d = new Date(); const dow = (d.getUTCDay() + 6) % 7;
  const monday = new Date(d); monday.setUTCDate(d.getUTCDate() - dow);
  const sunday = new Date(monday); sunday.setUTCDate(monday.getUTCDate() + 6);
  const wk0 = monday.toISOString().slice(0, 10); const wk1 = sunday.toISOString().slice(0, 10);
  const open = all(`${TASK_SQL} WHERE t.status != 'done'`).filter((t) => canSeeTask(u, t)).map(taskOut);
  const mine = open.filter((t) => t.assignee_id === u.id);
  const forMyDept = open.filter((t) => t.status === 'waiting' && t.holder_dept === u.dept);
  const waitingOnOthers = open.filter((t) => t.status === 'waiting' && t.holder_dept !== u.dept && (t.owner_dept === u.dept || t.creator_id === u.id));
  const overdue = open.filter((t) => t.due && t.due < t0);
  res.json({
    mine, forMyDept, waitingOnOthers,
    overdue: overdue.length,
    counts: Object.fromEntries(STATUSES.map((s) => [s, open.filter((t) => t.status === s).length])),
    away: all("SELECT e.*, u.name AS user_name FROM events e LEFT JOIN users u ON u.id = e.user_id WHERE e.type IN ('vacation','sick') AND substr(e.start,1,10) <= ? AND substr(COALESCE(e.end,e.start),1,10) >= ? ORDER BY e.start", [wk1, wk0]),
    upcoming: all("SELECT e.*, u.name AS user_name FROM events e LEFT JOIN users u ON u.id = e.user_id WHERE substr(COALESCE(e.end,e.start),1,10) >= ? AND e.type NOT IN ('vacation','sick') ORDER BY e.start LIMIT 6", [t0]),
    hoursWeek: get('SELECT COALESCE(SUM(hours),0) AS h FROM worklogs WHERE user_id = ? AND day >= ? AND day <= ?', [u.id, wk0, wk1]).h,
    hoursMonth: get('SELECT COALESCE(SUM(hours),0) AS h FROM worklogs WHERE user_id = ? AND substr(day,1,7) = ?', [u.id, t0.slice(0, 7)]).h,
    certsExpiring: u.perms.people
      ? all("SELECT c.*, p.name AS person_name FROM certs c JOIN people p ON p.id = c.person_id WHERE p.status = 'active' AND c.valid_to IS NOT NULL AND c.valid_to <= date('now', '+45 day') ORDER BY c.valid_to LIMIT 8") : [],
    invoicesDue: u.perms.finance
      ? all("SELECT * FROM finance_items WHERE kind = 'expense' AND status IN ('new','review','approved') AND due IS NOT NULL AND due <= date('now', '+10 day') ORDER BY due LIMIT 8") : [],
  });
});

app.get('/api/search', (req, res) => {
  const q = `%${String(req.query.q || '').trim().replace(/[%_]/g, '')}%`;
  if (q.length < 3) return res.json({ tasks: [], people: [], documents: [] });
  res.json({
    tasks: all(`${TASK_SQL} WHERE t.title LIKE ? OR t.description LIKE ? ORDER BY t.updated_at DESC LIMIT 12`, [q, q]).filter((t) => canSeeTask(req.user, t)).map(taskOut),
    people: req.user.perms.people ? all('SELECT id, name, position, dept FROM people WHERE name LIKE ? OR position LIKE ? LIMIT 8', [q, q])
      : all('SELECT id, name, title AS position, dept FROM users WHERE active = 1 AND (name LIKE ? OR title LIKE ?) LIMIT 8', [q, q]),
    documents: all('SELECT * FROM documents WHERE title LIKE ? OR category LIKE ? LIMIT 8', [q, q]).filter((d) => docVisible(req.user, d)),
  });
});

app.get('/api/activity', need('activity'), (req, res) => {
  res.json({ activity: all('SELECT * FROM activity ORDER BY id DESC LIMIT 300') });
});

app.use('/api', (req, res) => bad(res, 'Neznáma akcia.', 404));

// ───────────────────────── denné upozornenia ─────────────────────────
function dailyJob() {
  try {
    const t0 = today();
    for (const t of all("SELECT * FROM tasks WHERE status != 'done' AND due IS NOT NULL AND due <= date('now', '+1 day')")) {
      const text = t.due < t0 ? `Úloha je po termíne: ${t.title}` : `Termín úlohy je do zajtra: ${t.title}`;
      const who = t.assignee_id ? [t.assignee_id] : [t.creator_id];
      notify(who, text, `#/board?task=${t.id}`, `due:${t.id}:${t0}`);
    }
    for (const c of all("SELECT c.*, p.name AS pname FROM certs c JOIN people p ON p.id = c.person_id WHERE p.status = 'active' AND c.valid_to IS NOT NULL AND c.valid_to <= date('now', '+30 day')")) {
      notify(usersWith('peopleEdit'), `Končí platnosť: ${c.name} (${c.pname}) – ${c.valid_to}`, '#/people', `cert:${c.id}:${t0.slice(0, 7)}`);
    }
    for (const f of all("SELECT * FROM finance_items WHERE kind = 'expense' AND status IN ('new','review','approved') AND due IS NOT NULL AND due <= date('now', '+3 day')")) {
      notify(usersWith('financeEdit'), `Blíži sa splatnosť: ${f.title} (${f.amount} €) – ${f.due}`, '#/finance', `inv:${f.id}:${t0}`);
    }
  } catch (e) { console.error('[daily]', e.message); }
}
startDigest();
dailyJob();
setInterval(dailyJob, 60 * 60 * 1000).unref();

// ───────────────────────── frontend ─────────────────────────
const dist = path.join(__dirname, '..', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { maxAge: '1h', index: false }));
  app.get('/{*splat}', (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err, req, res, next) => {
  console.error(`[chyba] ${req.method} ${req.originalUrl}`, err);
  if (res.headersSent) return next(err);
  const code = Number(err.status || err.statusCode);
  const status = code >= 400 && code < 500 ? code : 500;
  // servisný admin vidí aj technický dôvod, aby sa chyba dala dohľadať
  const detail = req.user?.role === 'superadmin' ? ` (${req.method} ${req.path}: ${String(err.message || err).slice(0, 160)})` : '';
  res.status(status).json({ error: `${status === 413 ? 'Požiadavka je príliš veľká.' : 'Na serveri nastala chyba. Skúste to znova.'}${detail}` });
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Delure beží na porte ${port}, dáta: ${DATA_DIR}`));
