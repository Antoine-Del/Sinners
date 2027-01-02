import http from 'node:http';
import { createReadStream, readFileSync, readdirSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { createHash } from 'node:crypto';
import { openDb } from './db.js';
import { generatePassword, hashPassword, checkPassword, fakeCheck, sessions, resetLinks, limiter } from './auth.js';
import { model, search, matchList, pub, key } from './catalog.js';
import { readCapture } from './ocr.js';
import { stock } from './stock.js';
import { debts } from './debts.js';
import { notes } from './notes.js';
import { history } from './history.js';
import { lastMorning } from './daily.js';
import { photoStore, PhotoError, MAX_BYTES, TYPES } from './photos.js';

const PUBLIC = new URL('../public/', import.meta.url).pathname;
const PRIVATE = new URL('../private/', import.meta.url).pathname;
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp', '.webmanifest': 'application/manifest+json' };
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob:; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
  'Strict-Transport-Security': 'max-age=31536000',
};

class Fail extends Error { constructor(code, msg) { super(msg); this.code = code; } }
// Le compte du groupe : ce qu'il trouve n'est ni à valider ni à payer, et passe en payé après un délai pour se raviser.
const SETTLE = 15 * 60_000;
const isHouse = (u) => u.name.toLowerCase() === 'sinners';
// Compteur, Comptes et Réglages : tous les admins sauf le compte du groupe, qui crée seulement des comptes PM.
const manages = (u) => u.role === 'admin' && (!isHouse(u) || !!u.super);
// Le mot de passe d'un PM est généré par le site, et il le remplace à la connexion. Jamais le compte du groupe, qui est partagé.
const generated = (u) => u.role === 'pm' && !isHouse(u);
const mustChange = (u) => !!u.must_change && !isHouse(u);
const GENERATED = 'Le mot de passe d’un PM est maintenant généré par le site. Recharge la page.';
// Seuls le compte du groupe et le super admin passent en « Reçu » (action validate) ce que les autres ont trouvé.
const receives = (u) => isHouse(u) || !!u.super;
const ONLY_SUPER = 'Seul le super admin peut gérer les comptes admin.';
const need = (ok, msg, code = 400) => { if (!ok) throw new Fail(code, msg); };
// Le compte du groupe est partagé : son mot de passe ne se change que depuis Comptes, par le super admin s'il est admin.
const ownPassword = (u) => need(!isHouse(u) || u.super, 'Le mot de passe du compte Sinners ne se change pas ici. Demande au super admin.', 403);

