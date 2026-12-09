// Upozornenia mimo aplikácie: e-mail a push na telefón.
// Ak sa používateľ na oznámenie nepozrie do DIGEST_MINUTES minút, pošle sa mu JEDNA správa
// so všetkým, čo mu medzitým pribudlo. Ďalšia môže prísť najskôr, keď sa nahromadí nové
// neprečítané oznámenie a opäť uplynie interval.
import nodemailer from 'nodemailer';
import * as webpush from 'web-push';
import { all, get, run, now, getSetting, setSetting } from './db.js';

const MINUTES = Math.max(1, Number(process.env.DIGEST_MINUTES) || 30);

// ── Druhy oznámení a nastavenie používateľa: instant (hneď) | digest (súhrn) | off (len v aplikácii) ──
export const CATEGORIES = [
  { key: 'task', label: 'Úlohy', hint: 'pridelené vám, odovzdané vášmu oddeleniu, dokončené' },
  { key: 'comment', label: 'Komentáre pri úlohách', hint: 'nový komentár alebo označenie @ pri úlohe' },
  { key: 'mention', label: 'Označenia v chate', hint: '@meno v kanáloch' },
  { key: 'dm', label: 'Priame správy', hint: 'správy od kolegov' },
  { key: 'request', label: 'Žiadosti a schvaľovanie', hint: 'nové žiadosti a rozhodnutia' },
  { key: 'deadline', label: 'Blížiace sa termíny', hint: 'úlohy po termíne alebo do zajtra' },
  { key: 'calendar', label: 'Udalosti v kalendári', hint: 'nová udalosť, ktorá sa vás týka' },
  { key: 'hr', label: 'Školenia a HR', hint: 'končiaca platnosť školení', perm: 'peopleEdit' },
  { key: 'finance', label: 'Financie', hint: 'blížiace sa splatnosti a schválenia', perm: 'financeEdit' },
  { key: 'payroll', label: 'Výplaty', hint: 'vaša výplata bola vyplatená' },
];
export function categoryOf({ text = '', link = '', nkey = '', important = 0 }) {
  if (important) return 'important';
  const k = nkey || '';
  if (k.startsWith('dm:')) return 'dm';
  if (k.startsWith('due:')) return 'deadline';
  if (k.startsWith('cert:')) return 'hr';
  if (k.startsWith('inv:')) return 'finance';
  const l = link || '';
  if (l.startsWith('#/chat')) return 'mention';
  if (l.startsWith('#/requests')) return 'request';
  if (l.startsWith('#/calendar')) return 'calendar';
  if (l.startsWith('#/people')) return 'hr';
  if (l.startsWith('#/finance')) return 'finance';
  if (l.startsWith('#/me')) return 'payroll';
  if (l.startsWith('#/board')) return /komentár|spomenul|k súboru/i.test(text) ? 'comment' : 'task';
  return 'task';
}
export function prefFor(userRow, cat) {
  if (cat === 'important') return 'instant';
  let p = {};
  try { p = JSON.parse(userRow.notify_prefs || '{}'); } catch { /* ignore */ }
  return ['instant', 'digest', 'off'].includes(p[cat]) ? p[cat] : 'digest';
}

export const appUrl = () => {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, '');
  if (process.env.RAILWAY_PUBLIC_DOMAIN) return `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`;
  return 'http://localhost:3000';
};

// ── VAPID kľúče pre push (vytvoria sa raz a uložia do databázy) ──
let vapid;
function ensureVapid() {
  if (vapid) return vapid;
  let pub = process.env.VAPID_PUBLIC_KEY || getSetting('vapid_public');
  let priv = process.env.VAPID_PRIVATE_KEY || getSetting('vapid_private');
  if (!pub || !priv) {
    const k = webpush.generateVAPIDKeys();
    pub = k.publicKey; priv = k.privateKey;
    setSetting('vapid_public', pub); setSetting('vapid_private', priv);
  }
  const subject = appUrl().startsWith('https://') ? appUrl() : 'mailto:noreply@example.com';
  webpush.setVapidDetails(subject, pub, priv);
  vapid = { pub, priv };
  return vapid;
}
export const vapidPublicKey = () => ensureVapid().pub;

