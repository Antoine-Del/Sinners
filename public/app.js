import * as fx from './fx.js';
import { stockPages } from './stock.js';
import { debtPages } from './debts.js';
import { notePages } from './notes.js';
import { historyPage } from './history.js';
const $app = document.getElementById('app');
const $toast = document.getElementById('toast');
let me = null, vehicles = null, closed = false, version = 0, tab = 'todo', query = '', timer = 0;
// « Vue Petite Main » : un admin voit le site comme un PM, jusqu'à ce qu'il revienne.
let cards = new Map();
let asPm = sessionStorage.getItem('vue-pm') === '1';
const isAdmin = () => me.role === 'admin' && !asPm;
// me.house : le compte du groupe, si ce qu'on trouve va à son nom et passe en payé tout seul (v.settleAt).
const mine = (v) => v.userId === me.id || (!!me.house && v.userId === me.house);
// Passer en « Reçu » les trouvailles des autres : compte Sinners et super admin, hors « Vue Petite Main ».
const receives = () => me.receives && !asPm;
// Liste fermée : un PM n'a plus rien à trouver (le serveur ne lui envoie plus ces véhicules), « Vue Petite Main » fait pareil.
const shut = () => closed && listOnly();
// Un PM n'a que la liste à trouver, et « Vue Petite Main » aussi. Le compte Sinners garde le suivi.
const listOnly = () => !isAdmin() && !receives();
// Le compte Sinners n'a ni Compteur, ni Comptes, ni Réglages, ni « Vue Petite Main », ni changement de mot de passe : il crée seulement des comptes PM.
const isGroup = () => me.house === me.id && !me.super;
const isBoss = () => isAdmin() && !!me.super;
function setView(pm) { asPm = pm; sessionStorage.setItem('vue-pm', pm ? '1' : ''); cards = new Map(); if (ADMIN_PAGES.includes(location.hash.slice(1))) history.replaceState(null, '', '#vehicules'); tab = 'todo'; render(); toast(pm ? 'Tu vois le site comme une petite main. Pour revenir, touche la roue.' : 'Retour à la vue admin.'); }

// ---------- outils ----------
/** h('div.classe', {attributs}, enfants) : le texte passe toujours par textContent. */
function h(tag, props, ...kids) {
  if (props instanceof Node || typeof props !== 'object' || props === null || Array.isArray(props)) { kids.unshift(props); props = {}; }
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name);
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && !k.includes('-') && !['list', 'role', 'form'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter((k) => k !== null && k !== undefined && k !== false));
  return el;
}
function icon(id, cls = 'i') {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  s.setAttribute('class', cls); s.setAttribute('aria-hidden', 'true'); u.setAttribute('href', id.includes('-') ? `#${id}` : `#i-${id}`); s.append(u);
  return s;
}
const plural = (n, s) => `${n} ${s}${n > 1 ? 's' : ''}`;
const fold = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

async function api(method, path, body) {
  const image = body instanceof Blob;
  let r;
  try {
    r = await fetch(path, { method, headers: method === 'GET' ? {} : { 'Content-Type': image ? body.type : 'application/json' }, body: method === 'GET' ? undefined : image ? body : JSON.stringify(body || {}) });
  } catch { throw new Error('Pas de connexion. Vérifie ton réseau et réessaie.'); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && me) { me = null; vehicles = null; closeDialogs(); render(); }
  if (!r.ok) throw Object.assign(new Error(j.error || 'Erreur du serveur. Réessaie dans un instant.'), { status: r.status });
  return j;
}
function toast(msg, bad, undo) {
  // Au-dessus d'une fenêtre ouverte, le message doit être dans la même couche.
  (document.querySelector('dialog[open]') || document.body).append($toast);
  $toast.replaceChildren(msg, ...(undo ? [button('Annuler', '', undo)] : [])); $toast.className = bad ? 'on bad' : 'on';
  clearTimeout(toast.t); toast.t = setTimeout(() => { $toast.className = ''; }, undo ? 8000 : bad || msg.length > 50 ? 5000 : 2600);
}
/** Désactive le bouton pendant l'appel et affiche l'erreur si besoin. */
async function busy(btn, fn, errorEl) {
  if (btn.disabled) return;
  btn.disabled = true; if (errorEl) errorEl.textContent = '';
  try { return await fn(); } catch (e) { if (errorEl) errorEl.textContent = e.message; else toast(e.message, true); } finally { btn.disabled = false; }
}
const button = (label, cls, onclick, props = {}) => h(`button.btn${cls ? `.${cls}` : ''}`, { type: 'button', onclick, ...props }, label);
const closeDialogs = () => document.querySelectorAll('dialog').forEach((d) => d.close());
function dialog(title, cls = '') {
  const id = `d${Math.random().toString(36).slice(2)}`;
  const d = h(`dialog${cls}`, { 'aria-labelledby': id, onclick: (e) => { if (e.target === d && d.dataset.down && !d.dataset.keep) d.close(); }, onpointerdown: (e) => {
    const r = d.getBoundingClientRect();
    d.dataset.down = e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) ? '1' : '';
  }, onclose: () => { document.body.append($toast); d.remove(); } });
  d.append(h('header', h('h2', { id }, title), h('button.btn.quiet.icon', { type: 'button', 'aria-label': 'Fermer', onclick: () => d.close() }, icon('close'))));
  document.body.append(d); d.showModal();
  return d;
}
const field = (label, input, hint) => { input.id ||= `f${Math.random().toString(36).slice(2)}`; return h('div.field', h('label', { htmlFor: input.id }, label), input, hint && h('p.hint', hint)); };
const noPhoto = (msg) => h('div.none', icon('car'), msg && h('span', msg));

// ---------- marque ----------
const { skull, fullLogo } = fx;
const mark = () => [skull(), h('span.word', 'Sinners')];

// ---------- connexion ----------
function loginView() {
  const name = h('input', { autocomplete: 'username', autocapitalize: 'none', spellcheck: false, required: true });
  const pw = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const err = h('p.error', { role: 'alert' }), go = h('button.btn.main', { type: 'submit' }, 'Se connecter');
  const form = h('form', { onsubmit: (e) => { e.preventDefault(); busy(go, async () => {
    me = await api('POST', '/api/login', { name: name.value, password: pw.value }).catch((e) => { fx.refused(form); throw e; });
    await fx.enter(form);
    tab = 'todo'; query = ''; asPm = false; sessionStorage.removeItem('vue-pm'); location.hash = ''; render();
  }, err); } }, h('h1.brand', fullLogo()), field('Identifiant', name), field('Mot de passe', pw), err, go);
  $app.replaceChildren(h('main.login', form));
  fx.assemble(form);
}

