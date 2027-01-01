export const MODEL_VERSION = 'dixon-coles-1.0';
export const MIN_ODDS = 1.3;
export const MAX_ODDS = 1.8;
export const TOP_PICKS_LIMIT = 5;

const MIN_MATCHES = 5;
const MAX_GOALS = 10;
const TIME_DECAY_XI = 0.0065; // ~107-day half-life
const SHRINKAGE_K = 4.0; // Empirical Bayes prior pseudo-matches toward league avg
const DIXON_COLES_RHO = -0.08; // Low-score correlation adjustment
const KELLY_FRACTION = 0.25; // Conservative quarter-Kelly staking
const MAX_KELLY_PCT = 5.0;
const MS_PER_DAY = 86_400_000;

const round = (value, decimals = 2) => {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
};

const roundOdds = value => round(value, 2);

const clamp = (val, min, max) => Math.max(min, Math.min(max, val));

const poissonDist = lambda => {
  const safeLambda = clamp(lambda, 0.08, 5.5);
  const probs = [Math.exp(-safeLambda)];
  for (let k = 1; k <= MAX_GOALS; k++) {
    probs.push((probs[k - 1] * safeLambda) / k);
  }
  return probs;
};

// Dixon-Coles low-score dependence factor (tau)
const dixonColesTau = (x, y, lambda, mu, rho) => {
  if (x === 0 && y === 0) return Math.max(0.05, 1 - lambda * mu * rho);
  if (x === 0 && y === 1) return Math.max(0.05, 1 + lambda * rho);
  if (x === 1 && y === 0) return Math.max(0.05, 1 + mu * rho);
  if (x === 1 && y === 1) return Math.max(0.05, 1 - rho);
  return 1;
};

const decayWeight = (matchTimeMs, cutoffMs) => {
  const daysAgo = Math.max(0, (cutoffMs - matchTimeMs) / MS_PER_DAY);
  return Math.exp(-TIME_DECAY_XI * daysAgo);
};

const extractRecentForm = (past, team, limit = 5) => {
  const matches = past
    .filter(m => m.home === team || m.away === team)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, limit);

  return matches
    .map(m => {
      const isHome = m.home === team;
      const gf = isHome ? m.hg : m.ag;
      const ga = isHome ? m.ag : m.hg;
      const result = gf > ga ? 'W' : gf < ga ? 'L' : 'D';
      return {
        result,
        gf,
        ga,
        opponent: isHome ? m.away : m.home,
        venue: isHome ? 'H' : 'A',
        date: m.date,
      };
    })
    .reverse();
};

const extractHeadToHead = (past, home, away, limit = 5) => {
  const h2h = past
    .filter(m => (m.home === home && m.away === away) || (m.home === away && m.away === home))
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, limit);

  let homeWins = 0;
  let draws = 0;
  let awayWins = 0;
  let totalGoals = 0;

  for (const m of h2h) {
    totalGoals += m.hg + m.ag;
    if (m.hg === m.ag) draws++;
    else if ((m.home === home && m.hg > m.ag) || (m.away === home && m.ag > m.hg)) homeWins++;
    else awayWins++;
  }

  return {
    matches: h2h.length,
    homeWins,
    draws,
    awayWins,
    avgGoals: h2h.length ? round(totalGoals / h2h.length, 2) : null,
  };
};

const FINAL_STATUSES = new Set(['FT', 'AET', 'FT_PEN', 'PEN_FT', 'FULLTIME', 'FINISHED']);
const LIVE_STATUSES = new Set([
  '1H',
  '2H',
  '1ST',
  '2ND',
  '1ST_HALF',
  '2ND_HALF',
  'HT',
  'ET',
  'BREAK',
  'PEN',
  'BT',
  'LIVE',
  'INPLAY_1ST_HALF',
  'INPLAY_2ND_HALF',
  'INPLAY_ET',
]);
const VOID_STATUSES = new Set(['PST', 'CANC', 'ABD', 'SUSP', 'INTR', 'AWD', 'WO', 'DELETED']);

