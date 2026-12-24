// Family Watch-Night Planner, Recurring Schedule Preview, Opt-In/Out/Alter & Interactive Popups
// Clean modular companion to js/app.js — zero bundler, zero CDN imports (pure-function testable in Node).

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const POPUP_SEEN_KEY = 'qn_family_popup_seen_v1';
const ART_CACHE_KEY = 'qn_fp_art_cache_v1';
const GENERIC_NIGHT_TITLES = new Set([
  'family movie night',
  'weekly couch night',
  'movie night',
  'watch night',
  'couch night',
  'decide together'
]);

const _artMemory = new Map();
const _artInFlight = new Set();

function readArtCache() {
  try {
    const raw = sessionStorage.getItem(ART_CACHE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (_) { return {}; }
}

function writeArtCache(key, val) {
  try {
    const cur = readArtCache();
    cur[key] = val;
    const keys = Object.keys(cur);
    if (keys.length > 60) {
      for (const k of keys.slice(0, keys.length - 60)) delete cur[k];
    }
    sessionStorage.setItem(ART_CACHE_KEY, JSON.stringify(cur));
  } catch (_) {}
}

function normalizeArtKey(titleId, titleName) {
  if (titleId) return `id:${String(titleId)}`;
  return `q:${String(titleName || '').trim().toLowerCase()}`;
}

function isGenericNightTitle(name) {
  const s = String(name || '').trim().toLowerCase();
  return !s || GENERIC_NIGHT_TITLES.has(s);
}

// Pure helper: countdown badge for a watch night card
export function formatCountdownBadge(startAt, status, nowMs = Date.now(), tz) {
  if (status === 'active') return { label: 'LIVE NOW', tone: 'live' };
  if (typeof startAt !== 'number' || !Number.isFinite(startAt)) return { label: 'UPCOMING', tone: 'upcoming' };
  const diffMs = startAt - nowMs;
  if (diffMs <= 0 && diffMs > -3 * 60 * 60 * 1000) return { label: 'LIVE NOW', tone: 'live' };
  if (diffMs <= 0) return { label: 'ENDED', tone: 'upcoming' };
  const diffMin = diffMs / 60000;
  const diffHours = diffMs / 3600000;
  if (diffMin < 60) return { label: `In ${Math.max(1, Math.round(diffMin))}m`, tone: 'today' };
  const todayKey = getDateKeyInTz(nowMs, tz);
  const tomKey = getDateKeyInTz(nowMs + DAY_MS, tz);
  const targetKey = getDateKeyInTz(startAt, tz);
  if (targetKey === todayKey) {
    if (diffHours <= 5) return { label: `In ${Math.round(diffHours)}h`, tone: 'today' };
    return { label: 'Tonight', tone: 'today' };
  }
  if (targetKey === tomKey) return { label: 'Tomorrow', tone: 'soon' };
  const days = Math.max(2, Math.round(diffMs / DAY_MS));
  return { label: `In ${days} days`, tone: 'upcoming' };
}

// Pure helper: RFC 5545 .ics calendar event string for Apple Calendar / Google Calendar
export function buildNightIcsContent({ id, title, startAt, durationMin = 120, url = 'https://couchtonight.app/app', description = '' }) {
  const fmtUtc = (ms) => {
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
  };
  const esc = (s) => String(s || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
  const start = Number.isFinite(startAt) ? startAt : Date.now();
  const end = start + Math.max(30, durationMin) * 60000;
  const uid = `${String(id || 'couch-night').replace(/[^a-zA-Z0-9_-]/g, '')}@couchtonight.app`;
  const summary = esc(`Couch: ${title || 'Watch night'}`);
  const desc = esc(description || `Join on Couch: ${url}`);
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Couch//Family Watch Night//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${fmtUtc(Date.now())}`,
    `DTSTART:${fmtUtc(start)}`,
    `DTEND:${fmtUtc(end)}`,
    `SUMMARY:${summary}`,
    `DESCRIPTION:${desc}`,
    `URL:${url}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT30M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${summary} starts in 30 minutes`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');
}

function escapeHtml(s) {
  if (_ctx && typeof _ctx.escapeHtml === 'function') return _ctx.escapeHtml(s);
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function haptic(kind) { try { _ctx && _ctx.haptic && _ctx.haptic(kind); } catch (_) {} }
function flashToast(msg, opts) { try { _ctx && _ctx.flashToast && _ctx.flashToast(msg, opts); } catch (_) {} }

// Pure helpers (exported for unit / smoke contract testing)

export function getDateKeyInTz(ms, tz) {
  try {
    return new Date(ms).toLocaleDateString('en-CA', { timeZone: tz || undefined });
  } catch (_) {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

export function formatShortDateTime(ms, tz) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return 'TBD';
  const d = new Date(ms);
  const now = new Date();
  const todayKey = getDateKeyInTz(now.getTime(), tz);
  const tomKey = getDateKeyInTz(now.getTime() + DAY_MS, tz);
  const targetKey = getDateKeyInTz(ms, tz);
  let dayPart;
  if (targetKey === todayKey) dayPart = 'Today';
  else if (targetKey === tomKey) dayPart = 'Tomorrow';
  else {
    try {
      dayPart = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: tz || undefined });
    } catch (_) {
      dayPart = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    }
  }
  let timePart;
  try {
    timePart = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: tz || undefined });
  } catch (_) {
    timePart = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }
  return `${dayPart} · ${timePart}`;
}

export function getRsvpCounts(wp, members = []) {
  const parts = (wp && wp.participants) || {};
  const counts = { in: [], maybe: [], out: [], waiting: [] };
  const memberById = new Map((members || []).map(m => [m.id, m]));
  const seen = new Set();

  for (const [mid, p] of Object.entries(parts)) {
    if (!p || p.isGuest) continue;
    seen.add(mid);
    const name = (p.name && String(p.name).trim()) || (memberById.get(mid) && memberById.get(mid).name) || 'Member';
    const status = (p.rsvpStatus === 'out' || p.response === 'no')
      ? 'out'
      : (p.rsvpStatus === 'maybe' || p.response === 'maybe')
        ? 'maybe'
        : 'in';
    counts[status].push({ id: mid, name, note: p.note || '' });
  }

  const allowedUids = Array.isArray(wp && wp.memberUids) && wp.memberUids.length ? new Set(wp.memberUids) : null;
  for (const m of (members || [])) {
    if (!m || !m.id || m.archived || seen.has(m.id)) continue;
    if (allowedUids && m.uid && !allowedUids.has(m.uid)) continue;
    counts.waiting.push({ id: m.id, name: m.name || 'Member', note: '' });
  }
  return counts;
}

export function getMyRsvpStatus(wp, myMemberId) {
  if (!wp || !myMemberId) return null;
  const p = wp.participants && wp.participants[myMemberId];
  if (!p) return null;
  if (p.rsvpStatus === 'out' || p.response === 'no') return 'out';
  if (p.rsvpStatus === 'maybe' || p.response === 'maybe') return 'maybe';
  if (p.rsvpStatus === 'in' || p.response === 'yes') return 'in';
  return null;
}

export function canDirectlyAlterNight(wp, authUid, isParentOrOwner) {
  if (isParentOrOwner) return true;
  if (wp && authUid && wp.hostUid && wp.hostUid === authUid) return true;
  return false;
}

// Compute upcoming timestamps for a recurring series within [nowMs, nowMs + horizonDays]
export function expandSeriesOccurrences(series, nowMs = Date.now(), horizonDays = 14) {
  if (!series || series.status !== 'active') return [];
  if (!Array.isArray(series.daysOfWeek) || !series.daysOfWeek.length) return [];
  if (typeof series.timeOfDay !== 'string' || !/^[0-2][0-9]:[0-5][0-9]$/.test(series.timeOfDay)) return [];
  const tz = series.timezone || (() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (_) { return 'UTC'; }
  })();
  const [hh, mm] = series.timeOfDay.split(':').map(Number);
  const skipped = new Set(Array.isArray(series.skippedDates) ? series.skippedDates : []);
  const results = [];

  const tzOffsetFor = (utcMs) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hour12: false
    }).formatToParts(new Date(utcMs));
    const get = (type) => Number(parts.find(p => p.type === type).value);
    const hour = get('hour') === 24 ? 0 : get('hour');
    const wallUtc = Date.UTC(get('year'), get('month') - 1, get('day'), hour, get('minute'), get('second'));
    return utcMs - wallUtc;
  };

  const seenDateKeys = new Set();
  for (let dayOffset = 0; dayOffset <= horizonDays; dayOffset++) {
    const probe = new Date(nowMs + dayOffset * DAY_MS);
    let parts;
    try {
      parts = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        weekday: 'short',
        year: 'numeric', month: '2-digit', day: '2-digit'
      }).formatToParts(probe);
    } catch (_) {
      break;
    }
    const dow = WEEKDAY_SHORT.indexOf(parts.find(p => p.type === 'weekday').value);
    if (dow < 0 || !series.daysOfWeek.includes(dow)) continue;
    const y = Number(parts.find(p => p.type === 'year').value);
    const mo = Number(parts.find(p => p.type === 'month').value);
    const d = Number(parts.find(p => p.type === 'day').value);
    const dateKey = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (seenDateKeys.has(dateKey) || skipped.has(dateKey)) continue;
    seenDateKeys.add(dateKey);

    const utcGuess = Date.UTC(y, mo - 1, d, hh, mm);
    const fireAt = utcGuess + tzOffsetFor(utcGuess);
    if (fireAt < nowMs - 30 * 60 * 1000) continue; // already passed
    if (fireAt > nowMs + horizonDays * DAY_MS) continue;
    results.push({
      wpId: `series_${series.id}_${dateKey}`,
      seriesId: series.id,
      dateKey,
      startAt: fireAt,
      timezone: tz,
      titleName: series.titleName || series.label || (series.titleType === 'untitled' ? 'Family movie night' : 'Weekly couch night'),
      titleId: series.titleId || null,
      titleType: series.titleType || 'untitled',
      memberUids: Array.isArray(series.memberUids) ? series.memberUids : [],
      series
    });
  }
  return results;
}

