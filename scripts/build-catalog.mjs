// Construit data/catalog.json : modèles GTA V + adresses des photos avant/arrière.
// Usage : node scripts/build-catalog.mjs
import { writeFileSync } from 'node:fs';
import { pickPhotos, wikiImages, wikiUrls, firstOnline } from '../src/wiki.js';

const get = async (u) => (await fetch(u, { headers: { 'User-Agent': 'SinnersVehicules/1.0' } }));
const dump = await (await get('https://raw.githubusercontent.com/DurtyFree/gta-v-data-dumps/master/vehicles.json')).json();
const html = await (await get('https://docs.fivem.net/docs/game-references/vehicle-references/vehicle-models/')).text();

const map = new Map();
for (const v of dump) {
  const name = v.DisplayName?.English;
  map.set(v.Name.toLowerCase(), {
    m: v.Name.toLowerCase(),
    n: name && name !== 'NULL' ? name : v.Name,
    b: v.ManufacturerDisplayName?.English?.replace(/^NULL$/, '') || '',
    c: v.Class,
  });
}
const re = /<img src="([^"]+)" alt="[^"]*">[\s\S]*?Display Name:<\/strong> ([^<]*)<[\s\S]*?Model Name:<\/strong> ([^<]*)</g;
let docs = 0, added = 0;
for (const [, img, name, model] of html.split('__NEXT_DATA__')[0].matchAll(re)) {
  const m = model.trim().toLowerCase();
  docs++;
  if (!map.has(m)) { map.set(m, { m, n: name.trim() || m, b: '', c: '' }); added++; }
  map.get(m).d = img;
}
const list = [...map.values()];
console.log({ dump: dump.length, docs, added, total: list.length });

let todo = list.filter((v) => v.c !== 'RAIL');
for (const suffix of ['', ' (HD Universe)', ' (car)']) {
  const res = await wikiImages([...new Set(todo.map((v) => v.n + suffix))]);
  const picks = new Map(todo.map((v) => [v, pickPhotos(res.get(v.n + suffix) || [], v.n, v.m)]));
  const files = [...picks.values()].flatMap((p) => [...p.front, ...p.rear]);
  const urls = await wikiUrls(files);
  for (const [v, p] of picks) {
    const f = firstOnline(p.front, urls), r = firstOnline(p.rear, urls);
    if (f) v.f = f;
    if (r) v.r = r;
  }
  todo = todo.filter((v) => !v.f && !v.r);
}
// Deux modèles différents, même photo avant : la doc FiveM est plus précise pour la variante.
const seen = new Set();
for (const v of list) {
  if (!v.f || v.m.startsWith('drift')) continue;
  if (seen.has(v.f) && v.d) delete v.f;
  else seen.add(v.f);
}
list.sort((a, b) => a.n.localeCompare(b.n));
writeFileSync(new URL('../data/catalog.json', import.meta.url), '[\n' + list.map((v) => JSON.stringify(v)).join(',\n') + '\n]\n');
console.log({ avant: list.filter((v) => v.f || v.d).length, arriere: list.filter((v) => v.r).length, rien: list.filter((v) => !v.f && !v.d).map((v) => v.m).join(' ') });
console.log('sans arrière:', list.filter((v) => !v.r).map((v) => v.m + '=' + v.n).join(', '));
