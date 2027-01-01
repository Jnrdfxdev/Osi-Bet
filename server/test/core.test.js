import test from 'node:test';
import assert from 'node:assert';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createQuota } from '../quotaManager.js';
import { createProvider } from '../provider.js';
import {
  predictFootball,
  selectTopPicks,
  extractQualifyingMarkets,
  toSportmonksMatchRecords,
  parseSportmonksOdds,
  MIN_ODDS,
  MAX_ODDS,
} from '../predictionEngine.js';
import { createApp } from '../app.js';

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'q-')), 'q.json');

const buildSportmonksHistory = () => {
  const pairs = [
    ['Arsenal', 'Wolves', 3, 0],
    ['Man City', 'Burnley', 3, 0],
    ['Liverpool', 'Sheffield', 2, 0],
    ['Chelsea', 'Luton', 2, 1],
    ['Tottenham', 'Bournemouth', 2, 1],
    ['Newcastle', 'Fulham', 2, 0],
    ['Aston Villa', 'Brentford', 2, 1],
  ];
  const rows = [];
  for (let i = 0; i < 6; i++) {
    const day = String(i + 10).padStart(2, '0');
    for (const [home, away, hg, ag] of pairs) {
      rows.push({
        id: rows.length + 1,
        league_id: 8,
        starting_at: `2026-10-${day} 15:00:00`,
        state_id: 5,
        participants: [
          { name: home, meta: { location: 'home' } },
          { name: away, meta: { location: 'away' } },
        ],
        scores: [
          { description: 'FULLTIME', score: { participant: 'home', goals: hg } },
          { description: 'FULLTIME', score: { participant: 'away', goals: ag } },
        ],
      });
    }
  }
  return rows;
};

test('quota stops at 90 and resets next UTC day', () => {
  let d = new Date('2026-12-30T23:00:00Z');
  const q = createQuota(tmp(), { football: 100 }, () => d);
  for (let i = 0; i < 90; i++) assert.ok(q.reserve('football'));
  assert.equal(q.reserve('football'), false);
  d = new Date('2026-12-31T00:00:00Z');
  assert.ok(q.reserve('football'));
});

test('missing token, then stale cache when quota is spent', async () => {
  const quota = createQuota(tmp(), { f: 2 });
  assert.equal((await createProvider({ name: 'f', baseUrl: 'https://x', quota })('a')).error, 'Sportmonks API token not set');
  const get = createProvider({
    name: 'f',
    baseUrl: 'https://x',
    key: 'k',
    quota,
    fetchFn: async () => new Response(JSON.stringify({ data: [1] })),
  });
  await get('a', {}, 0);
  assert.equal((await get('a', {}, -1)).stale, true);
});

test('Sportmonks score and odds parsers extract normalized data cleanly', () => {
  const history = buildSportmonksHistory();
  const records = toSportmonksMatchRecords(history);
  assert.equal(records.length, history.length);
  assert.equal(records[0].home, 'Arsenal');
  assert.equal(records[0].hg, 3);

  const parsed = parseSportmonksOdds({
    odds: [
      { market_id: 1, bookmaker_id: 2, label: 'Home', value: '1.52' },
      { market_id: 1, bookmaker_id: 2, label: 'Draw', value: '4.10' },
      { market_id: 2, bookmaker_id: 2, label: 'Home/Draw', value: '1.18' },
      { market_id: 14, bookmaker_id: 2, label: 'Yes', value: '1.72' },
      { market_id: 80, bookmaker_id: 2, label: 'Over', total: '2.5', value: '1.65' },
    ],
  });
  assert.equal(parsed.odds.home, 1.52);
  assert.equal(parsed.odds['1x'], 1.18);
  assert.equal(parsed.odds.btts, 1.72);
  assert.equal(parsed.odds.over25, 1.65);
});