// Merge materialized watchparties + upcoming virtual series slots into one deduplicated timeline
export function buildUpcomingFamilySchedule(watchparties = [], seriesList = [], nowMs = Date.now(), horizonDays = 14) {
  const horizonEnd = nowMs + horizonDays * DAY_MS;
  const items = [];
  const materializedIds = new Set();

  for (const wp of (watchparties || [])) {
    if (!wp || !wp.id || typeof wp.startAt !== 'number') continue;
    if (wp.status === 'archived') continue;
    if (wp.status === 'cancelled') {
      // Keep cancelled nights in the materialized set so virtual series slot doesn't reappear!
      materializedIds.add(wp.id);
      continue;
    }
    if (wp.startAt < nowMs - 4 * 60 * 60 * 1000) continue;
    if (wp.startAt > horizonEnd) continue;
    materializedIds.add(wp.id);
    items.push({
      kind: 'wp',
      id: wp.id,
      startAt: wp.startAt,
      isRecurring: !!wp.seriesId,
      seriesId: wp.seriesId || null,
      dateKey: wp.seriesInstanceDateKey || getDateKeyInTz(wp.startAt, wp.creatorTimeZone),
      wp,
      virtual: null
    });
  }

  for (const s of (seriesList || [])) {
    const occs = expandSeriesOccurrences(s, nowMs, horizonDays);
    for (const occ of occs) {
      if (materializedIds.has(occ.wpId)) continue;
      materializedIds.add(occ.wpId);
      items.push({
        kind: 'series-virtual',
        id: occ.wpId,
        startAt: occ.startAt,
        isRecurring: true,
        seriesId: occ.seriesId,
        dateKey: occ.dateKey,
        wp: null,
        virtual: occ
      });
    }
  }

  items.sort((a, b) => a.startAt - b.startAt);
  return items;
}

// Build actionable notification/popup queue for the current user
export function buildFamilyActionQueue(watchparties = [], seriesList = [], myMemberId, myUid, isParentOrOwner, nowMs = Date.now()) {
  if (!myMemberId) return [];
  const actions = [];
  const schedule = buildUpcomingFamilySchedule(watchparties, seriesList, nowMs, 7);

  for (const item of schedule) {
    const wp = item.wp;
    if (wp) {
      // 1. Open change proposals (highest priority)
      const proposals = (wp.changeProposals && typeof wp.changeProposals === 'object') ? wp.changeProposals : {};
      for (const [pid, prop] of Object.entries(proposals)) {
        if (!prop || prop.status !== 'open') continue;
        const canApprove = canDirectlyAlterNight(wp, myUid, isParentOrOwner);
        const myVote = prop.votes && prop.votes[myMemberId];
        // Show to host/parents if open, OR to family members who haven't voted & aren't the proposer
        if (canApprove || (prop.proposedBy !== myMemberId && !myVote)) {
          actions.push({
            type: 'proposal',
            key: `proposal:${wp.id}:${pid}:${prop.createdAt || 0}`,
            priority: 1,
            wpId: wp.id,
            proposalId: pid,
            wp,
            proposal: prop,
            canApprove,
            title: 'Suggested change',
            headline: prop.summary || `${prop.proposedByName || 'Someone'} suggested changing "${wp.titleName || 'Watch night'}"`,
            sub: prop.note ? `"${prop.note}"` : formatShortDateTime(wp.startAt, wp.creatorTimeZone)
          });
        }
      }

      // 2. Recent direct alteration by someone else (within last 36 hours)
      const lc = wp.lastChange;
      if (lc && lc.at && (nowMs - lc.at) < 36 * 60 * 60 * 1000 && lc.byId !== myMemberId && lc.byUid !== myUid) {
        actions.push({
          type: 'changed',
          key: `changed:${wp.id}:${lc.at}`,
          priority: 2,
          wpId: wp.id,
          wp,
          lastChange: lc,
          title: lc.kind === 'skipped' || lc.kind === 'cancelled' ? 'Watch night skipped' : 'Watch night updated',
          headline: lc.summary || `${lc.byName || 'Host'} updated "${wp.titleName || 'Watch night'}"`,
          sub: formatShortDateTime(wp.startAt, wp.creatorTimeZone)
        });
      }
    }

    // 3. Unanswered RSVP check-in for any night within the next 48 hours
    const within48h = item.startAt > nowMs && (item.startAt - nowMs) <= 48 * 60 * 60 * 1000;
    if (within48h) {
      const myStatus = wp ? getMyRsvpStatus(wp, myMemberId) : null;
      const amHost = wp ? (wp.hostId === myMemberId) : (item.virtual && item.virtual.series && item.virtual.series.createdBy === myMemberId);
      if (!myStatus && !amHost) {
        const titleName = wp ? (wp.titleName || 'Family movie night') : item.virtual.titleName;
        const tz = wp ? wp.creatorTimeZone : item.virtual.timezone;
        actions.push({
          type: 'rsvp-checkin',
          key: `checkin:${item.id}:${Math.floor(item.startAt / 3600000)}`,
          priority: 3,
          wpId: item.id,
          item,
          wp,
          title: item.isRecurring ? 'Weekly couch check-in' : 'Are you in?',
          headline: titleName,
          sub: formatShortDateTime(item.startAt, tz)
        });
      }
    }
  }

  actions.sort((a, b) => a.priority - b.priority);
  return actions;
}

export function shouldWatchNightsLead(watchparties = [], seriesList = [], myMemberId, myUid, isParentOrOwner, nowMs = Date.now()) {
  const schedule = buildUpcomingFamilySchedule(watchparties, seriesList, nowMs, 2);
  for (const item of schedule) {
    if (item.wp && item.wp.status === 'active') return true;
    if (item.startAt >= nowMs - 30 * 60 * 1000 && (item.startAt - nowMs) <= 24 * 60 * 60 * 1000) return true;
  }
  const actions = buildFamilyActionQueue(watchparties, seriesList, myMemberId, myUid, isParentOrOwner, nowMs);
  return actions.length > 0;
}

export function buildChangeSummary({ actorName, titleName, newStartAt, newTitleName, skipNight, tz }) {
  const who = actorName || 'Someone';
  const show = titleName || 'watch night';
  if (skipNight) return `${who} skipped "${show}" for this date.`;
  const pieces = [];
  if (newStartAt) pieces.push(`moved to ${formatShortDateTime(newStartAt, tz)}`);
  if (newTitleName && newTitleName !== titleName) pieces.push(`swapped to "${newTitleName}"`);
  if (!pieces.length) return `${who} updated "${show}".`;
  return `${who} ${pieces.join(' and ')} (${show}).`;
}

// =========================================================================
// Runtime UI Controller (binds cleanly to app.js via initFamilyPlanner(ctx))
// =========================================================================

let _ctx = null;
let _planState = null;
let _alterState = null;
let _popupCheckTimer = null;
let _popupOpen = false;
let _activePopupQueue = [];
let _activePopupIdx = 0;