export function checkMarketHit(marketKey, score) {
  const hg = Number(score?.home);
  const ag = Number(score?.away);
  if (!Number.isFinite(hg) || !Number.isFinite(ag)) return null;
  switch (marketKey) {
    case 'home': return hg > ag;
    case 'draw': return hg === ag;
    case 'away': return ag > hg;
    case '1x': return hg >= ag;
    case 'x2': return ag >= hg;
    case '12': return hg !== ag;
    case 'over25': return hg + ag >= 3;
    case 'under25': return hg + ag <= 2;
    case 'btts': return hg >= 1 && ag >= 1;
    case 'bttsNo': return hg === 0 || ag === 0;
    default: return null;
  }
}

/**
 * Evaluate a prediction pick's real-life status from match status and score.
 */
export function evaluatePickOutcome(marketKey, score, status) {
  const code = String(status || '').trim().toUpperCase();
  if (VOID_STATUSES.has(code)) {
    return { state: 'void', label: 'Void', currentHit: null };
  }
  const hit = checkMarketHit(marketKey, score);
  if (FINAL_STATUSES.has(code) && hit !== null) {
    return {
      state: hit ? 'won' : 'lost',
      label: hit ? 'Won' : 'Lost',
      currentHit: hit,
      finalScore: `${score.home}-${score.away}`,
    };
  }
  if (LIVE_STATUSES.has(code)) {
    return {
      state: 'live',
      label: 'Live',
      currentHit: hit,
    };
  }
  return { state: 'pending', label: 'Pending', currentHit: null };
}

export function summarizeOutcomes(picks = []) {
  let won = 0;
  let lost = 0;
  let voidCount = 0;
  let live = 0;
  let pending = 0;
  let returnUnits = 0;

  for (const item of picks) {
    const state = item?.outcome?.state || 'pending';
    if (state === 'won') {
      won++;
      returnUnits += Number(item?.pick?.odds) || 0;
    } else if (state === 'lost') {
      lost++;
    } else if (state === 'void') {
      voidCount++;
    } else if (state === 'live') {
      live++;
    } else {
      pending++;
    }
  }

  const settled = won + lost;
  const winRatePct = settled > 0 ? round((won / settled) * 100, 1) : null;
  const roiPct = settled > 0 ? round(((returnUnits - settled) / settled) * 100, 1) : null;

  return {
    won,
    lost,
    void: voidCount,
    live,
    pending,
    settled,
    winRatePct,
    roiPct,
  };
}

/**
 * Remove bookmaker overround (multiplicative normalization) for fair implied probabilities.
 */
export function devigMarketGroup(rawOddsObj) {
  const entries = Object.entries(rawOddsObj || {}).filter(
    ([, v]) => Number.isFinite(v) && v > 1
  );
  if (entries.length < 2) {
    return { overroundPct: null, fairProbs: {} };
  }
  const impliedSum = entries.reduce((sum, [, odds]) => sum + 1 / odds, 0);
  const fairProbs = {};
  for (const [k, odds] of entries) {
    fairProbs[k] = 1 / odds / impliedSum;
  }
  return {
    overroundPct: round((impliedSum - 1) * 100, 2),
    fairProbs,
  };
}

/**
 * Time-decayed Dixon-Coles attack/defense football pricing engine with Empirical Bayes shrinkage.
 * matches: { date, home, away, hg, ag }
 */
