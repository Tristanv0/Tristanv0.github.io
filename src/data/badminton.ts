import type { CalendarActivity } from './activity-calendar';

export interface BadmintonMatch {
  timestamp: string;
  timeLabel: string;
  result: 'Win' | 'Loss' | 'Unrecorded';
  score: string;
  calories: string;
  averageHeartRate: string;
  maxHeartRate: string;
  distance: string;
  swings: string;
}
export interface BadmintonDay {
  date: string;
  dateLabel: string;
  calories: string;
  averageHeartRate: string;
  distance: string;
  swings: string;
  games: string;
  record: string;
  winRate: string;
  unrecorded: number;
  matches: BadmintonMatch[];
}
export interface BadmintonSnapshot {
  days: BadmintonDay[];
  allDays: BadmintonDay[];
  calendarEntries: CalendarActivity[];
  available: boolean;
  lifetime: { games: string; record: string; calories: string; swings: string } | null;
}

type Row = Record<string, unknown>;
const object = (value: unknown): Row =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const number = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
const metric = (value: unknown, decimals = 0) => {
  const parsed = number(value);
  return parsed === null ? '—' : new Intl.NumberFormat('en-CA', { maximumFractionDigits: decimals }).format(parsed);
};
const sum = (rows: Row[], key: string): number | null => {
  const values = rows.map(row => number(row[key])).filter((value): value is number => value !== null);
  return values.length ? values.reduce((total, value) => total + value, 0) : null;
};
const timeZone = 'America/Toronto';
const dateFormat = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFormat = new Intl.DateTimeFormat('en-CA', { timeZone, hour: 'numeric', minute: '2-digit' });
function calendarDate(date: Date): string {
  const parts = dateFormat.formatToParts(date);
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type)!.value).join('-');
}
function record(rows: Row[]) {
  const wins = rows.filter(row => row.won === true).length;
  const losses = rows.filter(row => row.won === false).length;
  return { label: `${wins} - ${losses}`, wins, losses, unrecorded: rows.length - wins - losses };
}

export function parseBadmintonSnapshot(payload: unknown, limit = 5): BadmintonSnapshot {
  const data = object(object(payload).data);
  if (!Array.isArray(data.games)) throw new Error('Invalid Shuttls snapshot.');
  const groups = new Map<string, Row[]>();
  const history = data.games.map(object).filter(game =>
    typeof game.played_at === 'string'
    && /(?:Z|[+-]\d{2}:\d{2})$/i.test(game.played_at)
    && Number.isFinite(Date.parse(game.played_at)));
  for (const game of history) {
    const date = calendarDate(new Date(String(game.played_at)));
    const games = groups.get(date) ?? [];
    games.push(game);
    groups.set(date, games);
  }
  const dates = [...groups.keys()].sort((a, b) => b.localeCompare(a));
  const calendarEntries = dates.map((date): CalendarActivity => ({
    id: date, date, hobby: 'badminton', title: 'Badminton',
  }));
  const allDays = dates.map(date => {
    const games = groups.get(date)!.sort((a, b) => Date.parse(String(a.played_at)) - Date.parse(String(b.played_at)));
    const results = record(games);
    // Durations are absent from Shuttls, so this is a mean of recorded game
    // averages, not a duration-weighted heart rate or a measure of playing time.
    const rates = games.map(game => number(game.avg_heart_rate)).filter((value): value is number => value !== null && value > 0);
    const distance = sum(games, 'distance_m');
    return {
      date,
      dateLabel: new Intl.DateTimeFormat('en-CA', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`)),
      calories: metric(sum(games, 'calories')),
      averageHeartRate: metric(rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : null),
      distance: metric(distance === null ? null : distance / 1000, 2),
      swings: metric(sum(games, 'swings')),
      games: metric(games.length),
      record: results.label,
      winRate: results.wins + results.losses > 0
        ? `${metric(results.wins / (results.wins + results.losses) * 100, 1)}%` : '—',
      unrecorded: results.unrecorded,
      matches: games.map(game => {
        const distance = number(game.distance_m);
        return {
          timestamp: new Date(String(game.played_at)).toISOString(),
          timeLabel: timeFormat.format(new Date(String(game.played_at))),
          result: game.won === true ? 'Win' as const : game.won === false ? 'Loss' as const : 'Unrecorded' as const,
          score: `${metric(game.score)} - ${metric(game.opponent_score)}`,
          calories: metric(game.calories),
          averageHeartRate: metric(number(game.avg_heart_rate) === 0 ? null : game.avg_heart_rate),
          maxHeartRate: metric(number(game.max_heart_rate) === 0 ? null : game.max_heart_rate),
          distance: metric(distance === null ? null : distance / 1000, 2),
          swings: metric(game.swings),
        };
      }),
    };
  });
  const totals = object(data.totals);
  const allGames = data.games.map(object);
  const results = record(allGames);
  // Provider totals cover the full history, independently of the five cards.
  const wins = number(totals.wins) ?? results.wins;
  const losses = number(totals.losses) ?? results.losses;
  return {
    days: allDays.slice(0, Math.max(0, Math.floor(limit))), allDays, calendarEntries, available: true,
    lifetime: {
      games: metric(number(totals.games) ?? allGames.length),
      record: `${metric(wins)} - ${metric(losses)}`,
      calories: metric(number(totals.calories) ?? sum(allGames, 'calories')),
      swings: metric(number(totals.swings) ?? sum(allGames, 'swings')),
    },
  };
}

export async function getRecentBadminton(apiOrigin: string, limit = 5): Promise<BadmintonSnapshot> {
  try {
    const response = await fetch(new URL('/api/shuttls', apiOrigin), {
      headers: { Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`Shuttls API returned ${response.status}.`);
    return parseBadmintonSnapshot(await response.json(), limit);
  } catch {
    return { days: [], allDays: [], calendarEntries: [], available: false, lifetime: null };
  }
}
