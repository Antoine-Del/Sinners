import { readFileSync } from 'node:fs';

const CLASSES = {
  COMPACT: 'Compacte', SEDAN: 'Berline', SUV: 'SUV', COUPE: 'Coupé', MUSCLE: 'Muscle', SPORT: 'Sportive', SPORTS: 'Sportive',
  SPORT_CLASSIC: 'Sportive classique', SUPER: 'Supersportive', MOTORCYCLE: 'Moto', OFF_ROAD: 'Tout-terrain', INDUSTRIAL: 'Industriel',
  UTILITY: 'Utilitaire', VAN: 'Van', CYCLE: 'Vélo', BOAT: 'Bateau', HELICOPTER: 'Hélicoptère', PLANE: 'Avion', SERVICE: 'Service',
  EMERGENCY: 'Urgence', MILITARY: 'Militaire', COMMERCIAL: 'Commercial', RAIL: 'Train', OPEN_WHEEL: 'Monoplace',
};
export const key = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');

// Noms affichés par le jeu en français quand ils diffèrent du catalogue.
const FRENCH = { scrap: 'Camion de ferrailleur' };

export const catalog = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8')).map((v) => ({
  ...v, kn: key(v.n), kb: key(v.b + v.n), kf: FRENCH[v.m] ? key(FRENCH[v.m]) : '', cls: CLASSES[v.c] || '',
}));
const byModel = new Map(catalog.map((v) => [v.m, v]));
export const model = (m) => byModel.get(m);
export const pub = (v) => ({ model: v.m, name: v.n, brand: v.b, cls: v.cls });

/** Autres versions acceptées en jeu à la place d'un véhicule : même marque, même début de nom (« Buffalo » et « Buffalo STX »). Sans les véhicules de police. */
const words = (v) => v.n.toLowerCase().split(/\s+/);
const extendsName = (long, short) => long.b === short.b && words(short).every((w, i) => w === words(long)[i]);
const root = (v) => catalog.reduce((r, o) => (words(o).length < words(r).length && extendsName(v, o) ? o : r), v);
const families = new Map();
for (const v of catalog) {
  if (v.c === 'EMERGENCY') { v.versions = []; continue; }
  const k = `${v.b}|${root(v).kn}`;
  if (!families.has(k)) families.set(k, []);
  families.get(k).push(v);
}
for (const list of families.values()) {
  // Un même nom peut couvrir plusieurs modèles : un seul est montré, de préférence pas celui de drift.
  const byName = new Map();
  for (const v of list) if (!byName.has(v.n) || byName.get(v.n).m.startsWith('drift')) byName.set(v.n, v);
  const all = [...byName.values()].sort((a, b) => a.n.localeCompare(b.n));
  for (const v of list) v.versions = all.filter((o) => o.n !== v.n);
}

function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] !== b[j - 1]));
    if (Math.min(...cur) > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Score : 0 = exact, plus grand = moins proche, null = sans rapport. */
function score(v, q) {
  if (v.kn === q) return 0;
  if (v.m === q || v.kf === q) return 0.5;
  if (v.kb === q) return 1;
  if (v.kn.startsWith(q) || v.kf.startsWith(q)) return 2;
  if (v.m.startsWith(q)) return 3;
  if (q.length >= 2 && (v.kn.includes(q) || v.kb.includes(q))) return 4;
  if (q.length >= 5) {
    const max = q.length >= 8 ? 2 : 1;
    const d = Math.min(distance(q, v.kn, max), distance(q, v.m, max), distance(q, v.kf, max));
    if (d <= max) return 5 + d;
  }
  return null;
}

const rank = (q) => catalog
  .map((v) => ({ v, s: score(v, q) }))
  .filter((x) => x.s !== null)
  .sort((a, b) => a.s - b.s
    || a.v.m.startsWith('drift') - b.v.m.startsWith('drift')
    || a.v.kn.length - b.v.kn.length
    || a.v.m.length - b.v.m.length || a.v.m.localeCompare(b.v.m));

export function search(text, limit = 8) {
  const q = key(text);
  return q ? rank(q).slice(0, limit).map((x) => x.v) : [];
}

const sameName = (text) => { const q = key(text); return catalog.some((v) => v.kn === q || v.kb === q); };
const exact = (text) => { const q = key(text); const r = q && rank(q)[0]; return r && r.s <= 1 ? r.v : null; };

/** Nom du véhicule dans une ligne collée. Une quantité (« 2x Sultan », « Adder x3 ») est retirée : une ligne vaut un véhicule. */
export function parseLine(line) {
  const text = line.trim().replace(/^[-–—•*·>]+\s*/, '').replace(/^\d{1,3}[.)]\s+/, '').trim();
  if (!text) return null;
  const got = (name, n) => (+n > 0 ? name.trim() : text);
  // Quantité écrite sans ambiguïté.
  let m = /^x?(\d{1,3})\s*[x×*]\s*(.+)$/i.exec(text) || /^x(\d{1,3})\s+(.+)$/i.exec(text);
  if (m && !sameName(text)) return got(m[2], m[1]);
  m = /^(.+?)(?:\s*\(\s*[x×]?\s*(\d{1,3})\s*\)|\s*[:=]\s*(\d{1,3})|\s*[×*]\s*(\d{1,3})|\s+x\s*(\d{1,3})|\s+(\d{1,3})\s*[x×])$/i.exec(text);
  if (m) return got(m[1], m[2] || m[3] || m[4] || m[5] || m[6]);
  // « 811 », « 190z » ou « Bati 801 » sont des noms : ils passent avant une quantité devinée.
  if (sameName(text)) return text;
  m = /^(\d{1,3})\s+(.+)$/.exec(text);
  if (m) return got(m[2], m[1]);
  m = /^(.+?)\s+(?:[-–]\s*)?(\d{1,3})$/.exec(text);
  if (m && exact(m[1])) return got(m[1], m[2]);
  return text;
}

/** Message du jeu : « J'ai besoin de : Asbo, Camion de / ferrailleur, Reaper. ». Les retours à la ligne y coupent les noms. */
const INTRO = /besoin\s+de\s*:/i;
const unwrap = (s) => s.replace(/-[ \t]*\n\s*/g, '-').replace(/\s*\n\s*/g, ' ');
function gameList(text, capture) {
  if (INTRO.test(text)) {
    return text.split(new RegExp(INTRO, 'gi')).slice(1).map((s) => {
      // La liste finit au point, sinon au premier paragraphe : le reste de la capture n'en fait pas partie.
      const end = /\.[ \t]*(?:\n|$)/.exec(s) || /\S[ \t]*\n[ \t]*\n/.exec(s);
      return unwrap(end ? s.slice(0, end.index + 1).replace(/\.$/, '') : s.trim());
    }).join('\n');
  }
  return capture && (text.match(/,/g) || []).length > 1 ? unwrap(text.trim()) : text;
}

export function matchList(text, { capture = false } = {}) {
  const out = [];
  for (const line of gameList(text, capture).split(/[\n,;]+/)) {
    const p = parseLine(line);
    if (!p || out.length >= 200 || (capture && key(p).length < 2)) continue;
    const name = p.slice(0, 80);
    const ranked = rank(key(name) || '?').slice(0, 6);
    const sure = ranked.length > 0 && ranked[0].s <= 1;
    out.push({ raw: name, sure, options: ranked.map((x) => pub(x.v)) });
  }
  return out;
}
