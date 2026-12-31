// Les animations du site. Tout s'arrête si l'appareil demande moins de mouvement.
const still = matchMedia('(prefers-reduced-motion: reduce)');
export const calm = () => still.matches;
const OUT = 'cubic-bezier(.16, 1, .3, 1)', IN = 'cubic-bezier(.7, 0, .84, 0)', HIT = 'cubic-bezier(.2, 1.4, .4, 1)';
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
/** Un grand battement d'ailes. */
export function flap(s = document.querySelector('.top .skull')) {
  if (!s || calm()) return;
  for (const [p, d] of [['wl', 1], ['wr', -1]]) s.querySelector(`.p-${p}`).animate([{ transform: 'none' }, { transform: `rotate(${20 * d}deg)` }, { transform: `rotate(${-16 * d}deg)` }, { transform: `rotate(${9 * d}deg)` }, { transform: 'none' }], { duration: 850, easing: 'ease-in-out' });
}

// ---------- braises ----------
const sky = node('canvas', 'sky'), c2 = sky.getContext('2d');
let sparks = [], want = 0, raf = 0, last = 0, W = 0, H = 0, gust = 0, seenY = 0;
function size() { const r = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight; sky.width = W * r; sky.height = H * r; c2.setTransform(r, 0, 0, r, 0, 0); }
const spark = (anywhere) => ({ x: Math.random() * W, y: anywhere ? Math.random() * H : H + 8, r: .7 + Math.random() * 1.7, v: 14 + Math.random() * 34, p: Math.random() * 6.3, a: .25 + Math.random() * .55 });
function frame(t) {
  raf = requestAnimationFrame(frame);
  if (t - last < 30) return;
  const dt = Math.min(.06, (t - last) / 1000), light = document.documentElement.dataset.theme === 'light';
  last = t; c2.clearRect(0, 0, W, H); c2.fillStyle = light ? '#8a7440' : '#eadfc4';
  // Le défilement fait souffler les braises.
  gust = gust * .9 + (scrollY - seenY) * .9; seenY = scrollY;
  while (sparks.length < want) sparks.push(spark(!sparks.primed));
  sparks.primed = true;
  sparks = Object.assign(sparks.filter((s) => {
    s.y -= s.v * dt + gust * dt * s.r * 2; s.x += Math.sin(t / 900 + s.p) * 12 * dt; s.p += dt;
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
function wake() { cancelAnimationFrame(raf); if (want && !document.hidden) { last = performance.now(); seenY = scrollY; raf = requestAnimationFrame(frame); } else c2.clearRect(0, 0, W, H); }
document.addEventListener('visibilitychange', wake);
still.addEventListener('change', () => { if (calm()) embers(0); });

/** Gerbe d'éclats (ou de billets) depuis le centre d'un élément. */
function burst(el, n, glyph) {
  if (calm()) return;
  const b = el.getBoundingClientRect(), box = node('div', 'burst'); box.setAttribute('aria-hidden', 'true');
  box.style.left = `${b.left + b.width / 2}px`; box.style.top = `${b.top + b.height / 2}px`;
  document.body.append(box);
  for (let i = 0; i < n; i++) {
    const s = node('i', glyph ? 'bill' : 'chip', glyph), a = Math.random() * 6.3, d = (glyph ? 90 : 70) + Math.random() * 170, x = Math.cos(a) * d * 1.3, y = Math.sin(a) * d * .7;
    box.append(s);
    s.animate([{ transform: 'translate(-50%, -50%) scale(.4)', opacity: 1 }, { transform: `translate(${x}px, ${y - 40}px) rotate(${a * 40}deg) scale(1)`, opacity: 1, offset: .45, easing: 'ease-in' }, { transform: `translate(${x * 1.25}px, ${y + 170}px) rotate(${a * 120}deg) scale(.7)`, opacity: 0 }], { duration: 850 + Math.random() * 500, easing: OUT, fill: 'both' });
  }
  setTimeout(() => box.remove(), 1500);
}

// ---------- connexion ----------
/** Le logo s'assemble : le crâne frappe, les ailes s'ouvrent, les bandeaux se referment dessus. */
export function assemble(form) {
  embers(34);
  if (calm()) return;
  const s = form.querySelector('.logo'), q = (p) => s.querySelector(`.p-${p}`);
  play(q('back'), [{ opacity: 0 }, { opacity: 1 }], { duration: 500, delay: 250 });
  play(q('face'), [{ transform: 'scale(2.6)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 420, easing: IN });
  play(s, [{ transform: 'none' }, { transform: 'translate(-5px, 4px) rotate(-1deg)' }, { transform: 'translate(4px, -3px) rotate(.8deg)' }, { transform: 'none' }], { duration: 260, delay: 410 });
  play(q('wl'), [{ transform: 'rotate(-75deg) scale(.2)', opacity: 0 }, { transform: 'rotate(10deg) scale(1.04)', opacity: 1, offset: .6 }, { transform: 'none', opacity: 1 }], { duration: 800, delay: 440, fill: 'backwards' });
  play(q('wr'), [{ transform: 'rotate(75deg) scale(.2)', opacity: 0 }, { transform: 'rotate(-10deg) scale(1.04)', opacity: 1, offset: .6 }, { transform: 'none', opacity: 1 }], { duration: 800, delay: 440, fill: 'backwards' });
  play(q('top'), [{ transform: 'translateY(-900px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 480, delay: 820, easing: HIT });
  play(q('bottom'), [{ transform: 'translateY(900px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 480, delay: 940, easing: HIT });
  play(q('side'), [{ opacity: 0, transform: 'scale(1.5)' }, { opacity: 1, transform: 'none' }], { duration: 350, delay: 1200 });
  setTimeout(() => s.isConnected && burst(s, 22), 430);
  // Les champs restent utilisables tout de suite.
  [...form.children].slice(1).forEach((e, i) => play(e, [{ opacity: .15, transform: 'translateY(18px)' }, { opacity: 1, transform: 'none' }], { duration: 600, delay: 250 + i * 80 }));
}
/** On entre : le crâne fonce sur nous. */
export function enter(form) {
  if (calm()) return Promise.resolve();
  const s = form.querySelector('.logo'); flap(s);
  [...form.children].slice(1).forEach((e) => play(e, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(30px)' }], { duration: 260 }));
  return play(s, [{ transform: 'none', opacity: 1 }, { transform: 'scale(.9)', opacity: 1, offset: .35 }, { transform: 'scale(7)', opacity: 0 }], { duration: 760, easing: 'ease-in' });
}
export function refused(form) { play(form.querySelector('.logo'), [0, -12, 11, -8, 5, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 380, easing: 'linear' }); }

// ---------- véhicules ----------
/** Arrivée d'un véhicule : il déboule, freine et se pose. */
let wave = 0, waveAt = 0;
const eye = new IntersectionObserver((list) => list.forEach(({ target: el, isIntersecting }) => {
  if (!isIntersecting) return;
  eye.unobserve(el);
  const now = performance.now(); if (now - waveAt > 250) wave = 0; waveAt = now;
  const delay = Math.min(wave++, 6) * 75;
  el.classList.remove('wait');
  play(el.querySelector('.shot'), [{ transform: 'translateX(110%) skewX(14deg)', opacity: 0 }, { transform: 'translateX(-3%) skewX(-5deg)', opacity: 1, offset: .62 }, { transform: 'translateX(.6%) skewX(1.5deg)', offset: .82 }, { transform: 'none', opacity: 1 }], { duration: 720, delay, fill: 'backwards' });
  [...el.children].slice(1).forEach((e, i) => play(e, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 420, delay: delay + 280 + i * 50, fill: 'backwards' }));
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
    if ((x || y) && (a.top < innerHeight || b.top < innerHeight)) play(e, [{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], { duration: 480, fill: 'none' });
  });
}
async function stamp(card, word, glyph) {
  const shot = card.querySelector('.shot'), s = node('div', 'stamp'); s.setAttribute('aria-hidden', 'true'); shot.append(s);
  play(s, [{ backgroundColor: '#0b0b0c00' }, { backgroundColor: '#0b0b0ca6' }], { duration: 180 });
  s.replaceChildren(node('b', '', word));
  play(s.firstChild, [{ transform: 'rotate(-7deg) scale(3.4)', opacity: 0 }, { transform: 'rotate(-7deg) scale(1)', opacity: 1 }], { duration: 230, easing: IN });
  await new Promise((r) => setTimeout(r, 215));
  navigator.vibrate?.(25);
  burst(shot, glyph ? 16 : 24, glyph);
  await play(card, [0, 7, -6, 4, -2, 0].map((y, i) => ({ transform: `translate(${i % 2 ? -y : y}px, ${y}px)` })), { duration: 270, easing: 'linear' });
  await new Promise((r) => setTimeout(r, 380));
}
const leave = (card, frames, o) => Promise.all([play(card.querySelector('.shot'), frames, o), ...[...card.children].slice(1).map((e) => play(e, [{ opacity: 1 }, { opacity: 0 }], { duration: 250 }))]);
const SPEED = [{ transform: 'none' }, { transform: 'translateX(-4%) skewX(5deg)', offset: .3, easing: IN }, { transform: 'translateX(130vw) skewX(-18deg)' }];
/** L'animation propre à chaque action. */
export async function after(name, card) {
  if (calm() || !card?.isConnected) return;
  if (name === 'found') { flap(); await stamp(card, 'Trouvé'); await leave(card, SPEED, { duration: 620 }); }
  if (name === 'validate') { await stamp(card, 'Validé'); await leave(card, SPEED, { duration: 620 }); }
  if (name === 'pay') { flap(); await stamp(card, 'Payé', '$'); await leave(card, SPEED, { duration: 620 }); }
  if (name === 'lost') await leave(card, [{ transform: 'none', filter: 'none', opacity: 1 }, { transform: 'rotate(-3deg)', filter: 'grayscale(1)', opacity: 1, offset: .4, easing: IN }, { transform: 'translateY(60vh) rotate(16deg)', filter: 'grayscale(1)', opacity: 0 }], { duration: 850 });
}

/** Remet la carte en état si elle est encore là, par exemple après une coupure de réseau. */
export function settle(card) { if (!card?.isConnected) return; card.getAnimations({ subtree: true }).forEach((a) => a.cancel()); card.querySelector('.stamp')?.remove(); }

// ---------- pages ----------
export function page(main) {
  embers(14);
  play(main.querySelector('h1'), [{ clipPath: 'inset(-10% 100% -10% 0)', transform: 'translateX(-24px)' }, { clipPath: 'inset(-10% -5% -10% 0)', transform: 'none' }], { duration: 650, fill: 'backwards' });
}
/** Lignes qui arrivent l'une après l'autre, chiffres qui montent. */
export function tally(list) {
  if (calm()) return;
  [...list.children].forEach((li, i) => {
    play(li, [{ opacity: 0, transform: 'translateX(-40px)' }, { opacity: 1, transform: 'none' }], { duration: 550, delay: i * 70, fill: 'backwards' });
    const t = li.querySelector('.n')?.firstChild, to = +t?.data; if (!to) return;
    const start = performance.now() + i * 70;
    const step = (now) => { const k = Math.min(1, Math.max(0, (now - start) / 900)); t.data = String(Math.round(to * (1 - (1 - k) ** 3))); if (k < 1 && li.isConnected) requestAnimationFrame(step); };
    step(start);
  });
  const s = list.querySelector('.skull'); if (s) setTimeout(() => flap(s), 500);
}
