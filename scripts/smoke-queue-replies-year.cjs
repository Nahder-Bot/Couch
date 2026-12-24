'use strict';

// Smoke contract: the queue button does what it says, a reply reaches somebody else's
// activity entry, and Year in Review opens when two people scored a title differently.
// Runs the app's real functions against small stand-ins.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
let passed = 0;
let failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ok', name); }
  else { failed++; console.error('  FAIL', name, detail === undefined ? '' : JSON.stringify(detail)); }
}
// The source of one top-level function, e.g. 'async function saveVote' or 'window.toggleMyQueue ='.
function source(start) {
  const at = app.indexOf('\n' + start);
  if (at < 0) return '';
  const end = app.indexOf('\n}', at + 1);
  return app.slice(at + 1, app.indexOf('\n', end + 1) + 1);
}
const build = (names, api, give) => new Function(...Object.keys(api), names.map(source).join('\n') + '\nreturn ' + give)(...Object.values(api));
const who = { actingUid: 'u1', memberId: 'm_a', memberName: 'A' };

async function queue(title, others = []) {
  const state = { me: { id: 'm_a' }, titles: [title, ...others] };
  const window = {};
  let saved = null;
  const toasts = [];
  build(['window.toggleMyQueue =', 'async function applyVote', 'async function saveVote'], {
    window, state, guardReadOnlyWrite: () => false, writeAttribution: () => who, titlesRef: () => 'titles', doc: (_, id) => id,
    updateDoc: async (id, data) => { saved = { id, ...data }; }, reindexMyQueue: async () => {}, flashToast: (m) => toasts.push(m), haptic: () => {}
  }, '0');
  await window.toggleMyQueue(title.id);
  return { saved, toasts };
}

