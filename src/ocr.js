import { spawn } from 'node:child_process';
import sharp from 'sharp';
import { PhotoError, sniff } from './photos.js';

const PIXELS = 5e6;
const UNREADABLE = 'Cette image est illisible ou trop grande.';

/** Texte sombre sur fond clair, et petites captures agrandies : ce que Tesseract lit le mieux. */
async function prepare(buf) {
  if (!sniff(buf)) throw new PhotoError('Ce n’est pas une image lisible (JPG, PNG, WebP, GIF ou AVIF).');
  try {
    const { data, info } = await sharp(buf, { limitInputPixels: 50e6 }).rotate().flatten({ background: '#fff' }).grayscale().toColourspace('b-w').raw().toBuffer({ resolveWithObject: true });
    const raw = { raw: { width: info.width, height: info.height, channels: info.channels } };
    const dark = (await sharp(data, raw).stats()).channels[0].mean < 128;
    const k = Math.min(info.width < 1000 ? 3 : 1.5, Math.sqrt(PIXELS / (info.width * info.height)));
    return await sharp(data, raw).negate(dark).resize({ width: Math.max(1, Math.round(info.width * k)) }).normalise().png().toBuffer();
  } catch { throw new PhotoError(UNREADABLE); }
}

const tesseract = (png) => new Promise((resolve, reject) => {
  const p = spawn('tesseract', ['-', '-', '-l', 'fra'], { env: { PATH: process.env.PATH, OMP_THREAD_LIMIT: '1' }, stdio: ['pipe', 'pipe', 'ignore'], timeout: 20_000, killSignal: 'SIGKILL' });
  const out = [];
  p.stdout.on('data', (c) => out.push(c));
  p.stdin.on('error', () => {});
  p.on('error', reject);
  p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out).toString()) : reject(new Error(`tesseract ${code}`))));
  p.stdin.end(png);
});

// Serveur limité à 512 Mo : une capture à la fois.
let last = Promise.resolve(), waiting = 0;
/** Texte lu dans une capture. L'image n'est ni gardée, ni envoyée ailleurs. */
export async function readCapture(buf) {
  if (waiting >= 4) throw new PhotoError('Plusieurs captures sont déjà en cours de lecture. Réessaie dans un instant.');
  waiting++;
  const job = last.then(async () => {
    const png = await prepare(buf);
    try { return await tesseract(png); } catch (e) { console.error('Lecture de capture', e.message); throw new PhotoError('La capture n’a pas pu être lue. Réessaie, ou colle les noms en texte.'); }
  });
  last = job.catch(() => {});
  try { return await job; } finally { waiting--; }
}