export function predictFootball(matches, home, away, kickoff) {
  const cutoff = new Date(kickoff).getTime();
  const past = matches
    .filter(m => {
      const t = new Date(m.date).getTime();
      return Number.isFinite(t) && t < cutoff && Number.isFinite(m.hg) && Number.isFinite(m.ag);
    })
    .map(m => ({ ...m, _t: new Date(m.date).getTime() }));

  const homeTeamAll = past.filter(m => m.home === home || m.away === home);
  const awayTeamAll = past.filter(m => m.home === away || m.away === away);
  const homeVenue = past.filter(m => m.home === home);
  const awayVenue = past.filter(m => m.away === away);

  if (homeTeamAll.length < MIN_MATCHES || awayTeamAll.length < MIN_MATCHES) {
    return { status: 'unavailable', message: 'Insufficient historical matches for this fixture' };
  }

  // Time-weighted league baseline goals (home vs away)
  let totalW = 0;
  let sumLeagueHG = 0;
  let sumLeagueAG = 0;

  for (const m of past) {
    const w = decayWeight(m._t, cutoff);
    totalW += w;
    sumLeagueHG += w * m.hg;
    sumLeagueAG += w * m.ag;
  }

  const muHome = totalW > 0 ? clamp(sumLeagueHG / totalW, 0.75, 2.4) : 1.48;
  const muAway = totalW > 0 ? clamp(sumLeagueAG / totalW, 0.6, 2.0) : 1.18;

  // Empirical Bayes weighted attack/defense strength relative to league baseline
  const computeStrength = (team, side) => {
    const venueGames = past.filter(m => (side === 'home' ? m.home === team : m.away === team));
    const overallGames = past.filter(m => m.home === team || m.away === team);

    const calcRatio = (games, useVenue) => {
      let wSum = 0;
      let gfSum = 0;
      let gaSum = 0;
      let expGf = 0;
      let expGa = 0;

      for (const m of games) {
        const w = decayWeight(m._t, cutoff);
        const isH = m.home === team;
        const gf = isH ? m.hg : m.ag;
        const ga = isH ? m.ag : m.hg;
        const baseFor = isH ? muHome : muAway;
        const baseAgainst = isH ? muAway : muHome;
        wSum += w;
        gfSum += w * gf;
        gaSum += w * ga;
        expGf += w * (useVenue ? (side === 'home' ? muHome : muAway) : baseFor);
        expGa += w * (useVenue ? (side === 'home' ? muAway : muHome) : baseAgainst);
      }
      if (wSum === 0) return { att: 1, def: 1, wSum: 0 };
      const k = SHRINKAGE_K;
      const avgFor = expGf / wSum;
      const avgAg = expGa / wSum;
      const att = (gfSum + k * avgFor) / (expGf + k * avgFor);
      const def = (gaSum + k * avgAg) / (expGa + k * avgAg);
      return { att, def, wSum };
    };

    const ov = calcRatio(overallGames, false);
    const vn = calcRatio(venueGames, true);
    // Blend 65% venue-specific + 35% overall when venue has >= 4 games, else rely more on overall
    const venueWeight = venueGames.length >= 4 ? 0.65 : clamp(venueGames.length / 8, 0, 0.5);
    const att = clamp(venueWeight * vn.att + (1 - venueWeight) * ov.att, 0.45, 2.1);
    const def = clamp(venueWeight * vn.def + (1 - venueWeight) * ov.def, 0.45, 2.1);
    return { att, def, games: overallGames.length, venueGames: venueGames.length };
  };

  const homeRating = computeStrength(home, 'home');
  const awayRating = computeStrength(away, 'away');

  // Expected Goals with Home Advantage already embedded in muHome / muAway
  const lambdaHome = clamp(muHome * homeRating.att * awayRating.def, 0.25, 3.8);
  const lambdaAway = clamp(muAway * awayRating.att * homeRating.def, 0.2, 3.4);

  const ph = poissonDist(lambdaHome);
  const pa = poissonDist(lambdaAway);

  let homeWin = 0;
  let draw = 0;
  let awayWin = 0;
  let over25 = 0;
  let btts = 0;
  let total = 0;
  const scoreGrid = [];

  for (let i = 0; i < ph.length; i++) {
    for (let j = 0; j < pa.length; j++) {
      const tau = dixonColesTau(i, j, lambdaHome, lambdaAway, DIXON_COLES_RHO);
      const p = ph[i] * pa[j] * tau;
      total += p;
      if (i > j) homeWin += p;
      else if (i === j) draw += p;
      else awayWin += p;
      if (i + j > 2) over25 += p;
      if (i > 0 && j > 0) btts += p;
      if (i <= 5 && j <= 5) {
        scoreGrid.push({ home: i, away: j, raw: p });
      }
    }
  }

  const norm = v => v / total;
  const pHome = norm(homeWin);
  const pDraw = norm(draw);
  const pAway = norm(awayWin);
  const pOver25 = norm(over25);
  const pUnder25 = 1 - pOver25;
  const pBtts = norm(btts);
  const pBttsNo = 1 - pBtts;

  const topScorelines = scoreGrid
    .sort((a, b) => b.raw - a.raw)
    .slice(0, 4)
    .map(s => ({
      score: `${s.home}-${s.away}`,
      probability: round(norm(s.raw), 4),
    }));

  const homeForm = extractRecentForm(past, home, 5);
  const awayForm = extractRecentForm(past, away, 5);
  const formStats = list => {
    if (!list.length) return { gfAvg: 0, gaAvg: 0, cleanSheets: 0, bttsCount: 0, over25Count: 0 };
    const gf = list.reduce((s, m) => s + m.gf, 0);
    const ga = list.reduce((s, m) => s + m.ga, 0);
    return {
      gfAvg: round(gf / list.length, 2),
      gaAvg: round(ga / list.length, 2),
      cleanSheets: list.filter(m => m.ga === 0).length,
      bttsCount: list.filter(m => m.gf > 0 && m.ga > 0).length,
      over25Count: list.filter(m => m.gf + m.ga >= 3).length,
    };
  };

  return {
    status: 'ok',
    modelVersion: MODEL_VERSION,
    createdAt: new Date().toISOString(),
    coverage: {
      home: homeVenue.length,
      away: awayVenue.length,
      homeTotal: homeTeamAll.length,
      awayTotal: awayTeamAll.length,
      leagueSample: past.length,
    },
    ratings: {
      homeAttack: round(homeRating.att, 2),
      homeDefense: round(homeRating.def, 2),
      awayAttack: round(awayRating.att, 2),
      awayDefense: round(awayRating.def, 2),
    },
    expectedGoals: {
      home: round(lambdaHome, 2),
      away: round(lambdaAway, 2),
      total: round(lambdaHome + lambdaAway, 2),
    },
    topScorelines,
    form: {
      home: homeForm,
      away: awayForm,
    },
    formStats: {
      home: formStats(homeForm),
      away: formStats(awayForm),
    },
    h2h: extractHeadToHead(past, home, away, 5),
    markets: {
      '1x2': { home: pHome, draw: pDraw, away: pAway },
      doubleChance: {
        '1x': pHome + pDraw,
        x2: pDraw + pAway,
        '12': pHome + pAway,
      },
      over25: pOver25,
      under25: pUnder25,
      btts: pBtts,
      bttsNo: pBttsNo,
    },
  };
}