/** Identifiant rappelé, nouveau mot de passe, et le bouton qui l'enregistre. */
function chooseFields(form, name, save) {
  const user = h('input', { type: 'text', value: name, autocomplete: 'username', readOnly: true, tabIndex: -1 });
  const pw = h('input', { type: 'password', autocomplete: 'new-password', minLength: 8, required: true });
  const see = h('button.btn.quiet', { type: 'button', onclick: () => { pw.type = pw.type === 'password' ? 'text' : 'password'; see.textContent = pw.type === 'password' ? 'Afficher le mot de passe' : 'Masquer le mot de passe'; } }, 'Afficher le mot de passe');
  const err = h('p.error', { role: 'alert' }), go = h('button.btn.main', { type: 'submit' }, 'Enregistrer et entrer');
  form.append(field('Identifiant', user), field('Nouveau mot de passe', pw, '8 caractères minimum.'), err, go, see);
  form.onsubmit = (e) => { e.preventDefault(); busy(go, async () => { await save(pw.value); toast('Mot de passe enregistré.'); }, err); };
}
/** Mot de passe généré par le site : rien d'autre n'est accessible avant d'avoir choisi le sien. */
function firstPasswordView() {
  const form = h('form', h('h1.brand', fullLogo()), h('p.muted.intro', 'Choisis ton mot de passe pour continuer.'));
  chooseFields(form, me.name, async (pw) => { me = await api('POST', '/api/first-password', { next: pw }); vehicles = null; render(); });
  document.title = 'Sinners';
  $app.replaceChildren(h('main.login', form)); fx.assemble(form);
}

/** Page ouverte par un lien à usage unique : on choisit son nouveau mot de passe et on entre. */
async function resetView(token) {
  const post = (body) => api('POST', '/api/password-reset', { token, ...body });
  const intro = h('p.muted.intro', 'Un instant…'), form = h('form', h('h1.brand', fullLogo()), intro);
  $app.replaceChildren(h('main.login', form)); fx.assemble(form);
  const home = () => { history.replaceState(null, '', '/'); render(); };
  try {
    const { name } = await post({});
    intro.remove();
    chooseFields(form, name, async (pw) => { me = await post({ password: pw }); vehicles = null; home(); });
  } catch (e) { intro.textContent = e.message; form.append(button('Aller à la connexion', 'main', home)); }
}

// ---------- recharger ----------
let build = null, checked = -Infinity;
async function currentBuild() {
  const r = await fetch('/version.json', { cache: 'no-store' });
  if (!r.ok) throw new Error('version');
  return (await r.json()).version;
}
/** Vérifie d'abord le réseau, pour ne pas remplacer le site par une page d'erreur. */
async function reload(btn) {
  btn.disabled = true;
  try { await currentBuild(); location.reload(); } catch { btn.disabled = false; toast('Pas de réseau. Réessaie dans un instant.', true); }
}
function showUpdate() {
  if (document.querySelector('.update')) return;
  const go = button('Recharger', 'main', () => reload(go));
  const pop = h('div.update', { role: 'status' }, h('span', h('b', 'Nouvelle version disponible'), h('small', 'Recharge pour en profiter.')), go);
  document.body.append(pop);
}
function sawBuild(v) { if (!v) return; build ??= v; if (v !== build) showUpdate(); }
async function checkBuild() {
  if (document.hidden || performance.now() - checked < 15_000) return;
  checked = performance.now();
  try { sawBuild(await currentBuild()); } catch { checked = -Infinity; }
}

