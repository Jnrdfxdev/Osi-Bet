import test from 'node:test';
import assert from 'node:assert';
import { createApp } from '../app.js';

test('saves picks to the history store and reloads them after a restart', async () => {
  const saved = new Map();
  const history = () => ({ entries: [...saved], save: async (k, v) => saved.set(k, v) });
  const options = () => ({
    quotaFile: `/tmp/h-${process.pid}.json`, history: history(),
    fetchFn: async () => new Response(JSON.stringify({ data: [] })),
  });
  const run = async (method, path) => {
    const server = createApp({ SPORTMONKS_API_TOKEN: 'x' }, options()).listen(0);
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/football/${path}`, { method });
    server.close();
    return r.json();
  };
  await run('POST', 'analyze');
  assert.equal(saved.size, 1);
  assert.equal((await run('GET', 'top-picks')).analyzed, true);
});
