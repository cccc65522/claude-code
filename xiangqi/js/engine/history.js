// Finished games, newest first. Pure list helpers; the app keeps the list in localStorage.
//
//   entry: { key, date, mode, humanSide, levelId, timeId, startFen, moves: [iccs...],
//            result, opening, analysis? }
//   key:   startFen + moves, so the same game is stored once.

export const HISTORY_MAX = 50;

export const historyKey = (startFen, moves) => `${startFen}|${moves.join(' ')}`;

// Add (or replace) an entry, keeping the newest `max`.
export function addToHistory(list, entry, max = HISTORY_MAX) {
  const rest = list.filter(e => e.key !== entry.key);
  return [entry, ...rest].slice(0, max);
}

// Merge fields into the entry with `key`, if it is there.
export function updateHistory(list, key, fields) {
  return list.map(e => (e.key === key ? { ...e, ...fields } : e));
}

export function removeFromHistory(list, key) {
  return list.filter(e => e.key !== key);
}

// Read a stored list defensively: drop anything malformed.
export function sanitizeHistory(data) {
  if (!Array.isArray(data)) return [];
  return data.filter(e => e && typeof e.key === 'string' && typeof e.startFen === 'string' && Array.isArray(e.moves)).slice(0, HISTORY_MAX);
}

// Results against the computer, per level: { [levelId]: { games, win, draw, loss } }.
// Only finished games count.
export function levelRecord(list) {
  const out = {};
  for (const e of list) {
    if (e.mode !== 'ai' || !e.result || !e.levelId) continue;
    const r = (out[e.levelId] ||= { games: 0, win: 0, draw: 0, loss: 0 });
    r.games++;
    if (e.result.winner === null) r.draw++;
    else if (e.result.winner === e.humanSide) r.win++;
    else r.loss++;
  }
  return out;
}

export const ADVICE_WINDOW = 5; // look at this many recent games at a level
export const ADVICE_MIN = 3;    // and say nothing with fewer

// Whether to suggest a stronger or weaker level, from the most recent finished games
// against `current` (a draw counts half). `levelIds` are ordered weakest first.
// Returns { dir: 'up' | 'down', to, games, score, win, draw, loss } or null.
export function levelAdvice(list, levelIds, current) {
  const recent = list.filter(e => e.mode === 'ai' && e.result && e.levelId === current).slice(0, ADVICE_WINDOW);
  if (recent.length < ADVICE_MIN) return null;
  const { win, draw, loss } = levelRecord(recent)[current];
  const score = win + draw / 2;
  const i = levelIds.indexOf(current);
  if (i < 0) return null;
  const base = { games: recent.length, score, win, draw, loss };
  if (score >= 0.8 * recent.length && i + 1 < levelIds.length) return { dir: 'up', to: levelIds[i + 1], ...base };
  if (score <= 0.2 * recent.length && i > 0) return { dir: 'down', to: levelIds[i - 1], ...base };
  return null;
}
