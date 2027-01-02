// Page « Historique » (super admin). Les outils communs viennent d'app.js.
export function historyPage({ h, api, busy, button, heading, money }) {
  const AREAS = [[null, 'Tout'], ['stock', 'Stock'], ['vehicle', 'Véhicules'], ['debt', 'Ardoise'], ['note', 'Notes']];
  const clock = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const day = (t) => new Date(t).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const show = (v, cash) => (v === null ? 'rien' : typeof v !== 'number' ? v : cash ? money(v) : v.toLocaleString('fr-FR'));

  /** Ce qui s'est passé, en une phrase. Rien pour un mouvement de stock : les chiffres suffisent. */
  function sentence({ action, area, who, info }) {
    const to = info.finder ? ` à ${info.finder}` : '', was = info.wasPaid ? ', alors qu’il était payé' : '';
    if (area === 'vehicle') return {
      found: `Trouvé${info.finder && info.finder !== who ? `, au nom de ${info.finder}` : ''}`, lost: `Perdu, de nouveau à trouver${was}`,
      refuse: `Remis à trouver${info.finder ? `, trouvé par ${info.finder}` : ''}`, reopen: `Remis à trouver${was}${info.finder ? `, trouvé par ${info.finder}` : ''}`,
      validate: `Reçu, à payer${to}`, unvalidate: 'Réception annulée', pay: `Payé${to}`, unpay: `Paiement${to} annulé`,
      clear: `${info.names?.length} à trouver, supprimé${info.names?.length > 1 ? 's' : ''} à 6h : ${info.names?.join(', ')}`,
      settle: `Payé automatiquement${to}`, delete: `Supprimé de la liste${info.wasPaid ? ', déjà payé' : ''}` }[action];
    if (area === 'note') return { add: 'Note ajoutée', edit: 'Note modifiée', delete: 'Note supprimée' }[action];
    return { 'delete-item': 'Item supprimé', 'delete-place': 'Appartement supprimé', add: 'Ardoise ajoutée', edit: 'Ardoise modifiée', settle: 'Ardoise réglée', unsettle: 'Ardoise remise en cours', delete: 'Ardoise supprimée' }[action];
  }
  function change(c) {
    const gap = typeof c.from === 'number' && typeof c.to === 'number' ? c.to - c.from : 0;
    return h('li', h('span', c.label), h('span.vals', `${show(c.from, c.cash)} → `, h('strong', show(c.to, c.cash)), gap !== 0 && h('small', ` ${gap > 0 ? '+' : '−'}${show(Math.abs(gap), c.cash)}`)));
  }
  function row(r) {
    const text = sentence(r), debt = [['On leur doit', r.info.owed], ['Ils nous doivent', r.info.due]].filter(([, v]) => v);
    return h('li', h('div.top-line', h('h3', r.subject), h('time', { dateTime: new Date(r.at).toISOString() }, clock(r.at))),
      h('p.muted', r.who ? `Par ${r.who}` : 'Par le site'), text && h('p', text),
      r.info.changes?.length > 0 && h('ul', r.info.changes.map(change)),
      [['Retiré', r.info.removed], ['Ajouté', r.info.added]].map(([label, list]) => list?.length > 0 && h('p', `${label} : ${list.join(' · ')}`)),
      debt.length > 0 && h('ul', debt.map(([label, v]) => h('li', h('span', label), h('span.vals', h('strong', v))))));
  }

  function historyView(main) {
    const box = h('div', h('div.skeleton')), tabs = h('div.tabs', { role: 'group', 'aria-label': 'Filtrer l’historique' });
    let area = null, rows = [], more = false, seq = 0;
    const next = button('Voir plus', '', () => busy(next, () => load(true)));
    main.append(h('div.narrow', heading('Historique'), tabs, box));
    tabs.append(...AREAS.map(([k, label]) => h('button', { type: 'button', onclick: () => { area = k; paint(); load(); } }, label)));
    const paint = () => AREAS.forEach(([k], i) => tabs.children[i].setAttribute('aria-pressed', String(k === area)));
    async function load(older) {
      const n = ++seq, q = new URLSearchParams({ ...(area && { area }), ...(older && { before: rows.at(-1).id }) });
      try {
        const r = await api('GET', `/api/history?${q}`);
        if (n !== seq) return;
        rows = older ? [...rows, ...r.rows] : r.rows; more = r.more; draw();
      } catch (e) { if (n !== seq) return; if (older) throw e; box.replaceChildren(h('p.error', { role: 'alert' }, e.message)); }
    }
    function draw() {
      if (!rows.length) return box.replaceChildren(h('div.empty', h('h2', 'Rien pour le moment'), h('p', 'Les prochains changements s’affichent ici.')));
      const days = new Map();
      for (const r of rows) { const d = day(r.at); days.set(d, [...(days.get(d) ?? []), r]); }
      box.replaceChildren(...[...days].map(([d, list]) => h('section.log', h('h2', d), h('ol', list.map(row)))), ...(more ? [next] : []));
    }
    paint(); load();
  }
  return { historyView };
}
