// Chaque matin à 6h, heure de Paris, été comme hiver.
const HOUR = 6;
const paris = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric' });
const parts = (t) => Object.fromEntries(paris.formatToParts(t).map((p) => [p.type, +p.value]));

/** Le dernier 6h de Paris déjà passé. */
export function lastMorning(now) {
  const { year, month, day } = parts(now);
  for (const d of [day, day - 1]) for (const offset of [1, 2]) {
    const t = Date.UTC(year, month - 1, d, HOUR - offset);
    if (t <= now && parts(t).hour === HOUR) return t;
  }
}