function readSeenPopupKeys() {
  try {
    const raw = localStorage.getItem(POPUP_SEEN_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch (_) { return new Set(); }
}

function markPopupKeySeen(key) {
  if (!key) return;
  try {
    const set = readSeenPopupKeys();
    set.add(key);
    const arr = Array.from(set).slice(-120);
    localStorage.setItem(POPUP_SEEN_KEY, JSON.stringify(arr));
  } catch (_) {}
}

function localTz() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (_) { return 'UTC'; }
}

function toDateInputValue(ms) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toTimeInputValue(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function combineDateAndTime(dateStr, timeStr) {
  if (!dateStr || !timeStr) return null;
  const dt = new Date(`${dateStr}T${timeStr}:00`);
  const ms = dt.getTime();
  return Number.isFinite(ms) ? ms : null;
}

// Materialize a virtual recurring series slot into its deterministic top-level /watchparties/{wpId} doc
async function ensureSeriesInstanceMaterialized(occ) {
  const { state, watchpartyRef, writeAttribution, setDoc } = _ctx;
  const existing = (state.watchparties || []).find(w => w && w.id === occ.wpId);
  if (existing) return existing;

  const series = occ.series || {};
  const memberUids = Array.from(new Set([
    state.auth && state.auth.uid,
    ...(Array.isArray(series.memberUids) ? series.memberUids : []),
    ...((state.members || []).map(m => m && m.uid).filter(Boolean))
  ])).filter(Boolean);

  const creator = (state.members || []).find(m => m && m.id === series.createdBy);
  const now = Date.now();
  const wp = {
    id: occ.wpId,
    titleId: occ.titleId || null,
    titleName: occ.titleName || 'Family movie night',
    titlePoster: '',
    hostId: state.me.id,
    hostName: state.me.name,
    hostUid: state.auth.uid,
    creatorTimeZone: occ.timezone || localTz(),
    startAt: occ.startAt,
    createdAt: now,
    lastActivityAt: now,
    status: 'scheduled',
    participants: {},
    reactions: [],
    videoUrl: null,
    videoSource: null,
    hostFamilyCode: state.familyCode,
    families: [state.familyCode],
    memberUids,
    crossFamilyMembers: [],
    seriesId: occ.seriesId,
    seriesInstanceDateKey: occ.dateKey,
    ...writeAttribution()
  };

  if (creator && creator.id && creator.id !== state.me.id) {
    wp.participants[creator.id] = {
      name: creator.name || 'Host',
      joinedAt: now,
      rsvpStatus: 'in',
      response: 'yes',
      reactionsMode: 'elapsed',
      reactionDelay: 0,
      pausedOffset: 0
    };
  }
  await setDoc(watchpartyRef(occ.wpId), wp);
  return wp;
}

function findScheduleItemById(itemId) {
  const { state } = _ctx;
  const schedule = buildUpcomingFamilySchedule(state.watchparties, state.series, Date.now(), 21);
  return schedule.find(it => it.id === itemId) || null;
}

// === Quick 1-Tap RSVP (In / Maybe / Out) ===
async function quickRsvpNight(itemId, status) {
  if (!_ctx) return;
  const { state, watchpartyRef, writeAttribution, guardReadOnlyWrite, updateDoc } = _ctx;
  if (!state.me || !state.auth || !state.auth.uid) return;
  if (guardReadOnlyWrite && guardReadOnlyWrite()) return;

  const item = findScheduleItemById(itemId);
  if (!item) { flashToast('Watch night not found.', { kind: 'warn' }); return; }

  const responseMap = { in: 'yes', maybe: 'maybe', out: 'no' };
  const resp = responseMap[status] || 'yes';
  const now = Date.now();

  try {
    if (item.kind === 'series-virtual' && item.virtual) {
      await ensureSeriesInstanceMaterialized(item.virtual);
    }
    const existingP = (item.wp && item.wp.participants && item.wp.participants[state.me.id]) || {};
    await updateDoc(watchpartyRef(itemId), {
      [`participants.${state.me.id}`]: {
        name: state.me.name,
        joinedAt: existingP.joinedAt || now,
        rsvpStatus: status,
        response: resp,
        rsvpUpdatedAt: now,
        reactionsMode: existingP.reactionsMode || 'elapsed',
        reactionDelay: existingP.reactionDelay || 0,
        pausedOffset: existingP.pausedOffset || 0
      },
      rsvpUpdatedAt: now,
      lastActivityAt: now,
      ...writeAttribution()
    });
    haptic('light');
    const label = status === 'in' ? "You're in!" : status === 'maybe' ? 'Marked as maybe.' : 'Marked as out — we will skip reminders for this one.';
    flashToast(label, { kind: 'good' });
    renderFamilyPlannerStrip();
    refreshFamilyBellAndPopups({ autoShow: false });
  } catch (e) {
    console.warn('[family-planner] quickRsvpNight failed', e && e.message);
    flashToast('Could not update RSVP — try again.', { kind: 'warn' });
  }
}

// Resolve poster + backdrop artwork for a scheduled watch night (instant from state/cache, lazy TMDB fetch if missing)
function resolveNightArtwork(item, title) {
  const wp = item && item.wp;
  const titleId = (wp && wp.titleId) || (item && item.virtual && item.virtual.titleId) || null;
  let poster = (wp && wp.titlePoster) || '';
  let backdrop = '';

  // 1. Check family catalog first (zero network)
  const titles = (_ctx && _ctx.state && _ctx.state.titles) || [];
  const normName = String(title || '').trim().toLowerCase();
  const catalogHit = titles.find(t =>
    t && ((titleId && String(t.id) === String(titleId)) || (normName && String(t.name || '').trim().toLowerCase() === normName))
  );
  if (catalogHit) {
    if (!poster && catalogHit.poster) poster = catalogHit.poster;
    if (catalogHit.backdrop) backdrop = catalogHit.backdrop;
  }

  const key = normalizeArtKey(titleId, title);
  if (_artMemory.has(key)) {
    const cached = _artMemory.get(key);
    return {
      poster: poster || (cached && cached.poster) || '',
      backdrop: backdrop || (cached && cached.backdrop) || ''
    };
  }

  const stored = readArtCache()[key];
  if (stored) {
    _artMemory.set(key, stored);
    return {
      poster: poster || stored.poster || '',
      backdrop: backdrop || stored.backdrop || ''
    };
  }

  // 2. Lazy TMDB enrichment if title is a real movie/show and not already in flight
  const tmdbKey = _ctx && _ctx.TMDB_KEY;
  if (tmdbKey && !isGenericNightTitle(title) && (!_artInFlight.has(key)) && (!poster || !backdrop)) {
    _artInFlight.add(key);
    fetch(`https://api.themoviedb.org/3/search/multi?api_key=${tmdbKey}&query=${encodeURIComponent(title)}`)
      .then(r => r.ok ? r.json() : null)
      .then(json => {
        const hit = (json && json.results || []).find(r => r && r.media_type !== 'person' && (r.backdrop_path || r.poster_path));
        const val = hit ? {
          poster: hit.poster_path ? `https://image.tmdb.org/t/p/w342${hit.poster_path}` : '',
          backdrop: hit.backdrop_path ? `https://image.tmdb.org/t/p/w780${hit.backdrop_path}` : ''
        } : { poster: '', backdrop: '' };
        _artMemory.set(key, val);
        writeArtCache(key, val);
        if (val.poster || val.backdrop) {
          renderFamilyPlannerStrip();
        }
      })
      .catch(() => {
        _artMemory.set(key, { poster: '', backdrop: '' });
      })
      .finally(() => {
        _artInFlight.delete(key);
      });
  }

  return { poster, backdrop };
}

function renderAttendanceAvatarStrip(counts, members = []) {
  const byId = new Map((members || []).map(m => [m.id, m]));
  const ordered = [
    ...counts.in.map(x => ({ ...x, status: 'in', glyph: '✓' })),
    ...counts.maybe.map(x => ({ ...x, status: 'maybe', glyph: '?' })),
    ...counts.waiting.map(x => ({ ...x, status: 'waiting', glyph: '·' })),
    ...counts.out.map(x => ({ ...x, status: 'out', glyph: '✕' }))
  ];
  if (!ordered.length) return '';

  const colorFn = _ctx && typeof _ctx.memberColor === 'function' ? _ctx.memberColor : null;
  const avatarFn = _ctx && typeof _ctx.avatarContent === 'function' ? _ctx.avatarContent : null;

  const chips = ordered.slice(0, 6).map(p => {
    const m = byId.get(p.id) || { id: p.id, name: p.name };
    const bg = colorFn ? colorFn(p.id) : '#e8a04a';
    const face = avatarFn ? avatarFn(m) : escapeHtml((p.name || '?')[0].toUpperCase());
    const statusLabel = p.status === 'in' ? 'in' : p.status === 'maybe' ? 'maybe' : p.status === 'out' ? 'out' : 'waiting';
    return `
      <span class="fp-av-chip is-${p.status}" title="${escapeHtml(p.name)} (${statusLabel})">
        <span class="fp-av-dot" style="background:${escapeHtml(bg)}">${face}</span>
        <span class="fp-av-badge is-${p.status}" aria-hidden="true">${p.glyph}</span>
      </span>`;
  }).join('');

  const overflow = ordered.length > 6 ? `<span class="fp-av-more">+${ordered.length - 6}</span>` : '';

  const summaryParts = [];
  if (counts.in.length) summaryParts.push(`<span class="fp-att in">${counts.in.length} in</span>`);
  if (counts.maybe.length) summaryParts.push(`<span class="fp-att maybe">${counts.maybe.length} maybe</span>`);
  if (counts.waiting.length) summaryParts.push(`<span class="fp-att wait">${counts.waiting.length} waiting</span>`);
  if (counts.out.length) summaryParts.push(`<span class="fp-att out">${counts.out.length} out</span>`);

  return `
    <div class="fp-att-visual">
      <div class="fp-av-stack">${chips}${overflow}</div>
      <div class="fp-att-summary">${summaryParts.join(' · ')}</div>
    </div>`;
}

// Export watch night to Apple Calendar / Google Calendar (.ics download)
function exportNightCalendar(itemId) {
  const item = findScheduleItemById(itemId);
  if (!item) { flashToast('Watch night not found.', { kind: 'warn' }); return; }
  const wp = item.wp;
  const title = wp ? (wp.titleName || 'Family movie night') : item.virtual.titleName;
  const url = `${location.origin}/app?wp=${encodeURIComponent(item.id)}`;
  const ics = buildNightIcsContent({
    id: item.id,
    title,
    startAt: item.startAt,
    url,
    description: `Watch night on Couch. RSVP or open live room: ${url}`
  });
  try {
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const dlUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = dlUrl;
    a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'couch-night'}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);
    haptic('light');
    flashToast('Calendar invite ready!', { kind: 'good' });
  } catch (_) {
    flashToast('Could not export calendar invite.', { kind: 'warn' });
  }
}

