// Cloud: verzie súborov, zdieľanie na úpravy, úprava a tvorba dokumentov (txt, csv, xlsx, docx, pdf)
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';
import { fileURLToPath } from 'url';
import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import HTMLtoDOCX from 'html-to-docx';
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { all, get, run, tx, now, FILES_DIR, logActivity } from './db.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FONT_DIR = path.join(HERE, '..', 'node_modules', 'dejavu-fonts-ttf', 'ttf');
const MAX_EDIT_BYTES = 8 * 1024 * 1024;
const KEEP_VERSIONS = 30;
const MIME = {
  txt: 'text/plain', md: 'text/markdown', csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
};
const TEXT_EXT = ['txt', 'md', 'log', 'json', 'xml', 'ini', 'yml', 'yaml', 'srt'];

export const extOf = (name) => (String(name).split('.').pop() || '').toLowerCase();
export function kindOf(name) {
  const e = extOf(name);
  if (TEXT_EXT.includes(e)) return 'text';
  if (e === 'csv') return 'csv';
  if (['xlsx'].includes(e)) return 'xlsx';
  if (e === 'docx') return 'docx';
  if (e === 'pdf') return 'pdf';
  return null;
}

// ───────── tvorba PDF z textu (nadpisy: "# ", "## ") ─────────
async function textToPdf(text) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const regular = await pdf.embedFont(fs.readFileSync(path.join(FONT_DIR, 'DejaVuSans.ttf')), { subset: true });
  const bold = await pdf.embedFont(fs.readFileSync(path.join(FONT_DIR, 'DejaVuSans-Bold.ttf')), { subset: true });
  const W = 595.28; const H = 841.89; const M = 56;
  let page = pdf.addPage([W, H]); let y = H - M;
  const ensure = (h) => { if (y - h < M) { page = pdf.addPage([W, H]); y = H - M; } };
  const wrap = (line, font, size) => {
    const out = []; let cur = '';
    for (const word of line.split(/(\s+)/)) {
      const t = cur + word;
      if (font.widthOfTextAtSize(t, size) <= W - 2 * M || !cur) {
        if (font.widthOfTextAtSize(word, size) > W - 2 * M) { // veľmi dlhé slovo: rozdeliť po znakoch
          for (const ch of word) { if (font.widthOfTextAtSize(cur + ch, size) > W - 2 * M) { out.push(cur); cur = ch; } else cur += ch; }
        } else cur = t;
      } else { out.push(cur.trimEnd()); cur = word.trimStart(); }
    }
    out.push(cur); return out;
  };
  for (const raw of String(text).replace(/\r/g, '').split('\n')) {
    let size = 11; let font = regular; let line = raw; let gap = 3;
    if (raw.startsWith('## ')) { size = 14; font = bold; line = raw.slice(3); gap = 6; } else if (raw.startsWith('# ')) { size = 18; font = bold; line = raw.slice(2); gap = 8; }
    line = line.replace(/\t/g, '    ');
    if (!line.trim()) { y -= size * 0.9; continue; }
    if (gap > 3) y -= gap;
    for (const l of wrap(line, font, size)) {
      ensure(size * 1.4);
      y -= size * 1.25;
      // znaky mimo fontu by hodili chybu: nahradiť
      let safe = l; try { font.encodeText(safe); } catch { safe = [...l].map((ch) => { try { font.encodeText(ch); return ch; } catch { return '?'; } }).join(''); }
      page.drawText(safe, { x: M, y, size, font, color: rgb(0.1, 0.1, 0.12) });
    }
    y -= gap > 3 ? 2 : 0;
  }
  return Buffer.from(await pdf.save());
}

// ───────── CSV ─────────
function parseCsv(text) {
  const first = text.split('\n')[0] || '';
  const delim = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : (first.includes('\t') && !first.includes(',') ? '\t' : ',');
  const rows = []; let row = []; let cur = ''; let q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === delim) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return { rows, delim };
}
const toCsv = (rows, delim) => `﻿${rows.map((r) => r.map((v) => { const s = v == null ? '' : String(v); return /["\r\n]/.test(s) || s.includes(delim) ? `"${s.replace(/"/g, '""')}"` : s; }).join(delim)).join('\r\n')}\r\n`;

