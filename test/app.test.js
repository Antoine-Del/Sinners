import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { openDb } from '../src/db.js';
import { lastMorning } from '../src/daily.js';
import { parseLine, matchList, search } from '../src/catalog.js';
import { isPublic, fetchLink } from '../src/photos.js';
import { pickPhotos, photoUrl } from '../src/wiki.js';

const png = (n) => sharp({ create: { width: 40, height: 20, channels: 3, background: { r: n, g: 0, b: 0 } } }).png().toBuffer();

async function boot(t, opts = {}, more = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sinners-'));
  const fetched = [];
  const app = await createApp({ dir, secure: false, ...more, admin: { name: 'Boss', password: 'motdepasse' }, photos: {
    allowPrivate: true, source: async (u) => { fetched.push(u); return png(fetched.length * 9); }, live: async () => ({ front: null, rear: null }), ...opts } });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.close(); app.db.close(); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const client = () => {
    let cookie = '';
    return async (method, path, body, headers = {}) => {
      const raw = Buffer.isBuffer(body);
      const r = await fetch(base + path, { method, headers: { cookie, ...(method === 'GET' ? {} : { 'content-type': raw ? 'image/png' : 'application/json' }), ...headers }, body: method === 'GET' ? undefined : raw ? body : JSON.stringify(body ?? {}) });
      const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0];
      const isJson = r.headers.get('content-type')?.includes('json');
      return { status: r.status, body: isJson ? await r.json() : await r.arrayBuffer() };
    };
  };
  const login = async (name, password = 'motdepasse') => { const c = client(); assert.equal((await c('POST', '/api/login', { name, password })).status, 200); return c; };
  const admin = await login('Boss');
  // Un PM reçoit un mot de passe généré, puis choisit le sien.
  const pm = async (by, name) => {
    const made = await by('POST', '/api/users', { name, role: 'pm' }); assert.equal(made.status, 200);
    assert.equal((await (await login(name, made.body.password))('POST', '/api/first-password', { next: 'motdepasse' })).status, 200);
  };
  for (const n of ['Lea', 'Tom']) await pm(admin, n);
  const list = async (c = admin) => (await c('GET', '/api/vehicles')).body.vehicles;
  return { app, dir, base, client, login, admin, list, fetched };
}

