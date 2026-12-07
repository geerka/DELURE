import React, { useState } from 'react';
import { api } from '../api.js';
import { useLoad, PageHead, Empty, fmtDateTime } from '../ui.jsx';

export default function Activity() {
  const [data, error] = useLoad(() => api('/activity'), [], 20000);
  const [q, setQ] = useState('');
  if (error) return <p className="error-text">{error}</p>;
  if (!data) return <p className="muted">Načítavam…</p>;
  const rows = data.activity.filter((a) => !q || `${a.username} ${a.action} ${a.detail}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <PageHead title="História zmien" sub="Kto čo urobil. Zobrazuje sa posledných 300 záznamov.">
        <input type="search" placeholder="Hľadať" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 220 }} aria-label="Hľadať" />
      </PageHead>
      {rows.length === 0 ? <Empty title="Nič sme nenašli" /> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Čas</th><th>Používateľ</th><th>Akcia</th><th>Detail</th></tr></thead>
            <tbody>{rows.map((a) => <tr key={a.id}><td className="muted" style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(a.ts)}</td><td>{a.username}</td><td>{a.action}</td><td className="muted">{a.detail}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </>
  );
}
