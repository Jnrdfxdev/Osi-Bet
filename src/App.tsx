import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import {
  ALLOWED_PLATFORMS,
  OsiBetLogo,
  PlatformIcon,
  type PlatformKey,
} from './components/BrandMarks';
import type { FormEntry, PickOutcome, TopPickItem, TopPicksResponse } from './lib/types';

const HISTORY_DAYS = 5;
const FUTURE_DAYS = 3;

const todayUtc = () => new Date().toISOString().slice(0, 10);

const shiftIsoDate = (isoDate: string, days: number) => {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const buildDateStrip = (baseToday: string) => {
  const items: {
    iso: string;
    dayNum: string;
    dayLabel: string;
    isToday: boolean;
    isFuture: boolean;
    fullLabel: string;
  }[] = [];
  for (let offset = -HISTORY_DAYS; offset <= FUTURE_DAYS; offset++) {
    const iso = shiftIsoDate(baseToday, offset);
    const d = new Date(`${iso}T12:00:00Z`);
    const isToday = offset === 0;
    const isTomorrow = offset === 1;
    const isYesterday = offset === -1;
    items.push({
      iso,
      dayNum: String(d.getUTCDate()),
      dayLabel: isToday
        ? 'Today'
        : isTomorrow
          ? 'Tmrw'
          : d.toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' }),
      isToday,
      isFuture: offset > 0,
      fullLabel: isToday
        ? 'Today'
        : isTomorrow
          ? 'Tomorrow'
          : isYesterday
            ? 'Yesterday'
            : d.toLocaleDateString(undefined, {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
                timeZone: 'UTC',
              }),
    });
  }
  return items;
};

const formatTime = (iso: string | null) => {
  if (!iso) return 'TBD';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'TBD';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

const formatOdds = (val: number) => Number(val).toFixed(2);
const formatPct = (val: number, decimals = 1) => `${(val * 100).toFixed(decimals)}%`;
const formatSignedPct = (val: number, decimals = 1) =>
  `${val >= 0 ? '+' : ''}${val.toFixed(decimals)}%`;

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0]?.toUpperCase() || '')
    .join('');

const SPRING_LINE = { type: 'spring', stiffness: 500, damping: 38, mass: 0.7 } as const;
const SPRING_FAST = { type: 'spring', stiffness: 360, damping: 32, mass: 0.8 } as const;

const live1xBetQuote = (item: TopPickItem) => {
  const quotes = item.pick.quotes ?? [];
  const xbet = quotes.find(q => q.bookmakerName.toLowerCase() === '1xbet');
  if (xbet) return { odds: xbet.odds, source: '1xBet' };
  return {
    odds: item.pick.odds,
    source:
      item.pick.bookmakerName?.toLowerCase() === '1xbet'
        ? '1xBet'
        : item.pick.bookmakerName || '1xBet',
  };
};

const computeEvPct = (prob: number, odds: number) => (prob * odds - 1) * 100;

const computeKellyPct = (prob: number, odds: number) => {
  const b = odds - 1;
  if (b <= 0) return 0;
  const full = (b * prob - (1 - prob)) / b;
  if (full <= 0) return 0;
  return Math.min(5, Math.round(full * 0.25 * 1000) / 10);
};

const buildMatchExplanation = (item: TopPickItem, odds: number): string[] => {
  const f = item.fixture;
  const p = item.pick;
  const xH = item.expectedGoals.home;
  const xA = item.expectedGoals.away;
  const xT = item.expectedGoals.total ?? xH + xA;
  const fsH = item.formStats?.home;
  const fsA = item.formStats?.away;
  const fair = p.fairOdds ?? 1 / p.probability;
  const ev = computeEvPct(p.probability, odds);
  const reasons: string[] = [];

  if (p.key === 'over25' || p.key === 'under25') {
    reasons.push(
      `Goal projection is ${xT.toFixed(2)} total xG (${f.home} ${xH.toFixed(2)}, ${f.away} ${xA.toFixed(2)}).`
    );
    if (fsH && fsA) {
      reasons.push(
        `Over 2.5 landed in ${fsH.over25Count}/5 of ${f.home}'s last 5 and ${fsA.over25Count}/5 of ${f.away}'s last 5.`
      );
    }
  } else if (p.key === 'btts' || p.key === 'bttsNo') {
    reasons.push(
      `Both sides project goal threat (${xH.toFixed(2)} vs ${xA.toFixed(2)} xG).`
    );
    if (fsH && fsA) {
      reasons.push(
        `BTTS hit in ${fsH.bttsCount}/5 of ${f.home}'s recent matches and ${fsA.bttsCount}/5 of ${f.away}'s.`
      );
    }
  } else {
    reasons.push(
      `${f.home} projects ${xH.toFixed(2)} xG vs ${f.away}'s ${xA.toFixed(2)} xG from time-decayed attack and defense ratings.`
    );
    if (fsH && fsA) {
      reasons.push(
        `Recent scoring averages: ${f.home} ${fsH.gfAvg} GF / ${fsH.gaAvg} GA; ${f.away} ${fsA.gfAvg} GF / ${fsA.gaAvg} GA.`
      );
    }
  }

  if (item.h2h && item.h2h.matches > 0) {
    reasons.push(
      `Last ${item.h2h.matches} H2H: ${item.h2h.homeWins}W-${item.h2h.draws}D-${item.h2h.awayWins}L${
        item.h2h.avgGoals != null ? ` (${item.h2h.avgGoals.toFixed(2)} avg goals)` : ''
      }.`
    );
  }

  reasons.push(
    `Fair odds are ${formatOdds(fair)} (${formatPct(p.probability, 1)} blended probability) vs live ${formatOdds(
      odds
    )} (${formatSignedPct(ev)} EV).`
  );

  return reasons;
};

