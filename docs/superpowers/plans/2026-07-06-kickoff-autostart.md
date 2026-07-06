# Kickoff Auto-Start Timers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Game watchparty timers start automatically at kickoff for everyone; participants can mark "I'll be late" to keep a manual own-clock start, shown to the family as a "Running late" chip.

**Architecture:** Derived anchor — nothing is written at kickoff. `effectiveStartFor` (the existing anchor cascade) gains a game-mode auto-start case, and a new game-scoped `timerRunning(participant, wp)` predicate replaces raw `participant.startedAt` UI gates. One new self-written participant field (`late`). No Cloud Functions, no Firestore rules changes, retroactively covers existing game watchparties.

**Tech Stack:** Vanilla ES modules, Firestore client SDK, house smoke-test convention (`scripts/smoke-*.cjs`, mirror + source sentinels).

**Spec:** `docs/superpowers/specs/2026-07-06-kickoff-autostart-design.md`

## Global Constraints

- Scope: game watchparties ONLY — `wp.mode === 'game' || wp.sportEvent`. Movie/series watchparties must behave byte-identically to today.
- **Movie-behavior hazard (why `timerRunning` is game-scoped):** `effectiveStartFor`'s existing on-time-grace case fires for ALL wp types, so `timerRunning` must NOT be defined as `effectiveStartFor(...) != null` — that would let movie on-time joiners skip the sync tap. `timerRunning` = has `startedAt`, OR (game wp AND past kickoff AND not `late`).
- Late = own clock from arrival: late participants keep today's "▶ Start my timer" path; family sees "Running late".
- `js/app.js` is ~20K lines — NEVER read in full; Grep anchor → Read ~20 lines → Edit exact old_string.
- New participant field `late` (boolean), self-written via the same `updateDoc(watchpartyRef(id), {participants.<id>.field})` shape as `startedAt` — no rules change.
- Sites `js/app.js:14267` (auto-track tuple) and `js/app.js:14557` (endMyWatchparty co-watchers) are `titleId`-gated movie-only paths unreachable by game wps — deliberately NOT modified (spec table refined during planning).
- Every user-visible change ships with a CACHE bump via `bash scripts/deploy.sh <short-tag>`.
- Smoke suite must stay green: `npm run smoke` (14 scripts after this plan adds one).

---

### Task 1: Core helpers + late toggle + smoke script

**Files:**
- Modify: `js/app.js` (~line 3218-3234: `effectiveStartFor` region; ~line 14576: next to `startMyWatchpartyTimer`)
- Modify: `package.json` (smoke chain + `smoke:kickoff` alias)
- Create: `scripts/smoke-kickoff-autostart.cjs`

**Interfaces:**
- Consumes: existing `ONTIME_GRACE_MS` (js/app.js:3218), `effectiveStartFor(participant, wp)` (3225), `watchpartyRef(id)`, `writeAttribution()`, `myParticipation(wp)`, `state`.
- Produces (Task 2 relies on these exact names):
  - `isGameWp(wp)` → boolean — true when `wp.mode === 'game' || wp.sportEvent`
  - `timerRunning(participant, wp)` → boolean — the UI gate predicate
  - `window.toggleRunningLate(wpId)` → async, flips `participants.<me>.late`
  - Extended `effectiveStartFor` returning `wp.startAt` for game wps past kickoff when participant not `late`

- [ ] **Step 1: Write the failing smoke script**

Create `scripts/smoke-kickoff-autostart.cjs`:

```js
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
      && participant.joinedAt <= wp.startAt + ONTIME_GRACE_MS) {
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

console.log('\n=== Results: ' + passed + ' passed, ' + failed + ' failed ===');
if (failed > 0) { console.log('SOME TESTS FAILED'); process.exit(1); }
console.log('All tests passed');
process.exit(0);
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd C:/Users/nahde/claude-projects/couch && node scripts/smoke-kickoff-autostart.cjs`
Expected: Scenarios A–C pass (mirror-only); sentinels S1–S5 FAIL (source not yet modified). Exit 1.

- [ ] **Step 3: Implement in `js/app.js` — helpers + cascade case**

3a. Anchor: `const ONTIME_GRACE_MS = 60 * 1000;` (line ~3218). Immediately BEFORE that line, insert:

```js
// Kickoff auto-start (2026-07-06) — a game watchparty is a shared broadcast
// clock. isGameWp mirrors the Game Mode idiom used at the score-strip site.
function isGameWp(wp) {
  return !!(wp && (wp.mode === 'game' || wp.sportEvent));
}
```

3b. Anchor: the body of `effectiveStartFor` (line ~3225). Replace the whole function with:

