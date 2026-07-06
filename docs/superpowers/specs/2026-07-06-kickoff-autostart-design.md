# Kickoff Auto-Start Timers — Design Spec

**Date:** 2026-07-06
**Status:** Approved (design conversation 2026-07-06)
**Context:** World Cup watch parties shipped earlier today (`couch-v48.2-worldcup`, spec `2026-07-06-world-cup-watch-parties-design.md`). First real party is Morocco–France (QF, Jul 9 4:00 PM) — this feature must apply to it retroactively.

## Goal

For **game watchparties only**, every participant's timer starts automatically at kickoff (`wp.startAt`) — no "▶ Start my timer" tap. A participant can mark **"I'll be late"**, which keeps today's manual behavior for them alone: their clock starts when they arrive and tap Start, and the family sees a "Running late" chip.

Decisions locked with user:
- **Scope: games only** (`wp.mode === 'game' || wp.sportEvent` — the existing Game Mode idiom at `js/app.js:13303`). Movie/series watchparties keep the manual tap; people press play at different moments and the tap is the sync.
- **Late = own clock from arrival** (not status-only). Late participants' reactions anchor to their own viewing position; composes with the existing Wait Up/DVR machinery if they're behind the broadcast.
- **Existing watchparties are covered automatically** — the anchor is derived at render time, so no data migration and no re-creating the Morocco–France party.

## Approach (chosen from 3)