export async function createApp({ dir, admin, stockSeed, stockIcons, notesSeed, secure = true, mainHost, photos: photoOpts = {} }) {
  const db = openDb(dir);
  const sess = sessions(db);
  const links = resetLinks(db);
  const perIp = limiter(30), perAccount = limiter(8);
  let version = Date.now();
  const bump = () => { version++; };
  const photos = photoStore(db, dir, { ...photoOpts, onChange: bump });
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  // Appelée dans une transaction déjà ouverte, elle en fait simplement partie.
  let inTx = false;
  const tx = (fn) => {
    if (inTx) return fn();
    db.exec('BEGIN IMMEDIATE'); inTx = true;
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } finally { inTx = false; }
  };

  if (!one('SELECT 1 FROM users') && admin?.name && admin?.password) {
    run('INSERT INTO users (name, role, super, hash, created_at) VALUES (?,?,1,?,?)', admin.name, 'admin', await hashPassword(admin.password), Date.now());
    console.log('Premier compte admin créé.');
  }

  const load = (dir) => new Map(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => {
    const p = join(f.parentPath, f.name), body = readFileSync(p);
    return [`/${p.slice(dir.length)}`, { body, type: MIME[extname(p)] || 'application/octet-stream', etag: `"${createHash('sha1').update(body).digest('hex')}"` }];
  }));

  // La page d'accueil et ses photos : jamais servies à un PM.
  const files = load(PUBLIC), adminFiles = load(PRIVATE);

  // Change dès qu'un fichier de l'interface change : les pages ouvertes proposent alors de recharger.
  const build = createHash('sha1').update([...files, ...adminFiles].map(([p, f]) => p + f.etag).sort().join()).digest('hex').slice(0, 12);
  files.set('/version.json', { body: Buffer.from(JSON.stringify({ version: build })), type: 'application/json', etag: `"${build}"` });

  // ---------- routes ----------
  const routes = [];
  const on = (method, path, level, fn) => routes.push({ method, re: new RegExp(`^${path.replace(/:id/g, '(\\d+)').replace(/:side/g, '(front|rear)').replace(/:word/g, '([a-z0-9_-]+)')}$`), level, fn });
  const { log, logChanges } = history({ on, need, all, run });

  // ---------- validation ----------
  const text = (v, label, max = 80) => { const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : ''; need(s, `${label} est vide.`); need(s.length <= max, `${label} est trop long (${max} caractères maximum).`); return s; };
  const password = (v) => { need(typeof v === 'string' && v.length >= 8 && v.length <= 200, 'Le mot de passe doit faire au moins 8 caractères.'); return v; };
  const role = (v) => { need(v === 'admin' || v === 'pm', 'Rôle inconnu.'); return v; };
  const account = (v) => { const s = text(v, 'L’identifiant', 30); need(/^[\p{L}\p{N} ._-]+$/u.test(s), 'L’identifiant ne peut contenir que des lettres, chiffres, espaces, points et tirets.'); return s; };
  const vehicle = (id) => { const v = one('SELECT * FROM vehicles WHERE id = ?', id); need(v, 'Ce véhicule n’existe plus.', 404); return v; };

  // Même modèle, ou même nom si l'un des deux n'est pas au catalogue : deux modèles du catalogue peuvent porter le même nom (« Baller »).
  const nameKey = (s) => key(s) || s.toLowerCase();
  const same = (a, b) => (a.model && b.model ? a.model === b.model : nameKey(a.name) === nameKey(b.name));
  /** Ajoute les véhicules, sauf ceux encore à trouver ou trouvés. Une fois reçu ou payé, un véhicule peut être redemandé. */
  function addVehicles(items) {
    const present = all("SELECT model, name, status FROM vehicles WHERE status IN ('todo', 'delivered')"), ids = [], skipped = [];
    for (const b of items) {
      const c = b?.model ? model(b.model) : null;
      need(!b?.model || c, 'Ce modèle est inconnu.');
      const v = { model: c?.m ?? null, name: c ? c.n : text(b?.name, 'Le nom'), status: 'todo' }, dup = present.find((p) => same(p, v));
      if (dup) { skipped.push(dup); continue; }
      const now = Date.now();
      ids.push(Number(run('INSERT INTO vehicles (model, name, created_at, changed_at) VALUES (?,?,?,?)', v.model, v.name, now, now).lastInsertRowid));
      present.push(v);
    }
    const names = [...new Set(skipped.map((v) => v.name))];
    need(ids.length, names.length > 1 ? 'Tous ces véhicules sont déjà dans la liste.' : `${names[0]} est déjà dans la liste${skipped[0]?.status === 'delivered' ? ', dans « Trouvé »' : ''}.`, 409);
    return { ids, skipped: names };
  }
  // Liste fermée : rien à trouver pour les PM. Les admins et le compte du groupe gardent tout.
  const closed = () => !!one("SELECT value FROM settings WHERE key = 'closed'")?.value;
  const shut = (me) => me.role !== 'admin' && !receives(me) && closed();
  // Un PM ne reçoit que les véhicules à trouver, même pas ceux qu'il a trouvés.
  // Le compte Sinners, s'il est PM, reçoit aussi ses trouvailles et celles qu'il doit passer en « Reçu ».
  const seen = (me) => (me.role === 'admin' ? '1' : receives(me) ? `(v.status IN ('todo', 'delivered') OR v.user_id = ${+me.id})` : shut(me) ? '0' : "v.status = 'todo'");
  const listVehicles = (me) => all(`SELECT v.id, v.model, v.name, CASE WHEN v.paid_at IS NULL THEN v.status ELSE 'paid' END AS status, v.user_id AS userId, u.name AS user, v.front, v.rear, v.photos, v.changed_at AS changedAt, v.settle_at AS settleAt
    FROM vehicles v LEFT JOIN users u ON u.id = v.user_id WHERE ${seen(me)} ORDER BY v.created_at DESC, v.id DESC`)
    .map((v) => { const c = v.model && model(v.model); return { ...v, brand: c?.b || '', cls: c?.cls || '', versions: c && v.status === 'todo' ? photos.versions(c) : [] }; });

  // ---------- changements de statut ----------
  const move = (id, from, set, args, conflict) => {
    vehicle(id);
    const r = run(`UPDATE vehicles SET ${set}, settle_at = NULL, changed_at = ? WHERE id = ? AND ${from.sql}`, ...args, Date.now(), id, ...(from.args || []));
    need(r.changes === 1, conflict, 409);
  };
  const count = (v) => run('INSERT INTO deliveries (vehicle_id, user_id, name, qty, validated_at) VALUES (?,?,?,1,?)', v.id, v.user_id, v.name, Date.now());
  const uncount = (id) => run('DELETE FROM deliveries WHERE id = (SELECT MAX(id) FROM deliveries WHERE vehicle_id = ?)', id);
  // Le super admin trouve pour le groupe : ses trouvailles vont au compte Sinners. Renvoie ce compte, ou null pour les autres.
  const house = (me) => (isHouse(me) ? me.id : me.super ? one("SELECT id FROM users WHERE name = 'Sinners'")?.id ?? null : null);
  const profile = (u) => ({ id: u.id, name: u.name, role: u.role, super: u.super, house: house(u), receives: receives(u), mustChange: mustChange(u) });
  const actions = {
    found: { do: (id, me) => tx(() => {
      need(!shut(me), 'La liste est fermée pour le moment.', 409);
      const now = Date.now(), group = house(me);
      const r = run("UPDATE vehicles SET status = 'delivered', moved_from = NULL, settle_at = ?, user_id = ?, changed_at = ? WHERE id = ? AND status = 'todo'", group ? now + SETTLE : null, group ?? me.id, now, id);
      if (r.changes === 1) return;
      const v = vehicle(id), who = v.user_id && one('SELECT name FROM users WHERE id = ?', v.user_id)?.name;
      throw new Fail(409, v.user_id === me.id ? 'Tu as déjà trouvé ce véhicule.' : `Trop tard, ${me.role === 'admin' ? who : 'quelqu’un'} l’a déjà trouvé.`);
    }) },
    lost: { do: (id, me) => tx(() => {
      // Personne d'autre ne valide pour le compte du groupe : il peut donc aussi revenir sur un véhicule payé.
      const group = house(me);
      if (group && one('SELECT 1 FROM vehicles WHERE id = ? AND user_id = ? AND paid_at IS NOT NULL', id, group)) {
        move(id, { sql: 'paid_at IS NOT NULL' }, "status = 'todo', user_id = NULL, paid_at = NULL", [], 'Ce véhicule n’est plus à ton nom.');
        return uncount(id);
      }
      move(id, { sql: "status = 'delivered' AND user_id IN (?, ?)", args: [me.id, group ?? me.id] }, "status = 'todo', user_id = NULL", [], 'Ce véhicule n’est plus en attente à ton nom.');
    }) },
    refuse: { admin: true, do: (id) => move(id, { sql: "status = 'delivered'" }, "status = 'todo', user_id = NULL", [], 'Ce véhicule a déjà été traité.') },
    validate: { receive: true, do: (id) => tx(() => {
      need(!vehicle(id).settle_at, 'Ce véhicule passe en payé tout seul.', 409);
      move(id, { sql: "status = 'delivered'" }, "status = 'validated'", [], 'Ce véhicule a déjà été traité.');
      count(vehicle(id));
    }) },
    unvalidate: { receive: true, do: (id) => tx(() => {
      move(id, { sql: "status = 'validated' AND paid_at IS NULL" }, "status = 'delivered'", [], 'Ce véhicule n’est plus à payer.');
      uncount(id);
    }) },
    pay: { admin: true, do: (id) => move(id, { sql: "status = 'validated' AND paid_at IS NULL" }, 'paid_at = ?', [Date.now()], 'Ce véhicule n’est plus à payer.') },
    unpay: { admin: true, do: (id) => move(id, { sql: 'paid_at IS NOT NULL' }, 'paid_at = NULL', [], 'Ce véhicule n’est plus marqué payé.') },
    // Pas encore payé : la livraison ne compte plus, sinon le prochain à le trouver la ferait compter deux fois. Payé : elle reste acquise.
    reopen: { admin: true, do: (id) => tx(() => {
      const paid = vehicle(id).paid_at !== null;
      move(id, { sql: "status = 'validated'" }, "status = 'todo', user_id = NULL, paid_at = NULL", [], 'Ce véhicule n’est plus à payer.');
      if (!paid) uncount(id);
    }) },
  };

  const nameOf = (id) => (id ? one('SELECT name FROM users WHERE id = ?', id)?.name ?? null : null);
  // finder : au nom de qui est le véhicule. Ce n'est pas toujours le compte connecté (trouvailles passées à Sinners).
  const logVehicle = (me, action, v) => log(me, 'vehicle', action, v.name, { finder: nameOf(v.user_id), wasPaid: v.paid_at !== null });

  // L'heure est en base : un redémarrage ne fait rien perdre.
  const settle = () => {
    const due = all("SELECT * FROM vehicles WHERE status = 'delivered' AND settle_at <= ?", Date.now());
    if (!due.length) return;
    tx(() => due.forEach((v) => { move(v.id, { sql: "status = 'delivered'" }, "status = 'validated', paid_at = ?", [Date.now()], 'Déjà classé.'); count(v); logVehicle(null, 'settle', v); }));
    bump();
  };

  // Chaque matin, ce qui reste à trouver est supprimé. Trouvé et à payer restent : quelqu'un attend son argent.
  // Le dernier passage est en base : un arrêt à 6h est rattrapé au démarrage, et rien ne part deux fois dans la journée.
  const clearList = (now = Date.now()) => {
    const due = lastMorning(now), last = one("SELECT value FROM settings WHERE key = 'cleared_at'")?.value;
    if (last >= due) return;
    const gone = tx(() => {
      run("INSERT INTO settings (key, value) VALUES ('cleared_at', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", due);
      // Première mise en route : on attend le prochain matin.
      if (last === undefined) return [];
      const old = all("DELETE FROM vehicles WHERE status = 'todo' AND created_at < ? RETURNING name", due);
      if (old.length) log(null, 'vehicle', 'clear', 'Liste vidée', { names: old.map((v) => v.name) });
      return old;
    });
    if (gone.length) { bump(); console.log(`Liste du matin : ${gone.length} véhicules supprimés.`); }
  };

  on('POST', '/api/login', 'none', async ({ body, ip, res }) => {
    const name = typeof body.name === 'string' ? body.name.trim() : '', pw = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
    const k = `${ip}|${name.toLowerCase().slice(0, 60)}`;
    need(!perIp.blocked(ip) && !perAccount.blocked(k), 'Trop d’essais. Réessaie dans 15 minutes.', 429);
    // Compté avant le calcul, pour que des essais lancés en parallèle soient freinés aussi.
    perIp.fail(ip); perAccount.fail(k);
    const u = one('SELECT * FROM users WHERE name = ? AND active = 1', name);
    const ok = u ? await checkPassword(pw, u.hash) : await fakeCheck(pw);
    need(ok, 'Identifiant ou mot de passe incorrect.', 401);
    perIp.clear(ip); perAccount.clear(k);
    cookie(res, sess.create(u.id), sess.maxAge);
    return profile(u);
  });
  on('POST', '/api/logout', 'none', ({ token, res }) => { sess.drop(token); cookie(res, '', 0); return {}; });
  on('GET', '/api/me', 'user', ({ me }) => profile(me));
  // Il faut déjà connaître le mot de passe : une session volée ne suffit pas à créer un lien.
  on('POST', '/api/password-link', 'user', async ({ me, body, ip }) => {
    ownPassword(me);
    const k = `${ip}|pw${me.id}`;
    need(!perAccount.blocked(k), 'Trop d’essais. Réessaie dans 15 minutes.', 429);
    perAccount.fail(k);
    need(await checkPassword(String(body.current ?? '').slice(0, 200), one('SELECT hash FROM users WHERE id = ?', me.id).hash), 'Le mot de passe actuel est incorrect.', 403);
    perAccount.clear(k);
    return { token: links.create(me.id) };
  });
  on('POST', '/api/password-reset', 'none', async ({ body, ip, res }) => {
    const GONE = 'Ce lien a expiré ou a déjà servi.', k = `${ip}|lien`, token = String(body.token ?? '').slice(0, 100);
    need(!perAccount.blocked(k), 'Trop d’essais. Réessaie dans 15 minutes.', 429);
    const u = links.user(token);
    if (!u) perAccount.fail(k);
    need(u, GONE, 410); ownPassword(u);
    if (body.password === undefined) return { name: u.name };
    const hash = await hashPassword(password(body.password));
    tx(() => { need(links.use(token), GONE, 410); run('UPDATE users SET hash = ?, must_change = 0 WHERE id = ?', hash, u.id); sess.dropUser(u.id); });
    perIp.clear(ip); perAccount.clear(`${ip}|${u.name.toLowerCase()}`);
    cookie(res, sess.create(u.id), sess.maxAge);
    return profile(u);
  });
  on('POST', '/api/password', 'user', async ({ me, body, token, ip }) => {
    ownPassword(me);
    const k = `${ip}|pw${me.id}`;
    need(!perAccount.blocked(k), 'Trop d’essais. Réessaie dans 15 minutes.', 429);
    password(body.next); perAccount.fail(k);
    need(await checkPassword(String(body.current ?? '').slice(0, 200), one('SELECT hash FROM users WHERE id = ?', me.id).hash), 'Le mot de passe actuel est incorrect.', 403);
    perAccount.clear(k);
    run('UPDATE users SET hash = ? WHERE id = ?', await hashPassword(body.next), me.id);
    links.dropUser(me.id); sess.dropUser(me.id, token);
    return {};
  });

  // Seule action ouverte tant que le mot de passe généré n'est pas remplacé. Il vient d'être saisi : on ne le redemande pas.
  on('POST', '/api/first-password', 'user', async ({ me, body, token }) => {
    need(mustChange(me), 'Ton mot de passe est déjà choisi.', 409);
    const old = one('SELECT hash FROM users WHERE id = ?', me.id).hash;
    need(!(await checkPassword(password(body.next), old)), 'Choisis un mot de passe différent de celui qu’on t’a donné.');
    const hash = await hashPassword(body.next);
    // Entre-temps, un admin a pu en générer un autre : c'est alors le sien qui compte.
    need(run('UPDATE users SET hash = ?, must_change = 0 WHERE id = ? AND hash = ?', hash, me.id, old).changes === 1, 'Ton mot de passe vient d’être changé. Reconnecte-toi.', 409);
    links.dropUser(me.id); sess.dropUser(me.id, token);
    return profile({ ...me, must_change: 0 });
  });

  on('GET', '/api/vehicles', 'user', ({ url, me }) => (url.searchParams.get('v') === String(version) ? { version, build, same: true } : { version, build, closed: closed(), vehicles: listVehicles(me) }));
  on('POST', '/api/list', 'user', ({ body, me }) => {
    need(receives(me), 'Seuls Sinners et le super admin ouvrent et ferment la liste.', 403);
    need(typeof body.closed === 'boolean', 'État inconnu.');
    run("INSERT INTO settings (key, value) VALUES ('closed', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", +body.closed);
    bump();
    return {};
  });
  on('GET', '/api/scores', 'manage', () => all(`SELECT u.id, u.name, u.role, COUNT(d.id) AS deliveries, MAX(d.validated_at) AS last
    FROM users u LEFT JOIN deliveries d ON d.user_id = u.id GROUP BY u.id HAVING deliveries > 0 OR (u.role = 'pm' AND u.active = 1)
    ORDER BY deliveries DESC, u.name COLLATE NOCASE`));
  on('POST', '/api/vehicles/:id/:word', 'user', ({ params: [id, name], me }) => {
    const a = Object.hasOwn(actions, name) && actions[name];
    need(a, 'Action inconnue.', 404);
    need(!a.admin || me.role === 'admin', 'Action réservée aux admins.', 403);
    need(!a.receive || receives(me), 'Seuls Sinners et le super admin passent un véhicule en « Reçu ».', 403);
    tx(() => {
      const before = one('SELECT * FROM vehicles WHERE id = ?', +id);
      a.do(+id, me);
      logVehicle(me, name, name === 'found' ? vehicle(+id) : before);
    });
    bump();
    return {};
  });

  on('GET', '/api/catalog', 'admin', ({ url }) => search((url.searchParams.get('q') || '').slice(0, 80)).map(pub));
  on('GET', '/api/catalog/:word', 'admin', async ({ params: [m], res }) => {
    const file = await photos.thumb(m);
    need(file, 'Photo introuvable.', 404);
    return sendPhoto(res, file);
  });
  on('POST', '/api/match', 'admin', ({ body }) => { need(typeof body.text === 'string' && body.text.trim(), 'Colle au moins un nom.'); return matchList(body.text.slice(0, 20000)); });
  on('POST', '/api/match/capture', 'admin', async ({ raw }) => {
    need(raw?.length, 'Choisis une capture.');
    const found = matchList((await readCapture(raw)).slice(0, 20000), { capture: true });
    need(found.length, 'Aucun nom lu dans cette capture. Cadre-la sur la liste et réessaie.');
    return found;
  });
  on('POST', '/api/vehicles', 'admin', ({ body }) => {
    const items = body.items; need(Array.isArray(items) && items.length && items.length <= 200, 'Ajoute entre 1 et 200 véhicules.');
    const { ids, skipped } = tx(() => addVehicles(items));
    bump(); ids.forEach((id) => { photos.queue(id); }); items.forEach((i) => { if (i?.model) photos.queueVersions(i.model); });
    return { ids, skipped };
  });
  on('PATCH', '/api/vehicles/:id', 'admin', ({ params: [id], body }) => {
    const v = vehicle(+id), name = text(body.name, 'Le nom');
    tx(() => {
      run('UPDATE vehicles SET name = ? WHERE id = ?', name, v.id);
      if (v.status === 'validated') run('UPDATE deliveries SET name = ? WHERE id = (SELECT MAX(id) FROM deliveries WHERE vehicle_id = ?)', name, v.id);
      if (!v.model && name !== v.name && !v.front && !v.rear) run("UPDATE vehicles SET photos = 'pending', tries = 0 WHERE id = ?", v.id);
    });
    bump(); photos.queue(v.id);
    return {};
  });
  on('DELETE', '/api/vehicles/:id', 'admin', ({ params: [id], me }) => {
    const v = vehicle(+id);
    // Le PM perdrait sa trace de ce qu'on lui doit.
    tx(() => {
      need(run("DELETE FROM vehicles WHERE id = ? AND NOT (status = 'validated' AND paid_at IS NULL)", +id).changes === 1, 'Ce véhicule est à payer. Marque-le payé ou remets-le à trouver avant de le supprimer.', 409);
      logVehicle(me, 'delete', v);
    });
    bump();
    return {};
  });
  on('PUT', '/api/vehicles/:id/photo/:side', 'admin', async ({ params: [id, side], raw, body }) => {
    vehicle(+id);
    const file = raw ? await photos.save(raw) : await photos.link(text(body.url, 'Le lien', 2000));
    run(`UPDATE vehicles SET ${side} = ? WHERE id = ?`, file, +id); bump();
    return { file };
  });
  on('DELETE', '/api/vehicles/:id/photo/:side', 'admin', ({ params: [id, side] }) => {
    vehicle(+id);
    run(`UPDATE vehicles SET ${side} = NULL, photos = 'pending', tries = 0 WHERE id = ?`, +id); bump(); photos.queue(+id);
    return {};
  });

  on('GET', '/api/users', 'manage', () => all('SELECT id, name, role, super, active FROM users WHERE deleted = 0 ORDER BY active DESC, super DESC, role, name COLLATE NOCASE'));
  // Le compte Sinners crée des comptes PM, même s'il est PM lui-même. Il ne voit ni ne modifie les comptes existants.
  on('POST', '/api/users', 'user', async ({ body, me }) => {
    need(me.role === 'admin' || isHouse(me), 'Action réservée aux admins.', 403);
    const name = account(body.name), r = role(body.role);
    need(r === 'pm' || me.super, ONLY_SUPER, 403);
    const auto = generated({ name, role: r });
    need(!auto || body.password === undefined, GENERATED);
    const pw = auto ? generatePassword() : password(body.password), hash = await hashPassword(pw);
    need(!one('SELECT 1 FROM users WHERE name = ?', name), 'Cet identifiant existe déjà.', 409);
    run('INSERT INTO users (name, role, hash, must_change, created_at) VALUES (?,?,?,?,?)', name, r, hash, +auto, Date.now());
    // Seule fois où il est lisible : la base n'en garde que l'empreinte.
    return auto ? { password: pw } : {};
  });
  on('PATCH', '/api/users/:id', 'manage', async ({ params: [id], body, me }) => {
    const get = () => { const x = one('SELECT * FROM users WHERE id = ? AND deleted = 0', +id); need(x, 'Ce compte n’existe plus.', 404); return x; };
    // Vérifié avant et après le calcul du mot de passe : le rôle peut changer entre les deux.
    const allowed = (x) => {
      const boss = one('SELECT super FROM users WHERE id = ?', me.id)?.super;
      need(!x.super || x.id === me.id, 'Le compte du super admin ne peut pas être modifié.', 403);
      need(boss || x.id === me.id || (x.role === 'pm' && body.role !== 'admin'), ONLY_SUPER, 403);
    };
    const auto = body.reset === true;
    const pwAllowed = (x) => {
      need(!auto || generated(x), 'Seul le mot de passe d’un PM est généré.');
      need(body.password === undefined || !generated(x), GENERATED);
    };
    allowed(get());
    need(body.password === undefined || +id !== me.id, 'Change ton mot de passe depuis « Mon compte », avec l’actuel.', 403);
    if (body.role !== undefined) role(body.role);
    if (body.active !== undefined) need(typeof body.active === 'boolean', 'État inconnu.');
    pwAllowed(get());
    const pw = auto ? generatePassword() : body.password !== undefined ? password(body.password) : null;
    const hash = pw && await hashPassword(pw);
    tx(() => {
      const u = get(); allowed(u); pwAllowed(u);
      const r = body.role ?? u.role, active = body.active === undefined ? u.active : +body.active;
      need(u.id !== me.id || (r === 'admin' && active), 'Tu ne peux pas retirer tes propres droits.');
      run('UPDATE users SET role = ?, active = ?, hash = ?, must_change = ? WHERE id = ?', r, active, hash ?? u.hash, hash ? +auto : u.must_change, u.id);
      if (hash) links.dropUser(u.id);
    });
    if ((hash || body.active === false) && +id !== me.id) sess.dropUser(+id);
    bump();
    return auto ? { password: pw } : {};
  });
  // Le compteur garde les livraisons : un compte qui en a, ou qui a un véhicule en cours, devient « Nom (supprimé) ».
  on('DELETE', '/api/users/:id', 'manage', ({ params: [id], me }) => {
    tx(() => {
      const u = one('SELECT * FROM users WHERE id = ? AND deleted = 0', +id); need(u, 'Ce compte n’existe plus.', 404);
      need(!u.super, 'Le compte du super admin ne peut pas être supprimé.', 403);
      need(me.super || u.role === 'pm', ONLY_SUPER, 403);
      need(!u.active, 'Désactive ce compte avant de le supprimer.', 409);
      if (!one('SELECT 1 FROM deliveries WHERE user_id = ? UNION SELECT 1 FROM vehicles WHERE user_id = ?', u.id, u.id)) return run('DELETE FROM users WHERE id = ?', u.id);
      let name = `${u.name} (supprimé)`;
      for (let i = 2; one('SELECT 1 FROM users WHERE name = ?', name); i++) name = `${u.name} (supprimé ${i})`;
      run("UPDATE users SET name = ?, hash = '', deleted = 1 WHERE id = ?", name, u.id);
      sess.dropUser(u.id);
    });
    bump();
    return {};
  });
  const st = stock({ db, on, need, text, one, all, run, tx, log, logChanges });
  debts({ on, need, text, one, all, run, tx, log, logChanges });
  notes({ on, need, text, one, all, run, tx, log }).seed(notesSeed);
  st.seed(stockSeed); st.seedIcons(stockIcons);
  on('GET', '/photos/([a-f0-9]{32}\\.[a-z]{3,4})', 'user', ({ params: [f], res, me }) => {
    need(me.role === 'admin' || one(`SELECT 1 FROM vehicles v WHERE (v.front = ? OR v.rear = ?) AND ${seen(me)}`, f, f), 'Photo introuvable.', 404);
    return sendPhoto(res, f);
  });
  on('GET', '/api/accueil/([a-z]+\\.(?:js|webp))', 'admin', ({ params: [name], res }) => {
    const f = adminFiles.get(`/${name}`);
    need(f, 'Page introuvable.', 404);
    res.writeHead(200, { 'Content-Type': f.type, 'Content-Length': f.body.length, 'Cache-Control': 'no-store' });
    res.end(f.body);
    return SENT;
  });

  // ---------- http ----------
  const SENT = Symbol('sent');
  function cookie(res, value, maxAge) {
    res.setHeader('Set-Cookie', `${secure ? '__Host-' : ''}sinners=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
  }
  async function sendPhoto(res, file) {
    const path = join(photos.root, file);
    const s = await stat(path).catch(() => null);
    need(s, 'Photo introuvable.', 404);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file).slice(1)], 'Content-Length': s.size, 'Cache-Control': 'private, max-age=31536000, immutable' });
    createReadStream(path).on('error', () => res.destroy()).pipe(res);
    return SENT;
  }
  async function read(req, max) {
    const parts = []; let n = 0;
    for await (const c of req) { n += c.length; if (n > max) throw new Fail(413, 'Fichier trop lourd (8 Mo maximum).'); parts.push(c); }
    return Buffer.concat(parts);
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;
    for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
    if (path === '/healthz') { one('SELECT 1'); return json(res, 200, { ok: true }); }

    if (!path.startsWith('/api/') && !path.startsWith('/photos/')) {
      need(req.method === 'GET' || req.method === 'HEAD', 'Méthode refusée.', 405);
      // Ancienne adresse : seule l'ouverture de la page est renvoyée, pour ne pas couper les onglets déjà ouverts.
      if (mainHost && path === '/' && req.headers.host !== mainHost && ['document', undefined].includes(req.headers['sec-fetch-dest'])) {
        res.writeHead(302, { Location: `https://${mainHost}/${url.search}`, 'Cache-Control': 'no-store' }); return res.end();
      }
      const f = files.get(path === '/' ? '/index.html' : path);
      need(f, 'Page introuvable.', 404);
      res.setHeader('ETag', f.etag);
      res.setHeader('Cache-Control', path.startsWith('/fonts/') ? 'public, max-age=31536000, immutable' : 'no-cache');
      if (req.headers['if-none-match'] === f.etag) { res.writeHead(304); return res.end(); }
      res.writeHead(200, { 'Content-Type': f.type, 'Content-Length': f.body.length });
      return res.end(req.method === 'HEAD' ? undefined : f.body);
    }

    const r = routes.find((x) => x.method === req.method && x.re.test(path));
    need(r, 'Adresse inconnue.', 404);
    const token = new RegExp(`(?:^|; )${secure ? '__Host-' : ''}sinners=([\\w-]+)`).exec(req.headers.cookie || '')?.[1];
    const me = sess.user(token);
    need(r.level === 'none' || me, 'Connecte-toi pour continuer.', 401);
    need(r.level === 'none' || !mustChange(me) || ['/api/me', '/api/first-password'].includes(path), 'Choisis d’abord ton mot de passe. Recharge la page.', 403);
    need(!['admin', 'manage'].includes(r.level) || me.role === 'admin', 'Page réservée aux admins.', 403);
    need(r.level !== 'manage' || manages(me), 'Cette page n’est pas ouverte au compte Sinners.', 403);

    need(r.level !== 'super' || (me.role === 'admin' && me.super), 'Page réservée au super admin.', 403);

    let body = {}, raw = null;
    if (req.method !== 'GET') {
      // Les autres sites du même domaine ne doivent pas pouvoir agir à la place de l'utilisateur.
      const site = req.headers['sec-fetch-site'];
      need(!site || site === 'same-origin', 'Requête refusée.', 403);
      const type = req.headers['content-type'] || '';
      if (type.startsWith('image/')) { need(me?.role === 'admin', 'Action réservée aux admins.', 403); raw = await read(req, MAX_BYTES); }
      else {
        need(type.startsWith('application/json'), 'Requête refusée.', 415);
        try { body = JSON.parse((await read(req, 200_000)).toString() || '{}'); } catch (e) { if (e instanceof Fail) throw e; throw new Fail(400, 'Requête illisible.'); }
        need(body && typeof body === 'object', 'Requête illisible.');
      }
    }
    // Traefik ajoute l'adresse réelle en dernier.
    const ip = (req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress;
    const out = await r.fn({ req, res, url, params: r.re.exec(path).slice(1), body, raw, me, token, ip });
    if (out !== SENT) json(res, 200, out);
  }
  function json(res, code, data) {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      const known = e instanceof Fail || e instanceof PhotoError;
      if (!known) console.error(req.method, req.url.split('?')[0], e);
      if (res.headersSent) return res.destroy();
      if (!req.complete) res.setHeader('Connection', 'close');
      json(res, e instanceof Fail ? e.code : known ? 400 : 500, { error: known ? e.message : 'Erreur du serveur. Réessaie dans un instant.' });
    });
  });
  photos.resume();
  // Ce que le super admin avait trouvé à son nom passe à celui de Sinners. moved_from garde l'ancien compte, pour revenir en arrière.
  tx(() => {
    const boss = one('SELECT * FROM users WHERE super = 1'), group = boss && house(boss);
    if (!group || group === boss.id) return;
    const v = run("UPDATE vehicles SET moved_from = user_id, user_id = ?, settle_at = CASE WHEN status = 'delivered' THEN ? END WHERE user_id = ?", group, Date.now() + SETTLE, boss.id).changes;
    const d = run('UPDATE deliveries SET moved_from = user_id, user_id = ? WHERE user_id = ?', group, boss.id).changes;
    if (v || d) console.log(`Passés au nom de Sinners : ${v} véhicules, ${d} points au compteur.`);
  });
  settle(); clearList();
  const timers = [setInterval(photos.resume, 20 * 60_000), setInterval(() => { try { settle(); } catch (e) { console.error('Classement en payé', e); } try { clearList(); } catch (e) { console.error('Liste du matin', e); } }, 10_000)];
  timers.forEach((t) => t.unref());
  return { server, db, photos, settle, clearList, close: () => { timers.forEach(clearInterval); server.close(); server.closeAllConnections(); } };
}