const MARKET_DEFINITIONS = [
  { key: 'home', label: 'Home Win', shortLabel: '1', category: 'Match Winner', group: '1x2', getProb: m => m['1x2'].home },
  { key: 'draw', label: 'Draw', shortLabel: 'X', category: 'Match Winner', group: '1x2', getProb: m => m['1x2'].draw },
  { key: 'away', label: 'Away Win', shortLabel: '2', category: 'Match Winner', group: '1x2', getProb: m => m['1x2'].away },
  { key: '1x', label: 'Home or Draw', shortLabel: '1X', category: 'Double Chance', group: 'dc', getProb: m => m.doubleChance?.['1x'] },
  { key: 'x2', label: 'Draw or Away', shortLabel: 'X2', category: 'Double Chance', group: 'dc', getProb: m => m.doubleChance?.x2 },
  { key: '12', label: 'Home or Away', shortLabel: '12', category: 'Double Chance', group: 'dc', getProb: m => m.doubleChance?.['12'] },
  { key: 'over25', label: 'Over 2.5 Goals', shortLabel: 'O2.5', category: 'Goals', group: 'ou25', getProb: m => m.over25 },
  { key: 'under25', label: 'Under 2.5 Goals', shortLabel: 'U2.5', category: 'Goals', group: 'ou25', getProb: m => m.under25 },
  { key: 'btts', label: 'Both Teams to Score', shortLabel: 'BTTS Yes', category: 'Goals', group: 'btts', getProb: m => m.btts },
  { key: 'bttsNo', label: 'Both Teams Not to Score', shortLabel: 'BTTS No', category: 'Goals', group: 'btts', getProb: m => m.bttsNo },
];

