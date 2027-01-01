import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import sharp from 'sharp';
import { findOnWiki } from './wiki.js';
import { model } from './catalog.js';

// Serveur limité à 512 Mo : une image à la fois, sans cache.
sharp.cache(false); sharp.concurrency(1);

export const MAX_BYTES = 8 * 1024 * 1024;
const UA = 'SinnersVehicules/1.0';
export const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif' };
export class PhotoError extends Error {}

/** Le type vient du contenu, jamais de l'extension ni de l'en-tête. */
export function sniff(b) {
  if (b.length < 16) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.readUInt32BE(0) === 0x89504e47) return 'png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (b.toString('latin1', 0, 4) === 'GIF8') return 'gif';
  if (b.toString('latin1', 4, 12) === 'ftypavif') return 'avif';
  return null;
}

const blocked = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) blocked.addSubnet(a, p, 'ipv4');
// IPv6 : seules les adresses publiques 2000::/3 passent, hors 6to4, Teredo et NAT64.
const v6ok = new net.BlockList(); v6ok.addSubnet('2000::', 3, 'ipv6');
const v6no = new net.BlockList(); v6no.addSubnet('2002::', 16, 'ipv6'); v6no.addSubnet('2001::', 23, 'ipv6');
export const isPublic = (ip) => (net.isIPv4(ip) ? !blocked.check(ip) : v6ok.check(ip, 'ipv6') && !v6no.check(ip, 'ipv6'));

const guardedLookup = (host, opts, cb) => dns.lookup(host, { ...opts, all: true }, (err, list) => {
  if (err) return cb(err);
  if (!list.every((a) => isPublic(a.address))) return cb(new PhotoError('Cette adresse n’est pas accessible.'));
  return opts.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
});

/** Télécharge un lien donné par un admin, sans jamais atteindre le réseau interne du serveur. */
export function fetchLink(link, { allowPrivate = false, hops = 4 } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(link); } catch { return reject(new PhotoError('Ce lien n’est pas valide.')); }
    if (!/^https?:$/.test(u.protocol)) return reject(new PhotoError('Le lien doit commencer par https://'));
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (!allowPrivate && net.isIP(host) && !isPublic(host)) return reject(new PhotoError('Cette adresse n’est pas accessible.'));
    const req = (u.protocol === 'https:' ? https : http).get(u, {
      headers: { 'User-Agent': UA, Accept: 'image/*' }, agent: false, signal: AbortSignal.timeout(20000),
      ...(allowPrivate ? {} : { lookup: guardedLookup }),
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.destroy();
        if (!hops) return reject(new PhotoError('Trop de redirections sur ce lien.'));
        let next; try { next = new URL(res.headers.location, u).href; } catch { return reject(new PhotoError('Ce lien n’est pas valide.')); }
        return resolve(fetchLink(next, { allowPrivate, hops: hops - 1 }));
      }
      if (res.statusCode !== 200) { res.destroy(); return reject(new PhotoError(`Le site a refusé l’image (code ${res.statusCode}).`)); }
      const parts = []; let size = 0;
      res.on('data', (c) => { size += c.length; if (size > MAX_BYTES) { res.destroy(); reject(new PhotoError('Image trop lourde (8 Mo maximum).')); } else parts.push(c); });
      res.on('end', () => resolve(Buffer.concat(parts)));
      res.on('error', reject);
    });
    req.on('error', (e) => reject(e instanceof PhotoError ? e : new PhotoError('Impossible de télécharger ce lien.')));
  });
}

async function fetchSource(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) { await r.body?.cancel(); const e = new Error(`photo ${r.status}`); e.gone = r.status === 404 || r.status === 410; throw e; }
  if (+r.headers.get('content-length') > MAX_BYTES) { await r.body?.cancel(); throw new Error('photo trop lourde'); }
  return Buffer.from(await r.arrayBuffer());
}

