let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  let data = {};
  try { data = await res.json(); } catch { /* prázdna odpoveď */ }
  if (res.status === 401 && path !== '/login') onUnauthorized();
  if (!res.ok) throw new Error(data.error || 'Požiadavka zlyhala. Skúste to znova.');
  return data;
}

export const fileToPayload = (file) =>
  new Promise((resolve, reject) => {
    if (file.size > 14 * 1024 * 1024) return reject(new Error('Súbor je väčší ako 14 MB.'));
    const r = new FileReader();
    r.onload = () => resolve({ name: file.name, mime: file.type, data: r.result });
    r.onerror = () => reject(new Error('Súbor sa nepodarilo načítať.'));
    r.readAsDataURL(file);
  });

// Nahrá súbor do osobného cloudu (surový prúd, s priebehom v %).
export const uploadToCloud = (file, { folder = '', onProgress } = {}) =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/cloud/upload?name=${encodeURIComponent(file.name)}&folder=${encodeURIComponent(folder)}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-File-Type', file.type || 'application/octet-stream');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      let d = {};
      try { d = JSON.parse(xhr.responseText); } catch { /* prázdne */ }
      if (xhr.status === 401) setTimeout(() => window.location.reload(), 0);
      if (xhr.status >= 200 && xhr.status < 300) resolve(d);
      else reject(new Error(d.error || 'Nahrávanie zlyhalo. Skúste to znova.'));
    };
    xhr.onerror = () => reject(new Error('Nahrávanie zlyhalo. Súbor je pravdepodobne príliš veľký alebo vypadlo spojenie.'));
    xhr.send(file);
  });

export const fmtSize = (b) => {
  if (b >= 1073741824) return `${(b / 1073741824).toFixed(b >= 10737418240 ? 0 : 1).replace('.', ',')} GB`;
  if (b >= 1048576) return `${(b / 1048576).toFixed(b >= 10485760 ? 0 : 1).replace('.', ',')} MB`;
  return `${Math.max(1, Math.round(b / 1024))} kB`;
};

export const sendVoice = async (channelId, blob, { secs, mime, peaks }) => {
  let r;
  try {
    r = await fetch(`/api/channels/${channelId}/voice`, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Audio-Type': mime, 'X-Audio-Secs': String(secs), 'X-Audio-Peaks': (peaks || []).join(',') },
      body: blob,
    });
  } catch (e) { throw new Error('Nepodarilo sa spojiť so serverom. Skontrolujte pripojenie.'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Odoslanie hlasovej správy zlyhalo (chyba ${r.status}).`);
  return d;
};
