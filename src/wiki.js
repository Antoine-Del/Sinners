// Recherche des photos avant/arrière sur le wiki GTA (API MediaWiki publique).
const API = 'https://gta.fandom.com/api.php';
const UA = 'SinnersVehicules/1.0';

async function api(params) {
  const q = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', ...params });
  const r = await fetch(API, { method: 'POST', body: q, headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`wiki ${r.status}`);
  return r.json();
}

export const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/** titres demandés -> noms de fichiers présents sur la page (redirections suivies) */
export async function wikiImages(titles) {
  const out = new Map();
  for (const part of chunks(titles, 40)) {
    const alias = new Map(part.map((t) => [t, t]));
    const found = new Map();
    let cont = {};
    do {
      const j = await api({ titles: part.join('|'), prop: 'images', imlimit: 'max', redirects: '1', ...cont });
      for (const list of [j.query?.normalized, j.query?.redirects]) {
        for (const { from, to } of list || []) for (const [k, v] of alias) if (v === from) alias.set(k, to);
      }
      for (const p of j.query?.pages || []) {
        const l = found.get(p.title) || [];
        l.push(...(p.images || []).map((i) => i.title));
        found.set(p.title, l);
      }
      cont = j.continue;
    } while (cont);
    for (const [k, v] of alias) out.set(k, found.get(v) || []);
  }
  return out;
}

/** fichiers -> adresses directes */
export async function wikiUrls(files) {
  const out = new Map();
  for (const part of chunks([...new Set(files)], 50)) {
    const j = await api({ titles: part.join('|'), prop: 'imageinfo', iiprop: 'url' });
    const norm = new Map((j.query?.normalized || []).map((n) => [n.to, n.from]));
    for (const p of j.query?.pages || []) {
      const u = p.imageinfo?.[0]?.url;
      if (u) { out.set(p.title, u); if (norm.has(p.title)) out.set(norm.get(p.title), u); }
    }
  }
  return out;
}

export const scaled = (url, w = 800) => url.replace(/\/revision\/latest.*$/, `/revision/latest/scale-to-width-down/${w}`);

const key = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
const FRONT = [/^frontquarter\d?$/, /^front(quarter)?view$/, /^front$/];
const REAR = [/^rearquarter\d?$/, /^rear(quarter)?view$/, /^(rear|back)$/];

const VIEW = /^File:(.+?)[- ](?:GTAV|GTAO)[a-z]*[- ](.+)\.(?:png|jpe?g|webp)$/i;

/** Classe les vues avant et arrière d'une page, de la meilleure à la moins bonne. */
export function pickPhotos(files, name, model = '') {
  const want = key(name.replace(/\(.*?\)/g, ''));
  const mod = key(model);
  const rank = (views) => {
    const hits = [];
    for (const f of files) {
      const m = VIEW.exec(f);
      if (!m) continue;
      const parts = m[2].split('-');
      const i = views.findIndex((r) => r.test(key(parts[0])));
      if (i < 0) continue;
      const file = key(m[1]);
      const plain = parts.length === 1 || /^(nolivery|stock|none)/.test(key(parts[1]));
      hits.push({
        f, file,
        ok: file === mod || file.includes(want) || want.includes(file),
        s: 100 - i * 10 - (plain ? 0 : 15) + (file === mod ? 60 : file === want ? 40 : 0) - Math.abs(file.length - want.length),
      });
    }
    // Une page cite souvent d'autres modèles : le nom du fichier doit correspondre,
    // sauf si toutes les vues de la page montrent un seul et même véhicule.
    const one = new Set(hits.map((h) => h.file)).size === 1;
    return hits.filter((h) => h.ok || one).sort((a, b) => b.s - a.s).slice(0, 5).map((h) => h.f);
  };
  return { front: rank(FRONT), rear: rank(REAR) };
}

/** Première photo réellement en ligne (le wiki cite des fichiers jamais envoyés). */
export const firstOnline = (files, urls) => { const f = files.find((x) => urls.has(x)); return f ? scaled(urls.get(f)) : null; };

/** Recherche en direct pour un nom absent du catalogue. */
export async function findOnWiki(name) {
  const titles = [name, `${name} (HD Universe)`, `${name} (car)`].filter((t) => !/[|#<>[\]{}]/.test(t));
  if (!titles.length) return { front: null, rear: null };
  const res = await wikiImages(titles);
  for (const t of titles) {
    const p = pickPhotos(res.get(t) || [], name);
    if (!p.front.length && !p.rear.length) continue;
    const urls = await wikiUrls([...p.front, ...p.rear]);
    const r = { front: firstOnline(p.front, urls), rear: firstOnline(p.rear, urls) };
    if (r.front || r.rear) return r;
  }
  return { front: null, rear: null };
}
