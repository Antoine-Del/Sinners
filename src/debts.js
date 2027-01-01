// Ardoises : qui doit quoi à qui, en texte libre (« 50.000$ », « 2 Uzi »). Réservé aux admins.
export function debts({ on, need, text, one, all, run, tx, log, logChanges }) {
  const GONE = 'Cette ardoise n’existe plus.';
  const maybe = (v, label) => (v === undefined || v === null || (typeof v === 'string' && !v.trim()) ? null : text(v, label, 120));
  const read = (b) => {
    const d = { who: text(b.who, 'Le nom', 60), owed: maybe(b.owed, '« On leur doit »'), due: maybe(b.due, '« Ils nous doivent »') };
    need(d.owed || d.due, 'Écris ce qu’on leur doit ou ce qu’ils nous doivent.');
    return d;
  };
  const debt = (id) => { const d = one('SELECT * FROM debts WHERE id = ?', id); need(d, GONE, 404); return d; };
  const NONE = { who: null, owed: null, due: null };
  const diff = (a, b) => [['Nom', 'who'], ['On leur doit', 'owed'], ['Ils nous doivent', 'due']].map(([label, k]) => ({ label, from: a[k], to: b[k] })).filter((c) => c.label !== 'Nom' || (c.from && c.to));
  const settle = (action, from, to, msg) => ({ params: [id], me }) => tx(() => {
    const d = debt(+id);
    need(run(`UPDATE debts SET settled_at = ?, settled_by = ? WHERE id = ? AND settled_at IS ${from}`, ...to(me), +id).changes === 1, msg, 409);
    log(me, 'debt', action, d.who, { owed: d.owed, due: d.due });
    return {};
  });

  on('GET', '/api/debts', 'admin', () => ({
    debts: all(`SELECT id, who, owed, due, created_at AS createdAt, created_by AS createdBy, settled_at AS settledAt, settled_by AS settledBy
      FROM debts ORDER BY COALESCE(settled_at, created_at) DESC, id DESC`),
    names: all("SELECT name FROM users WHERE role = 'pm' AND active = 1 ORDER BY name COLLATE NOCASE").map((u) => u.name),
  }));
  on('POST', '/api/debts', 'admin', ({ body, me }) => {
    const d = read(body);
    return tx(() => {
      const id = Number(run('INSERT INTO debts (who, owed, due, created_at, created_by) VALUES (?,?,?,?,?)', d.who, d.owed, d.due, Date.now(), me.name).lastInsertRowid);
      logChanges(me, 'debt', 'add', d.who, diff(NONE, d));
      return { id };
    });
  });
  on('PATCH', '/api/debts/:id', 'admin', ({ params: [id], body, me }) => {
    const d = read(body);
    tx(() => {
      const old = debt(+id);
      run('UPDATE debts SET who = ?, owed = ?, due = ? WHERE id = ?', d.who, d.owed, d.due, +id);
      logChanges(me, 'debt', 'edit', d.who, diff(old, d));
    });
    return {};
  });
  on('POST', '/api/debts/:id/settle', 'admin', settle('settle', 'NULL', (me) => [Date.now(), me.name], 'Cette ardoise est déjà réglée.'));
  on('POST', '/api/debts/:id/unsettle', 'admin', settle('unsettle', 'NOT NULL', () => [null, null], 'Cette ardoise est déjà en cours.'));
  on('DELETE', '/api/debts/:id', 'admin', ({ params: [id], me }) => {
    tx(() => { const d = debt(+id); run('DELETE FROM debts WHERE id = ?', +id); logChanges(me, 'debt', 'delete', d.who, diff(d, NONE)); });
    return {};
  });
}