const computeKellyPct = (prob, odds) => {
  const b = odds - 1;
  if (b <= 0) return 0;
  const fullKelly = (b * prob - (1 - prob)) / b;
  if (fullKelly <= 0) return 0;
  return round(Math.min(MAX_KELLY_PCT, fullKelly * KELLY_FRACTION * 100), 2);
};

export function extractQualifyingMarkets(
  prediction,
  bookmakerOdds = null,
  {
    minOdds = MIN_ODDS,
    maxOdds = MAX_ODDS,
    requireBookmakerOdds = false,
    bookmakerByMarket = null,
    quotesByMarket = null,
  } = {}
) {
  if (!prediction || prediction.status !== 'ok') return [];

  // Devig each complete market group from live bookmaker odds
  const devig1x2 = devigMarketGroup({
    home: bookmakerOdds?.home,
    draw: bookmakerOdds?.draw,
    away: bookmakerOdds?.away,
  });
  const devigOu = devigMarketGroup({
    over25: bookmakerOdds?.over25,
    under25: bookmakerOdds?.under25,
  });
  const devigBtts = devigMarketGroup({
    btts: bookmakerOdds?.btts,
    bttsNo: bookmakerOdds?.bttsNo,
  });

  // Derive sharp Double Chance implied probabilities from devigged 1X2 lines
  const dcFairProbs = {};
  if (
    Number.isFinite(devig1x2.fairProbs.home) &&
    Number.isFinite(devig1x2.fairProbs.draw) &&
    Number.isFinite(devig1x2.fairProbs.away)
  ) {
    dcFairProbs['1x'] = devig1x2.fairProbs.home + devig1x2.fairProbs.draw;
    dcFairProbs.x2 = devig1x2.fairProbs.draw + devig1x2.fairProbs.away;
    dcFairProbs['12'] = devig1x2.fairProbs.home + devig1x2.fairProbs.away;
  }

  const groupMeta = {
    '1x2': devig1x2,
    ou25: devigOu,
    btts: devigBtts,
    dc: { overroundPct: devig1x2.overroundPct, fairProbs: dcFairProbs },
  };

  const results = [];
  const MODEL_BLEND_ALPHA = 0.35; // 35% Dixon-Coles goals model + 65% devigged sharp market

  for (const def of MARKET_DEFINITIONS) {
    const modelProbability = def.getProb(prediction.markets);
    if (!Number.isFinite(modelProbability) || modelProbability <= 0 || modelProbability >= 1) continue;

    const bookmakerRaw = bookmakerOdds?.[def.key];
    const hasBookmaker = Number.isFinite(bookmakerRaw) && bookmakerRaw > 1;
    if (requireBookmakerOdds && !hasBookmaker) continue;

    const rawOdds = hasBookmaker ? bookmakerRaw : 1 / modelProbability;
    const odds = roundOdds(rawOdds);

    if (odds < minOdds || odds > maxOdds) continue;

    const rawImplied = 1 / odds;
    const gm = groupMeta[def.group];
    const marketFairProb = gm?.fairProbs?.[def.key];
    const deviggedImplied = Number.isFinite(marketFairProb) ? marketFairProb : rawImplied;

    // Bayesian blend removes unrealistic outlier EV spikes on liquid football markets
    const probability =
      hasBookmaker && Number.isFinite(marketFairProb)
        ? clamp(MODEL_BLEND_ALPHA * modelProbability + (1 - MODEL_BLEND_ALPHA) * marketFairProb, 0.01, 0.99)
        : modelProbability;

    const fairOdds = roundOdds(1 / probability);
    const edge = hasBookmaker ? probability - deviggedImplied : 0;
    const evPct = hasBookmaker ? round((probability * odds - 1) * 100, 2) : 0;
    const kellyPct = hasBookmaker ? computeKellyPct(probability, odds) : 0;
    const overroundPct = hasBookmaker ? gm?.overroundPct ?? null : null;

    const marketBookmaker = hasBookmaker ? bookmakerByMarket?.[def.key] || null : null;
    const quotes =
      hasBookmaker && Array.isArray(quotesByMarket?.[def.key])
        ? quotesByMarket[def.key]
        : [];
    const bestQuote = quotes.length
      ? [...quotes].sort((a, b) => b.odds - a.odds)[0]
      : hasBookmaker
        ? { bookmakerId: 0, bookmakerName: marketBookmaker || 'Bookmaker', odds }
        : null;

    const sampleStrength = clamp(
      ((prediction.coverage?.homeTotal || prediction.coverage?.home || 0) +
        (prediction.coverage?.awayTotal || prediction.coverage?.away || 0)) /
        32,
      0.5,
      1
    );
    const confidenceScore = Math.round(
      clamp(
        probability * 72 +
          clamp(evPct, -8, 10) * 1.4 +
          Math.min(quotes.length, 6) * 1.8 +
          sampleStrength * 8,
        25,
        95
      )
    );

    results.push({
      key: def.key,
      label: def.label,
      shortLabel: def.shortLabel,
      category: def.category,
      odds,
      fairOdds,
      oddsSource: hasBookmaker ? 'bookmaker' : 'model',
      bookmakerName: marketBookmaker,
      bestBookmaker: bestQuote?.bookmakerName || marketBookmaker,
      bestOdds: bestQuote?.odds || odds,
      quotes,
      probability: round(probability, 4),
      modelProbability: round(modelProbability, 4),
      impliedProbability: round(deviggedImplied, 4),
      rawImpliedProbability: round(rawImplied, 4),
      overroundPct,
      edge: round(edge, 4),
      evPct,
      kellyPct,
      confidenceScore,
    });
  }

  // Prioritize highest calibrated hit probability with positive/fair EV and strong bookmaker consensus
  const scoreMarket = m =>
    m.probability * 100 * 0.85 + clamp(m.evPct, -6, 8) * 1.2 + Math.min(m.quotes.length, 6) * 0.6;

  return results.sort((a, b) => scoreMarket(b) - scoreMarket(a));
}