async function run() {
  console.log('--- smoke-queue-replies-year ---');
  let r = await queue({ id: 't1', name: 'One', votes: { m_b: 'yes' }, queues: { m_a: 1, m_b: 2 } });
  ok('a title you added yourself (no vote yet) leaves the queue on the first tap', r.saved && !('m_a' in r.saved.queues) && !('m_a' in r.saved.votes), r.saved);
  ok('other people\'s places and votes are kept', r.saved && r.saved.queues.m_b === 2 && r.saved.votes.m_b === 'yes', r.saved);
  r = await queue({ id: 't1', name: 'One', votes: { m_a: 'yes' }, queues: { m_a: 1 } });
  ok('a title you voted Yes on leaves the queue and loses the vote', r.saved && !('m_a' in r.saved.queues) && !('m_a' in r.saved.votes), r.saved);
  r = await queue({ id: 't1', name: 'One' }, [{ id: 't2', queues: { m_a: 1 } }]);
  ok('adding puts it last, as a Yes, and says so', r.saved && r.saved.queues.m_a === 2 && r.saved.votes.m_a === 'yes' && r.toasts.length === 1, r);
  r = await queue({ id: 't1', name: 'One', votes: { m_a: 'yes' }, queues: {} });
  ok('adding a title you already said Yes to still adds it', r.saved && r.saved.queues.m_a === 1 && r.saved.votes.m_a === 'yes', r.saved);

  // Replies
  const post = async (fails) => {
    const window = {};
    const input = { value: ' ha ' };
    const toasts = [];
    let saved = null;
    build(['window.postActivityReply ='], {
      window, state: { me: { id: 'm_a' } }, guardReadOnlyWrite: () => false, writeAttribution: () => ({ ...who }), activityRef: () => 'activity',
      recentActivity: [{ id: 'a1', ts: 5, replies: [] }], document: { getElementById: () => input }, doc: (_, id) => id, arrayUnion: (x) => ({ add: x }),
      updateDoc: async (id, data) => { if (fails) throw new Error('no'); saved = { id, ...data }; }, flashToast: (m) => toasts.push(m)
    }, '0');
    await window.postActivityReply('a1');
    return { saved, input, toasts };
  };
  let p = await post(false);
  ok('a reply is signed on the entry itself, as the rules require', p.saved && p.saved.actingUid === 'u1' && p.saved.memberId === 'm_a', p.saved);
  ok('it is added to the others, so two at once both survive', p.saved && p.saved.replies.add && p.saved.replies.add.text === 'ha' && p.saved.replies.add.memberName === 'A', p.saved);
  p = await post(true);
  ok('a reply that fails is not lost', p.input.value === 'ha' && p.toasts.length === 1, p.input);
  ok('tapping an entry opens that entry', app.includes(`onclick="toggleActivityExpand('\${a.id}')"`)
    && app.includes('a.id === expandedActivityId') && app.includes('open ? activityRepliesHtml(a)'));

  // Year in Review
  const now = Date.now();
  const title = (id, a, b) => ({ id, name: id, kind: 'Movie', runtime: 100, ratings: { m_a: a, m_b: b }, genres: ['Drama'], moods: [], providers: [],
    diary: [{ id: 'd' + id, memberId: 'm_a', ts: now, score: 8 }, { id: 'e' + id, memberId: 'm_b', ts: now, score: 6 }] });
  const state = { me: { id: 'm_a', name: 'A' }, members: [{ id: 'm_a', name: 'A', color: '#fff' }, { id: 'm_b', name: 'B', color: '#fff' }], watchparties: [],
    titles: [title('t1', { score: 9, stars: 5 }, { score: 6.5, stars: 3 }), title('t2', { stars: 4 }, { stars: 4 }), title('t3', { score: 7 }, { score: 7 })] };
  const page = { innerHTML: '' };
  const same = (x) => String(x);
  let shown = null;
  try {
    const f = build(['function getScore', 'function formatScore', 'function formatHours', 'function computeYearStats', 'function renderYearInReview', 'function buildStorySlides'], {
      state, document: { getElementById: () => page }, escapeHtml: same, avatarContent: () => '', twemojiImg: () => '', moodById: () => null, groupPossessive: () => 'the group', renderYirYearPicker: same
    }, '{ computeYearStats, renderYearInReview, buildStorySlides }');
    const stats = f.computeYearStats(new Date().getFullYear());
    f.renderYearInReview(stats);
    shown = { page: page.innerHTML, slides: f.buildStorySlides(stats).map(s => s.body).join('\n') };
  } catch (e) { shown = { error: e.message }; }
  ok('Year in Review opens when scores differ, and shows them out of 10', !!shown.page && shown.page.includes('Scores ranged from 6.5 to 9.0 out of 10'), shown.error);
  ok('so does its recap', !!shown.slides && shown.slides.includes('from 6.5 to 9.0 out of 10'), shown.error);
  ok('nothing half-filled is shown', !!shown.page && !/undefined|NaN|Infinity/.test(shown.page + shown.slides), shown.error);

  // Guest page: same picture-address rule as the app.
  const guest = fs.readFileSync(path.join(root, 'rsvp.html'), 'utf8').replace(/\r\n/g, '\n').match(/ {4}function cleanImageUrl\(url\) \{\n[\s\S]*?\n {4}\}/);
  const { cleanImageUrl } = await import(pathToFileURL(path.join(root, 'js', 'title-fields.js')).href);
  const tidy = guest ? new Function(guest[0] + '; return cleanImageUrl;')() : () => null;
  const urls = ['https://image.tmdb.org/t/p/w200/8Gxv8gSFCU0XGDykEGv7zR1n2ua.jpg', 'https://img.example/p?id=7&w=200', `https://img.example/a.jpg');x:y('`,
    'https://img.example/&#39;&#41;;x', 'https://img.example/a\n.jpg', 'https://img.example/a?`b`#\')', 'javascript:void 0', 'data:text/html,x', 'poster.jpg', '', null, undefined];
  const differ = urls.filter(u => tidy(u) !== cleanImageUrl(u));
  ok('the guest page treats poster addresses exactly as the app does', differ.length === 0, differ);

  console.log(`--- ${passed} passed, ${failed} failed ---`);
  if (failed > 0) process.exit(1);
}

run().catch(err => { console.error(err); process.exit(1); });
