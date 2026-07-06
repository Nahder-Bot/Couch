// Kickoff auto-start (2026-07-06) — smoke test for game-watchparty timer auto-start.
// Run: node scripts/smoke-kickoff-autostart.cjs   Exit 0 = pass; 1 = fail.
//
// Self-contained mirror of the anchor cascade + timerRunning predicate
// (no js/ requires; ES module CJS-incompat per smoke pattern), plus source
// sentinels locking the production code.
//
// Source contract (must match js/app.js):
//   - effectiveStartFor cascade: effectiveStartAt override > on-time grace >
//     game-mode kickoff auto-start (not late) > startedAt > null
//   - timerRunning(p, wp): startedAt OR (game wp && past kickoff && !late)
//     — deliberately NOT effectiveStartFor != null (movie grace case must
//     not skip the sync tap)

'use strict';

const ONTIME_GRACE_MS = 60 * 1000;

// ---- Mirror of isGameWp (must match js/app.js) ----
function isGameWp(wp) {
  return !!(wp && (wp.mode === 'game' || wp.sportEvent));
}

// ---- Mirror of effectiveStartFor (must match js/app.js; nowMs injectable for tests) ----
function effectiveStartFor(participant, wp, nowMs) {
  if (!participant) return null;
  const now = nowMs != null ? nowMs : Date.now();
  if (typeof participant.effectiveStartAt === 'number') return participant.effectiveStartAt;
  if (wp && typeof wp.startAt === 'number' && typeof participant.joinedAt === 'number'
      && participant.joinedAt <= wp.startAt + ONTIME_GRACE_MS
      && !(isGameWp(wp) && participant.late)) {
    return wp.startAt;
  }
  if (isGameWp(wp) && wp && typeof wp.startAt === 'number' && now >= wp.startAt
      && !participant.late) {
    return wp.startAt;
  }
  if (typeof participant.startedAt === 'number') return participant.startedAt;
  return null;
}

// ---- Mirror of timerRunning (must match js/app.js; nowMs injectable) ----
function timerRunning(participant, wp, nowMs) {
  if (!participant) return false;
  if (typeof participant.startedAt === 'number') return true;
  const now = nowMs != null ? nowMs : Date.now();
  return isGameWp(wp) && !!wp && typeof wp.startAt === 'number' && now >= wp.startAt
      && !participant.late;
}

// ---- Test harness ----
let passed = 0, failed = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) { passed++; console.log('OK   ' + label); }
  else    { failed++; console.log('FAIL ' + label + '\n     expected: ' + JSON.stringify(expected) + '\n     actual:   ' + JSON.stringify(actual)); }
}

// ---- Fixtures ----
const KICKOFF = Date.parse('2026-07-09T20:00:00Z');
const PRE  = KICKOFF - 30 * 60 * 1000;   // 30 min before kickoff
const POST = KICKOFF + 10 * 60 * 1000;   // 10 min after kickoff
const GAME_WP  = { mode: 'game', startAt: KICKOFF };
const SPORT_WP = { sportEvent: { id: 'x' }, startAt: KICKOFF };  // legacy shape
const MOVIE_WP = { startAt: KICKOFF };
// joinedAt far before kickoff so the on-time grace case never masks the auto case
const JOINED_EARLY = KICKOFF - 2 * 60 * 60 * 1000;
// joinedAt past grace so grace case can't fire
const p = (over) => Object.assign({ joinedAt: KICKOFF + 10 * 60 * 1000 }, over);

console.log('\n-- Scenario A: cascade priority ---');
check('A1 explicit effectiveStartAt wins over everything', effectiveStartFor(p({ effectiveStartAt: 111, startedAt: 222, late: true }), GAME_WP, POST), 111);
check('A2 on-time grace fires (any wp type)', effectiveStartFor({ joinedAt: KICKOFF + 30000 }, MOVIE_WP, POST), KICKOFF);
check('A3 game auto-start fires post-kickoff (late joiner, not late-flagged)', effectiveStartFor(p({}), GAME_WP, POST), KICKOFF);
check('A4 startedAt fallback for late-flagged game participant', effectiveStartFor(p({ late: true, startedAt: 333 }), GAME_WP, POST), 333);
check('A5 null when nothing applies (movie, past grace, no start)', effectiveStartFor(p({}), MOVIE_WP, POST), null);

