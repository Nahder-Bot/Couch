# World Cup Watch Parties Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add FIFA World Cup 2026 as a featured tournament in the sports → watchparty picker so families can schedule watch parties for World Cup games, with automatic sunset after the July 19 final.

**Architecture:** One new optional `tournament: {start, end}` field on a league entry in `js/sports-feed.js` drives three behaviors via a single date-window check: league-picker pinning/default, extended fetch window, and stage labels. The existing tap-to-schedule watchparty flow is untouched. Pick'em explicitly excludes the new league.

**Tech Stack:** Vanilla ES modules (no bundler), TheSportsDB free tier (key `'3'`), house smoke-test convention (`scripts/smoke-*.cjs`, self-contained mirrors + source sentinels).

**Spec:** `docs/superpowers/specs/2026-07-06-world-cup-watch-parties-design.md`

## Global Constraints

- No bundler / build step — plain ES modules served by Firebase Hosting.
- `js/app.js` is ~19K+ lines (~190K tokens). **Never read it in full** — Grep for anchors, then `Read` with offset/limit.
- TheSportsDB free key is `'3'` (`TSD_BASE` in `js/sports-feed.js`). Free tier: `eventsseason.php` capped at 5 events (verified 2026-07-06) — day-loop via `eventsday.php` is the only viable tournament fetch.
- World Cup league ID: **4429**. Tournament window: **2026-06-11 → 2026-07-19** (local-time day semantics).
- Verified `intRound` values (live, 2026-07-06): `1` group stage, `32` R32, `16` R16, `125` Quarterfinal. `150`/`160`/`200`/`500` are TheSportsDB conventional codes for SF/3rd/Final — unverifiable until those events exist; date fallback covers them.
- Emoji in JS source use `\u{...}` escapes for non-BMP chars (house style): trophy = `\u{1F3C6}`.
- Every user-visible change requires a `CACHE` bump in `sw.js` — handled automatically by `bash scripts/deploy.sh <short-tag>`.
- Smoke suite must stay green: `npm run smoke` (13 scripts).
- Pick'em must NOT include `worldcup` (knockout draw/pens scoring semantics untested; declined scope).

---

### Task 1: `js/sports-feed.js` — worldcup league entry, `isTournamentActive`, picker ordering

**Files:**
- Modify: `js/sports-feed.js` (LEAGUES map ~line 33–55; `leagueKeys()` at end of file ~line 212)
- Test: `scripts/smoke-sports-feed.cjs`

**Interfaces:**
- Produces: `LEAGUES.worldcup` entry with `tournament: {start:'2026-06-11', end:'2026-07-19'}`; exported `isTournamentActive(leagueKey, nowMs)` → boolean (nowMs optional, defaults to now — injectable for tests); `leagueKeys()` now returns 17 keys with `'worldcup'` first while tournament active, else after `'mls'`.
- Consumes: nothing new.

- [ ] **Step 1: Add failing smoke checks (mirror + sentinels)**

In `scripts/smoke-sports-feed.cjs`, make these edits:

1a. Update the header comment contract (line 9): change `LEAGUES contains 16 keys` to `LEAGUES contains 17 keys (4 US-major + 2 college + 8 soccer + 1 WNBA + F1 + UFC)`.

1b. In the inline mirror `LEAGUES` (after the `mls:` line, before `f1:`), add:

```js
  worldcup:   { id: 4429, label: 'FIFA World Cup',               sportName: 'Soccer',             emoji: '\u{1F3C6}', source: 'tsd',
                tournament: { start: '2026-06-11', end: '2026-07-19' } },
```

1c. Below the `normalizeTsdEvent` mirror function, add mirrors of the two new functions (must match `js/sports-feed.js` exactly):

```js
// ---- Mirror of isTournamentActive (must match sports-feed.js) ----
function isTournamentActive(leagueKey, nowMs) {
  const t = LEAGUES[leagueKey] && LEAGUES[leagueKey].tournament;
  if (!t) return false;
  const now = nowMs != null ? new Date(nowMs) : new Date();
  const start = new Date(t.start + 'T00:00:00');
  const end = new Date(t.end + 'T23:59:59.999');
  return now >= start && now <= end;
}

// ---- Mirror of leagueKeys (must match sports-feed.js) ----
function leagueKeys(nowMs) {
  const base = ['nba','nfl','mlb','nhl','wnba','ncaaf','ncaab','epl','laliga','bundesliga','seriea','ligue1','ucl','mls','f1','ufc'];
  if (isTournamentActive('worldcup', nowMs)) return ['worldcup'].concat(base);
  base.splice(base.indexOf('mls') + 1, 0, 'worldcup');
  return base;
}
```

