import React, { useState } from 'react';
import { api } from '../api.js';
import { useApp, useLoad, PageHead, Field, Avatar, DeptTag, fmtEur, fmtH, monthLabel } from '../ui.jsx';

export default function Me() {
  const { me, depts, toast, reloadBoot } = useApp();
  const [f, setF] = useState({ name: me.name, phone: me.phone || '', email: me.email || '' });
  const [pw, setPw] = useState({ current: '', next: '', again: '' });
  const [pay] = useLoad(() => api('/payroll/mine'), []);
  const saveProfile = async () => {
    try { await api('/me', { method: 'PATCH', body: f }); toast('Profil uložený'); reloadBoot(); } catch (e) { toast(e.message, 'err'); }
  };
  const savePw = async () => {
    if (pw.next !== pw.again) return toast('Nové heslá sa nezhodujú.', 'err');
    try { await api('/me/password', { method: 'POST', body: { current: pw.current, next: pw.next } }); toast('Heslo zmenené. Prihláste sa znova.'); setTimeout(reloadBoot, 800); } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <>
      <PageHead title="Môj profil" sub={`${me.username} · ${me.role === 'superadmin' ? 'Servisný admin' : me.role === 'admin' ? 'Administrátor' : 'Používateľ'}`} />
      <div className="grid cols-2">
        <section className="panel">
          <div className="row" style={{ marginBottom: 14, flexWrap: 'nowrap' }}><Avatar user={me} size={48} /><div><b style={{ fontSize: 17 }}>{me.name}</b><div><DeptTag dept={me.dept} /> <span className="muted">{me.title}</span></div></div></div>
          <div className="form-grid">
            <Field label="Meno" span={2}><input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="Telefón"><input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
            <Field label="E-mail"><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          </div>
          <div className="row end" style={{ marginTop: 12 }}><button className="btn" onClick={saveProfile} disabled={!f.name.trim()}>Uložiť profil</button></div>
        </section>
        <section className="panel">
          <div className="head"><h3>Zmena hesla</h3></div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Field label="Súčasné heslo"><input type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} autoComplete="current-password" /></Field>
            <Field label="Nové heslo (min. 8 znakov)"><input type="password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} autoComplete="new-password" /></Field>
            <Field label="Nové heslo znova"><input type="password" value={pw.again} onChange={(e) => setPw({ ...pw, again: e.target.value })} autoComplete="new-password" /></Field>
            <div className="row end"><button className="btn" onClick={savePw} disabled={!pw.current || pw.next.length < 8}>Zmeniť heslo</button></div>
          </div>
        </section>
        {pay?.payroll?.length > 0 && (
          <section className="panel" style={{ gridColumn: '1 / -1' }}>
            <div className="head"><h3>Moje výplaty</h3></div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Obdobie</th><th className="num">Hodiny</th><th className="num">Hrubá</th><th className="num">Odvody a zrážky</th><th className="num">Čistá</th></tr></thead>
                <tbody>{pay.payroll.map((r) => <tr key={r.id}><td style={{ textTransform: 'capitalize' }}>{monthLabel(r.period)}</td><td className="num">{fmtH(r.hours)}</td><td className="num">{fmtEur(r.gross, 2)}</td><td className="num">{fmtEur(r.levies + r.deductions, 2)}</td><td className="num"><b>{fmtEur(r.net, 2)}</b></td></tr>)}</tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </>
  );
}