// Share watch night via native iOS Share Sheet (iMessage) or clipboard fallback
async function shareWatchNight(itemId) {
  const item = findScheduleItemById(itemId);
  if (!item) { flashToast('Watch night not found.', { kind: 'warn' }); return; }
  const wp = item.wp;
  const title = wp ? (wp.titleName || 'Family movie night') : item.virtual.titleName;
  const tz = wp ? wp.creatorTimeZone : item.virtual.timezone;
  const whenStr = formatShortDateTime(item.startAt, tz);
  const url = `${location.origin}/app?wp=${encodeURIComponent(item.id)}`;
  const text = `🛋️ ${title} — ${whenStr}. Tap to RSVP on Couch:`;
  try {
    if (navigator.share) {
      await navigator.share({ title: `Couch: ${title}`, text, url });
      haptic('light');
      return;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return;
  }
  try {
    await navigator.clipboard.writeText(`${text} ${url}`);
    haptic('light');
    flashToast('Copied invite link for iMessage!', { kind: 'good' });
  } catch (_) {
    flashToast(`${title} · ${whenStr}`, { kind: 'info' });
  }
}

// 1-tap Nudge for family members who haven't RSVPed yet
const _lastNudgeAt = new Map();
async function nudgeWaitingMembers(itemId) {
  if (!_ctx) return;
  const item = findScheduleItemById(itemId);
  if (!item) return;
  const { state, sendCouchPing } = _ctx;
  const wp = item.wp;
  const counts = wp ? getRsvpCounts(wp, state.members) : { in: [], maybe: [], out: [], waiting: (state.members || []).filter(m => !m.archived) };
  const myId = state.me && state.me.id;
  const othersWaiting = counts.waiting.filter(w => w.id !== myId);

  if (!othersWaiting.length) {
    // If only current user or nobody else is waiting, offer quick share invite instead
    shareWatchNight(itemId);
    return;
  }

  const last = _lastNudgeAt.get(itemId) || 0;
  if (Date.now() - last < 60_000) {
    flashToast('Already nudged just now — give them a moment.', { kind: 'info' });
    return;
  }
  _lastNudgeAt.set(itemId, Date.now());

  const pingable = othersWaiting.filter(w => {
    const m = (state.members || []).find(x => x && x.id === w.id);
    return m && m.uid;
  });

  if (pingable.length && typeof sendCouchPing === 'function') {
    for (const w of pingable) {
      try { await sendCouchPing(w.id); } catch (_) {}
    }
    haptic('light');
    const names = pingable.map(w => w.name).join(', ');
    flashToast(`Nudged ${names} on iPhone!`, { kind: 'good' });
  } else {
    shareWatchNight(itemId);
  }
}

// === Render Tonight-tab "Family Watch Nights" Strip ===
export function renderFamilyPlannerStrip() {
  if (!_ctx) return;
  const el = document.getElementById('family-planner-strip');
  if (!el) return;
  const { state, isCurrentUserParent } = _ctx;
  if (!state.familyCode || !state.me) { el.innerHTML = ''; return; }

  const now = Date.now();
  const schedule = buildUpcomingFamilySchedule(state.watchparties, state.series, now, 14);
  const myId = state.me.id;
  const myUid = state.auth && state.auth.uid;
  const isParent = typeof isCurrentUserParent === 'function' ? isCurrentUserParent() : false;
  const activeSeriesCount = (state.series || []).filter(s => s && s.status !== 'ended').length;

  // Smart context-aware Tonight priority (A1): lead with Watch Nights if a night is live,
  // within 24h, or has an open proposal / unanswered 48h check-in; else lead with Tonight Hero.
  const stackEl = document.getElementById('tonight-priority-stack');
  if (stackEl) {
    const nightsFirst = shouldWatchNightsLead(state.watchparties, state.series, myId, myUid, isParent, now);
    stackEl.classList.toggle('watch-nights-first', nightsFirst);
    stackEl.classList.toggle('hero-first', !nightsFirst);
  }

  const headerHtml = `
    <div class="fp-head">
      <div>
        <div class="fp-eyebrow">FAMILY SCHEDULE</div>
        <div class="fp-title">Watch nights</div>
      </div>
      <div class="fp-head-actions">
        <button type="button" class="fp-head-btn accent" onclick="openPlanNightModal()">+ Plan night</button>
        <button type="button" class="fp-head-btn" onclick="openPlanNightModal({ recurring: true })">↻ Weekly</button>
        <button type="button" class="fp-head-btn" onclick="openWeekView()">Calendar</button>
      </div>
    </div>`;

  if (!schedule.length) {
    // On a brand-new household with 0 titles, let the Cold-Start Couch Starter own the first fold.
    if ((state.titles || []).length === 0) {
      el.innerHTML = '';
      return;
    }
    el.innerHTML = `
      <div class="fp-card-shell fp-card-shell--compact">
        <div class="fp-compact-left">
          <span class="fp-compact-ico" aria-hidden="true">📅</span>
          <div>
            <div class="fp-compact-title">Watch nights</div>
            <div class="fp-compact-sub">Lock in a Friday night or one-off</div>
          </div>
        </div>
        <div class="fp-compact-actions">
          <button type="button" class="fp-head-btn accent" onclick="openPlanNightModal()">+ Plan</button>
          <button type="button" class="fp-head-btn" onclick="openPlanNightModal({ recurring: true })">↻ Weekly</button>
        </div>
      </div>`;
    return;
  }

  const cardsHtml = schedule.slice(0, 6).map(item => {
    const wp = item.wp;
    const title = wp ? (wp.titleName || 'Family movie night') : item.virtual.titleName;
    const tz = wp ? wp.creatorTimeZone : item.virtual.timezone;
    const whenStr = formatShortDateTime(item.startAt, tz);
    const countdown = formatCountdownBadge(item.startAt, wp && wp.status, now, tz);
    const myStatus = wp ? getMyRsvpStatus(wp, myId) : null;
    const counts = wp ? getRsvpCounts(wp, state.members) : { in: [], maybe: [], out: [], waiting: (state.members || []).filter(m => !m.archived) };
    const safeId = escapeHtml(item.id);
    const canDirect = canDirectlyAlterNight(wp, myUid, isParent);
    const art = resolveNightArtwork(item, title);
    const bgUrl = art.backdrop || art.poster || '';
    const hasArt = !!bgUrl;
    const othersWaiting = counts.waiting.filter(w => w.id !== myId);

    // Open change proposals on this night
    const proposals = (wp && wp.changeProposals && typeof wp.changeProposals === 'object')
      ? Object.entries(wp.changeProposals).filter(([, p]) => p && p.status === 'open')
      : [];

    const proposalHtml = proposals.map(([pid, prop]) => {
      const safePid = escapeHtml(pid);
      const yesVotes = Object.values(prop.votes || {}).filter(v => v === 'yes').length;
      const myVote = prop.votes && prop.votes[myId];
      const actionBtns = canDirect
        ? `<button type="button" class="fp-prop-btn approve" onclick="event.stopPropagation();resolveChangeProposal('${safeId}','${safePid}','apply')">Apply change</button>
           <button type="button" class="fp-prop-btn" onclick="event.stopPropagation();resolveChangeProposal('${safeId}','${safePid}','decline')">Keep original</button>`
        : `<button type="button" class="fp-prop-btn ${myVote === 'yes' ? 'voted' : ''}" onclick="event.stopPropagation();voteChangeProposal('${safeId}','${safePid}','yes')">Works for me${yesVotes ? ` (${yesVotes})` : ''}</button>
           <button type="button" class="fp-prop-btn ${myVote === 'no' ? 'voted' : ''}" onclick="event.stopPropagation();voteChangeProposal('${safeId}','${safePid}','no')">Can't</button>`;
      return `
        <div class="fp-proposal-box">
          <div class="fp-proposal-text"><strong>Change suggested:</strong> ${escapeHtml(prop.summary || '')}${prop.note ? ` <em>"${escapeHtml(prop.note)}"</em>` : ''}</div>
          <div class="fp-proposal-actions">${actionBtns}</div>
        </div>`;
    }).join('');

    const attHtml = renderAttendanceAvatarStrip(counts, state.members);
    const openHandler = wp ? `openWatchpartyLive('${safeId}')` : `openAlterNightModal('${safeId}')`;
    const heroStyle = hasArt
      ? `style="background-image:linear-gradient(180deg, rgba(16,13,11,0.32) 0%, rgba(16,13,11,0.72) 52%, rgba(16,13,11,0.95) 86%, rgba(20,17,15,0.99) 100%), url('${escapeHtml(bgUrl)}')"`
      : '';
    const posterThumbHtml = art.poster
      ? `<img class="fp-poster-thumb" src="${escapeHtml(art.poster)}" alt="" loading="lazy" />`
      : `<div class="fp-poster-thumb fp-poster-fallback" aria-hidden="true">🍿</div>`;

    const nudgeBtnHtml = othersWaiting.length
      ? `<button type="button" class="fp-util-btn accent" onclick="event.stopPropagation();nudgeWaitingMembers('${safeId}')" title="Send a quick push reminder">🔔 Nudge ${othersWaiting.length}</button>`
      : '';

    return `
      <div class="fp-night-card ${item.isRecurring ? 'is-recurring' : ''} ${myStatus === 'out' ? 'is-out' : ''} ${hasArt ? 'has-art' : 'is-cinema-ticket'}">
        <div class="fp-night-hero" ${heroStyle} onclick="${openHandler}">
          <div class="fp-night-badges">
            <span class="fp-countdown-pill tone-${escapeHtml(countdown.tone)}">
              ${countdown.tone === 'live' ? '<span class="fp-live-dot" aria-hidden="true"></span>' : ''}${escapeHtml(countdown.label)}
            </span>
            ${item.isRecurring ? '<span class="fp-rec-badge">↻ Weekly</span>' : ''}
          </div>
          <div class="fp-night-hero-main">
            ${posterThumbHtml}
            <div class="fp-night-hero-copy">
              <div class="fp-when">${escapeHtml(whenStr)}</div>
              <div class="fp-night-title">${escapeHtml(title)}</div>
            </div>
          </div>
        </div>
        <div class="fp-night-body">
          <div class="fp-att-bar">
            ${attHtml}
            <div class="fp-util-actions">
              ${nudgeBtnHtml}
              <button type="button" class="fp-util-btn" onclick="event.stopPropagation();exportNightCalendar('${safeId}')" aria-label="Add ${escapeHtml(title)} to calendar" title="Add to Apple Calendar">📅 Cal</button>
              <button type="button" class="fp-util-btn" onclick="event.stopPropagation();shareWatchNight('${safeId}')" aria-label="Share ${escapeHtml(title)}" title="Share to iMessage">↗ Share</button>
            </div>
          </div>
          ${proposalHtml}
          <div class="fp-rsvp-row" role="group" aria-label="RSVP for ${escapeHtml(title)}">
            <button type="button" class="fp-rsvp-btn ${myStatus === 'in' ? 'on-in' : ''}" onclick="quickRsvpNight('${safeId}','in')">✓ In</button>
            <button type="button" class="fp-rsvp-btn ${myStatus === 'maybe' ? 'on-maybe' : ''}" onclick="quickRsvpNight('${safeId}','maybe')">? Maybe</button>
            <button type="button" class="fp-rsvp-btn ${myStatus === 'out' ? 'on-out' : ''}" onclick="quickRsvpNight('${safeId}','out')">✕ Out</button>
            <button type="button" class="fp-rsvp-btn alter" onclick="openAlterNightModal('${safeId}')">${canDirect ? '✎ Alter' : '⇄ Suggest'}</button>
          </div>
        </div>
      </div>`;
  }).join('');

  const footerNote = activeSeriesCount > 0
    ? `<div class="fp-foot-row"><button type="button" class="link-btn" onclick="openFamilySeriesManager()">Manage ${activeSeriesCount} recurring ${activeSeriesCount === 1 ? 'night' : 'nights'} &rsaquo;</button></div>`
    : '';

  el.innerHTML = `
    <div class="fp-card-shell">
      ${headerHtml}
      <div class="fp-nights-list">${cardsHtml}</div>
      ${footerNote}
    </div>`;
}

// === Unified "Plan a Watch Night" Modal (One-Off OR Recurring) ===
export function openPlanNightModal(opts = {}) {
  if (!_ctx) return;
  const { state, activateFocusTrap } = _ctx;
  if (!state.me || !state.familyCode) { flashToast('Join a family couch first.', { kind: 'warn' }); return; }

  // Default to tonight at 8:00 PM (or tomorrow 8:00 PM if past 8:00 PM)
  const now = new Date();
  const def = new Date(now.getTime());
  def.setHours(20, 0, 0, 0);
  if (def.getTime() < now.getTime() + 15 * 60 * 1000) {
    def.setDate(def.getDate() + 1);
  }
  const defaultDow = def.getDay();

  _planState = {
    mode: opts.titleId ? 'pick' : 'decide', // 'decide' | 'pick'
    recurring: !!opts.recurring,
    label: opts.label || 'Family Movie Night',
    titleId: opts.titleId || null,
    titleName: opts.titleName || null,
    titlePoster: opts.titlePoster || '',
    titleKind: opts.titleKind || 'Movie',
    dateStr: toDateInputValue(def.getTime()),
    timeStr: toTimeInputValue(def.getTime()),
    daysOfWeek: [defaultDow],
    memberIds: (state.members || []).filter(m => m && !m.archived && m.uid).map(m => m.id)
  };
  if (!_planState.memberIds.includes(state.me.id)) _planState.memberIds.push(state.me.id);

  renderPlanNightModal();
  const bg = document.getElementById('plan-night-modal-bg');
  if (bg) {
    bg.classList.add('on');
    try { activateFocusTrap(bg); } catch (_) {}
  }
}

export function closePlanNightModal() {
  const bg = document.getElementById('plan-night-modal-bg');
  if (bg) bg.classList.remove('on');
  try { _ctx && _ctx.deactivateFocusTrap && _ctx.deactivateFocusTrap(); } catch (_) {}
}

function renderPlanNightModal() {
  const body = document.getElementById('plan-night-modal-body');
  if (!body || !_planState || !_ctx) return;
  const { state } = _ctx;
  const s = _planState;

  const dowPills = WEEKDAY_SHORT.map((lbl, idx) => {
    const on = s.daysOfWeek.includes(idx) ? 'on' : '';
    return `<button type="button" class="cadence-day-pill ${on}" onclick="togglePlanNightDow(${idx})">${lbl.slice(0, 2)}</button>`;
  }).join('');

  const quickTimes = ['19:00', '19:30', '20:00', '20:30', '21:00'].map(t => {
    const [h, m] = t.split(':').map(Number);
    const label = `${h > 12 ? h - 12 : h}:${String(m).padStart(2, '0')} PM`;
    return `<button type="button" class="fp-chip ${s.timeStr === t ? 'on' : ''}" onclick="setPlanNightTime('${t}')">${label}</button>`;
  }).join('');

  const membersHtml = (state.members || []).filter(m => m && !m.archived).map(m => {
    const on = s.memberIds.includes(m.id) ? 'on' : '';
    return `<button type="button" class="series-member-chip ${on}" onclick="togglePlanNightMember('${escapeHtml(m.id)}')">${escapeHtml(m.name || 'Member')}</button>`;
  }).join('');

  // Show top family catalog titles for instant 1-tap selection
  const catalogPicks = (state.titles || []).filter(t => t && !t.watched && t.approvalStatus !== 'declined').slice(0, 8);
  const quickPicksHtml = catalogPicks.length
    ? `<div class="fp-quick-catalog">${catalogPicks.map(t => {
        const active = s.titleId === t.id ? 'on' : '';
        return `<button type="button" class="fp-chip ${active}" onclick="pickPlanCatalogTitle('${escapeHtml(t.id)}')">${escapeHtml(t.name)}</button>`;
      }).join('')}</div>`
    : '';

  body.innerHTML = `
    <div class="modal-field-stack">
      <div class="field">
        <label class="field-label">Schedule type</label>
        <div class="cadence-picker">
          <button type="button" class="cadence-day-pill ${!s.recurring ? 'on' : ''}" onclick="setPlanNightRecurring(false)">One night</button>
          <button type="button" class="cadence-day-pill ${s.recurring ? 'on' : ''}" onclick="setPlanNightRecurring(true)">↻ Weekly recurring</button>
        </div>
      </div>

      <div class="field">
        <label class="field-label">What are we watching?</label>
        <div class="cadence-picker">
          <button type="button" class="cadence-day-pill ${s.mode === 'decide' ? 'on' : ''}" onclick="setPlanNightMode('decide')">Decide together</button>
          <button type="button" class="cadence-day-pill ${s.mode === 'pick' ? 'on' : ''}" onclick="setPlanNightMode('pick')">Pick movie / show</button>
        </div>
      </div>

      ${s.mode === 'decide' ? `
        <div class="field">
          <label class="field-label" for="plan-night-label">Night name</label>
          <input type="text" id="plan-night-label" class="form-input-block" maxlength="60"
            value="${escapeHtml(s.label)}" placeholder="e.g. Friday Family Movie Night"
            oninput="updatePlanNightField('label', this.value)">
        </div>
      ` : `
        <div class="field">
          <label class="field-label" for="plan-night-search">Movie or show</label>
          <input type="text" id="plan-night-search" class="form-input-block" autocomplete="off"
            value="${escapeHtml(s.titleName || '')}" placeholder="Search movies & TV shows…"
            oninput="searchPlanNightTitle(this.value)">
          <div id="plan-night-suggest" class="series-title-suggest"></div>
          ${quickPicksHtml}
        </div>
      `}

      ${s.recurring ? `
        <div class="field">
          <label class="field-label">Which day(s) each week?</label>
          <div class="cadence-picker series-dow-picker">${dowPills}</div>
        </div>
      ` : `
        <div class="field">
          <label class="field-label" for="plan-night-date">Date</label>
          <input type="date" id="plan-night-date" class="form-input-block"
            value="${escapeHtml(s.dateStr)}" onchange="updatePlanNightField('dateStr', this.value)">
        </div>
      `}

      <div class="field">
        <label class="field-label" for="plan-night-time">Time</label>
        <div class="fp-chip-row">${quickTimes}</div>
        <input type="time" id="plan-night-time" class="form-input-block" style="margin-top:8px;"
          value="${escapeHtml(s.timeStr)}" onchange="updatePlanNightField('timeStr', this.value)">
      </div>

      <div class="field">
        <label class="field-label">Notify & invite</label>
        <div class="series-members-chips">${membersHtml}</div>
      </div>

      <button type="button" class="modal-close" onclick="submitPlanNight()">
        ${s.recurring ? 'Save weekly night & notify family' : 'Schedule & notify family'}
      </button>
      <button type="button" class="pill modal-btn-block" onclick="closePlanNightModal()">Cancel</button>
    </div>`;
}

let _planSearchTimer = null;
function searchPlanNightTitle(q) {
  if (_planState) {
    _planState.titleName = q;
    _planState.titleId = null;
  }
  clearTimeout(_planSearchTimer);
  _planSearchTimer = setTimeout(async () => {
    const suggest = document.getElementById('plan-night-suggest');
    if (!suggest) return;
    const query = (q || '').trim();
    if (query.length < 2) { suggest.style.display = 'none'; suggest.innerHTML = ''; return; }
    try {
      const endpoint = (_planState && _planState.recurring) ? 'search/tv' : 'search/multi';
      const tmdbKey = _ctx && _ctx.TMDB_KEY;
      if (!tmdbKey) return;
      const res = await fetch(`https://api.themoviedb.org/3/${endpoint}?api_key=${tmdbKey}&query=${encodeURIComponent(query)}`);
      const json = await res.json();
      const rows = (json.results || []).filter(r => r.media_type !== 'person').slice(0, 6);
      if (!rows.length) { suggest.style.display = 'none'; return; }
      suggest.innerHTML = rows.map(r => {
        const name = r.title || r.name || 'Untitled';
        const year = (r.release_date || r.first_air_date || '').slice(0, 4);
        const kind = (r.media_type === 'tv' || endpoint === 'search/tv') ? 'TV' : 'Movie';
        const poster = r.poster_path ? `https://image.tmdb.org/t/p/w342${r.poster_path}` : '';
        const payload = escapeHtml(JSON.stringify({ id: String(r.id), name, poster, kind }));
        return `<div class="suggest-row" onclick="selectPlanTmdbTitle(this)" data-payload="${payload}">${escapeHtml(name)}${year ? ` (${escapeHtml(year)})` : ''} · ${kind}</div>`;
      }).join('');
      suggest.style.display = 'flex';
    } catch (_) {
      suggest.style.display = 'none';
    }
  }, 240);
}

async function submitPlanNight() {
  if (!_ctx || !_planState) return;
  const { state, watchpartyRef, seriesRef, writeAttribution, guardReadOnlyWrite, logActivity, setDoc } = _ctx;
  if (guardReadOnlyWrite && guardReadOnlyWrite()) return;
  if (!state.auth || !state.auth.uid || !state.me || !state.familyCode) return;

  const s = _planState;
  const timeInput = document.getElementById('plan-night-time');
  const timeStr = (timeInput && timeInput.value) || s.timeStr || '20:00';
  if (!/^[0-2][0-9]:[0-5][0-9]$/.test(timeStr)) {
    flashToast('Pick a valid time.', { kind: 'warn' });
    return;
  }

  const memberUids = Array.from(new Set([
    state.auth.uid,
    ...((state.members || []).filter(m => m && s.memberIds.includes(m.id) && m.uid).map(m => m.uid))
  ])).filter(Boolean);

  const tz = localTz();
  const displayTitle = s.mode === 'pick'
    ? ((s.titleName && s.titleName.trim()) || 'Family movie night')
    : ((s.label && s.label.trim()) || 'Family movie night');

  try {
    if (s.recurring) {
      if (!s.daysOfWeek.length) { flashToast('Pick at least one day of the week.', { kind: 'warn' }); return; }
      const sortedDays = s.daysOfWeek.slice().sort((a, b) => a - b);
      const isTv = s.mode === 'pick' && s.titleKind === 'TV' && !!s.titleId;
      const seriesId = 'series_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
      const fakeSeries = {
        id: seriesId,
        status: 'active',
        daysOfWeek: sortedDays,
        timeOfDay: timeStr,
        timezone: tz,
        titleType: isTv ? 'tv' : 'untitled',
        titleId: isTv ? s.titleId : null,
        titleName: displayTitle,
        label: displayTitle,
        memberUids,
        createdBy: state.me.id,
        createdByUid: state.auth.uid
      };
      const upcoming = expandSeriesOccurrences(fakeSeries, Date.now(), 14);
      const firstFireAt = upcoming.length ? upcoming[0].startAt : (Date.now() + DAY_MS);

      const seriesDoc = {
        id: seriesId,
        familyCode: state.familyCode,
        createdBy: state.me.id,
        createdByUid: state.auth.uid,
        createdAt: Date.now(),
        titleType: isTv ? 'tv' : 'untitled',
        titleId: isTv ? s.titleId : null,
        titleName: isTv ? displayTitle : null,
        label: displayTitle,
        daysOfWeek: sortedDays,
        timeOfDay: timeStr,
        timezone: tz,
        memberUids,
        skippedDates: [],
        status: 'active',
        nextFireAt: firstFireAt,
        ...writeAttribution()
      };
      await setDoc(seriesRef(seriesId), seriesDoc);

      // Immediately materialize the first upcoming night (within 7 days) so the whole family
      // gets notified NOW and can opt in/out/alter immediately without waiting 6 hours!
      if (upcoming.length && (upcoming[0].startAt - Date.now()) <= 7 * DAY_MS) {
        const firstOcc = upcoming[0];
        const wpDoc = {
          id: firstOcc.wpId,
          titleId: s.mode === 'pick' ? (s.titleId || null) : null,
          titleName: displayTitle,
          titlePoster: s.titlePoster || '',
          hostId: state.me.id,
          hostName: state.me.name,
          hostUid: state.auth.uid,
          creatorTimeZone: tz,
          startAt: firstOcc.startAt,
          createdAt: Date.now(),
          lastActivityAt: Date.now(),
          status: 'scheduled',
          participants: {
            [state.me.id]: {
              name: state.me.name,
              joinedAt: Date.now(),
              rsvpStatus: 'in',
              response: 'yes',
              reactionsMode: 'elapsed',
              reactionDelay: 0,
              pausedOffset: 0
            }
          },
          reactions: [],
          videoUrl: null,
          videoSource: null,
          hostFamilyCode: state.familyCode,
          families: [state.familyCode],
          memberUids,
          crossFamilyMembers: [],
          seriesId,
          seriesInstanceDateKey: firstOcc.dateKey,
          ...writeAttribution()
        };
        await setDoc(watchpartyRef(firstOcc.wpId), wpDoc);
      }

      try { logActivity && logActivity('series_created', { titleType: seriesDoc.titleType, titleName: displayTitle }); } catch (_) {}
      try { haptic('success'); } catch (_) {}
      flashToast(`Weekly "${displayTitle}" scheduled!`, { kind: 'good' });
      closePlanNightModal();
    } else {
      const dateInput = document.getElementById('plan-night-date');
      const dateStr = (dateInput && dateInput.value) || s.dateStr;
      const startAt = combineDateAndTime(dateStr, timeStr);
      if (!startAt || startAt < Date.now() - 60_000) {
        flashToast('Pick a future date and time.', { kind: 'warn' });
        return;
      }
      const wpId = 'wp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      const wpDoc = {
        id: wpId,
        titleId: s.mode === 'pick' ? (s.titleId || null) : null,
        titleName: displayTitle,
        titlePoster: s.titlePoster || '',
        hostId: state.me.id,
        hostName: state.me.name,
        hostUid: state.auth.uid,
        creatorTimeZone: tz,
        startAt,
        createdAt: Date.now(),
        lastActivityAt: Date.now(),
        status: 'scheduled',
        participants: {
          [state.me.id]: {
            name: state.me.name,
            joinedAt: Date.now(),
            rsvpStatus: 'in',
            response: 'yes',
            reactionsMode: 'elapsed',
            reactionDelay: 0,
            pausedOffset: 0
          }
        },
        reactions: [],
        videoUrl: null,
        videoSource: null,
        hostFamilyCode: state.familyCode,
        families: [state.familyCode],
        memberUids,
        crossFamilyMembers: [],
        ...writeAttribution()
      };
      await setDoc(watchpartyRef(wpId), wpDoc);
      try { logActivity && logActivity('wp_started', { titleName: displayTitle }); } catch (_) {}
      try { haptic('success'); } catch (_) {}
      flashToast(`"${displayTitle}" scheduled — family notified!`, { kind: 'good' });
      closePlanNightModal();
    }
  } catch (e) {
    console.warn('[family-planner] submitPlanNight failed', e && e.message);
    flashToast('Could not save watch night — try again.', { kind: 'warn' });
  }
}