(Note: the mirror takes `nowMs` so scenarios are deterministic; the production `leagueKeys()` takes no argument and calls `isTournamentActive('worldcup')` — the sentinel in step 1e locks the production form.)

1d. Update Scenario A and add Scenario H. Change `A1` expected count from `16` to `17` and `A8` soccer count from `7` to `8`:

```js
check('A1 LEAGUES has 17 entries', Object.keys(LEAGUES).length, 17);
```
```js
checkPartial('A8 8 soccer leagues present', LEAGUES, x => Object.values(x).filter(l => l.sportName === 'Soccer').length === 8);
```

After Scenario G, add:

```js
console.log('\n-- Scenario H: World Cup tournament window + picker ordering ---');
check('H1 worldcup league id is 4429', LEAGUES.worldcup.id, 4429);
check('H2 worldcup tournament window', LEAGUES.worldcup.tournament, { start: '2026-06-11', end: '2026-07-19' });
const DURING = Date.parse('2026-07-06T12:00:00');    // mid-knockout
const BEFORE = Date.parse('2026-06-01T12:00:00');    // pre-tournament
const AFTER  = Date.parse('2026-07-20T12:00:00');    // day after final
const FINAL_DAY = Date.parse('2026-07-19T21:00:00'); // final kickoff evening
check('H3 active mid-tournament', isTournamentActive('worldcup', DURING), true);
check('H4 inactive before start', isTournamentActive('worldcup', BEFORE), false);
check('H5 inactive day after final', isTournamentActive('worldcup', AFTER), false);
check('H6 still active on final day evening', isTournamentActive('worldcup', FINAL_DAY), true);
check('H7 non-tournament league never active', isTournamentActive('epl', DURING), false);
check('H8 active → worldcup first', leagueKeys(DURING)[0], 'worldcup');
check('H9 active → 17 keys', leagueKeys(DURING).length, 17);
check('H10 inactive → worldcup after mls', leagueKeys(AFTER)[leagueKeys(AFTER).indexOf('mls') + 1], 'worldcup');
check('H11 inactive → nba first', leagueKeys(AFTER)[0], 'nba');
```

1e. At the bottom (before `---- Results ----`), add source sentinels (same pattern as `smoke-pickem.cjs`):

```js
console.log('\n-- Scenario S: source sentinels (js/sports-feed.js) ---');
const fs = require('fs');
const path = require('path');
const feedSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'sports-feed.js'), 'utf8');
checkPartial('S1 source has worldcup league id 4429', feedSrc, s => s.includes('worldcup') && s.includes('4429'));
checkPartial('S2 source has tournament window dates', feedSrc, s => s.includes("start: '2026-06-11'") && s.includes("end: '2026-07-19'"));
checkPartial('S3 source exports isTournamentActive', feedSrc, s => s.includes('export function isTournamentActive'));
```

- [ ] **Step 2: Run smoke to verify it fails**

Run: `cd C:/Users/nahde/claude-projects/couch && node scripts/smoke-sports-feed.cjs`
Expected: FAIL — S1/S2/S3 sentinels fail (source not yet modified). H-scenario and A1/A8 pass (mirror already updated). Exit code 1.

- [ ] **Step 3: Implement in `js/sports-feed.js`**

3a. In the `LEAGUES` map, after the `mls:` line (line ~50), add:

```js
  // === Tournaments (Phase: World Cup quick feature, 2026-07-06) ===
  // `tournament` window drives picker pinning + default league + extended fetch
  // lookahead via isTournamentActive(). After `end` the league auto-demotes to a
  // normal chip after mls — no redeploy. 2027 WWC = update id + both dates.
  worldcup:   { id: 4429, label: 'FIFA World Cup',   sportName: 'Soccer',             emoji: '\u{1F3C6}', source: 'tsd',
                tournament: { start: '2026-06-11', end: '2026-07-19' } },
```

3b. Immediately before the `leagueKeys()` function at the bottom, add:

```js
// True while `nowMs` (default: now) falls inside the league's tournament window,
// local-time day semantics (zone-less 'T00:00:00' parses as LOCAL by design —
// "the final is July 19" means the user's July 19).
export function isTournamentActive(leagueKey, nowMs) {
  const t = LEAGUES[leagueKey] && LEAGUES[leagueKey].tournament;
  if (!t) return false;
  const now = nowMs != null ? new Date(nowMs) : new Date();
  const start = new Date(t.start + 'T00:00:00');
  const end = new Date(t.end + 'T23:59:59.999');
  return now >= start && now <= end;
}
```

3c. Replace the existing `leagueKeys()` implementation:

```js
// List all league keys ordered by US-major → college → soccer → other.
// UI picker uses this to render tabs in a sensible order. An active tournament
// league is pinned first; otherwise it sits at the end of the soccer group.
export function leagueKeys() {
  const base = ['nba','nfl','mlb','nhl','wnba','ncaaf','ncaab','epl','laliga','bundesliga','seriea','ligue1','ucl','mls','f1','ufc'];
  if (isTournamentActive('worldcup')) return ['worldcup'].concat(base);
  base.splice(base.indexOf('mls') + 1, 0, 'worldcup');
  return base;
}
```

- [ ] **Step 4: Run smoke to verify it passes**

Run: `node scripts/smoke-sports-feed.cjs`
Expected: `All tests passed`, exit 0.

- [ ] **Step 5: Commit**

```bash
git add js/sports-feed.js scripts/smoke-sports-feed.cjs
git commit -m "feat: add FIFA World Cup league with tournament window + picker pinning"
```

---

### Task 2: `js/sports-feed.js` — tournament fetch window + `stageLabel`

**Files:**
- Modify: `js/sports-feed.js` (`fetchSchedule` ~line 129–163; new export after `normalizeTsdEvent`)
- Test: `scripts/smoke-sports-feed.cjs`

**Interfaces:**
- Consumes: `isTournamentActive(leagueKey)` and `LEAGUES[k].tournament` from Task 1.
- Produces: exported `stageLabel(game)` → string|null (takes a normalized Game from `normalizeTsdEvent`; returns `'Group stage' | 'Round of 32' | 'Round of 16' | 'Quarterfinal' | 'Semifinal' | 'Third place' | 'Final' | null`; always `null` for non-tournament leagues). `fetchSchedule(leagueKey, daysAhead)` silently extends `daysAhead` to reach an active tournament's end date (capped at 16 days).

- [ ] **Step 1: Add failing smoke checks**

In `scripts/smoke-sports-feed.cjs`, below the `leagueKeys` mirror, add the `stageLabel` mirror:

```js
// ---- Mirror of stageLabel (must match sports-feed.js) ----
const STAGE_ROUND_LABELS = {
  '1': 'Group stage', '2': 'Group stage', '3': 'Group stage',
  '32': 'Round of 32', '16': 'Round of 16', '125': 'Quarterfinal',
  '150': 'Semifinal', '160': 'Third place', '200': 'Final', '500': 'Final'
};
function stageLabel(game) {
  if (!game || !LEAGUES[game.league] || !LEAGUES[game.league].tournament) return null;
  if (game.round && STAGE_ROUND_LABELS[game.round]) return STAGE_ROUND_LABELS[game.round];
  if (game.startTime) {
    const d = new Date(game.startTime);
    const iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    if (iso === '2026-07-14' || iso === '2026-07-15') return 'Semifinal';
    if (iso === '2026-07-18') return 'Third place';
    if (iso === '2026-07-19') return 'Final';
  }
  return null;
}
```

Then after Scenario H, add Scenario I:

```js
console.log('\n-- Scenario I: stageLabel ---');
function wcGame(over) { return Object.assign({ league: 'worldcup', round: null, startTime: null }, over); }
check('I1 group stage from round 1', stageLabel(wcGame({ round: '1' })), 'Group stage');
check('I2 R32 from round 32', stageLabel(wcGame({ round: '32' })), 'Round of 32');
check('I3 R16 from round 16', stageLabel(wcGame({ round: '16' })), 'Round of 16');
check('I4 QF from round 125', stageLabel(wcGame({ round: '125' })), 'Quarterfinal');
check('I5 SF from round 150', stageLabel(wcGame({ round: '150' })), 'Semifinal');
check('I6 Final from round 200', stageLabel(wcGame({ round: '200' })), 'Final');
check('I7 date fallback: Jul 14 kickoff → Semifinal', stageLabel(wcGame({ round: '999', startTime: Date.parse('2026-07-14T19:00:00') })), 'Semifinal');
check('I8 date fallback: Jul 19 kickoff → Final', stageLabel(wcGame({ round: null, startTime: Date.parse('2026-07-19T19:00:00') })), 'Final');
check('I9 EPL matchday 16 is NOT Round of 16 (league guard)', stageLabel({ league: 'epl', round: '16', startTime: Date.parse('2026-07-06T19:00:00') }), null);
check('I10 unknown round + non-knockout date → null', stageLabel(wcGame({ round: '999', startTime: Date.parse('2026-07-06T19:00:00') })), null);
check('I11 null game → null', stageLabel(null), null);
```