```js
function effectiveStartFor(participant, wp) {
  if (!participant) return null;
  if (typeof participant.effectiveStartAt === 'number') return participant.effectiveStartAt;
  if (wp && typeof wp.startAt === 'number' && typeof participant.joinedAt === 'number'
      && participant.joinedAt <= wp.startAt + ONTIME_GRACE_MS) {
    return wp.startAt;
  }
  // Kickoff auto-start (2026-07-06): game watchparties anchor everyone who's
  // in and not marked late to startAt once kickoff passes — no manual tap.
  // Late participants fall through to startedAt (their clock starts on arrival).
  if (isGameWp(wp) && typeof wp.startAt === 'number' && Date.now() >= wp.startAt
      && !participant.late) {
    return wp.startAt;
  }
  if (typeof participant.startedAt === 'number') return participant.startedAt;
  return null;
}
```

(The comment block ABOVE the function — "Phase 7 Plan 08: effective-start anchor resolution. Three cascading cases:" — update "Three cascading cases" to "Four cascading cases" and append a line to its case list: `//   3b. Game-mode kickoff auto-start — past kickoff, in, not late → startAt (2026-07-06)`.)

3c. Immediately AFTER the closing brace of `effectiveStartFor`, insert:

```js
// UI gate: is this participant's timer running? Replaces raw `p.startedAt`
// checks at game-relevant sites. Deliberately NOT `effectiveStartFor != null`:
// the on-time-grace case above fires for movie wps too, and movie participants
// must still tap "Start my timer" to sync (the tap IS the sync for movies).
function timerRunning(participant, wp) {
  if (!participant) return false;
  if (typeof participant.startedAt === 'number') return true;
  return isGameWp(wp) && !!wp && typeof wp.startAt === 'number' && Date.now() >= wp.startAt
      && !participant.late;
}
```

3d. Anchor: `window.startMyWatchpartyTimer = async function(wpId) {` (line ~14576). Immediately BEFORE it, insert:

```js
// Kickoff auto-start (2026-07-06): "I'll be late" toggle. Late participants
// are excluded from the kickoff auto-anchor; their clock starts when they
// arrive and tap Start. Same self-write path shape as startedAt below.
window.toggleRunningLate = async function(wpId) {
  if (!state.me) return;
  const wp = state.watchparties.find(x => x.id === wpId);
  const mine = wp && myParticipation(wp);
  if (!mine) return;
  try {
    await updateDoc(watchpartyRef(wpId), {
      [`participants.${state.me.id}.late`]: !mine.late,
      ...writeAttribution()
    });
    renderWatchpartyLive();
  } catch(e) { alert('Could not update: ' + e.message); }
};
```

3e. In `package.json`: append `&& node scripts/smoke-kickoff-autostart.cjs` to the end of the `"smoke"` script value, and add `"smoke:kickoff": "node scripts/smoke-kickoff-autostart.cjs",` after the `"smoke:couch-groups"` line.

- [ ] **Step 4: Run tests to verify pass**

Run: `node scripts/smoke-kickoff-autostart.cjs && node scripts/smoke-app-parse.cjs`
Expected: both pass, exit 0 (S1–S5 now green; app.js still parses).

- [ ] **Step 5: Commit**

```bash
git add js/app.js scripts/smoke-kickoff-autostart.cjs package.json
git commit -m "feat: kickoff auto-start anchor + timerRunning predicate + late toggle"
```

---

### Task 2: UI gate swaps + lobby copy + late affordances

**Files:**
- Modify: `js/app.js` — 10 gate/copy sites, all Grep-anchored below
- Test: `node scripts/smoke-kickoff-autostart.cjs && node scripts/smoke-app-parse.cjs && npm run smoke`

**Interfaces:**
- Consumes: `timerRunning(participant, wp)`, `isGameWp(wp)`, `window.toggleRunningLate(wpId)` from Task 1 — exact names.
- Produces: nothing consumed downstream; UI-only.

Each edit below: Grep the **Anchor** string, Read ~10 surrounding lines, Edit with the exact replacement. If an anchor mismatches, STOP and report NEEDS_CONTEXT.

- [ ] **Step 1: Header timer display (~13141)**

