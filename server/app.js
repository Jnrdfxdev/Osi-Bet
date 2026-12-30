import express from 'express';
import crypto from 'node:crypto';
import { createQuota } from './quotaManager.js';
import { createProvider } from './provider.js';

const LEAGUES = [39, 40, 140, 135, 78, 61];
export function createApp(env = process.env, { fetchFn = fetch, quotaFile = 'data/quota.json' } = {}) {
  const limits = { football: 100, basketball: Number(env.BASKETBALL_DAILY_LIMIT) || 100 };
  const quota = createQuota(quotaFile, limits);
  const football = createProvider({ name: 'football', baseUrl: 'https://v3.football.api-sports.io', key: env.API_FOOTBALL_KEY, quota, fetchFn });
  const app = express();
  app.get('/api/health', (_q, res) => res.json({ ok: true, app: 'Osi-Bet', time: new Date().toISOString() }));
  app.get('/api/football/fixtures', async (req, res) => {
    const league = Number(req.query.league), date = String(req.query.date || '');
    if (!LEAGUES.includes(league) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'Invalid league or date' });
    const [y, m] = date.split('-').map(Number);
    const r = await football('fixtures', { league, date, season: m >= 7 ? y : y - 1 });
    res.status(r.ok ? 200 : 503).json(r);
  });
  // TEMPORARY guard. Replace with Firebase ID token + ADMIN_EMAIL check.
  const admin = (req, res, next) => {
    const hash = s => crypto.createHash('sha256').update(String(s)).digest();
    if (!env.ADMIN_TOKEN || !crypto.timingSafeEqual(hash(req.get('x-admin-token')), hash(env.ADMIN_TOKEN))) return res.status(401).json({ error: 'Unauthorized' });
    next();
  };
  app.get('/api/admin/quota', admin, (_q, res) => res.json({ football: quota.status('football'), basketball: quota.status('basketball') }));
  app.get('/api/admin/diagnose-football', admin, async (_q, res) => {
    const out = [];
    for (const season of [2026, 2025, 2024]) {
      const r = await football('fixtures', { league: 39, season });
      const done = (r.data || []).filter(f => f.fixture?.status?.short === 'FT');
      out.push({ season, ok: r.ok, fixtures: r.data?.length ?? 0, finished: done.length,
        withHalfTime: done.filter(f => f.score?.halftime?.home != null).length, error: r.error ?? null });
    }
    res.json(out);
  });
  return app;
}
