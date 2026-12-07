import React, { useState } from 'react';
import { api } from '../api.js';
import { useApp, useLoad, PageHead, Modal, Field, DeptTag, Avatar, fmtDateTime } from '../ui.jsx';

const ROLES = { superadmin: 'Servisný admin', admin: 'Administrátor', member: 'Používateľ' };

function UserModal({ user, defaults, onClose, onSaved }) {
  const { me, depts, permissionLabels, toast } = useApp();
  const isNew = !user.id;
  const [f, setF] = useState({ username: '', name: '', role: 'member', dept: 'technik', title: '', phone: '', email: '', password: '', active: true, ...user });
  const [perms, setPerms] = useState(user.perms || null);
  const [busy, setBusy] = useState(false);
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
    </Modal>
  );
}

export default function Users() {
  const { me } = useApp();
  const [data, error, reload] = useLoad(() => api('/users'), []);
  const [defs] = useLoad(() => api('/defaults'), []);
  const [edit, setEdit] = useState(null);
  if (error) return <p className="error-text">{error}</p>;
  if (!data || !defs) return <p className="muted">Načítavam…</p>;
  return (
    <>
      <PageHead title="Používatelia" sub={me.role === 'superadmin' ? 'Vytvárajte administrátorov a ďalších používateľov a nastavujte im oprávnenia.' : 'Vytvárajte používateľov a nastavujte im oprávnenia.'}>
        <button className="btn" onClick={() => setEdit({})}>Nový používateľ</button>
      </PageHead>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Používateľ</th><th>Oddelenie</th><th>Rola</th><th>Posledné prihlásenie</th><th>Stav</th></tr></thead>
          <tbody>{data.users.map((u) => (
            <tr key={u.id} className="click" onClick={() => setEdit(u)}>
              <td><div className="row" style={{ flexWrap: 'nowrap', gap: 10 }}><Avatar user={u} /><div><b>{u.name}</b><div className="muted" style={{ fontSize: 12.5 }}>{u.username}{u.title ? ` · ${u.title}` : ''}</div></div></div></td>
              <td><DeptTag dept={u.dept} /></td>
              <td><span className={`chip ${u.role === 'superadmin' ? 'info' : u.role === 'admin' ? 'warn' : ''}`}>{ROLES[u.role]}</span></td>
              <td className="muted">{u.lastLogin ? fmtDateTime(u.lastLogin) : 'Ešte sa neprihlásil'}</td>
              <td><span className={`chip ${u.active ? 'ok' : 'bad'}`}>{u.active ? 'Aktívny' : 'Zablokovaný'}</span></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {edit && <UserModal user={edit} defaults={defs} onClose={() => setEdit(null)} onSaved={reload} />}
    </>
  );
}
