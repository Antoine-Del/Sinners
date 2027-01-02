// Page « Notes » (admins). Les outils communs viennent d'app.js.
export function notePages({ h, api, busy, button, plusButton, dialog, field, heading, toast, removeButton }) {
  const day = (t) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });

  /** « Crochet : » seul sur sa ligne devient un titre, « PM : 200$ » une ligne nom et valeur, le reste du texte. */
  function layout(body) {
    const out = [];
    let list = null;
    for (const line of body.split('\n').map((l) => l.trim())) {
      const pair = line.match(/^([^:]{1,40}?)\s*:\s+(.+)$/), title = line.match(/^(.{1,60}?)\s*:$/);
      if (pair) { if (!list) out.push(list = h('dl')); list.append(h('div', h('dt', pair[1]), h('dd', pair[2]))); continue; }
      list = null;
      if (line) out.push(title ? h('h3', title[1]) : h('p', line));
    }
    return out;
  }

  function notesView(main) {
    const box = h('div', h('div.skeleton'));
    main.append(h('div.narrow', heading('Notes', plusButton('Ajouter', () => noteDialog(null, load))), box));
    async function load() {
      try {
        const notes = await api('GET', '/api/notes');
        box.replaceChildren(...(notes.length ? notes.map(show) : [h('div.empty', h('h2', 'Aucune note'), h('p', 'Ajoute ce que le groupe doit retrouver vite, comme les tarifs.'))]));
      } catch (e) { box.replaceChildren(h('p.error', { role: 'alert' }, e.message)); }
    }
    const show = (n) => h('article.note', h('header', h('h2', n.title), button('Modifier', '', () => noteDialog(n, load), { 'aria-label': `Modifier la note ${n.title}` })),
      layout(n.body), h('p.muted', `Mise à jour le ${day(n.updatedAt)}${n.updatedBy ? ` par ${n.updatedBy}` : ''}`));
    load();
  }

  function noteDialog(n, done) {
    const w = dialog(n ? 'Modifier la note' : 'Nouvelle note'), err = h('p.error', { role: 'alert' }), go = h('button.btn.main', { type: 'submit' }, n ? 'Enregistrer' : 'Ajouter');
    w.dataset.keep = '1'; // Un clic à côté ne doit pas perdre le texte.
    const title = h('input', { value: n?.title ?? '', required: true, maxLength: 60, autocomplete: 'off' }), body = h('textarea', { value: n?.body ?? '', required: true, maxLength: 4000, rows: 12 });
    w.append(h('form', { onsubmit: (e) => { e.preventDefault(); busy(go, async () => {
      await api(n ? 'PATCH' : 'POST', n ? `/api/notes/${n.id}` : '/api/notes', { title: title.value, body: body.value, rev: n?.rev });
      w.close(); toast(n ? 'Note mise à jour.' : 'Note ajoutée.'); await done();
    }, err); } }, field('Titre', title), field('Texte', body, '« Crochet : » seul sur une ligne fait un titre. « PM : 200$ » fait une ligne de prix.'), err,
    h('footer', n && removeButton(`/api/notes/${n.id}`, 'Confirmer la suppression', async () => { w.close(); toast('Note supprimée.'); await done(); }, err), go)));
    if (!n) title.focus();
  }
  return { notesView };
}