test('prediction probabilities sum to 1 and odds band is strictly 1.30-1.80', () => {
  assert.equal(predictFootball([], 'A', 'B', '2026-01-01').status, 'unavailable');
  const ms = Array.from({ length: 6 }, (_, i) => ({ date: `2025-01-0${i + 1}`, home: 'A', away: 'B', hg: 2, ag: 1 }));
  const pred = predictFootball(ms, 'A', 'B', '2026-01-01');
  assert.ok(Math.abs(pred.markets['1x2'].home + pred.markets['1x2'].draw + pred.markets['1x2'].away - 1) < 1e-9);
  assert.ok(Math.abs(pred.markets.over25 + pred.markets.under25 - 1) < 1e-9);
  assert.ok(Math.abs(pred.markets.btts + pred.markets.bttsNo - 1) < 1e-9);

  const q = extractQualifyingMarkets(pred, {
    home: 1.29,
    draw: 3.4,
    '1x': 1.3,
    x2: 1.8,
    '12': 1.81,
    over25: 1.55,
  });
  assert.ok(q.length > 0);
  for (const market of q) {
    assert.ok(market.odds >= MIN_ODDS && market.odds <= MAX_ODDS);
  }
  assert.ok(!q.some(m => m.key === 'home'));
  assert.ok(!q.some(m => m.key === '12'));
});

test('health and leagues endpoints return football-only metadata', async () => {
  const s = createApp({}, { quotaFile: tmp() }).listen(0);
  const u = `http://127.0.0.1:${s.address().port}`;
  const health = await (await fetch(u + '/api/health')).json();
  assert.equal(health.ok, true);
  assert.equal(health.provider, 'sportmonks-v3');
  assert.equal(health.sport, 'football');

  const leagues = await (await fetch(u + '/api/football/leagues')).json();
  assert.equal(leagues.ok, true);
  assert.equal(leagues.leagues.length, 6);
  assert.equal((await fetch(u + '/api/admin/quota')).status, 404);
  s.close();
});

test('top-picks stays unanalyzed until POST /api/football/analyze is triggered', async () => {
  const unconfigured = createApp({}, { quotaFile: tmp() }).listen(0);
  const u1 = `http://127.0.0.1:${unconfigured.address().port}`;
  const today = new Date().toISOString().slice(0, 10);
  const r503 = await fetch(`${u1}/api/football/top-picks?date=${today}&league=8`);
  assert.equal(r503.status, 503);
  assert.equal((await r503.json()).configured, false);
  unconfigured.close();

  const history = buildSportmonksHistory();
  const pairs = [
    ['Arsenal', 'Wolves'],
    ['Man City', 'Burnley'],
    ['Liverpool', 'Sheffield'],
    ['Chelsea', 'Luton'],
    ['Tottenham', 'Bournemouth'],
    ['Newcastle', 'Fulham'],
    ['Aston Villa', 'Brentford'],
  ];
  const dayFixtures = pairs.map(([home, away], idx) => ({
    id: 200 + idx,
    league_id: 8,
    league: { id: 8, name: 'Premier League' },
    starting_at: `${today} 15:00:00`,
    state_id: 1,
    participants: [
      { name: home, meta: { location: 'home' } },
      { name: away, meta: { location: 'away' } },
    ],
    odds: [
      { market_id: 1, bookmaker_id: 2, label: 'Home', value: '1.52' },
      { market_id: 1, bookmaker_id: 2, label: 'Draw', value: '4.10' },
      { market_id: 80, bookmaker_id: 2, label: 'Over', total: '2.5', value: '1.65' },
      { market_id: 2, bookmaker_id: 2, label: 'Home/Draw', value: '1.18' },
    ],
  }));

  let apiCalls = 0;
  const mockFetch = async url => {
    apiCalls++;
    const u = new URL(url);
    if (u.pathname.includes('/fixtures/date/')) {
      return new Response(JSON.stringify({ data: dayFixtures }));
    }
    return new Response(JSON.stringify({ data: history, pagination: { has_more: false } }));
  };

  const configured = createApp(
    { SPORTMONKS_API_TOKEN: 'sm-test-token' },
    { fetchFn: mockFetch, quotaFile: tmp() }
  ).listen(0);
  const u2 = `http://127.0.0.1:${configured.address().port}`;

  // Before button press: GET returns analyzed: false with zero upstream API calls
  const preRes = await fetch(`${u2}/api/football/top-picks?date=${today}&league=8`);
  assert.equal(preRes.status, 200);
  const preData = await preRes.json();
  assert.equal(preData.ok, true);
  assert.equal(preData.analyzed, false);
  assert.equal(preData.picks.length, 0);
  assert.equal(apiCalls, 0);

  // Trigger analysis explicitly via POST /api/football/analyze
  const postRes = await fetch(`${u2}/api/football/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date: today, league: '8' }),
  });
  assert.equal(postRes.status, 200);
  const postData = await postRes.json();
  assert.equal(postData.ok, true);
  assert.equal(postData.analyzed, true);
  assert.equal(postData.provider, 'sportmonks-v3');
  assert.equal(postData.picks.length, 5);
  for (const item of postData.picks) {
    assert.ok(item.pick.odds >= 1.3 && item.pick.odds <= 1.8);
    assert.equal(item.pick.oddsSource, 'bookmaker');
  }

  // Subsequent GET returns saved analyzed picks
  const savedRes = await fetch(`${u2}/api/football/top-picks?date=${today}&league=8`);
  const savedData = await savedRes.json();
  assert.equal(savedData.analyzed, true);
  assert.equal(savedData.picks.length, 5);

  // Future +3 day can also be pre-analyzed explicitly
  const plus3 = new Date();
  plus3.setUTCDate(plus3.getUTCDate() + 3);
  const plus3Iso = plus3.toISOString().slice(0, 10);
  const futRes = await fetch(`${u2}/api/football/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date: plus3Iso, league: 'all' }),
  });
  assert.equal(futRes.status, 200);
  assert.equal((await futRes.json()).analyzed, true);

  configured.close();
});

