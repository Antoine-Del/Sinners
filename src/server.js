import { createApp } from './app.js';

const { PORT = 3000, DATA_DIR = './.data', ADMIN_USER, ADMIN_PASSWORD, STOCK_SEED, STOCK_ICONS, NOTES_SEED, INSECURE_COOKIE, MAIN_HOST } = process.env;
const app = await createApp({ dir: DATA_DIR, admin: { name: ADMIN_USER, password: ADMIN_PASSWORD }, stockSeed: STOCK_SEED, stockIcons: STOCK_ICONS, notesSeed: NOTES_SEED, secure: INSECURE_COOKIE !== '1', mainHost: MAIN_HOST });
if (!app.db.prepare('SELECT 1 FROM users').get()) console.warn('Aucun compte : renseigne ADMIN_USER et ADMIN_PASSWORD puis relance.');
app.server.listen(+PORT, () => console.log(`Sinners écoute sur le port ${PORT}`));
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { app.close(); app.db.close(); process.exit(0); });