const TeamLogo: React.FC<{ src?: string | null; name: string; size?: 'sm' | 'md' }> = ({
  src,
  name,
  size = 'md',
}) => {
  const [failed, setFailed] = useState(false);
  const dim = size === 'sm' ? 'w-4 h-4 text-[8px]' : 'w-9 h-9 text-xs';

  if (!src || failed) {
    return (
      <span
        className={`${dim} inline-flex items-center justify-center font-bold text-slate-300 shrink-0`}
        aria-hidden="true"
      >
        {initials(name)}
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={`${name} crest`}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${dim} object-contain shrink-0`}
    />
  );
};

// Minimal unboxed W/D/L sequence — zero boxes or pills
const FormSequence: React.FC<{ form?: FormEntry[] }> = ({ form }) => {
  if (!form?.length) return null;
  return (
    <div className="flex items-center justify-center gap-1.5 mt-0.5" aria-label="Recent form">
      {form.map((f, idx) => {
        const color =
          f.result === 'W'
            ? 'text-emerald-400'
            : f.result === 'D'
              ? 'text-slate-400'
              : 'text-rose-400';
        return (
          <span
            key={`${f.date}-${idx}`}
            title={`${f.result} ${f.gf}-${f.ga} vs ${f.opponent} (${f.venue})`}
            className={`text-[10px] font-mono font-bold leading-none ${color}`}
          >
            {f.result}
          </span>
        );
      })}
    </div>
  );
};

// Clean unboxed status indicator — Font Awesome icons only, zero pills or dots
const OutcomeText: React.FC<{ outcome?: PickOutcome }> = ({ outcome }) => {
  const state = outcome?.state || 'pending';
  if (state === 'won') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400 shrink-0 whitespace-nowrap">
        <i className="fa-solid fa-circle-check text-[11px]" aria-hidden="true" />
        <span>Won</span>
      </span>
    );
  }
  if (state === 'lost') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-400 shrink-0 whitespace-nowrap">
        <i className="fa-solid fa-circle-xmark text-[11px]" aria-hidden="true" />
        <span>Lost</span>
      </span>
    );
  }
  if (state === 'void') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 shrink-0 whitespace-nowrap">
        <i className="fa-solid fa-ban text-[11px]" aria-hidden="true" />
        <span>Void</span>
      </span>
    );
  }
  if (state === 'live') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-400 shrink-0 whitespace-nowrap">
        <i className="fa-solid fa-tower-broadcast text-[11px]" aria-hidden="true" />
        <span>Live</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 shrink-0 whitespace-nowrap">
      <i className="fa-regular fa-clock text-[11px]" aria-hidden="true" />
      <span>Pending</span>
    </span>
  );
};

export default function App() {
  const [utcToday, setUtcToday] = useState(todayUtc);
  const [date, setDate] = useState(todayUtc);
  const followTodayRef = useRef(true);
  const todayBtnRef = useRef<HTMLButtonElement | null>(null);

  const [data, setData] = useState<TopPicksResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedPlatform, setSelectedPlatform] = useState<PlatformKey>('1xbet');
  const [expandedId, setExpandedId] = useState<string | number | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const dateStrip = useMemo(() => buildDateStrip(utcToday), [utcToday]);
  const selectedDayMeta = dateStrip.find(d => d.iso === date) || dateStrip[HISTORY_DAYS];

  // Center the active Today button in the horizontal date strip on initial mount
  useEffect(() => {
    todayBtnRef.current?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, []);

  // Load saved analysis status only — never triggers automatic analysis
  const fetchSaved = useCallback(async (targetDate: string, background = false) => {
    if (!background) {
      setLoading(true);
      setError(null);
    }

    try {
      const res = await fetch(
        `/api/football/top-picks?${new URLSearchParams({ date: targetDate, league: 'all' })}`
      );
      const json: TopPicksResponse = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Error ${res.status}`);
      }
      setData(json);
      setError(null);
    } catch (err) {
      if (!background) {
        setError(err instanceof Error ? err.message : 'Unable to load games');
        setData(null);
      }
    } finally {
      if (!background) {
        setLoading(false);
      }
    }
  }, []);

  // Explicit button-triggered analysis for any day (-5 through +3)
  const runAnalyze = useCallback(async (targetDate: string) => {
    setAnalyzing(true);
    setError(null);
    try {
      const res = await fetch('/api/football/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: targetDate, league: 'all' }),
      });
      const json: TopPicksResponse = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Error ${res.status}`);
      }
      setData(json);
      setExpandedId(null);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Analysis failed');
    } finally {
      setAnalyzing(false);
    }
  }, []);

  useEffect(() => {
    fetchSaved(date, false);
    setExpandedId(null);
  }, [date, fetchSaved]);

  // UTC day rollover + quiet outcome sync ONLY for already-analyzed dates <= today
  useEffect(() => {
    const checkRollover = () => {
      const nowDay = todayUtc();
      setUtcToday(curr => (curr === nowDay ? curr : nowDay));
      if (followTodayRef.current) {
        setDate(curr => (curr === nowDay ? curr : nowDay));
      } else {
        const minAllowed = shiftIsoDate(nowDay, -HISTORY_DAYS);
        const maxAllowed = shiftIsoDate(nowDay, FUTURE_DAYS);
        setDate(curr => (curr < minAllowed ? minAllowed : curr > maxAllowed ? maxAllowed : curr));
      }
    };

    const rolloverTimer = window.setInterval(checkRollover, 60_000);
    const syncTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        const nowDay = todayUtc();
        if (followTodayRef.current && nowDay !== date) {
          setUtcToday(nowDay);
          setDate(nowDay);
        } else if (data?.analyzed && date <= nowDay) {
          fetchSaved(date, true);
        }
      }
    }, 3 * 60_000);

    const onFocus = () => {
      if (document.visibilityState === 'visible') checkRollover();
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);

    return () => {
      window.clearInterval(rolloverTimer);
      window.clearInterval(syncTimer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [date, data?.analyzed, fetchSaved]);

  const picks = data?.picks ?? [];
  const isAnalyzed = Boolean(data?.analyzed);
  const activePlatformMeta = ALLOWED_PLATFORMS.find(p => p.key === selectedPlatform)!;
  const hasDirectFeed = activePlatformMeta.sportmonksKey === '1xbet';

  const slipStats = useMemo(() => {
    if (!picks.length) return { totalOdds: 0, avgProb: 0, avgEv: 0 };
    const totalOdds = picks.reduce((acc, item) => acc * live1xBetQuote(item).odds, 1);
    const avgProb = picks.reduce((sum, item) => sum + item.pick.probability, 0) / picks.length;
    const avgEv =
      picks.reduce((sum, item) => {
        const q = live1xBetQuote(item);
        return sum + computeEvPct(item.pick.probability, q.odds);
      }, 0) / picks.length;
    return { totalOdds, avgProb, avgEv };
  }, [picks]);

  const flashCopied = (key: string) => {
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(curr => (curr === key ? null : curr)), 1600);
  };

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      flashCopied(key);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      flashCopied(key);
    }
  };

  const handleSelectDate = (iso: string) => {
    followTodayRef.current = iso === utcToday;
    setDate(iso);
  };

  const buildSlipText = () => {
    const lines = picks.map((item, idx) => {
      const q = live1xBetQuote(item);
      const ev = computeEvPct(item.pick.probability, q.odds);
      const xG = item.expectedGoals.total ?? item.expectedGoals.home + item.expectedGoals.away;
      const statusTag =
        item.outcome?.state === 'won'
          ? ' [Won]'
          : item.outcome?.state === 'lost'
            ? ' [Lost]'
            : item.outcome?.state === 'void'
              ? ' [Void]'
              : item.outcome?.state === 'live'
                ? ' [Live]'
                : '';
      return `${idx + 1}. ${item.fixture.home} vs ${item.fixture.away} (${item.fixture.league.name})${statusTag}\n   ${item.pick.label} @ ${formatOdds(q.odds)} (${q.source}) | P: ${formatPct(item.pick.probability, 0)} | EV: ${formatSignedPct(ev)} | xG: ${xG.toFixed(2)}`;
    });
    const rec = data?.record;
    const recordLine =
      rec && rec.settled > 0
        ? `\nRecord: ${rec.won}W-${rec.lost}L${rec.roiPct != null ? ` (${formatSignedPct(rec.roiPct)} ROI)` : ''}`
        : '';
    return `Osi-Bet · ${date} · 1xBet Live Odds${recordLine}\n\n${lines.join('\n\n')}\n\nTotal Odds: ${formatOdds(slipStats.totalOdds)}`;
  };

  const copySingle = (item: TopPickItem) => {
    const q = live1xBetQuote(item);
    const ev = computeEvPct(item.pick.probability, q.odds);
    const statusTag =
      item.outcome?.state === 'won'
        ? ' [Won]'
        : item.outcome?.state === 'lost'
          ? ' [Lost]'
          : item.outcome?.state === 'live'
            ? ' [Live]'
            : '';
    const text = `${item.fixture.home} vs ${item.fixture.away}${statusTag} — ${item.pick.label} @ ${formatOdds(q.odds)} (${q.source}) | Prob ${formatPct(item.pick.probability, 0)} | EV ${formatSignedPct(ev)}`;
    copyText(text, `match-${item.fixture.id}`);
  };

  const analyzedTimeLabel = useMemo(() => {
    if (!data?.analyzedAt) return null;
    const d = new Date(data.analyzedAt);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }, [data?.analyzedAt]);

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative min-h-screen w-full overflow-x-hidden bg-slate-950 text-white">
        {/* Atmospheric full-bleed background */}
        <video
          src="/video/football-bg.mp4"
          poster="/images/hero-stadium.jpg"
          autoPlay
          loop
          muted
          playsInline
          preload="auto"
          aria-hidden="true"
          className="fixed inset-0 w-full h-full object-cover pointer-events-none select-none z-0 opacity-30"
        />
        <div
          className="fixed inset-0 bg-gradient-to-b from-slate-950/80 via-slate-950/92 to-slate-950 pointer-events-none z-0"
          aria-hidden="true"
        />

        {/* Clean single-column layout */}
        <div className="relative z-10 max-w-[520px] mx-auto w-full min-h-screen px-4 pt-5 pb-28 flex flex-col">
          {/* Minimal Header — logo + wordmark only */}
          <header className="flex items-center gap-2.5 pb-4">
            <OsiBetLogo size={34} />
            <span className="font-display text-xl font-extrabold tracking-tight text-white whitespace-nowrap shrink-0">
              Osi-Bet
            </span>
          </header>

          {/* Sofascore-style horizontal date strip: last 5 days, Today, next 3 days */}
          <nav
            aria-label="Select match day"
            className="flex items-stretch overflow-x-auto no-scrollbar border-b border-white/10 -mx-4 px-4"
          >
            {dateStrip.map(d => {
              const selected = d.iso === date;
              return (
                <button
                  key={d.iso}
                  ref={d.isToday ? todayBtnRef : null}
                  type="button"
                  onClick={() => handleSelectDate(d.iso)}
                  className={`relative flex-1 min-w-[54px] py-2.5 px-1 flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    selected ? 'text-white' : 'text-slate-500 hover:text-slate-300'
                  }`}
                >
                  <span
                    className={`font-mono text-xs font-bold tabular-nums leading-none ${
                      selected ? 'text-emerald-400' : d.isToday ? 'text-slate-200' : ''
                    }`}
                  >
                    {d.dayNum}
                  </span>
                  <span className="text-[11px] font-medium leading-none">{d.dayLabel}</span>
                  {selected && (
                    <motion.span
                      layoutId="date-underline"
                      transition={SPRING_LINE}
                      className="absolute bottom-0 inset-x-1.5 h-[2px] bg-emerald-400"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* 4-Platform Switcher — underline tabs, zero pills */}
          <nav
            aria-label="Betting platforms"
            className="grid grid-cols-4 border-b border-white/10"
          >
            {ALLOWED_PLATFORMS.map(platform => {
              const selected = platform.key === selectedPlatform;
              return (
                <button
                  key={platform.key}
                  type="button"
                  onClick={() => setSelectedPlatform(platform.key)}
                  className={`relative py-3 px-1 text-[11px] font-medium transition-colors cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 ${
                    selected ? 'text-white' : 'text-slate-500 hover:text-slate-300'
                  }`}
                >
                  <PlatformIcon platform={platform.key} size={18} />
                  <span className="truncate">{platform.label}</span>
                  {selected && (
                    <motion.span
                      layoutId="platform-underline"
                      transition={SPRING_LINE}
                      className="absolute bottom-0 inset-x-2 h-[2px] bg-white"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Quiet honest reference note (unboxed) */}
          {!hasDirectFeed && (
            <p className="text-xs text-slate-400 pt-3 flex items-center gap-1.5">
              <i className="fa-solid fa-circle-info text-slate-500 shrink-0" aria-hidden="true" />
              <span>
                No direct {activePlatformMeta.label} odds feed available. Showing live 1xBet
                reference odds.
              </span>
            </p>
          )}

          {/* Main Content Area */}
          <main className="flex-1 flex flex-col pt-4">
            {loading ? (
              <div className="divide-y divide-white/10">
                {[1, 2, 3].map(i => (
                  <div key={i} className="py-5 flex flex-col gap-3">
                    <div className="h-3 w-32 bg-white/8" />
                    <div className="h-10 w-full bg-white/5" />
                    <div className="h-3 w-48 bg-white/8" />
                  </div>
                ))}
              </div>
            ) : error ? (
              <div className="py-16 text-center flex flex-col items-center gap-3">
                <i
                  className="fa-solid fa-circle-exclamation text-xl text-rose-400"
                  aria-hidden="true"
                />
                <p className="text-sm text-slate-200 max-w-xs">{error}</p>
                <button
                  type="button"
                  onClick={() => runAnalyze(date)}
                  disabled={analyzing}
                  className="mt-1 h-10 px-5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-sm font-semibold text-white inline-flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <i
                    className={`fa-solid ${analyzing ? 'fa-spinner fa-spin' : 'fa-rotate-right'} text-xs`}
                    aria-hidden="true"
                  />
                  <span>{analyzing ? 'Analyzing...' : 'Try again'}</span>
                </button>
              </div>
            ) : !isAnalyzed ? (
              /* Button-triggered analysis prompt — no games analyzed until pressed */
              <motion.section
                key={`prompt-${date}`}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={SPRING_FAST}
                className="py-20 text-center flex flex-col items-center gap-3"
              >
                <i className="fa-regular fa-futbol text-3xl text-emerald-400 mb-1" aria-hidden="true" />
                <h1 className="font-display text-2xl font-extrabold tracking-tight text-white">
                  {selectedDayMeta?.fullLabel || date}
                </h1>
                <p className="text-sm text-slate-400 max-w-[290px] leading-relaxed">
                  {selectedDayMeta?.isFuture
                    ? `Pre-analyze upcoming matches for ${selectedDayMeta.fullLabel} using completed match history and live 1xBet odds.`
                    : `Click below to analyze ${selectedDayMeta?.fullLabel || date} fixtures and rank the top 5 value picks (1.30–1.80).`}
                </p>
                <motion.button
                  whileTap={{ scale: 0.96 }}
                  type="button"
                  disabled={analyzing}
                  onClick={() => runAnalyze(date)}
                  className="mt-4 h-12 px-7 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-70 text-sm font-bold text-white inline-flex items-center gap-2.5 cursor-pointer transition-colors"
                >
                  <i
                    className={`fa-solid ${analyzing ? 'fa-spinner fa-spin' : 'fa-bolt'} text-xs`}
                    aria-hidden="true"
                  />
                  <span>
                    {analyzing
                      ? 'Analyzing matches...'
                      : `Analyze ${selectedDayMeta?.fullLabel || date}`}
                  </span>
                </motion.button>
                <p className="text-xs text-slate-500 mt-1 tabular-nums">
                  {date}
                </p>
              </motion.section>
            ) : !picks.length ? (
              <div className="py-16 text-center flex flex-col items-center gap-3">
                <i className="fa-regular fa-futbol text-2xl text-slate-500" aria-hidden="true" />
                <p className="text-sm text-slate-300">
                  No qualifying fixtures with live odds between 1.30 and 1.80 for {date}.
                </p>
                <button
                  type="button"
                  disabled={analyzing}
                  onClick={() => runAnalyze(date)}
                  className="mt-1 h-10 px-5 rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-60 text-xs font-semibold text-white inline-flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <i
                    className={`fa-solid ${analyzing ? 'fa-spinner fa-spin' : 'fa-rotate-right'} text-[11px]`}
                    aria-hidden="true"
                  />
                  <span>{analyzing ? 'Analyzing...' : 'Check again'}</span>
                </button>
              </div>
            ) : (
              <>
                {/* Clean flat summary row — hairline dividers, zero boxes */}
                <div className="flex items-center justify-between gap-3 py-3 border-b border-white/10 text-xs tabular-nums">
                  <div className="flex items-center gap-3 min-w-0 flex-wrap">
                    {data?.record && data.record.settled > 0 && (
                      <>
                        <span className="font-mono font-bold">
                          <span className="text-emerald-400">{data.record.won}W</span>
                          <span className="text-slate-600">-</span>
                          <span className="text-rose-400">{data.record.lost}L</span>
                        </span>
                        <span className="text-slate-700" aria-hidden="true">·</span>
                      </>
                    )}
                    <span className="text-slate-400">
                      Avg prob{' '}
                      <strong className="font-mono text-white">
                        {formatPct(slipStats.avgProb, 1)}
                      </strong>
                    </span>
                    <span className="text-slate-700" aria-hidden="true">·</span>
                    <span className="text-slate-400">
                      {data?.record && data.record.settled > 0 && data.record.roiPct != null
                        ? 'ROI '
                        : 'Avg EV '}
                      <strong
                        className={`font-mono ${
                          (data?.record && data.record.settled > 0 && data.record.roiPct != null
                            ? data.record.roiPct
                            : slipStats.avgEv) >= 0
                            ? 'text-emerald-400'
                            : 'text-rose-400'
                        }`}
                      >
                        {formatSignedPct(
                          data?.record && data.record.settled > 0 && data.record.roiPct != null
                            ? data.record.roiPct
                            : slipStats.avgEv
                        )}
                      </strong>
                    </span>
                  </div>
                  {analyzedTimeLabel && (
                    <span className="text-[11px] text-slate-500 font-mono shrink-0">
                      {analyzedTimeLabel}
                    </span>
                  )}
                </div>

                {/* Editorial Top 5 List — zero nested cards, zero pills */}
                <section aria-label="Analyzed match picks" className="divide-y divide-white/10">
                  {picks.map((item, idx) => {
                    const f = item.fixture;
                    const p = item.pick;
                    const activeQuote = live1xBetQuote(item);
                    const evPct = computeEvPct(p.probability, activeQuote.odds);
                    const kellyPct = computeKellyPct(p.probability, activeQuote.odds);
                    const fairOdds = p.fairOdds ?? 1 / p.probability;
                    const matchCopied = copiedKey === `match-${f.id}`;
                    const isLive =
                      ['1H', '2H', '1ST', '2ND', 'HT', 'ET', 'BREAK', 'LIVE', 'PEN'].includes(
                        f.status
                      ) || item.outcome?.state === 'live';
                    const isExpanded = expandedId === f.id;
                    const totalXg =
                      item.expectedGoals.total ?? item.expectedGoals.home + item.expectedGoals.away;
                    const homeXgShare = totalXg > 0 ? (item.expectedGoals.home / totalXg) * 100 : 50;
                    const explanations = isExpanded
                      ? buildMatchExplanation(item, activeQuote.odds)
                      : [];

                    return (
                      <motion.article
                        key={`${date}-${f.id}`}
                        initial={{ opacity: 0, y: 12 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ ...SPRING_FAST, delay: idx * 0.04 }}
                        className="py-4"
                      >
                        {/* Tappable Match Block */}
                        <div
                          role="button"
                          tabIndex={0}
                          aria-expanded={isExpanded}
                          onClick={() => setExpandedId(curr => (curr === f.id ? null : f.id))}
                          onKeyDown={e => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setExpandedId(curr => (curr === f.id ? null : f.id));
                            }
                          }}
                          className="cursor-pointer group"
                        >
                          {/* Meta Line: Rank · League · Time/Status */}
                          <div className="flex items-center justify-between gap-2 text-xs text-slate-400 mb-3">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                                {item.rank}.
                              </span>
                              <TeamLogo src={f.league.imagePath} name={f.league.name} size="sm" />
                              <span className="truncate text-slate-300 font-medium">
                                {f.league.name}
                              </span>
                            </div>

                            <div className="flex items-center gap-2.5 shrink-0">
                              <span
                                className={`font-mono text-[11px] tabular-nums ${
                                  isLive ? 'text-rose-400 font-semibold' : 'text-slate-500'
                                }`}
                              >
                                {f.status === 'FT' || f.status === 'AET' || f.status === 'FT_PEN'
                                  ? f.status
                                  : isLive && f.score
                                    ? f.status
                                    : formatTime(f.date)}
                              </span>
                              <span className="text-slate-700" aria-hidden="true">·</span>
                              <OutcomeText outcome={item.outcome} />
                            </div>
                          </div>

                          {/* Matchup Row */}
                          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 mb-3.5">
                            <div className="flex flex-col items-center text-center gap-1 min-w-0">
                              <TeamLogo src={f.homeLogo} name={f.home} />
                              <span className="text-[13px] font-semibold text-white leading-tight line-clamp-2">
                                {f.home}
                              </span>
                              <FormSequence form={item.form?.home} />
                            </div>

                            <div className="flex flex-col items-center gap-0.5 px-1">
                              <span className="font-mono text-base font-bold text-white tabular-nums tracking-tight">
                                {f.score && f.status !== 'NS'
                                  ? `${f.score.home} - ${f.score.away}`
                                  : 'vs'}
                              </span>
                              <span className="text-[10px] font-mono text-slate-500 tabular-nums">
                                xG {totalXg.toFixed(2)}
                              </span>
                            </div>

                            <div className="flex flex-col items-center text-center gap-1 min-w-0">
                              <TeamLogo src={f.awayLogo} name={f.away} />
                              <span className="text-[13px] font-semibold text-white leading-tight line-clamp-2">
                                {f.away}
                              </span>
                              <FormSequence form={item.form?.away} />
                            </div>
                          </div>

                          {/* Selection + Live Odd Action Row */}
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-sm font-bold text-white truncate">
                                  {p.label}
                                </span>
                                <span className="text-xs font-mono text-slate-400 tabular-nums shrink-0">
                                  {formatPct(p.probability, 0)}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 mt-0.5 text-[11px] font-mono tabular-nums text-slate-400">
                                <span
                                  className={
                                    evPct >= 0 ? 'text-emerald-400 font-semibold' : 'text-amber-300'
                                  }
                                >
                                  EV {formatSignedPct(evPct)}
                                </span>
                                <span className="text-slate-700" aria-hidden="true">·</span>
                                <span>Fair {formatOdds(fairOdds)}</span>
                                {kellyPct > 0 && (
                                  <>
                                    <span className="text-slate-700" aria-hidden="true">·</span>
                                    <span className="text-slate-300">¼K {kellyPct.toFixed(1)}%</span>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={e => {
                                  e.stopPropagation();
                                  copySingle(item);
                                }}
                                aria-label={`Copy ${f.home} vs ${f.away}`}
                                className="h-9 px-3 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 inline-flex items-center gap-2 cursor-pointer transition-colors"
                              >
                                <PlatformIcon platform="1xbet" size={16} />
                                <span className="font-mono text-sm font-bold text-emerald-400 tabular-nums">
                                  {formatOdds(activeQuote.odds)}
                                </span>
                                <i
                                  className={`fa-solid ${
                                    matchCopied
                                      ? 'fa-check text-emerald-300'
                                      : 'fa-copy text-emerald-400/75'
                                  } text-[10px]`}
                                  aria-hidden="true"
                                />
                              </button>

                              <span
                                className="w-7 h-9 inline-flex items-center justify-center text-slate-500 group-hover:text-slate-300 transition-colors"
                                aria-hidden="true"
                              >
                                <i
                                  className={`fa-solid fa-chevron-down text-[11px] transition-transform duration-200 ${
                                    isExpanded ? 'rotate-180 text-emerald-400' : ''
                                  }`}
                                />
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Expanded Match Analysis — clean open-air typography & hairlines */}
                        <AnimatePresence initial={false}>
                          {isExpanded && (
                            <motion.div
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: 0.22 }}
                              className="overflow-hidden"
                            >
                              <div className="pt-4 mt-4 border-t border-white/10 flex flex-col gap-5">
                                {/* Reasoning summary */}
                                <div>
                                  <h3 className="text-xs font-semibold text-white mb-2 flex items-center gap-2">
                                    <i
                                      className="fa-solid fa-chart-line text-emerald-400 text-[11px]"
                                      aria-hidden="true"
                                    />
                                    <span>Match analysis</span>
                                  </h3>
                                  <ul className="flex flex-col gap-1.5 text-xs text-slate-300 leading-relaxed">
                                    {explanations.map((line, i) => (
                                      <li key={i} className="flex items-start gap-2">
                                        <i
                                          className="fa-solid fa-angle-right text-[10px] text-emerald-400 mt-1 shrink-0"
                                          aria-hidden="true"
                                        />
                                        <span>{line}</span>
                                      </li>
                                    ))}
                                  </ul>
                                </div>

                                {/* 1X2 Probabilities */}
                                <div className="flex flex-col gap-2">
                                  <div className="flex items-center justify-between text-xs font-mono text-slate-300 tabular-nums">
                                    <span>1 · {formatPct(item.markets['1x2'].home, 0)}</span>
                                    <span>X · {formatPct(item.markets['1x2'].draw, 0)}</span>
                                    <span>2 · {formatPct(item.markets['1x2'].away, 0)}</span>
                                  </div>
                                  <div className="h-1.5 w-full overflow-hidden flex bg-white/10">
                                    <div
                                      className="h-full bg-emerald-400"
                                      style={{ width: `${item.markets['1x2'].home * 100}%` }}
                                    />
                                    <div
                                      className="h-full bg-slate-400"
                                      style={{ width: `${item.markets['1x2'].draw * 100}%` }}
                                    />
                                    <div
                                      className="h-full bg-sky-400"
                                      style={{ width: `${item.markets['1x2'].away * 100}%` }}
                                    />
                                  </div>
                                  <div className="flex items-center justify-between text-xs text-slate-400 pt-1 tabular-nums">
                                    <span>
                                      Over / Under 2.5{' '}
                                      <strong className="font-mono text-slate-200 ml-1">
                                        {formatPct(item.markets.over25, 0)} /{' '}
                                        {formatPct(item.markets.under25, 0)}
                                      </strong>
                                    </span>
                                    <span>
                                      BTTS{' '}
                                      <strong className="font-mono text-slate-200 ml-1">
                                        {formatPct(item.markets.btts, 0)} /{' '}
                                        {formatPct(item.markets.bttsNo, 0)}
                                      </strong>
                                    </span>
                                  </div>
                                </div>

                                {/* Expected Goals */}
                                <div>
                                  <div className="flex items-center justify-between text-xs font-mono text-slate-300 mb-1.5 tabular-nums">
                                    <span>{item.expectedGoals.home.toFixed(2)} xG</span>
                                    <span className="font-sans text-slate-500">Expected goals</span>
                                    <span>{item.expectedGoals.away.toFixed(2)} xG</span>
                                  </div>
                                  <div className="h-1.5 w-full bg-white/10 overflow-hidden flex">
                                    <div
                                      className="h-full bg-emerald-400"
                                      style={{ width: `${homeXgShare}%` }}
                                    />
                                    <div
                                      className="h-full bg-sky-400"
                                      style={{ width: `${100 - homeXgShare}%` }}
                                    />
                                  </div>
                                </div>

                                {/* Top 4 Exact Scorelines */}
                                {item.topScorelines && item.topScorelines.length > 0 && (
                                  <div>
                                    <h3 className="text-xs font-semibold text-slate-300 mb-2">
                                      Most likely scores
                                    </h3>
                                    <div className="grid grid-cols-4 gap-2 text-center border-y border-white/10 py-2.5">
                                      {item.topScorelines.map(s => (
                                        <div key={s.score}>
                                          <div className="font-mono text-xs font-bold text-white tabular-nums">
                                            {s.score}
                                          </div>
                                          <div className="font-mono text-[10px] text-emerald-400 tabular-nums mt-0.5">
                                            {formatPct(s.probability, 1)}
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}

                                {/* Key Model Numbers */}
                                <div className="grid grid-cols-4 gap-2 text-center">
                                  <div>
                                    <div className="text-[11px] text-slate-500">Confidence</div>
                                    <div className="font-mono text-xs font-bold text-white tabular-nums mt-0.5">
                                      {p.confidenceScore ?? '—'}
                                    </div>
                                  </div>
                                  <div>
                                    <div className="text-[11px] text-slate-500">Edge</div>
                                    <div
                                      className={`font-mono text-xs font-bold tabular-nums mt-0.5 ${
                                        p.edge >= 0 ? 'text-emerald-400' : 'text-amber-300'
                                      }`}
                                    >
                                      {formatSignedPct(p.edge * 100)}
                                    </div>
                                  </div>
                                  <div>
                                    <div className="text-[11px] text-slate-500">Margin</div>
                                    <div className="font-mono text-xs font-bold text-slate-200 tabular-nums mt-0.5">
                                      {p.overroundPct != null ? `${p.overroundPct.toFixed(1)}%` : '—'}
                                    </div>
                                  </div>
                                  <div>
                                    <div className="text-[11px] text-slate-500">H2H</div>
                                    <div className="font-mono text-xs font-bold text-slate-200 tabular-nums mt-0.5">
                                      {item.h2h?.matches
                                        ? `${item.h2h.homeWins}-${item.h2h.draws}-${item.h2h.awayWins}`
                                        : '0'}
                                    </div>
                                  </div>
                                </div>

                                {/* Real Last-5 Match History Logs */}
                                {((item.form?.home && item.form.home.length > 0) ||
                                  (item.form?.away && item.form.away.length > 0)) && (
                                  <div className="grid grid-cols-2 gap-4 text-[11px]">
                                    <div>
                                      <div className="font-semibold text-slate-200 mb-1.5 truncate">
                                        {f.home} · Last 5
                                      </div>
                                      <div className="flex flex-col gap-1">
                                        {[...(item.form?.home ?? [])].reverse().map((m, i) => (
                                          <div
                                            key={`${m.date}-${i}`}
                                            className="flex items-center justify-between gap-2 text-slate-400"
                                          >
                                            <span className="truncate">{m.opponent}</span>
                                            <span className="shrink-0 font-mono tabular-nums flex items-center gap-1.5">
                                              <span>
                                                {m.gf}-{m.ga}
                                              </span>
                                              <span
                                                className={
                                                  m.result === 'W'
                                                    ? 'text-emerald-400 font-bold'
                                                    : m.result === 'L'
                                                      ? 'text-rose-400 font-bold'
                                                      : 'text-slate-300 font-bold'
                                                }
                                              >
                                                {m.result}
                                              </span>
                                            </span>
                                          </div>
                                        ))}
                                      </div>
                                    </div>

                                    <div>
                                      <div className="font-semibold text-slate-200 mb-1.5 truncate">
                                        {f.away} · Last 5
                                      </div>
                                      <div className="flex flex-col gap-1">
                                        {[...(item.form?.away ?? [])].reverse().map((m, i) => (
                                          <div
                                            key={`${m.date}-${i}`}
                                            className="flex items-center justify-between gap-2 text-slate-400"
                                          >
                                            <span className="truncate">{m.opponent}</span>
                                            <span className="shrink-0 font-mono tabular-nums flex items-center gap-1.5">
                                              <span>
                                                {m.gf}-{m.ga}
                                              </span>
                                              <span
                                                className={
                                                  m.result === 'W'
                                                    ? 'text-emerald-400 font-bold'
                                                    : m.result === 'L'
                                                      ? 'text-rose-400 font-bold'
                                                      : 'text-slate-300 font-bold'
                                                }
                                              >
                                                {m.result}
                                              </span>
                                            </span>
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {/* Other qualifying options as plain inline text */}
                                {item.alternativePicks && item.alternativePicks.length > 0 && (
                                  <p className="text-xs text-slate-400 leading-relaxed">
                                    <span className="text-slate-300 font-medium mr-2">
                                      Other options:
                                    </span>
                                    {item.alternativePicks.map((alt, i) => (
                                      <React.Fragment key={alt.key}>
                                        {i > 0 && (
                                          <span className="mx-1.5 text-slate-600" aria-hidden="true">
                                            ·
                                          </span>
                                        )}
                                        <span className="whitespace-nowrap">
                                          {alt.label}{' '}
                                          <strong className="font-mono text-emerald-400 tabular-nums">
                                            {formatOdds(alt.odds)}
                                          </strong>
                                        </span>
                                      </React.Fragment>
                                    ))}
                                  </p>
                                )}

                                {/* 4 Supported Platforms Comparison */}
                                <div className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-white/10 pt-3">
                                  {ALLOWED_PLATFORMS.map(platform => {
                                    const live = platform.key === '1xbet';
                                    return (
                                      <div
                                        key={platform.key}
                                        className="flex items-center justify-between gap-2 text-xs"
                                      >
                                        <span
                                          className={`inline-flex items-center gap-2 min-w-0 ${
                                            live ? 'text-white font-medium' : 'text-slate-500'
                                          }`}
                                        >
                                          <PlatformIcon platform={platform.key} size={16} />
                                          <span className="truncate">{platform.label}</span>
                                        </span>
                                        <span
                                          className={`font-mono font-bold tabular-nums shrink-0 ${
                                            live ? 'text-emerald-400' : 'text-slate-600'
                                          }`}
                                        >
                                          {live ? formatOdds(activeQuote.odds) : '—'}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>

                                {item.ratings && (
                                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 tabular-nums">
                                    <span>
                                      {f.home}: ATT {item.ratings.homeAttack.toFixed(2)} / DEF{' '}
                                      {item.ratings.homeDefense.toFixed(2)}
                                    </span>
                                    <span>
                                      {f.away}: ATT {item.ratings.awayAttack.toFixed(2)} / DEF{' '}
                                      {item.ratings.awayDefense.toFixed(2)}
                                    </span>
                                  </div>
                                )}
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </motion.article>
                    );
                  })}
                </section>
              </>
            )}
          </main>
        </div>

        {/* Clean Minimal Bottom Action Bar */}
        <AnimatePresence>
          {isAnalyzed && picks.length > 0 && (
            <motion.footer
              initial={{ y: 72, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 72, opacity: 0 }}
              transition={SPRING_FAST}
              className="fixed bottom-0 inset-x-0 z-20 bg-slate-950/95 border-t border-white/10 backdrop-blur-md"
            >
              <div className="max-w-[520px] mx-auto px-4 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                    <span>{picks.length} picks</span>
                    <span className="text-slate-700" aria-hidden="true">·</span>
                    <PlatformIcon platform="1xbet" size={14} />
                    <span className="text-slate-300">1xBet</span>
                  </div>
                  <div className="font-mono text-lg font-bold text-white tabular-nums leading-tight">
                    {formatOdds(slipStats.totalOdds)}{' '}
                    <span className="text-xs font-medium text-emerald-400">odds</span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={analyzing}
                    onClick={() => runAnalyze(date)}
                    aria-label="Re-analyze day"
                    title="Re-analyze day"
                    className="h-10 w-10 rounded-lg bg-white/8 hover:bg-white/14 disabled:opacity-50 text-slate-200 inline-flex items-center justify-center cursor-pointer transition-colors"
                  >
                    <i
                      className={`fa-solid ${analyzing ? 'fa-spinner fa-spin' : 'fa-rotate-right'} text-xs`}
                      aria-hidden="true"
                    />
                  </button>

                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    type="button"
                    onClick={() => copyText(buildSlipText(), 'slip')}
                    className="h-10 px-5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-sm font-bold text-white inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <i
                      className={`fa-solid ${copiedKey === 'slip' ? 'fa-check' : 'fa-copy'} text-xs`}
                      aria-hidden="true"
                    />
                    <span>{copiedKey === 'slip' ? 'Copied' : 'Copy Slip'}</span>
                  </motion.button>
                </div>
              </div>
            </motion.footer>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
