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
