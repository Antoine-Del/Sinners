import { randomBytes, randomInt, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const OPT = { N: 16384, r: 8, p: 5 };
const DAY = 86400_000;
const SESSION = 30 * DAY;

export async function hashPassword(pw) {
  const salt = randomBytes(16);
  return `${salt.toString('base64')}:${(await derive(pw, salt, 32, OPT)).toString('base64')}`;
}
export async function checkPassword(pw, stored) {
  const [salt, hash] = stored.split(':').map((s) => Buffer.from(s, 'base64'));
  return timingSafeEqual(await derive(pw, salt, 32, OPT), hash);
}
// Sans les caractères qui se confondent (0 et o, 1, i et l), pour être recopié sans erreur.
const CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
/** Mot de passe provisoire, du type « k7mp-x3qd ». */
export const generatePassword = () => Array.from({ length: 9 }, (_, i) => (i === 4 ? '-' : CHARS[randomInt(CHARS.length)])).join('');
// Même coût de calcul quand le compte n'existe pas.
const decoy = hashPassword(randomBytes(12).toString('hex'));
export const fakeCheck = async (pw) => { await checkPassword(pw, await decoy); return false; };

const digest = (t) => createHash('sha256').update(t).digest('hex');

export function sessions(db) {
  const ins = db.prepare('INSERT INTO sessions VALUES (?,?,?)');
  const get = db.prepare(`SELECT u.id, u.name, u.role, u.super, u.must_change FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND s.expires_at > ? AND u.active = 1`);
  return {
    maxAge: SESSION / 1000,
    create(userId) {
      const token = randomBytes(32).toString('base64url');
      db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
      ins.run(digest(token), userId, Date.now() + SESSION);
      return token;
    },
    user: (token) => (token ? get.get(digest(token), Date.now()) : undefined),
    drop: (token) => token && db.prepare('DELETE FROM sessions WHERE token = ?').run(digest(token)),
    dropUser: (id, except) => db.prepare('DELETE FROM sessions WHERE user_id = ? AND token <> ?').run(id, except ? digest(except) : ''),
  };
}

/** Lien à usage unique pour choisir un nouveau mot de passe. Seule l'empreinte est gardée. */
export function resetLinks(db, ttl = 60 * 60_000) {
  return {
    create(userId) {
      const token = randomBytes(32).toString('base64url');
      db.prepare('DELETE FROM links WHERE user_id = ? OR expires_at < ?').run(userId, Date.now());
      db.prepare('INSERT INTO links VALUES (?,?,?)').run(digest(token), userId, Date.now() + ttl);
      return token;
    },
    user: (token) => db.prepare('SELECT u.id, u.name, u.role, u.super FROM links l JOIN users u ON u.id = l.user_id WHERE l.token = ? AND l.expires_at > ? AND u.active = 1').get(digest(token), Date.now()),
    // Un mot de passe changé annule le lien en attente.
    dropUser: (id) => db.prepare('DELETE FROM links WHERE user_id = ?').run(id),
    // Vrai une seule fois : c'est la suppression qui consomme le lien.
    use: (token) => db.prepare('DELETE FROM links WHERE token = ? AND expires_at > ?').run(digest(token), Date.now()).changes === 1,
  };
}

/** Freine les essais de mot de passe : `max` échecs par clé sur 15 minutes. */
export function limiter(max, windowMs = 15 * 60_000) {
  const hits = new Map();
  return {
    blocked(k) { const h = hits.get(k); if (h && h.until < Date.now()) hits.delete(k); return (hits.get(k)?.n || 0) >= max; },
    fail(k) {
      if (hits.size > 5000) for (const [x, h] of hits) if (h.until < Date.now()) hits.delete(x);
      const h = hits.get(k) || { n: 0, until: Date.now() + windowMs };
      h.n++; hits.set(k, h);
    },
    clear: (k) => hits.delete(k),
  };
}