export function photoStore(db, dir, { onChange = () => {}, source = fetchSource, live = findOnWiki, allowPrivate = false } = {}) {
  const root = join(dir, 'photos');
  const flying = new Map();
  const known = db.prepare('SELECT file FROM downloads WHERE url = ?');

  async function save(buf) {
    const ext = sniff(buf);
    if (!ext) throw new PhotoError('Ce n’est pas une image lisible (JPG, PNG, WebP, GIF ou AVIF).');
    // Toutes les photos sont réduites en WebP : environ dix fois plus légères sur téléphone.
    let out;
    try { out = await sharp(buf, { limitInputPixels: 50e6 }).rotate().resize({ width: 1000, height: 1000, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer(); }
    catch { throw new PhotoError('Cette image est illisible ou trop grande.'); }
    const file = `${createHash('sha256').update(out).digest('hex').slice(0, 32)}.webp`;
    const path = join(root, file);
    if (!existsSync(path)) { await writeFile(`${path}.tmp`, out); await rename(`${path}.tmp`, path); }
    return file;
  }

  /** Une adresse n'est téléchargée qu'une fois, même demandée plusieurs fois en même temps. */
  function once(url) {
    const row = known.get(url);
    if (row && existsSync(join(root, row.file))) return Promise.resolve(row.file);
    if (!flying.has(url)) {
      flying.set(url, (async () => {
        const file = await save(await source(url));
        db.prepare('INSERT OR REPLACE INTO downloads VALUES (?,?)').run(url, file);
        return file;
      })().finally(() => flying.delete(url)));
    }
    return flying.get(url);
  }

  /** Première photo qui répond. `retry` signale une panne passagère. */
  async function first(urls) {
    let retry = false;
    for (const u of urls.filter(Boolean)) {
      try { return { file: await once(u), retry }; } catch (e) { if (!e.gone && !(e instanceof PhotoError)) retry = true; }
    }
    return { file: null, retry };
  }

  const thumb = async (m) => { const v = model(m); return v ? (await first([v.f, v.d])).file : null; };

  async function fill(id) {
    const v = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(id);
    if (!v || v.photos === 'done') return;
    let front = [], rear = [], retry = false;
    const c = v.model && model(v.model);
    if (c) { front = [c.f, c.d]; rear = [c.r]; } else {
      try { const w = await live(v.name); front = [w.front]; rear = [w.rear]; } catch { retry = true; }
    }
    const f = v.front ? {} : await first(front);
    const r = v.rear ? {} : await first(rear);
    retry ||= (!v.front && !f.file && f.retry) || (!v.rear && !r.file && r.retry);
    // Le véhicule a pu être modifié pendant le téléchargement : on ne remplace jamais une photo déjà posée.
    db.prepare(`UPDATE vehicles SET front = COALESCE(front, ?), rear = COALESCE(rear, ?), tries = tries + 1,
      photos = CASE WHEN ? AND tries < 8 THEN 'pending' ELSE 'done' END WHERE id = ? AND name = ? AND model IS ?`)
      .run(f.file ?? null, r.file ?? null, retry ? 1 : 0, id, v.name, v.model);
    onChange();
  }

  const have = (urls) => { for (const u of urls) { const f = u && known.get(u)?.file; if (f) return f; } return null; };
  /** Versions acceptées à la place d'un modèle, avec leurs photos. Une version n'est montrée qu'une fois ses photos cherchées. */
  const searched = new Set();
  const versions = (c) => c.versions.map((o) => ({ m: o.m, name: o.n, front: have([o.f, o.d]), rear: have([o.r]) }))
    .filter((o) => searched.has(o.m) || (o.front && o.rear)).map(({ m, ...o }) => o);
  let later = Promise.resolve();
  /** Cherche ces photos en arrière-plan, après celles des véhicules demandés. */
  function queueVersions(m) {
    const todo = (model(m)?.versions || []).filter((o) => !searched.has(o.m));
    if (!todo.length) return;
    later = later.then(async () => {
      let news = false;
      for (const o of todo) {
        if (searched.has(o.m)) continue;
        await chain;
        const f = await first([o.f, o.d]), r = await first([o.r]);
        // Après une panne passagère, la recherche reprend au prochain passage.
        if (!f.retry && !r.retry) searched.add(o.m);
        news = true;
      }
      if (news) onChange();
    }).catch((e) => console.error('versions', m, e.message));
  }

  let chain = Promise.resolve();
  const queue = (id) => { chain = chain.then(() => fill(id)).catch((e) => console.error('photo', id, e.message)); return chain; };
  const resume = () => {
    for (const { id } of db.prepare("SELECT id FROM vehicles WHERE photos = 'pending'").all()) queue(id);
    for (const { model: m } of db.prepare("SELECT DISTINCT model FROM vehicles WHERE status = 'todo' AND model IS NOT NULL").all()) queueVersions(m);
  };

  return { root, save, thumb, queue, queueVersions, versions, resume, idle: () => chain, idleVersions: () => later, link: async (url) => save(await fetchLink(url, { allowPrivate })) };
}