export function selectTopPicks(
  entries,
  {
    minOdds = MIN_ODDS,
    maxOdds = MAX_ODDS,
    limit = TOP_PICKS_LIMIT,
    requireBookmakerOdds = false,
  } = {}
) {
  const candidates = [];

  for (const entry of entries) {
    const {
      fixture,
      prediction,
      bookmakerOdds = null,
      bookmakerName = null,
      bookmakerByMarket = null,
      quotesByMarket = null,
    } = entry;
    if (!prediction || prediction.status !== 'ok') continue;

    const qualifying = extractQualifyingMarkets(prediction, bookmakerOdds, {
      minOdds,
      maxOdds,
      requireBookmakerOdds,
      bookmakerByMarket,
      quotesByMarket,
    });
    if (!qualifying.length) continue;

    const bestPick = qualifying[0];
    candidates.push({
      fixture,
      pick: {
        ...bestPick,
        bookmakerName:
          bestPick.oddsSource === 'bookmaker'
            ? bestPick.bookmakerName || bookmakerName
            : null,
      },
      alternativePicks: qualifying.slice(1, 3),
      coverage: prediction.coverage,
      ratings: prediction.ratings,
      expectedGoals: prediction.expectedGoals,
      topScorelines: prediction.topScorelines,
      form: prediction.form,
      formStats: prediction.formStats,
      h2h: prediction.h2h,
      markets: prediction.markets,
      modelVersion: prediction.modelVersion,
    });
  }

  candidates.sort((a, b) => {
    const sA = a.pick.probability * 100 * 0.85 + clamp(a.pick.evPct, -6, 8) * 1.2 + Math.min(a.pick.quotes?.length || 0, 6) * 0.6;
    const sB = b.pick.probability * 100 * 0.85 + clamp(b.pick.evPct, -6, 8) * 1.2 + Math.min(b.pick.quotes?.length || 0, 6) * 0.6;
    return sB - sA;
  });

  // Mix picks across distinct leagues first for balanced daily coverage.
  const selected = [];
  const usedLeagues = new Set();
  const usedFixtures = new Set();

  for (const item of candidates) {
    if (selected.length >= limit) break;
    const lid = item.fixture?.league?.id ?? item.fixture?.league?.name;
    const fid = item.fixture?.id;
    if (lid != null && usedLeagues.has(lid)) continue;
    if (fid != null && usedFixtures.has(fid)) continue;
    if (lid != null) usedLeagues.add(lid);
    if (fid != null) usedFixtures.add(fid);
    selected.push(item);
  }

  for (const item of candidates) {
    if (selected.length >= limit) break;
    const fid = item.fixture?.id;
    if (fid != null && usedFixtures.has(fid)) continue;
    if (fid != null) usedFixtures.add(fid);
    selected.push(item);
  }

  return selected.map((item, idx) => ({
    rank: idx + 1,
    ...item,
  }));
}