And two sentinels in Scenario S:

```js
checkPartial('S4 source exports stageLabel', feedSrc, s => s.includes('export function stageLabel'));
checkPartial('S5 fetchSchedule has tournament window extension', feedSrc, s => s.includes('Math.min(16,'));
```

- [ ] **Step 2: Run smoke to verify it fails**

Run: `node scripts/smoke-sports-feed.cjs`
Expected: FAIL — S4/S5 sentinels fail. Scenario I passes (mirror-only). Exit 1.

- [ ] **Step 3: Implement in `js/sports-feed.js`**

3a. After the `normalizeTsdEvent` function, add:

```js
// Human stage label for tournament-league games ("Quarterfinal", "Final").
// Returns null for non-tournament leagues — guard matters: EPL matchday
// intRound '16' must NOT render as "Round of 16".
// Round codes 1/32/16/125 verified live 2026-07-06; 150/160/200/500 are
// TheSportsDB conventional knockout codes (SF/3rd/Final events don't exist
// upstream until matchups are known). Date-window fallback covers the 2026
// knockout calendar if those codes turn out different.
const STAGE_ROUND_LABELS = {
  '1': 'Group stage', '2': 'Group stage', '3': 'Group stage',
  '32': 'Round of 32', '16': 'Round of 16', '125': 'Quarterfinal',
  '150': 'Semifinal', '160': 'Third place', '200': 'Final', '500': 'Final'
};
export function stageLabel(game) {
  if (!game || !LEAGUES[game.league] || !LEAGUES[game.league].tournament) return null;
  if (game.round && STAGE_ROUND_LABELS[game.round]) return STAGE_ROUND_LABELS[game.round];
  if (game.startTime) {
    const d = new Date(game.startTime);
    const iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    if (iso === '2026-07-14' || iso === '2026-07-15') return 'Semifinal';
    if (iso === '2026-07-18') return 'Third place';
    if (iso === '2026-07-19') return 'Final';
  }
  return null;
}
```

3b. In `fetchSchedule`, immediately after `if (!league) return [];` and **before** `const cacheKey = ...` (order matters — the extended window must be part of the cache key), add:

```js
  // Active tournament: extend the lookahead to cover through the tournament's
  // last day (callers pass 7; the World Cup final may be up to 14 days out).
  // Cap at 16 to bound eventsday.php request fan-out.
  if (league.tournament && isTournamentActive(leagueKey)) {
    const endDay = new Date(league.tournament.end + 'T23:59:59.999');
    const daysToEnd = Math.ceil((endDay.getTime() - Date.now()) / 86400000);
    daysAhead = Math.min(16, Math.max(daysAhead, daysToEnd));
  }
```

- [ ] **Step 4: Run smoke to verify it passes**

Run: `node scripts/smoke-sports-feed.cjs`
Expected: `All tests passed`, exit 0.

- [ ] **Step 5: Live API spot-check (fixtures exist right now)**

Run: `curl -s "https://www.thesportsdb.com/api/v1/json/3/eventsday.php?d=2026-07-09&l=4429" | grep -o '"strEvent":"[^"]*"\|"intRound":"[^"]*"'`
Expected: `France vs Morocco` with `"intRound":"125"` (Quarterfinal).

- [ ] **Step 6: Commit**

```bash
git add js/sports-feed.js scripts/smoke-sports-feed.cjs
git commit -m "feat: tournament fetch window + knockout stage labels for World Cup"
```

---

### Task 3: `js/app.js` — picker default, chip label, stage prefix, pick'em exclusion

**Files:**
- Modify: `js/app.js:7` (import), `js/app.js:11120-11141` (picker open + comment), `js/app.js:11136` (SHORT_LABELS), `js/app.js:11189-11207` (renderSportsGames), `js/app.js:20352` (PICKEM_LEAGUES filter)
- Modify: `scripts/smoke-pickem.cjs:348` (sentinel literal)
- Test: `node scripts/smoke-app-parse.cjs && node scripts/smoke-pickem.cjs`