// === Alter / Propose Change Modal (A2 Permissions: Host/Parents Direct Edit, Anyone Else Proposes) ===
export function openAlterNightModal(itemId) {
  if (!_ctx) return;
  const { state, isCurrentUserParent, activateFocusTrap } = _ctx;
  const item = findScheduleItemById(itemId);
  if (!item) { flashToast('Watch night not found.', { kind: 'warn' }); return; }

  const wp = item.wp;
  const isParent = typeof isCurrentUserParent === 'function' ? isCurrentUserParent() : false;
  const canDirect = canDirectlyAlterNight(wp, state.auth && state.auth.uid, isParent);
  const titleName = wp ? (wp.titleName || 'Family movie night') : item.virtual.titleName;

  _alterState = {
    itemId,
    item,
    canDirect,
    actionMode: canDirect ? 'direct' : 'propose', // parents/host can also choose to propose if they want!
    origStartAt: item.startAt,
    origTitleName: titleName,
    dateStr: toDateInputValue(item.startAt),
    timeStr: toTimeInputValue(item.startAt),
    titleName,
    titleId: wp ? (wp.titleId || null) : (item.virtual && item.virtual.titleId) || null,
    titlePoster: wp ? (wp.titlePoster || '') : '',
    skipNight: false,
    note: ''
  };

  renderAlterNightModal();
  const bg = document.getElementById('alter-night-modal-bg');
  if (bg) {
    bg.classList.add('on');
    try { activateFocusTrap(bg); } catch (_) {}
  }
}