test('selectTopPicks enforces unique top 5 cap and mixes distinct leagues first', () => {
  const ms = Array.from({ length: 6 }, (_, i) => ({ date: `2025-01-0${i + 1}`, home: 'A', away: 'B', hg: 2, ag: 1 }));
  const pred = predictFootball(ms, 'A', 'B', '2026-01-01');
  const entries = [
    { fixture: { id: 1, home: 'A', away: 'B', league: { id: 8, name: 'Premier League' } }, prediction: pred, bookmakerOdds: { home: 1.45 }, bookmakerName: 'Book' },
    { fixture: { id: 2, home: 'A', away: 'B', league: { id: 8, name: 'Premier League' } }, prediction: pred, bookmakerOdds: { home: 1.46 }, bookmakerName: 'Book' },
    { fixture: { id: 3, home: 'A', away: 'B', league: { id: 8, name: 'Premier League' } }, prediction: pred, bookmakerOdds: { home: 1.47 }, bookmakerName: 'Book' },
    { fixture: { id: 4, home: 'A', away: 'B', league: { id: 564, name: 'La Liga' } }, prediction: pred, bookmakerOdds: { home: 1.55 }, bookmakerName: 'Book' },
    { fixture: { id: 5, home: 'A', away: 'B', league: { id: 384, name: 'Serie A' } }, prediction: pred, bookmakerOdds: { home: 1.58 }, bookmakerName: 'Book' },
    { fixture: { id: 6, home: 'A', away: 'B', league: { id: 82, name: 'Bundesliga' } }, prediction: pred, bookmakerOdds: { home: 1.60 }, bookmakerName: 'Book' },
    { fixture: { id: 7, home: 'A', away: 'B', league: { id: 301, name: 'Ligue 1' } }, prediction: pred, bookmakerOdds: { home: 1.62 }, bookmakerName: 'Book' },
  ];
  const top = selectTopPicks(entries);
  assert.equal(top.length, 5);
  assert.deepEqual(top.map(p => p.rank), [1, 2, 3, 4, 5]);
  assert.equal(new Set(top.map(p => p.fixture.league.id)).size, 5);
});

