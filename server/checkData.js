// Usage: SPORTMONKS_API_TOKEN=xxx npm run check:data
const token = process.env.SPORTMONKS_API_TOKEN;
if (!token) throw new Error('Set SPORTMONKS_API_TOKEN first');
const get = async path => {
  const r = await fetch(`https://api.sportmonks.com/v3/football/${path}`, { headers: { Authorization: token } });
  const body = await r.json();
  if (!r.ok) throw new Error(body.message || r.status);
  return body.data ?? [];
};
console.log('Leagues:', (await get('leagues')).map(l => l.name).join(', ') || 'none');
for (let i = 0; i <= 3; i++) {
  const day = new Date(Date.now() + i * 864e5).toISOString().slice(0, 10);
  const games = await get(`fixtures/date/${day}?include=odds&per_page=50`);
  console.log(day, `${games.length} matches, ${games.filter(g => g.odds?.length).length} with odds`);
}
