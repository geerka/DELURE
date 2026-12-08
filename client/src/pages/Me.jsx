import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useApp, useLoad, PageHead, Field, Avatar, DeptTag, fmtEur, fmtH, monthLabel } from '../ui.jsx';

const b64 = (s) => {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
};

function Alerts() {
  const { toast } = useApp();
  const [s, , reload] = useLoad(() => api('/notify/settings'), []);
  const [here, setHere] = useState(null); // či je toto zariadenie prihlásené
  const [busy, setBusy] = useState(false);
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const ios = /iphone|ipad/i.test(navigator.userAgent) && !window.matchMedia('(display-mode: standalone)').matches;

  useEffect(() => {
    if (!supported) return;
    navigator.serviceWorker.getRegistration('/sw.js').then((r) => r?.pushManager.getSubscription()).then((sub) => setHere(!!sub && Notification.permission === 'granted')).catch(() => setHere(false));
  }, [supported, s?.devices]);

  if (!s) return null;
  const setMode = async (key, mode) => { try { await api('/notify/settings', { method: 'PUT', body: { prefs: { [key]: mode } } }); reload(); } catch (e) { toast(e.message, 'err'); } };
  const toggleEmail = async (v) => { try { await api('/notify/settings', { method: 'PUT', body: { email: v } }); reload(); } catch (e) { toast(e.message, 'err'); } };
  const enable = async () => {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      if ((await Notification.requestPermission()) !== 'granted') throw new Error('Prehliadač upozornenia nepovolil. Povoľte ich v nastaveniach stránky.');
      const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(s.vapidPublicKey) });
      await api('/notify/push', { method: 'POST', body: { subscription: sub.toJSON() } });
      toast('Upozornenia na tomto zariadení sú zapnuté'); setHere(true); reload();
    } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  const disable = async () => {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration('/sw.js');
      const sub = await reg?.pushManager.getSubscription();
      if (sub) { await api('/notify/push', { method: 'DELETE', body: { endpoint: sub.endpoint } }); await sub.unsubscribe(); }
      setHere(false); reload(); toast('Upozornenia na tomto zariadení sú vypnuté');
    } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  const test = async () => { try { await api('/notify/test', { method: 'POST' }); toast('Skúšobné oznámenie odoslané'); } catch (e) { toast(e.message, 'err'); } };

  return (
    <section className="panel" style={{ gridColumn: '1 / -1' }}>
      <div className="head"><h3>Upozornenia mimo aplikácie</h3></div>
      <p className="muted" style={{ marginTop: 0 }}>
        Oznámenia, ktoré máte nastavené na súhrn, pošleme ako jednu správu, ak sa na ne nepozriete do {s.minutes} minút. Správa obsahuje všetko, čo vám medzitým pribudlo.
      </p>
      <div className="grid cols-2">
        <div>
          <label className="row" style={{ gap: 8 }}>
            <input type="checkbox" style={{ width: 16, height: 16 }} checked={s.email} onChange={(e) => toggleEmail(e.target.checked)} />
            <b>E-mail</b>
          </label>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
            {!s.emailConfigured ? 'Odosielanie e-mailov nie je na serveri nastavené. Požiadajte servisného admina.' : s.address ? `Posielame na ${s.address}.` : 'Nemáte vyplnenú e-mailovú adresu. Doplňte ju vyššie v profile a uložte.'}
          </p>
        </div>
        <div>
          <div className="row" style={{ gap: 8 }}>
            <b>Telefón alebo počítač (push)</b>
            {here === true && <span className="chip ok">zapnuté tu</span>}
          </div>
          {!supported ? <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>{ios ? 'Na iPhone otvorte stránku v Safari, cez Zdieľať vyberte „Pridať na plochu“ a aplikáciu otvorte z plochy.' : 'Tento prehliadač upozornenia nepodporuje.'}</p> : (
            <div className="row" style={{ marginTop: 6 }}>
              {here ? <button className="btn ghost" onClick={disable} disabled={busy}>Vypnúť na tomto zariadení</button> : <button className="btn" onClick={enable} disabled={busy}>Zapnúť na tomto zariadení</button>}
            </div>
          )}
          <p className="muted" style={{ margin: '6px 0 0', fontSize: 13 }}>Zariadení s upozorneniami: {s.devices}. Zapnite ich na každom zariadení zvlášť.</p>
        </div>
      </div>
      <div className="section-title" style={{ marginTop: 18 }}>Ktoré oznámenia chcete dostávať a ako</div>
      <p className="muted" style={{ margin: '0 0 8px', fontSize: 13 }}>
        <b>Hneď</b>: príde okamžite. <b>Súhrn po {s.minutes} min</b>: príde jedna správa, ak sa na ne nepozriete. <b>Len v aplikácii</b>: nikdy neposielame e-mail ani push. Dôležité správy (príkaz /dôležité) chodia vždy hneď.
      </p>
      {s.locked && <p className="chip warn" style={{ marginBottom: 8 }}>Toto nastavenie vám určil servisný admin. Môže ho zmeniť len on.</p>}
      <div className="table-wrap">
        <table>
          <thead><tr><th>Oznámenie</th><th style={{ width: 210 }}>Ako</th></tr></thead>
          <tbody>
            {s.categories.map((c) => (
              <tr key={c.key}>
                <td><b>{c.label}</b><div className="muted" style={{ fontSize: 12.5 }}>{c.hint}</div></td>
                <td>
                  <select value={c.mode} aria-label={c.label} disabled={s.locked} onChange={(e) => setMode(c.key, e.target.value)}>
                    <option value="instant">Hneď</option>
                    <option value="digest">Súhrn po {s.minutes} min</option>
                    <option value="off">Len v aplikácii</option>
                  </select>
                </td>
              </tr>
            ))}
            <tr><td><b>Dôležité správy</b><div className="muted" style={{ fontSize: 12.5 }}>správa s príkazom /dôležité</div></td><td><span className="chip bad">Vždy hneď</span></td></tr>
          </tbody>
        </table>
      </div>
      <div className="row end" style={{ marginTop: 12 }}><button className="btn ghost" onClick={test}>Poslať skúšobné oznámenie</button></div>
    </section>
  );
}

function Writing() {
  const { toast } = useApp();
  const [w, setW] = useState(null);
  useEffect(() => { api('/me/writing').then(setW).catch(() => {}); }, []);
  if (!w) return null;
  const toggle = async (v) => { try { setW(await api('/me/writing', { method: 'PUT', body: { autocorrect: v } })); toast(v ? 'Autokorekcia zapnutá' : 'Autokorekcia vypnutá'); } catch (e) { toast(e.message, 'err'); } };
  return (
    <section className="panel">
      <div className="head"><h3>Písanie</h3></div>
      <label className="check" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
        <input type="checkbox" checked={w.autocorrect} onChange={(e) => toggle(e.target.checked)} style={{ marginTop: 3 }} />
        <span><b>Automaticky opraviť pravopis pri odoslaní</b><br /><span className="muted">Pri odoslaní správy v chate sa opravia preklepy a chýbajúca diakritika (po slovensky). Pod správou uvidíte „autokorekcia“ a po rozkliknutí pôvodný text. Správu možno do 5 minút ešte upraviť.</span></span>
      </label>
      {!w.available && <p className="muted" style={{ marginTop: 10 }}>Na serveri zatiaľ nie je nastavený kľúč služby (<code>GROQ_API_KEY</code>), preto sa nič neopravuje. Požiadajte servisného admina.</p>}
    </section>
  );
}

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
        <Alerts />
        <Writing />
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