Anchor: `${mine && mine.startedAt && !isReplay ? `<div class="wp-live-timer"`
Replace `mine && mine.startedAt && !isReplay` with `mine && timerRunning(mine, wp) && !isReplay` (rest of line unchanged).

- [ ] **Step 2: Per-second tick updater (~5423)**

Anchor: `if (mine && mine.startedAt) {` (inside the block that starts `const timerEl = document.getElementById('wp-live-timer-display');`)
Replace with `if (mine && timerRunning(mine, wp)) {`

- [ ] **Step 3: Tick chip labels (~5444-5453)**

Anchor: `if (!p.startedAt) statusLabel = 'Joined';`
Replace the three-branch block:

```js
    if (!timerRunning(p, wp)) statusLabel = (p.late && isGameWp(wp)) ? 'Running late' : 'Joined';
    else if (p.pausedAt) statusLabel = 'Paused';
    else {
      const minutes = Math.floor(computeElapsed(p, wp) / 60000);
      statusLabel = minutes === 0 ? 'Just started' : `${minutes} min in`;
    }
```

Then anchor `const wantJoined = !p.startedAt;` → replace with `const wantJoined = !timerRunning(p, wp);`

- [ ] **Step 4: Rendered chip labels (~13524)**

Anchor: `if (!p.startedAt) { statusLabel = 'Joined'; chipClass = 'joined'; }`
Replace with:

```js
    if (!timerRunning(p, wp)) { statusLabel = (p.late && isGameWp(wp)) ? 'Running late' : 'Joined'; chipClass = 'joined'; }
```

- [ ] **Step 5: Live body branch for not-started participant (~13235)**

Anchor: `} else if (!mine.startedAt) {`
Replace with `} else if (!timerRunning(mine, wp)) {`
Then, inside that branch, the prompt copy line — anchor: `Start the movie on your device, then tap the button below to sync your timer with everyone else.</div>` **occurs twice** (un-joined branch ~13231 and this branch ~13242). Edit ONLY the second occurrence (the one inside `const prompt =`, preceded by `Ready when you are` inside a `const prompt` template). Replace that second occurrence's copy div with:

```js
      <div style="font-size:var(--t-meta);color:var(--ink-dim);margin-bottom:18px;">${isGameWp(wp) ? 'Catching up? Tap the button below when you\'re watching — your clock starts from your own kickoff.' : 'Start the movie on your device, then tap the button below to sync your timer with everyone else.'}</div>
```

- [ ] **Step 6: "Already watching" name filters (~13232 and ~13243)**

Both anchors: `participants.filter(([,p]) => p.startedAt)` (two occurrences).
Replace BOTH with `participants.filter(([,p]) => timerRunning(p, wp))`

- [ ] **Step 7: Footer Start-button gate (~13293)**

Anchor: `} else if (!mine.startedAt) {` — after Step 5's edit, exactly ONE occurrence remains (the footer one at ~13293, directly above the `startMyWatchpartyTimer` button line).
Replace with `} else if (!timerRunning(mine, wp)) {`

- [ ] **Step 8: Reaction + pause gates (~13807, ~13846)**

Anchor: `if (!mine || !mine.startedAt) { alert('Start your timer first.'); return; }`
Replace with `if (!mine || !timerRunning(mine, wp)) { alert('Start your timer first.'); return; }`

Anchor: `if (!mine || !mine.startedAt) return;` (inside `window.toggleWpPause`)
Replace with `if (!mine || !timerRunning(mine, wp)) return;`

- [ ] **Step 9: Tonight banner started flag (~12749)**

Anchor: `const started = mine && mine.startedAt;`
Replace with `const started = mine && timerRunning(mine, wp);`

- [ ] **Step 10: Lobby copy + "I'll be late" toggle (~13217, ~13283)**

10a. Anchor: `When you actually hit play, tap "Start my timer" below so your reactions line up with everyone else's.`
Replace that whole `<div ...>...</div>` line with:

```js
      <div style="font-size:var(--t-meta);color:var(--ink-dim);font-style:italic;">${isGameWp(wp) ? 'Your timer starts automatically at kickoff. Can\'t make the start? Tap "I\'ll be late" below.' : 'When you actually hit play, tap "Start my timer" below so your reactions line up with everyone else\'s.'}</div>
```

10b. Anchor: `<button class="wp-control-btn" style="flex:1;" onclick="leaveWatchparty('${wp.id}')">Leave</button>` (inside the prelaunch footer `isPrelaunch && mine` branch). Replace the two-button flex row with a three-button version for game wps:

```js
        <div style="display:flex;gap:6px;">
          ${isGameWp(wp) ? `<button class="wp-control-btn${mine.late ? ' danger' : ''}" style="flex:1;" onclick="toggleRunningLate('${wp.id}')">${mine.late ? '⏱ Marked late — undo' : "⏱ I'll be late"}</button>` : ''}
          <button class="wp-control-btn" style="flex:1;" onclick="leaveWatchparty('${wp.id}')">Leave</button>
          ${isHost ? `<button class="wp-control-btn danger" style="flex:1;" onclick="cancelWatchparty('${wp.id}')">Cancel watchparty</button>` : ''}
        </div>
```

(Replaces the existing flex div containing exactly the Leave + conditional Cancel buttons; the "You're in. We'll let you know when it's time." line above it is unchanged.)

- [ ] **Step 11: Add UI sentinels to the smoke script**

Append to Scenario S in `scripts/smoke-kickoff-autostart.cjs` (before the Results block):

```js
sentinel('S6 Running late chip label present', appJs.includes("'Running late'"));
sentinel('S7 game lobby auto-start copy present', appJs.includes('Your timer starts automatically at kickoff'));
sentinel('S8 late toggle button wired', appJs.includes("toggleRunningLate('${wp.id}')"));
sentinel('S9 no raw startedAt gate left at reaction site', !appJs.includes("if (!mine || !mine.startedAt) { alert('Start your timer first.'); return; }"));
```

- [ ] **Step 12: Run full verification**

Run: `node scripts/smoke-kickoff-autostart.cjs && node scripts/smoke-app-parse.cjs && npm run smoke`
Expected: all pass (14 smoke scripts), exit 0.

- [ ] **Step 13: Commit**

```bash
git add js/app.js scripts/smoke-kickoff-autostart.cjs
git commit -m "feat: auto-start UI — gate swaps, Running late chips, lobby late toggle"
```

---

### Task 3: Deploy + live UAT on the Morocco–France party

**Files:** none (ops). Deploy autonomy is pre-granted for project queuenight-84044.

- [ ] **Step 1: Pre-deploy gate**

Run: `npm run smoke && git status --short`
Expected: 14/14 scripts pass; clean tree.

- [ ] **Step 2: Deploy**

Run: `bash scripts/deploy.sh 48.3-kickoff-autostart`
Expected: CACHE bumps to `couch-v48.3-kickoff-autostart`; hosting deploy succeeds. Then commit the sw.js bump: `git add sw.js && git commit -m "chore: deploy 48.3-kickoff-autostart — CACHE bump"`

- [ ] **Step 3: Verify production**

Run: `curl -s https://couchtonight.app/js/app.js | grep -c "toggleRunningLate"; curl -s https://couchtonight.app/sw.js | grep CACHE`
Expected: count ≥ 2; CACHE shows `couch-v48.3-kickoff-autostart`.

- [ ] **Step 4: Chrome UAT (controller-driven, live Morocco–France party)**

1. Reload couchtonight.app/app (twice if needed for SW handoff); open the Morocco–France watchparty from the Tonight tab.
2. Lobby shows "Your timer starts automatically at kickoff…" copy (NOT the old "hit play" copy) and the "⏱ I'll be late" button alongside Leave/Cancel.
3. Tap "⏱ I'll be late" → button flips to "⏱ Marked late — undo"; Firestore participant doc gains `late: true` (verify via re-render state or second toggle).
4. Tap again → flips back; `late` false/cleared.
5. Open a MOVIE watchparty lobby (American Idol series instance if present) → old copy and two-button footer unchanged (movie regression check).
6. Kickoff-instant behavior is covered by smoke mirror scenarios (B5, C1) — the real kickoff is Jul 9; no live verification possible today. Optional spot-check: if any World Cup game is currently live, schedule a throwaway watchparty for it, confirm timer runs immediately with no Start tap, then cancel it.

---

## Self-review notes

- **Spec coverage:** anchor logic → Task 1 (3b); `timerRunning` + all table sites → Tasks 1+2 (sites 14267/14557 deliberately excluded — movie-only unreachable paths, noted in Global Constraints); lobby copy/toggle/chips → Task 2; testing → Task 1 Step 1 + Task 2 Step 11; rollout → Task 3. Spec's `timerRunning = effectiveStartFor != null` sketch REFINED to the game-scoped form (movie-behavior hazard documented above) — this strengthens, not contradicts, the spec's "movie watchparties: zero change" requirement.
- **Type consistency:** `timerRunning(participant, wp)` / `isGameWp(wp)` / `toggleRunningLate(wpId)` used identically across tasks; smoke mirrors add an injectable `nowMs` third arg (test-only divergence, documented in the mirror header comment).
- **Placeholder scan:** none.
- **Edge cases carried from spec:** pre-kickoff no-op (B1/C2), movie exclusion (B2/C5), late suppression (B3/C3), late-then-tap (A4/C4), legacy `sportEvent` shape (B4), pause composition untouched (gates swap only, `computeElapsed` unchanged).