/**
 * Extract home/away participant records from a Sportmonks v3 fixture.
 */
export function extractSportmonksTeams(fixture) {
  const participants = Array.isArray(fixture?.participants) ? fixture.participants : [];
  const home = participants.find(p => p?.meta?.location === 'home') || participants[0];
  const away = participants.find(p => p?.meta?.location === 'away') || participants[1];
  return {
    homeName: home?.name || null,
    homeLogo: home?.image_path || null,
    awayName: away?.name || null,
    awayLogo: away?.image_path || null,
  };
}

/**
 * Extract final (or current) score from a Sportmonks v3 fixture's scores array.
 */
export function extractSportmonksScores(fixture) {
  const scores = Array.isArray(fixture?.scores) ? fixture.scores : [];
  // 2ND_HALF is the 90-minute score; CURRENT also counts extra time
  const priority = ['2ND_HALF', 'CURRENT', 'FULLTIME'];
  for (const desc of priority) {
    const h = scores.find(s => s?.description === desc && s?.score?.participant === 'home');
    const a = scores.find(s => s?.description === desc && s?.score?.participant === 'away');
    if (h && a && Number.isFinite(Number(h.score?.goals)) && Number.isFinite(Number(a.score?.goals))) {
      return { hg: Number(h.score.goals), ag: Number(a.score.goals), type: desc };
    }
  }
  return { hg: null, ag: null, type: null };
}

/**
 * Convert finished Sportmonks v3 fixture records into normalized match history rows.
 */
export function toSportmonksMatchRecords(fixtures = []) {
  const records = [];
  for (const f of fixtures) {
    const { homeName, awayName } = extractSportmonksTeams(f);
    if (!homeName || !awayName) continue;
    const { hg, ag } = extractSportmonksScores(f);
    if (!Number.isFinite(hg) || !Number.isFinite(ag)) continue;
    const rawDate = f?.starting_at || f?.starting_at_timestamp;
    if (!rawDate) continue;
    const isoDate = typeof rawDate === 'number'
      ? new Date(rawDate * 1000).toISOString()
      : new Date(
          String(rawDate).replace(' ', 'T') +
            (String(rawDate).includes('Z') || String(rawDate).includes('+') ? '' : 'Z')
        ).toISOString();
    records.push({
      date: isoDate,
      home: homeName,
      away: awayName,
      hg,
      ag,
    });
  }
  return records;
}

const BOOKMAKER_PRIORITY = [
  '1xbet',
  'bet365',
  'pinnacle',
  'betfair',
  'williamhill',
  'william hill',
  'unibet',
  'bwin',
  'betvictor',
  'marathonbet',
  'dafabet',
];

