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