**Derived anchor — no writes at kickoff.** Extend the existing `effectiveStartFor` cascade rather than stamping `startedAt` via a Cloud Function (rejected: Functions deploy, opt-out races) or client-side self-stamp on open (rejected: stale chips for family members who haven't opened the app). Derived state is the codebase's existing idiom — the 60-second on-time grace (`ONTIME_GRACE_MS`, `js/app.js:3218`) is the same idea, narrower.

## Data model

One new participant field, self-written (same path pattern as `startedAt`, no Firestore rules change):

- `participants.<memberId>.late: true` — set/cleared by a new `toggleRunningLate(wpId)` via `updateDoc` on `watchpartyRef(wpId)` with `writeAttribution()`, mirroring `startMyWatchpartyTimer` (`js/app.js:14576-14585`). Absent/falsy = on time.

No new watchparty-level fields. No Cloud Function changes. No Firestore rules changes (participant map self-writes are already allowed — `startedAt` uses the identical path shape).

## Anchor logic

`effectiveStartFor(participant, wp)` (`js/app.js:3225`) gains one case, inserted **between** the on-time-grace case and the `startedAt` fallback:

```js
// Kickoff auto-start (2026-07-06): game watchparties are a shared broadcast
// clock — once kickoff passes, everyone who's in and not marked late anchors
// to startAt automatically, no manual timer tap. Late participants fall
// through to the startedAt fallback (their clock starts when they arrive).
if (wp && (wp.mode === 'game' || wp.sportEvent)
    && typeof wp.startAt === 'number' && Date.now() >= wp.startAt
    && !participant.late) {
  return wp.startAt;
}
```

Cascade priority after the change:
1. Explicit `effectiveStartAt` override (unchanged)
2. On-time grace inference — joined within 60s of startAt (unchanged; applies to all wp types)
3. **NEW: game-mode kickoff auto-start — past kickoff, not late**
4. `startedAt` fallback — manual tap (unchanged; now the late-participant path for games, and the normal path for movies)
5. null — timer not running

Pre-kickoff, case 3 does not fire (`Date.now() < startAt`) → games behave as today in the lobby (timer shows not-started). The check is time-dependent by design; `computeElapsed` callers already re-evaluate on render ticks.

Note on case-2 interaction: where both cases apply (game wp, on-time joiner, past kickoff) they return the same answer (`wp.startAt`), so their relative order is irrelevant — case 2 is kept first untouched to avoid disturbing movie-wp behavior, which only case 2 serves.

## UI predicate

New helper next to `effectiveStartFor`:

```js
// True when this participant's timer is running for this wp — replaces raw
// `mine.startedAt` gates so game-mode kickoff auto-start counts as running.
function timerRunning(participant, wp) {
  return effectiveStartFor(participant, wp) != null;
}
```

Swap the raw `mine.startedAt` / `p.startedAt` gates at these sites (each verified current; line numbers as of `couch-v48.2-worldcup`):

| Site | Today | After |
|---|---|---|
| `js/app.js:13141` timer display | `mine && mine.startedAt && !isReplay` | `mine && timerRunning(mine, wp) && !isReplay` |
| `js/app.js:13293` live footer branch | `!mine.startedAt` → Start button | `!timerRunning(mine, wp)` → Start button (only late/movie participants ever hit it post-kickoff) |
| `js/app.js:13807` reaction gate | `if (!mine \|\| !mine.startedAt) { alert('Start your timer first.') }` | `if (!mine \|\| !timerRunning(mine, wp))` |
| `js/app.js:13846` reaction submit guard | `if (!mine \|\| !mine.startedAt) return;` | `timerRunning` |
| `js/app.js:13524` + `js/app.js:5444` participant chips | `!p.startedAt` → "Joined" | `!timerRunning(p, wp)` → "Joined", except `p.late && !p.startedAt` past kickoff → "Running late" |
| `js/app.js:12749` | `mine && mine.startedAt` | `timerRunning(mine, wp)` |
| `js/app.js:14267`, `js/app.js:14557` "already watching" lists | `p.startedAt` | `timerRunning(p, wp)` |

Any `startedAt` read NOT in this table (e.g. `js/app.js:13365` late-joiner banner keying off `wp.startedAt` — a watchparty-level field, different thing) is out of scope; the implementer greps and confirms rather than blanket-replacing.

## Lobby & live UI (game watchparties only)

- **Lobby copy** (`js/app.js:13217`): for game wps replace "When you actually hit play, tap \"Start my timer\"…" with "Your timer starts automatically at kickoff. Can't make the start? Tap **I'll be late**." Movie wps keep the current copy.
- **Lobby footer** (`js/app.js:13283-13289` prelaunch branch): for game wps add a third button — "⏱ I'll be late" / (when set) "⏱ Marked late — tap to undo" — calling `toggleRunningLate(wp.id)`. Sits alongside Leave / Cancel.
- **Post-kickoff, late participant:** existing "▶ Start my timer" button remains (their path unchanged). On tap, `startedAt` is written and `late` stays set (historical record; chip logic prefers `startedAt` once present).
- **Chips:** `p.late && !p.startedAt` past kickoff renders "Running late" (distinct label, existing chip style classes); once they tap Start, normal watching chip.

## Error handling / edge cases

- **Pre-kickoff:** no behavior change anywhere (case 3 gated on `Date.now() >= startAt`).
- **Movie watchparties:** zero change (case 3 gated on game mode).
- **Pause:** `computeElapsed`'s `pausedOffset` handling composes unchanged — anchor selection and pause accounting are independent.
- **Replay mode:** the `!isReplay` guard at the timer display is preserved verbatim.
- **`late` toggled after kickoff:** allowed; anchor recomputes on next render (marking late post-kickoff with no `startedAt` reverts you to not-running until you tap Start — correct for "I stepped out, actually restart me when I'm back" and harmless otherwise).
- **Existing parties (Morocco–France):** covered automatically at kickoff; no migration.

## Testing

New `scripts/smoke-kickoff-autostart.cjs` (house mirror+sentinel convention), wired into `package.json` `smoke` chain:
- Mirror of the extended `effectiveStartFor` + `timerRunning`.
- Scenarios: cascade priority order (override > grace > auto > startedAt); auto fires for game wp past kickoff; auto does NOT fire pre-kickoff / for movie wp / for `late` participant; late participant with `startedAt` runs on own clock; null when nothing applies.
- Source sentinels: extended cascade present in `js/app.js` (`&& !participant.late`), `toggleRunningLate` defined, "Running late" chip string present, lobby copy string present.

Verification beyond smoke: deploy, then Chrome UAT on the live Morocco–France party — lobby shows new copy + "I'll be late" toggle; toggle round-trips to Firestore; (kickoff behavior itself verified by temporarily creating a game watchparty for an already-started/imminent game if one exists that evening, else by the smoke mirror only — kickoff for the real party is Jul 9).

## Out of scope

- Movie/series auto-start (declined).
- Any Cloud Function or Firestore rules change.
- Push notification changes (existing `watchpartyStarting` covers kickoff).
- Wait Up/DVR changes.