test('trouvé : un seul gagnant, perdu, puis validation, paiement et compteur', async (t) => {
  const { admin, login, list } = await boot(t);
  const [lea, tom] = [await login('lea'), await login('Tom')];
  const id = (await admin('POST', '/api/vehicles', { items: [{ model: 'adder' }] })).body.ids[0];
  const both = await Promise.all([lea('POST', `/api/vehicles/${id}/found`), tom('POST', `/api/vehicles/${id}/found`)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  const [win, lose] = both[0].status === 200 ? [lea, tom] : [tom, lea];
  assert.equal((await lose('POST', `/api/vehicles/${id}/lost`)).status, 409);
  assert.equal((await win('POST', `/api/vehicles/${id}/lost`)).status, 200);
  assert.deepEqual([(await list())[0].status, (await list())[0].userId], ['todo', null]);
  await lose('POST', `/api/vehicles/${id}/found`);
  assert.equal((await admin('POST', `/api/vehicles/${id}/refuse`)).status, 200); assert.equal((await list())[0].status, 'todo');
  assert.equal((await win('POST', `/api/vehicles/${id}/found`)).status, 200);
  for (const a of ['validate', 'refuse']) assert.equal((await win('POST', `/api/vehicles/${id}/${a}`)).status, 403);
  assert.equal((await admin('POST', `/api/vehicles/${id}/validate`)).status, 200);
  assert.equal((await admin('POST', `/api/vehicles/${id}/validate`)).status, 409);
  assert.equal((await win('POST', `/api/vehicles/${id}/lost`)).status, 409);
  const top = async () => (await admin('GET', '/api/scores')).body[0];
  assert.equal((await top()).deliveries, 1);
  await admin('POST', `/api/vehicles/${id}/unvalidate`); assert.equal((await top()).deliveries, 0);
  await admin('POST', `/api/vehicles/${id}/validate`);
  assert.equal((await win('POST', `/api/vehicles/${id}/pay`)).status, 403);
  assert.equal((await admin('POST', `/api/vehicles/${id}/pay`)).status, 200);
  assert.equal((await list())[0].status, 'paid');
  for (const a of ['pay', 'unvalidate']) assert.equal((await admin('POST', `/api/vehicles/${id}/${a}`)).status, 409);
  await admin('POST', `/api/vehicles/${id}/unpay`); assert.equal((await list())[0].status, 'validated');
  await admin('POST', `/api/vehicles/${id}/pay`);
  await admin('POST', `/api/vehicles/${id}/reopen`);
  assert.equal((await list())[0].status, 'todo'); assert.equal((await top()).deliveries, 1);
  await admin('DELETE', `/api/vehicles/${id}`); assert.equal((await top()).deliveries, 1);
});

test('à payer : remis à trouver, il ne compte plus ; pas de suppression avant paiement', async (t) => {
  const { admin, login, list } = await boot(t), [lea, tom] = [await login('Lea'), await login('Tom')];
  const id = (await admin('POST', '/api/vehicles', { items: [{ model: 'adder' }] })).body.ids[0];
  const act = async (c, a) => assert.equal((await c('POST', `/api/vehicles/${id}/${a}`)).status, 200, a);
  const scores = async () => Object.fromEntries((await admin('GET', '/api/scores')).body.map((u) => [u.name, u.deliveries]));
  await act(lea, 'found'); await act(admin, 'validate'); assert.deepEqual(await scores(), { Lea: 1, Tom: 0 });
  assert.equal((await admin('DELETE', `/api/vehicles/${id}`)).status, 409); assert.equal((await list())[0].status, 'validated');
  await act(admin, 'reopen'); assert.deepEqual(await scores(), { Lea: 0, Tom: 0 });
  await act(tom, 'found'); await act(admin, 'validate'); assert.deepEqual(await scores(), { Lea: 0, Tom: 1 });
  await act(admin, 'pay');
  assert.equal((await admin('DELETE', `/api/vehicles/${id}`)).status, 200); assert.deepEqual(await scores(), { Lea: 0, Tom: 1 });
});

test('mot de passe changé : le lien en attente est annulé, et le sien demande l’actuel', async (t) => {
  const { admin, login, client } = await boot(t), [lea, tom] = [await login('Lea'), await login('Tom')];
  const link = async (c) => (await c('POST', '/api/password-link', { current: 'motdepasse' })).body.token;
  const reset = async (token) => (await client()('POST', '/api/password-reset', { token })).status;
  const uid = (await admin('GET', '/api/users')).body.find((u) => u.name === 'Lea').id;
  const [a, b] = [await link(lea), await link(tom)];
  assert.equal((await admin('PATCH', `/api/users/${uid}`, { reset: true })).status, 200);
  assert.deepEqual([await reset(a), await reset(b)], [410, 200]);
  assert.equal((await tom('POST', '/api/password', { current: 'motdepasse', next: 'nouveau-mdp' })).status, 200);
  assert.equal(await reset(b), 410);
  assert.equal((await admin('PATCH', '/api/users/1', { password: 'nouveau-mdp' })).status, 403); await login('Boss');
});

test('compte Sinners : trouvé, puis payé tout seul après 15 minutes, même après un redémarrage', async (t) => {
  const { app, dir, admin, login, list } = await boot(t);
  const later = () => app.db.exec('UPDATE vehicles SET settle_at = settle_at - 15 * 60000');
  await admin('POST', '/api/users', { name: 'SINNERS', role: 'pm', password: 'motdepasse' });
  const [us, lea] = [await login('Sinners'), await login('Lea')];
  const [a, b] = (await admin('POST', '/api/vehicles', { items: [{ model: 'adder' }, { model: 'sultan' }] })).body.ids;
  const status = async (id) => (await list()).find((v) => v.id === id).status;
  const counted = async () => (await admin('GET', '/api/scores')).body.find((u) => u.name === 'SINNERS').deliveries;
  assert.equal((await us('POST', `/api/vehicles/${a}/found`)).status, 200);
  app.settle(); assert.deepEqual([await status(a), await counted()], ['delivered', 0]);
  assert.equal((await admin('POST', `/api/vehicles/${a}/validate`)).status, 409);
  // Perdu pendant le délai : il ne passe pas en payé ensuite.
  assert.equal((await us('POST', `/api/vehicles/${a}/lost`)).status, 200);
  later(); app.settle(); assert.deepEqual([await status(a), await counted()], ['todo', 0]);
  await us('POST', `/api/vehicles/${a}/found`);
  later(); app.settle(); app.settle();
  assert.deepEqual([await status(a), await counted()], ['paid', 1]);
  assert.equal((await us('POST', `/api/vehicles/${a}/found`)).status, 409);
  assert.equal((await lea('POST', `/api/vehicles/${a}/lost`)).status, 409);
  assert.equal((await us('POST', `/api/vehicles/${a}/lost`)).status, 200);
  assert.deepEqual([await status(a), await counted()], ['todo', 0]);
  // Un véhicule payé à un PM ne peut être repris ni par lui, ni par le compte Sinners.
  await lea('POST', `/api/vehicles/${b}/found`); later(); app.settle(); assert.equal(await status(b), 'delivered');
  await admin('POST', `/api/vehicles/${b}/validate`); await admin('POST', `/api/vehicles/${b}/pay`);
  for (const c of [lea, us]) assert.equal((await c('POST', `/api/vehicles/${b}/lost`)).status, 409);
  assert.equal(await status(b), 'paid');
  await us('POST', `/api/vehicles/${a}/found`); later();
  (await createApp({ dir, secure: false, photos: { source: async () => null, live: async () => ({ front: null, rear: null }) } })).close();
  assert.deepEqual([await status(a), await counted()], ['paid', 1]);
});

test('super admin : ses trouvailles vont au compte Sinners, mais pas celles des autres admins', async (t) => {
  const { app, admin, login, list } = await boot(t);
  for (const [name, role] of [['Sinners', 'pm'], ['Max', 'admin']]) await admin('POST', '/api/users', { name, role, password: 'motdepasse' });
  const [us, max] = [await login('Sinners'), await login('Max')];
  const id = (await admin('POST', '/api/vehicles', { items: [{ model: 'adder' }] })).body.ids[0];
  const scores = async () => Object.fromEntries((await admin('GET', '/api/scores')).body.map((u) => [u.name, u.deliveries]));
  const now = async () => { const v = (await list())[0]; return [v.status, v.user]; };
  assert.equal((await admin('GET', '/api/me')).body.house, (await us('GET', '/api/me')).body.id);
  assert.equal((await max('GET', '/api/me')).body.house, null);
  await admin('POST', `/api/vehicles/${id}/found`);
  assert.deepEqual(await now(), ['delivered', 'Sinners']);
  app.db.exec('UPDATE vehicles SET settle_at = 1'); app.settle();
  assert.deepEqual(await now(), ['paid', 'Sinners']);
  assert.equal((await scores()).Sinners, 1); assert.equal((await scores()).Boss, undefined);
  assert.equal((await max('POST', `/api/vehicles/${id}/lost`)).status, 409);
  assert.equal((await admin('POST', `/api/vehicles/${id}/lost`)).status, 200);
  assert.deepEqual(await now(), ['todo', null]); assert.equal((await scores()).Sinners, 0);
  await max('POST', `/api/vehicles/${id}/found`);
  assert.deepEqual(await now(), ['delivered', 'Max']);
  // « Reçu » : Sinners et le super admin seulement, et Sinners ne voit les autres que jusque-là.
  assert.equal((await max('GET', '/api/me')).body.receives, false);
  assert.equal((await max('POST', `/api/vehicles/${id}/validate`)).status, 403);
  const lea = await login('Lea');
  assert.deepEqual([(await list(us)).length, (await list(lea)).length], [1, 0]);
  assert.equal((await lea('POST', `/api/vehicles/${id}/validate`)).status, 403);
  assert.equal((await us('POST', `/api/vehicles/${id}/refuse`)).status, 403);
  assert.equal((await us('POST', `/api/vehicles/${id}/validate`)).status, 200);
  assert.deepEqual(await now(), ['validated', 'Max']); assert.equal((await list(us)).length, 0);
  assert.equal((await max('POST', `/api/vehicles/${id}/unvalidate`)).status, 403);
  assert.equal((await max('POST', `/api/vehicles/${id}/pay`)).status, 200);
});

test('anciennes trouvailles du super admin : reprises par Sinners au démarrage, une seule fois', async (t) => {
  const { app, dir, admin, login, list } = await boot(t);
  const ids = (await admin('POST', '/api/vehicles', { items: [{ model: 'adder' }, { model: 'sultan' }, { model: 't20' }, { model: 'zentorno' }] })).body.ids;
  const lea = await login('Lea');
  // Sans compte Sinners, le super admin trouve à son nom.
  for (const id of ids.slice(0, 3)) await admin('POST', `/api/vehicles/${id}/found`);
  await lea('POST', `/api/vehicles/${ids[3]}/found`);
  for (const id of ids.slice(1)) await admin('POST', `/api/vehicles/${id}/validate`);
  await admin('POST', `/api/vehicles/${ids[2]}/pay`);
  await admin('POST', '/api/users', { name: 'Sinners', role: 'pm', password: 'motdepasse' });
  const restart = async () => (await createApp({ dir, secure: false, photos: { source: async () => null, live: async () => ({ front: null, rear: null }) } })).close();
  const state = async () => { const l = await list(); return ids.map((id) => { const v = l.find((x) => x.id === id); return [v.status, v.user, !!v.settleAt]; }); };
  const after = [['delivered', 'Sinners', true], ['validated', 'Sinners', false], ['paid', 'Sinners', false], ['validated', 'Lea', false]];
  await restart(); assert.deepEqual(await state(), after);
  const scores = (await admin('GET', '/api/scores')).body.map((u) => [u.name, u.deliveries]);
  assert.deepEqual(scores, [['Sinners', 2], ['Lea', 1], ['Tom', 0]]);
  const moved = () => ['vehicles', 'deliveries'].map((x) => app.db.prepare(`SELECT COUNT(*) AS n FROM ${x} WHERE moved_from = 1`).get().n);
  assert.deepEqual(moved(), [3, 2]);
  await restart(); assert.deepEqual(await state(), after); assert.deepEqual(moved(), [3, 2]);
});

test('droits : sans compte rien, un PM ne peut rien administrer', async (t) => {
  const { client, login, admin, base } = await boot(t);
  const anon = client(), lea = await login('Lea');
  for (const p of ['/api/vehicles', '/api/me', '/api/scores', `/photos/${'a'.repeat(32)}.png`]) assert.equal((await anon('GET', p)).status, 401);
  const id = (await admin('POST', '/api/vehicles', { items: [{ name: 'Moddée' }] })).body.ids[0];
  for (const [m, p] of [['GET', '/api/scores'], ['GET', '/api/users'], ['POST', '/api/users'], ['PATCH', '/api/users/1'], ['POST', '/api/vehicles'], ['POST', '/api/match'], ['PATCH', `/api/vehicles/${id}`], ['DELETE', `/api/vehicles/${id}`], ['PUT', `/api/vehicles/${id}/photo/front`], ['GET', '/api/catalog?q=a']]) assert.equal((await lea(m, p)).status, 403, `${m} ${p}`);
  assert.equal((await admin('DELETE', `/api/vehicles/${id}`, {}, { 'sec-fetch-site': 'same-site' })).status, 403);
  assert.equal((await fetch(`${base}/../src/app.js`)).status, 404);
  assert.match((await (await fetch(`${base}/version.json`)).json()).version, /^[a-f0-9]{12}$/);
});

test('comptes : désactivation, mots de passe et essais limités', async (t) => {
  const { admin, login, client, list } = await boot(t);
  const lea = await login('Lea');
  const id = (await admin('POST', '/api/vehicles', { items: [{ model: 'sultan' }] })).body.ids[0];
  await lea('POST', `/api/vehicles/${id}/found`);
  const uid = (await admin('GET', '/api/users')).body.find((u) => u.name === 'Lea').id;
  assert.equal((await admin('PATCH', `/api/users/${uid}`, { active: false })).status, 200);
  assert.equal((await lea('GET', '/api/me')).status, 401);
  assert.equal((await list())[0].status, 'delivered');
  assert.equal((await admin('PATCH', '/api/users/1', { role: 'pm' })).status, 400);
  assert.equal((await admin('POST', '/api/users', { name: 'TOM', role: 'pm' })).status, 409);
  const tom = await login('Tom');
  assert.equal((await tom('POST', '/api/password', { current: 'faux', next: 'nouveau-mdp' })).status, 403);
  assert.equal((await tom('POST', '/api/password', { current: 'motdepasse', next: 'nouveau-mdp' })).status, 200);
  await login('Tom', 'nouveau-mdp');
  const bad = client(), codes = [];
  for (let i = 0; i < 9; i++) codes.push((await bad('POST', '/api/login', { name: 'Tom', password: 'x' })).status);
  assert.deepEqual([codes[0], codes[8]], [401, 429]);
});

test('comptes : suppression après désactivation, historique gardé', async (t) => {
  const { admin, login, client } = await boot(t);
  const users = async () => (await admin('GET', '/api/users')).body, id = async (n) => (await users()).find((u) => u.name === n).id;
  const [lea, tom] = [await id('Lea'), await id('Tom')], l = await login('Lea');
  const v = (await admin('POST', '/api/vehicles', { items: [{ model: 'sultan' }] })).body.ids[0];
  await l('POST', `/api/vehicles/${v}/found`);
  await admin('POST', `/api/vehicles/${v}/validate`);
  assert.equal((await l('DELETE', `/api/users/${tom}`)).status, 403);
  assert.equal((await admin('DELETE', `/api/users/${lea}`)).status, 409);
  assert.equal((await admin('DELETE', '/api/users/1')).status, 403);
  await admin('POST', '/api/users', { name: 'Ana', role: 'admin', password: 'motdepasse' });
  await admin('POST', '/api/users', { name: 'Max', role: 'admin', password: 'motdepasse' });
  const max = await id('Max'), ana = await login('Ana');
  for (const u of [lea, tom, max]) assert.equal((await admin('PATCH', `/api/users/${u}`, { active: false })).status, 200);
  assert.equal((await ana('DELETE', `/api/users/${max}`)).status, 403);
  assert.equal((await ana('DELETE', `/api/users/${tom}`)).status, 200);
  for (const u of [lea, max]) assert.equal((await admin('DELETE', `/api/users/${u}`)).status, 200);
  assert.deepEqual((await users()).map((u) => u.name).sort(), ['Ana', 'Boss']);
  assert.equal((await admin('PATCH', `/api/users/${lea}`, { active: true })).status, 404);
  const top = (await admin('GET', '/api/scores')).body[0];
  assert.deepEqual([top.name, top.deliveries], ['Lea (supprimé)', 1]);
  assert.equal((await client()('POST', '/api/login', { name: 'Lea (supprimé)', password: '' })).status, 401);
  assert.equal((await admin('POST', '/api/users', { name: 'Lea', role: 'pm' })).status, 200);
});

test('lien de mot de passe : usage unique, sans toucher aux autres comptes', async (t) => {
  const { app, admin, login, client } = await boot(t), lea = await login('Lea');
  assert.equal((await client()('POST', '/api/password-link', { current: 'motdepasse' })).status, 401);
  assert.equal((await lea('POST', '/api/password-link', { current: 'faux' })).status, 403);
  const old = (await lea('POST', '/api/password-link', { current: 'motdepasse' })).body.token, { token } = (await lea('POST', '/api/password-link', { current: 'motdepasse' })).body;
  const out = client(), reset = (body) => out('POST', '/api/password-reset', body);
  assert.equal((await reset({ token: old })).status, 410);
  assert.deepEqual((await reset({ token })).body, { name: 'Lea' });
  assert.equal((await reset({ token, password: 'court' })).status, 400);
  const both = await Promise.all([reset({ token, password: 'tout-nouveau' }), reset({ token, password: 'un-autre-mdp' })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 410]);
  assert.equal((await out('GET', '/api/me')).body.name, 'Lea');
  assert.equal((await lea('GET', '/api/me')).status, 401);
  assert.equal((await reset({ token })).status, 410);
  await login('Tom'); assert.equal((await admin('GET', '/api/me')).status, 200);
  const late = (await admin('POST', '/api/password-link', { current: 'motdepasse' })).body.token;
  app.db.exec('UPDATE links SET expires_at = 1'); assert.equal((await reset({ token: late, password: 'tout-nouveau' })).status, 410);
});

test('super admin : seul à gérer les admins, et protégé', async (t) => {
  const { app, dir, admin, login } = await boot(t);
  assert.equal((await admin('GET', '/api/me')).body.super, 1);
  assert.equal((await admin('POST', '/api/users', { name: 'Ana', role: 'admin', password: 'motdepasse' })).status, 200);
  const id = async (n) => (await admin('GET', '/api/users')).body.find((u) => u.name === n).id;
  const ana = await login('Ana'), [boss, lea, tom] = [await id('Boss'), await id('Lea'), await id('Tom')];
  assert.equal((await ana('POST', '/api/users', { name: 'Zoe', role: 'pm' })).status, 200);
  assert.equal((await ana('POST', '/api/users', { name: 'Max', role: 'admin', password: 'motdepasse' })).status, 403);
  assert.equal((await ana('PATCH', `/api/users/${lea}`, { reset: true })).status, 200);
  assert.equal((await ana('PATCH', `/api/users/${lea}`, { role: 'admin' })).status, 403);
  for (const b of [{ password: 'pirate-123' }, { active: false }, { role: 'pm' }]) assert.equal((await ana('PATCH', `/api/users/${boss}`, b)).status, 403);
  assert.equal((await admin('PATCH', `/api/users/${tom}`, { role: 'admin' })).status, 200);
  assert.equal((await ana('PATCH', `/api/users/${tom}`, { active: false })).status, 403);
  assert.equal((await admin('PATCH', `/api/users/${tom}`, { role: 'pm' })).status, 200);
  // Une base de la première version reçoit son super admin à l'ouverture.
  app.db.exec('ALTER TABLE users DROP COLUMN super');
  // Et un véhicule réservé avant l'abandon des réservations redevient à trouver.
  app.db.exec(`INSERT INTO vehicles (name, status, user_id, created_at, changed_at) VALUES ('Ancien', 'reserved', ${lea}, 0, 0)`);
  const db = openDb(dir); assert.deepEqual(db.prepare('SELECT name FROM users WHERE super = 1').all().map((u) => u.name), ['Boss']);
  const old = db.prepare("SELECT status, user_id FROM vehicles WHERE name = 'Ancien'").get(); assert.deepEqual([old.status, old.user_id], ['todo', null]); db.close();
});

test('stock : admins seulement, réglages au super admin, mouvements complets ou rien', async (t) => {
  const { admin, login, client } = await boot(t);
  await admin('POST', '/api/users', { name: 'Ana', role: 'admin', password: 'motdepasse' });
  const ana = await login('Ana'), lea = await login('Lea'), get = async () => (await admin('GET', '/api/stock')).body;
  const item = (await admin('POST', '/api/stock/items', { name: 'Bois', units: [{ name: 'Bûches' }, { name: 'Planches', price: 12 }] })).body.id;
  const place = (await admin('POST', '/api/stock/places', { name: 'Garage', max: 1000 })).body.id;
  const routes = [['POST', '/api/stock/items'], ['PATCH', `/api/stock/items/${item}`], ['DELETE', `/api/stock/items/${item}`], ['POST', '/api/stock/places'], ['PATCH', `/api/stock/places/${place}`], ['DELETE', `/api/stock/places/${place}`]];
  for (const [m, p] of routes) { assert.equal((await ana(m, p)).status, 403, `admin ${m} ${p}`); assert.equal((await lea(m, p)).status, 403); assert.equal((await client()(m, p)).status, 401); }
  for (const [m, p] of [['GET', '/api/stock'], ['POST', `/api/stock/places/${place}/move`]]) { assert.equal((await client()(m, p)).status, 401); assert.equal((await ana(m, p)).status, 200); assert.equal((await lea(m, p)).status, 403); }
  const [a, b] = (await get()).items[0].units, move = (body) => admin('POST', `/api/stock/places/${place}/move`, body);
  assert.equal((await move({ cash: { op: 'set', n: 500 }, lines: [{ unit: a.id, op: 'add', n: 10 }, { unit: b.id, op: 'set', n: 50 }, { unit: b.id, reserve: true, op: 'add', n: 7 }] })).status, 200);
  assert.equal((await ana('POST', `/api/stock/places/${place}/move`, { lines: [{ unit: a.id, op: 'add', n: -1 }] })).status, 200);
  assert.equal((await get()).places[0].stock[a.id], 9);
  await move({ lines: [{ unit: a.id, op: 'set', n: 10 }] });
  // La deuxième ligne est refusée : la première et l'argent ne bougent pas non plus.
  assert.equal((await move({ cash: { op: 'add', n: 1 }, lines: [{ unit: a.id, op: 'add', n: 5 }, { unit: b.id, op: 'add', n: -51 }] })).status, 409);
  for (const n of [1.5, '3', null, 1e9]) assert.equal((await move({ lines: [{ unit: a.id, op: 'set', n }] })).status, 400, String(n));
  assert.deepEqual((await get()).places, [{ id: place, name: 'Garage', cash: 500, max: 1000, stock: { [a.id]: 10, [b.id]: 50 }, reserve: { [b.id]: 7 } }]);
  assert.equal((await admin('POST', '/api/stock/items', { name: 'bois', units: [{ name: 'X' }] })).status, 409);
  assert.equal((await admin('PATCH', `/api/stock/items/${item}`, { name: 'Autre', units: [{ id: a.id, name: 'Bûches' }] })).status, 409);
  assert.equal((await get()).items[0].name, 'Bois');
  await move({ lines: [{ unit: a.id, op: 'set', n: 0 }] });
  assert.equal((await admin('PATCH', `/api/stock/items/${item}`, { name: 'Bois', units: [{ id: b.id, name: 'Planches', price: null }, { name: 'Palettes' }] })).status, 200);
  assert.deepEqual((await get()).items[0].units.map((u) => [u.name, u.price]), [['Planches', null], ['Palettes', null]]);
  assert.equal((await admin('PATCH', `/api/stock/items/${item}`, { name: 'Bois', icon: 'nimporte', units: (await get()).items[0].units })).status, 400);
  assert.equal((await admin('PATCH', `/api/stock/items/${item}`, { name: 'Bois', icon: 'key', units: (await get()).items[0].units })).status, 200);
  assert.equal((await get()).items[0].icon, 'key');
  assert.equal((await admin('DELETE', `/api/stock/items/${item}`)).status, 200);
  assert.deepEqual((await get()).places[0].stock, {});
});

test('stock : item simple, puis étapes ajoutées ou retirées sans rien perdre', async (t) => {
  const { admin } = await boot(t), get = async () => (await admin('GET', '/api/stock')).body;
  const id = (await admin('POST', '/api/stock/items', { name: 'Jerrican', units: [{ name: '', price: 30 }] })).body.id;
  const place = (await admin('POST', '/api/stock/places', { name: 'Garage' })).body.id, [u] = (await get()).items[0].units;
  const move = (lines) => admin('POST', `/api/stock/places/${place}/move`, { lines }), save = (units) => admin('PATCH', `/api/stock/items/${id}`, { name: 'Jerrican', units });
  assert.deepEqual([u.name, u.price], ['', 30]);
  await move([{ unit: u.id, op: 'set', n: 8 }, { unit: u.id, reserve: true, op: 'set', n: 2 }]);
  assert.equal((await move([{ unit: u.id, op: 'add', n: -9 }])).body.error, 'Jerrican : il n’y en a que 8.');
  // Une étape sans nom n'existe que seule, et la quantité ne peut pas disparaître avec elle.
  assert.equal((await save([{ id: u.id, name: '' }, { name: 'Pleins' }])).status, 400);
  assert.equal((await save([{ name: 'Pleins' }])).status, 409);
  assert.equal((await save([{ id: u.id, name: 'Vides', price: 30 }, { name: 'Pleins' }])).status, 200);
  const same = async () => { const p = (await get()).places[0]; assert.deepEqual([p.stock, p.reserve], [{ [u.id]: 8 }, { [u.id]: 2 }]); };
  await same();
  assert.equal((await save([{ id: u.id, name: '', price: null }])).status, 200);
  await same();
  await admin('DELETE', `/api/stock/items/${id}`);
  const labels = JSON.stringify((await admin('GET', '/api/history')).body);
  for (const l of ['"Jerrican"', '"Jerrican (réserve)"', '"Garage"', '"Garage (réserve)"']) assert.ok(labels.includes(l), l);
});

test('stock de départ : lu une seule fois, ignoré s’il est illisible', async (t) => {
  const stockSeed = Buffer.from(JSON.stringify({ items: [{ name: 'Bois', units: ['Bûches', 'Planches'] }], places: [{ name: 'Garage', cash: 5, max: 9, stock: { Bois: [1, 2] }, reserve: { Bois: [0, 3] } }] })).toString('base64');
  const icons = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
  const { admin, dir } = await boot(t, {}, { stockSeed, stockIcons: icons({ BOIS: 'leaf', Absent: 'gem' }) });
  assert.equal((await admin('GET', '/api/stock')).body.items[0].icon, 'leaf');
  const { items: [{ units: [a, b] }], places: [p] } = (await admin('GET', '/api/stock')).body;
  assert.deepEqual([p.cash, p.max, p.stock, p.reserve], [5, 9, { [a.id]: 1, [b.id]: 2 }, { [b.id]: 3 }]);
  await admin('DELETE', `/api/stock/places/${p.id}`);
  const again = await createApp({ dir, secure: false, stockSeed, stockIcons: icons({ Bois: 'gem' }) });
  assert.equal(again.db.prepare('SELECT icon FROM stock_items').get().icon, 'leaf');
  assert.equal(again.db.prepare('SELECT COUNT(*) AS n FROM stock_places').get().n, 0); again.close(); again.db.close();
  const bad = await boot(t, {}, { stockSeed: 'pas du json' });
  assert.deepEqual((await bad.admin('GET', '/api/stock')).body, { items: [], places: [] });
});

test('doublons : refusés à l’ajout, redemandés une fois reçus, jamais bloquants pour remettre à trouver', async (t) => {
  const { admin, login, list } = await boot(t), lea = await login('Lea');
  const add = (...items) => admin('POST', '/api/vehicles', { items });
  const id = (await add({ model: 'adder' })).body.ids[0];
  for (const again of [{ model: 'adder' }, { name: ' ADDER ' }]) {
    const r = await add(again);
    assert.deepEqual([r.status, r.body.error], [409, 'Adder est déjà dans la liste.']);
  }
  // Liste collée : le reste passe, doublons du texte compris.
  const mixed = await add({ model: 'adder' }, { model: 'sultan' }, { model: 'sultan' }, { name: 'Bmw M4 moddée' }, { name: 'bmw m4 moddee' });
  assert.equal(mixed.status, 200);
  assert.deepEqual([mixed.body.ids.length, mixed.body.skipped], [2, ['Adder', 'Sultan', 'Bmw M4 moddée']]);
  assert.equal((await add({ model: 'adder' }, { model: 'sultan' })).body.error, 'Tous ces véhicules sont déjà dans la liste.');
  // Deux modèles différents du même nom ne sont pas des doublons.
  assert.equal((await add({ model: 'baller' }, { model: 'baller2' })).body.ids.length, 2);
  await lea('POST', `/api/vehicles/${id}/found`);
  assert.equal((await add({ model: 'adder' })).body.error, 'Adder est déjà dans la liste, dans « Trouvé ».');
  await admin('POST', `/api/vehicles/${id}/validate`);
  assert.equal((await add({ model: 'adder' })).status, 200);
  assert.equal((await admin('POST', `/api/vehicles/${id}/reopen`)).status, 200);
  assert.equal((await list()).filter((v) => v.model === 'adder' && v.status === 'todo').length, 2);
});

test('photos : une seule fois par adresse, repli, remplacement manuel', async (t) => {
  const { app, admin, list, fetched, dir } = await boot(t);
  // Le premier Adder est déjà payé : le même modèle peut être redemandé.
  await admin('POST', '/api/vehicles', { items: [{ model: 'adder' }] });
  app.db.exec("UPDATE vehicles SET status = 'validated', paid_at = 1");
  await admin('POST', '/api/vehicles', { items: [{ model: 'adder' }, { name: 'Bmw M4 moddée' }] });
  await admin('GET', '/api/catalog/adder');
  await app.photos.idle();
  assert.equal(fetched.length, 2); assert.equal(new Set(fetched).size, 2);
  const [mod, a, b] = await list();
  assert.ok(a.front && a.rear && a.front === b.front);
  assert.deepEqual([mod.front, mod.rear, mod.photos], [null, null, 'done']);
  assert.equal((await admin('GET', `/photos/${a.front}`)).status, 200);
  assert.equal((await admin('PUT', `/api/vehicles/${mod.id}/photo/front`, await png(99))).status, 200);
  assert.equal((await admin('PUT', `/api/vehicles/${mod.id}/photo/rear`, Buffer.from('<svg onload=alert(1)></svg>....'))).status, 400);
  const site = http.createServer(async (q, r) => { if (q.url === '/r') { r.writeHead(302, { location: '/i.png' }); r.end(); } else r.end(await png(77)); });
  await new Promise((r) => site.listen(0, '127.0.0.1', r)); t.after(() => site.close());
  assert.equal((await admin('PUT', `/api/vehicles/${mod.id}/photo/rear`, { url: `http://127.0.0.1:${site.address().port}/r` })).status, 200);
  const m = (await list()).find((v) => v.id === mod.id);
  assert.ok(m.front && m.rear); assert.equal(readdirSync(join(dir, 'photos')).length, 4);
});

test('photos : panne passagère réessayée, photo disparue remplacée par celle de FiveM', async (t) => {
  let down = true;
  const { app, admin, list } = await boot(t, { source: async (u) => {
    if (u.includes('gta.wiki')) throw Object.assign(new Error('photo 404'), { gone: true });
    if (down) throw new Error('réseau');
    return png(5);
  } });
  await admin('POST', '/api/vehicles', { items: [{ model: 'adder' }] });
  await app.photos.idle(); assert.equal((await list())[0].photos, 'pending');
  down = false; app.photos.resume(); await app.photos.idle();
  const [v] = await list(); assert.ok(v.front); assert.equal(v.rear, null); assert.equal(v.photos, 'done');
});

test('liens : le réseau interne est inaccessible', async () => {
  for (const ip of ['127.0.0.1', '10.0.0.5', '172.17.0.1', '192.168.1.1', '169.254.169.254', '::1', '::ffff:127.0.0.1', 'fd00::1', '64:ff9b::7f00:1']) assert.equal(isPublic(ip), false, ip);
  for (const ip of ['82.165.111.80', '2606:4700::1111']) assert.equal(isPublic(ip), true, ip);
  for (const u of ['http://localhost/x.png', 'http://127.0.0.1/', 'http://2130706433/', 'http://[::1]/', 'file:///etc/passwd']) await assert.rejects(fetchLink(u));
});

test('liste collée et recherche', () => {
  const cases = { 'Sultan x2': ['Sultan'], '2x Adder': ['Adder'], '3 T20': ['T20'], '- Elegy RH8': ['Elegy RH8'], '811': ['811'], '1. Kuruma': ['Kuruma'], 'Zentorno (4)': ['Zentorno'], 'Bati 801': ['Bati 801'], 'Banshee : 2': ['Banshee'], '190z': ['190z'], 'Kuruma - 3': ['Kuruma'], 'Sultan 2': ['Sultan'], 'x2 Sultan': ['Sultan'], 'BMW M4': ['BMW M4'], 'Audi RS 6': ['Audi RS 6'] };
  for (const [line, [name]] of Object.entries(cases)) assert.equal(parseLine(line), name, line);
  const r = matchList('sultan rs\nadder, T20\n\nZentorrno\nbmw m4 comp');
  assert.deepEqual(r.map((x) => [x.options[0]?.model, x.sure]), [['sultanrs', true], ['adder', true], ['t20', true], ['zentorno', false], [undefined, false]]);
  assert.equal(search('elegy2')[0].n, 'Elegy RH8'); assert.equal(search('truffade add')[0].m, 'adder');
});

const NEED = "J'ai besoin de : Asbo, Camion de\nferrailleur, Double-\nT, Taco Van, Tahoma coupé.";
const names = (r) => r.map((x) => x.options[0]?.name);
test('liste du jeu : phrase retirée, noms coupés recollés, le reste de la capture ignoré', () => {
  const want = ['Asbo', 'Scrap Truck', 'Double-T', 'Taco Van', 'Tahoma Coupe'];
  const r = matchList(NEED);
  assert.deepEqual(names(r), want); assert.ok(r.every((x) => x.sure));
  assert.deepEqual(names(matchList(`21:14 Messages\n\n${NEED}\n\nOk, je regarde, merci`, { capture: true })), want);
  assert.deepEqual(names(matchList(`${NEED}\n${NEED.replace('Asbo', 'Adder')}`, { capture: true })), [...want, 'Adder', ...want.slice(1)]);
  assert.deepEqual(names(matchList('Asbo, Camion de\nferrailleur, Reaper', { capture: true })), ['Asbo', 'Scrap Truck', 'Reaper']);
  assert.deepEqual(names(matchList('Sultan\nAdder', { capture: true })), ['Sultan', 'Adder']);
});

test('capture : lue par le serveur, admins seulement', { skip: spawnSync('tesseract', ['--version']).error && 'tesseract absent' }, async (t) => {
  const { admin, login } = await boot(t);
  const lines = ['J’ai besoin de : Asbo, Bison,', 'Calico GTF, Camion de', 'ferrailleur, Reaper.'];
  const shot = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="260" height="90"><rect width="260" height="90" fill="#1c1c1c"/>${lines.map((l, i) => `<text x="12" y="${26 + i * 22}" font-family="sans-serif" font-size="16" fill="#fff">${l}</text>`).join('')}</svg>`)).png().toBuffer();
  const r = await admin('POST', '/api/match/capture', shot);
  assert.equal(r.status, 200); assert.deepEqual(names(r.body), ['Asbo', 'Bison', 'Calico GTF', 'Scrap Truck', 'Reaper']);
  assert.equal((await (await login('lea'))('POST', '/api/match/capture', shot)).status, 403);
  assert.equal((await admin('POST', '/api/match/capture', await png(1))).status, 400);
  assert.equal((await admin('POST', '/api/match/capture', Buffer.from('pas une image du tout'))).status, 400);
  assert.equal((await admin('POST', '/api/match/capture', {})).status, 400);
});

test('wiki : la bonne voiture et la bonne vue', () => {
  const p = pickPhotos(['Manchez-GTAO-front.png', 'Sanchez-GTAV-RearQuarter.png', 'Sanchez-GTAIV-front.png', 'Sanchez-GTAV-front-Atomic.png', 'Sanchez-GTAV-FrontQuarter.png', 'Sanchez-GTAV-FrontBumpers-Stock.png'], 'Sanchez');
  assert.deepEqual([p.front, p.rear], ['Sanchez-GTAV-FrontQuarter.png', 'Sanchez-GTAV-RearQuarter.png']);
  assert.equal(photoUrl('FrontQuarter de l’été.png').includes(' '), false);
});

test('ardoise : admins seulement, texte libre, réglée puis remise en cours', async (t) => {
  const { admin, login } = await boot(t);
  const lea = await login('Lea');
  const get = async () => (await admin('GET', '/api/debts')).body;
  assert.deepEqual(await get(), { debts: [], names: ['Lea', 'Tom'] });
  for (const b of [{ who: 'Lea' }, { who: ' ', owed: '5' }, { who: 'Lea', owed: ' ', due: '' }, { who: 'Lea', due: 'x'.repeat(121) }, { who: 'Lea', owed: 5 }]) assert.equal((await admin('POST', '/api/debts', b)).status, 400, JSON.stringify(b));
  const { id } = (await admin('POST', '/api/debts', { who: 'Lea', owed: ' 50.000$ ', due: '' })).body;
  for (const [m, p] of [['GET', ''], ['POST', ''], ['PATCH', `/${id}`], ['DELETE', `/${id}`], ['POST', `/${id}/settle`], ['POST', `/${id}/unsettle`]]) assert.equal((await lea(m, `/api/debts${p}`, { who: 'x', owed: 'y' })).status, 403, `${m} ${p}`);
  let [d] = (await get()).debts;
  assert.deepEqual([d.who, d.owed, d.due, d.createdBy, d.settledAt], ['Lea', '50.000$', null, 'Boss', null]);
  assert.equal((await admin('PATCH', `/api/debts/${id}`, { who: 'Les Ballas', due: '2 Uzi' })).status, 200);
  assert.equal((await admin('POST', `/api/debts/${id}/settle`)).status, 200);
  assert.equal((await admin('POST', `/api/debts/${id}/settle`)).status, 409);
  [d] = (await get()).debts;
  assert.deepEqual([d.who, d.owed, d.due, d.settledBy, d.settledAt > 0], ['Les Ballas', null, '2 Uzi', 'Boss', true]);
  assert.equal((await admin('POST', `/api/debts/${id}/unsettle`)).status, 200);
  assert.equal((await get()).debts[0].settledAt, null);
  assert.equal((await admin('DELETE', `/api/debts/${id}`)).status, 200);
  for (const [m, p] of [['DELETE', ''], ['PATCH', ''], ['POST', '/settle']]) assert.equal((await admin(m, `/api/debts/${id}${p}`, { who: 'x', owed: 'y' })).status, 404);
});

test('notes : admins et Sinners seulement, notes de départ lues une fois, pas d’écrasement', async (t) => {
  const notesSeed = Buffer.from(JSON.stringify([{ title: 'Exemple', body: 'Objet :\nPM : 1$' }])).toString('base64');
  const { admin, login, dir } = await boot(t, {}, { notesSeed });
  const get = async () => (await admin('GET', '/api/notes')).body;
  const [n] = await get();
  assert.deepEqual([n.title, n.body, n.updatedBy], ['Exemple', 'Objet :\nPM : 1$', null]);
  const lea = await login('Lea');
  for (const [m, p] of [['GET', ''], ['POST', ''], ['PATCH', `/${n.id}`], ['DELETE', `/${n.id}`]]) assert.equal((await lea(m, `/api/notes${p}`, { title: 'x', body: 'y', rev: 1 })).status, 403);
  await admin('POST', '/api/users', { name: 'Sinners', role: 'admin', password: 'motdepasse' });
  const us = await login('Sinners');
  assert.equal((await us('PATCH', `/api/notes/${n.id}`, { title: 'Exemple', body: 'Objet :\r\nPM : 2$\n', rev: n.rev })).status, 200);
  assert.equal((await admin('PATCH', `/api/notes/${n.id}`, { title: 'Exemple', body: 'vieux', rev: n.rev })).status, 409);
  assert.deepEqual((await get()).map((x) => [x.body, x.updatedBy]), [['Objet :\nPM : 2$', 'Sinners']]);
  const [log] = (await admin('GET', '/api/history?area=note')).body.rows;
  assert.deepEqual([log.who, log.action, log.info], ['Sinners', 'edit', { removed: ['PM : 1$'], added: ['PM : 2$'] }]);
  for (const b of [{ title: ' ', body: 'x' }, { title: 'x', body: ' \n ' }, { title: 'x', body: 'x'.repeat(4001) }, { title: 'x' }]) assert.equal((await admin('POST', '/api/notes', b)).status, 400);
  assert.equal((await admin('DELETE', `/api/notes/${n.id}`)).status, 200);
  // Supprimée, elle ne revient pas au redémarrage.
  const again = await createApp({ dir, secure: false, notesSeed });
  t.after(() => { again.close(); again.db.close(); });
  assert.deepEqual(await get(), []);
});

test('un PM ne voit que les véhicules à trouver, jamais l’accueil des admins', async (t) => {
  const { app, admin, login, client, list } = await boot(t), lea = await login('Lea'), tom = await login('Tom');
  const [a, b, c] = (await admin('POST', '/api/vehicles', { items: [{ model: 'adder' }, { model: 'sultan' }, { model: 't20' }] })).body.ids;
  await app.photos.idle();
  await lea('POST', `/api/vehicles/${a}/found`); await tom('POST', `/api/vehicles/${b}/found`);
  const ids = async (who) => (await list(who)).map((v) => v.id).sort();
  const check = async () => { for (const pm of [lea, tom]) assert.deepEqual(await ids(pm), [c]); assert.deepEqual(await ids(admin), [a, b, c]); };
  await check();
  for (const s of ['validate', 'pay']) { for (const id of [a, b]) assert.equal((await admin('POST', `/api/vehicles/${id}/${s}`)).status, 200); await check(); }
  assert.ok(!JSON.stringify(await list(lea)).includes('Tom'));
  const late = await lea('POST', `/api/vehicles/${b}/found`);
  assert.equal(late.status, 409); assert.ok(!late.body.error.includes('Tom'));
  const photo = Object.fromEntries((await list()).map((v) => [v.id, `/photos/${v.front}`]));
  assert.deepEqual([(await lea('GET', photo[a])).status, (await lea('GET', photo[c])).status, (await lea('GET', photo[b])).status], [404, 200, 404]);
  for (const f of ['home.js', 'chercheur.webp', 'sieste.webp', 'star.webp']) {
    assert.deepEqual([(await client()('GET', `/api/accueil/${f}`)).status, (await lea('GET', `/api/accueil/${f}`)).status, (await admin('GET', `/api/accueil/${f}`)).status], [401, 403, 200], f);
    for (const old of [`/${f}`, `/accueil/${f}`, `/private/${f}`]) assert.equal((await lea('GET', old)).status, 404, old);
  }
});

test('adresse principale : la page ouverte depuis une autre adresse y est renvoyée, pas le reste', async (t) => {
  const { base } = await boot(t, {}, { mainHost: 'nouveau.test' });
  const get = (path, headers) => new Promise((ok, ko) => http.get(base + path, { headers }, (r) => { r.resume(); ok([r.statusCode, r.headers.location]); }).on('error', ko));
  assert.deepEqual(await get('/?a=1', { host: 'ancien.test' }), [302, 'https://nouveau.test/?a=1']);
  assert.deepEqual(await get('/', { host: 'nouveau.test' }), [200, undefined]);
  assert.deepEqual(await get('/', { host: 'ancien.test', 'sec-fetch-dest': 'empty' }), [200, undefined]);
  for (const p of ['/healthz', '/app.js']) assert.equal((await get(p, { host: 'ancien.test' }))[0], 200);
});

test('compte Sinners : crée des comptes PM, et rien d’autre sur les comptes', async (t) => {
  const { admin, login } = await boot(t), lea = await login('Lea');
  await admin('POST', '/api/users', { name: 'Sinners', role: 'pm', password: 'motdepasse' });
  const us = await login('Sinners'), make = async (c, name, role) => (await c('POST', '/api/users', { name, role, ...(role === 'admin' ? { password: 'motdepasse' } : {}) })).status;
  const made = await us('POST', '/api/users', { name: 'Nina', role: 'pm' }); assert.equal(made.status, 200);
  const nina = (await admin('GET', '/api/users')).body.find((u) => u.name === 'Nina');
  assert.deepEqual([nina.role, nina.super], ['pm', 0]); await login('Nina', made.body.password);
  assert.deepEqual([await make(us, 'Chef', 'admin'), await make(us, 'Nina', 'pm'), await make(lea, 'Zoe', 'pm')], [403, 409, 403]);
  for (const [m, p, b] of [['GET', '/api/users'], ['PATCH', `/api/users/${nina.id}`, { reset: true }], ['PATCH', `/api/users/${nina.id}`, { active: false }], ['DELETE', `/api/users/${nina.id}`]]) assert.equal((await us(m, p, b)).status, 403, `${m} ${p}`);
});

test('compte Sinners admin : ni compteur, ni comptes, ni réglages, le reste comme un admin', async (t) => {
  const { admin, login } = await boot(t), lea = (await admin('GET', '/api/users')).body.find((u) => u.name === 'Lea').id;
  for (const name of ['Sinners', 'Max']) await admin('POST', '/api/users', { name, role: 'admin', password: 'motdepasse' });
  const [us, max] = [await login('Sinners'), await login('Max')];
  for (const [m, p, b] of [['GET', '/api/scores'], ['GET', '/api/users'], ['PATCH', `/api/users/${lea}`, { active: false }], ['DELETE', `/api/users/${lea}`]]) {
    assert.equal((await us(m, p, b)).status, 403, `${m} ${p}`);
    assert.notEqual((await max(m, p, b)).status, 403, `${m} ${p}`);
  }
  for (const p of ['/api/stock', '/api/debts', '/api/vehicles', '/api/accueil/home.js', '/api/catalog?q=a']) assert.equal((await us('GET', p)).status, 200, p);
  assert.equal((await us('POST', '/api/vehicles', { items: [{ model: 'adder' }] })).status, 200);
  assert.deepEqual([(await us('POST', '/api/users', { name: 'Nina', role: 'pm' })).status, (await us('POST', '/api/users', { name: 'Chef', role: 'admin', password: 'motdepasse' })).status], [200, 403]);
  // Seul le super admin touche au compte Sinners quand il est admin.
  const id = (await admin('GET', '/api/users')).body.find((u) => u.name === 'Sinners').id;
  for (const b of [{ password: 'nouveau-mdp' }, { active: false }, { role: 'pm' }]) assert.equal((await max('PATCH', `/api/users/${id}`, b)).status, 403);
  assert.equal((await max('DELETE', `/api/users/${id}`)).status, 403);
});

test('compte Sinners : ne change pas son mot de passe, le super admin si', async (t) => {
  const { app, admin, login, client } = await boot(t), lea = await login('Lea');
  await admin('POST', '/api/users', { name: 'Sinners', role: 'admin', password: 'motdepasse' });
  const us = await login('Sinners'), id = (await us('GET', '/api/me')).body.id;
  assert.equal((await us('POST', '/api/password', { current: 'motdepasse', next: 'nouveau-mdp' })).status, 403);
  assert.equal((await us('POST', '/api/password-link', { current: 'motdepasse' })).status, 403);
  assert.equal((await us('PATCH', `/api/users/${id}`, { password: 'nouveau-mdp' })).status, 403);
  // Un lien créé avant cette règle ne sert plus.
  const { token } = (await lea('POST', '/api/password-link', { current: 'motdepasse' })).body;
  app.db.exec(`UPDATE links SET user_id = ${id}`);
  assert.equal((await client()('POST', '/api/password-reset', { token, password: 'nouveau-mdp' })).status, 403);
  await login('Sinners');
  assert.equal((await admin('PATCH', `/api/users/${id}`, { password: 'nouveau-mdp' })).status, 200);
  assert.equal((await us('GET', '/api/me')).status, 401); await login('Sinners', 'nouveau-mdp');
});

test('liste fermée : plus rien à trouver pour les PM, le reste continue', async (t) => {
  const { app, admin, login, list } = await boot(t), lea = await login('Lea');
  for (const [name, role] of [['Sinners', 'pm'], ['Chef', 'admin']]) await admin('POST', '/api/users', { name, role, password: 'motdepasse' });
  const [sinners, chef] = [await login('Sinners'), await login('Chef')];
  const [a, b, c] = (await admin('POST', '/api/vehicles', { items: [{ model: 'adder' }, { model: 'sultan' }, { model: 't20' }] })).body.ids;
  await app.photos.idle();
  await lea('POST', `/api/vehicles/${a}/found`);
  const ids = async (who) => (await list(who)).map((v) => v.id).sort();
  const photo = `/photos/${(await list()).find((v) => v.id === b).front}`;
  for (const who of [lea, chef]) assert.equal((await who('POST', '/api/list', { closed: true })).status, 403);
  assert.equal((await admin('POST', '/api/list', { closed: 1 })).status, 400);
  const { version } = (await lea('GET', '/api/vehicles')).body;
  assert.equal((await admin('POST', '/api/list', { closed: true })).status, 200);
  const seen = (await lea('GET', `/api/vehicles?v=${version}`)).body;
  assert.deepEqual([seen.closed, seen.vehicles.map((v) => v.id)], [true, []]);
  assert.equal((await lea('POST', `/api/vehicles/${b}/found`)).status, 409);
  assert.equal((await lea('GET', photo)).status, 404);
  for (const who of [admin, chef, sinners]) assert.deepEqual(await ids(who), [a, b, c]);
  assert.equal((await sinners('POST', `/api/vehicles/${c}/found`)).status, 200);
  assert.equal((await lea('POST', `/api/vehicles/${a}/lost`)).status, 200);
  assert.deepEqual(await ids(lea), []);
  assert.equal((await sinners('POST', '/api/list', { closed: false })).status, 200);
  assert.deepEqual(await ids(lea), [a, b]);
  assert.equal((await lea('POST', `/api/vehicles/${b}/found`)).status, 200);
});

test('historique : qui a changé quoi, pour le super admin seulement', async (t) => {
  const { admin, login, app } = await boot(t);
  for (const [name, role] of [['Max', 'admin'], ['Sinners', 'admin']]) await admin('POST', '/api/users', { name, role, password: 'motdepasse' });
  const [lea, max, us] = [await login('Lea'), await login('Max'), await login('Sinners')];
  const ok = async (c, m, p, b) => { const r = await c(m, p, b); assert.equal(r.status, 200, `${m} ${p}`); return r.body; };
  const get = async (q = '') => (await ok(admin, 'GET', `/api/history${q}`)).rows;
  const last = async () => { const r = (await get())[0]; return [r.who, r.action, r.subject, r.info]; };
  for (const c of [lea, max, us]) assert.equal((await c('GET', '/api/history')).status, 403);
  assert.deepEqual(await get(), []);

  await ok(admin, 'POST', '/api/stock/items', { name: 'Truc', units: [{ name: 'Pochons' }] });
  const { id: place } = await ok(admin, 'POST', '/api/stock/places', { name: 'Appart' });
  const unit = (await ok(admin, 'GET', '/api/stock')).items[0].units[0].id, move = `/api/stock/places/${place}/move`;
  await ok(max, 'POST', move, { cash: { op: 'set', n: 500 }, lines: [{ unit, op: 'add', n: 3 }, { unit, op: 'add', n: 2, reserve: true }] });
  assert.deepEqual(await last(), ['Max', 'move', 'Appart', { changes: [{ label: 'Argent', from: 0, to: 500, cash: true }, { label: 'Truc, Pochons', from: 0, to: 3 }, { label: 'Truc, Pochons (réserve)', from: 0, to: 2 }] }]);
  // Ni un mouvement refusé, ni un chiffre inchangé ne laissent de trace.
  assert.equal((await max('POST', move, { cash: { op: 'set', n: 9 }, lines: [{ unit, op: 'add', n: -9 }] })).status, 409);
  await ok(max, 'POST', move, { cash: { op: 'set', n: 500 } });
  assert.equal((await get()).length, 1);
  await ok(admin, 'DELETE', `/api/stock/places/${place}`);
  assert.deepEqual((await last())[3].changes.map((c) => [c.from, c.to]), [[500, 0], [3, 0], [2, 0]]);

  const [a, b] = (await ok(admin, 'POST', '/api/vehicles', { items: [{ model: 'adder' }, { model: 'sultan' }] })).ids;
  await ok(lea, 'POST', `/api/vehicles/${a}/found`); await ok(us, 'POST', `/api/vehicles/${a}/validate`); await ok(max, 'POST', `/api/vehicles/${a}/pay`);
  assert.equal((await max('POST', `/api/vehicles/${a}/pay`)).status, 409);
  await ok(max, 'DELETE', `/api/vehicles/${a}`);
  // Au nom de Sinners, mais c'est bien le compte connecté qui est noté.
  await ok(admin, 'POST', `/api/vehicles/${b}/found`); app.db.exec('UPDATE vehicles SET settle_at = 1'); app.settle();
  await ok(us, 'POST', `/api/vehicles/${b}/lost`);
  assert.deepEqual((await get('?area=vehicle')).reverse().map((r) => [r.who, r.action, r.info.finder, r.info.wasPaid]), [
    ['Lea', 'found', 'Lea', false], ['Sinners', 'validate', 'Lea', false], ['Max', 'pay', 'Lea', false], ['Max', 'delete', 'Lea', true],
    ['Boss', 'found', 'Sinners', false], [null, 'settle', 'Sinners', false], ['Sinners', 'lost', 'Sinners', true]]);

  const { id: debt } = await ok(max, 'POST', '/api/debts', { who: 'Ballas', owed: '50$' });
  await ok(admin, 'PATCH', `/api/debts/${debt}`, { who: 'Ballas', owed: '80$' });
  assert.deepEqual(await last(), ['Boss', 'edit', 'Ballas', { changes: [{ label: 'On leur doit', from: '50$', to: '80$' }] }]);
  await ok(max, 'POST', `/api/debts/${debt}/settle`); assert.deepEqual(await last(), ['Max', 'settle', 'Ballas', { owed: '80$', due: null }]);
  await ok(max, 'DELETE', `/api/debts/${debt}`); assert.equal((await last())[1], 'delete');

  for (let i = 0; i < 50; i++) app.db.prepare("INSERT INTO history (at, who, area, action, subject, info) VALUES (1, 'x', 'stock', 'move', 'y', '{}')").run();
  const page = await ok(admin, 'GET', '/api/history'), rest = await ok(admin, 'GET', `/api/history?before=${page.rows.at(-1).id}`);
  assert.deepEqual([page.rows.length, page.more, rest.rows.length, rest.more], [50, true, 13, false]);
  assert.equal((await admin('GET', '/api/history?area=autre')).status, 400);
});

test('versions : photos des modèles acceptés, téléchargées une seule fois', async (t) => {
  const { app, admin, login, list, fetched } = await boot(t);
  const ids = (await admin('POST', '/api/vehicles', { items: [{ model: 'zion' }, { model: 'buffalo' }, { model: 'buffalo4' }, { model: 'adder' }, { model: 'polbuffalo' }, { name: 'Moddée' }] })).body.ids;
  await app.photos.idle(); await app.photos.idleVersions();
  const by = Object.fromEntries((await list(await login('Lea'))).map((v) => [v.name, v.versions]));
  const names = (n) => by[n].map((o) => o.name);
  assert.deepEqual(names('Zion'), ['Zion Cabrio', 'Zion Classic']);
  assert.deepEqual(names('Buffalo'), ['Buffalo EVX', 'Buffalo S', 'Buffalo STX']);
  assert.deepEqual(names('Buffalo STX'), ['Buffalo', 'Buffalo EVX', 'Buffalo S']);
  for (const n of ['Adder', 'Buffalo Cruiser', 'Moddée']) assert.deepEqual(names(n), [], n);
  for (const o of by.Zion) assert.match(`${o.front} ${o.rear}`, /^[a-f0-9]{32}\.webp [a-f0-9]{32}\.webp$/);
  assert.equal(new Set(fetched).size, fetched.length);
  const before = fetched.length;
  app.photos.resume(); await app.photos.idle(); await app.photos.idleVersions();
  assert.equal(fetched.length, before);
  await admin('POST', `/api/vehicles/${ids[0]}/found`);
  assert.deepEqual((await list()).find((v) => v.name === 'Zion').versions, []);
});

test('mot de passe généré : le PM choisit le sien avant tout le reste, pas les admins ni Sinners', async (t) => {
  const { app, dir, admin, login, client } = await boot(t);
  assert.equal((await admin('POST', '/api/users', { name: 'Zoe', role: 'pm', password: 'motdepasse' })).status, 400);
  const made = (await admin('POST', '/api/users', { name: 'Zoe', role: 'pm' })).body.password;
  assert.match(made, /^[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}$/);
  const zoe = await login('Zoe', made), other = await login('Zoe', made);
  assert.equal((await zoe('GET', '/api/me')).body.mustChange, true);
  for (const [m, p] of [['GET', '/api/vehicles'], ['POST', '/api/vehicles/1/found'], ['POST', '/api/password'], ['POST', '/api/password-link'], ['GET', `/photos/${'a'.repeat(32)}.png`]]) assert.equal((await zoe(m, p)).status, 403, p);
  const choose = (c, next) => c('POST', '/api/first-password', { next });
  for (const bad of ['court', made]) assert.equal((await choose(zoe, bad)).status, 400);
  const ok = await choose(zoe, 'mon-vrai-mdp');
  assert.deepEqual([ok.status, ok.body.mustChange], [200, false]);
  assert.equal((await zoe('GET', '/api/vehicles')).status, 200);
  assert.equal((await choose(zoe, 'encore-un-autre')).status, 409);
  // L'autre session ouverte avec le mot de passe provisoire est coupée, et il ne marche plus.
  assert.equal((await other('GET', '/api/me')).status, 401);
  assert.equal((await client()('POST', '/api/login', { name: 'Zoe', password: made })).status, 401);
  // Réinitialisé par un admin : même passage obligé, qu'une désactivation n'efface pas.
  const id = (await zoe('GET', '/api/me')).body.id;
  assert.equal((await admin('PATCH', `/api/users/${id}`, { password: 'nouveau-mdp' })).status, 400);
  const again = (await admin('PATCH', `/api/users/${id}`, { reset: true })).body.password;
  assert.equal((await zoe('GET', '/api/me')).status, 401);
  for (const active of [false, true]) await admin('PATCH', `/api/users/${id}`, { active });
  assert.equal((await (await login('Zoe', again))('GET', '/api/vehicles')).status, 403);
  // Mot de passe choisi à la main, sans rien imposer.
  for (const [name, role] of [['Sinners', 'pm'], ['Max', 'admin']]) {
    assert.equal((await admin('POST', '/api/users', { name, role })).status, 400);
    assert.deepEqual((await admin('POST', '/api/users', { name, role, password: 'motdepasse' })).body, {});
    const c = await login(name), u = (await c('GET', '/api/me')).body;
    assert.deepEqual([u.mustChange, (await c('GET', '/api/vehicles')).status], [false, 200]);
    assert.equal((await admin('PATCH', `/api/users/${u.id}`, { reset: true })).status, 400);
  }
  // Une base d'avant : les PM déjà là gardent leur mot de passe.
  app.db.exec('ALTER TABLE users DROP COLUMN must_change');
  const db = openDb(dir); assert.equal(db.prepare('SELECT SUM(must_change) AS n FROM users').get().n, 0); db.close();
});

test('6h de Paris, hiver, été et jours de changement d’heure', () => {
  for (const [now, due] of [
    ['2027-01-02T04:59:59Z', '2027-01-01T05:00:00Z'], ['2027-01-02T05:00:00Z', '2027-01-02T05:00:00Z'], ['2027-01-01T23:30:00Z', '2027-01-01T05:00:00Z'],
    ['2027-07-01T03:59:59Z', '2027-06-30T04:00:00Z'], ['2027-07-01T04:00:00Z', '2027-07-01T04:00:00Z'],
    ['2027-03-28T04:30:00Z', '2027-03-28T04:00:00Z'], ['2027-03-28T03:30:00Z', '2027-03-27T05:00:00Z'],
    ['2027-10-31T04:30:00Z', '2027-10-30T04:00:00Z'], ['2027-10-31T05:00:00Z', '2027-10-31T05:00:00Z'],
  ]) assert.equal(new Date(lastMorning(Date.parse(now))).toISOString(), new Date(due).toISOString(), now);
});

test('chaque matin : seuls les véhicules à trouver partent, une seule fois', async (t) => {
  const { app, dir, admin, login, list } = await boot(t);
  const lea = await login('Lea'), DAY = 86_400_000;
  const add = async (model) => (await admin('POST', '/api/vehicles', { items: [{ model }] })).body.ids[0];
  const [todo, found, owed, paid] = [await add('adder'), await add('zentorno'), await add('bison'), await add('asbo')];
  for (const id of [found, owed, paid]) await lea('POST', `/api/vehicles/${id}/found`);
  for (const id of [owed, paid]) await admin('POST', `/api/vehicles/${id}/validate`);
  await admin('POST', `/api/vehicles/${paid}/pay`);
  const ids = async () => (await list()).map((v) => v.id).sort((a, b) => a - b);
  // Mise en route : rien ne part avant le prochain matin.
  app.clearList(); assert.equal((await ids()).length, 4);
  const v = (await admin('GET', '/api/vehicles')).body.version;
  const morning = lastMorning(Date.now() + DAY);
  app.clearList(morning - 1); assert.equal((await ids()).length, 4);
  app.clearList(morning); assert.deepEqual(await ids(), [found, owed, paid]);
  assert.notEqual((await admin('GET', '/api/vehicles')).body.version, v);
  assert.equal((await lea('POST', `/api/vehicles/${todo}/found`)).status, 404);
  const logs = (await admin('GET', '/api/history?area=vehicle')).body.rows.filter((r) => r.action === 'clear');
  assert.deepEqual(logs.map((r) => [r.who, r.info.names]), [[null, ['Adder']]]);
  // Ajouté ou remis à trouver après 6h : reste jusqu'au lendemain.
  await admin('POST', `/api/vehicles/${found}/refuse`);
  app.clearList(morning + 60_000); assert.deepEqual(await ids(), [found, owed, paid]);
  // Site arrêté à 6h : rattrapé au démarrage.
  app.db.prepare("UPDATE settings SET value = ? WHERE key = 'cleared_at'").run(lastMorning(Date.now()) - DAY);
  app.db.prepare('UPDATE vehicles SET created_at = ?').run(Date.now() - 2 * DAY);
  const again = await createApp({ dir, secure: false, photos: { live: async () => ({ front: null, rear: null }) } });
  t.after(() => { again.close(); again.db.close(); });
  assert.deepEqual(await ids(), [owed, paid]);
});