**Interfaces:**
- Consumes: `isTournamentActive` (Task 1), `stageLabel` (Task 2) from `js/sports-feed.js`, aliased as `feedIsTournamentActive` / `feedStageLabel` per the existing `feed*` alias convention.
- Produces: nothing consumed downstream; UI-only.

⚠ `js/app.js` is huge — Grep each anchor string below, then Read/Edit with offset. Do not read the file in full.

- [ ] **Step 1: Update the import (line 7)**

Anchor: `from './sports-feed.js'`. Replace the import line with:

```js
import { LEAGUES as SPORTS_FEED_LEAGUES, fetchSchedule as feedFetchSchedule, fetchScore as feedFetchScore, leagueKeys as feedLeagueKeys, leagueLabel as feedLeagueLabel, leagueEmoji as feedLeagueEmoji, isTournamentActive as feedIsTournamentActive, stageLabel as feedStageLabel } from './sports-feed.js';
```

- [ ] **Step 2: Picker default league + chip highlight (lines ~11120–11142)**

Anchor: `window.openSportsPicker = function()`. Replace the function and update the comment block above it:

The comment at lines 11121–11123 currently says `16-league catalog: NBA / ... / UFC.` — change to `17-league catalog (16 year-round + FIFA World Cup tournament league; active tournament pins first + becomes the default tab via isTournamentActive).`

```js
window.openSportsPicker = function() {
  document.getElementById('sports-picker-bg').classList.add('on');
  // World Cup 2026: while the tournament runs, it's the default tab; reverts
  // to NBA automatically after the final (sports-feed isTournamentActive).
  const defaultLeague = feedIsTournamentActive('worldcup') ? 'worldcup' : 'nba';
  sportsCurrentLeague = defaultLeague;
  // Dynamically render league tabs from the sports-feed catalog (Phase 22).
  const tabsEl = document.getElementById('sports-league-tabs');
  if (tabsEl) {
    tabsEl.innerHTML = feedLeagueKeys().map(function(k) {
      const lg = SPORTS_FEED_LEAGUES[k];
      const SHORT_LABELS = { epl:'EPL', laliga:'La Liga', bundesliga:'Bundesliga', seriea:'Serie A', ligue1:'Ligue 1', ucl:'UCL', mls:'MLS', ncaaf:'CFB', ncaab:'CBB', wnba:'WNBA', f1:'F1', ufc:'UFC', worldcup:'\u{1F3C6} World Cup' };
      const shortLabel = SHORT_LABELS[k] || (lg && lg.label) || k.toUpperCase();
      return '<button class="sports-league-tab' + (k === defaultLeague ? ' on' : '') + '" data-league="' + k + '" onclick="selectSportsLeague(\'' + k + '\')">' + shortLabel + '</button>';
    }).join('');
  }
  loadSportsGames(defaultLeague);
};
```

(Only three deltas from the current code: `defaultLeague` const, `k === defaultLeague` in the class toggle, `worldcup` entry in SHORT_LABELS, plus `loadSportsGames(defaultLeague)`.)

- [ ] **Step 3: Stage prefix in game cards (renderSportsGames, ~line 11189)**

Anchor: `const when = formatSportsEventTime(g.startTime);` inside `renderSportsGames`. Replace that single line with:

```js
    const when = formatSportsEventTime(g.startTime);
    // Tournament stage prefix — "Quarterfinal · Thu 3:00 PM". Null for
    // non-tournament leagues (stageLabel league guard).
    const stage = feedStageLabel(g);
    const whenLabel = stage ? stage + ' · ' + when : when;
```

Then in the same function, change the time div from `escapeHtml(when)` to `escapeHtml(whenLabel)`:

```js
        '<div class="sports-game-time">' + escapeHtml(whenLabel) + broadcastPill + '</div>' +
```

- [ ] **Step 4: Exclude worldcup from pick'em (line ~20352) + sentinel**

Anchor: `const PICKEM_LEAGUES = leagueKeys.filter(k => k !== 'ufc');`. Replace with:

```js
  // PICKEM_LEAGUES literal — UFC excluded; worldcup excluded (knockout
  // draw/AET/pens scoring semantics untested — declined scope 2026-07-06).
  const PICKEM_LEAGUES = leagueKeys.filter(k => k !== 'ufc' && k !== 'worldcup');
```

