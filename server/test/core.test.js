import test from 'node:test';
import assert from 'node:assert';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createQuota } from '../quotaManager.js';
import { createProvider } from '../provider.js';
import { predictFootball } from '../predictionEngine.js';
import { createApp } from '../app.js';
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'q-')), 'q.json');

test('quota stops at 90 and resets next UTC day', () => {
  let d = new Date('2026-12-30T23:00:00Z');
  const q = createQuota(tmp(), { football: 100 }, () => d);
  for (let i = 0; i < 90; i++) assert.ok(q.reserve('football'));
  assert.equal(q.reserve('football'), false);
  d = new Date('2026-12-31T00:00:00Z');
  assert.ok(q.reserve('football'));
});
test('missing key, then stale cache when quota is spent', async () => {
  const quota = createQuota(tmp(), { f: 2 });
  assert.equal((await createProvider({ name: 'f', baseUrl: 'https://x', quota })('a')).error, 'API key not set');
  const get = createProvider({ name: 'f', baseUrl: 'https://x', key: 'k', quota,
    fetchFn: async () => new Response(JSON.stringify({ response: [1], errors: [] })) });
  await get('a', {}, 0);
  assert.equal((await get('a', {}, -1)).stale, true);
});
test('prediction needs data and probabilities sum to 1', () => {
  assert.equal(predictFootball([], 'A', 'B', '2026-01-01').status, 'unavailable');
  const ms = Array.from({ length: 6 }, (_, i) => ({ date: `2025-01-0${i + 1}`, home: 'A', away: 'B', hg: 2, ag: 1 }));
  const m = predictFootball(ms, 'A', 'B', '2026-01-01').markets['1x2'];
  assert.ok(Math.abs(m.home + m.draw + m.away - 1) < 1e-9);
});
test('health is public, admin is protected', async () => {
  const s = createApp({}, { quotaFile: tmp() }).listen(0);
  const u = `http://127.0.0.1:${s.address().port}`;
  assert.equal((await (await fetch(u + '/api/health')).json()).ok, true);
  assert.equal((await fetch(u + '/api/admin/quota')).status, 401);
  s.close();
});
