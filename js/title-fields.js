// Tidies household records (titles, members, comments and so on) as they arrive from the
// database, so every screen can rely on their shape: ids are plain, picture addresses are web
// addresses, colours are colours, counts are numbers. Text fields (name, year, notes) are left alone; screens escape those when they print them.
// Pure functions, no imports, so Node can test them.

const PLAIN_ID = /^[^\s'"`<>&\\()]+$/;
const PLAIN_COLOR = /^(#?[0-9a-f]{3,8}|[a-z]{3,20}|(rgb|hsl)a?\([\d\s.,%/]+\)|var\(--[\w-]+\))$/i;
const PLAIN_URL = /^https:\/\/[\w.~%/-]+$/;

export function isPlainId(id) {
  return typeof id === 'string' && PLAIN_ID.test(id);
}

/** A web address that is safe to print inside url('...') in a style, or in src="...". Otherwise ''. */
export function cleanImageUrl(url) {
  if (typeof url !== 'string') return '';
  const text = url.trim();
  if (PLAIN_URL.test(text)) return text; // nearly every poster: skip the parsing
  let parsed;
  try { parsed = new URL(text); } catch (e) { return ''; }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
  parsed.hash = '';
  // Encoding ';' as well means '&...;' cannot turn back into a quote or bracket in the page.
  return parsed.href.replace(/[\s'"`()<>\\;]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));
}

/** A colour that is safe to print inside a style. Anything else becomes the app's neutral grey. */
export function cleanColor(color) {
  return typeof color === 'string' && PLAIN_COLOR.test(color.trim()) ? color.trim() : '#888';
}

function cleanNumber(value) {
  if (value == null || typeof value === 'number') return value;
  const n = typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}

function withNumbers(record, keys) {
  if (!record || typeof record !== 'object') return record;
  const out = { ...record };
  for (const k of keys) if (k in out) out[k] = cleanNumber(out[k]);
  return out;
}

function withColors(record, keys) {
  if (!record || typeof record !== 'object') return record;
  const out = { ...record };
  for (const k of keys) if (out[k]) out[k] = cleanColor(out[k]);
  return out;
}

/** A map kept by id (reviews by member, say): drops ids that aren't plain, tidies each entry. */
function cleanById(map, fix = (x) => x) {
  if (!map || typeof map !== 'object') return {};
  return Object.fromEntries(Object.entries(map).filter(([id]) => isPlainId(id)).map(([id, v]) => [id, fix(v)]));
}

function cleanList(list, fix) {
  return Array.isArray(list) ? list.filter(x => x && typeof x === 'object').map(fix) : [];
}

/** One title from the database. `docId` is the record's real id. Returns null if that id is unusable. */
export function cleanTitle(data, docId) {
  if (!data || !isPlainId(docId)) return null;
  const t = withNumbers(data, ['runtime', 'seasons', 'progressSeason', 'progressEpisode']);
  t.id = docId;
  for (const k of ['poster', 'backdrop']) if (t[k]) t[k] = cleanImageUrl(t[k]);
  for (const k of ['providers', 'rentProviders', 'buyProviders']) {
    if (t[k]) t[k] = cleanList(t[k], p => ({ ...p, logo: cleanImageUrl(p.logo) }));
  }
  if (t.cast) t.cast = cleanList(t.cast, c => ({ ...c, photo: cleanImageUrl(c.photo) }));
  if (t.similar) {
    t.similar = cleanList(t.similar, s => ({ ...s, poster: cleanImageUrl(s.poster) })).filter(s => isPlainId(s.id));
  }
  if (t.nextEpisode) t.nextEpisode = withNumbers(t.nextEpisode, ['season', 'episode']);
  if (t.tmdbReviews) t.tmdbReviews = cleanList(t.tmdbReviews, r => withNumbers(r, ['rating']));
  if (t.diary) t.diary = cleanList(t.diary, d => (isPlainId(d.id) ? d : { ...d, id: '' }));
  if (t.reviews) t.reviews = cleanById(t.reviews);
  if (t.ratings) t.ratings = cleanById(t.ratings, r => withNumbers(r, ['score', 'stars', 'halfStars']));
  if (t.progress && typeof t.progress === 'object') {
    t.progress = Object.fromEntries(
      Object.entries(t.progress).map(([mid, p]) => [mid, withNumbers(p, ['season', 'episode'])])
    );
  }
  return t;
}

/** A watch night or plan, which carries a copy of its title's id and poster. */
export function cleanTitleHolder(data, docId) {
  if (!data || !isPlainId(docId)) return null;
  const out = { ...data, id: docId };
  if (out.titlePoster) out.titlePoster = cleanImageUrl(out.titlePoster);
  if (out.titleId && !isPlainId(out.titleId)) out.titleId = null;
  if (out.rsvps) out.rsvps = cleanById(out.rsvps);
  if (out.participants) out.participants = cleanById(out.participants, p => withColors(p, ['teamColor']));
  if (out.changeProposals) out.changeProposals = cleanById(out.changeProposals, p => withNumbers(p, ['createdAt']));
  if (out.lastChange) out.lastChange = withNumbers(out.lastChange, ['at']);
  if (out.sportEvent) out.sportEvent = withColors(out.sportEvent, ['homeTeamColor', 'awayTeamColor']);
  return out;
}

/** Someone in the household. */
export function cleanMember(data, docId) {
  if (!data || !isPlainId(docId)) return null;
  const m = withColors(withNumbers(data, ['age']), ['color']);
  m.id = docId;
  if (m.name != null && typeof m.name !== 'string') m.name = String(m.name);
  return m;
}

/** A comment, activity entry, list or weekly night: anything screens find by its id. */
export function cleanRecord(data, docId) {
  if (!data || !isPlainId(docId)) return null;
  const out = withNumbers(data, ['ts', 'stars', 'score']);
  out.id = docId;
  if (out.actorId && !isPlainId(out.actorId)) out.actorId = '';
  return out;
}