const bookmakerRank = name => {
  const lower = String(name || '').toLowerCase();
  const idx = BOOKMAKER_PRIORITY.findIndex(p => lower.includes(p));
  return idx === -1 ? 999 : idx;
};

/**
 * Parse live pre-match odds from ALL bookmakers in a Sportmonks v3 fixture's `odds` array.
 */
export function parseSportmonksOdds(fixture, bookmakerMap = new Map()) {
  const oddsList = Array.isArray(fixture?.odds) ? fixture.odds : [];
  if (!oddsList.length) {
    return {
      bookmakerName: null,
      odds: {},
      bookmakerByMarket: {},
      quotesByMarket: {},
      availableBookmakers: [],
    };
  }

  const perMarket = new Map();
  const seenBookmakers = new Set();

  const recordQuote = (marketKey, bookmakerId, bookmakerName, value) => {
    seenBookmakers.add(bookmakerName);
    if (!perMarket.has(marketKey)) perMarket.set(marketKey, new Map());
    const bmMap = perMarket.get(marketKey);
    if (!bmMap.has(bookmakerName)) {
      bmMap.set(bookmakerName, {
        bookmakerId,
        bookmakerName,
        odds: roundOdds(value),
      });
    }
  };

  for (const row of oddsList) {
    if (row?.stopped === true) continue;
    const marketId = Number(row?.market_id);
    const label = String(row?.label || '').trim().toLowerCase();
    const total = String(row?.total || row?.name || '').trim();
    const value = Number(row?.value);
    if (!Number.isFinite(value) || value <= 1) continue;

    const bmId = Number(row?.bookmaker_id) || 0;
    const bmName =
      String(row?.bookmaker?.name || '').trim() ||
      (bmId > 0 && bookmakerMap.get(bmId)) ||
      (bmId > 0 ? `Bookmaker ${bmId}` : 'Bookmaker');

    let marketKey = null;
    if (marketId === 1) {
      if (label === 'home' || label === '1') marketKey = 'home';
      else if (label === 'draw' || label === 'x') marketKey = 'draw';
      else if (label === 'away' || label === '2') marketKey = 'away';
    } else if (marketId === 2) {
      if (label === 'home/draw' || label === '1x' || label === '1 or x') marketKey = '1x';
      else if (label === 'draw/away' || label === 'x2' || label === 'x or 2') marketKey = 'x2';
      else if (label === 'home/away' || label === '12' || label === '1 or 2') marketKey = '12';
    } else if (marketId === 14) {
      if (label === 'yes') marketKey = 'btts';
      else if (label === 'no') marketKey = 'bttsNo';
    } else if (marketId === 80 || marketId === 12) {
      const isTwoFive = total === '2.5' || label.includes('2.5');
      if (!isTwoFive) continue;
      if (label.startsWith('over')) marketKey = 'over25';
      else if (label.startsWith('under')) marketKey = 'under25';
    }

    if (marketKey) {
      recordQuote(marketKey, bmId, bmName, value);
    }
  }

  const odds = {};
  const bookmakerByMarket = {};
  const quotesByMarket = {};

  for (const [marketKey, bmMap] of perMarket.entries()) {
    const sorted = [...bmMap.values()].sort((a, b) => {
      const rankDiff = bookmakerRank(a.bookmakerName) - bookmakerRank(b.bookmakerName);
      if (rankDiff !== 0) return rankDiff;
      return b.odds - a.odds;
    });
    if (!sorted.length) continue;
    odds[marketKey] = sorted[0].odds;
    bookmakerByMarket[marketKey] = sorted[0].bookmakerName;
    quotesByMarket[marketKey] = sorted.slice(0, 8);
  }

  const availableBookmakers = [...seenBookmakers].sort(
    (a, b) => bookmakerRank(a) - bookmakerRank(b)
  );

  return {
    bookmakerName: availableBookmakers[0] || null,
    odds,
    bookmakerByMarket,
    quotesByMarket,
    availableBookmakers,
  };
}
