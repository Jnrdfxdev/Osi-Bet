import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { createHistoryStore } from './historyStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.join(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const DIST_INDEX = path.join(DIST_DIR, 'index.html');
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

async function start() {
  const account = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!account) console.warn('FIREBASE_SERVICE_ACCOUNT not set: pick history is only saved to a local file.');
  const app = createApp(process.env, { history: account ? await createHistoryStore(account) : null });

  if (!fs.existsSync(DIST_INDEX)) {
    const { build } = await import('vite');
    await build({ root: ROOT_DIR });
  }

  app.use(express.static(DIST_DIR));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(DIST_INDEX);
  });

  app.listen(PORT, HOST, () => {
    console.log(`Osi-Bet running on http://${HOST}:${PORT}`);
    if (process.env.SPORTMONKS_API_TOKEN) {
      const today = new Date().toISOString().slice(0, 10);
      setTimeout(() => {
        fetch(`http://127.0.0.1:${PORT}/api/football/top-picks?date=${today}&league=all`).catch(() => {});
      }, 1000);
    }
  });
}

start().catch(err => {
  console.error('Failed to start Osi-Bet server:', err);
  process.exit(1);
});
