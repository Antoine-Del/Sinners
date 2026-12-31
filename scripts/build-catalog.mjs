// Ajoute au catalogue les nouveaux véhicules GTA V et leurs photos avant/arrière.
// Usage : node scripts/build-catalog.mjs (les entrées existantes et complètes ne sont pas relues)
import { readFileSync, writeFileSync } from 'node:fs';
import { findOnWiki } from '../src/wiki.js';

const FILE = new URL('../data/catalog.json', import.meta.url);
const get = (u) => fetch(u, { headers: { 'User-Agent': 'SinnersVehicules/1.0' } });
const map = new Map(JSON.parse(readFileSync(FILE, 'utf8')).map((v) => [v.m, v]));
const dump = await (await get('https://raw.githubusercontent.com/DurtyFree/gta-v-data-dumps/master/vehicles.json')).json();
const html = await (await get('https://docs.fivem.net/docs/game-references/vehicle-references/vehicle-models/')).text();

for (const v of dump) {
  const m = v.Name.toLowerCase(), n = v.DisplayName?.English;
  if (!map.has(m)) map.set(m, { m, n: n && n !== 'NULL' ? n : v.Name, b: v.ManufacturerDisplayName?.English?.replace(/^NULL$/, '') || '', c: v.Class });
}
const re = /<img src="([^"]+)" alt="[^"]*">[\s\S]*?Display Name:<\/strong> ([^<]*)<[\s\S]*?Model Name:<\/strong> ([^<]*)</g;
for (const [, img, name, model] of html.split('__NEXT_DATA__')[0].matchAll(re)) {
  const m = model.trim().toLowerCase();
  if (!map.has(m)) map.set(m, { m, n: name.trim() || m, b: '', c: '' });
  map.get(m).d = img;
}
const list = [...map.values()];
for (const v of list.filter((x) => x.c !== 'RAIL' && !x.r)) {
  try {
    const p = await findOnWiki(v.n, v.m);
    if (p.rear) v.r = p.rear;
    // Même photo avant qu'un autre modèle : celle de la doc FiveM est plus précise.
    if (p.front && !v.f && !(v.d && list.some((o) => o.f === p.front))) v.f = p.front;
  } catch (e) { console.warn(v.n, e.message); }
}
list.sort((a, b) => a.n.localeCompare(b.n));
writeFileSync(FILE, `[\n${list.map((v) => JSON.stringify(v)).join(',\n')}\n]\n`);
console.log({ total: list.length, avant: list.filter((v) => v.f || v.d).length, arriere: list.filter((v) => v.r).length });
