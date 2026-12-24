// Pure helpers for "3-2-1 Couch Runoff" — 20-second elimination ritual for Tonight.
// Zero bundler, zero CDN imports (pure-function testable in Node).

/**
 * Build a deduplicated, priority-ordered pool of eligible unwatched titles.
 * Priority: Tonight's matches -> Worth considering -> remaining queue titles.
 * isEligible (approval, veto, age, filters) applies to every group.
 */
export function buildRunoffPool({ matches = [], considerable = [], allTitles = [], isEligible = () => true } = {}) {
  const seen = new Set();
  const pool = [];
  const pushIfNew = (t, tier) => {
    if (!t || !t.id || seen.has(t.id)) return;
    if (t.watched || !isEligible(t)) return;
    seen.add(t.id);
    pool.push({ title: t, tier });
  };
  for (const t of matches) pushIfNew(t, 'match');
  for (const t of considerable) pushIfNew(t, 'considerable');
  for (const t of allTitles) pushIfNew(t, 'queue');
  return pool;
}

/**
 * Deal up to `count` (default 3) candidates from `pool`, avoiding titles already
 * shown in `seenIds` when enough fresh titles remain.
 * Returns { hand: Array<{title, tier}>, nextSeenIds: Set<string>, wrapped: boolean }.
 */
export function dealRunoffHand(pool = [], seenIds = new Set(), count = 3) {
  const cleanPool = Array.isArray(pool) ? pool.filter(x => x && x.title && x.title.id) : [];
  if (cleanPool.length === 0) {
    return { hand: [], nextSeenIds: new Set(), wrapped: false };
  }
  const seen = seenIds instanceof Set ? seenIds : new Set(seenIds || []);
  const fresh = cleanPool.filter(item => !seen.has(item.title.id));
  let hand;
  let wrapped = false;
  if (fresh.length >= count) {
    hand = fresh.slice(0, count);
  } else if (fresh.length > 0 && cleanPool.length > fresh.length) {
    const needed = count - fresh.length;
    const recycled = cleanPool.filter(item => seen.has(item.title.id)).slice(0, needed);
    hand = [...fresh, ...recycled];
    wrapped = true;
  } else {
    hand = cleanPool.slice(0, count);
    wrapped = seen.size > 0;
  }
  const nextSeenIds = wrapped ? new Set(hand.map(h => h.title.id)) : new Set([...seen, ...hand.map(h => h.title.id)]);
  return { hand, nextSeenIds, wrapped };
}

/**
 * Create an initial runoff round state for a dealt hand.
 */
export function createRunoffSession(hand = []) {
  return {
    hand: hand.slice(),
    eliminatedIds: [],
    history: [],
    winnerId: hand.length === 1 ? hand[0].title.id : null
  };
}

/**
 * Eliminate one candidate from the active runoff session.
 * Automatically crowns the last remaining title as winnerId.
 */
export function eliminateRunoffCard(session, titleId) {
  if (!session || !Array.isArray(session.hand)) return session;
  if (session.winnerId) return session;
  if (session.eliminatedIds.includes(titleId)) return session;
  if (!session.hand.some(h => h.title.id === titleId)) return session;
  const remainingBefore = session.hand.filter(h => !session.eliminatedIds.includes(h.title.id));
  if (remainingBefore.length <= 1) return session;

  const eliminatedIds = [...session.eliminatedIds, titleId];
  const history = [...session.history, titleId];
  const remaining = session.hand.filter(h => !eliminatedIds.includes(h.title.id));
  const winnerId = remaining.length === 1 ? remaining[0].title.id : null;
  return { ...session, eliminatedIds, history, winnerId };
}

/**
 * Crown a specific remaining candidate directly as the winner (e.g. in a 2-card showdown).
 */
export function pickRunoffWinnerDirect(session, titleId) {
  if (!session || !Array.isArray(session.hand)) return session;
  const remaining = session.hand.filter(h => !session.eliminatedIds.includes(h.title.id));
  if (!remaining.some(h => h.title.id === titleId)) return session;
  const others = remaining.filter(h => h.title.id !== titleId).map(h => h.title.id);
  return {
    ...session,
    eliminatedIds: [...session.eliminatedIds, ...others],
    history: [...session.history, ...others],
    winnerId: titleId
  };
}

/**
 * Undo the most recent elimination (re-opens the round even if a winner was just crowned).
 */
export function undoRunoffStep(session) {
  if (!session || !Array.isArray(session.history) || session.history.length === 0) return session;
  const lastId = session.history[session.history.length - 1];
  const history = session.history.slice(0, -1);
  const eliminatedIds = session.eliminatedIds.filter(id => id !== lastId);
  return { ...session, eliminatedIds, history, winnerId: null };
}

/**
 * Helper to compute the active remaining candidates in order.
 */
export function getRemainingCandidates(session) {
  if (!session || !Array.isArray(session.hand)) return [];
  const elim = new Set(session.eliminatedIds || []);
  return session.hand.filter(h => !elim.has(h.title.id));
}
