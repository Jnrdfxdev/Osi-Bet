import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createApp } from '../app.js';

test('record counts only pre-kickoff picks, keeps old days, and locks started days', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const entry = (date, analyzedAt, kickoff, state) => ({
    date, league: 'all', analyzedAt,
    picks: [{ fixture: { id: 1, date: kickoff }, pick: { odds: 1.5, key: 'home' }, outcome: { state } }],
  });
  const file = `/tmp/lock-${process.pid}.json`;
  fs.writeFileSync(file, JSON.stringify({
    'old|all': entry('2020-01-01', '2020-01-01T08:00:00Z', '2020-01-01T15:00:00Z', 'won'),
    'late|all': entry('2020-01-02', '2020-01-02T20:00:00Z', '2020-01-02T15:00:00Z', 'won'),
    [`${today}|all`]: entry(today, `${today}T00:00:00Z`, `${today}T00:00:00Z`, 'lost'),
  }));
  const app = createApp({ SPORTMONKS_API_TOKEN: 'x' }, {
    quotaFile: `${file}.q`, analysisFile: file,
    fetchFn: async () => new Response(JSON.stringify({ data: [] })),
  });
  const server = app.listen(0);
  const url = `http://127.0.0.1:${server.address().port}/api/football`;
  const record = await (await fetch(`${url}/record`)).json();
  const again = await (await fetch(`${url}/analyze`, { method: 'POST' })).json();
  server.close();
  assert.equal(record.allTime.won, 1);
  assert.equal(record.last30.won, 0);
  assert.equal(again.locked, true);
});
