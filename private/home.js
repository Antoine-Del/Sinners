/** Page d'accueil : les employés du mois. Les légendes changent à chaque visite, ou quand on touche la photo. */
const STAFF = [
  { id: 'chercheur', w: 574, h: 994, role: 'Le chercheur', alt: 'Un membre du club, pieds nus sur le trottoir, penché en avant, les mains sur les genoux.', lines: [
    'Il a perdu ses chaussures. Il cherche quand même la voiture.',
    'Il a regardé sous le trottoir. Elle n’y est pas.',
    'Il avait la voiture hier. Il refait le chemin.',
    'Gros 4x4 garé juste derrière lui. Il n’a rien vu.',
  ] },
  { id: 'sieste', w: 810, h: 1080, role: 'Le dormeur', alt: 'Un homme affalé sur une table, entre le ketchup et la moutarde. Un membre du club se tient derrière lui.', lines: [
    '«\u00a0Je ferme les yeux deux minutes.\u00a0» C’était mardi.',
    'Il devait livrer à 14\u00a0h. Son chef vient aux nouvelles.',
    'Il a fini la réunion avant tout le monde.',
    'Ni ketchup ni moutarde. Il est très bien nature.',
  ] },
  { id: 'star', w: 343, h: 462, role: 'La star', alt: 'Une membre du club prend la pose sur un parking, un bras par-dessus la tête, entre une moto et une voiture blanche.', lines: [
    'Il fait 40\u00a0°C. Elle a oublié sa casquette, pas son bras.',
    'Elle surveille le parking. Une voiture blanche\u00a0? Quelle voiture blanche\u00a0?',
    'Elle s’est garée du premier coup. Elle attend les applaudissements.',
    'On lui a demandé de livrer. Elle a demandé son meilleur profil.',
  ] },
];
const KEY = 'accueil-visites';

export function homePage({ h, heading }) {
  return function homeView(main, go) {
    const visit = Number(sessionStorage.getItem(KEY)) || 0;
    sessionStorage.setItem(KEY, visit + 1);
    main.append(h('div.home', heading('Employés du mois'), h('div.staff', STAFF.map((s) => {
      let at = visit % s.lines.length;
      const line = h('p', { 'aria-live': 'polite' }, s.lines[at]);
      const next = () => { at = (at + 1) % s.lines.length; line.textContent = s.lines[at]; };
      return h(`figure.${s.id}`,
        h('button', { type: 'button', 'aria-label': `${s.alt} Changer la légende.`, onclick: next }, h('img', { src: `/api/accueil/${s.id}.webp`, width: s.w, height: s.h, alt: '' })),
        h('figcaption', h('h2', s.role), line));
    })), go));
  };
}