export function closeAlterNightModal() {
  const bg = document.getElementById('alter-night-modal-bg');
  if (bg) bg.classList.remove('on');
  try { _ctx && _ctx.deactivateFocusTrap && _ctx.deactivateFocusTrap(); } catch (_) {}
}

function renderAlterNightModal() {
  const body = document.getElementById('alter-night-modal-body');
  const titleEl = document.getElementById('alter-night-modal-title');
  if (!body || !_alterState) return;
  const a = _alterState;
  const isDirect = a.canDirect && a.actionMode === 'direct';

  if (titleEl) titleEl.textContent = isDirect ? 'Alter this watch night' : 'Suggest a change';

  const modeToggleHtml = a.canDirect ? `
    <div class="field">
      <div class="cadence-picker">
        <button type="button" class="cadence-day-pill ${a.actionMode === 'direct' ? 'on' : ''}" onclick="setAlterActionMode('direct')">Update now</button>
        <button type="button" class="cadence-day-pill ${a.actionMode === 'propose' ? 'on' : ''}" onclick="setAlterActionMode('propose')">Ask family first</button>
      </div>
    </div>` : '';

  const recurringLinkHtml = (a.canDirect && a.item.isRecurring && a.item.seriesId)
    ? `<button type="button" class="link-btn" style="margin-top:4px;" onclick="closeAlterNightModal();openSeriesEdit('${escapeHtml(a.item.seriesId)}')">Edit the whole weekly series instead &rsaquo;</button>`
    : '';

  body.innerHTML = `
    <p class="modal-sub">
      ${isDirect
        ? 'Changes apply to this night right away and notify everyone in the family.'
        : 'Your suggestion pops up for the family so a parent or host can approve it in one tap.'}
    </p>
    <div class="modal-field-stack">
      ${modeToggleHtml}

      <div class="field">
        <label class="field-label">Quick time shift</label>
        <div class="fp-chip-row">
          <button type="button" class="fp-chip" onclick="shiftAlterTime(30)">+30 min</button>
          <button type="button" class="fp-chip" onclick="shiftAlterTime(60)">+1 hr</button>
          <button type="button" class="fp-chip" onclick="shiftAlterTime(-30)">-30 min</button>
          <button type="button" class="fp-chip" onclick="shiftAlterTime(1440)">Next day</button>
        </div>
      </div>

      <div class="fp-two-col">
        <div class="field">
          <label class="field-label" for="alter-date">Date</label>
          <input type="date" id="alter-date" class="form-input-block" value="${escapeHtml(a.dateStr)}"
            ${a.skipNight ? 'disabled' : ''} onchange="updateAlterField('dateStr', this.value)">
        </div>
        <div class="field">
          <label class="field-label" for="alter-time">Time</label>
          <input type="time" id="alter-time" class="form-input-block" value="${escapeHtml(a.timeStr)}"
            ${a.skipNight ? 'disabled' : ''} onchange="updateAlterField('timeStr', this.value)">
        </div>
      </div>

      <div class="field">
        <label class="field-label" for="alter-title">Movie / show (optional swap)</label>
        <input type="text" id="alter-title" class="form-input-block" value="${escapeHtml(a.titleName)}"
          ${a.skipNight ? 'disabled' : ''} placeholder="Movie or show name"
          oninput="updateAlterField('titleName', this.value)">
      </div>

      <label class="fp-skip-toggle">
        <input type="checkbox" ${a.skipNight ? 'checked' : ''} onchange="toggleAlterSkip(this.checked)">
        <span>${a.item.isRecurring ? 'Skip just this date (keeps weekly schedule)' : 'Cancel this watch night'}</span>
      </label>

      <div class="field">
        <label class="field-label" for="alter-note">Quick note (optional)</label>
        <input type="text" id="alter-note" class="form-input-block" maxlength="120"
          value="${escapeHtml(a.note)}" placeholder="e.g. Soccer runs late, can we do 8:30?"
          oninput="updateAlterField('note', this.value)">
      </div>

      <button type="button" class="modal-close" onclick="submitAlterNight()">
        ${isDirect ? (a.skipNight ? 'Skip & notify family' : 'Save change & notify family') : 'Send suggestion to family'}
      </button>
      <button type="button" class="pill modal-btn-block" onclick="closeAlterNightModal()">Cancel</button>
      ${recurringLinkHtml}
    </div>`;
}

async function submitAlterNight() {
  if (!_ctx || !_alterState) return;
  const { state, watchpartyRef, seriesRef, writeAttribution, guardReadOnlyWrite, updateDoc, arrayUnion } = _ctx;
  if (guardReadOnlyWrite && guardReadOnlyWrite()) return;
  if (!state.me || !state.auth || !state.auth.uid) return;

  const a = _alterState;
  const isDirect = a.canDirect && a.actionMode === 'direct';
  const dateInput = document.getElementById('alter-date');
  const timeInput = document.getElementById('alter-time');
  const titleInput = document.getElementById('alter-title');
  const noteInput = document.getElementById('alter-note');

  const dateStr = (dateInput && dateInput.value) || a.dateStr;
  const timeStr = (timeInput && timeInput.value) || a.timeStr;
  const newStartAt = combineDateAndTime(dateStr, timeStr);
  const newTitle = ((titleInput && titleInput.value) || a.titleName || '').trim() || a.origTitleName;
  const note = ((noteInput && noteInput.value) || a.note || '').trim();
  const tz = localTz();

  if (!a.skipNight && (!newStartAt || newStartAt < Date.now() - 60_000)) {
    flashToast('Pick a future date and time.', { kind: 'warn' });
    return;
  }

  const timeChanged = !a.skipNight && Math.abs(newStartAt - a.origStartAt) >= 60_000;
  const titleChanged = !a.skipNight && newTitle !== a.origTitleName;
  if (!a.skipNight && !timeChanged && !titleChanged) {
    flashToast('Change the time, title, or toggle skip first.', { kind: 'warn' });
    return;
  }

  try {
    // Ensure top-level watchparty doc exists even for future recurring slots
    if (a.item.kind === 'series-virtual' && a.item.virtual) {
      await ensureSeriesInstanceMaterialized(a.item.virtual);
    }

    const now = Date.now();
    if (isDirect) {
      const kind = a.skipNight ? (a.item.isRecurring ? 'skipped' : 'cancelled') : (timeChanged ? 'rescheduled' : 'swapped');
      const summary = buildChangeSummary({
        actorName: state.me.name,
        titleName: a.origTitleName,
        newStartAt: timeChanged ? newStartAt : null,
        newTitleName: titleChanged ? newTitle : null,
        skipNight: a.skipNight,
        tz
      }) + (note ? ` "${note}"` : '');

      const patch = {
        lastChange: {
          byId: state.me.id,
          byUid: state.auth.uid,
          byName: state.me.name,
          kind,
          summary,
          note,
          at: now
        },
        lastActivityAt: now,
        ...writeAttribution()
      };
      if (a.skipNight) {
        patch.status = 'cancelled';
        patch.cancelledAt = now;
        patch.cancelledBy = state.me.id;
        // Also record skipped date on parent recurring series so cron won't recreate
        if (a.item.isRecurring && a.item.seriesId && a.item.dateKey) {
          try {
            await updateDoc(seriesRef(a.item.seriesId), {
              skippedDates: arrayUnion(a.item.dateKey),
              ...writeAttribution()
            });
          } catch (_) {}
        }
      } else {
        if (timeChanged) {
          patch.startAt = newStartAt;
          patch.creatorTimeZone = tz;
        }
        if (titleChanged) {
          patch.titleName = newTitle;
          if (a.titleId) patch.titleId = a.titleId;
          if (a.titlePoster) patch.titlePoster = a.titlePoster;
        }
      }
      await updateDoc(watchpartyRef(a.itemId), patch);
      try { haptic('success'); } catch (_) {}
      flashToast(a.skipNight ? 'Night skipped — family notified.' : 'Updated — family notified!', { kind: 'good' });
      closeAlterNightModal();
    } else {
      // Non-host/non-parent proposal (or parent choosing "Ask family first")
      const propId = 'prop_' + now.toString(36) + '_' + Math.random().toString(36).slice(2, 6);
      const summary = a.skipNight
        ? `${state.me.name} suggested skipping "${a.origTitleName}".`
        : `${state.me.name} suggested ${timeChanged ? `moving to ${formatShortDateTime(newStartAt, tz)}` : ''}${timeChanged && titleChanged ? ' and ' : ''}${titleChanged ? `watching "${newTitle}"` : ''} (${a.origTitleName}).`;

      await updateDoc(watchpartyRef(a.itemId), {
        [`changeProposals.${propId}`]: {
          id: propId,
          status: 'open',
          proposedBy: state.me.id,
          proposedByUid: state.auth.uid,
          proposedByName: state.me.name,
          proposedStartAt: timeChanged ? newStartAt : null,
          proposedTitleName: titleChanged ? newTitle : null,
          proposedSkip: !!a.skipNight,
          note,
          summary,
          votes: { [state.me.id]: 'yes' },
          createdAt: now
        },
        lastActivityAt: now,
        ...writeAttribution()
      });
      try { haptic('success'); } catch (_) {}
      flashToast('Suggestion sent to the family!', { kind: 'good' });
      closeAlterNightModal();
    }
  } catch (e) {
    console.warn('[family-planner] submitAlterNight failed', e && e.message);
    flashToast('Could not save change — try again.', { kind: 'warn' });
  }
}

