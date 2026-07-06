# World Cup Watch Parties — Design Spec

**Date:** 2026-07-06
**Status:** Approved (design conversation 2026-07-06)
**Deadline pressure:** FIFA World Cup 2026 is in the knockout stage. Quarterfinals July 9–11, semifinals July 14–15, final July 19. Feature value decays to zero after July 19.

## Goal

Let families schedule Couch watch parties for FIFA World Cup 2026 games, especially on iOS, with tournament-aware treatment while the tournament runs.

## Context: what already exists

Couch has a complete sports → watchparty pipeline (Phases 22/23/28):

- `js/sports-feed.js` — league catalog (16 leagues) on TheSportsDB free tier (key `'3'`), schedule fetch via `eventsday.php` day-loop, live scores via `lookupevent.php`, 5-min schedule cache / 15-s score bucket.
- Sports game picker (`openSportsPicker`, `js/app.js:11128`) — tap a game → creates a scheduled watchparty with `mode: 'game'`, team badges, venue, broadcast.
- Game Mode watchparties: live score tick, catch-me-up, team flair.
- Push notifications (`watchpartyScheduled`, `watchpartyStarting`) and `rsvp.html` no-account invite links.

The only missing piece is the FIFA World Cup league itself, plus tournament treatment.

## Verified API facts (live-tested 2026-07-06 against TheSportsDB free key `'3'`)

- League ID **4429** = "FIFA World Cup", `strCurrentSeason: "2026"`.
- `eventsday.php?d=<date>&l=4429` returns fixtures with kickoff timestamps (`strTimestamp`, zone-less UTC — existing `parseTsdUtc` handles), team badges, venue, scores, `strStatus`, `intRound`.
- Observed `intRound` values: `1` (group stage), `32` (Round of 32), `16` (Round of 16), `125` (Quarterfinal).
- **`eventsseason.php` is capped at 5 events on the free tier** — unusable for a tournament view. The day-loop is the only viable fetch path.
- **Semifinal and final events do not exist yet** in TheSportsDB; they are created once matchups are known after each prior round. Consequence: games become schedulable round by round, not all at once. Accepted limitation.
- Rest days return `{"events": null}` — existing code already tolerates this.

## Design

### 1. Data layer — `js/sports-feed.js`

Add one entry to `LEAGUES`:

```js
worldcup: { id: 4429, label: 'FIFA World Cup', sportName: 'Soccer', emoji: '\u{1F3C6}', source: 'tsd',
            tournament: { start: '2026-06-11', end: '2026-07-19' } }
```

The optional `tournament` field is the single new concept. One date-window check (`isTournamentActive(leagueKey)`) drives all three behaviors below. This keeps the World Cup a plain league with one extra property — the same additive pattern Phase 28 used for `season`/`round`/`stage`.

- **Fetch window:** in `fetchSchedule`, when the league has an active `tournament`, extend `daysAhead` to reach the tournament end date (14 days on 2026-07-06, shrinking daily; cap at 16 to bound request fan-out). Uses the existing parallel `eventsday.php` loop and 5-min cache unchanged.
- **`leagueKeys()` ordering:** `worldcup` first while the tournament is active; after the end date it drops to the end of the soccer group (after `mls`).
- **Stage labels:** new exported helper `stageLabel(game)` mapping `intRound` → label:
  - `1`–`3` → `Group stage`
  - `32` → `Round of 32`
  - `16` → `Round of 16`
  - `125` → `Quarterfinal`
  - `150` → `Semifinal`, `160` → `Third place`, `200`/`500` → `Final` (TheSportsDB conventional codes — unverifiable until those events are published)
  - Date-window fallback when `intRound` is unrecognized: kickoff on July 14–15 → `Semifinal`, July 18 → `Third place`, July 19 → `Final`; otherwise `null` (no pill rendered).

### 2. Picker UI — `js/app.js`

- Default league on picker open: `worldcup` while the tournament is active (replaces hardcoded `'nba'` at `js/app.js:11141`); reverts to `nba` automatically afterward.
- League chip row: 🏆 FIFA World Cup pinned first during the tournament (falls out of `leagueKeys()` ordering — no separate pinning logic).
- Game cards: add a stage pill using `stageLabel(game)`, e.g. "Quarterfinal · Thu 3:00 PM". Reuses existing card layout; pill omitted when label is `null`.

### 3. Watchparty creation — no changes

The existing tap-to-schedule flow (scheduled watchparty, `mode: 'game'`, `gameMeta` with logos/venue/broadcast, push notifications, RSVP links, live score tick, catch-me-up, team flair) works unchanged for World Cup games.

### 4. Sunset — automatic

After 2026-07-19 (end of the last tournament day, local time), the same window check demotes the chip, reverts the default league to NBA, and reverts the fetch window to 7 days — with no redeploy. Re-featuring a future tournament (e.g. 2027 Women's World Cup) is an edit to the two `tournament` dates (plus league ID if a different competition).

### 5. Error handling

- Rest days / null events: already handled by existing `fetchSchedule` loop.
- TBD-team placeholder events (if TheSportsDB publishes them): existing `startTime` guard blocks scheduling a game without a kickoff time; `strHomeTeam`/`strAwayTeam` default to `'TBD'` in `normalizeTsdEvent`.
- Unknown `intRound`: stage pill silently omitted (fallback path above).

### 6. Verification & deploy

UAT against live data (fixtures are real right now):

1. Open sports picker → World Cup chip is first and pre-selected.
2. Today's games (Mexico vs England, Portugal vs Spain) render with "Round of 16" pill.
3. Schedule France vs Morocco (Quarterfinal, July 9) → scheduled watchparty is created, `watchpartyScheduled` push fires, RSVP link renders the game.
4. Non-tournament league (NBA) still loads and schedules normally.

Deploy: `bash scripts/deploy.sh <short-tag>` (auto CACHE bump) → live on iPhone PWA instantly. **No iOS binary change; Build 104 / App Review untouched.**

## Out of scope

- Bracket visualization and World Cup pick'em integration (declined — timeline risk with 13 days left).
- Scheduling semifinal/final before TheSportsDB publishes those events (data does not exist upstream).
- Any Cloud Functions / backend changes.
