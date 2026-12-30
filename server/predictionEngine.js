export const MODEL_VERSION = 'poisson-0.1';
const MIN = 5;
const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
const pois = l => { const p = [Math.exp(-l)]; for (let k = 1; k <= 10; k++) p.push(p[k - 1] * l / k); return p; };
// matches: {date, home, away, hg, ag}. Only matches before kickoff are used.
export function predictFootball(matches, home, away, kickoff) {
  const past = matches.filter(m => new Date(m.date) < new Date(kickoff) && Number.isFinite(m.hg) && Number.isFinite(m.ag));
  const h = past.filter(m => m.home === home).slice(-10), a = past.filter(m => m.away === away).slice(-10);
  if (h.length < MIN || a.length < MIN) return { status: 'unavailable', message: 'Market unavailable for this match' };
  const ph = pois((avg(h.map(m => m.hg)) + avg(a.map(m => m.hg))) / 2);
  const pa = pois((avg(a.map(m => m.ag)) + avg(h.map(m => m.ag))) / 2);
  let H = 0, D = 0, A = 0, over = 0, btts = 0, total = 0;
  ph.forEach((x, i) => pa.forEach((y, j) => {
    const p = x * y; total += p;
    if (i > j) H += p; else if (i === j) D += p; else A += p;
    if (i + j > 2) over += p;
    if (i && j) btts += p;
  }));
  const n = v => v / total;
  return { status: 'ok', modelVersion: MODEL_VERSION, createdAt: new Date().toISOString(),
    coverage: { home: h.length, away: a.length },
    markets: { '1x2': { home: n(H), draw: n(D), away: n(A) }, over25: n(over), btts: n(btts) } };
}