test('leagues endpoint dynamically loads active leagues from Sportmonks plan', async () => {
  const mockFetch = async url => {
    const u = new URL(url);
    if (u.pathname.endsWith('/leagues')) {
      return new Response(
        JSON.stringify({
          data: [
            { id: 8, name: 'Premier League', country: { name: 'England' }, image_path: 'https://cdn.example/pl.png' },
            { id: 501, name: 'Premiership', country: { name: 'Scotland' }, image_path: 'https://cdn.example/sco.png' },
          ],
        })
      );
    }
    return new Response(JSON.stringify({ data: [] }));
  };

  const s = createApp(
    { SPORTMONKS_API_TOKEN: 'sm-test-token' },
    { fetchFn: mockFetch, quotaFile: tmp() }
  ).listen(0);
  const u = `http://127.0.0.1:${s.address().port}`;
  const res = await (await fetch(u + '/api/football/leagues')).json();
  assert.equal(res.ok, true);
  assert.equal(res.leagues.length, 2);
  assert.equal(res.leagues[1].id, 501);
  assert.equal(res.leagues[1].country, 'Scotland');
  s.close();
});

test('requireBookmakerOdds excludes model-derived odds completely', () => {
  const ms = Array.from({ length: 6 }, (_, i) => ({ date: `2025-01-0${i + 1}`, home: 'A', away: 'B', hg: 2, ag: 1 }));
  const pred = predictFootball(ms, 'A', 'B', '2026-01-01');
  const withoutBook = extractQualifyingMarkets(pred, {}, { requireBookmakerOdds: true });
  assert.equal(withoutBook.length, 0);

  const bmMap = new Map([[9, 'Betfair'], [2, 'bet365'], [15, '1xBet']]);
  const parsed = parseSportmonksOdds(
    {
      odds: [
        { market_id: 1, bookmaker_id: 9, label: 'Home', value: '1.50' },
        { market_id: 1, bookmaker_id: 2, label: 'Home', value: '1.52' },
        { market_id: 1, bookmaker_id: 15, label: 'Home', value: '1.55' },
        { market_id: 80, bookmaker_id: 15, label: 'Over', total: '2.5', value: '1.70', stopped: true },
      ],
    },
    bmMap
  );
  assert.equal(parsed.odds.home, 1.55);
  assert.equal(parsed.bookmakerByMarket.home, '1xBet');
  assert.equal(parsed.odds.over25, undefined);
  assert.equal(parsed.quotesByMarket.home.length, 3);
});

test('Dixon-Coles model outputs ratings, xG, form, H2H, devigged edge, EV%, and Quarter-Kelly', async () => {
  const { devigMarketGroup } = await import('../predictionEngine.js');
  const devig = devigMarketGroup({ home: 1.5, draw: 4.2, away: 6.5 });
  assert.ok(devig.overroundPct > 0);
  const probSum = devig.fairProbs.home + devig.fairProbs.draw + devig.fairProbs.away;
  assert.ok(Math.abs(probSum - 1) < 1e-9);

  const ms = Array.from({ length: 8 }, (_, i) => ({
    date: `2026-10-${String(i + 1).padStart(2, '0')}T15:00:00Z`,
    home: i % 2 === 0 ? 'Arsenal' : 'Chelsea',
    away: i % 2 === 0 ? 'Chelsea' : 'Arsenal',
    hg: i % 2 === 0 ? 2 : 1,
    ag: 0,
  }));
  const pred = predictFootball(ms, 'Arsenal', 'Chelsea', '2026-12-30T15:00:00Z');
  assert.equal(pred.status, 'ok');
  assert.ok(pred.ratings.homeAttack > 0 && pred.ratings.awayDefense > 0);
  assert.ok(pred.expectedGoals.total > 0);
  assert.equal(pred.form.home.length, 5);
  assert.equal(pred.h2h.matches, 5);

  const q = extractQualifyingMarkets(
    pred,
    { home: 1.55, draw: 4.1, away: 6.2 },
    { requireBookmakerOdds: true }
  );
  assert.ok(q.length > 0);
  assert.ok(Number.isFinite(q[0].fairOdds));
  assert.ok(Number.isFinite(q[0].evPct));
  assert.ok(Number.isFinite(q[0].kellyPct) && q[0].kellyPct >= 0 && q[0].kellyPct <= 5);
});

