// Photos avant/arrière du wiki GTA indépendant (gta.wiki).
// On lit la page publique du véhicule : l'API est fermée aux robots par leur robots.txt.
const SITE = 'https://gta.wiki';
const UA = 'SinnersVehicules/1.0';

/** Adresse de la photo en 800 px, à partir de son nom de fichier. */
export const photoUrl = (file) => { const f = encodeURIComponent(file.replace(/ /g, '_')); return `${SITE}/images/thumb/${f}/800px-${f}`; };

/** Fichiers réellement affichés sur la page d'un véhicule (liste vide si la page n'existe pas). */
export async function pageFiles(title) {
  const r = await fetch(`${SITE}/w/${encodeURIComponent(title.replace(/ /g, '_'))}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
  if (r.status === 404) { await r.body?.cancel(); return []; }
  if (!r.ok) { await r.body?.cancel(); throw new Error(`wiki ${r.status}`); }
  const html = await r.text();
  const names = [...html.matchAll(/\/images\/(?:thumb\/)?([^"/?\s]+\.(?:png|jpe?g|webp))/gi)].map((m) => { try { return decodeURIComponent(m[1].replace(/&amp;/g, '&')).replace(/_/g, ' '); } catch { return ''; } });
  return [...new Set(names)].filter((n) => n && !/^\d+px-/.test(n));
}

const key = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
const FRONT = [/^frontquarter\d?$/, /^front(quarter)?view$/, /^front$/];
const REAR = [/^rearquarter\d?$/, /^rear(quarter)?view$/, /^(rear|back)$/];
const VIEW = /^(.+?)[- ](?:GTAV|GTAO)[a-z]*[- ](.+)\.(?:png|jpe?g|webp)$/i;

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
    return hits.filter((h) => h.ok || one).sort((a, b) => b.s - a.s).map((h) => h.f);
  };
  return { front: rank(FRONT)[0] || null, rear: rank(REAR)[0] || null };
}

/** Recherche les vues d'un véhicule par son nom. */
export async function findOnWiki(name, model) {
  if (/[|#<>[\]{}]/.test(name)) return { front: null, rear: null };
  for (const title of [name, `${name} (HD Universe)`, `${name} (car)`]) {
    const p = pickPhotos(await pageFiles(title), name, model);
    if (p.front || p.rear) return { front: p.front && photoUrl(p.front), rear: p.rear && photoUrl(p.rear) };
  }
  return { front: null, rear: null };
}