// === Vote on / Resolve Change Proposal ===
async function voteChangeProposal(wpId, propId, vote) {
  if (!_ctx) return;
  const { state, watchpartyRef, writeAttribution, guardReadOnlyWrite, updateDoc } = _ctx;
  if (!state.me || (guardReadOnlyWrite && guardReadOnlyWrite())) return;
  try {
    await updateDoc(watchpartyRef(wpId), {
      [`changeProposals.${propId}.votes.${state.me.id}`]: vote,
      lastActivityAt: Date.now(),
      ...writeAttribution()
    });
    try { haptic('light'); } catch (_) {}
    flashToast(vote === 'yes' ? 'Voted: works for me!' : "Voted: can't make that one.", { kind: 'good' });
  } catch (e) {
    flashToast('Could not save vote.', { kind: 'warn' });
  }
}

async function resolveChangeProposal(wpId, propId, decision) {
  if (!_ctx) return;
  const { state, watchpartyRef, seriesRef, writeAttribution, guardReadOnlyWrite, updateDoc, arrayUnion } = _ctx;
  if (!state.me || !state.auth || (guardReadOnlyWrite && guardReadOnlyWrite())) return;
  const wp = (state.watchparties || []).find(w => w && w.id === wpId);
  const prop = wp && wp.changeProposals && wp.changeProposals[propId];
  if (!wp || !prop) { flashToast('Proposal no longer active.', { kind: 'warn' }); return; }

  const now = Date.now();
  const tz = wp.creatorTimeZone || localTz();
  try {
    const patch = {
      [`changeProposals.${propId}.status`]: decision === 'apply' ? 'applied' : 'declined',
      [`changeProposals.${propId}.resolvedAt`]: now,
      [`changeProposals.${propId}.resolvedBy`]: state.me.id,
      [`changeProposals.${propId}.resolvedByUid`]: state.auth.uid,
      [`changeProposals.${propId}.resolvedByName`]: state.me.name,
      lastActivityAt: now,
      ...writeAttribution()
    };

    if (decision === 'apply') {
      const kind = prop.proposedSkip ? 'skipped' : (prop.proposedStartAt ? 'rescheduled' : 'swapped');
      const summary = buildChangeSummary({
        actorName: state.me.name,
        titleName: wp.titleName || 'watch night',
        newStartAt: prop.proposedStartAt || null,
        newTitleName: prop.proposedTitleName || null,
        skipNight: !!prop.proposedSkip,
        tz
      });
      if (prop.proposedSkip) {
        patch.status = 'cancelled';
        patch.cancelledAt = now;
        patch.cancelledBy = state.me.id;
        if (wp.seriesId && wp.seriesInstanceDateKey) {
          try {
            await updateDoc(seriesRef(wp.seriesId), {
              skippedDates: arrayUnion(wp.seriesInstanceDateKey),
              ...writeAttribution()
            });
          } catch (_) {}
        }
      } else {
        if (prop.proposedStartAt) patch.startAt = prop.proposedStartAt;
        if (prop.proposedTitleName) patch.titleName = prop.proposedTitleName;
      }
      patch.lastChange = {
        byId: state.me.id,
        byUid: state.auth.uid,
        byName: state.me.name,
        kind,
        summary,
        at: now
      };
    }

    await updateDoc(watchpartyRef(wpId), patch);
    try { haptic('success'); } catch (_) {}
    flashToast(decision === 'apply' ? 'Change applied — family notified!' : 'Kept original schedule.', { kind: 'good' });
  } catch (e) {
    console.warn('[family-planner] resolveChangeProposal failed', e && e.message);
    flashToast('Could not update proposal.', { kind: 'warn' });
  }
}

// === Interactive In-App Action Popup Queue + Header Notification Bell ===
export function refreshFamilyBellAndPopups({ autoShow = true } = {}) {
  if (!_ctx) return;
  const { state, isCurrentUserParent } = _ctx;
  if (!state.me || !state.familyCode) return;

  const isParent = typeof isCurrentUserParent === 'function' ? isCurrentUserParent() : false;
  const allActions = buildFamilyActionQueue(
    state.watchparties,
    state.series,
    state.me.id,
    state.auth && state.auth.uid,
    isParent,
    Date.now()
  );

  // Update header notification bell badge
  const bellBtn = document.getElementById('notif-bell-btn');
  const badge = document.getElementById('notif-bell-badge');
  if (bellBtn) bellBtn.style.display = '';
  if (badge) {
    if (allActions.length > 0) {
      badge.textContent = allActions.length > 9 ? '9+' : String(allActions.length);
      badge.style.display = '';
    } else {
      badge.style.display = 'none';
    }
  }

  // If inbox modal is open, keep it fresh
  const inboxBg = document.getElementById('family-inbox-modal-bg');
  if (inboxBg && inboxBg.classList.contains('on')) {
    renderFamilyInboxModal(allActions);
  }

  if (!autoShow || _popupOpen) return;
  // Don't interrupt onboarding or other open modals
  if (document.querySelector('.modal-bg.on')) return;
  const onboard = document.getElementById('onboarding-overlay');
  if (onboard && onboard.style.display !== 'none' && getComputedStyle(onboard).display !== 'none') return;

  const seen = readSeenPopupKeys();
  const unseen = allActions.filter(a => !seen.has(a.key));
  if (!unseen.length) return;

  clearTimeout(_popupCheckTimer);
  _popupCheckTimer = setTimeout(() => {
    if (_popupOpen || document.querySelector('.modal-bg.on')) return;
    _activePopupQueue = unseen;
    _activePopupIdx = 0;
    showCurrentActionPopup();
  }, 900);
}

function showCurrentActionPopup() {
  const bg = document.getElementById('family-action-popup-bg');
  const card = document.getElementById('family-action-popup-body');
  if (!bg || !card) return;
  if (!_activePopupQueue.length || _activePopupIdx >= _activePopupQueue.length) {
    closeFamilyActionPopup();
    return;
  }

  _popupOpen = true;
  const act = _activePopupQueue[_activePopupIdx];
  const counterHtml = _activePopupQueue.length > 1
    ? `<span class="fp-popup-count">${_activePopupIdx + 1} of ${_activePopupQueue.length}</span>`
    : '';
  const safeWpId = escapeHtml(act.wpId || '');
  const safeKey = escapeHtml(act.key || '');

  let buttonsHtml = '';
  if (act.type === 'proposal') {
    const safePid = escapeHtml(act.proposalId);
    if (act.canApprove) {
      buttonsHtml = `
        <button type="button" class="fp-popup-btn primary" onclick="handlePopupAction('${safeKey}', () => resolveChangeProposal('${safeWpId}','${safePid}','apply'))">Apply change</button>
        <button type="button" class="fp-popup-btn" onclick="handlePopupAction('${safeKey}', () => resolveChangeProposal('${safeWpId}','${safePid}','decline'))">Keep original</button>`;
    } else {
      buttonsHtml = `
        <button type="button" class="fp-popup-btn primary" onclick="handlePopupAction('${safeKey}', () => voteChangeProposal('${safeWpId}','${safePid}','yes'))">Works for me</button>
        <button type="button" class="fp-popup-btn" onclick="handlePopupAction('${safeKey}', () => voteChangeProposal('${safeWpId}','${safePid}','no'))">Can't make that</button>`;
    }
  } else if (act.type === 'changed') {
    buttonsHtml = `
      <button type="button" class="fp-popup-btn primary" onclick="handlePopupAction('${safeKey}', () => quickRsvpNight('${safeWpId}','in'))">Still in</button>
      <button type="button" class="fp-popup-btn" onclick="handlePopupAction('${safeKey}', () => quickRsvpNight('${safeWpId}','out'))">Can't make it</button>
      <button type="button" class="fp-popup-btn ghost" onclick="dismissCurrentActionPopup()">Got it</button>`;
  } else if (act.type === 'rsvp-checkin') {
    buttonsHtml = `
      <button type="button" class="fp-popup-btn primary" onclick="handlePopupAction('${safeKey}', () => quickRsvpNight('${safeWpId}','in'))">✓ I'm in</button>
      <button type="button" class="fp-popup-btn" onclick="handlePopupAction('${safeKey}', () => quickRsvpNight('${safeWpId}','maybe'))">? Maybe</button>
      <button type="button" class="fp-popup-btn" onclick="handlePopupAction('${safeKey}', () => quickRsvpNight('${safeWpId}','out'))">✕ Can't make it</button>
      <button type="button" class="fp-popup-btn ghost" onclick="dismissCurrentActionPopup();openAlterNightModal('${safeWpId}')">Suggest a change</button>`;
  }

  card.innerHTML = `
    <div class="fp-popup-eyebrow-row">
      <span class="fp-popup-eyebrow">${escapeHtml(act.title)}</span>
      ${counterHtml}
    </div>
    <h3 class="fp-popup-headline">${escapeHtml(act.headline)}</h3>
    <p class="fp-popup-sub">${escapeHtml(act.sub || '')}</p>
    <div class="fp-popup-actions">${buttonsHtml}</div>`;

  bg.classList.add('on');
  try { _ctx && _ctx.activateFocusTrap && _ctx.activateFocusTrap(bg); } catch (_) {}
}

export function closeFamilyActionPopup() {
  _popupOpen = false;
  const bg = document.getElementById('family-action-popup-bg');
  if (bg) bg.classList.remove('on');
  try { _ctx && _ctx.deactivateFocusTrap && _ctx.deactivateFocusTrap(); } catch (_) {}
}

