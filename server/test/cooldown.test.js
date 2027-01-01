import test from 'node:test';
import assert from 'node:assert';
import { createApp } from '../app.js';

test('repeated analyze requests do not spend more quota', async () => {
  let calls = 0;
  const server = createApp({ SPORTMONKS_API_TOKEN: 'x' }, {
    quotaFile: `/tmp/c-${process.pid}.json`,
    fetchFn: async () => { calls++; return new Response(JSON.stringify({ data: [] })); },
  }).listen(0);
  const post = () => fetch(`http://127.0.0.1:${server.address().port}/api/football/analyze`, { method: 'POST' });
  await Promise.all([post(), post()]);
  const after = calls;
  await post();
  server.close();
  assert.equal(calls, after);
});
