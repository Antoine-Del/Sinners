// Page « Ardoise » (admins). Les outils communs viennent d'app.js.
export function debtPages({ h, api, busy, button, plusButton, dialog, field, heading, toast, removeButton }) {
  const day = (t) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });

  function debtsView(main) {
    const box = h('div', h('div.skeleton')), tabs = h('div.tabs', { role: 'group', 'aria-label': 'Filtrer les ardoises' });
    let data = null, settled = false;
    main.append(h('div.narrow', heading('Ardoise', plusButton('Ajouter', () => debtDialog(null, data?.names ?? [], load))), tabs, box));
    async function load() {
      try { data = await api('GET', '/api/debts'); draw(); } catch (e) { box.replaceChildren(h('p.error', { role: 'alert' }, e.message)); }
    }
    function draw() {
      const open = data.debts.filter((d) => !d.settledAt), done = data.debts.filter((d) => d.settledAt), shown = settled ? done : open;
      tabs.replaceChildren(...[['En cours', false, open], ['Réglées', true, done]].map(([label, v, list]) => h('button', { type: 'button', 'aria-pressed': String(v === settled), onclick: () => { settled = v; draw(); tabs.children[+v].focus({ preventScroll: true }); } }, label, h('span', String(list.length || '')))));
      box.replaceChildren(shown.length ? h('ul.debts', shown.map(row))
        : h('div.empty', h('h2', settled ? 'Rien de réglé' : 'Aucune ardoise'), h('p', settled ? 'Les ardoises réglées arrivent ici.' : 'Ajoute ce qu’on doit à quelqu’un, ou ce qu’il nous doit.')));
    }
    function row(d) {
      const act = (name, msg) => (e) => busy(e.currentTarget, async () => { try { await api('POST', `/api/debts/${d.id}/${name}`); toast(msg); } finally { await load(); } });
      const line = (label, value) => value && h('div', h('dt', label), h('dd', value));
      return h('li', h('h3', d.who), h('dl', line('On leur doit', d.owed), line('Ils nous doivent', d.due)),
        h('p.muted', d.settledAt ? `Réglée le ${day(d.settledAt)} par ${d.settledBy}` : `Notée le ${day(d.createdAt)} par ${d.createdBy}`),
        h('div.acts', button('Modifier', '', () => debtDialog(d, data.names, load), { 'aria-label': `Modifier l’ardoise de ${d.who}` }),
          d.settledAt ? button('Remettre en cours', '', act('unsettle', 'Ardoise de nouveau en cours.'), { 'aria-label': `Remettre en cours l’ardoise de ${d.who}` })
            : button('Marquer réglée', 'main', act('settle', 'Ardoise réglée.'), { 'aria-label': `Marquer réglée l’ardoise de ${d.who}` })));
    }
    load();
  }

  function debtDialog(d, names, done) {
    const w = dialog(d ? `Ardoise de ${d.who}` : 'Nouvelle ardoise'), err = h('p.error', { role: 'alert' }), go = h('button.btn.main', { type: 'submit' }, d ? 'Enregistrer' : 'Ajouter');
    const input = (value, placeholder, more) => h('input', { value: value ?? '', placeholder, autocomplete: 'off', maxLength: 120, ...more });
    const who = input(d?.who, 'Nom', { required: true, maxLength: 60, list: 'debt-names' }), owed = input(d?.owed, 'Ex : 50.000$'), due = input(d?.due, 'Ex : 2 Uzi');
    w.append(h('form', { onsubmit: (e) => { e.preventDefault(); busy(go, async () => {
      await api(d ? 'PATCH' : 'POST', d ? `/api/debts/${d.id}` : '/api/debts', { who: who.value, owed: owed.value, due: due.value });
      w.close(); toast(d ? 'Ardoise mise à jour.' : 'Ardoise ajoutée.'); await done();
    }, err); } }, field('Qui ?', who), h('datalist', { id: 'debt-names' }, names.map((n) => h('option', { value: n }))), field('On leur doit', owed), field('Ils nous doivent', due), err,
    h('footer', d && removeButton(`/api/debts/${d.id}`, 'Confirmer la suppression', async () => { w.close(); toast('Ardoise supprimée.'); await done(); }, err), go)));
    if (!d) who.focus();
  }
  return { debtsView };
}
