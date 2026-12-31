// Les animations du site : peu, courtes et sèches, dans l'esprit du club. Pas d'effet gadget. Tout s'arrête si l'appareil demande moins de mouvement.
const still = matchMedia('(prefers-reduced-motion: reduce)');
export const calm = () => still.matches;
const OUT = 'cubic-bezier(.16, 1, .3, 1)', IN = 'cubic-bezier(.7, 0, .84, 0)';
const NS = 'http://www.w3.org/2000/svg';
const node = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text) e.textContent = text; return e; };
/** Joue une animation et attend sa fin. Ne bloque jamais, même si l'élément disparaît. */
const play = (el, frames, o) => (calm() || !el ? Promise.resolve() : el.animate(frames, { easing: OUT, fill: 'both', ...o }).finished.catch(() => {}));

// ---------- logo ----------
/** Les morceaux du logo, chargés une fois puis réutilisés partout. */
export const ready = fetch('/sinners.svg').then((x) => x.text()).then((t) => document.querySelector('.sprite').append(document.importNode(new DOMParser().parseFromString(t, 'image/svg+xml').querySelector('defs'), true))).catch(() => {});
function logo(cls, box, parts, label) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('class', cls); s.setAttribute('viewBox', box);
  if (label) { s.setAttribute('role', 'img'); s.setAttribute('aria-label', label); } else s.setAttribute('aria-hidden', 'true');
  parts.forEach((p) => { const u = document.createElementNS(NS, 'use'); u.setAttribute('href', `#logo-${p}`); u.setAttribute('class', `p-${p}`); s.append(u); });
  return s;
}
export const skull = () => logo('skull', '-30 850 3900 2650', ['sback', 'wl', 'wr', 'face']);
export const fullLogo = () => logo('logo', '-90 -90 4020 4640', ['back', 'wl', 'wr', 'face', 'side', 'top', 'bottom'], 'Sinners, San Andreas');

// ---------- braises, sur la page de connexion seulement ----------
const sky = node('canvas', 'sky'), c2 = sky.getContext('2d');
let sparks = [], want = 0, raf = 0, last = 0, W = 0, H = 0;
function size() { const r = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight; sky.width = W * r; sky.height = H * r; c2.setTransform(r, 0, 0, r, 0, 0); }
const spark = (anywhere) => ({ x: Math.random() * W, y: anywhere ? Math.random() * H : H + 8, r: .7 + Math.random() * 1.7, v: 8 + Math.random() * 18, p: Math.random() * 6.3, a: .15 + Math.random() * .4 });
function frame(t) {
  raf = requestAnimationFrame(frame);
  if (t - last < 30) return;
  const dt = Math.min(.06, (t - last) / 1000), light = document.documentElement.dataset.theme === 'light';
  last = t; c2.clearRect(0, 0, W, H); c2.fillStyle = light ? '#8a7440' : '#eadfc4';
  while (sparks.length < want) sparks.push(spark(!sparks.primed));
  sparks.primed = true;
  sparks = Object.assign(sparks.filter((s) => {
    s.y -= s.v * dt; s.x += Math.sin(t / 900 + s.p) * 12 * dt; s.p += dt;
    if (s.y < -10 || s.y > H + 60) return false;
    c2.globalAlpha = s.a * Math.min(1, s.y / (H * .5)) * (.65 + .35 * Math.sin(t / 160 + s.p * 5)) * (light ? .55 : 1);
    c2.beginPath(); c2.arc(s.x, s.y, s.r, 0, 6.3); c2.fill(); return true;
  }), { primed: true });
}
/** Nombre de braises qui montent derrière la page. */
export function embers(n) {
  want = calm() ? 0 : Math.round(n * Math.min(1.6, Math.max(1, innerWidth / 700)));
  if (sparks.length > want) sparks.length = want;
  if (!sky.isConnected) { sky.setAttribute('aria-hidden', 'true'); document.body.prepend(sky); size(); addEventListener('resize', size); }
  wake();
}
function wake() { cancelAnimationFrame(raf); if (want && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame); } else c2.clearRect(0, 0, W, H); }
document.addEventListener('visibilitychange', wake);
still.addEventListener('change', () => { if (calm()) embers(0); });

