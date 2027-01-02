// Page « Stock » et ses réglages (super admin). Les outils communs viennent d'app.js.
export function stockPages({ h, icon, api, busy, button, plusButton, dialog, field, heading, toast, money, whole, removeButton, isBoss }) {
  const nf = (n) => n.toLocaleString('fr-FR');
  // « 1 pochon », « 3 pochons » : les étapes sont saisies au pluriel, un seul mot perd son « s ».
  const label = (n, unit) => (n > 1 ? unit : unit.replace(/^(\S+)s$/, '$1')).toLowerCase();
  /** Un item simple a une seule étape, sans nom : on montre juste le nombre. */
  const count = (n, u) => [h('strong', nf(n)), u.name && ` ${label(n, u.name)}`];
  const isSimple = (i) => i.units.length === 1 && !i.units[0].name;
  const ICONS = { box: 'Carton', sprig: 'Branche', leaf: 'Feuille', pill: 'Gélule', cloud: 'Nuage', gem: 'Cristal', cash: 'Argent', gun: 'Arme', ammo: 'Munitions', bottle: 'Bouteille', key: 'Clé', tool: 'Outil' };
  const sign = (name) => icon(`g-${ICONS[name] ? name : 'box'}`, 'g');
  const load = () => api('GET', '/api/stock');
  const has = (set, item) => item.units.some((u) => set[u.id]);
  const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);

  // ---------- page ----------
  function stockView(main) {
    const box = h('div', h('div.skeleton'));
    let only = null;
    main.append(heading('Stock'), box);
    const refresh = async () => {
      try { draw(await load()); } catch (e) { box.replaceChildren(h('p.error', { role: 'alert' }, e.message)); }
    };
    function draw(data) {
      const { items, places } = data;
      if (!items.some((i) => i.id === only)) only = null;
      if (!places.length) return box.replaceChildren(h('div.empty', h('h2', 'Aucun appartement'), isBoss() ? h('p', 'Ajoute tes appartements et tes items dans ', h('a', { href: '#reglages' }, 'Réglages'), '.') : h('p', 'Le stock n’est pas encore rempli.')));
      const total = (u, set = 'stock') => sum(places, (p) => p[set][u.id] || 0);
      const units = items.flatMap((i) => i.units), held = units.filter((u) => total(u)), missing = held.filter((u) => u.price === null).length;
      const cash = sum(places, (p) => p.cash), max = sum(places, (p) => p.max || 0);
      const item = items.find((i) => i.id === only);
      const shown = item ? places.filter((p) => has(p.stock, item) || has(p.reserve, item)) : places;
      const pick = (id) => { only = only === id ? null : id; draw(data); box.querySelector(`[data-item="${id}"]`)?.focus({ preventScroll: true }); };
      box.replaceChildren(
        h('div.sums',
          h('div', h('p.muted.tag', sign('cash'), 'Argent'), h('p.sum', money(cash)), max > 0 && h('p.muted', `sur ${money(max)}`)),
          (isBoss() || !held.length || missing < held.length) && h('div', h('p.muted', 'Valeur marchande'), (!held.length || missing < held.length) && h('p.sum', money(sum(held, (u) => total(u) * (u.price || 0)))),
            missing ? h('p.muted', `${missing} prix ${isBoss() ? 'à mettre dans ' : `manquant${missing > 1 ? 's' : ''}`}`, isBoss() && h('a', { href: '#reglages' }, 'Réglages')) : h('p.muted', 'Hors réserve'))),
        h('div.totals', { role: 'group', 'aria-label': 'Stock total, filtrer par item' }, items.map((i) => h('button', { type: 'button', 'data-item': i.id, 'aria-pressed': String(i.id === only), onclick: () => pick(i.id) },
          h('b.tag', sign(i.icon), i.name),
          h('span.steps', i.units.map((u) => { const n = total(u); return h(n ? 'span' : 'span.zero', count(n, u)); })),
          has(Object.fromEntries(i.units.map((u) => [u.id, total(u, 'reserve')])), i) && h('small', `Réserve : ${i.units.filter((u) => total(u, 'reserve')).map((u) => `${nf(total(u, 'reserve'))} ${label(total(u, 'reserve'), u.name)}`.trim()).join(', ')}`)))),
        h('div.section', h('h2', item ? `Où est : ${item.name}` : 'Appartements'), item && button('Tout voir', 'quiet', () => pick(only))),
        shown.length ? h('div.places', shown.map((p) => place(p, item ? [item] : items, () => editDialog(p, items, only, refresh)))) : h('p.muted', 'Aucun appartement n’en a.'));
    }
    refresh();
  }
  function place(p, items, edit) {
    const line = (i, set, reserve) => has(set, i) && h(reserve ? 'li.apart' : 'li', h('span.tag', sign(i.icon), h('span', i.name, reserve && h('small', 'réserve'))),
      h('span.steps', i.units.filter((u) => set[u.id]).map((u) => h('span', count(set[u.id], u)))));
    const lines = items.flatMap((i) => [line(i, p.stock), line(i, p.reserve, true)]).filter(Boolean);
    const over = p.max !== null && p.cash > p.max;
    return h('article.place', h('div.head', h('h3', p.name), h('p', h(over ? 'strong.over' : 'strong', money(p.cash)), p.max !== null && h('span.muted', ` / ${money(p.max)}`))),
      p.max > 0 && h('div.bar', { 'aria-hidden': 'true' }, h('i', { style: `width: ${Math.min(100, (p.cash / p.max) * 100)}%` })),
      lines.length ? h('ul', lines) : h('p.muted.nothing', 'Aucun item'),
      button('Modifier', '', edit, { 'aria-label': `Modifier le stock de ${p.name}` }));
  }

  // ---------- mouvement ----------
  function editDialog(p, items, first, done) {
    const d = dialog(p.name, '.place-edit'), err = h('p.error', { role: 'alert' }), go = h('button.btn.main', { type: 'submit' }, 'Enregistrer');
    const row = (key, name, now, change, item) => ({ key, name, now, change, raw: '', item });
    const parts = [{ id: 0, icon: 'cash', name: 'Argent', rows: [{ ...row('cash', 'Argent ($)', p.cash), fills: [['Vide', 0], ...(p.max ? [['Max', p.max]] : [])] }] }, ...items.map((i) => ({ id: i.id, icon: i.icon, name: i.name,
      rows: i.units.flatMap((u) => [false, true].map((reserve) => ({ ...row(`${u.id}`, u.name || 'Quantité', (reserve ? p.reserve : p.stock)[u.id] || 0), unit: u.id, simple: !u.name, reserve }))) }))];
    let at = parts.find((x) => x.id === first) || parts[0];
    /** Comme avec le bot : « +10 » ajoute, « -10 » retire, « 10 » remplace. */
    const read = (r) => {
      const raw = r.raw.replace(/[\s$]/g, '').replace(/^[−–]/, '-'), sign = /^[+-]/.exec(raw)?.[0];
      if (!raw) return null;
      const n = whole(raw.slice(sign ? 1 : 0));
      return sign ? { op: 'add', n: +`${sign}${n}`, to: r.now + +`${sign}${n}` } : { op: 'set', n, to: n };
    };
    const tabs = h('div.tabs', { role: 'group', 'aria-label': 'À modifier' }), body = h('div');
    const dots = () => parts.forEach((x, k) => { tabs.children[k].lastChild.textContent = x.rows.some((r) => r.raw.trim()) ? '•' : ''; });
    const input = (r) => {
      const out = h('p.hint', { 'aria-live': 'polite' });
      const paint = () => {
        let c = null, bad = '';
        if (!/^\s*[+−–-]\s*$/.test(r.raw)) try { c = read(r); if (c?.to < 0) bad = `Il n’y en a que ${nf(r.now)}.`; } catch (e) { bad = e.message; }
        out.className = bad ? 'hint error' : 'hint';
        out.textContent = bad || (c ? `${nf(r.now)} → ${nf(c.to)}` : `Actuellement ${nf(r.now)}`);
        [...keys.children].forEach((b) => b.setAttribute('aria-pressed', String(r.raw.trim().replace(/^[−–]/, '-')[0] === b.value)));
        dots();
      };
      const el = h('input', { value: r.raw, inputMode: 'numeric', autocomplete: 'off', maxLength: 15, oninput: () => { r.raw = el.value; paint(); } });
      // Certains claviers de téléphone n'ont ni + ni - : ces touches posent le signe, sans fermer le clavier.
      const keys = h('div.signs', [['-', '−', 'Retirer'], ['+', '+', 'Ajouter']].map(([v, text, label]) => h('button', { type: 'button', value: v, 'aria-label': `${label}, ${r.name}`, onpointerdown: (e) => e.preventDefault(), onclick: () => {
        const rest = el.value.trim().replace(/^[+−–-]\s*/, '');
        r.raw = el.value = el.value.trim().replace(/^[−–]/, '-')[0] === v ? rest : v + rest;
        el.focus(); el.setSelectionRange(el.value.length, el.value.length); paint();
      } }, text)));
      const f = field(r.name, el); f.classList.add('move'); f.append(out, keys); paint();
      // « Vide » et « Max » remplissent la case, l'enregistrement reste à confirmer.
      return r.fills ? [f, h('div.fills', r.fills.map(([name, n]) => button(name, '', () => { r.raw = el.value = nf(n); paint(); }, { 'aria-label': `${name}, mettre ${money(n)}` })))] : f;
    };
    function show(part) {
      at = part;
      parts.forEach((x, k) => tabs.children[k].setAttribute('aria-pressed', String(x === part)));
      const apart = part.rows.filter((r) => r.reserve);
      body.replaceChildren(h('p.hint.how', h('b', '+10'), ' ajoute, ', h('b', '-10'), ' retire, ', h('b', '10'), ' remplace.'), h('div', part.rows.filter((r) => !r.reserve).map(input)),
        ...(apart.length ? [h('details', { open: apart.some((r) => r.now || r.raw) }, h('summary', 'Réserve, comptée à part'), h('div', apart.map(input)))] : []));
      tabs.children[parts.indexOf(part)].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    tabs.append(...parts.map((x) => h('button', { type: 'button', onclick: () => show(x) }, sign(x.icon), x.name, h('span'))));
    d.append(h('form', { onsubmit: (e) => { e.preventDefault(); busy(go, async () => {
      const send = { lines: [] };
      for (const part of parts) for (const r of part.rows) {
        let c;
        try { c = read(r); } catch (x) { show(part); throw x; }
        if (!c) continue;
        if (c.to < 0) { show(part); throw new Error(`${part.id ? `${part.name}${r.simple ? '' : `, ${r.name.toLowerCase()}`}` : 'Argent'} : il n’y en a que ${nf(r.now)}.`); }
        const move = { op: c.op, n: c.n };
        if (r.unit) send.lines.push({ ...move, unit: r.unit, reserve: r.reserve }); else send.cash = move;
      }
      if (!send.cash && !send.lines.length) throw new Error('Écris au moins un nombre.');
      await api('POST', `/api/stock/places/${p.id}/move`, send);
      d.close(); toast(`Stock de ${p.name} mis à jour.`); await done();
    }, err); } }, tabs, body, err, h('footer', go)));
    show(at); dots();
  }

  // ---------- réglages ----------
  function stockSettings() {
    const itemsBox = h('div', h('p.muted', 'Chargement…')), placesBox = h('div');
    async function refresh() {
      try {
        const { items, places } = await load();
        itemsBox.replaceChildren(items.length ? h('ul.rows', items.map((i) => h('li', sign(i.icon), h('span.who', i.name, h('small', i.units.map((u) => (u.price === null ? u.name : `${u.name} ${money(u.price)}`.trim())).join(' · '))),
          button('Modifier', '', () => itemDialog(i, refresh), { 'aria-label': `Modifier ${i.name}` })))) : h('p.muted.nothing', 'Aucun item pour le moment.'));
        placesBox.replaceChildren(places.length ? h('ul.rows', places.map((p) => h('li', h('span.who', p.name, h('small', p.max === null ? 'Sans plafond' : `Plafond ${money(p.max)}`)),
          button('Modifier', '', () => placeDialog(p, refresh), { 'aria-label': `Modifier ${p.name}` })))) : h('p.muted.nothing', 'Aucun appartement pour le moment.'));
      } catch (e) { itemsBox.replaceChildren(h('p.error', { role: 'alert' }, e.message)); }
    }
    refresh();
    return [h('div.section', h('div', h('h2', 'Items du stock'), h('p.muted', 'Leur prix de vente, et leurs étapes s’il y en a.')), plusButton('Ajouter', () => itemDialog(null, refresh))), itemsBox,
      h('div.section', h('div', h('h2', 'Appartements'), h('p.muted', 'Où le stock est rangé.')), plusButton('Ajouter', () => placeDialog(null, refresh))), placesBox];
  }
  function itemDialog(i, done) {
    const d = dialog(i ? `Modifier ${i.name}` : 'Nouvel item'), err = h('p.error', { role: 'alert' }), go = h('button.btn.main', { type: 'submit' }, i ? 'Enregistrer' : 'Ajouter');
    const name = h('input', { value: i?.name ?? '', autocomplete: 'off', required: true, maxLength: 40 });
    const list = h('ul.steplist'), rows = [];
    // Sans étape, l'item n'a qu'une quantité et un prix. La première étape ajoutée reprend les deux.
    const simple = { id: undefined, price: h('input', { inputMode: 'numeric', autocomplete: 'off', maxLength: 15 }) };
    const priceField = field('Prix de vente ($)', simple.price), stepsLabel = h('p.lab', 'Étapes et prix de vente'), kept = h('p.hint', 'La quantité déjà en stock passe dans la première étape.');
    const mode = () => { priceField.hidden = rows.length > 0; stepsLabel.hidden = list.hidden = !rows.length; kept.hidden = !i || !isSimple(i) || !rows.length; };
    const addStep = () => {
      const n = rows.length ? add() : add({ id: simple.id, name: '' });
      if (rows.length === 1) rows[0].price.value = simple.price.value;
      mode(); n.focus();
    };
    const add = (u) => {
      const n = h('input', { value: u?.name ?? '', placeholder: 'Paquets', 'aria-label': 'Nom de l’étape', autocomplete: 'off', required: true, maxLength: 30 });
      const price = h('input', { value: u?.price != null ? nf(u.price) : '', placeholder: 'Prix $', 'aria-label': 'Prix de vente d’une unité', inputMode: 'numeric', autocomplete: 'off', maxLength: 15 });
      const r = { price, get: () => ({ id: u?.id, name: n.value, price: price.value.trim() ? whole(price.value) : null }) };
      const el = h('li', n, price, h('button.btn.quiet.icon', { type: 'button', 'aria-label': 'Retirer cette étape', onclick: () => {
        if (rows.length === 1) { simple.id = u?.id; simple.price.value = price.value; }
        rows.splice(rows.indexOf(r), 1); el.remove(); mode();
      } }, icon('close')));
      rows.push(r); list.append(el); return n;
    };
    if (i && !isSimple(i)) i.units.forEach(add);
    else if (i) { simple.id = i.units[0].id; simple.price.value = i.units[0].price === null ? '' : nf(i.units[0].price); }
    mode();
    let pic = ICONS[i?.icon] ? i.icon : 'box';
    const pics = h('div.pics', { role: 'group', 'aria-label': 'Icône' }, Object.entries(ICONS).map(([k, label]) => h('button', { type: 'button', title: label, 'aria-label': label, 'aria-pressed': String(k === pic), onclick: (e) => { pic = k; [...pics.children].forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget))); } }, sign(k))));
    d.append(h('form', { onsubmit: (e) => { e.preventDefault(); busy(go, async () => {
      await api(i ? 'PATCH' : 'POST', i ? `/api/stock/items/${i.id}` : '/api/stock/items', { name: name.value, icon: pic, units: rows.length ? rows.map((r) => r.get()) : [{ id: simple.id, name: '', price: simple.price.value.trim() ? whole(simple.price.value) : null }] });
      d.close(); toast(i ? 'Item mis à jour.' : 'Item ajouté.'); await done();
    }, err); } }, field('Item', name), h('p.lab', 'Icône'), pics, priceField, stepsLabel, list, kept, button('Ajouter une étape', '', addStep),
    h('p.hint', 'Prix et étapes sont facultatifs. Le prix sert à calculer la valeur marchande.'), err,
    h('footer', i && removeButton(`/api/stock/items/${i.id}`, 'Confirmer, stock compris', async () => { d.close(); toast(`${i.name} supprimé.`); await done(); }, err), go)));
    if (!i) name.focus();
  }
  function placeDialog(p, done) {
    const d = dialog(p ? `Modifier ${p.name}` : 'Nouvel appartement'), err = h('p.error', { role: 'alert' }), go = h('button.btn.main', { type: 'submit' }, p ? 'Enregistrer' : 'Ajouter');
    const name = h('input', { value: p?.name ?? '', autocomplete: 'off', required: true, maxLength: 40 });
    const max = h('input', { value: p?.max != null ? nf(p.max) : '', inputMode: 'numeric', autocomplete: 'off', maxLength: 15 });
    d.append(h('form', { onsubmit: (e) => { e.preventDefault(); busy(go, async () => {
      await api(p ? 'PATCH' : 'POST', p ? `/api/stock/places/${p.id}` : '/api/stock/places', { name: name.value, max: max.value.trim() ? whole(max.value) : null });
      d.close(); toast(p ? 'Appartement mis à jour.' : 'Appartement ajouté.'); await done();
    }, err); } }, field('Nom', name), field('Plafond d’argent ($)', max, 'Laisse vide s’il n’y en a pas.'), err,
    h('footer', p && removeButton(`/api/stock/places/${p.id}`, 'Confirmer, stock compris', async () => { d.close(); toast(`${p.name} supprimé.`); await done(); }, err), go)));
    if (!p) name.focus();
  }
  return { stockView, stockSettings };
}
