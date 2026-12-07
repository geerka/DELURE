import { all, get, run, now } from './db.js';
import { hashPassword } from './auth.js';

export function seedDefaults() {
  if (get('SELECT id FROM channels LIMIT 1')) return;
  const add = (name, depts) => run("INSERT INTO channels (name, kind, depts, created_at) VALUES (?, 'channel', ?, ?)", [name, JSON.stringify(depts), now()]);
  add('Všeobecné', []);
  add('Technik a administratíva', ['technik', 'administrativa']);
  add('Financie', ['financie']);
}

const day = (offset) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

export function seedDemo() {
  if (get("SELECT id FROM users WHERE username = 'marek'")) return;
  const pw = hashPassword('demo12345');
  const mk = (username, name, role, dept, title) =>
    run('INSERT INTO users (username, name, password_hash, role, dept, title, created_at) VALUES (?,?,?,?,?,?,?)', [username, name, pw, role, dept, title, now()]).id;
  const eva = mk('eva', 'Eva Kováčová', 'admin', 'administrativa', 'Hlavná administrátorka');
  const marek = mk('marek', 'Marek Horváth', 'member', 'technik', 'Hlavný technik');
  const jana = mk('jana', 'Jana Svobodová', 'member', 'administrativa', 'Personalistika');
  const peter = mk('peter', 'Peter Novák', 'member', 'financie', 'Účtovník');
  const tomas = mk('tomas', 'Tomáš Baláž', 'member', 'technik', 'Servisný technik');

  const task = (title, status, o) => run(
    `INSERT INTO tasks (title, description, status, priority, owner_dept, holder_dept, assignee_id, creator_id, due, estimate_h, labels, position, waiting_since, done_at, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [title, o.desc || null, status, o.priority || 'normal', o.owner, o.holder || o.owner, o.assignee || null, o.creator, o.due || null, o.est || null,
      JSON.stringify(o.labels || []), o.pos || 0, status === 'waiting' ? o.since || now() : null, status === 'done' ? now() : null, now(), now()],
  ).id;

  const t1 = task('Zmluva s novým technikom – podklady', 'waiting', { owner: 'technik', holder: 'administrativa', creator: marek, assignee: jana, priority: 'high', due: day(3), labels: ['Nábor', 'Zmluvy'], desc: 'Potrebujeme pripraviť zmluvu a pracovnú zmluvu pre nového kolegu. Nástup od 1. v mesiaci.', pos: 1, since: new Date(Date.now() - 3 * 864e5).toISOString() });
  task('Objednať náhradné diely a náradie', 'waiting', { owner: 'technik', holder: 'financie', creator: marek, assignee: peter, due: day(5), labels: ['Vybavenie'], est: 1, pos: 2, since: new Date(Date.now() - 1 * 864e5).toISOString() });
  task('Školenie BOZP – termíny pre všetkých technikov', 'doing', { owner: 'administrativa', creator: eva, assignee: jana, due: day(10), labels: ['Školenia', 'BOZP'], est: 6, pos: 1 });
  task('Rozpis služobných vozidiel na jar', 'new', { owner: 'technik', creator: marek, assignee: marek, due: day(14), labels: ['Výjazdy'], pos: 1 });
  task('Nový pracovný odev pre technikov', 'new', { owner: 'technik', holder: 'administrativa', creator: tomas, labels: ['Vybavenie'], pos: 2 });
  task('Podklady k vyúčtovaniu cestovných náhrad', 'review', { owner: 'financie', holder: 'financie', creator: peter, assignee: peter, due: day(-1), priority: 'urgent', labels: ['Financie'], est: 3, pos: 1 });
  task('Prehľad dovoleniek na leto', 'done', { owner: 'administrativa', creator: eva, assignee: jana, labels: ['Dovolenky'], pos: 1 });
  task('Servisná zmluva – podpis dodatku', 'doing', { owner: 'administrativa', creator: eva, assignee: eva, due: day(2), priority: 'high', labels: ['Zmluvy'], est: 2, pos: 2 });

  run('INSERT INTO comments (task_id, user_id, body, created_at) VALUES (?,?,?,?)', [t1, marek, 'Potrebujem to mať hotové do piatku, nový kolega nastupuje v pondelok. @jana vieš to stihnúť?', now()]);
  run('INSERT INTO comments (task_id, user_id, body, created_at) VALUES (?,?,?,?)', [t1, jana, 'Stihnem. Chýba mi ešte rodné číslo a číslo účtu, pošli ich cez dokumenty.', now()]);

  const ev = (title, type, start, end, user) => run('INSERT INTO events (title, type, start, end, user_id, created_by, created_at) VALUES (?,?,?,?,?,?,?)', [title, type, start, end, user || null, eva, now()]);
  ev('Dovolenka', 'vacation', day(4), day(8), tomas);
  ev('Týždenná porada', 'meeting', `${day(1)}T08:30`, null);
  ev('Školenie BOZP', 'training', day(10), null);
  ev('Pohovor – servisný technik', 'interview', `${day(2)}T13:00`, null);
  ev('Výjazd – nitrianska prevádzka', 'trip', day(3), day(3), marek);
  ev('PN', 'sick', day(0), day(1), jana);

  for (let i = 0; i < 24; i++) {
    const d = day(-i);
    const dow = new Date(d).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    run('INSERT INTO worklogs (user_id, task_id, day, hours, note, created_at) VALUES (?,?,?,?,?,?)', [marek, 4, d, 3 + (i % 3), 'Plánovanie a výjazdy', now()]);
    run('INSERT INTO worklogs (user_id, task_id, day, hours, note, created_at) VALUES (?,?,?,?,?,?)', [marek, 1, d, 2 + (i % 2), 'Komunikácia s administratívou', now()]);
    run('INSERT INTO worklogs (user_id, task_id, day, hours, note, created_at) VALUES (?,?,?,?,?,?)', [tomas, 5, d, 6 + (i % 2), 'Servis u zákazníkov', now()]);
    run('INSERT INTO worklogs (user_id, task_id, day, hours, note, created_at) VALUES (?,?,?,?,?,?)', [jana, 3, d, 5, 'HR agenda', now()]);
    run('INSERT INTO worklogs (user_id, task_id, day, hours, note, created_at) VALUES (?,?,?,?,?,?)', [peter, 6, d, 6, 'Účtovníctvo', now()]);
  }

  const person = (name, position, dept, userId, rate, start) =>
    run('INSERT INTO people (name, position, dept, user_id, hourly_rate, start_date, contract, created_at) VALUES (?,?,?,?,?,?,?,?)', [name, position, dept, userId, rate, start, 'Pracovná zmluva', now()]).id;
  const pEva = person('Eva Kováčová', 'Hlavná administrátorka', 'administrativa', eva, 11, '2021-03-01');
  const pMarek = person('Marek Horváth', 'Hlavný technik', 'technik', marek, 14, '2019-09-01');
  const pJana = person('Jana Svobodová', 'Personalistika', 'administrativa', jana, 9.5, '2022-05-15');
  const pPeter = person('Peter Novák', 'Účtovník', 'financie', peter, 12, '2020-01-10');
  const pTomas = person('Tomáš Baláž', 'Servisný technik', 'technik', tomas, 10, '2023-02-01');
  const cert = (p, n, v) => run('INSERT INTO certs (person_id, name, valid_to) VALUES (?,?,?)', [p, n, v]);
  cert(pMarek, 'Vyhláška 508 – elektrotechnik', day(400));
  cert(pTomas, 'Vodičský preukaz skupiny B', day(900));
  cert(pTomas, 'Školenie BOZP', day(20));
  cert(pMarek, 'Školenie BOZP', day(25));
  cert(pJana, 'Prvá pomoc', day(150));

  // výplaty za 4 predchádzajúce mesiace
  for (let m = 4; m >= 1; m--) {
    const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - m);
    const period = d.toISOString().slice(0, 7);
    [[pEva, 1850, 120], [pMarek, 2300, 150], [pJana, 1500, 0], [pPeter, 1700, 80], [pTomas, 1400, 60]].forEach(([p, base, bonus]) => {
      const gross = base + bonus;
      run('INSERT INTO payroll (person_id, period, base, hours, bonus, deductions, levies, status, paid_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        [p, period, base, 160, bonus, 0, Math.round(gross * 0.134 * 100) / 100, 'paid', now(), now()]);
    });
  }

  const fin = (kind, title, amount, category, daysAgo, status, extra = {}) =>
    run('INSERT INTO finance_items (kind, title, amount, category, supplier, day, due, status, requested_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      [kind, title, amount, category, extra.supplier || null, day(-daysAgo), extra.due || null, status, marek, now(), now()]);
  for (let m = 0; m < 5; m++) {
    const off = m * 30 + 3;
    fin('income', 'Servisné paušály', 11800 + m * 250, 'Servis', off, 'paid');
    fin('income', 'Výjazdy a opravy', 4300 + (m % 3) * 500, 'Opravy', off + 5, 'paid');
    fin('expense', 'Prenájom dielne', 850, 'Prenájom', off + 2, 'paid', { supplier: 'Dielne s.r.o.' });
    fin('expense', 'Pohonné hmoty', 540 + (m % 2) * 90, 'Vozidlá', off + 8, 'paid', { supplier: 'Slovnaft' });
    fin('expense', 'Náhradné diely', 1100 + (m % 3) * 250, 'Materiál', off + 10, 'paid', { supplier: 'Elektro-Dielce' });
    fin('expense', 'Poistenie vozidiel', 260, 'Vozidlá', off + 12, 'paid', { supplier: 'Poisťovňa' });
  }
  fin('expense', 'Faktúra – náhradné diely (marec)', 1480, 'Materiál', 6, 'approved', { supplier: 'Elektro-Dielce', due: day(2) });
  fin('expense', 'Faktúra – školenie BOZP', 420, 'Školenia', 4, 'review', { supplier: 'BOZP Servis', due: day(9) });
  fin('expense', 'Nový akumulátorový skrutkovač', 310, 'Vybavenie', 2, 'new', { supplier: 'Náradie.sk', due: day(14) });
  fin('income', 'Zmluva – nový klient (záloha)', 3200, 'Servis', 1, 'review');

  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    ['budgets', JSON.stringify({ Materiál: 1300, Vozidlá: 800, Prenájom: 850, Školenia: 300, Vybavenie: 400 })]);

  const msg = (ch, user, body) => run('INSERT INTO messages (channel_id, user_id, body, created_at) VALUES (?,?,?,?)', [ch, user, body, now()]);
  const chTA = get("SELECT id FROM channels WHERE name = 'Technik a administratíva'").id;
  msg(chTA, marek, 'Ahoj, od pondelka nastupuje nový technik. Môžeš mu pripraviť zmluvu a prístupy?');
  msg(chTA, jana, 'Ahoj, jasné. Pošlem ti zoznam, čo budem od neho potrebovať.');
  msg(get("SELECT id FROM channels WHERE name = 'Všeobecné'").id, eva, 'Pripomienka: v piatok o 14:00 je spoločná porada.');
  console.log('[seed] Ukážkové dáta nahraté (používatelia: eva, marek, jana, peter, tomas; heslo demo12345)');
}