function dismissCurrentActionPopup() {
  const act = _activePopupQueue[_activePopupIdx];
  if (act && act.key) markPopupKeySeen(act.key);
  _activePopupIdx++;
  if (_activePopupIdx < _activePopupQueue.length) {
    showCurrentActionPopup();
  } else {
    closeFamilyActionPopup();
  }
}

async function handlePopupAction(key, fn) {
  markPopupKeySeen(key);
  try { await fn(); } catch (_) {}
  _activePopupIdx++;
  if (_activePopupIdx < _activePopupQueue.length) {
    showCurrentActionPopup();
  } else {
    closeFamilyActionPopup();
  }
}

// === Foreground Push Popup (when push arrives while Couch is open on iPhone) ===
export function showForegroundPushPopup(info) {
  const title = (info && info.aps && info.aps.alert && info.aps.alert.title) || (info && info.title) || 'Couch';
  const body = (info && info.aps && info.aps.alert && info.aps.alert.body) || (info && info.body) || '';
  const url = (info && info.url) || (info && info.data && info.data.url) || '/app';

  let toast = document.getElementById('fp-live-push-banner');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'fp-live-push-banner';
    toast.className = 'fp-live-push-banner';
    document.body.appendChild(toast);
  }
  const safeUrl = escapeHtml(url);
  toast.innerHTML = `
    <div class="fp-live-push-copy">
      <div class="fp-live-push-title">${escapeHtml(title)}</div>
      ${body ? `<div class="fp-live-push-body">${escapeHtml(body)}</div>` : ''}
    </div>
    <button type="button" class="fp-live-push-open" onclick="openForegroundPush('${safeUrl}')">Open</button>`;
  toast.classList.add('on');
  try { haptic('light'); } catch (_) {}
  clearTimeout(toast._hideTimer);
  toast._hideTimer = setTimeout(() => toast.classList.remove('on'), 6500);
}

// === Family Notification Center (Bell Modal) ===
export function openFamilyInboxModal() {
  if (!_ctx) return;
  const { state, isCurrentUserParent, activateFocusTrap } = _ctx;
  const isParent = typeof isCurrentUserParent === 'function' ? isCurrentUserParent() : false;
  const actions = buildFamilyActionQueue(
    state.watchparties,
    state.series,
    state.me && state.me.id,
    state.auth && state.auth.uid,
    isParent,
    Date.now()
  );
  renderFamilyInboxModal(actions);
  const bg = document.getElementById('family-inbox-modal-bg');
  if (bg) {
    bg.classList.add('on');
    try { activateFocusTrap(bg); } catch (_) {}
  }
}

export function closeFamilyInboxModal() {
  const bg = document.getElementById('family-inbox-modal-bg');
  if (bg) bg.classList.remove('on');
  try { _ctx && _ctx.deactivateFocusTrap && _ctx.deactivateFocusTrap(); } catch (_) {}
}

function renderFamilyInboxModal(actions) {
  const list = document.getElementById('family-inbox-list');
  if (!list) return;
  if (!actions || !actions.length) {
    list.innerHTML = `<p class="fp-inbox-empty">You're all caught up — no pending RSVPs or schedule changes right now.</p>`;
    return;
  }
  list.innerHTML = actions.map(act => {
    const safeWpId = escapeHtml(act.wpId || '');
    let btns = '';
    if (act.type === 'proposal') {
      const safePid = escapeHtml(act.proposalId);
      btns = act.canApprove
        ? `<button type="button" class="fp-prop-btn approve" onclick="resolveChangeProposal('${safeWpId}','${safePid}','apply')">Apply</button>
           <button type="button" class="fp-prop-btn" onclick="resolveChangeProposal('${safeWpId}','${safePid}','decline')">Keep</button>`
        : `<button type="button" class="fp-prop-btn" onclick="voteChangeProposal('${safeWpId}','${safePid}','yes')">Works for me</button>
           <button type="button" class="fp-prop-btn" onclick="voteChangeProposal('${safeWpId}','${safePid}','no')">Can't</button>`;
    } else if (act.type === 'changed') {
      btns = `<button type="button" class="fp-prop-btn approve" onclick="quickRsvpNight('${safeWpId}','in');closeFamilyInboxModal()">Still in</button>
              <button type="button" class="fp-prop-btn" onclick="quickRsvpNight('${safeWpId}','out');closeFamilyInboxModal()">Out</button>`;
    } else {
      btns = `<button type="button" class="fp-prop-btn approve" onclick="quickRsvpNight('${safeWpId}','in')">✓ In</button>
              <button type="button" class="fp-prop-btn" onclick="quickRsvpNight('${safeWpId}','maybe')">? Maybe</button>
              <button type="button" class="fp-prop-btn" onclick="quickRsvpNight('${safeWpId}','out')">✕ Out</button>
              <button type="button" class="fp-prop-btn" onclick="closeFamilyInboxModal();openAlterNightModal('${safeWpId}')">Alter</button>`;
    }
    return `
      <div class="fp-inbox-item">
        <div class="fp-inbox-eyebrow">${escapeHtml(act.title)}</div>
        <div class="fp-inbox-headline">${escapeHtml(act.headline)}</div>
        <div class="fp-inbox-sub">${escapeHtml(act.sub || '')}</div>
        <div class="fp-inbox-btns">${btns}</div>
      </div>`;
  }).join('');
}

// === Wire globals cleanly on init ===
export function initFamilyPlanner(ctx) {
  _ctx = ctx;

  window.openPlanNightModal = openPlanNightModal;
  window.closePlanNightModal = closePlanNightModal;
  window.openAlterNightModal = openAlterNightModal;
  window.closeAlterNightModal = closeAlterNightModal;
  window.openFamilyInboxModal = openFamilyInboxModal;
  window.closeFamilyInboxModal = closeFamilyInboxModal;
  window.closeFamilyActionPopup = closeFamilyActionPopup;
  window.dismissCurrentActionPopup = dismissCurrentActionPopup;
  window.handlePopupAction = handlePopupAction;
  window.quickRsvpNight = quickRsvpNight;
  window.exportNightCalendar = exportNightCalendar;
  window.shareWatchNight = shareWatchNight;
  window.nudgeWaitingMembers = nudgeWaitingMembers;
  window.shareFamilyInvite = async () => {
    const code = (_ctx && _ctx.state && _ctx.state.familyCode) || '';
    const url = `${location.origin}/app`;
    const text = code
      ? `Pull up a seat on our Couch! Open ${url} and enter code: ${code}`
      : `Pull up a seat on our Couch: ${url}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Join our Couch', text, url });
        haptic('light');
        return;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(text);
      haptic('light');
      flashToast(code ? `Copied invite & code (${code})!` : 'Copied invite link!', { kind: 'good' });
    } catch (_) {
      if (typeof window.openInviteShare === 'function') window.openInviteShare();
    }
  };
  window.voteChangeProposal = voteChangeProposal;
  window.resolveChangeProposal = resolveChangeProposal;
  window.showForegroundPushPopup = showForegroundPushPopup;
  window.openFamilyPlanner = () => openPlanNightModal();
  window.openFamilySeriesManager = () => {
    if (_ctx && typeof _ctx.showScreen === 'function') _ctx.showScreen('settings');
    setTimeout(() => {
      const card = document.getElementById('series-list-card');
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 180);
  };
  window.openForegroundPush = (url) => {
    const banner = document.getElementById('fp-live-push-banner');
    if (banner) banner.classList.remove('on');
    if (typeof window.handleAppDeepLink === 'function') window.handleAppDeepLink(url);
  };

  // Plan-modal interactive handlers
  window.setPlanNightRecurring = (flag) => { if (_planState) { _planState.recurring = !!flag; renderPlanNightModal(); } };
  window.setPlanNightMode = (mode) => { if (_planState) { _planState.mode = mode; renderPlanNightModal(); } };
  window.updatePlanNightField = (k, v) => { if (_planState) _planState[k] = v; };
  window.setPlanNightTime = (t) => { if (_planState) { _planState.timeStr = t; renderPlanNightModal(); } };
  window.togglePlanNightDow = (dow) => {
    if (!_planState) return;
    const set = new Set(_planState.daysOfWeek || []);
    if (set.has(dow)) set.delete(dow); else set.add(dow);
    _planState.daysOfWeek = Array.from(set).sort((a, b) => a - b);
    renderPlanNightModal();
  };
  window.togglePlanNightMember = (mid) => {
    if (!_planState) return;
    const set = new Set(_planState.memberIds || []);
    if (set.has(mid)) set.delete(mid); else set.add(mid);
    _planState.memberIds = Array.from(set);
    renderPlanNightModal();
  };
  window.pickPlanCatalogTitle = (tid) => {
    if (!_planState || !_ctx) return;
    const t = (_ctx.state.titles || []).find(x => x && x.id === tid);
    if (!t) return;
    _planState.titleId = t.id;
    _planState.titleName = t.name;
    _planState.titlePoster = t.poster || '';
    _planState.titleKind = t.kind || 'Movie';
    renderPlanNightModal();
  };
  window.searchPlanNightTitle = searchPlanNightTitle;
  window.selectPlanTmdbTitle = (el) => {
    if (!_planState || !el) return;
    try {
      const p = JSON.parse(el.getAttribute('data-payload') || '{}');
      _planState.titleId = p.id || null;
      _planState.titleName = p.name || '';
      _planState.titlePoster = p.poster || '';
      _planState.titleKind = p.kind || 'Movie';
      const input = document.getElementById('plan-night-search');
      if (input) input.value = _planState.titleName;
      const suggest = document.getElementById('plan-night-suggest');
      if (suggest) { suggest.style.display = 'none'; suggest.innerHTML = ''; }
    } catch (_) {}
  };
  window.submitPlanNight = submitPlanNight;

  // Alter-modal interactive handlers
  window.setAlterActionMode = (m) => { if (_alterState) { _alterState.actionMode = m; renderAlterNightModal(); } };
  window.updateAlterField = (k, v) => { if (_alterState) _alterState[k] = v; };
  window.toggleAlterSkip = (flag) => { if (_alterState) { _alterState.skipNight = !!flag; renderAlterNightModal(); } };
  window.shiftAlterTime = (deltaMin) => {
    if (!_alterState) return;
    const cur = combineDateAndTime(_alterState.dateStr, _alterState.timeStr) || _alterState.origStartAt;
    const next = cur + deltaMin * 60 * 1000;
    _alterState.dateStr = toDateInputValue(next);
    _alterState.timeStr = toTimeInputValue(next);
    _alterState.skipNight = false;
    renderAlterNightModal();
  };
  window.submitAlterNight = submitAlterNight;
}
