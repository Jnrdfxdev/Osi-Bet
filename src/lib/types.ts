export interface LeagueItem {
  id: number;
  name: string;
  country: string;
  image?: string;
  imagePath?: string | null;
}

export interface ActiveLeagueSummary {
  id: number;
  name: string;
  country: string;
  fixtures: number;
}

export interface FormEntry {
  result: 'W' | 'D' | 'L';
  gf: number;
  ga: number;
  opponent: string;
  venue: 'H' | 'A';
  date: string;
}

export interface HeadToHeadSummary {
  matches: number;
  homeWins: number;
  draws: number;
  awayWins: number;
  avgGoals: number | null;
}

export interface TeamRatings {
  homeAttack: number;
  homeDefense: number;
  awayAttack: number;
  awayDefense: number;
}

export interface FixtureItem {
  id: number | string;
  date: string | null;
  status: string;
  statusLong: string;
  venue: string | null;
  league: {
    id: number;
    name: string;
    country: string;
    imagePath?: string | null;
  };
  home: string;
  homeLogo?: string | null;
  away: string;
  awayLogo?: string | null;
  score?: { home: number; away: number } | null;
}

export interface BookmakerQuote {
  bookmakerId: number;
  bookmakerName: string;
  odds: number;
}

export interface MarketPick {
  key: string;
  label: string;
  shortLabel: string;
  category: string;
  odds: number;
  fairOdds?: number;
  oddsSource: 'bookmaker' | 'model';
  bookmakerName?: string | null;
  bestBookmaker?: string | null;
  bestOdds?: number;
  quotes?: BookmakerQuote[];
  probability: number;
  impliedProbability: number;
  rawImpliedProbability?: number;
  overroundPct?: number | null;
  edge: number;
  evPct?: number;
  kellyPct?: number;
  confidenceScore?: number;
}

export interface MatchMarkets {
  '1x2': { home: number; draw: number; away: number };
  doubleChance: { '1x': number; x2: number; '12': number };
  over25: number;
  under25: number;
  btts: number;
  bttsNo: number;
}

export interface PickOutcome {
  state: 'won' | 'lost' | 'void' | 'live' | 'pending';
  label: string;
  currentHit: boolean | null;
  finalScore?: string;
}

export interface RecordSummary {
  won: number;
  lost: number;
  void: number;
  live: number;
  pending: number;
  settled: number;
  winRatePct: number | null;
  roiPct: number | null;
}

export interface ScorelineProb {
  score: string;
  probability: number;
}

export interface FormStats {
  gfAvg: number;
  gaAvg: number;
  cleanSheets: number;
  bttsCount: number;
  over25Count: number;
}

export interface TopPickItem {
  rank: number;
  fixture: FixtureItem;
  pick: MarketPick;
  outcome?: PickOutcome;
  alternativePicks: MarketPick[];
  coverage: {
    home: number;
    away: number;
    homeTotal?: number;
    awayTotal?: number;
    leagueSample?: number;
  };
  ratings?: TeamRatings;
  expectedGoals: { home: number; away: number; total?: number };
  topScorelines?: ScorelineProb[];
  form?: { home: FormEntry[]; away: FormEntry[] };
  formStats?: { home: FormStats; away: FormStats };
  h2h?: HeadToHeadSummary;
  markets: MatchMarkets;
  modelVersion: string;
}

export interface TopPicksResponse {
  ok: boolean;
  configured?: boolean;
  analyzed?: boolean;
  analyzedAt?: string;
  provider?: string;
  date: string;
  league: string;
  oddsRange: { min: number; max: number };
  limit: number;
  totalFixtures?: number;
  analyzedCount?: number;
  qualifiedCount?: number;
  leaguesCovered?: number;
  planLeagues?: { id: number; name: string; country: string }[];
  activeLeaguesToday?: ActiveLeagueSummary[];
  availableBookmakers?: string[];
  oddsMode?: string;
  modelVersion?: string;
  record?: RecordSummary;
  picks: TopPickItem[];
  warnings?: string[];
  error?: string;
}