test('evaluatePickOutcome settles Won, Lost, Void, Live, and Pending picks accurately', async () => {
  const { evaluatePickOutcome, summarizeOutcomes } = await import('../predictionEngine.js');
  assert.equal(evaluatePickOutcome('home', { home: 2, away: 1 }, 'FT').state, 'won');
  assert.equal(evaluatePickOutcome('home', { home: 1, away: 1 }, 'FT').state, 'lost');
  assert.equal(evaluatePickOutcome('x2', { home: 1, away: 1 }, 'FT').state, 'won');
  assert.equal(evaluatePickOutcome('over25', { home: 2, away: 1 }, 'FT').state, 'won');
  assert.equal(evaluatePickOutcome('over25', { home: 1, away: 1 }, 'FT').state, 'lost');
  assert.equal(evaluatePickOutcome('btts', { home: 1, away: 2 }, 'FT').state, 'won');
  assert.equal(evaluatePickOutcome('bttsNo', { home: 2, away: 0 }, 'FT').state, 'won');
  assert.equal(evaluatePickOutcome('home', null, 'PST').state, 'void');
  const liveHit = evaluatePickOutcome('over25', { home: 2, away: 1 }, '2H');
  assert.equal(liveHit.label, 'Live');
  assert.equal(liveHit.currentHit, true);
  const liveMiss = evaluatePickOutcome('over25', { home: 0, away: 0 }, '1H');
  assert.equal(liveMiss.label, 'Live');
  assert.equal(liveMiss.currentHit, false);
  assert.equal(evaluatePickOutcome('home', null, 'NS').state, 'pending');

  const summary = summarizeOutcomes([
    { pick: { odds: 1.6 }, outcome: { state: 'won' } },
    { pick: { odds: 1.5 }, outcome: { state: 'lost' } },
    { pick: { odds: 1.7 }, outcome: { state: 'pending' } },
  ]);
  assert.equal(summary.won, 1);
  assert.equal(summary.lost, 1);
  assert.equal(summary.settled, 2);
  assert.equal(summary.winRatePct, 50);
  assert.equal(summary.roiPct, -20);
});

test('predictFootball returns topScorelines and formStats; API enforces 5-day history limit', async () => {
  const ms = Array.from({ length: 8 }, (_, i) => ({
    date: `2026-10-${String(i + 1).padStart(2, '0')}T15:00:00Z`,
    home: i % 2 === 0 ? 'Arsenal' : 'Chelsea',
    away: i % 2 === 0 ? 'Chelsea' : 'Arsenal',
    hg: i % 2 === 0 ? 2 : 1,
    ag: 1,
  }));
  const pred = predictFootball(ms, 'Arsenal', 'Chelsea', '2026-12-30T15:00:00Z');
  assert.equal(pred.topScorelines.length, 4);
  assert.ok(pred.topScorelines[0].score.includes('-'));
  assert.ok(pred.formStats.home.gfAvg > 0);

  const s = createApp({ SPORTMONKS_API_TOKEN: 'sm-test-token' }, { quotaFile: tmp() }).listen(0);
  const u = `http://127.0.0.1:${s.address().port}`;
  const old = new Date();
  old.setUTCDate(old.getUTCDate() - 10);
  const oldIso = old.toISOString().slice(0, 10);
  const r = await fetch(`${u}/api/football/top-picks?date=${oldIso}&league=all`);
  assert.equal(r.status, 400);

  const tooFar = new Date();
  tooFar.setUTCDate(tooFar.getUTCDate() + 4);
  const tooFarIso = tooFar.toISOString().slice(0, 10);
  const rFut = await fetch(`${u}/api/football/top-picks?date=${tooFarIso}&league=all`);
  assert.equal(rFut.status, 400);
  s.close();
});
