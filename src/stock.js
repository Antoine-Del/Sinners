// Gestion de stock : des appartements, des items découpés en étapes, de l'argent.
// Chaque compte voit et modifie les quantités ; les items et les appartements sont réservés au super admin.
const MAX_QTY = 9_999_999, MAX_CASH = 999_999_999;

const ICONS = ['box', 'sprig', 'leaf', 'pill', 'cloud', 'gem', 'cash', 'gun', 'ammo', 'bottle', 'key', 'tool'];

export function stock({ db, on, need, text, one, all, run, tx, log, logChanges }) {
  const whole = (v, label, max) => { need(Number.isInteger(v) && v >= 0 && v <= max, `${label} doit être un nombre entier entre 0 et ${max.toLocaleString('fr-FR')}.`); return v; };
  const maybe = (v, label) => (v === null || v === undefined ? null : whole(v, label, MAX_CASH));
  const place = (id) => { const p = one('SELECT * FROM stock_places WHERE id = ?', id); need(p, 'Cet appartement n’existe plus.', 404); return p; };
  const free = (table, name, id, msg) => need(!one(`SELECT 1 FROM ${table} WHERE name = ? AND id <> ?`, name, id), msg, 409);
  const itemName = (v, id = 0) => { const n = text(v, 'Le nom', 40); free('stock_items', n, id, 'Cet item existe déjà.'); return n; };
  const placeName = (v, id = 0) => { const n = text(v, 'Le nom', 40); free('stock_places', n, id, 'Cet appartement existe déjà.'); return n; };

  /** Crée, renomme et retire les étapes d'un item, dans l'ordre reçu. Un item simple a une seule étape, sans nom :
   * la nommer plus tard garde son identifiant, donc ses quantités. */
  function saveUnits(item, units) {
    need(Array.isArray(units) && units.length >= 1 && units.length <= 10, 'Un item a 10 étapes au maximum.');
    const simple = units.length === 1 && units[0]?.name === '';
    const clean = units.map((u) => ({ id: u?.id, name: simple ? '' : text(u?.name, 'Le nom de l’étape', 30), price: maybe(u?.price, 'Le prix') }));
    need(new Set(clean.map((u) => u.name.toLowerCase())).size === clean.length, 'Deux étapes portent le même nom.');
    const old = all('SELECT id, name FROM stock_units WHERE item_id = ?', item), kept = clean.filter((u) => u.id !== undefined).map((u) => u.id);
    need(new Set(kept).size === kept.length && kept.every((id) => old.some((o) => o.id === id)), 'Cette étape n’existe plus.', 409);
    for (const o of old.filter((x) => !kept.includes(x.id))) {
      need(!one('SELECT 1 FROM stock_lines WHERE unit_id = ? AND qty > 0', o.id), o.name ? `Il reste du stock en « ${o.name} ». Mets-le à zéro avant de retirer cette étape.` : 'Il reste du stock de cet item. Garde la première étape, ou mets-le à zéro avant.', 409);
      run('DELETE FROM stock_units WHERE id = ?', o.id);
    }
    clean.forEach((u, pos) => (u.id === undefined
      ? run('INSERT INTO stock_units (item_id, name, price, pos) VALUES (?,?,?,?)', item, u.name, u.price, pos)
      : run('UPDATE stock_units SET name = ?, price = ?, pos = ? WHERE id = ?', u.name, u.price, pos, u.id)));
  }
  const setIcon = (id, v) => { if (v === undefined) return; need(ICONS.includes(v), 'Icône inconnue.'); run('UPDATE stock_items SET icon = ? WHERE id = ?', v, id); };
  const addItem = (b) => { const id = Number(run('INSERT INTO stock_items (name) VALUES (?)', itemName(b.name)).lastInsertRowid); saveUnits(id, b.units); setIcon(id, b.icon); return id; };
  const addPlace = (b) => Number(run('INSERT INTO stock_places (name, cash_max) VALUES (?,?)', placeName(b.name), maybe(b.max, 'Le plafond')).lastInsertRowid);
  const setLine = (p, unit, reserve, qty) => run('INSERT INTO stock_lines (place_id, unit_id, reserve, qty) VALUES (?,?,?,?) ON CONFLICT DO UPDATE SET qty = excluded.qty', p, unit, reserve, qty);

  const named = (main, unit) => (unit ? `${main}, ${unit}` : main);
  const apart = (reserve) => (reserve ? ' (réserve)' : '');
  /** Ajouter (n peut être négatif) ou fixer une valeur, jamais sous zéro. */
  function next(now, change, label, max) {
    need(change && Number.isInteger(change.n) && ['add', 'set'].includes(change.op), 'Écris un nombre entier.');
    const n = change.op === 'add' ? now + change.n : change.n;
    need(n >= 0, `${label} : il n’y en a que ${now.toLocaleString('fr-FR')}.`, 409);
    return whole(n, label, max);
  }

  on('GET', '/api/stock', 'admin', () => {
    const units = all('SELECT id, item_id AS item, name, price FROM stock_units ORDER BY pos, id'), lines = all('SELECT place_id AS place, unit_id AS unit, reserve, qty FROM stock_lines WHERE qty > 0');
    return {
      items: all('SELECT id, name, icon FROM stock_items ORDER BY id').map((i) => ({ ...i, units: units.filter((u) => u.item === i.id).map(({ id, name, price }) => ({ id, name, price })) })),
      places: all('SELECT id, name, cash, cash_max AS max FROM stock_places ORDER BY name COLLATE NOCASE').map((p) => {
        const of = (r) => Object.fromEntries(lines.filter((l) => l.place === p.id && l.reserve === r).map((l) => [l.unit, l.qty]));
        return { ...p, stock: of(0), reserve: of(1) };
      }),
    };
  });
  on('POST', '/api/stock/items', 'super', ({ body }) => ({ id: tx(() => addItem(body)) }));
  on('PATCH', '/api/stock/items/:id', 'super', ({ params: [id], body }) => {
    tx(() => {
      need(one('SELECT 1 FROM stock_items WHERE id = ?', +id), 'Cet item n’existe plus.', 404);
      run('UPDATE stock_items SET name = ? WHERE id = ?', itemName(body.name, +id), +id);
      saveUnits(+id, body.units);
      setIcon(+id, body.icon);
    });
    return {};
  });
  on('DELETE', '/api/stock/items/:id', 'super', ({ params: [id], me }) => {
    tx(() => {
      const i = one('SELECT name FROM stock_items WHERE id = ?', +id); need(i, 'Cet item n’existe plus.', 404);
      const lost = all('SELECT p.name AS place, u.name AS unit, l.reserve, l.qty FROM stock_lines l JOIN stock_units u ON u.id = l.unit_id JOIN stock_places p ON p.id = l.place_id WHERE u.item_id = ? AND l.qty > 0 ORDER BY p.name COLLATE NOCASE, u.pos, l.reserve', +id);
      run('DELETE FROM stock_items WHERE id = ?', +id);
      log(me, 'stock', 'delete-item', i.name, { changes: lost.map((l) => ({ label: `${named(l.place, l.unit)}${apart(l.reserve)}`, from: l.qty, to: 0 })) });
    });
    return {};
  });
  on('POST', '/api/stock/places', 'super', ({ body }) => ({ id: addPlace(body) }));
  on('PATCH', '/api/stock/places/:id', 'super', ({ params: [id], body }) => {
    place(+id);
    run('UPDATE stock_places SET name = ?, cash_max = ? WHERE id = ?', placeName(body.name, +id), maybe(body.max, 'Le plafond'), +id);
    return {};
  });
  on('DELETE', '/api/stock/places/:id', 'super', ({ params: [id], me }) => {
    tx(() => {
      const p = place(+id);
      const lost = all('SELECT i.name AS item, u.name AS unit, l.reserve, l.qty FROM stock_lines l JOIN stock_units u ON u.id = l.unit_id JOIN stock_items i ON i.id = u.item_id WHERE l.place_id = ? AND l.qty > 0 ORDER BY i.id, u.pos, l.reserve', p.id);
      run('DELETE FROM stock_places WHERE id = ?', p.id);
      log(me, 'stock', 'delete-place', p.name, { changes: [...(p.cash ? [{ label: 'Argent', from: p.cash, to: 0, cash: true }] : []), ...lost.map((l) => ({ label: `${named(l.item, l.unit)}${apart(l.reserve)}`, from: l.qty, to: 0 }))] });
    });
    return {};
  });
  // Tout passe ou rien ne passe.
  on('POST', '/api/stock/places/:id/move', 'admin', ({ params: [id], body, me }) => {
    const lines = body.lines ?? [];
    need(Array.isArray(lines) && lines.length <= 500, 'Requête illisible.');
    tx(() => {
      const p = place(+id), changes = [];
      if (body.cash) {
        const to = next(p.cash, body.cash, 'Argent', MAX_CASH);
        run('UPDATE stock_places SET cash = ? WHERE id = ?', to, p.id);
        changes.push({ label: 'Argent', from: p.cash, to, cash: true });
      }
      for (const l of lines) {
        const u = Number.isInteger(l?.unit) && one('SELECT u.id, u.name, i.name AS item FROM stock_units u JOIN stock_items i ON i.id = u.item_id WHERE u.id = ?', l.unit);
        need(u, 'Cette étape n’existe plus.', 404);
        const r = l.reserve ? 1 : 0, now = one('SELECT qty FROM stock_lines WHERE place_id = ? AND unit_id = ? AND reserve = ?', p.id, u.id, r)?.qty ?? 0;
        const to = next(now, l, named(u.item, u.name), MAX_QTY);
        setLine(p.id, u.id, r, to);
        changes.push({ label: `${named(u.item, u.name)}${apart(r)}`, from: now, to });
      }
      logChanges(me, 'stock', 'move', p.name, changes);
    });
    return {};
  });

  /** Stock de départ, donné par une variable d'environnement et lu une seule fois : le dépôt est public. */
  function seed(encoded) {
    if (!encoded || db.prepare('PRAGMA user_version').get().user_version > 0) return;
    try {
      const s = JSON.parse(Buffer.from(encoded, 'base64').toString());
      tx(() => {
        const units = new Map();
        for (const i of s.items) { const id = addItem({ name: i.name, units: i.units.map((name) => ({ name })) }); units.set(i.name, all('SELECT id FROM stock_units WHERE item_id = ? ORDER BY pos', id)); }
        for (const p of s.places) {
          const id = addPlace(p);
          run('UPDATE stock_places SET cash = ? WHERE id = ?', whole(p.cash ?? 0, 'Argent', MAX_CASH), id);
          for (const [r, set] of [[0, p.stock], [1, p.reserve]]) for (const [item, qty] of Object.entries(set ?? {})) qty.forEach((q, k) => setLine(id, units.get(item)[k].id, r, whole(q, item, MAX_QTY)));
        }
        db.exec('PRAGMA user_version = 1');
      });
      console.log('Stock de départ enregistré.');
    } catch (e) { console.error('Stock de départ ignoré :', e.message); }
  }
  /** Icônes de départ { nom: icône }, par une variable d'environnement elles aussi. Ne remplace jamais un choix déjà fait. */
  function seedIcons(encoded) {
    if (!encoded) return;
    try {
      let n = 0;
      for (const [name, v] of Object.entries(JSON.parse(Buffer.from(encoded, 'base64').toString()))) if (ICONS.includes(v)) n += run('UPDATE stock_items SET icon = ? WHERE name = ? COLLATE NOCASE AND icon IS NULL', v, name).changes;
      if (n) console.log(`Icônes de départ posées : ${n}.`);
    } catch (e) { console.error('Icônes de départ ignorées :', e.message); }
  }
  return { seed, seedIcons };
}
