import React, { useState } from 'react';
import { api } from '../api.js';
import { fmtSize } from '../api.js';
import { QuotaBar } from './Cloud.jsx';
import { useApp, useLoad, PageHead, Modal, Field, DeptTag, Avatar, fmtDateTime } from '../ui.jsx';

const ROLES = { superadmin: 'Servisný admin', admin: 'Administrátor', member: 'Používateľ' };

function NotifyAdmin({ userId }) {
  const { toast } = useApp();
  const [d, , reload] = useLoad(() => api(`/users/${userId}/notify`), [userId]);
  if (!d) return null;
  const save = async (body) => { try { await api(`/users/${userId}/notify`, { method: 'PUT', body }); toast('Uložené'); reload(); } catch (e) { toast(e.message, 'err'); } };
  return (
    <div style={{ marginTop: 18 }}>
      <div className="section-title">Kedy mu chodia upozornenia (e-mail a telefón)</div>
      <p className="muted" style={{ margin: '0 0 8px', fontSize: 13 }}>
        Hneď, súhrn po {d.minutes} minútach alebo len v aplikácii. Dôležité správy chodia vždy hneď. {!d.hasAddress && 'Človek nemá vyplnený e-mail, push si zapína sám na svojom zariadení.'}
      </p>
      <div className="table-wrap">
        <table>
          <tbody>{d.categories.map((c) => (
            <tr key={c.key}>
              <td><b>{c.label}</b><div className="muted" style={{ fontSize: 12.5 }}>{c.hint}</div></td>
              <td style={{ width: 200 }}>
                <select value={c.mode} aria-label={c.label} onChange={(e) => save({ prefs: { [c.key]: e.target.value } })}>
                  <option value="instant">Hneď</option><option value="digest">Súhrn po {d.minutes} min</option><option value="off">Len v aplikácii</option>
                </select>
              </td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <label className="row" style={{ gap: 8, marginTop: 8 }}>
        <input type="checkbox" style={{ width: 16, height: 16 }} checked={d.locked} onChange={(e) => save({ locked: e.target.checked })} />
        Zamknúť: človek si toto nastavenie nebude môcť zmeniť
      </label>
    </div>
  );
}

function UserModal({ user, defaults, onClose, onSaved }) {
  const { me, depts, permissionLabels, toast } = useApp();
  const isNew = !user.id;
  const [f, setF] = useState({ username: '', name: '', role: 'member', dept: 'technik', title: '', phone: '', email: '', password: '', active: true, ...user });
  const [perms, setPerms] = useState(user.perms || null);
  const [busy, setBusy] = useState(false);
  const [quota, setQuota] = useState(user.quotaCustom ? String(Math.round((user.quotaMb / 1024) * 100) / 100).replace('.', ',') : '');
  const isSuper = user.role === 'superadmin';
  const self = user.id === me.id;
  const meSuper = me.role === 'superadmin';
  const locked = !isNew && ((isSuper && !self) || (user.role === 'admin' && !meSuper && !self));
  const set = (k, v) => setF({ ...f, [k]: v });
  const baseline = defaults[`${f.role === 'admin' ? 'admin' : 'member'}:${f.dept}`] || {};
  const effective = perms || baseline;
  const customised = perms && Object.keys(permissionLabels).some((k) => !!perms[k] !== !!baseline[k]);

  const save = async () => {
    setBusy(true);
    try {
      const body = { name: f.name, title: f.title, phone: f.phone, email: f.email, dept: f.dept, role: f.role, active: f.active };
      if (!isSuper) body.perms = customised ? perms : {};
      if (f.password) body.password = f.password;
      if (meSuper && !isNew) body.quota_gb = quota.trim() === '' ? '' : Number(quota.replace(',', '.'));
      if (isNew) await api('/users', { method: 'POST', body: { ...body, username: f.username, password: f.password } });
      else await api(`/users/${user.id}`, { method: 'PATCH', body });
      toast(isNew ? 'Používateľ vytvorený' : 'Zmeny uložené'); onSaved(); onClose();
    } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };

  return (
    <Modal wide title={isNew ? 'Nový používateľ' : user.name} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Zavrieť</button>{!locked && <button className="btn" onClick={save} disabled={busy || !f.name.trim() || (isNew && (!f.username || f.password.length < 8))}>Uložiť</button>}</>}>
      {locked && <p className="muted" style={{ margin: 0 }}>Tohto používateľa môže meniť len servisný admin.</p>}
      <div className="split">
        <div className="form-grid" style={{ alignContent: 'start' }}>
          <Field label="Meno a priezvisko" span={2}><input type="text" disabled={locked} value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
          <Field label="Používateľské meno" hint={isNew ? 'Malé písmená a čísla, napr. jana.novak' : 'Nedá sa zmeniť.'}><input type="text" disabled={!isNew} value={f.username} onChange={(e) => set('username', e.target.value.toLowerCase())} autoComplete="off" /></Field>
          <Field label={isNew ? 'Heslo (min. 8 znakov)' : 'Nové heslo'} hint={isNew ? '' : 'Nechajte prázdne, ak ho nemeníte.'}><input type="password" disabled={locked} value={f.password} onChange={(e) => set('password', e.target.value)} autoComplete="new-password" /></Field>
          <Field label="Oddelenie"><select disabled={locked || isSuper} value={f.dept} onChange={(e) => set('dept', e.target.value)}>{Object.entries(depts).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="Rola" hint={meSuper ? 'Administrátor vidí a môže všetko okrem správy ďalších administrátorov.' : 'Administrátorov vytvára len servisný admin.'}>
            <select disabled={locked || isSuper || !meSuper} value={f.role} onChange={(e) => set('role', e.target.value)}>
              {isSuper ? <option value="superadmin">{ROLES.superadmin}</option> : <><option value="member">{ROLES.member}</option><option value="admin">{ROLES.admin}</option></>}
            </select>
          </Field>
          <Field label="Funkcia"><input type="text" disabled={locked} value={f.title || ''} onChange={(e) => set('title', e.target.value)} placeholder="Napr. Hlavný technik" /></Field>
          <Field label="Telefón"><input type="tel" disabled={locked} value={f.phone || ''} onChange={(e) => set('phone', e.target.value)} /></Field>
          <Field label="E-mail" span={2}><input type="email" disabled={locked} value={f.email || ''} onChange={(e) => set('email', e.target.value)} /></Field>
          {!isNew && meSuper && (
            <Field label="Úložisko v cloude (GB)" span={2} hint={`Prázdne = predvolený limit (${Math.round((user.defaultQuotaMb || 0) / 1024 * 100) / 100} GB). Využité ${fmtSize(user.usedBytes || 0)}.`}>
              <input type="text" inputMode="decimal" value={quota} onChange={(e) => setQuota(e.target.value)} placeholder="napr. 10" />
            </Field>
          )}
          {!isNew && !self && !locked && <label className="row" style={{ gridColumn: '1 / -1', gap: 8 }}><input type="checkbox" style={{ width: 16, height: 16 }} checked={f.active} onChange={(e) => set('active', e.target.checked)} /> Účet je aktívny <span className="muted">(neaktívny sa nemôže prihlásiť)</span></label>}
        </div>
        <div>
          <div className="section-title">Oprávnenia</div>
          {isSuper || f.role === 'admin' && !perms ? (
            <p className="muted" style={{ margin: 0 }}>{isSuper ? 'Servisný admin má vždy všetko.' : 'Administrátor má predvolene všetky oprávnenia. Môžete ich zúžiť nižšie.'}</p>
          ) : null}
          {!isSuper && (
            <div className="perm-list">
              {Object.entries(permissionLabels).map(([k, label]) => (
                <label key={k}><input type="checkbox" disabled={locked} checked={!!effective[k]} onChange={(e) => setPerms({ ...effective, [k]: e.target.checked })} /> {label}</label>
              ))}
              {customised && <button type="button" className="btn ghost small" onClick={() => setPerms(null)}>Vrátiť predvolené podľa oddelenia</button>}
            </div>
          )}
          {!isSuper && !customised && <p className="muted" style={{ fontSize: 12.5 }}>Predvolené oprávnenia podľa oddelenia a roly. Zmeňte, čo treba.</p>}
        </div>
      </div>
      {!isNew && meSuper && <NotifyAdmin userId={user.id} />}
    </Modal>
  );
}

export default function Users() {
  const { me } = useApp();
  const [data, error, reload] = useLoad(() => api('/users'), []);
  const [defs] = useLoad(() => api('/defaults'), []);
  const [edit, setEdit] = useState(null);
  const [defGb, setDefGb] = useState(null);
  const { toast } = useApp();
  const saveDef = async () => {
    try { await api('/cloud/default-quota', { method: 'PUT', body: { gb: Number(defGb.replace(',', '.')) } }); setDefGb(null); toast('Predvolený limit uložený'); reload(); } catch (e) { toast(e.message, 'err'); }
  };
  if (error) return <p className="error-text">{error}</p>;
  if (!data || !defs) return <p className="muted">Načítavam…</p>;
  return (
    <>
      <PageHead title="Používatelia" sub={me.role === 'superadmin' ? 'Vytvárajte administrátorov a ďalších používateľov a nastavujte im oprávnenia.' : 'Vytvárajte používateľov a nastavujte im oprávnenia.'}>
        <button className="btn" onClick={() => setEdit({})}>Nový používateľ</button>
      </PageHead>
      {me.role === 'superadmin' && (
        <section className="panel" style={{ marginBottom: 16 }}>
          <div className="head"><h3>Úložisko cloudu</h3><span className="muted">Spolu využité: {fmtSize(data.totalBytes)}</span></div>
          <div className="row">
            <Field label="Predvolený limit pre každého (GB)">
              <input type="text" inputMode="decimal" style={{ width: 120 }} value={defGb ?? String(Math.round((data.defaultQuotaMb / 1024) * 100) / 100).replace('.', ',')} onChange={(e) => setDefGb(e.target.value)} />
            </Field>
            <button className="btn ghost" style={{ alignSelf: 'flex-end' }} disabled={defGb == null} onClick={saveDef}>Uložiť</button>
          </div>
          <p className="muted" style={{ margin: '8px 0 0', fontSize: 13 }}>Limit pre konkrétneho človeka nastavíte v jeho karte. Dbajte, aby súčet limitov nepresiahol veľkosť disku (Volume) na Railway.</p>
        </section>
      )}
      <div className="table-wrap">
        <table>
          <thead><tr><th>Používateľ</th><th>Oddelenie</th><th>Rola</th><th>Cloud</th><th>Posledné prihlásenie</th><th>Stav</th></tr></thead>
          <tbody>{data.users.map((u) => (
            <tr key={u.id} className="click" onClick={() => setEdit(u)}>
              <td><div className="row" style={{ flexWrap: 'nowrap', gap: 10 }}><Avatar user={u} /><div><b>{u.name}</b><div className="muted" style={{ fontSize: 12.5 }}>{u.username}{u.title ? ` · ${u.title}` : ''}</div></div></div></td>
              <td><DeptTag dept={u.dept} /></td>
              <td><span className={`chip ${u.role === 'superadmin' ? 'info' : u.role === 'admin' ? 'warn' : ''}`}>{ROLES[u.role]}</span></td>
              <td style={{ minWidth: 150 }}><div style={{ fontSize: 13 }}>{fmtSize(u.usedBytes)} / {fmtSize(u.quotaMb * 1048576)}{u.quotaCustom && <span className="muted"> (vlastný)</span>}</div><QuotaBar used={u.usedBytes} quota={u.quotaMb * 1048576} /></td>
              <td className="muted">{u.lastLogin ? fmtDateTime(u.lastLogin) : 'Ešte sa neprihlásil'}</td>
              <td><span className={`chip ${u.active ? 'ok' : 'bad'}`}>{u.active ? 'Aktívny' : 'Zablokovaný'}</span></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {edit && <UserModal user={{ ...edit, defaultQuotaMb: data.defaultQuotaMb }} defaults={defs} onClose={() => setEdit(null)} onSaved={reload} />}
    </>
  );
}