In `scripts/smoke-pickem.cjs` line ~348, the sentinel checks the old literal. Anchor: `"leagueKeys.filter(k => k !== 'ufc')"`. Replace that sentinel string with:

```js
      appJs, "leagueKeys.filter(k => k !== 'ufc' && k !== 'worldcup')");
```

Note: `const leagueKeys = feedLeagueKeys()` at `js/app.js:19755` is snapshotted at module load — with worldcup active it now contains 17 keys, but the filter above removes worldcup, so pick'em request fan-out is unchanged (15 leagues × 7 days).

- [ ] **Step 5: Run smoke suite to verify**

Run: `node scripts/smoke-app-parse.cjs && node scripts/smoke-pickem.cjs && node scripts/smoke-sports-feed.cjs`
Expected: all three pass, exit 0. (`smoke-app-parse` catches syntax errors in the app.js edits; `smoke-pickem` validates the updated sentinel.)

- [ ] **Step 6: Full smoke suite**

Run: `npm run smoke`
Expected: all 13 scripts pass.

- [ ] **Step 7: Commit**

```bash
git add js/app.js scripts/smoke-pickem.cjs
git commit -m "feat: World Cup default tab, stage labels in game cards, pick'em exclusion"
```

---

### Task 4: Deploy + production verification

**Files:**
- No source changes. Runs `scripts/deploy.sh` (auto-bumps `sw.js` CACHE + mirrors to sibling `queuenight/public/` + `firebase deploy --only hosting`).

**Interfaces:**
- Consumes: everything above, committed and smoke-green.

- [ ] **Step 1: Pre-deploy gate**

Run: `npm run smoke && git status --short`
Expected: all smoke pass; working tree clean (all changes committed).

- [ ] **Step 2: Deploy**

Run: `bash scripts/deploy.sh worldcup`
Expected: BUILD_DATE stamped, CACHE bumped to `couch-v<next>-worldcup`, hosting deploy succeeds to project `queuenight-84044`. (Deploy autonomy is pre-granted for this project.)

- [ ] **Step 3: Verify production serves the new module**

Run: `curl -s https://couchtonight.app/js/sports-feed.js | grep -c "worldcup"; curl -s https://couchtonight.app/sw.js | grep CACHE`
Expected: worldcup count ≥ 3; CACHE shows the new `-worldcup` tag.

- [ ] **Step 4: Commit the deploy artifacts (if deploy.sh modified sw.js/BUILD_DATE)**

```bash
git add -A && git diff --cached --quiet || git commit -m "chore: deploy worldcup — CACHE bump + build stamp"
```

- [ ] **Step 5: Live UAT via Chrome (driven, not delegated)**

Using claude-in-chrome on https://couchtonight.app/app:
1. Open the sports picker → 🏆 World Cup tab is first and pre-selected.
2. Today's Round-of-16 games (Mexico vs England, Portugal vs Spain) render with `Round of 16 ·` prefix; France vs Morocco (July 9) shows `Quarterfinal ·`.
3. Tap France vs Morocco → scheduled watchparty created (toast `Game scheduled`), appears in the watchparty list with team badges.
4. Open the pick'em surface → no World Cup slate present.
5. NBA tab still loads (off-season "No upcoming games" empty state is acceptable and correct).

Expected: all five pass. If TheSportsDB is slow/down, the existing `sports-empty` error state renders — retry once before diagnosing.

---

## Self-review notes

- **Spec coverage:** §1 data layer → Tasks 1–2; §2 picker UI → Task 3; §3 no-change assertion → no task (verified by UAT step 3); §4 sunset → Task 1 (H5/H10/H11 checks); §5 error handling → existing paths + I9–I11 checks; §6 verification/deploy → Task 4. Pick'em exclusion is an addition discovered during planning (spec's "out of scope" made binding).
- **Type consistency:** `stageLabel(game)` consumes the normalized Game (`league`, `round: string|null`, `startTime: ms|null`) exactly as produced by `normalizeTsdEvent`. Aliases `feedIsTournamentActive`/`feedStageLabel` match the import in Task 3 Step 1.
- **Known accepted limitations:** semis/final schedulable only once TheSportsDB publishes those events; `leagueKeys` snapshot at `app.js:19755` means a picker session spanning the exact tournament-end midnight shows stale ordering until reload (irrelevant in practice).
