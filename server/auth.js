import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { get, run, getSetting, setSetting, now } from './db.js';

export const DEPTS = {
  technik: 'Technik',
  administrativa: 'Administratíva',
  financie: 'Financie',
  vedenie: 'Vedenie',
};

export const PERMISSIONS = {
  finance: 'Vidí financie (náklady, faktúry, grafy)',
  financeEdit: 'Upravuje a schvaľuje financie',
  payroll: 'Vidí a spravuje výplaty',
  people: 'Vidí osobné údaje zamestnancov (HR)',
  peopleEdit: 'Upravuje zamestnancov a školenia',
  documents: 'Spravuje dokumenty (nahrávanie, mazanie)',
  approve: 'Schvaľuje žiadosti',
  hoursAll: 'Vidí odpracované hodiny všetkých',
  manageUsers: 'Spravuje používateľov',
  activity: 'Vidí históriu zmien',
  techApp: 'Má prístup do technického systému (odkaz)',
  configApp: 'Má prístup ku konfigurátoru cenových ponúk (odkaz)',
};

const ALL = Object.fromEntries(Object.keys(PERMISSIONS).map((k) => [k, true]));
const NONE = Object.fromEntries(Object.keys(PERMISSIONS).map((k) => [k, false]));

export function defaultPerms(role, dept) {
  if (role === 'superadmin') return { ...ALL };
  if (role === 'admin') return { ...ALL };
  const p = { ...NONE };
  if (dept === 'technik') p.techApp = true;
  if (dept === 'administrativa' || dept === 'financie') p.configApp = true;
  if (dept === 'administrativa') Object.assign(p, { people: true, peopleEdit: true, documents: true, approve: true, hoursAll: true });
  if (dept === 'financie') Object.assign(p, { finance: true, financeEdit: true, payroll: true, approve: true, hoursAll: true });
  if (dept === 'vedenie') Object.assign(p, ALL, { manageUsers: false });
  return p;
}

let SECRET;
export const COOKIE = 'delure_session';

export function initAuth() {
  SECRET = process.env.JWT_SECRET || getSetting('jwt_secret');
  if (!SECRET) {
    SECRET = crypto.randomBytes(48).toString('hex');
    setSetting('jwt_secret', SECRET);
  }
  const ex = get("SELECT id FROM users WHERE role = 'superadmin' LIMIT 1");
  if (!ex) {
    const username = process.env.ADMIN_USERNAME || 'servisadmin';
    let password = process.env.ADMIN_PASSWORD;
    if (!password) {
      password = crypto.randomBytes(9).toString('base64url');
      console.log(`[auth] ADMIN_PASSWORD nie je nastavené. Dočasné heslo pre "${username}": ${password}`);
    }
    run(
      'INSERT INTO users (username, name, password_hash, role, dept, title, perms, created_at) VALUES (?,?,?,?,?,?,?,?)',
      [username, 'Servisný admin', bcrypt.hashSync(password, 10), 'superadmin', 'vedenie', 'Servisný administrátor', '{}', now()],
    );
    console.log(`[auth] Vytvorený servisný admin "${username}"`);
  }
}

export function publicUser(row) {
  if (!row) return null;
  let custom = {};
  try { custom = JSON.parse(row.perms || '{}'); } catch { /* ignore */ }
  const perms = { ...defaultPerms(row.role, row.dept), ...custom };
  if (row.role === 'superadmin') Object.assign(perms, ALL);
  return {
    id: row.id, username: row.username, name: row.name, role: row.role, dept: row.dept,
    title: row.title, phone: row.phone, email: row.email, active: !!row.active,
    perms, customPerms: custom, lastLogin: row.last_login, createdAt: row.created_at,
  };
}

export const hashPassword = (pw) => bcrypt.hashSync(pw, 10);

export function login(username, password) {
  const row = get('SELECT * FROM users WHERE LOWER(username) = LOWER(?)', [String(username || '').trim()]);
  if (!row || !row.active) return null;
  if (!bcrypt.compareSync(String(password || ''), row.password_hash)) return null;
  run('UPDATE users SET last_login = ? WHERE id = ?', [now(), row.id]);
  const token = jwt.sign({ uid: row.id, pv: row.password_hash.slice(-10) }, SECRET, { expiresIn: '14d' });
  return { token, user: publicUser(row) };
}

export function authMiddleware(req, res, next) {
  const token = req.cookies?.[COOKIE];
  if (!token) return res.status(401).json({ error: 'Nie ste prihlásený.' });
  try {
    const d = jwt.verify(token, SECRET);
    const row = get('SELECT * FROM users WHERE id = ?', [d.uid]);
    if (!row || !row.active || row.password_hash.slice(-10) !== d.pv) {
      return res.status(401).json({ error: 'Relácia vypršala, prihláste sa znova.' });
    }
    req.user = publicUser(row);
    next();
  } catch {
    res.status(401).json({ error: 'Relácia vypršala, prihláste sa znova.' });
  }
}

export const isAdmin = (u) => u.role === 'superadmin' || u.role === 'admin';

export const need = (perm) => (req, res, next) =>
  req.user.perms[perm] ? next() : res.status(403).json({ error: 'Na túto akciu nemáte oprávnenie.' });
