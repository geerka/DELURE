// Jediný súbor SQLite (node:sqlite) + priečinok na nahrané súbory.
import { DatabaseSync } from 'node:sqlite';
import fs from 'fs';
import path from 'path';

// Na Railway sa databáza (SQLite) a súbory ukladajú do /data (pripojený Volume).
const onRailway = !!(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PROJECT_ID);
export const DATA_DIR = path.resolve(
  process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || (onRailway ? '/data' : './data'),
);
export const FILES_DIR = path.join(DATA_DIR, 'files');
fs.mkdirSync(FILES_DIR, { recursive: true });

const sqlite = new DatabaseSync(path.join(DATA_DIR, 'spojka.db'));
sqlite.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

export const now = () => new Date().toISOString();

export const all = (sql, p = []) => sqlite.prepare(sql).all(...p);
export const get = (sql, p = []) => sqlite.prepare(sql).get(...p) || null;
export const run = (sql, p = []) => {
  const r = sqlite.prepare(sql).run(...p);
  return { id: Number(r.lastInsertRowid), changes: Number(r.changes) };
};
export const tx = (fn) => {
  sqlite.exec('BEGIN');
  try {
    const r = fn();
    sqlite.exec('COMMIT');
    return r;
  } catch (e) {
    sqlite.exec('ROLLBACK');
    throw e;
  }
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  dept TEXT NOT NULL DEFAULT 'technik',
  title TEXT,
  phone TEXT,
  email TEXT,
  perms TEXT NOT NULL DEFAULT '{}',
  active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER,
  created_at TEXT NOT NULL,
  last_login TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'new',
  priority TEXT NOT NULL DEFAULT 'normal',
  owner_dept TEXT,
  holder_dept TEXT,
  assignee_id INTEGER,
  creator_id INTEGER,
  due TEXT,
  estimate_h REAL,
  labels TEXT NOT NULL DEFAULT '[]',
  checklist TEXT NOT NULL DEFAULT '[]',
  confidential INTEGER NOT NULL DEFAULT 0,
  request_id INTEGER,
  position REAL NOT NULL DEFAULT 0,
  waiting_since TEXT,
  done_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS worklogs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  task_id INTEGER,
  day TEXT NOT NULL,
  hours REAL NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_wl_day ON worklogs(day);
CREATE INDEX IF NOT EXISTS ix_wl_task ON worklogs(task_id);

CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  ref_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  mime TEXT,
  size INTEGER,
  stored TEXT NOT NULL,
  uploaded_by INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'other',
  start TEXT NOT NULL,
  end TEXT,
  user_id INTEGER,
  note TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS channels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'channel',
  depts TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS channel_members (
  channel_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  PRIMARY KEY (channel_id, user_id)
);
CREATE TABLE IF NOT EXISTS channel_reads (
  channel_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  last_read INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (channel_id, user_id)
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_msgs_channel ON messages(channel_id, id);

CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending',
  requester_id INTEGER NOT NULL,
  approver_dept TEXT NOT NULL,
  decided_by INTEGER,
  decision_note TEXT,
  decided_at TEXT,
  task_id INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS finance_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  amount REAL NOT NULL DEFAULT 0,
  category TEXT,
  supplier TEXT,
  day TEXT,
  due TEXT,
  status TEXT NOT NULL DEFAULT 'new',
  note TEXT,
  requested_by INTEGER,
  decided_by INTEGER,
  paid_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS people (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  position TEXT,
  dept TEXT,
  phone TEXT,
  email TEXT,
  start_date TEXT,
  end_date TEXT,
  contract TEXT,
  hourly_rate REAL,
  status TEXT NOT NULL DEFAULT 'active',
  note TEXT,
  user_id INTEGER,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS certs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  valid_to TEXT
);

CREATE TABLE IF NOT EXISTS payroll (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER NOT NULL,
  period TEXT NOT NULL,
  base REAL NOT NULL DEFAULT 0,
  hours REAL NOT NULL DEFAULT 0,
  bonus REAL NOT NULL DEFAULT 0,
  deductions REAL NOT NULL DEFAULT 0,
  levies REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft',
  note TEXT,
  paid_at TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL,
  UNIQUE (person_id, period)
);

CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  category TEXT,
  visibility TEXT NOT NULL DEFAULT 'all',
  note TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  uploaded_by INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  link TEXT,
  nkey TEXT,
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_notif_key ON notifications(user_id, nkey) WHERE nkey IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_notif_user ON notifications(user_id, read);

CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  user_id INTEGER,
  username TEXT,
  action TEXT NOT NULL,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS ix_tasks_status ON tasks(status, position);
`;

sqlite.exec(SCHEMA);

// ── Migrácie pre už existujúce databázy ──
const hasCol = (table, col) => all(`PRAGMA table_info(${table})`).some((c) => c.name === col);
if (!hasCol('notifications', 'digested')) sqlite.exec('ALTER TABLE notifications ADD COLUMN digested INTEGER NOT NULL DEFAULT 0');
if (!hasCol('users', 'notify_email')) sqlite.exec('ALTER TABLE users ADD COLUMN notify_email INTEGER NOT NULL DEFAULT 1');
if (!hasCol('messages', 'attachments')) sqlite.exec("ALTER TABLE messages ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]'");
if (!hasCol('messages', 'audio_file')) {
  sqlite.exec('ALTER TABLE messages ADD COLUMN audio_file TEXT');
  sqlite.exec('ALTER TABLE messages ADD COLUMN audio_mime TEXT');
  sqlite.exec('ALTER TABLE messages ADD COLUMN audio_secs INTEGER');
  sqlite.exec('ALTER TABLE messages ADD COLUMN transcript TEXT');
}
if (!hasCol('messages', 'audio_peaks')) {
  sqlite.exec('ALTER TABLE messages ADD COLUMN audio_peaks TEXT');
  sqlite.exec("ALTER TABLE messages ADD COLUMN transcript_state TEXT NOT NULL DEFAULT 'none'");
}
if (!hasCol('messages', 'edited_at')) sqlite.exec('ALTER TABLE messages ADD COLUMN edited_at TEXT');
sqlite.exec(`CREATE TABLE IF NOT EXISTS message_reactions (
  message_id INTEGER NOT NULL, user_id INTEGER NOT NULL, emoji TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (message_id, user_id)
)`);
sqlite.exec(`CREATE TABLE IF NOT EXISTS polls (
  id INTEGER PRIMARY KEY AUTOINCREMENT, message_id INTEGER NOT NULL UNIQUE, question TEXT NOT NULL,
  multi INTEGER NOT NULL DEFAULT 0, closed INTEGER NOT NULL DEFAULT 0, created_by INTEGER, created_at TEXT NOT NULL
)`);
sqlite.exec(`CREATE TABLE IF NOT EXISTS poll_options (
  id INTEGER PRIMARY KEY AUTOINCREMENT, poll_id INTEGER NOT NULL, text TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0
)`);
sqlite.exec(`CREATE TABLE IF NOT EXISTS poll_votes (
  poll_id INTEGER NOT NULL, option_id INTEGER NOT NULL, user_id INTEGER NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (option_id, user_id)
)`);
if (!hasCol('messages', 'transcript_err')) {
  sqlite.exec('ALTER TABLE messages ADD COLUMN transcript_err TEXT');
  sqlite.exec('ALTER TABLE messages ADD COLUMN transcript_started TEXT');
}
if (!hasCol('users', 'autocorrect')) sqlite.exec('ALTER TABLE users ADD COLUMN autocorrect INTEGER NOT NULL DEFAULT 0');
if (!hasCol('messages', 'body_orig')) sqlite.exec('ALTER TABLE messages ADD COLUMN body_orig TEXT');
sqlite.exec(`CREATE TABLE IF NOT EXISTS file_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, file_id INTEGER NOT NULL, user_id INTEGER NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL
)`);
sqlite.exec('CREATE INDEX IF NOT EXISTS ix_file_comments ON file_comments(file_id, id)');
if (!hasCol('messages', 'reply_to')) sqlite.exec('ALTER TABLE messages ADD COLUMN reply_to INTEGER');
if (!hasCol('messages', 'deleted')) sqlite.exec('ALTER TABLE messages ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0');
if (!hasCol('messages', 'important')) sqlite.exec('ALTER TABLE messages ADD COLUMN important INTEGER NOT NULL DEFAULT 0');
if (!hasCol('notifications', 'important')) sqlite.exec('ALTER TABLE notifications ADD COLUMN important INTEGER NOT NULL DEFAULT 0');
if (!hasCol('channel_reads', 'last_delivered')) sqlite.exec('ALTER TABLE channel_reads ADD COLUMN last_delivered INTEGER NOT NULL DEFAULT 0');
if (!hasCol('users', 'notify_prefs')) sqlite.exec("ALTER TABLE users ADD COLUMN notify_prefs TEXT NOT NULL DEFAULT '{}'");
if (!hasCol('users', 'notify_locked')) sqlite.exec('ALTER TABLE users ADD COLUMN notify_locked INTEGER NOT NULL DEFAULT 0');
if (!hasCol('users', 'quota_mb')) sqlite.exec('ALTER TABLE users ADD COLUMN quota_mb INTEGER');
sqlite.exec(`CREATE TABLE IF NOT EXISTS cloud_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  mime TEXT,
  size INTEGER NOT NULL,
  stored TEXT NOT NULL,
  folder TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
)`);
sqlite.exec('CREATE INDEX IF NOT EXISTS ix_cloud_user ON cloud_files(user_id)');
// verzie súborov (cloud_files.stored/size/mime vždy ukazujú na poslednú verziu) a editori
sqlite.exec(`CREATE TABLE IF NOT EXISTS cloud_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id INTEGER NOT NULL,
  n INTEGER NOT NULL,
  stored TEXT NOT NULL,
  size INTEGER NOT NULL,
  mime TEXT,
  note TEXT NOT NULL DEFAULT '',
  source TEXT,
  user_id INTEGER,
  created_at TEXT NOT NULL
)`);
sqlite.exec('CREATE UNIQUE INDEX IF NOT EXISTS ix_cloud_ver ON cloud_versions(file_id, n)');
sqlite.exec('CREATE TABLE IF NOT EXISTS cloud_editors (file_id INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY (file_id, user_id))');
sqlite.exec(`INSERT INTO cloud_versions (file_id, n, stored, size, mime, user_id, created_at)
  SELECT id, 1, stored, size, mime, user_id, created_at FROM cloud_files WHERE id NOT IN (SELECT file_id FROM cloud_versions)`);
sqlite.exec(`CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL
)`);

export function getSetting(key) {
  return get('SELECT value FROM settings WHERE key = ?', [key])?.value ?? null;
}
export function setSetting(key, value) {
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, value]);
}

export function logActivity(user, action, detail = '') {
  run('INSERT INTO activity (ts, user_id, username, action, detail) VALUES (?,?,?,?,?)', [
    now(), user?.id ?? null, user?.username ?? null, action, String(detail).slice(0, 500),
  ]);
}
