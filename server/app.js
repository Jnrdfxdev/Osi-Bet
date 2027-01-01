import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createQuota } from './quotaManager.js';
import { createProvider } from './provider.js';
import {
  MIN_ODDS,
  MAX_ODDS,
  TOP_PICKS_LIMIT,
  MODEL_VERSION,
  predictFootball,
  selectTopPicks,
  extractSportmonksTeams,
  extractSportmonksScores,
  toSportmonksMatchRecords,
  parseSportmonksOdds,
  evaluatePickOutcome,
  summarizeOutcomes,
} from './predictionEngine.js';

export const HISTORY_DAYS = 5;
export const FUTURE_DAYS = 3;

export const DEFAULT_LEAGUES = [
  { id: 8, name: 'Premier League', country: 'England' },
  { id: 9, name: 'Championship', country: 'England' },
  { id: 564, name: 'La Liga', country: 'Spain' },
  { id: 384, name: 'Serie A', country: 'Italy' },
  { id: 82, name: 'Bundesliga', country: 'Germany' },
  { id: 301, name: 'Ligue 1', country: 'France' },
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const todayUtc = () => new Date().toISOString().slice(0, 10);

const shiftDate = (dateStr, days) => {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const validateDateWindow = date => {
  if (!DATE_RE.test(date)) {
    return { ok: false, error: 'Invalid date format (expected YYYY-MM-DD)' };
  }
  const today = todayUtc();
  const minDate = shiftDate(today, -HISTORY_DAYS);
  const maxDate = shiftDate(today, FUTURE_DAYS);
  if (date < minDate || date > maxDate) {
    return {
      ok: false,
      error: `Date must be between ${minDate} and ${maxDate} (last ${HISTORY_DAYS} days to next ${FUTURE_DAYS} days).`,
    };
  }
  return { ok: true, minDate, maxDate };
};

const toIsoStartingAt = raw => {
  if (!raw) return null;
  if (typeof raw === 'number') return new Date(raw * 1000).toISOString();
  const s = String(raw);
  return s.includes('T') ? s : `${s.replace(' ', 'T')}Z`;
};

const statusLabelForState = stateId => {
  const map = {
    1: { short: 'NS', long: 'Not Started' },
    2: { short: '1H', long: 'In Play' },
    3: { short: 'HT', long: 'Half Time' },
    4: { short: '2H', long: 'In Play' },
    5: { short: 'FT', long: 'Full Time' },
    6: { short: 'ET', long: 'Extra Time' },
    7: { short: 'AET', long: 'After Extra Time' },
    8: { short: 'FT_PEN', long: 'After Penalties' },
    10: { short: 'PST', long: 'Postponed' },
    11: { short: 'SUSP', long: 'Suspended' },
    12: { short: 'CANC', long: 'Cancelled' },
    15: { short: 'ABD', long: 'Abandoned' },
    17: { short: 'AWD', long: 'Awarded' },
  };
  return map[Number(stateId)] || { short: 'SCH', long: 'Scheduled' };
};

// Sportmonks names -> the codes used for settlement
const CANON = {
  FTP: 'FT_PEN', FT_PEN: 'FT_PEN', POST: 'PST', POSTP: 'PST', POSTPONED: 'PST', CANCL: 'CANC', CANCELLED: 'CANC',
  ABAN: 'ABD', ABANDONED: 'ABD', SUSPENDED: 'SUSP', INTERRUPTED: 'INTR', AWARDED: 'AWD',
  INPLAY_1ST_HALF: '1H', INPLAY_2ND_HALF: '2H', INPLAY_ET: 'ET', INPLAY_PENALTIES: 'PEN', BRK: 'BREAK',
};

const normalizeStatusFromState = (stateObj, stateId, scoreObj) => {
  for (const raw of [stateObj?.developer_name, stateObj?.state, stateObj?.short_name]) {
    const code = CANON[String(raw || '').toUpperCase()];
    if (code) return { short: code, long: stateObj?.name || code };
  }
  const short = String(stateObj?.short_name || '').trim().toUpperCase();
  if (short) return { short, long: stateObj?.name || short };
  const dev = String(stateObj?.developer_name || '').trim().toUpperCase();
  if (dev.includes('FT_PEN')) return { short: 'FT_PEN', long: 'After Penalties' };
  if (dev.includes('AET') || dev.includes('AFTER_EXTRA')) return { short: 'AET', long: 'After Extra Time' };
  if (dev === 'FT' || dev.includes('FULLTIME')) return { short: 'FT', long: 'Full Time' };
  if (dev === 'HT' || dev.includes('HALF_TIME')) return { short: 'HT', long: 'Half Time' };
  if (dev.includes('INPLAY') || dev.includes('1ST_HALF') || dev.includes('2ND_HALF') || dev.includes('ET')) {
    return { short: 'LIVE', long: stateObj?.name || 'In Play' };
  }
  if (dev.includes('NS') || dev.includes('NOT_STARTED')) return { short: 'NS', long: 'Not Started' };
  if (dev.includes('POSTP')) return { short: 'PST', long: 'Postponed' };
  if (dev.includes('CANCEL')) return { short: 'CANC', long: 'Cancelled' };
  if (dev.includes('ABANDON')) return { short: 'ABD', long: 'Abandoned' };
  if (dev.includes('SUSP')) return { short: 'SUSP', long: 'Suspended' };

  const mapped = statusLabelForState(stateId);
  if (mapped.short === 'SCH' && scoreObj && Number.isFinite(scoreObj.home) && Number.isFinite(scoreObj.away)) {
    return { short: 'LIVE', long: 'In Play' };
  }
  return mapped;
};

const normalizeSportmonksFixture = (f, leagueMetaMap) => {
  const leagueId = Number(f?.league_id ?? f?.league?.id ?? 0);
  const meta = leagueMetaMap.get(leagueId);
  const { homeName, homeLogo, awayName, awayLogo } = extractSportmonksTeams(f);
  const { hg, ag } = extractSportmonksScores(f);
  const score = Number.isFinite(hg) && Number.isFinite(ag) ? { home: hg, away: ag } : null;
  const statusInfo = normalizeStatusFromState(f?.state, f?.state_id, score);

  return {
    id: f?.id ?? `${leagueId}-${homeName}-${awayName}`,
    date: toIsoStartingAt(f?.starting_at || f?.starting_at_timestamp),
    status: statusInfo.short,
    statusLong: statusInfo.long,
    venue: f?.venue?.name || null,
    league: {
      id: leagueId,
      name: f?.league?.name || meta?.name || `League ${leagueId}`,
      country: f?.league?.country?.name || meta?.country || '',
      imagePath: f?.league?.image_path || meta?.imagePath || null,
    },
    home: homeName || 'Home',
    homeLogo,
    away: awayName || 'Away',
    awayLogo,
    score,
  };
};

const loadAnalysisStore = filePath => {
  const store = new Map();
  if (!filePath) return store;
  try {
    if (!fs.existsSync(filePath)) return store;
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (raw && typeof raw === 'object') {
      for (const [key, val] of Object.entries(raw)) {
        if (val && typeof val === 'object') store.set(key, val);
      }
    }
  } catch (e) {
    fs.copyFileSync(filePath, `${filePath}.corrupt-${Date.now()}`); // keep it for recovery
    console.error('Saved picks file unreadable:', e.message);
  }
  return store;
};

const saveAnalysisStore = (filePath, store) => {
  if (!filePath) return;
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${filePath}.tmp`, JSON.stringify(Object.fromEntries(store)), 'utf8');
    fs.renameSync(`${filePath}.tmp`, filePath);
  } catch {
    // ignore write failure
  }
};

export function createApp(
  env = process.env,
  { fetchFn = fetch, quotaFile = 'data/quota.json', cacheFile = null, analysisFile = null, history = null } = {}
) {
  const limits = { football: 3000 };
  const quota = createQuota(quotaFile, limits);
  const sharedCache = new Map();
  const effectiveCacheFile =
    cacheFile ?? (quotaFile === 'data/quota.json' ? 'data/http-cache.json' : null);
  const effectiveAnalysisFile =
    analysisFile ?? (quotaFile === 'data/quota.json' ? 'data/analysis-cache.json' : null);

  const analysisStore = loadAnalysisStore(effectiveAnalysisFile);
  for (const [key, value] of history?.entries ?? []) analysisStore.set(key, value);

  const persist = async key => {
    saveAnalysisStore(effectiveAnalysisFile, analysisStore);
    try {
      await history?.save(key, analysisStore.get(key));
    } catch (e) {
      console.error(`Could not save ${key} to Firestore:`, e.message);
    }
  };

  const sportmonksToken = env.SPORTMONKS_API_TOKEN;

  const football = createProvider({
    name: 'football',
    baseUrl: 'https://api.sportmonks.com/v3/football',
    key: sportmonksToken,
    quota,
    ttlCache: sharedCache,
    cacheFile: effectiveCacheFile,
    fetchFn,
  });

  const oddsMeta = createProvider({
    name: 'football',
    baseUrl: 'https://api.sportmonks.com/v3/odds',
    key: sportmonksToken,
    quota,
    ttlCache: sharedCache,
    cacheFile: effectiveCacheFile,
    fetchFn,
  });

  const getBookmakerMap = async () => {
    const map = new Map();
    if (!sportmonksToken) return map;
    for (let page = 1; page <= 2; page++) {
      const res = await oddsMeta('bookmakers', { per_page: 50, page }, 24 * 60 * 60e3);
      if (!res.ok || !Array.isArray(res.data) || !res.data.length) break;
      for (const bm of res.data) {
        const id = Number(bm?.id);
        const name = String(bm?.name || '').trim();
        if (id > 0 && name) map.set(id, name);
      }
      if (!res.pagination?.has_more) break;
    }
    return map;
  };

  const getAvailableLeagues = async () => {
    const metaMap = new Map(DEFAULT_LEAGUES.map(l => [l.id, l]));
    if (!sportmonksToken) {
      return { list: DEFAULT_LEAGUES, map: metaMap };
    }
    const res = await football('leagues', { include: 'country', per_page: 50 }, 24 * 60 * 60e3);
    if (!res.ok || !Array.isArray(res.data) || !res.data.length) {
      return { list: DEFAULT_LEAGUES, map: metaMap };
    }
    const list = res.data.map(l => ({
      id: Number(l.id),
      name: l.name || `League ${l.id}`,
      country: l.country?.name || '',
      imagePath: l.image_path || null,
    }));
    const map = new Map(list.map(l => [l.id, l]));
    return { list, map };
  };

  const fetchDay = async (date, params, ttl) => {
    const data = [];
    for (let page = 1; page <= 20; page++) {
      const r = await football(`fixtures/date/${date}`, { ...params, page }, ttl);
      if (!r.ok) return { ok: page > 1, data, error: r.error, partial: true };
      data.push(...(Array.isArray(r.data) ? r.data : []));
      if (!r.pagination?.has_more) return { ok: true, data, cached: r.cached };
    }
    return { ok: true, data, partial: true };
  };

  const refreshSavedOutcomes = async entry => {
    if (!entry || !Array.isArray(entry.picks) || !entry.picks.length) return entry;
    if (entry.date > todayUtc()) return entry;

    const hasOpen = entry.picks.some(
      item => !['won', 'lost', 'void'].includes(item?.outcome?.state)
    );
    if (!hasOpen) return entry;

    const { map: leagueMetaMap } = await getAvailableLeagues();
    const params = {
      include: 'participants;league;scores;state',
      per_page: 50,
    };
    if (entry.league && entry.league !== 'all') {
      params.filters = `fixtureLeagues:${Number(entry.league)}`;
    }

    const r = await fetchDay(entry.date, params, 3 * 60e3);
    if (!r.ok || !Array.isArray(r.data)) return entry;

    const byId = new Map();
    for (const raw of r.data) {
      const normalized = normalizeSportmonksFixture(raw, leagueMetaMap);
      byId.set(String(normalized.id), normalized);
    }

    const updatedPicks = entry.picks.map(item => {
      const latest = byId.get(String(item.fixture.id));
      if (!latest) return item;
      const mergedFixture = {
        ...item.fixture,
        status: latest.status,
        statusLong: latest.statusLong,
        score: latest.score ?? item.fixture.score,
      };
      return {
        ...item,
        fixture: mergedFixture,
        outcome: evaluatePickOutcome(item.pick.key, mergedFixture.score, mergedFixture.status),
      };
    });

    const updated = {
      ...entry,
      picks: updatedPicks,
      record: summarizeOutcomes(updatedPicks),
    };
    const key = `${entry.date}|${entry.league || 'all'}`;
    analysisStore.set(key, updated);
    await persist(key);
    return updated;
  };

  const runAnalysisForDate = async (date, leagueParam) => {
    const prev = analysisStore.get(`${date}|${leagueParam}`);
    if (prev?.picks?.some(p => Date.parse(p.fixture.date) <= Date.now())) {
      return { status: 200, body: { ...(await refreshSavedOutcomes(prev)), locked: true } };
    }
    const [{ list: planLeaguesList, map: leagueMetaMap }, bookmakerMap] = await Promise.all([
      getAvailableLeagues(),
      getBookmakerMap(),
    ]);

    const dayParams = {
      include: 'participants;league;scores;state;odds',
      per_page: 50,
    };

    if (leagueParam !== 'all') {
      const parsedLeague = Number(leagueParam);
      if (!Number.isInteger(parsedLeague) || parsedLeague <= 0) {
        return { status: 400, body: { ok: false, error: 'Invalid league id' } };
      }
      dayParams.filters = `fixtureLeagues:${parsedLeague}`;
    }

    const warnings = [];
    const dayFixtures = [];
    const dayRes = await fetchDay(date, dayParams, 15 * 60e3);
    if (!dayRes.ok) {
      return {
        status: 503,
        body: { ok: false, configured: true, analyzed: false, date, league: leagueParam, error: dayRes.error, picks: [] },
      };
    }
    dayFixtures.push(...dayRes.data);
    if (dayRes.partial) warnings.push('Some matches for this day could not be loaded.');

    const analyzedAt = new Date().toISOString();

    if (!dayFixtures.length) {
      const payload = {
        ok: true,
        configured: true,
        analyzed: true,
        analyzedAt,
        provider: 'sportmonks-v3',
        date,
        league: leagueParam,
        oddsRange: { min: MIN_ODDS, max: MAX_ODDS },
        limit: TOP_PICKS_LIMIT,
        totalFixtures: 0,
        analyzedCount: 0,
        qualifiedCount: 0,
        leaguesCovered: 0,
        planLeagues: planLeaguesList.map(l => ({ id: l.id, name: l.name, country: l.country })),
        activeLeaguesToday: [],
        availableBookmakers: [],
        oddsMode: 'live-bookmaker-only',
        modelVersion: MODEL_VERSION,
        record: summarizeOutcomes([]),
        picks: [],
        warnings,
      };
      analysisStore.set(`${date}|${leagueParam}`, payload);
      await persist(`${date}|${leagueParam}`);
      return { status: 200, body: payload };
    }

    const countsByLeague = new Map();
    for (const f of dayFixtures) {
      const lid = Number(f?.league_id ?? f?.league?.id);
      if (lid > 0) countsByLeague.set(lid, (countsByLeague.get(lid) || 0) + 1);
    }
    const activeLeagueIds = [...countsByLeague.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([lid]) => lid);

    const activeLeaguesToday = activeLeagueIds.map(id => {
      const meta = leagueMetaMap.get(id);
      return {
        id,
        name: meta?.name || `League ${id}`,
        country: meta?.country || '',
        fixtures: countsByLeague.get(id) || 0,
      };
    });

    // Always anchor history strictly before `min(date, todayUtc())` so future days (+1..+3)
    // only learn from real completed matches up through yesterday.
    const today = todayUtc();
    const historyAnchor = date > today ? today : date;
    const windows = [
      { start: shiftDate(historyAnchor, -90), end: shiftDate(historyAnchor, -1) },
      { start: shiftDate(historyAnchor, -180), end: shiftDate(historyAnchor, -91) },
    ];
    const historyByLeague = new Map();

    for (const lid of activeLeagueIds) {
      const seenIds = new Set();
      const rawHistory = [];
      for (const win of windows) {
        for (let page = 1; page <= 4; page++) {
          const histRes = await football(
            `fixtures/between/${win.start}/${win.end}`,
            {
              include: 'participants;scores',
              filters: `fixtureLeagues:${lid}`,
              per_page: 50,
              page,
            },
            6 * 60 * 60e3
          );
          if (!histRes.ok) {
            warnings.push(`${leagueMetaMap.get(lid)?.name || `League ${lid}`}: ${histRes.error}`);
            break;
          }
          const batch = Array.isArray(histRes.data) ? histRes.data : [];
          for (const item of batch) {
            const key = item?.id;
            if (key != null && seenIds.has(key)) continue;
            if (key != null) seenIds.add(key);
            rawHistory.push(item);
          }
          if (!histRes.pagination?.has_more || batch.length === 0) break;
        }
      }
      historyByLeague.set(lid, toSportmonksMatchRecords(rawHistory));
    }

    const entries = [];
    const availableBookmakersSet = new Set();
    let analyzedCount = 0;

    for (const rawFixture of dayFixtures) {
      const fixture = normalizeSportmonksFixture(rawFixture, leagueMetaMap);
      if (!['NS', 'SCH', 'TBA'].includes(fixture.status) || !(Date.parse(fixture.date) > Date.now())) continue;
      const history = historyByLeague.get(fixture.league.id);
      if (!history || !history.length) continue;

      const kickoff = fixture.date || `${date}T23:59:59Z`;
      const prediction = predictFootball(history, fixture.home, fixture.away, kickoff);
      if (prediction.status === 'ok') analyzedCount++;

      const parsedOdds = parseSportmonksOdds(rawFixture, bookmakerMap);
      for (const bm of parsedOdds.availableBookmakers) {
        availableBookmakersSet.add(bm);
      }

      entries.push({
        fixture,
        prediction,
        bookmakerOdds: parsedOdds.odds,
        bookmakerName: parsedOdds.bookmakerName,
        bookmakerByMarket: parsedOdds.bookmakerByMarket,
        quotesByMarket: parsedOdds.quotesByMarket,
      });
    }

    if (!dayFixtures.some(f => Array.isArray(f?.odds) && f.odds.length)) {
      warnings.unshift('Sportmonks returned no odds for these matches. Check that your plan includes odds.');
    }

    const picks = selectTopPicks(entries, {
      minOdds: MIN_ODDS,
      maxOdds: MAX_ODDS,
      limit: TOP_PICKS_LIMIT,
      requireBookmakerOdds: true,
    }).map(item => ({
      ...item,
      outcome: evaluatePickOutcome(item.pick.key, item.fixture.score, item.fixture.status),
    }));

    const record = summarizeOutcomes(picks);
    const uniquePickLeagues = new Set(picks.map(p => p.fixture.league.id)).size;
    const qualifiedCount = entries.filter(
      e =>
        e.prediction?.status === 'ok' &&
        selectTopPicks([e], {
          minOdds: MIN_ODDS,
          maxOdds: MAX_ODDS,
          limit: 1,
          requireBookmakerOdds: true,
        }).length > 0
    ).length;

    const payload = {
      ok: true,
      configured: true,
      analyzed: true,
      analyzedAt,
      provider: 'sportmonks-v3',
      date,
      league: leagueParam,
      oddsRange: { min: MIN_ODDS, max: MAX_ODDS },
      limit: TOP_PICKS_LIMIT,
      totalFixtures: dayFixtures.length,
      analyzedCount,
      qualifiedCount,
      leaguesCovered: uniquePickLeagues,
      planLeagues: planLeaguesList.map(l => ({ id: l.id, name: l.name, country: l.country })),
      activeLeaguesToday,
      availableBookmakers: [...availableBookmakersSet],
      oddsMode: 'live-bookmaker-only',
      modelVersion: MODEL_VERSION,
      record,
      picks,
      warnings,
    };

    analysisStore.set(`${date}|${leagueParam}`, payload);
    await persist(`${date}|${leagueParam}`);
    return { status: 200, body: payload };
  };

  const running = new Map();
  const app = express();
  app.use(express.json({ limit: '16kb' }));
  const appOrigins = ['https://localhost', 'capacitor://localhost'];
  app.use('/api', (req, res, next) => {
    if (appOrigins.includes(req.headers.origin)) {
      res.set('Access-Control-Allow-Origin', req.headers.origin);
      res.set('Access-Control-Allow-Headers', 'Content-Type');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  app.get('/api/health', (_q, res) =>
    res.json({
      ok: true,
      app: 'Osi-Bet',
      sport: 'football',
      provider: 'sportmonks-v3',
      configured: Boolean(sportmonksToken),
      day: todayUtc(),
      time: new Date().toISOString(),
    })
  );

  app.get('/api/football/leagues', async (_q, res) => {
    const { list } = await getAvailableLeagues();
    res.json({ ok: true, provider: 'sportmonks-v3', leagues: list });
  });

  app.get('/api/football/bookmakers', async (_q, res) => {
    const map = await getBookmakerMap();
    const bookmakers = [...map.entries()].map(([id, name]) => ({ id, name }));
    res.json({ ok: true, provider: 'sportmonks-v3', bookmakers });
  });

  app.get('/api/football/fixtures', async (req, res) => {
    const leagueParam = String(req.query.league || 'all').toLowerCase();
    const date = String(req.query.date || todayUtc());

    const check = validateDateWindow(date);
    if (!check.ok) {
      return res.status(400).json({ ok: false, error: check.error });
    }

    if (!sportmonksToken) {
      return res.status(503).json({
        ok: false,
        configured: false,
        error: 'SPORTMONKS_API_TOKEN is not configured.',
        fixtures: [],
      });
    }

    const { map: leagueMetaMap } = await getAvailableLeagues();
    const params = {
      include: 'participants;league;scores;state',
      per_page: 50,
    };

    if (leagueParam !== 'all') {
      const leagueId = Number(leagueParam);
      if (!Number.isInteger(leagueId) || leagueId <= 0) {
        return res.status(400).json({ ok: false, error: 'Invalid league id' });
      }
      params.filters = `fixtureLeagues:${leagueId}`;
    }

    const r = await fetchDay(date, params, 15 * 60e3);
    if (!r.ok) {
      return res.status(503).json({ ok: false, error: r.error, fixtures: [] });
    }

    const fixtures = (Array.isArray(r.data) ? r.data : []).map(f =>
      normalizeSportmonksFixture(f, leagueMetaMap)
    );
    res.json({
      ok: true,
      configured: true,
      date,
      league: leagueParam,
      provider: 'sportmonks-v3',
      fixtures,
      cached: Boolean(r.cached),
    });
  });

  app.get('/api/football/record', async (_q, res) => {
    const saved = [...analysisStore.values()].filter(e => e.league === 'all' && e.picks?.length);
    const entries = [];
    for (const e of saved) entries.push(sportmonksToken ? await refreshSavedOutcomes(e) : e);
    const since = shiftDate(todayUtc(), -29);
    const tally = list => summarizeOutcomes(
      list.flatMap(e => e.picks.filter(p => Date.parse(e.analyzedAt) < Date.parse(p.fixture.date)))
    );
    res.json({ ok: true, last30: tally(entries.filter(e => e.date >= since)), allTime: tally(entries) });
  });

  // Returns saved analysis if already run via button press; otherwise returns analyzed: false
  // without triggering any automatic Sportmonks analysis.
  app.get('/api/football/top-picks', async (req, res) => {
    const date = String(req.query.date || todayUtc());
    const leagueParam = String(req.query.league || 'all').toLowerCase();

    const check = validateDateWindow(date);
    if (!check.ok) {
      return res.status(400).json({
        ok: false,
        error: check.error,
        picks: [],
      });
    }

    if (!sportmonksToken) {
      return res.status(503).json({
        ok: false,
        configured: false,
        analyzed: false,
        provider: 'sportmonks-v3',
        date,
        league: leagueParam,
        oddsRange: { min: MIN_ODDS, max: MAX_ODDS },
        limit: TOP_PICKS_LIMIT,
        modelVersion: MODEL_VERSION,
        error: 'SPORTMONKS_API_TOKEN is not configured.',
        picks: [],
      });
    }

    if (leagueParam !== 'all') {
      const parsedLeague = Number(leagueParam);
      if (!Number.isInteger(parsedLeague) || parsedLeague <= 0) {
        return res.status(400).json({ ok: false, error: 'Invalid league id', picks: [] });
      }
    }

    const key = `${date}|${leagueParam}`;
    const saved = analysisStore.get(key);
    if (!saved) {
      return res.json({
        ok: true,
        configured: true,
        analyzed: false,
        provider: 'sportmonks-v3',
        date,
        league: leagueParam,
        oddsRange: { min: MIN_ODDS, max: MAX_ODDS },
        limit: TOP_PICKS_LIMIT,
        oddsMode: 'live-bookmaker-only',
        modelVersion: MODEL_VERSION,
        record: summarizeOutcomes([]),
        picks: [],
      });
    }

    const refreshed = await refreshSavedOutcomes(saved);
    return res.json({ ...refreshed, ok: true, configured: true, analyzed: true });
  });

  // Explicit on-demand analysis triggered by clicking the Analyze button.
  app.post('/api/football/analyze', async (req, res) => {
    const date = String(req.body?.date || req.query.date || todayUtc());
    const leagueParam = String(req.body?.league || req.query.league || 'all').toLowerCase();

    const check = validateDateWindow(date);
    if (!check.ok) {
      return res.status(400).json({
        ok: false,
        error: check.error,
        picks: [],
      });
    }

    if (!sportmonksToken) {
      return res.status(503).json({
        ok: false,
        configured: false,
        analyzed: false,
        provider: 'sportmonks-v3',
        date,
        league: leagueParam,
        oddsRange: { min: MIN_ODDS, max: MAX_ODDS },
        limit: TOP_PICKS_LIMIT,
        modelVersion: MODEL_VERSION,
        error: 'SPORTMONKS_API_TOKEN is not configured.',
        picks: [],
      });
    }

    if (leagueParam !== 'all' && !DEFAULT_LEAGUES.some(l => String(l.id) === leagueParam)) {
      return res.status(400).json({ ok: false, error: 'Unsupported league', picks: [] });
    }

    const key = `${date}|${leagueParam}`;
    const recent = analysisStore.get(key);
    if (recent && Date.now() - Date.parse(recent.analyzedAt) < 15 * 60e3) {
      return res.json(recent);
    }
    // simultaneous requests share one run
    if (!running.has(key)) {
      running.set(key, runAnalysisForDate(date, leagueParam).finally(() => running.delete(key)));
    }
    const result = await running.get(key);
    return res.status(result.status).json(result.body);
  });

  return app;
}