// ── E-mail: Resend (HTTPS API) alebo SMTP ──
export const emailMode = () => (process.env.RESEND_API_KEY ? 'resend' : process.env.SMTP_HOST ? 'smtp' : null);
let transport;
async function sendEmail(to, subject, text, html) {
  const from = process.env.MAIL_FROM || process.env.SMTP_FROM || process.env.SMTP_USER;
  if (!from) throw new Error('Chýba MAIL_FROM.');
  if (emailMode() === 'resend') {
    const r = await fetch(process.env.RESEND_API_URL || 'https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, text, html }),
    });
    if (!r.ok) throw new Error(`Resend ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return;
  }
  if (emailMode() === 'smtp') {
    transport ||= nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
    await transport.sendMail({ from, to, subject, text, html });
    return;
  }
  throw new Error('E-mail nie je nastavený.');
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const plural = (n, one, few, many) => (n === 1 ? one : n >= 2 && n <= 4 ? few : many);

function compose(user, items) {
  const n = items.length;
  const head = n === 1 ? 'Máte 1 nové oznámenie' : `Máte ${n} ${plural(n, 'nové oznámenie', 'nové oznámenia', 'nových oznámení')}`;
  const shown = items.slice(0, 10);
  const more = n - shown.length;
  const url = appUrl();
  const text = [`${head} v Delure.`, '', ...shown.map((i) => `• ${i.text}`), more > 0 ? `… a ďalších ${more}` : '', '', `Otvoriť: ${url}`].filter((l) => l !== null).join('\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#18211e;max-width:520px">
    <h2 style="margin:0 0 12px">${esc(head)}</h2>
    <p style="margin:0 0 8px">Dobrý deň, ${esc(user.name.split(' ')[0])}. Na tieto oznámenia ste sa nepozreli viac ako ${MINUTES} minút, preto vám ich posielame naraz:</p>
    <ul style="padding-left:18px">${shown.map((i) => `<li style="margin:4px 0">${esc(i.text)}</li>`).join('')}</ul>
    ${more > 0 ? `<p>… a ďalších ${more}</p>` : ''}
    <p><a href="${esc(url)}" style="background:#18211e;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;display:inline-block">Otvoriť Delure</a></p>
  </div>`;
  const pushBody = n === 1 ? shown[0].text : `${shown[0].text} (+ ${n - 1} ďalších)`;
  return { head, text, html, pushBody, url };
}

async function sendPush(userId, payload) {
  ensureVapid();
  const subs = all('SELECT * FROM push_subscriptions WHERE user_id = ?', [userId]);
  let ok = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 3600, urgency: 'normal' });
      ok++;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) run('DELETE FROM push_subscriptions WHERE id = ?', [s.id]);
      else console.error('[push]', e.statusCode || e.message);
    }
  }
  return ok;
}

// Pošle súhrn. Vráti, či sa podarilo doručiť aspoň jedným kanálom (alebo či používateľ nemá žiadny kanál).
async function deliver(user, items) {
  const c = compose(user, items);
  const results = [];
  if (user.notify_email && user.email && emailMode()) {
    try { await sendEmail(user.email, `Delure: ${c.head.toLowerCase()}`, c.text, c.html); results.push(true); } catch (e) { console.error('[email]', e.message); results.push(false); }
  }
  const pushed = await sendPush(user.id, { title: 'Delure', body: `${c.head}: ${c.pushBody}`, tag: 'delure-digest', url: c.url, count: items.length });
  if (pushed > 0) results.push(true);
  return { attempted: results.length, delivered: results.some(Boolean) };
}

let running = false;
export async function digestJob() {
  if (running) return;
  running = true;
  try {
    const cutoff = new Date(Date.now() - MINUTES * 60000).toISOString();
    const since = new Date(Date.now() - 24 * 3600000).toISOString();
    const due = all('SELECT DISTINCT user_id FROM notifications WHERE read = 0 AND digested = 0 AND created_at <= ? AND created_at > ?', [cutoff, since]);
    for (const { user_id } of due) {
      const user = get('SELECT * FROM users WHERE id = ? AND active = 1', [user_id]);
      if (!user) continue;
      // všetko neprečítané a ešte neodoslané, aj to novšie, aby bol súhrn aktuálny
      const items = all('SELECT * FROM notifications WHERE user_id = ? AND read = 0 AND digested = 0 AND created_at > ? ORDER BY id', [user_id, since])
        .filter((i) => prefFor(user, categoryOf(i)) !== 'off');
      if (!items.length) continue;
      const r = await deliver(user, items);
      if (r.delivered) run(`UPDATE notifications SET digested = 1 WHERE id IN (${items.map(() => '?').join(',')})`, items.map((i) => i.id));
    }
  } catch (e) {
    console.error('[digest]', e.message);
  } finally {
    running = false;
  }
}

// Okamžité upozornenie (dôležitá správa), obchádza 30-minútové čakanie.
export async function sendImmediate(userRow, { title, text, url, tag, important = false }) {
  const results = [];
  if (userRow.notify_email && userRow.email && emailMode()) {
    const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#18211e;max-width:520px">
      <h2 style="margin:0 0 12px;color:${important ? '#c0392b' : '#18211e'}">${esc(important ? title : 'Nové oznámenie')}</h2>
      <p style="white-space:pre-wrap;margin:0 0 14px">${esc(text)}</p>
      <p><a href="${esc(url)}" style="background:#18211e;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;display:inline-block">Otvoriť Delure</a></p></div>`;
    try { await sendEmail(userRow.email, `Delure: ${important ? title : text.replace(/\s+/g, ' ').slice(0, 80)}`, `${title}\n\n${text}\n\n${url}`, html); results.push(true); } catch (e) { console.error('[email]', e.message); results.push(false); }
  }
  const pushed = await sendPush(userRow.id, { title, body: text, tag: tag || 'delure-instant', url, important });
  if (pushed > 0) results.push(true);
  return results.some(Boolean);
}

export async function sendTest(user) {
  const items = [{ text: 'Toto je skúšobné oznámenie. Ak ho vidíte, upozornenia fungujú.' }];
  const row = get('SELECT * FROM users WHERE id = ?', [user.id]);
  const r = await deliver(row, items);
  return r;
}

export function startDigest() {
  ensureVapid();
  setInterval(digestJob, 60 * 1000).unref();
  console.log(`[notify] Súhrn upozornení po ${MINUTES} min. E-mail: ${emailMode() || 'nenastavený'}`);
}

export const digestMinutes = MINUTES;
