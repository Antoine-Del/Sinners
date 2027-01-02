// Notes du groupe, en texte libre (les tarifs, par exemple). Réservé aux admins.
export function notes({ on, need, text, one, all, run, tx, log }) {
  const MAX = 4000;
  const note = (id) => { const n = one('SELECT * FROM notes WHERE id = ?', id); need(n, 'Cette note n’existe plus.', 404); return n; };
  const read = (b) => {
    const title = text(b?.title, 'Le titre', 60), body = typeof b?.body === 'string' ? b.body.replace(/\r\n?/g, '\n').replace(/[^\S\n]+$/gm, '').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '') : '';
    need(body, 'Le texte est vide.');
    need(body.length <= MAX, `Le texte est trop long (${MAX} caractères maximum).`);
    return { title, body };
  };
  const lines = (s) => s.split('\n').filter(Boolean);
  const add = (n, who) => Number(run('INSERT INTO notes (title, body, updated_at, updated_by) VALUES (?,?,?,?)', n.title, n.body, Date.now(), who).lastInsertRowid);

  on('GET', '/api/notes', 'admin', () => all('SELECT id, title, body, rev, updated_at AS updatedAt, updated_by AS updatedBy FROM notes ORDER BY title COLLATE NOCASE, id'));
  on('POST', '/api/notes', 'admin', ({ body, me }) => {
    const n = read(body);
    return tx(() => { const id = add(n, me.name); log(me, 'note', 'add', n.title, { added: lines(n.body) }); return { id }; });
  });
  on('PATCH', '/api/notes/:id', 'admin', ({ params: [id], body, me }) => {
    const n = read(body);
    tx(() => {
      const old = note(+id);
      // Deux admins sur la même note : le second ne doit pas effacer le travail du premier sans le voir.
      need(body.rev === old.rev, 'Cette note vient d’être modifiée par quelqu’un d’autre. Copie ton texte, ferme, puis rouvre-la.', 409);
      if (n.title === old.title && n.body === old.body) return;
      run('UPDATE notes SET title = ?, body = ?, rev = rev + 1, updated_at = ?, updated_by = ? WHERE id = ?', n.title, n.body, Date.now(), me.name, +id);
      const a = lines(old.body), b = lines(n.body);
      log(me, 'note', 'edit', n.title, { ...(n.title !== old.title && { changes: [{ label: 'Titre', from: old.title, to: n.title }] }), removed: a.filter((l) => !b.includes(l)), added: b.filter((l) => !a.includes(l)) });
    });
    return {};
  });
  on('DELETE', '/api/notes/:id', 'admin', ({ params: [id], me }) => {
    tx(() => { const n = note(+id); run('DELETE FROM notes WHERE id = ?', +id); log(me, 'note', 'delete', n.title, { removed: lines(n.body) }); });
    return {};
  });

  /** Notes de départ, lues une seule fois : le dépôt est public, leur contenu n'y est pas. */
  function seed(encoded) {
    if (!encoded || one("SELECT 1 FROM settings WHERE key = 'notes_seeded'")) return;
    try {
      const list = JSON.parse(Buffer.from(encoded, 'base64').toString()).map(read);
      tx(() => { list.forEach((n) => add(n, null)); run("INSERT INTO settings (key, value) VALUES ('notes_seeded', 1)"); });
      console.log(`Notes de départ enregistrées : ${list.length}.`);
    } catch (e) { console.error('Notes de départ ignorées :', e.message); }
  }
  return { seed };
}