// ---------- structure ----------
// Un PM n'a que la liste des véhicules. Le serveur refuse aussi les données de ces pages.
const ADMIN_PAGES = ['', 'stock', 'ardoise', 'notes', 'compteur', 'comptes', 'reglages', 'historique'];
const money = (n) => `${n.toLocaleString('fr-FR')} $`;
/** « 1 500 », « 1.500 $ » et « 1500 » donnent le même nombre. */
function whole(text) {
  const raw = text.replace(/[\s$]/g, ''), digits = /^\d{1,3}([.,]\d{3})+$/.test(raw) ? raw.replace(/[.,]/g, '') : raw;
  if (!/^\d+$/.test(digits)) throw new Error('Écris un nombre entier, en chiffres.');
  return +digits;
}
/** Bouton « Supprimer » qui demande une confirmation avant d'agir. */
function removeButton(path, confirm, done, err) {
  let armed = false;
  const del = button('Supprimer', 'danger', () => {
    if (!armed) { armed = true; del.textContent = confirm; setTimeout(() => { armed = false; del.textContent = 'Supprimer'; }, 4000); return; }
    busy(del, async () => { await api('DELETE', path); await done(); }, err);
  });
  return del;
}
const heading = (text, action) => h('div.title', h('h1', text), action);
const plusButton = (label, onclick) => h('button.btn.main', { type: 'button', onclick }, icon('plus'), label);
const { stockView, stockSettings } = stockPages({ h, icon, api, busy, button, plusButton, dialog, field, heading, toast, money, whole, removeButton, isBoss });
const { debtsView } = debtPages({ h, api, busy, button, plusButton, dialog, field, heading, toast, removeButton });
const { notesView } = notePages({ h, api, busy, button, plusButton, dialog, field, heading, toast, removeButton });
const { historyView } = historyPage({ h, api, busy, button, heading, money });
const allowed = (page) => (['reglages', 'historique'].includes(page) ? isBoss() : !ADMIN_PAGES.includes(page) || (isAdmin() && !(isGroup() && NOT_GROUP.includes(page))));
/** Réservé aux admins, et le serveur ne donne la page et ses photos qu'à eux. S'ouvre en touchant le logo. */
async function homeView(main) {
  let page;
  try { page = await import('/api/accueil/home.js'); } catch { location.hash = 'vehicules'; return; }
  if (!main.isConnected) return;
  $toFind = h('a.btn.main', { href: '#vehicules' });
  countToFind(); page.homePage({ h, heading })(main, $toFind); refresh();
}
const pages = { '': ['Accueil', homeView], vehicules: ['Véhicules', listView, 'list'], stock: ['Stock', stockView, 'box'], ardoise: ['Ardoise', debtsView, 'book'], notes: ['Notes', notesView, 'note'], compteur: ['Compteur', scoresView], comptes: ['Comptes', usersView], reglages: ['Réglages', settingsView], historique: ['Historique', historyView] };
// Rangées sous la roue, pas dans la barre.
const GEAR_PAGES = ['notes', 'compteur', 'comptes', 'reglages', 'historique'];
// Notes est dans la barre pour le compte Sinners et le super admin, sous la roue pour les autres admins.
const inGear = (page) => GEAR_PAGES.includes(page) && !(page === 'notes' && receives());
// Fermées au compte Sinners.
const NOT_GROUP = ['compteur', 'comptes', 'reglages', 'historique'];
function render() {
  clearTimeout(timer);
  const link = location.hash.match(/^#mdp=([\w-]+)$/);
  if (link) return resetView(link[1]);
  if (!me) return loginView();
  if (me.mustChange) return firstPasswordView();
  // Un onglet resté en « Vue Petite Main » n'aurait plus de bouton pour en sortir.
  if (asPm && isGroup()) { asPm = false; sessionStorage.removeItem('vue-pm'); }
  let page = location.hash.slice(1);
  if (!Object.hasOwn(pages, page) || !allowed(page)) page = isAdmin() ? '' : 'vehicules';
  const links = Object.entries(pages).filter(([k]) => k && allowed(k) && !inGear(k));
  const main = h('main');
  $app.replaceChildren(h('header.top', isAdmin() ? h('a.brand', { href: '#', 'aria-label': 'Sinners, accueil', 'aria-current': page ? null : 'page' }, mark()) : h('span.brand', mark()),
    links.length > 1 && h('nav.nav', { 'aria-label': 'Pages' }, links.map(([k, [label, , ic]]) => h('a', { href: `#${k}`, 'aria-current': k === page ? 'page' : null }, icon(ic), label))),
    h('button.btn.icon', { type: 'button', 'aria-label': `Menu (${me.name})`, 'aria-haspopup': 'dialog', 'data-on': inGear(page), onclick: () => gearMenu(page) }, icon('gear'))), main);
  document.title = page ? `${pages[page][0]} · Sinners` : 'Sinners';
  pages[page][1](main);
  fx.embers(0);
}
/** Menu de la roue : un PM n'y trouve que l'apparence, son mot de passe et la déconnexion. */
function gearMenu(page) {
  const d = dialog(me.name, '.gear');
  const look = h('div.choice', { role: 'group', 'aria-label': 'Apparence' }, [['auto', 'Auto'], ['light', 'Clair'], ['dark', 'Sombre']].map(([k, label]) => h('button', { type: 'button', 'aria-pressed': String(theme.get() === k), onclick: (e) => { theme.set(k); [...look.children].forEach((b) => b.setAttribute('aria-pressed', b === e.currentTarget)); } }, label)));
  d.append(...[
    (me.role === 'admin' || isGroup()) && h('nav.links', { 'aria-label': 'Administration' },
      isGroup() && h('button', { type: 'button', onclick: () => { d.close(); newUserDialog(); } }, 'Créer un compte PM'),
      GEAR_PAGES.filter((k) => inGear(k) && allowed(k)).map((k) => h('a', { href: `#${k}`, 'aria-current': k === page ? 'page' : null, onclick: () => d.close() }, pages[k][0])),
      !isGroup() && h('button', { type: 'button', onclick: () => { d.close(); setView(!asPm); } }, asPm ? 'Revenir à la vue admin' : 'Vue Petite Main')),
    h('p.muted.lab', 'Apparence'), look,
    h('div.links', !isGroup() && h('button', { type: 'button', onclick: () => { d.close(); passwordDialog(); } }, 'Changer le mot de passe'),
      h('button', { type: 'button', onclick: (e) => busy(e.currentTarget, async () => { await api('POST', '/api/logout'); d.close(); me = null; vehicles = null; render(); }) }, 'Se déconnecter')),
  ].filter(Boolean));
}
function passwordDialog() {
  const d = dialog('Mot de passe');
  const cur = h('input', { type: 'password', autocomplete: 'current-password', required: true }), next = h('input', { type: 'password', autocomplete: 'new-password', minLength: 8, required: true });
  const err = h('p.error', { role: 'alert' }), go = h('button.btn.main', { type: 'submit' }, 'Changer le mot de passe');
  d.append(h('form', { onsubmit: (e) => { e.preventDefault(); busy(go, async () => { await api('POST', '/api/password', { current: cur.value, next: next.value }); d.close(); toast('Mot de passe changé.'); }, err); } },
    h('input', { type: 'text', autocomplete: 'username', value: me.name, hidden: true }),
    field('Mot de passe actuel', cur), field('Nouveau mot de passe', next, '8 caractères minimum.'), err,
    h('footer', go)));
}

// ---------- liste ----------
// Un admin suit les véhicules jusqu'au paiement, ce qui est payé ne l'intéresse plus. Un PM voit ce qui reste à trouver, rien d'autre.
const tabsFor = () => (isAdmin() ? [['todo', 'À trouver'], ['found', 'Trouvé'], ['topay', 'À payer']] : listOnly() ? [['todo', 'À trouver']] : [['todo', 'À trouver'], ['found', 'Trouvé'], ['paid', 'Payé']]);
const stage = (v) => ({ todo: 'todo', delivered: 'found', validated: isAdmin() ? 'topay' : 'found', paid: 'paid' })[v.status];
const inTab = (v, t) => stage(v) === t && ((t === 'todo' && !shut()) || isAdmin() || mine(v) || (receives() && v.status === 'delivered'));
function stateText(v) {
  const own = v.userId === me.id, who = v.user || 'un ancien compte';
  if (v.settleAt) return `${isAdmin() ? `Trouvé par ${who}, payé` : 'Payé'} automatiquement à ${new Date(v.settleAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
  if (v.status === 'delivered') return isAdmin() || !mine(v) ? `Trouvé par ${own ? 'toi' : who}` : 'En attente de réception';
  if (!isAdmin()) return v.status === 'paid' ? 'Payé' : 'Reçu, paiement à venir';
  return `À payer à ${own ? 'toi' : who}`;
}
let $tabs, $grid, $find, $toFind, $gate;
function countToFind() {
  const n = vehicles?.filter((v) => stage(v) === 'todo').length;
  $toFind.textContent = n ? `${plural(n, 'véhicule')} à trouver` : 'Voir les véhicules';
}

function listView(main) {
  cards = new Map();
  main.classList.add('list');
  $tabs = h('div.tabs', { role: 'group', 'aria-label': 'Filtrer par statut' });
  $grid = h('div.grid');
  main.append(heading('Véhicules', isAdmin() && plusButton('Ajouter', addDialog)));
  $gate = gate(); main.append($gate);
  $find = h('div.find', { hidden: true }, icon('search'), h('input', { type: 'search', value: query, placeholder: 'Chercher', 'aria-label': 'Chercher dans la liste', oninput: (e) => { query = e.target.value; draw(); } }));
  main.append(h('div.tools', $tabs, $find), $grid);
  if (vehicles) draw(); else $grid.append(...[1, 2, 3, 4, 5].map(() => h('div.skeleton')));
  refresh();
}
/** Ouvrir ou fermer la liste : compte Sinners et super admin. Les autres admins voient seulement qu'elle est fermée. */
function gate() {
  const text = h('p'), btn = receives() && button('', '', () => busy(btn, async () => {
    const close = !closed;
    await api('POST', '/api/list', { closed: close });
    toast(close ? 'Liste fermée pour les PM.' : 'Liste ouverte aux PM.');
    await refresh();
  }));
  const el = h('div.gate', { hidden: true }, text, btn);
  el.paint = () => {
    el.hidden = !btn && !(isAdmin() && closed);
    el.classList.toggle('closed', closed);
    text.textContent = closed ? 'Liste fermée' : 'Liste ouverte';
    if (btn) btn.textContent = closed ? 'Rouvrir la liste' : 'Fermer la liste';
  };
  return el;
}
async function refresh() {
  clearTimeout(timer);
  const again = () => { clearTimeout(timer); if (me && !document.hidden && $grid?.isConnected) timer = setTimeout(refresh, vehicles?.some((v) => v.photos === 'pending') ? 2500 : 8000); };
  try {
    const r = await api('GET', `/api/vehicles?v=${vehicles ? version : ''}`);
    sawBuild(r.build);
    if (!r.same) { version = r.version; closed = r.closed; vehicles = r.vehicles; if ($grid?.isConnected) draw(); if ($toFind?.isConnected) countToFind(); }
    refresh.failed = false;
  } catch (e) {
    if (!refresh.failed && me) toast(e.message, true);
    refresh.failed = true;
    if (!vehicles && $grid?.isConnected) $grid.replaceChildren(h('div.empty', h('h2', 'Liste indisponible'), h('p', 'Nouvel essai dans quelques secondes.')));
  }
  again();
}
let drawnTab = null;
function draw() {
  if (!vehicles || !$grid) return;
  $gate.paint();
  const TABS = tabsFor();
  if (!TABS.some(([k]) => k === tab)) tab = 'todo';
  if ($tabs.childElementCount !== TABS.length) $tabs.replaceChildren(...TABS.map(([k, label]) => h('button', { type: 'button', onclick: () => { tab = k; draw(); } }, label, h('span'))));
  TABS.forEach(([k], i) => { const b = $tabs.children[i]; b.setAttribute('aria-pressed', tab === k); b.lastChild.textContent = vehicles.filter((v) => inTab(v, k)).length || ''; });
  // La recherche n'apparaît que lorsque la liste est assez longue pour en avoir besoin.
  $tabs.hidden = TABS.length < 2;
  $find.hidden = vehicles.filter((v) => TABS.some(([k]) => inTab(v, k))).length < 8 && !query;
  $find.parentElement.hidden = $tabs.hidden && $find.hidden;
  const q = fold(query.trim());
  const shown = vehicles.filter((v) => inTab(v, tab) && (!q || fold(`${v.brand} ${v.name} ${v.model || ''} ${v.user || ''} ${v.versions.map((o) => o.name).join(' ')}`).includes(q)));
  const els = shown.map((v) => {
    const sig = JSON.stringify(v), old = cards.get(v.id);
    if (old?.sig === sig) return old.el;
    const el = card(v, old?.el.at?.()); cards.set(v.id, { sig, el }); return el;
  });
  if (!els.length) return $grid.replaceChildren(empty(q));
  // Ne touche que ce qui change, pour garder le focus et la position de lecture.
  const keep = new Set(els), fresh = els.filter((el) => !el.isConnected), typing = $find.contains(document.activeElement);
  const place = () => {
    [...$grid.children].forEach((c) => { if (!keep.has(c)) c.remove(); });
    els.forEach((el, i) => { if ($grid.children[i] !== el) $grid.insertBefore(el, $grid.children[i] || null); });
  };
  if (drawnTab === tab && !typing) fx.slide(els, place); else place();
  // Une carte remise à l'écran perd son défilement : on la replace sur la version affichée.
  fresh.forEach((el) => el.sync?.());
  drawnTab = tab;
  if (!typing) fresh.forEach(fx.arrive);
}
function empty(q) {
  const [t, p] = tab === 'todo' && shut() ? ['La liste est fermée'] : q ? ['Aucun véhicule ne correspond', 'Essaie un autre nom ou un autre filtre.']
    : !vehicles.length ? ['La liste est vide', isAdmin() ? 'Appuie sur « Ajouter » pour mettre le premier véhicule.' : 'Un admin n’a pas encore ajouté de véhicule.']
      : { todo: ['Rien à trouver', 'Tous les véhicules de la liste ont été trouvés.'], found: isAdmin() ? ['Rien de trouvé', 'Les véhicules trouvés arrivent ici.'] : ['Rien en attente', 'Ce que tu trouves reste ici 15 minutes, puis passe en payé.'], topay: ['Rien à payer', 'Les véhicules reçus arrivent ici.'], paid: ['Rien de payé', 'Les véhicules qu’on t’a payés arrivent ici.'] }[tab];
  return h('div.empty', skull(), h('h2', t), p && h('p', p));
}

const DONE = { found: 'Trouvé. En attente de réception.', lost: 'De nouveau à trouver.', refuse: 'De nouveau à trouver.', validate: 'Reçu, à payer.', unvalidate: 'Réception annulée.', pay: 'Marqué payé.', unpay: 'De nouveau à payer.', reopen: 'De nouveau à trouver.' };
// Un véhicule payé quitte l'écran d'un admin, un véhicule trouvé celui d'un PM : l'erreur se rattrape tout de suite, depuis le message.
function done(v, name) {
  const back = name === 'pay' ? 'unpay' : name === 'found' && listOnly() ? 'lost' : null;
  const text = name !== 'found' ? DONE[name] : listOnly() ? 'Trouvé.' : me.house ? 'Trouvé. Payé dans 15 minutes.' : DONE.found;
  toast(text, false, back && ((e) => busy(e.currentTarget, async () => { try { await api('POST', `/api/vehicles/${v.id}/${back}`); toast(DONE[back]); } finally { await refresh(); } })));
}
const act = (v, name) => (e) => {
  const card = e.currentTarget.closest('.v');
  return busy(e.currentTarget, async () => {
    clearTimeout(timer);
    try { await api('POST', `/api/vehicles/${v.id}/${name}`); done(v, name); await fx.after(name, card); } finally { await refresh(); fx.settle(card); }
  });
};
/** Un seul bouton par carte ; le reste est dans le menu « … ». */
function choices(v) {
  const own = v.userId === me.id, admin = isAdmin(), more = [];
  let main = null;
  if (v.status === 'todo') main = ['Je l’ai trouvé', 'found', 'main'];
  if (v.settleAt) { if (v.userId === me.house) main = ['Je l’ai perdu', 'lost', '']; else if (admin) more.push(['Remettre à trouver', 'refuse']); }
  else if (v.status === 'delivered') {
    if (receives()) main = ['Reçu', 'validate', 'main']; else if (own) main = ['Je l’ai perdu', 'lost', ''];
    if (admin) more.push(['Remettre à trouver', 'refuse']);
  }
  if (v.status === 'validated' && admin) { main = ['Marquer payé', 'pay', 'main']; if (receives()) more.push(['Annuler la réception', 'unvalidate']); more.push(['Remettre à trouver', 'reopen']); }
  if (v.status === 'paid' && me.house && v.userId === me.house) more.push(['Remettre à trouver', 'lost']);
  return { main, more };
}
function menu(v, more) {
  const d = dialog(v.name);
  const go = (name) => (e) => busy(e.currentTarget, async () => { try { await api('POST', `/api/vehicles/${v.id}/${name}`); d.close(); toast(DONE[name]); } finally { await refresh(); } });
  d.append(h('div.menu', more.map(([label, name]) => button(label, '', go(name))),
    isAdmin() && button('Modifier le véhicule', '', () => { d.close(); editDialog(v); })));
}
/** La première image est le véhicule demandé. Les suivantes, à faire défiler, sont les autres versions acceptées. */
function card(v, start = 0) {
  const { main, more } = choices(v);
  const items = [v, ...v.versions].map((o) => ({ name: o.name, shots: [['Avant', o.front], ['Arrière', o.rear]].filter(([, f]) => f) }));
  const many = items.length > 1;
  let at = Math.min(start, items.length - 1), side = 'Avant', goal = null, width = 0;
  const sides = h('div.sides', { role: 'group', 'aria-label': `Vues de ${v.name}` });
  const slides = items.map((o) => {
    const el = h('div.slide');
    o.paint = () => {
      const s = o.shots.find(([l]) => l === side) || o.shots[0];
      el.replaceChildren(s ? h('button.full', { type: 'button', 'aria-label': `Agrandir les photos de ${o.name}`, onclick: () => lightbox(o.name, o.shots) },
        h('img', { src: `/photos/${s[1]}`, alt: `${o.name}, vue ${s[0].toLowerCase()}`, loading: 'lazy', decoding: 'async' })) : noPhoto(o.name === v.name && v.photos === 'pending' ? 'Recherche des photos…' : 'Pas de photo'));
    };
    return el;
  });
  if (items.some((o) => o.shots.length > 1)) sides.append(...['Avant', 'Arrière'].map((l) => h('button', { type: 'button', onclick: () => { side = l; items.forEach((o) => o.paint()); show(); } }, l)));
  const strip = h('div.strip', slides), box = h('div.shot', strip);
  // Le nom technique n'est montré que s'il apprend quelque chose.
  const code = v.model && fold(v.model) !== fold(v.name).replace(/[^a-z0-9]/g, '') ? v.model : '';
  const about = [v.brand, v.cls, code].filter(Boolean).join(' · ') || 'Véhicule moddé';
  // Tous les textes occupent la même place : la carte ne bouge pas quand on fait défiler.
  const names = items.map((o, i) => h('span', { title: i ? o.name : about }, i ? o.name : about)), count = h('span.count');
  function show() {
    names.forEach((el, i) => el.classList.toggle('on', i === at));
    count.textContent = `${at + 1}/${items.length}`;
    slides.forEach((el, i) => { const b = el.querySelector('button'); if (b) b.tabIndex = i === at ? 0 : -1; });
    sides.style.visibility = items[at].shots.length > 1 ? '' : 'hidden';
    [...sides.children].forEach((b) => b.setAttribute('aria-pressed', String(b.textContent === side)));
  }
  const go = (step) => () => {
    at = goal = (at + step + items.length) % items.length; show();
    strip.scrollTo({ left: at * strip.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  if (many) {
    strip.addEventListener('scroll', () => {
      if (!strip.clientWidth) return;
      // Fenêtre redimensionnée : on reste sur la même version.
      if (strip.clientWidth !== width) return el.sync();
      const i = Math.round(strip.scrollLeft / strip.clientWidth);
      // Pendant le trajet lancé par une flèche, les images traversées ne comptent pas.
      if (goal !== null) { if (i === goal) goal = null; return; }
      if (i !== at && items[i]) { at = i; show(); }
    }, { passive: true });
    for (const e of ['pointerdown', 'wheel']) strip.addEventListener(e, () => { goal = null; }, { passive: true });
  }
  items.forEach((o) => o.paint()); show();
  const arrow = (label, step, cls) => h(`button${cls}`, { type: 'button', 'aria-label': `${label} de ${v.name}`, onclick: go(step) }, icon('next'));
  const el = h('article.v', { 'data-s': v.status }, box,
    h('div.head', h('h3', { title: v.name }, v.name), sides,
      (more.length || isAdmin()) && h('button.btn.icon', { type: 'button', 'aria-label': `Autres actions pour ${v.name}`, onclick: () => menu(v, more) }, icon('more'))),
    many ? h('div.info.versions', h('p.names', { 'aria-live': 'polite' }, names), h('div.flip', { role: 'group', 'aria-label': `Versions acceptées pour ${v.name}` }, arrow('Version précédente', -1, '.back'), count, arrow('Version suivante', 1, ''))) : h('p.info', about),
    v.status !== 'todo' && h('p.state', icon(`s-${v.status}`, 's'), stateText(v)),
    main && button(main[0], main[2], act(v, main[1])));
  el.at = () => at;
  if (many) new ResizeObserver(() => el.sync()).observe(strip);
  el.sync = () => { if (many) { goal = null; width = strip.clientWidth; strip.scrollLeft = at * strip.clientWidth; } };
  return el;
}
function lightbox(name, shots) {
  dialog(name, '.wide').append(h('div.big', shots.map(([label, f]) => h('figure', h('img', { src: `/photos/${f}`, alt: `${name}, vue ${label.toLowerCase()}` }), h('figcaption', label)))));
}

// ---------- ajout ----------
function thumb(model) {
  const box = h('span.th');
  if (!model) box.append(icon('car'));
  else box.append(h('img', { src: `/api/catalog/${encodeURIComponent(model)}`, alt: '', loading: 'lazy', onerror: () => box.replaceChildren(icon('car')) }));
  return box;
}
const subtitle = (o) => [o.brand, o.cls, o.model].filter(Boolean).join(' · ');
// Même règle que le serveur, qui a le dernier mot.
const nameKey = (s) => fold(s).replace(/[^a-z0-9]/g, '') || s.toLowerCase();
const same = (a, b) => (a.model && b.model ? a.model === b.model : nameKey(a.name) === nameKey(b.name));
const listed = (o) => vehicles?.find((v) => !['validated', 'paid'].includes(v.status) && same(v, o));

function addDialog() {
  const d = dialog('Ajouter un véhicule');
  let options = [], at = 0, chosen = null, seq = 0, wait;
  const list = h('ul.sugg', { id: 'suggestions', role: 'listbox', 'aria-label': 'Véhicules proposés', hidden: true });
  const input = h('input', { id: 'add', placeholder: 'Tape un nom, par exemple Sultan', autocomplete: 'off', spellcheck: false, maxLength: 80, role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'suggestions', 'aria-autocomplete': 'list' });
  const go = button('Ajouter', 'main', () => save(), { disabled: true });
  const hint = h('p.hint', { hidden: true });
  const open = (yes) => { list.hidden = !yes; input.setAttribute('aria-expanded', yes); if (!yes) input.removeAttribute('aria-activedescendant'); };
  const mark = () => [...list.children].forEach((li, i) => { li.setAttribute('aria-selected', i === at); if (i === at) { input.setAttribute('aria-activedescendant', li.id); li.scrollIntoView({ block: 'nearest' }); } });
  const pick = (o) => {
    const dup = listed(o);
    chosen = dup ? null : o; input.value = o.name; go.disabled = !!dup; open(false);
    hint.classList.toggle('error', !!dup);
    hint.hidden = !dup && !!o.model;
    hint.textContent = dup ? `${dup.name} est déjà dans la liste${dup.status === 'delivered' ? ', dans « Trouvé »' : ''}.` : 'Nom gardé tel quel. Si aucune photo n’est trouvée, tu pourras en ajouter une.';
  };
  const show = (text) => {
    list.replaceChildren(...options.map((o, i) => h('li', { id: `s${i}`, role: 'option', onpointerdown: (e) => e.preventDefault(), onclick: () => pick(o) }, thumb(o.model),
      h('span', h('b', o.model ? o.name : `Garder « ${text} »`), h('small', o.model ? subtitle(o) : 'Véhicule moddé ou absent de la liste')))));
    open(true); mark();
  };
  input.addEventListener('input', () => {
    chosen = null; go.disabled = true; hint.hidden = true; clearTimeout(wait); const n = ++seq, text = input.value.trim();
    if (!text) return open(false);
    wait = setTimeout(async () => {
      try { const r = await api('GET', `/api/catalog?q=${encodeURIComponent(text)}`); if (n !== seq) return; options = [...r, { name: text }]; at = 0; show(text); } catch (e) { toast(e.message, true); }
    }, 160);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !list.hidden) { e.preventDefault(); open(false); }
    if (e.key === 'Enter') { e.preventDefault(); if (!list.hidden) pick(options[at]); else if (chosen) save(); }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && options.length && !list.hidden) { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length; mark(); }
  });
  const save = () => chosen && busy(go, async () => {
    const o = chosen;
    await api('POST', '/api/vehicles', { items: [{ model: o.model, name: o.name }] });
    toast(`${o.name} ajouté.`); chosen = null; options = []; input.value = ''; hint.hidden = true; input.focus();
    tab = 'todo';
    await refresh();
  }).then(() => { go.disabled = !chosen; });
  d.append(input, hint, list,
    h('footer', button('Liste ou capture', '', () => { d.close(); pasteDialog(); }), go));
  onImage(d, (f) => { d.close(); pasteDialog(f); });
  input.setAttribute('aria-label', 'Nom du véhicule'); input.focus();
}

/** Ctrl+V d'une image n'importe où dans la fenêtre. */
const onImage = (d, fn) => d.addEventListener('paste', (e) => { const f = [...e.clipboardData.files].find((x) => x.type.startsWith('image/')); if (f) { e.preventDefault(); fn(f); } });

function pasteDialog(image) {
  const d = dialog('Ajouter une liste');
  const area = h('textarea', { placeholder: 'Sultan\nAdder\nT20', spellcheck: false });
  const err = h('p.error', { role: 'alert' });
  const go = button('Vérifier la liste', 'main', () => busy(go, async () => review(await api('POST', '/api/match', { text: area.value })), err));
  // La capture est lue par le serveur, puis suit le même chemin qu'une liste collée : rien n'est ajouté sans vérification.
  const read = (btn, get) => busy(btn, async () => {
    const label = btn.textContent;
    shots.forEach((b) => { b.disabled = true; }); go.disabled = true;
    try {
      const f = await get(); btn.textContent = 'Lecture…';
      const found = await api('POST', '/api/match/capture', await shrink(f, 2600, 0.95));
      area.value = found.map((x) => x.raw).join('\n');
      if (d.open) review(found);
    } finally { btn.textContent = label; shots.forEach((b) => { b.disabled = false; }); go.disabled = false; }
  }, err);
  const copied = async () => {
    let items;
    try { items = await navigator.clipboard.read(); } catch { throw new Error('Impossible de lire l’image copiée. Choisis-la dans tes photos.'); }
    for (const i of items) { const type = i.types.find((x) => x.startsWith('image/')); if (type) return i.getType(type); }
    throw new Error('Aucune image copiée. Copie ta capture, puis réessaie.');
  };
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => { const f = file.files[0]; file.value = ''; if (f) read(choose, () => f); } });
  const choose = button('Choisir une capture', '', () => file.click());
  const paste = navigator.clipboard?.read && button('Coller la capture', '', () => read(paste, copied));
  const shots = [paste, choose].filter(Boolean);
  const first = h('div', h('div.shots', shots, file), field('Ou les noms, un par ligne', area), err, h('footer', go));
  d.append(first); onImage(d, (f) => { if (!first.hidden) read(choose, () => f); });
  if (image) read(choose, () => image); else if (matchMedia('(pointer: fine)').matches) area.focus();

  function review(found) {
    const rows = found.map((f) => {
      const keep = { name: f.raw };
      const options = [...f.options, keep];
      const select = h('select', { 'aria-label': `Véhicule pour ${f.raw}` }, options.map((o, i) => h('option', { value: i }, o.model ? `${o.name} (${o.model})` : `Garder « ${f.raw} »`)));
      const note = h('span.warn');
      const row = { on: true, dup: '', get: () => options[+select.value] };
      row.check = () => { const o = options[+select.value]; note.textContent = (!o.model ? ' · véhicule moddé ?' : f.sure ? '' : ' · à vérifier') + (row.dup ? ` · ${row.dup}, ignoré` : ''); };
      select.addEventListener('change', () => { f.sure = true; count(); });
      row.el = h('li', h('span.raw', `« ${f.raw} »`, note), select, h('button.btn.quiet.icon', { type: 'button', 'aria-label': `Retirer ${f.raw}`, onclick: () => { row.on = false; row.el.remove(); count(); } }, icon('close')));
      return row;
    });
    const err2 = h('p.error', { role: 'alert' });
    const save = button('', 'main', () => busy(save, async () => {
      const items = rows.filter((r) => r.on).map((r) => r.get());
      const { ids, skipped } = await api('POST', '/api/vehicles', { items });
      d.close(); toast((ids.length > 1 ? `${ids.length} véhicules ajoutés.` : 'Véhicule ajouté.') + (skipped.length ? ` ${skipped.length > 1 ? 'Doublons ignorés' : 'Doublon ignoré'} : ${skipped.join(', ')}.` : '')); tab = 'todo'; await refresh();
    }, err2));
    const count = () => {
      const on = rows.filter((r) => r.on), kept = [];
      for (const r of on) {
        const o = r.get();
        r.dup = listed(o) ? 'déjà dans la liste' : kept.some((k) => same(k, o)) ? 'en double' : '';
        if (!r.dup) kept.push(o);
        r.check();
      }
      save.disabled = !kept.length; save.textContent = kept.length ? `Ajouter ${plural(kept.length, 'véhicule')}` : 'Rien à ajouter';
      if (!on.length) back();
    };
    const second = h('div', h('ul.paste', rows.map((r) => r.el)), err2, h('footer', button('Modifier le texte', '', () => back()), save));
    const back = () => { second.remove(); first.hidden = false; };
    first.hidden = true; d.append(second); count();
  }
}

// ---------- modification ----------
/** Réduit la photo dans le navigateur avant l'envoi. */
async function shrink(file, max = 1200, quality = 0.86) {
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error('Cette image est illisible. Essaie en JPG ou PNG.'); }
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = h('canvas', { width: Math.max(1, Math.round(bmp.width * k)), height: Math.max(1, Math.round(bmp.height * k)) });
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
  return new Promise((ok, ko) => c.toBlob((b) => (b ? ok(b) : ko(new Error('Cette image est illisible.'))), 'image/jpeg', quality));
}
function editDialog(v) {
  const d = dialog(`Modifier ${v.name}`);
  const name = h('input', { value: v.name, required: true, maxLength: 80 }), err = h('p.error', { role: 'alert' });
  const save = h('button.btn.main', { type: 'submit' }, 'Enregistrer');
  let armed = false;
  const del = button('Supprimer', 'danger', () => {
    if (!armed) { armed = true; del.textContent = 'Confirmer la suppression'; setTimeout(() => { armed = false; del.textContent = 'Supprimer'; }, 4000); return; }
    busy(del, async () => { await api('DELETE', `/api/vehicles/${v.id}`); d.close(); toast(`${v.name} supprimé.`); await refresh(); }, err);
  });
  const photo = (side, label) => {
    const box = h('div'), e = h('p.error', { role: 'alert' });
    const paint = (f) => box.replaceChildren(f ? h('img', { src: `/photos/${f}`, alt: `${v.name}, vue ${label.toLowerCase()}` }) : noPhoto());
    paint(v[side]);
    const set = (btn, get) => busy(btn, async () => { const r = await api('PUT', `/api/vehicles/${v.id}/photo/${side}`, await get()); paint(r.file); link.value = ''; toast('Photo enregistrée.'); await refresh(); }, e);
    const link = h('input', { type: 'url', placeholder: 'https://…', 'aria-label': `Lien de la photo ${label.toLowerCase()}`, onkeydown: (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); use.click(); } } });
    const use = button('Utiliser le lien', '', () => { if (!link.value.trim()) { e.textContent = 'Colle d’abord un lien vers une image.'; return; } set(use, () => ({ url: link.value })); });
    const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => { const f = file.files[0]; file.value = ''; if (f) set(send, () => shrink(f)); } });
    const send = button('Envoyer une photo', '', () => file.click());
    const reset = button('Photo automatique', 'quiet', () => busy(reset, async () => { await api('DELETE', `/api/vehicles/${v.id}/photo/${side}`); paint(null); toast('Recherche relancée.'); await refresh(); }, e));
    return h('div.photo', box, h('div', h('h3', `Photo ${label.toLowerCase()}`), h('div.row', link, use), h('div.row', send, file, reset), e));
  };
  d.append(h('form', { onsubmit: (e) => { e.preventDefault(); busy(save, async () => { await api('PATCH', `/api/vehicles/${v.id}`, { name: name.value }); d.close(); toast('Modifications enregistrées.'); await refresh(); }, err); } },
    field('Nom', name), photo('front', 'Avant'), photo('rear', 'Arrière'), err, h('footer', del, save)));
}

// ---------- compteur ----------
async function scoresView(main) {
  const box = h('div', h('div.skeleton'));
  main.append(h('div.narrow', heading('Véhicules trouvés'), box));
  try {
    const rows = await api('GET', '/api/scores');
    box.replaceChildren(rows.length ? h('ol.rows', rows.map((r, i) => h('li', h('span.who', r.name, r.id === me.id && ' (toi)', h('small', r.last ? `Dernier le ${new Date(r.last).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}` : 'Aucun pour le moment')), !i && r.deliveries > 0 && skull(),
      h('span.n', String(r.deliveries), h('small', r.deliveries > 1 ? 'véhicules' : 'véhicule')))))
      : h('div.empty', h('h2', 'Pas encore de PM'), h('p', 'Le compteur se remplit dès le premier véhicule validé.')));
  } catch (e) { box.replaceChildren(h('p.error', e.message)); }
}

// ---------- comptes ----------
const roles = (value) => h('select', { value }, h('option', { value: 'pm', selected: value !== 'admin' }, 'PM'), h('option', { value: 'admin', selected: value === 'admin' }, 'Admin'));
function usersView(main) {
  const box = h('div', h('div.skeleton'));
  main.append(h('div.narrow', heading('Comptes', plusButton('Créer', () => newUserDialog(load))), box));
  async function load() {
    try {
      const list = await api('GET', '/api/users');
      box.replaceChildren(h('ul.rows', list.map((u) => h('li', h('span.who', { className: u.active ? 'who' : 'who off' }, u.name, u.id === me.id && ' (toi)', h('small', (u.super ? 'Super admin' : u.role === 'admin' ? 'Admin' : 'PM') + (u.active ? '' : ', désactivé'))),
        u.id !== me.id && !u.super && (me.super || u.role === 'pm') && button('Modifier', '', () => userDialog(u, load), { 'aria-label': `Modifier ${u.name}` })))));
    } catch (e) { box.replaceChildren(h('p.error', e.message)); }
  }
  load();
}
function newUserDialog(done) {
  const d = dialog(isGroup() ? 'Nouveau compte PM' : 'Nouveau compte');
  const name = h('input', { autocomplete: 'off', autocapitalize: 'none', spellcheck: false, required: true, maxLength: 30 });
  const pw = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'none', spellcheck: false, minLength: 8, required: true });
  const role = roles('pm'), err = h('p.error', { role: 'alert' }), go = h('button.btn.main', { type: 'submit' }, 'Créer le compte');
  // Un admin et le compte Sinners gardent un mot de passe choisi à la main.
  const byHand = () => role.value === 'admin' || name.value.trim().toLowerCase() === 'sinners';
  const pwField = field('Mot de passe', pw, '8 caractères minimum. À transmettre à la personne.'), auto = h('p.muted', 'Le site génère le mot de passe. Le PM choisira le sien à sa première connexion.');
  const sync = () => { const hand = byHand(); pwField.hidden = !hand; auto.hidden = hand; pw.required = hand; pw.disabled = !hand; };
  name.addEventListener('input', sync); role.addEventListener('change', sync); sync();
  d.append(h('form', { onsubmit: (e) => { e.preventDefault(); busy(go, async () => {
    const r = await api('POST', '/api/users', { name: name.value, role: role.value, ...(byHand() ? { password: pw.value } : {}) });
    d.close();
    if (r.password) generatedDialog(name.value.trim(), r.password); else toast(`Compte ${name.value.trim()} créé.`);
    await done?.();
  }, err); } },
    field('Identifiant', name), !!me.super && field('Rôle', role, 'Un admin gère la liste, les paiements et les comptes PM.'), pwField, auto, err, h('footer', go)));
  name.focus();
}
/** Le mot de passe n'est lisible qu'ici : un toucher à côté ne ferme pas la fenêtre. */
function generatedDialog(name, password) {
  const d = dialog(name); d.dataset.keep = '1';
  const code = h('output.code', password);
  const copy = button('Copier l’identifiant et le mot de passe', 'main', async () => {
    try { await navigator.clipboard.writeText(`Identifiant : ${name}\nMot de passe : ${password}`); toast('Copié.'); }
    catch { getSelection().selectAllChildren(code); toast('Copie impossible. Sélectionne le mot de passe à la main.', true); }
  });
  d.append(h('p.muted', 'Mot de passe à transmettre'), code, h('p.hint', 'Il ne sera plus affiché. Le PM choisira le sien en se connectant.'), h('footer', copy));
  copy.focus();
}
function userDialog(u, done) {
  const d = dialog(u.name), role = roles(u.role), pw = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'none', spellcheck: false, minLength: 8 });
  const err = h('p.error', { role: 'alert' }), go = h('button.btn.main', { type: 'submit' }, 'Enregistrer');
  // Le compte Sinners et les admins gardent un mot de passe choisi à la main.
  const byHand = u.role === 'admin' || u.name.toLowerCase() === 'sinners';
  let sure = false;
  const fresh = !byHand && button('Générer un nouveau mot de passe', '', () => {
    if (!sure) { sure = true; fresh.textContent = 'Confirmer : l’ancien ne marchera plus'; setTimeout(() => { sure = false; fresh.textContent = 'Générer un nouveau mot de passe'; }, 4000); return; }
    busy(fresh, async () => { const r = await api('PATCH', `/api/users/${u.id}`, { reset: true }); d.close(); generatedDialog(u.name, r.password); await done(); }, err);
  });
  let armed = false;
  const del = !u.active && button('Supprimer le compte', 'danger', () => {
    if (!armed) { armed = true; del.textContent = 'Confirmer la suppression'; setTimeout(() => { armed = false; del.textContent = 'Supprimer le compte'; }, 4000); return; }
    busy(del, async () => { await api('DELETE', `/api/users/${u.id}`); d.close(); toast(`Compte ${u.name} supprimé.`); await done(); }, err);
  });
  d.append(h('form', { onsubmit: (e) => { e.preventDefault(); busy(go, async () => { await api('PATCH', `/api/users/${u.id}`, { ...(me.super ? { role: role.value } : {}), ...(pw.value ? { password: pw.value } : {}) }); d.close(); toast('Compte mis à jour.'); await done(); }, err); } },
    !!me.super && field('Rôle', role, 'Un admin gère la liste, les paiements et les comptes PM.'), byHand ? field('Nouveau mot de passe', pw, 'Laisse vide pour garder l’actuel.') : h('div.field', fresh), err,
    h('footer', button(u.active ? 'Désactiver' : 'Réactiver', u.active ? 'danger' : '', (e) => busy(e.currentTarget, async () => { await api('PATCH', `/api/users/${u.id}`, { active: !u.active }); d.close(); toast(u.active ? `${u.name} ne peut plus se connecter.` : `${u.name} peut se reconnecter.`); await done(); }, err)), (me.super || byHand) && go, del)));
}

// ---------- réglages ----------
function settingsView(main) { main.append(h('div.narrow', heading('Réglages'), stockSettings())); }

// ---------- démarrage ----------
setInterval(checkBuild, 30_000);
document.addEventListener('visibilitychange', checkBuild);
addEventListener('online', checkBuild);
checkBuild();
addEventListener('hashchange', () => { closeDialogs(); render(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && me && $grid?.isConnected) refresh(); });
await Promise.race([fx.ready, new Promise((r) => setTimeout(r, 2500))]);
try { me = await api('GET', '/api/me'); } catch (e) { if (e.status !== 401) toast(e.message, true); }
render();