console.log('\n-- Scenario B: auto-start gating ---');
check('B1 no auto pre-kickoff', effectiveStartFor(p({}), GAME_WP, PRE), null);
check('B2 no auto for movie wp', effectiveStartFor(p({}), MOVIE_WP, POST), null);
check('B3 no auto for late-flagged (no startedAt)', effectiveStartFor(p({ late: true }), GAME_WP, POST), null);
check('B4 auto fires for legacy sportEvent shape', effectiveStartFor(p({}), SPORT_WP, POST), KICKOFF);
check('B5 auto exactly at kickoff instant', effectiveStartFor(p({}), GAME_WP, KICKOFF), KICKOFF);

console.log('\n-- Scenario D: late flag beats on-time grace (F1 regression) ---');
check('D1 late + early-RSVP game participant NOT grace-anchored (no tap)', effectiveStartFor({ joinedAt: JOINED_EARLY, late: true }, GAME_WP, POST), null);
check('D2 late + early-RSVP, after manual tap → own clock', effectiveStartFor({ joinedAt: JOINED_EARLY, late: true, startedAt: POST }, GAME_WP, POST), POST);
check('D3 early-RSVP not late → still grace-anchored to kickoff', effectiveStartFor({ joinedAt: JOINED_EARLY }, GAME_WP, POST), KICKOFF);
check('D4 movie early joiner unaffected by late-aware grace (late never set for movies)', effectiveStartFor({ joinedAt: JOINED_EARLY }, MOVIE_WP, POST), KICKOFF);
check('D5 timerRunning false for late early-RSVP (no tap)', timerRunning({ joinedAt: JOINED_EARLY, late: true }, GAME_WP, POST), false);

console.log('\n-- Scenario C: timerRunning predicate ---');
check('C1 running: game post-kickoff, no tap', timerRunning(p({}), GAME_WP, POST), true);
check('C2 not running: game pre-kickoff', timerRunning(p({}), GAME_WP, PRE), false);
check('C3 not running: late-flagged, no tap', timerRunning(p({ late: true }), GAME_WP, POST), false);
check('C4 running: late-flagged AFTER manual tap', timerRunning(p({ late: true, startedAt: POST }), GAME_WP, POST), true);
check('C5 not running: movie on-time joiner without tap (grace must NOT skip sync tap)', timerRunning({ joinedAt: KICKOFF + 30000 }, MOVIE_WP, POST), false);
check('C6 running: movie participant after tap', timerRunning({ joinedAt: KICKOFF + 30000, startedAt: POST }, MOVIE_WP, POST), true);
check('C7 not running: null participant', timerRunning(null, GAME_WP, POST), false);

console.log('\n-- Scenario S: source sentinels (js/app.js) ---');
const fs = require('fs');
const path = require('path');
const appJs = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
function sentinel(label, predicate) {
  if (predicate) { passed++; console.log('OK   ' + label); }
  else { failed++; console.log('FAIL ' + label); }
}
sentinel('S1 effectiveStartFor has kickoff auto-start case gated on !participant.late', appJs.includes('&& !participant.late'));
sentinel('S2 isGameWp helper defined', appJs.includes('function isGameWp('));
sentinel('S3 timerRunning helper defined', appJs.includes('function timerRunning('));
sentinel('S4 toggleRunningLate defined', appJs.includes('window.toggleRunningLate'));
sentinel('S5 late field written via participants map path', appJs.includes('.late`]:'));
sentinel('S6 Running late chip label present', appJs.includes("'Running late'"));
sentinel('S7 game lobby auto-start copy present', appJs.includes('Your timer starts automatically at kickoff'));
sentinel('S8 late toggle button wired', appJs.includes("toggleRunningLate('${wp.id}')"));
sentinel('S9 no raw startedAt gate left at reaction site', !appJs.includes("if (!mine || !mine.startedAt) { alert('Start your timer first.'); return; }"));
sentinel('S10 grace case is late-aware for game wps', appJs.includes('!(isGameWp(wp) && participant.late)'));

console.log('\n=== Results: ' + passed + ' passed, ' + failed + ' failed ===');
if (failed > 0) { console.log('SOME TESTS FAILED'); process.exit(1); }
console.log('All tests passed');
process.exit(0);