// ───────── XLSX ─────────
const cellOut = (v) => {
  if (v == null) return '';
  if (typeof v === 'object') {
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if ('formula' in v || 'sharedFormula' in v) return v.formula ? `=${v.formula}` : (v.result ?? '');
    if (v.richText) return v.richText.map((r) => r.text).join('');
    if (v.text) return String(v.text);
    if ('result' in v) return v.result ?? '';
    return String(v);
  }
  return v;
};
const cellIn = (v) => {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') return v;
  const s = String(v);
  if (/^=.+/.test(s)) return { formula: s.slice(1) };
  if (/^-?\d+([.,]\d+)?$/.test(s.trim()) && s.trim().length < 16 && !/^0\d/.test(s.trim())) return Number(s.trim().replace(',', '.'));
  return s;
};
async function readXlsx(buf) {
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf);
  return wb.worksheets.slice(0, 8).map((ws) => {
    const rows = []; const maxR = Math.min(ws.rowCount, 2000); const maxC = Math.min(ws.columnCount, 60);
    for (let r = 1; r <= maxR; r++) { const row = ws.getRow(r); const out = []; for (let c = 1; c <= maxC; c++) out.push(cellOut(row.getCell(c).value)); rows.push(out); }
    return { name: ws.name, rows };
  });
}
async function writeXlsx(origBuf, sheets) {
  const wb = new ExcelJS.Workbook();
  if (origBuf) await wb.xlsx.load(origBuf);
  sheets.forEach((s, i) => {
    let ws = wb.worksheets[i];
    if (!ws) ws = wb.addWorksheet(String(s.name || `Hárok${i + 1}`).slice(0, 31));
    const rows = s.rows || [];
    rows.forEach((r, ri) => r.forEach((v, ci) => { ws.getRow(ri + 1).getCell(ci + 1).value = cellIn(v); }));
    // zmazané riadky / stĺpce navyše
    if (ws.rowCount > rows.length) ws.spliceRows(rows.length + 1, ws.rowCount - rows.length);
    const w = Math.max(0, ...rows.map((r) => r.length));
    if (ws.columnCount > w && w > 0) ws.spliceColumns(w + 1, ws.columnCount - w);
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const blank = async (kind) => {
  if (kind === 'txt' || kind === 'md') return { buf: Buffer.from('\n'), mime: MIME[kind] };
  if (kind === 'csv') return { buf: Buffer.from(toCsv(Array.from({ length: 10 }, () => ['', '', '', '', '']), ';'), 'utf8'), mime: MIME.csv };
  if (kind === 'xlsx') return { buf: await writeXlsx(null, [{ name: 'Hárok1', rows: Array.from({ length: 10 }, () => ['', '', '', '', '']) }]), mime: MIME.xlsx };
  if (kind === 'docx') return { buf: Buffer.from(await HTMLtoDOCX('<p>&nbsp;</p>', null, { footer: false, pageNumber: false })), mime: MIME.docx };
  if (kind === 'pdf') return { buf: await textToPdf('# Nový dokument\n\nTu napíšte text.'), mime: MIME.pdf, source: '# Nový dokument\n\nTu napíšte text.' };
  return null;
};

// ───────── pripojenie routov ─────────
export function mountCloudFiles(app, { bad, cleanName, cleanFolder, cloudInfo, canOpenCloudFile, isAdminUser }) {
  const getFile = (id) => get('SELECT * FROM cloud_files WHERE id = ?', [id]);
  const canEdit = (u, f) => f.user_id === u.id || !!get('SELECT 1 AS x FROM cloud_editors WHERE file_id = ? AND user_id = ?', [f.id, u.id]);
  const latestN = (id) => get('SELECT COALESCE(MAX(n), 0) AS n FROM cloud_versions WHERE file_id = ?', [id]).n;
  const versionRow = (f, v) => (v ? get('SELECT * FROM cloud_versions WHERE file_id = ? AND n = ?', [f.id, Number(v)]) : get('SELECT * FROM cloud_versions WHERE file_id = ? ORDER BY n DESC LIMIT 1', [f.id]));
  const readVer = (ver) => fs.readFileSync(path.join(FILES_DIR, ver.stored));

  // zapíše novú verziu (do kvóty majiteľa)
  function addVersion(f, user, { buf, mime, note = '', source = null }) {
    const owner = cloudInfo(f.user_id);
    if (buf.length + owner.used > owner.quota) throw new Error('V cloude majiteľa súboru nie je dosť miesta na ďalšiu verziu.');
    const stored = crypto.randomBytes(16).toString('hex');
    fs.writeFileSync(path.join(FILES_DIR, stored), buf);
    return finishVersion(f, user, { stored, size: buf.length, mime, note, source });
  }
  function finishVersion(f, user, { stored, size, mime, note = '', source = null }) {
    const n = latestN(f.id) + 1;
    tx(() => {
      run('INSERT INTO cloud_versions (file_id, n, stored, size, mime, note, source, user_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)', [f.id, n, stored, size, mime || f.mime, String(note || '').slice(0, 200), source, user.id, now()]);
      run('UPDATE cloud_files SET stored = ?, size = ?, mime = ? WHERE id = ?', [stored, size, mime || f.mime, f.id]);
      for (const old of all('SELECT * FROM cloud_versions WHERE file_id = ? AND n <= ?', [f.id, n - KEEP_VERSIONS])) {
        fs.rmSync(path.join(FILES_DIR, old.stored), { force: true });
        run('DELETE FROM cloud_versions WHERE id = ?', [old.id]);
      }
    });
    return n;
  }

  app.get('/api/cloud/files/:id/info', (req, res) => {
    const f = getFile(req.params.id);
    if (!f || !canOpenCloudFile(req.user, f)) return bad(res, 'Súbor neexistuje alebo k nemu nemáte prístup.', 404);
    const owner = get('SELECT name FROM users WHERE id = ?', [f.user_id]);
    res.json({
      file: { id: f.id, name: f.name, mime: f.mime, size: f.size, folder: f.folder, user_id: f.user_id, owner_name: owner?.name || '', created_at: f.created_at },
      kind: kindOf(f.name), can_edit: canEdit(req.user, f), is_owner: f.user_id === req.user.id,
      latest: latestN(f.id),
      versions: all('SELECT v.n, v.size, v.note, v.created_at, v.user_id, (v.source IS NOT NULL) AS has_source, u.name AS user_name FROM cloud_versions v LEFT JOIN users u ON u.id = v.user_id WHERE v.file_id = ? ORDER BY v.n DESC', [f.id]),
      editors: all('SELECT user_id FROM cloud_editors WHERE file_id = ?', [f.id]).map((r) => r.user_id),
    });
  });

  app.get('/api/cloud/files/:id/content', (req, res) => {
    (async () => {
      const f = getFile(req.params.id);
      if (!f || !canOpenCloudFile(req.user, f)) return bad(res, 'Súbor neexistuje alebo k nemu nemáte prístup.', 404);
      const kind = kindOf(f.name);
      const ver = versionRow(f, req.query.v);
      if (!ver) return bad(res, 'Táto verzia už neexistuje.', 404);
      if (!kind) return bad(res, 'Tento typ súboru sa v aplikácii upraviť nedá.');
      if (ver.size > MAX_EDIT_BYTES) return bad(res, 'Súbor je na úpravu v aplikácii príliš veľký. Stiahnite si ho.');
      const buf = readVer(ver);
      const base = { n: ver.n, latest: latestN(f.id) };
      if (kind === 'text') return res.json({ ...base, kind, text: buf.toString('utf8') });
      if (kind === 'csv') { const { rows, delim } = parseCsv(buf.toString('utf8')); return res.json({ ...base, kind, delim, sheets: [{ name: 'Tabuľka', rows }] }); }
      if (kind === 'xlsx') return res.json({ ...base, kind, sheets: await readXlsx(buf) });
      if (kind === 'docx') { const r = await mammoth.convertToHtml({ buffer: buf }); return res.json({ ...base, kind, html: r.value }); }
      return res.json({ ...base, kind: 'pdf', source: ver.source });
    })().catch(() => bad(res, 'Súbor sa nepodarilo načítať. Možno je poškodený.', 422));
  });

  // uloženie novej verzie z editora
  app.put('/api/cloud/files/:id/content', (req, res) => {
    (async () => {
      const f = getFile(req.params.id);
      if (!f || !canOpenCloudFile(req.user, f)) return bad(res, 'Súbor neexistuje alebo k nemu nemáte prístup.', 404);
      if (!canEdit(req.user, f)) return bad(res, 'Tento súbor môžete len čítať. Upravovať ho môže majiteľ alebo ten, komu ho zdieľa.', 403);
      const b = req.body || {};
      const latest = latestN(f.id);
      if (!b.force && Number(b.base) !== latest) return bad(res, `Medzitým vznikla novšia verzia (v${latest}). Načítajte ju, alebo uložte svoju ako ďalšiu verziu.`, 409);
      const kind = kindOf(f.name);
      let buf; let source = null;
      if (kind === 'text') buf = Buffer.from(String(b.text ?? ''), 'utf8');
      else if (kind === 'csv') buf = Buffer.from(toCsv(b.sheets?.[0]?.rows || [], b.delim === ';' || b.delim === '\t' ? b.delim : ','), 'utf8');
      else if (kind === 'xlsx') buf = await writeXlsx(readVer(versionRow(f)), b.sheets || []);
      else if (kind === 'docx') buf = Buffer.from(await HTMLtoDOCX(String(b.html || '<p></p>'), null, { footer: false, pageNumber: false }));
      else if (kind === 'pdf') { source = String(b.source ?? ''); buf = await textToPdf(source); }
      else return bad(res, 'Tento typ súboru sa v aplikácii upraviť nedá.');
      if (!buf.length) buf = Buffer.from('\n');
      const n = addVersion(f, req.user, { buf, mime: MIME[extOf(f.name)] || f.mime, note: b.note, source });
      logActivity(req.user, 'Úprava súboru v cloude', `${f.name} (v${n})`);
      res.json({ ok: true, n, size: buf.length });
    })().catch((e) => bad(res, e.message || 'Uloženie zlyhalo.'));
  });

  // nová verzia nahraním súboru
  app.post('/api/cloud/files/:id/versions', async (req, res) => {
    const f = getFile(req.params.id);
    if (!f || !canOpenCloudFile(req.user, f)) return bad(res, 'Súbor neexistuje alebo k nemu nemáte prístup.', 404);
    if (!canEdit(req.user, f)) return bad(res, 'Nemáte právo upravovať tento súbor.', 403);
    const owner = cloudInfo(f.user_id);
    const limit = Math.min(owner.quota - owner.used, owner.maxFile);
    if (Number(req.headers['content-length'] || 0) > limit) { res.setHeader('Connection', 'close'); return bad(res, 'V cloude majiteľa nie je dosť miesta alebo je súbor príliš veľký.', 413); }
    const stored = crypto.randomBytes(16).toString('hex');
    const dest = path.join(FILES_DIR, stored);
    let size = 0;
    const counter = new Transform({ transform(chunk, enc, cb) { size += chunk.length; if (size > limit) return cb(new Error('LIMIT')); cb(null, chunk); } });
    try { await pipeline(req, counter, fs.createWriteStream(dest)); } catch (e) { fs.rmSync(dest, { force: true }); return bad(res, e.message === 'LIMIT' ? 'Súbor je príliš veľký alebo nie je dosť miesta.' : 'Nahrávanie sa prerušilo.', 413); }
    if (!size) { fs.rmSync(dest, { force: true }); return bad(res, 'Súbor je prázdny.'); }
    const mime = String(req.headers['x-file-type'] || '').slice(0, 100) || f.mime;
    const n = finishVersion(f, req.user, { stored, size, mime, note: String(req.query.note || 'Nahratá nová verzia') });
    logActivity(req.user, 'Nová verzia súboru', `${f.name} (v${n})`);
    res.json({ ok: true, n });
  });

  app.post('/api/cloud/files/:id/restore', (req, res) => {
    const f = getFile(req.params.id);
    if (!f || !canOpenCloudFile(req.user, f)) return bad(res, 'Súbor neexistuje alebo k nemu nemáte prístup.', 404);
    if (!canEdit(req.user, f)) return bad(res, 'Nemáte právo upravovať tento súbor.', 403);
    const ver = versionRow(f, req.body.n);
    if (!ver) return bad(res, 'Táto verzia už neexistuje.', 404);
    try {
      const n = addVersion(f, req.user, { buf: readVer(ver), mime: ver.mime, note: `Obnovené z v${ver.n}`, source: ver.source });
      res.json({ ok: true, n });
    } catch (e) { bad(res, e.message); }
  });

  app.put('/api/cloud/files/:id/editors', (req, res) => {
    const f = getFile(req.params.id);
    if (!f || f.user_id !== req.user.id) return bad(res, 'Zdieľať môže len majiteľ súboru.', 403);
    const ids = [...new Set((req.body.user_ids || []).map(Number))].filter((id) => id !== f.user_id && get('SELECT 1 AS x FROM users WHERE id = ? AND active = 1', [id]));
    tx(() => { run('DELETE FROM cloud_editors WHERE file_id = ?', [f.id]); for (const id of ids) run('INSERT INTO cloud_editors (file_id, user_id) VALUES (?,?)', [f.id, id]); });
    res.json({ ok: true, editors: ids });
  });

  app.post('/api/cloud/create', (req, res) => {
    (async () => {
      const kind = String(req.body.kind || '');
      const b = await blank(kind);
      if (!b) return bad(res, 'Neznámy typ dokumentu.');
      let name = cleanName(req.body.name || 'Nový dokument');
      if (extOf(name) !== kind) name = `${name.replace(/\.[a-z0-9]{1,5}$/i, '')}.${kind}`;
      const info = cloudInfo(req.user.id);
      if (b.buf.length > info.quota - info.used) return bad(res, 'V cloude nemáte dosť miesta.', 413);
      const stored = crypto.randomBytes(16).toString('hex');
      fs.writeFileSync(path.join(FILES_DIR, stored), b.buf);
      const r = tx(() => {
        const id = run('INSERT INTO cloud_files (user_id, name, mime, size, stored, folder, created_at) VALUES (?,?,?,?,?,?,?)', [req.user.id, name, b.mime, b.buf.length, stored, cleanFolder(req.body.folder), now()]).id;
        run('INSERT INTO cloud_versions (file_id, n, stored, size, mime, note, source, user_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)', [id, 1, stored, b.buf.length, b.mime, 'Vytvorené', b.source || null, req.user.id, now()]);
        return id;
      });
      logActivity(req.user, 'Nový dokument v cloude', name);
      res.json({ file: get('SELECT id, name, mime, size, folder, created_at FROM cloud_files WHERE id = ?', [r]) });
    })().catch((e) => bad(res, e.message || 'Dokument sa nepodarilo vytvoriť.'));
  });
}

export function deleteCloudVersions(fileId) {
  for (const v of all('SELECT stored FROM cloud_versions WHERE file_id = ?', [fileId])) fs.rmSync(path.join(FILES_DIR, v.stored), { force: true });
  run('DELETE FROM cloud_versions WHERE file_id = ?', [fileId]);
  run('DELETE FROM cloud_editors WHERE file_id = ?', [fileId]);
}