// ---------- connexion ----------
/** Le crâne sort du noir, puis les bandeaux se posent. */
export function assemble(form) {
  embers(12);
  if (calm()) return;
  const s = form.querySelector('.logo'), q = (p) => s.querySelector(`.p-${p}`), dark = [{ opacity: 0 }, { opacity: 1 }];
  play(q('back'), dark, { duration: 500 });
  for (const p of ['face', 'wl', 'wr']) play(q(p), dark, { duration: p === 'face' ? 700 : 900, delay: p === 'face' ? 100 : 400, easing: 'ease-out' });
  play(q('top'), [{ opacity: 0, transform: 'translateY(-160px)' }, { opacity: 1, transform: 'none' }], { duration: 450, delay: 850 });
  play(q('bottom'), [{ opacity: 0, transform: 'translateY(160px)' }, { opacity: 1, transform: 'none' }], { duration: 450, delay: 850 });
  play(q('side'), dark, { duration: 400, delay: 1150 });
}
export const enter = (form) => play(form, [{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: 'ease-in' });
export function refused(form) { play(form.querySelector('.logo'), [0, -7, 6, -3, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 260, easing: 'linear' }); }

// ---------- véhicules ----------
/** Arrivée d'un véhicule : il se pose, sans plus. */
let wave = 0, waveAt = 0;
const eye = new IntersectionObserver((list) => list.forEach(({ target: el, isIntersecting }) => {
  if (!isIntersecting) return;
  eye.unobserve(el);
  const now = performance.now(); if (now - waveAt > 250) wave = 0; waveAt = now;
  el.classList.remove('wait');
  play(el, [{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }], { duration: 380, delay: Math.min(wave++, 5) * 50, fill: 'backwards' });
}), { rootMargin: '0px 0px -4% 0px' });
export function arrive(el) { if (calm()) return; el.classList.add('wait'); eye.observe(el); }
/** Ceux qui restent glissent vers leur nouvelle place. */
export function slide(els, change) {
  if (calm()) return change();
  const at = new Map(els.filter((e) => e.isConnected).map((e) => [e, e.getBoundingClientRect()]));
  change();
  at.forEach((a, e) => {
    if (!e.isConnected) return;
    const b = e.getBoundingClientRect(), x = a.left - b.left, y = a.top - b.top;
    if ((x || y) && (a.top < innerHeight || b.top < innerHeight)) play(e, [{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], { duration: 320, fill: 'none' });
  });
}
/** Un coup de tampon sur la photo, comme sur un dossier. */
async function stamp(card, word) {
  const s = node('div', 'stamp'), b = node('b', '', word); s.setAttribute('aria-hidden', 'true'); s.append(b);
  card.querySelector('.shot').append(s);
  play(s, [{ backgroundColor: '#0b0b0c00' }, { backgroundColor: '#0b0b0ca6' }], { duration: 160 });
  await play(b, [{ transform: 'rotate(-5deg) scale(1.5)', opacity: 0 }, { transform: 'rotate(-5deg)', opacity: 1 }], { duration: 170, easing: IN });
  await new Promise((ok) => setTimeout(ok, 450));
}
const STAMPS = { found: 'Trouvé', validate: 'Validé', pay: 'Payé' };
/** L'animation propre à chaque action. */
export async function after(name, card) {
  if (calm() || !card?.isConnected) return;
  if (STAMPS[name]) { await stamp(card, STAMPS[name]); await play(card, [{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: 'ease-in' }); }
  if (name === 'lost') { await play(card.querySelector('.shot'), [{ filter: 'none' }, { filter: 'grayscale(1) brightness(.5)' }], { duration: 350 }); await play(card, [{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: 'ease-in' }); }
}
/** Remet la carte en état si elle est encore là, par exemple après une coupure de réseau. */
export function settle(card) { if (!card?.isConnected) return; card.getAnimations({ subtree: true }).forEach((a) => a.cancel()); card.querySelector('.stamp')?.remove(); }
