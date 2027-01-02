// Historique du stock, des paiements et des notes : qui a changé quoi, et quand. Lecture réservée au super admin.
const AREAS = ['stock', 'vehicle', 'debt', 'note'], PAGE = 50;

export function history({ on, need, all, run }) {
  /**
   * À appeler dans la même transaction que le changement. `me` est le compte réellement connecté (null : le site lui-même).
   * Les noms sont copiés : l'historique reste lisible après la suppression d'un compte, d'un véhicule ou d'un appartement.
   */
  const log = (me, area, action, subject, info = {}) => run('INSERT INTO history (at, who, area, action, subject, info) VALUES (?,?,?,?,?,?)', Date.now(), me?.name ?? null, area, action, subject, JSON.stringify(info));
  /** Garde seulement ce qui a changé ; n'écrit rien si tout est identique. */
  const logChanges = (me, area, action, subject, changes) => {
    const real = changes.filter((c) => c.from !== c.to);
    if (real.length) log(me, area, action, subject, { changes: real });
  };

  on('GET', '/api/history', 'super', ({ url }) => {
    const area = url.searchParams.get('area') || null, before = Number(url.searchParams.get('before') || Number.MAX_SAFE_INTEGER);
    need(area === null || AREAS.includes(area), 'Filtre inconnu.');
    need(Number.isSafeInteger(before), 'Requête illisible.');
    const rows = all('SELECT id, at, who, area, action, subject, info FROM history WHERE id < ? AND (? IS NULL OR area = ?) ORDER BY id DESC LIMIT ?', before, area, area, PAGE + 1);
    return { more: rows.length > PAGE, rows: rows.slice(0, PAGE).map((r) => ({ ...r, info: JSON.parse(r.info) })) };
  });
  return { log, logChanges };
}
