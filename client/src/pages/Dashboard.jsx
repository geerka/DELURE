import React from 'react';
import { api } from '../api.js';
import {
  useApp, useLoad, PageHead, Empty, DeptTag, EVENT_TYPES, DEPT_COLOR, STATUSES,
  fmtDateShort, fmtTime, fmtH, fmtEur, daysSince, todayIso, plural,
} from '../ui.jsx';

function TaskRow({ t, go, extra }) {
  const late = t.due && t.due < todayIso();
  return (
    <li>
      <span className="tick" style={{ '--c': DEPT_COLOR[t.owner_dept] }} />
      <button className="link" onClick={() => go(`/board?task=${t.id}`)}>
        <b>{t.title}</b>
        <div className="muted" style={{ fontSize: 12.5 }}>
          {STATUSES.find((s) => s.key === t.status)?.label}
          {t.due && <span className={late ? 'due late' : ''}> · termín {fmtDateShort(t.due)}</span>}
          {extra}
        </div>
      </button>
    </li>
  );
}

export default function Dashboard() {
  const { me, go, depts, poll } = useApp();
  const [d, error] = useLoad(() => api('/dashboard'), [poll.rev], 30000);
  const h = new Date().getHours();
  const greet = h < 10 ? 'Dobré ráno' : h < 18 ? 'Dobrý deň' : 'Dobrý večer';
  if (error) return <p className="error-text">{error}</p>;
  if (!d) return <p className="muted">Načítavam…</p>;

  return (
    <>
      <PageHead title={`${greet}, ${me.name.split(' ')[0]}`} sub={`${depts[me.dept]} · ${new Date().toLocaleDateString('sk-SK', { weekday: 'long', day: 'numeric', month: 'long' })}`}>
        <button className="btn" onClick={() => go('/board')}>Otvoriť kanban</button>
      </PageHead>

      <div className="grid cols-4" style={{ marginBottom: 16 }}>
        <div className="panel stat"><b>{d.forMyDept.length}</b><span>{plural(d.forMyDept.length, 'úloha čaká', 'úlohy čakajú', 'úloh čaká')} na vaše oddelenie</span></div>
        <div className="panel stat"><b>{d.mine.length}</b><span>{plural(d.mine.length, 'úloha', 'úlohy', 'úloh')} na vás</span></div>
        <div className={`panel stat ${d.overdue ? 'neg' : ''}`}><b>{d.overdue}</b><span>po termíne (všetky oddelenia)</span></div>
        <div className="panel stat"><b>{fmtH(d.hoursWeek)}</b><span>tento týždeň · {fmtH(d.hoursMonth)} tento mesiac</span></div>
      </div>

      <div className="grid cols-2">
        <section className="panel">
          <div className="head"><h3>Čaká na {depts[me.dept] ? `oddelenie ${depts[me.dept]}` : 'vás'}</h3><button className="btn ghost small" onClick={() => go('/board')}>Kanban</button></div>
          {d.forMyDept.length === 0
            ? <Empty title="Nič na vás nečaká">Keď vám druhá strana pošle úlohu, objaví sa tu.</Empty>
            : <ul className="list">{d.forMyDept.map((t) => <TaskRow key={t.id} t={t} go={go} extra={` · čaká ${daysSince(t.waiting_since)} d`} />)}</ul>}
        </section>
        <section className="panel">
          <div className="head"><h3>Moje úlohy</h3></div>
          {d.mine.length === 0
            ? <Empty title="Nemáte pridelené úlohy">Úlohu si môžete pridať na kanbane.</Empty>
            : <ul className="list">{d.mine.slice(0, 8).map((t) => <TaskRow key={t.id} t={t} go={go} />)}</ul>}
        </section>
        <section className="panel">
          <div className="head"><h3>Čakáme na druhú stranu</h3></div>
          {d.waitingOnOthers.length === 0
            ? <Empty title="Nikto vám nič nedlhuje">Úlohy, ktoré ste odovzdali, sa zobrazia tu.</Empty>
            : <ul className="list">{d.waitingOnOthers.map((t) => <TaskRow key={t.id} t={t} go={go} extra={` · u ${depts[t.holder_dept]}, ${daysSince(t.waiting_since)} d`} />)}</ul>}
        </section>
        <section className="panel">
          <div className="head"><h3>Tento týždeň chýba</h3><button className="btn ghost small" onClick={() => go('/calendar')}>Kalendár</button></div>
          {d.away.length === 0
            ? <Empty title="Všetci sú v práci" />
            : <ul className="list">{d.away.map((e) => (
              <li key={e.id}><span className="tick" style={{ '--c': EVENT_TYPES[e.type].color }} /><span className="grow"><b>{e.user_name || e.title}</b> <span className="muted">· {EVENT_TYPES[e.type].label}</span></span><span className="muted">{fmtDateShort(e.start)}{e.end ? ` – ${fmtDateShort(e.end)}` : ''}</span></li>
            ))}</ul>}
        </section>
        <section className="panel">
          <div className="head"><h3>Najbližšie udalosti</h3></div>
          {d.upcoming.length === 0
            ? <Empty title="Žiadne naplánované udalosti" />
            : <ul className="list">{d.upcoming.map((e) => (
              <li key={e.id}><span className="tick" style={{ '--c': EVENT_TYPES[e.type].color }} /><span className="grow"><b>{e.title}</b> {e.user_name && <span className="muted">· {e.user_name}</span>}</span><span className="muted">{fmtDateShort(e.start)} {fmtTime(e.start)}</span></li>
            ))}</ul>}
        </section>
        {(me.perms.people || me.perms.finance) && (
          <section className="panel">
            <div className="head"><h3>Pozor</h3></div>
            {d.certsExpiring.length === 0 && d.invoicesDue.length === 0 && <Empty title="Nič neblíži k termínu" />}
            <ul className="list">
              {d.certsExpiring.map((c) => (
                <li key={`c${c.id}`}><span className="chip warn">Školenie</span><span className="grow">{c.person_name}: {c.name}</span><span className={c.valid_to < todayIso() ? 'due late' : 'muted'}>{fmtDateShort(c.valid_to)}</span></li>
              ))}
              {d.invoicesDue.map((f) => (
                <li key={`f${f.id}`}><span className="chip bad">Splatnosť</span><span className="grow">{f.title} · {fmtEur(f.amount)}</span><span className={f.due < todayIso() ? 'due late' : 'muted'}>{fmtDateShort(f.due)}</span></li>
              ))}
            </ul>
          </section>
        )}
        <section className="panel">
          <div className="head"><h3>Stav kanbanu</h3></div>
          <ul className="list">
            {STATUSES.filter((s) => s.key !== 'done').map((s) => (
              <li key={s.key}><span className="grow">{s.label}</span><b>{d.counts[s.key]}</b></li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
