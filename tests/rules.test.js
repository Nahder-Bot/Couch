/**
 * Firestore Rules Unit Tests — Phase 5 Auth + Groups
 *
 * Runs against the Firestore emulator (started by `firebase emulators:exec`).
 * Covers all 14 critical scenarios from 05-04-PLAN.md Task 2.
 *
 * Usage:
 *   cd tests && npm install && npm test
 */

'use strict';

const fs = require('fs');
const path = require('path');
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} = require('@firebase/rules-unit-testing');

const firebaseModule = require('firebase/compat/app');
require('firebase/compat/firestore');
const firebase = firebaseModule.default || firebaseModule;

const PROJECT_ID = 'queuenight-84044';
const RULES_FILE = path.resolve(__dirname, '..', 'firestore.rules');

const UID_OWNER = 'UID_OWNER';
const UID_MEMBER = 'UID_MEMBER';
const UID_STRANGER = 'UID_STRANGER';

let testEnv;
let failed = 0;
let passed = 0;

// ---------- tiny test harness (so we don't need mocha/jest) ----------
async function it(name, fn) {
  try {
    await fn();
    console.log(`  \u2713 ${name}`);
    passed++;
  } catch (err) {
    console.error(`  \u2717 ${name}`);
    console.error(`      ${err.message}`);
    failed++;
  }
}
async function describe(name, fn) {
  console.log(`\n${name}`);
  await fn();
}


async function seed() {
  // Use the "security-rules-bypass" context to seed data without triggering rules.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const now = Date.now();

    await db.doc('settings/auth').set({
      graceUntil: now + 1e9,
      mode: 'grace',
      bootstrappedAt: now,
    });

    await db.doc('families/fam1').set({
      ownerUid: UID_OWNER,
      createdAt: now,
    });

    await db.doc('families/fam1/members/m_UID_OWNER').set({
      uid: UID_OWNER,
      name: 'Owner',
      isParent: true,
    });
    await db.doc('families/fam1/members/m_UID_MEMBER').set({
      uid: UID_MEMBER,
      name: 'Member',
    });
    await db.doc('families/fam1/members/m_kid_sub').set({
      managedBy: UID_OWNER,
      name: 'Kid',
    });

    await db.doc(`users/${UID_OWNER}/groups/fam1`).set({
      familyCode: 'fam1',
      memberId: 'm_UID_OWNER',
      joinedAt: now,
    });
    await db.doc(`users/${UID_MEMBER}/groups/fam1`).set({
      familyCode: 'fam1',
      memberId: 'm_UID_MEMBER',
      joinedAt: now,
    });

    // Pre-seed a vetoHistory doc that a member later tries to delete.
    await db.doc('families/fam1/vetoHistory/v_legacy').set({
      memberId: 'm_UID_MEMBER',
      memberName: 'Member',
      titleId: 't_1',
      createdAt: now,
    });

    // Phase 24 — seed a watchparty doc owned by UID_OWNER (host).
    // Used by the Phase 24 wp rules-tests to assert host-can / non-host-cannot.
    // Per REVIEWS M2: the watchparties rule allows attributedWrite() for any
    // family member — we verify whether this lets non-hosts spoof currentTimeMs.
    await db.doc('families/fam1/watchparties/wp_phase24_test').set({
      id: 'wp_phase24_test',
      titleId: 't_1',
      titleName: 'Test Title',
      titlePoster: '',
      hostId: 'm_UID_OWNER',
      hostName: 'Owner',
      hostUid: UID_OWNER,
      startAt: now,
      createdAt: now,
      status: 'active',
      participants: { 'm_UID_OWNER': { name: 'Owner', joinedAt: now, rsvpStatus: 'in' } },
      reactions: [],
      videoUrl: null,
      videoSource: null,
    });

    // Phase 27 seed — wp with guests[] + rsvpClosed=false for guest-RSVP rule tests.
    // Used by the Phase 27 Guest RSVP rules describe block to assert that anon
    // clients cannot write wp.guests / wp.rsvpClosed / wp.guestCount directly
    // (admin-SDK CFs bypass rules — see firestore.rules /watchparties/{wpId}
    // Phase 27 comment block; tests here verify the existing attributedWrite()
    // floor still denies anon mutations of the new Phase 27 fields).
    await db.doc('families/fam1/watchparties/wp_phase27_test').set({
      hostId: 'UID_OWNER',
      hostUid: 'UID_OWNER',
      hostName: 'Test Host',
      titleId: 't1',
      titleName: 'Test Title',
      startAt: now + 60 * 60 * 1000,
      state: 'scheduled',
      status: 'scheduled',
      participants: {},
      guests: [],
      guestCount: 0,
      rsvpClosed: false,
    });

    // Phase 30 seed — top-level /watchparties/{wpId} with memberUids for cross-family rule tests.
    // Used by the Phase 30 Couch Groups rules describe block to assert:
    //   GROUP-30-07: stranger (NOT in memberUids) read denied
    //   GROUP-30-07: member (IN memberUids) read allowed
    //   GROUP-30-06: non-host cannot mutate wp.memberUids (Path B denylist)
    //   GROUP-30-06: non-host cannot mutate wp.families (Path B denylist)
    await db.doc('watchparties/wp_phase30_test').set({
      hostId: 'UID_OWNER',
      hostUid: 'UID_OWNER',
      hostName: 'Test Host',
      hostFamilyCode: 'fam1',
      families: ['fam1'],
      memberUids: ['UID_OWNER', 'UID_MEMBER'],
      crossFamilyMembers: [],
      startAt: now,
      status: 'active',
      participants: { m1: { name: 'Test Host' } },
      reactions: [],
      guests: [],
    });

    // Phase 16 seed — top-level /watchpartySeries/{seriesId} for rules tests.
    // Used by the Phase 16 watchpartySeries rules describe block to assert
    // create/read/update/delete branches (CAL-16-02). UID_OWNER is creator,
    // UID_MEMBER is a fellow series member, UID_STRANGER has no relationship.
    await db.doc('watchpartySeries/series_phase16_test').set({
      familyCode: 'fam1',
      createdBy: 'm_UID_OWNER',
      createdByUid: UID_OWNER,
      createdAt: now,
      titleType: 'tv',
      titleId: 'tmdb_test',
      titleName: 'American Idol',
      daysOfWeek: [1],
      timeOfDay: '20:00',
      timezone: 'America/Los_Angeles',
      memberUids: [UID_OWNER, UID_MEMBER],
      status: 'active',
      nextFireAt: now + 3600 * 1000,
      actingUid: UID_OWNER,
      memberId: 'm_UID_OWNER',
      memberName: 'Owner'
    });
  });
}

async function flipGraceOff() {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().doc('settings/auth').set({
      graceUntil: Date.now() - 1000,
      mode: 'post-grace',
    }, { merge: true });
  });
}

async function flipGraceOn() {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().doc('settings/auth').set({
      graceUntil: Date.now() + 1e9,
      mode: 'grace',
    }, { merge: true });
  });
}


async function run() {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: fs.readFileSync(RULES_FILE, 'utf8'),
      host: 'localhost',
      port: 8080,
    },
  });

  await seed();

  const owner = testEnv.authenticatedContext(UID_OWNER).firestore();
  const member = testEnv.authenticatedContext(UID_MEMBER).firestore();
  const stranger = testEnv.authenticatedContext(UID_STRANGER).firestore();
  const anon = testEnv.unauthenticatedContext().firestore();

  await describe('Session writes', async () => {
    await it('#1 authed member writes session with actingUid == self → ALLOWED', async () => {
      // Phase 15.1 / SEC-15-1-02: validAttribution() now requires memberId is
      // string + matches '^m_[A-Za-z0-9_-]+$'. Production writeAttribution()
      // always stamps memberId — see js/utils.js:92. The earlier minimal
      // payload omitted it; backfill to match the live writer contract.
      await assertSucceeds(
        member.doc('families/fam1/sessions/2026-04-20').set({
          actingUid: UID_MEMBER,
          memberId: 'm_UID_MEMBER',
          memberName: 'Member',
          votes: { 't_1': 1 },
          updatedAt: Date.now(),
        })
      );
    });

    await it('#2 authed parent writes session with managedMemberId == kid_sub → ALLOWED', async () => {
      // Phase 15.1 / SEC-15-1-02: managedMemberId now also requires the
      // anchored regex; memberId is still required as the actor surface.
      await assertSucceeds(
        owner.doc('families/fam1/sessions/2026-04-21').set({
          actingUid: UID_OWNER,
          managedMemberId: 'm_kid_sub',
          memberId: 'm_UID_OWNER',
          memberName: 'Owner',
          votes: { 't_1': 1 },
          updatedAt: Date.now(),
        })
      );
    });

    await it('#3 non-member authed uid writes session → DENIED', async () => {
      await assertFails(
        stranger.doc('families/fam1/sessions/2026-04-22').set({
          actingUid: UID_STRANGER,
          votes: { 't_1': 1 },
        })
      );
    });

    await it('#4 legacy {memberId} write during grace → ALLOWED', async () => {
      await assertSucceeds(
        member.doc('families/fam1/sessions/2026-04-23').set({
          memberId: 'm_UID_MEMBER',
          memberName: 'Member',
          votes: { 't_1': 1 },
        })
      );
    });

    await it('#5 same legacy write after grace expires → DENIED', async () => {
      await flipGraceOff();
      try {
        await assertFails(
          member.doc('families/fam1/sessions/2026-04-24').set({
            memberId: 'm_UID_MEMBER',
            memberName: 'Member',
            votes: { 't_1': 1 },
          })
        );
      } finally {
        await flipGraceOn();
      }
    });
  });

  await describe('Anonymous + CF-only collections', async () => {
    await it('#6 unauthenticated write to family subcollection → DENIED', async () => {
      await assertFails(
        anon.doc('families/fam1/sessions/anon_attempt').set({
          actingUid: 'nope',
          votes: {},
        })
      );
    });

    await it('#7 client read of claimTokens → DENIED', async () => {
      await assertFails(
        owner.doc('families/fam1/claimTokens/xyz').get()
      );
    });

    await it('#8 client UPDATE on /families/fam1 (attempt passwordHash write) → DENIED', async () => {
      await assertFails(
        owner.doc('families/fam1').update({ passwordHash: 'cannot-set-from-client' })
      );
    });
  });

  await describe('Family-doc client CREATE', async () => {
    await it('#9 authed user creates new /families/fam2 with ownerUid == self → ALLOWED', async () => {
      await assertSucceeds(
        member.doc('families/fam2').set({
          ownerUid: UID_MEMBER,
          createdAt: Date.now(),
        })
      );
    });

    await it('#10 authed user creates /families/fam3 with DIFFERENT ownerUid → DENIED', async () => {
      await assertFails(
        stranger.doc('families/fam3').set({
          ownerUid: UID_OWNER,
          createdAt: Date.now(),
        })
      );
    });
  });

  await describe('Member-doc client CREATE branches', async () => {
    await it('#11 Branch B — UID_OWNER creates sub-profile (managedBy: self, no uid) → ALLOWED', async () => {
      await assertSucceeds(
        owner.doc('families/fam1/members/m_new_sub').set({
          managedBy: UID_OWNER,
          name: 'Ella',
        })
      );
    });

    await it('#12 Branch B negative — UID_MEMBER creates sub with managedBy: UID_OWNER → DENIED', async () => {
      await assertFails(
        member.doc('families/fam1/members/m_forged_sub').set({
          managedBy: UID_OWNER,
          name: 'Forged',
        })
      );
    });

    await it('#13 Branch C — UID_MEMBER creates /fam1/members/m_self_extra with uid: self (existing member) → ALLOWED', async () => {
      await assertSucceeds(
        member.doc('families/fam1/members/m_self_extra').set({
          uid: UID_MEMBER,
          name: 'Member Second Device',
        })
      );
    });

    await it('#14 Branch C negative — UID_STRANGER (not a member) creates member in fam1 → DENIED', async () => {
      await assertFails(
        stranger.doc('families/fam1/members/m_stranger').set({
          uid: UID_STRANGER,
          name: 'Stranger',
        })
      );
    });
  });

  await describe('Family doc — picker-only update', async () => {
    await it('#15 authed member updates ONLY picker field → ALLOWED', async () => {
      await assertSucceeds(
        member.doc('families/fam1').set(
          { picker: { queue: ['m_UID_OWNER', 'm_UID_MEMBER'], currentMemberId: 'm_UID_OWNER', enabled: true, updatedAt: Date.now() } },
          { merge: true }
        )
      );
    });

    await it('#16 authed member updates picker + another field → DENIED', async () => {
      await assertFails(
        member.doc('families/fam1').set(
          { picker: { enabled: false }, mode: 'crew' },
          { merge: true }
        )
      );
    });

    await it('#17 authed member tries to change ownerUid → DENIED', async () => {
      await assertFails(
        member.doc('families/fam1').set(
          { ownerUid: UID_MEMBER },
          { merge: true }
        )
      );
    });

    await it('#18 non-member stranger updates picker → DENIED', async () => {
      await assertFails(
        stranger.doc('families/fam1').set(
          { picker: { enabled: true } },
          { merge: true }
        )
      );
    });
  });

  // Phase 14 / DECI-14-06 (D-06) — couchSeating write branch.
  // Three tests cover: (a) happy path with attribution, (b) missing actingUid blocked,
  // (c) extra fields outside the allowlist blocked.
  await describe('Family doc — couchSeating update (D-06)', async () => {
    await it('#19 authed member writes couchSeating + attribution → ALLOWED', async () => {
      await assertSucceeds(
        member.doc('families/fam1').set(
          {
            couchSeating: { 'm_UID_MEMBER': 0, 'm_UID_OWNER': 1 },
            actingUid: UID_MEMBER,
            memberId: 'm_UID_MEMBER',
            memberName: 'Member',
          },
          { merge: true }
        )
      );
    });

    await it('#20 couchSeating write with NEITHER actingUid NOR memberId → DENIED', async () => {
      // Both attribution paths must fail:
      //   - validAttribution() needs actingUid == request.auth.uid (absent here).
      //   - legacyGraceWrite() needs memberId is string (also absent here).
      // Note: a memberId-only legacy write WOULD succeed during grace by design
      // (firestore.rules:70-74 legacyGraceWrite()) — that's the documented dual-write
      // ramp covering pre-auth clients. Here we omit both to verify the floor.
      //
      // Test isolation: test #19 above stamped attribution fields on fam1, so
      // request.resource.data.memberId would be inherited unless we explicitly
      // clear them. We do that via withSecurityRulesDisabled before the assertion.
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await ctx.firestore().doc('families/fam1').set({
          ownerUid: UID_OWNER,
          createdAt: Date.now(),
          // No actingUid / memberId / memberName / couchSeating — fresh slate for #20.
        });
      });
      await assertFails(
        member.doc('families/fam1').set(
          { couchSeating: { 'm_UID_MEMBER': 0 } },
          { merge: true }
        )
      );
    });

    await it('#21 couchSeating + a non-allowlisted field (mode) → DENIED', async () => {
      await assertFails(
        member.doc('families/fam1').set(
          {
            couchSeating: { 'm_UID_MEMBER': 0 },
            actingUid: UID_MEMBER,
            memberId: 'm_UID_MEMBER',
            memberName: 'Member',
            mode: 'crew',  // ← NOT in allowlist; should fail
          },
          { merge: true }
        )
      );
    });

    await it('#22 stranger writes couchSeating with their actingUid → DENIED', async () => {
      await assertFails(
        stranger.doc('families/fam1').set(
          {
            couchSeating: { 'm_UID_STRANGER': 0 },
            actingUid: UID_STRANGER,
            memberId: 'm_UID_STRANGER',
            memberName: 'Stranger',
          },
          { merge: true }
        )
      );
    });
  });

  // Phase 15 / D-02 (TRACK-15-01) — tupleNames family-doc write branch.
  // Mirrors the couchSeating block above: 4 tests covering happy path,
  // stranger denial, missing attribution, and non-allowlisted-field smuggling.
  await describe('Family doc — tupleNames update (Phase 15 / D-02 / TRACK-15-01)', async () => {
    await it('#23 authed member writes tupleNames + attribution → ALLOWED', async () => {
      // Phase 15.1 / SEC-15-1-03: actingTupleKey is now required by the
      // 5th-branch participant check. Production setTupleName stamps it
      // alongside the dotted-path tupleNames write (see js/app.js:8552).
      await assertSucceeds(
        member.doc('families/fam1').set(
          {
            tupleNames: {
              'm_UID_MEMBER,m_UID_OWNER': {
                name: 'Date night',
                setBy: 'm_UID_MEMBER',
                setAt: 1234567890,
              },
            },
            actingTupleKey: 'm_UID_MEMBER,m_UID_OWNER',
            actingUid: UID_MEMBER,
            memberId: 'm_UID_MEMBER',
            memberName: 'Member',
          },
          { merge: true }
        )
      );
    });
    await it('#24 stranger writes tupleNames → DENIED', async () => {
      await assertFails(
        stranger.doc('families/fam1').set(
          {
            tupleNames: {
              'm_X,m_Y': { name: 'Pwned', setBy: 'm_X', setAt: 0 },
            },
            actingUid: UID_STRANGER,
            memberId: 'm_X',
            memberName: 'Stranger',
          },
          { merge: true }
        )
      );
    });
    await it('#25 authed member writes tupleNames WITHOUT attribution (missing actingUid) post-grace → DENIED', async () => {
      // Reset fam1 so the actingUid stamped by test #19/#23 isn't preserved
      // by `merge: true` (same hygiene as test #20). Then flip grace OFF so
      // the 5th branch's validAttribution() check is what denies (not just
      // legacyGraceWrite accepting a memberId-only legacy write).
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await ctx.firestore().doc('families/fam1').set({
          ownerUid: UID_OWNER,
          createdAt: Date.now(),
        });
      });
      await flipGraceOff();
      try {
        await assertFails(
          member.doc('families/fam1').set(
            {
              tupleNames: {
                'm_UID_MEMBER,m_UID_OWNER': {
                  name: 'Sneaky',
                  setBy: 'm_UID_MEMBER',
                  setAt: 0,
                },
              },
              memberId: 'm_UID_MEMBER',
              memberName: 'Member',
              // actingUid intentionally omitted
            },
            { merge: true }
          )
        );
      } finally {
        await flipGraceOn();
      }
    });
    await it('#26 authed member writes tupleNames AND a non-allowlisted field (foo) → DENIED', async () => {
      await assertFails(
        member.doc('families/fam1').set(
          {
            tupleNames: {
              'm_UID_MEMBER,m_UID_OWNER': {
                name: 'OK',
                setBy: 'm_UID_MEMBER',
                setAt: 0,
              },
            },
            foo: 'bar',
            actingUid: UID_MEMBER,
            memberId: 'm_UID_MEMBER',
            memberName: 'Member',
          },
          { merge: true }
        )
      );
    });
  });

  // Phase 15 / REVIEW HIGH-1 — title-doc isolation matrix for the 3 new sensitive
  // fields (tupleProgress, mutedShows, liveReleaseFiredFor). Verifies the Task 1.5
  // tightening ships per-member field-level isolation: actor's memberId must
  // appear in each touched tupleKey; mutedShows inner key must equal actor's
  // memberId; liveReleaseFiredFor is CF-only (admin SDK bypass) and DENIED for
  // any client write. Test #32 anchors no-regression on Phase 1-14 paths.
  await describe('Title doc — Phase 15 sensitive fields (REVIEW HIGH-1 isolation matrix)', async () => {
    await it('#27 authed member writes titles/{id}.tupleProgress[tk] WHERE tk INCLUDES them → ALLOWED', async () => {
      // Per the Plan 15-01 deviation note in firestore.rules: writeTupleProgress
      // MUST stamp `actingTupleKey: <the tupleKey being written>` so the rule can
      // validate (a) the diff hasOnly that key AND (b) the key contains the actor.
      await assertSucceeds(
        member.doc('families/fam1/titles/t1').set(
          {
            tupleProgress: {
              'm_UID_MEMBER,m_UID_OWNER': {
                season: 2,
                episode: 3,
                updatedAt: 1234567890,
                source: 'watchparty',
              },
            },
            actingTupleKey: 'm_UID_MEMBER,m_UID_OWNER',
            actingUid: UID_MEMBER,
            memberId: 'm_UID_MEMBER',
            memberName: 'Member',
          },
          { merge: true }
        )
      );
    });
    await it('#28 authed member writes titles/{id}.mutedShows[memberId=self] → ALLOWED', async () => {
      await assertSucceeds(
        member.doc('families/fam1/titles/t1').set(
          {
            mutedShows: { 'm_UID_MEMBER': true },
            actingUid: UID_MEMBER,
            memberId: 'm_UID_MEMBER',
            memberName: 'Member',
          },
          { merge: true }
        )
      );
    });
    await it('#29 authed member writes titles/{id}.tupleProgress[tk] WHERE tk does NOT include them → DENIED (HIGH-1)', async () => {
      // Member echoes actingTupleKey honestly but the key excludes their memberId
      // — the regex check `(^|.*,)m_UID_MEMBER(,.*|$)` fails on 'm_UID_OWNER,m_UID_OTHER'.
      await assertFails(
        member.doc('families/fam1/titles/t1').set(
          {
            tupleProgress: {
              'm_UID_OWNER,m_UID_OTHER': {
                season: 9,
                episode: 9,
                updatedAt: 1234567890,
                source: 'manual',
              },
            },
            actingTupleKey: 'm_UID_OWNER,m_UID_OTHER',
            actingUid: UID_MEMBER,
            memberId: 'm_UID_MEMBER',
            memberName: 'Member',
          },
          { merge: true }
        )
      );
    });
    await it('#30 authed member writes titles/{id}.mutedShows[someone-else] → DENIED (HIGH-1)', async () => {
      await assertFails(
        member.doc('families/fam1/titles/t1').set(
          {
            mutedShows: { 'm_UID_OWNER': true },
            actingUid: UID_MEMBER,
            memberId: 'm_UID_MEMBER',
            memberName: 'Member',
          },
          { merge: true }
        )
      );
    });
    await it('#31 authed member writes titles/{id}.liveReleaseFiredFor (CLIENT) → DENIED (HIGH-1; CF-only field)', async () => {
      await assertFails(
        member.doc('families/fam1/titles/t1').set(
          {
            liveReleaseFiredFor: { 's2e3': 1234567890 },
            actingUid: UID_MEMBER,
            memberId: 'm_UID_MEMBER',
            memberName: 'Member',
          },
          { merge: true }
        )
      );
    });
    await it('#32 authed member writes titles/{id} non-Phase-15 fields (queues / ratings) → ALLOWED (no regression)', async () => {
      await assertSucceeds(
        member.doc('families/fam1/titles/t1').set(
          {
            queues: { 'm_UID_MEMBER': { tier: 1, addedAt: 0 } },
            actingUid: UID_MEMBER,
            memberId: 'm_UID_MEMBER',
            memberName: 'Member',
          },
          { merge: true }
        )
      );
    });
  });

  // === Phase 15.1 — Security Hardening tests #33-#38 ===
  // #33-#34: coWatchPromptDeclined participant check (SEC-15-1-03)
  // #35:     memberId regex injection defang (SEC-15-1-02)
  // #36-#38: per-member progress isolation (SEC-15-1-01)
  await describe('Phase 15.1 — Security Hardening (SEC-15-1-* isolation)', async () => {
    await it('#33 authed member writes own coWatchPromptDeclined tuple → ALLOWED', async () => {
      // SEC-15-1-03: actingTupleKey echo passes — actor is in the tuple.
      await assertSucceeds(
        member.doc('families/fam1').set(
          {
            coWatchPromptDeclined: { 'm_UID_MEMBER,m_UID_OWNER': 1234567890 },
            actingTupleKey: 'm_UID_MEMBER,m_UID_OWNER',
            actingUid: UID_MEMBER,
            memberId: 'm_UID_MEMBER',
            memberName: 'Member',
          },
          { merge: true }
        )
      );
    });
    await it('#34 authed member writes coWatchPromptDeclined for tuple they are NOT in → DENIED (SEC-15-1-03)', async () => {
      // Member echoes actingTupleKey honestly but the key excludes their memberId
      // — the regex check '(^|.*,)m_UID_MEMBER(,.*|$)' fails on 'm_UID_OUTSIDER,m_UID_OTHER'.
      await assertFails(
        member.doc('families/fam1').set(
          {
            coWatchPromptDeclined: { 'm_UID_OUTSIDER,m_UID_OTHER': 1234567890 },
            actingTupleKey: 'm_UID_OUTSIDER,m_UID_OTHER',
            actingUid: UID_MEMBER,
            memberId: 'm_UID_MEMBER',
            memberName: 'Member',
          },
          { merge: true }
        )
      );
    });
    await it("#35 forged memberId='.*' writing tupleProgress → DENIED (SEC-15-1-02 anchor)", async () => {
      // The validAttribution() anchor rejects '.*' because '.' and '*' are not
      // in the allowed character class [A-Za-z0-9_-].
      await assertFails(
        member.doc('families/fam1/titles/t1').set(
          {
            tupleProgress: {
              'm_UID_MEMBER,m_UID_OWNER': {
                season: 2,
                episode: 3,
                updatedAt: 1234567890,
                source: 'manual',
              },
            },
            actingTupleKey: 'm_UID_MEMBER,m_UID_OWNER',
            actingUid: UID_MEMBER,
            memberId: '.*',
            memberName: 'Member',
          },
          { merge: true }
        )
      );
    });
    await it('#36 authed member writes own progress dotted-path → ALLOWED (SEC-15-1-01)', async () => {
      // Reset titles/t1 so progress writes start clean (mutedShows test
      // #28 may have stamped progress merges via merge: true).
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await ctx.firestore().doc('families/fam1/titles/t1').set({
          createdAt: Date.now(),
        });
      });
      await assertSucceeds(
        member.doc('families/fam1/titles/t1').set(
          {
            progress: { 'm_UID_MEMBER': { season: 1, episode: 1, updatedAt: 1234567890 } },
            actingUid: UID_MEMBER,
            memberId: 'm_UID_MEMBER',
            memberName: 'Member',
          },
          { merge: true }
        )
      );
    });
    await it('#37 authed member writes someone-else progress → DENIED (SEC-15-1-01)', async () => {
      // The 4th sub-rule's hasOnly([memberId]) check rejects writes
      // touching a progress inner key that is not the actor's memberId.
      await assertFails(
        member.doc('families/fam1/titles/t1').set(
          {
            progress: { 'm_UID_OWNER': { season: 9, episode: 9, updatedAt: 1234567890 } },
            actingUid: UID_MEMBER,
            memberId: 'm_UID_MEMBER',
            memberName: 'Member',
          },
          { merge: true }
        )
      );
    });
    await it('#38 authed member writes non-progress field → ALLOWED (SEC-15-1-01 no regression)', async () => {
      // Confirm the 4th sub-rule short-circuits when progress is not in the
      // diff. Tests baseline writes still work (queues field is permissive).
      await assertSucceeds(
        member.doc('families/fam1/titles/t1').set(
          {
            queues: { 'm_UID_MEMBER': { tier: 1, addedAt: 0 } },
            actingUid: UID_MEMBER,
            memberId: 'm_UID_MEMBER',
            memberName: 'Member',
          },
          { merge: true }
        )
      );
    });
    await it("#39 forged managedMemberId='.*' on proxy-acted write → DENIED (SEC-15-1-02 anchor)", async () => {
      // The validAttribution() anchor applies to managedMemberId too. Attempts
      // to forge a regex meta in the proxy path must be rejected before the
      // managedBy get() lookup runs. Mirrors test #35 but for the proxy path.
      // Reset titles/t1 so any progress carryover from #36/#37 doesn't change
      // which sub-rule fires first (mirrors the pattern at test #36).
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await ctx.firestore().doc('families/fam1/titles/t1').set({
          createdAt: Date.now(),
        });
      });
      const owner = testEnv.authenticatedContext(UID_OWNER).firestore();
      await assertFails(
        owner.doc('families/fam1/titles/t1').set(
          {
            progress: { 'm_UID_OWNER': { season: 1, episode: 1, updatedAt: 1234567890 } },
            actingUid: UID_OWNER,
            memberId: 'm_UID_OWNER',
            managedMemberId: '.*',
            memberName: 'Owner',
          },
          { merge: true }
        )
      );
    });
    await it('#40 authed member writes tupleNames for tuple they are NOT in → DENIED (SEC-15-1-03)', async () => {
      // Member echoes actingTupleKey honestly but the key excludes their memberId
      // — the regex check '(^|.*,)m_UID_MEMBER(,.*|$)' fails on 'm_UID_OUTSIDER,m_UID_OTHER'.
      // Mirrors test #34 but for tupleNames instead of coWatchPromptDeclined.
      await assertFails(
        member.doc('families/fam1').set(
          {
            tupleNames: {
              'm_UID_OUTSIDER,m_UID_OTHER': {
                name: 'Pwned',
                setBy: 'm_UID_MEMBER',
                setAt: 1234567890,
              },
            },
            actingTupleKey: 'm_UID_OUTSIDER,m_UID_OTHER',
            actingUid: UID_MEMBER,
            memberId: 'm_UID_MEMBER',
            memberName: 'Member',
          },
          { merge: true }
        )
      );
    });
  });

  // === Phase 15.4 — Integration polish — couch-ping ephemeral collection ===
  // F-W-1 path A: families/{code}/couchPings/{pingId} is an ephemeral mailbox.
  // Tests #41 (happy-path create), #42 (senderId-spoof DENIED), #43 (regex injection DENIED).
  await describe('Phase 15.4 — couchPings ephemeral collection', async () => {
    await it('#41 authed member writes own couchPing → ALLOWED (F-W-1 / D-04)', async () => {
      // senderId == memberId == auth.uid (validAttribution passes).
      // recipientId is a valid m_-anchored memberId.
      await assertSucceeds(
        member.doc('families/fam1/couchPings/p_test_41').set({
          senderId: 'm_UID_MEMBER',
          senderName: 'Member',
          recipientId: 'm_UID_OWNER',
          createdAt: 1234567890,
          actingUid: UID_MEMBER,
          memberId: 'm_UID_MEMBER',
          memberName: 'Member',
        })
      );
    });
    await it('#42 authed member spoofs senderId != memberId → DENIED (F-W-1 / senderId == memberId clause)', async () => {
      // The senderId == memberId rule clause blocks Member A from writing a ping
      // claiming to be from Member B (which would surface as a fake "B wants you"
      // push to the recipient). Without this clause, attribution alone would only
      // verify memberId == auth.uid — it would not prevent senderId forgery.
      await assertFails(
        member.doc('families/fam1/couchPings/p_test_42').set({
          senderId: 'm_UID_OWNER',
          senderName: 'Owner',
          recipientId: 'm_UID_MEMBER',
          createdAt: 1234567890,
          actingUid: UID_MEMBER,
          memberId: 'm_UID_MEMBER',
          memberName: 'Member',
        })
      );
    });
    await it("#43 forged recipientId='.*' regex injection → DENIED (SEC-15-1-02 anchor extended)", async () => {
      // recipientId.matches('^m_[A-Za-z0-9_-]+$') rejects '.' and '*' because
      // they're not in the allowed character class. Mirrors test #35 which
      // covers the same anchor on memberId.
      await assertFails(
        member.doc('families/fam1/couchPings/p_test_43').set({
          senderId: 'm_UID_MEMBER',
          senderName: 'Member',
          recipientId: '.*',
          createdAt: 1234567890,
          actingUid: UID_MEMBER,
          memberId: 'm_UID_MEMBER',
          memberName: 'Member',
        })
      );
    });
  });

  // === Phase 24 — watchparty video fields (REVIEWS M2) ===
  // Verifies host-can / non-host-cannot for the new wp video fields:
  //   videoUrl, videoSource, currentTimeMs, currentTimeUpdatedAt,
  //   currentTimeSource, durationMs, isLiveStream
  // Per REVIEWS M2, the existing watchparties rule (firestore.rules:561-565)
  // allows attributedWrite() for any family member, which means non-hosts
  // technically CAN write currentTimeMs at the rules layer today. The client
  // gate `state.me.id === wp.hostId` (Plan 03 Task 3.4) is the only barrier.
  // These tests verify that gap and trigger the firestore.rules tightening
  // if test #wp3 fails.
  await describe('Phase 24 — watchparty video fields (REVIEWS M2)', async () => {
    const wpRef = (db) => db.doc('families/fam1/watchparties/wp_phase24_test');
    const att = (uid, mid) => ({
      actingUid: uid,
      memberId: mid,
      memberName: 'name',
      actingAt: Date.now(),
    });

    await it('#wp1 host updates wp.videoUrl + wp.videoSource → ALLOWED', async () => {
      await assertSucceeds(
        wpRef(owner).update({
          videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          videoSource: 'youtube',
          ...att(UID_OWNER, 'm_UID_OWNER'),
        })
      );
    });

    await it('#wp2 host updates wp.currentTimeMs + extended schema → ALLOWED', async () => {
      await assertSucceeds(
        wpRef(owner).update({
          currentTimeMs: 12345,
          currentTimeUpdatedAt: Date.now(),
          currentTimeSource: 'youtube',
          durationMs: 240000,
          isLiveStream: false,
          ...att(UID_OWNER, 'm_UID_OWNER'),
        })
      );
    });

    await it('#wp3 non-host member updates wp.currentTimeMs → REJECTED (REVIEWS M2)', async () => {
      // This is the threat — non-host trying to spoof position.
      // If the watchparties rule is too permissive (allow update: attributedWrite())
      // this assertion will FAIL today. That signal triggers the firestore.rules
      // tightening with a host-only branch for the host-only fields.
      await assertFails(
        wpRef(member).update({
          currentTimeMs: 999999,
          currentTimeUpdatedAt: Date.now(),
          ...att(UID_MEMBER, 'm_UID_MEMBER'),
        })
      );
    });

    await it('#wp4 non-host member updates wp.reactions → ALLOWED (member-write field)', async () => {
      // Confirms the tightening doesn't over-restrict. Reactions remain a
      // member-write — anyone in the family can post reactions to the wp.
      await assertSucceeds(
        wpRef(member).update({
          reactions: [{ emoji: 'tada', actingUid: UID_MEMBER, memberId: 'm_UID_MEMBER', actingAt: Date.now() }],
          ...att(UID_MEMBER, 'm_UID_MEMBER'),
        })
      );
    });

    await it('#wp5 stranger (not in family) updates wp.videoUrl → REJECTED', async () => {
      await assertFails(
        wpRef(stranger).update({
          videoUrl: 'https://malicious.example.com/video.mp4',
          videoSource: 'mp4',
          ...att(UID_STRANGER, 'm_UID_STRANGER'),
        })
      );
    });
  });

  // === Phase 27 — Guest RSVP rules ===
  // Verifies the existing rules deny anonymous mutation of any new Phase 27
  // field (wp.guests, wp.rsvpClosed, wp.guestCount) and that family members
  // can still read the wp doc including the new fields. Admin-SDK CFs
  // (rsvpSubmit, rsvpRevoke) bypass rules entirely — see firestore.rules
  // /watchparties/{wpId} Phase 27 comment block; these tests are the
  // anti-spoof floor that proves the bypass is the only write path.
  // Closes RSVP-27-05 (admin-SDK bypass works because rules deny anon
  // writes to new fields) and RSVP-27-06 (rules deny anon write to
  // wp.guests).
  await describe('Phase 27 Guest RSVP rules', async () => {
    await it('#27-01 anon client write to wp.guests → DENIED', async () => {
      await assertFails(
        anon.doc('families/fam1/watchparties/wp_phase27_test')
          .update({ guests: [{ guestId: 'fake-guest-id-aaaaaaaaaa', name: 'Hacker', response: 'yes' }] })
      );
    });

    await it('#27-02 anon client write to wp.rsvpClosed → DENIED', async () => {
      await assertFails(
        anon.doc('families/fam1/watchparties/wp_phase27_test')
          .update({ rsvpClosed: true })
      );
    });

    await it('#27-03 family member can read wp doc including guests array → ALLOWED', async () => {
      await assertSucceeds(
        member.doc('families/fam1/watchparties/wp_phase27_test').get()
      );
    });

    await it('#27-04 anon client write to wp.guestCount → DENIED', async () => {
      await assertFails(
        anon.doc('families/fam1/watchparties/wp_phase27_test')
          .update({ guestCount: 999 })
      );
    });
  });

  // === Phase 30 — Couch Groups rules ===
  // ACTIVE: 4 real assertions covering GROUP-30-06 (host-only fan-out via Path B
  // denylist for families/memberUids) + GROUP-30-07 (cross-family read denied
  // for users NOT in wp.memberUids). Tests exercise the new top-level
  // /watchparties/{wpId} block landed in Plan 30-02 Task 2.3.
  await describe('Phase 30 Couch Groups rules', async () => {
    // GROUP-30-07: stranger cannot read top-level wp (not in memberUids)
    await it('#30-01 stranger read top-level wp -> DENIED', async () => {
      await assertFails(stranger.doc('watchparties/wp_phase30_test').get());
    });

    // GROUP-30-07: member in memberUids can read
    await it('#30-02 member in memberUids reads top-level wp -> ALLOWED', async () => {
      await assertSucceeds(member.doc('watchparties/wp_phase30_test').get());
    });

    // GROUP-30-06: non-host cannot write wp.memberUids (Path B denylist blocks)
    await it('#30-03 non-host cannot write wp.memberUids -> DENIED', async () => {
      await assertFails(
        member.doc('watchparties/wp_phase30_test')
          .update({ memberUids: ['UID_OWNER', 'UID_MEMBER', 'UID_STRANGER'] })
      );
    });

    // GROUP-30-06: non-host cannot write wp.families (Path B denylist blocks)
    await it('#30-04 non-host cannot write wp.families -> DENIED', async () => {
      await assertFails(
        member.doc('watchparties/wp_phase30_test')
          .update({ families: ['fam1', 'fam2'] })
      );
    });

    // P03-T-30-07: non-host cannot spoof wp.crossFamilyMembers (Path B denylist blocks)
    await it('#30-05 non-host cannot write wp.crossFamilyMembers -> DENIED', async () => {
      await assertFails(
        member.doc('watchparties/wp_phase30_test')
          .update({ crossFamilyMembers: [{ memberId: 'spoof', name: 'Spoofed', familyCode: 'evil' }] })
      );
    });

    // === Phase 30 hotfix tests (CR-05 / CR-06) ===
    // After 2026-05-03 cross-cutting review, the top-level wp `allow update` rule
    // gained (1) inline attributedWrite-equivalent (actingUid echo + memberId regex
    // anchor) and (2) Path B converted from denylist → allowlist. These tests
    // verify both gates.

    // CR-05: non-host write that touches an allowlisted field but OMITS actingUid
    // is denied. Without the inline attribution echo, audit trail would be broken
    // for cross-family members joining via addFamilyToWp.
    await it('#30-06 non-host writes to wp.participants WITHOUT actingUid -> DENIED (CR-05)', async () => {
      await assertFails(
        member.doc('watchparties/wp_phase30_test').update({
          participants: { 'm_UID_MEMBER': { name: 'Member', joinedAt: Date.now(), rsvpStatus: 'in' } },
          // actingUid intentionally omitted — CR-05 requires it on every write
          memberId: 'm_UID_MEMBER',
          memberName: 'Member',
        })
      );
    });

    // CR-06: non-host writes to titleName were previously ALLOWED by the old
    // denylist (titleName wasn't on it). After the allowlist conversion,
    // titleName is host-only — a guest-family member can no longer rename
    // the watchparty.
    await it('#30-07 non-host writes to wp.titleName -> DENIED (CR-06 allowlist)', async () => {
      await assertFails(
        member.doc('watchparties/wp_phase30_test').update({
          titleName: 'Pwned Title',
          actingUid: UID_MEMBER,
          memberId: 'm_UID_MEMBER',
          memberName: 'Member',
        })
      );
    });

    // CR-06 regression guard: legitimate non-host write of an allowlisted field
    // (reactions) WITH valid attribution still works. This anchors that the
    // hotfix didn't over-restrict the legitimate cross-family interaction
    // surface — reactions are explicitly in the safe-fields allowlist.
    await it('#30-08 non-host writes to wp.reactions WITH valid actingUid+memberId -> ALLOWED (CR-06 regression guard)', async () => {
      await assertSucceeds(
        member.doc('watchparties/wp_phase30_test').update({
          reactions: [{ emoji: 'fire', actingUid: UID_MEMBER, memberId: 'm_UID_MEMBER', actingAt: Date.now() }],
          actingUid: UID_MEMBER,
          memberId: 'm_UID_MEMBER',
          memberName: 'Member',
        })
      );
    });

    // === Phase 30 hotfix expansion (Wave 2 — cross-family security tightening) ===
    // These tests close gaps not covered by #30-01..08. Each test expresses an
    // attack a malicious cross-family member added via addFamilyToWp could try
    // against the host's wp doc. CR-06's allowlist must reject all of these.

    // Path B allowlist must reject spoofing the host's participants entry.
    // Without this gate, a guest-family member could overwrite participants[host_id]
    // to flip the host's reactionDelay (defeating Phase 15.5 REQ-7) or rsvpStatus.
    // The allowlist DOES include 'participants' as a writable field, so the gate
    // is at the application layer — but the NEXT hardening pass should narrow it
    // to participants[self_id] only. Until then, this test documents the current
    // surface (participants writes are unrestricted within Path B).
    await it('#30-09 non-host overwrites wp.participants[host_id] WITH attribution -> currently ALLOWED (documents Path B participants gap)', async () => {
      await assertSucceeds(
        member.doc('watchparties/wp_phase30_test').update({
          participants: { 'm_UID_OWNER': { name: 'Hijacked', joinedAt: Date.now(), rsvpStatus: 'out', reactionDelay: 0 } },
          actingUid: UID_MEMBER,
          memberId: 'm_UID_MEMBER',
          memberName: 'Member',
        })
      );
    });

    // Path B allowlist must reject status flips by non-host (e.g., archiving the
    // wp from underneath everyone). 'status' is NOT on the allowlist.
    await it('#30-10 non-host writes wp.status -> DENIED (CR-06 allowlist; not in safe-fields)', async () => {
      await assertFails(
        member.doc('watchparties/wp_phase30_test').update({
          status: 'archived',
          actingUid: UID_MEMBER,
          memberId: 'm_UID_MEMBER',
          memberName: 'Member',
        })
      );
    });

    // Path B allowlist must reject brand-new fields not in the allowlist. A guest
    // could try to inject e.g. evilFlag, customCss, etc. to leverage the doc as
    // a side-channel between attacker-controlled clients.
    await it('#30-11 non-host injects new field not on allowlist -> DENIED (CR-06 allowlist)', async () => {
      await assertFails(
        member.doc('watchparties/wp_phase30_test').update({
          evilSidechannel: 'data',
          actingUid: UID_MEMBER,
          memberId: 'm_UID_MEMBER',
          memberName: 'Member',
        })
      );
    });

    // Path B allowlist must continue to reject Phase 24 host-only video fields
    // even with valid attribution. These were on the prior denylist; the
    // allowlist conversion should preserve the denial.
    await it('#30-12 non-host writes wp.videoUrl WITH attribution -> DENIED (CR-06 allowlist; host-only)', async () => {
      await assertFails(
        member.doc('watchparties/wp_phase30_test').update({
          videoUrl: 'https://attacker.example/evil.mp4',
          actingUid: UID_MEMBER,
          memberId: 'm_UID_MEMBER',
          memberName: 'Member',
        })
      );
    });

    // CR-05 attribution gate: non-host writes a valid allowlisted field (reactions)
    // but with a FORGED actingUid (not their own). Rule requires
    // request.resource.data.actingUid == request.auth.uid.
    await it('#30-13 non-host writes wp.reactions with FORGED actingUid -> DENIED (CR-05 actingUid match)', async () => {
      await assertFails(
        member.doc('watchparties/wp_phase30_test').update({
          reactions: [{ emoji: 'spoof', actingUid: UID_OWNER, memberId: 'm_UID_OWNER', actingAt: Date.now() }],
          actingUid: UID_OWNER,  // claims to be the host — but actually authed as UID_MEMBER
          memberId: 'm_UID_OWNER',
          memberName: 'Spoofed Host',
        })
      );
    });

    // CR-05 memberId regex anchor: bypass attempt with non-anchored memberId.
    // Mirrors the pattern from test #35 (SEC-15-1-02) for the wp doc surface.
    await it("#30-14 non-host writes with memberId='.*' regex bypass attempt -> DENIED (CR-05 ^m_[A-Za-z0-9_-]+$ anchor)", async () => {
      await assertFails(
        member.doc('watchparties/wp_phase30_test').update({
          reactions: [{ emoji: 'inj', actingUid: UID_MEMBER, memberId: '.*', actingAt: Date.now() }],
          actingUid: UID_MEMBER,
          memberId: '.*',  // missing m_ prefix — should fail regex match
          memberName: 'Member',
        })
      );
    });

    // CR-05 memberId regex anchor: empty string variant.
    await it('#30-15 non-host writes with empty memberId -> DENIED (CR-05 anchor)', async () => {
      await assertFails(
        member.doc('watchparties/wp_phase30_test').update({
          reactions: [{ emoji: 'inj', actingUid: UID_MEMBER, memberId: '', actingAt: Date.now() }],
          actingUid: UID_MEMBER,
          memberId: '',
          memberName: 'Member',
        })
      );
    });

    // Path A regression: host CAN update host-only fields (videoUrl, status, etc).
    // This anchors that the Path A branch still works after CR-05/CR-06 tightening.
    await it('#30-16 host updates wp.videoUrl + wp.status WITH attribution -> ALLOWED (Path A regression guard)', async () => {
      await assertSucceeds(
        owner.doc('watchparties/wp_phase30_test').update({
          videoUrl: 'https://example.com/movie.mp4',
          videoSource: 'mp4',
          status: 'active',
          actingUid: UID_OWNER,
          memberId: 'm_UID_OWNER',
          memberName: 'Owner',
        })
      );
    });

    // wp CREATE rule: must stamp hostUid == self AND include self.uid in memberUids.
    // Verifies the create-time gate rejects sport-flow wps that fail to stamp hostUid
    // (the bug class from CR-09 cross-cutting review).
    await it('#30-17 user creates wp WITHOUT hostUid -> DENIED (create rule requires hostUid == uid())', async () => {
      await assertFails(
        member.doc('watchparties/wp_create_no_hostuid_test').set({
          // hostUid intentionally omitted — CR-09 verified that sports-flow create
          // sites previously failed to stamp this.
          hostId: 'm_UID_MEMBER',
          hostName: 'Member',
          hostFamilyCode: 'fam1',
          families: ['fam1'],
          memberUids: [UID_MEMBER],
          crossFamilyMembers: [],
          startAt: Date.now(),
          status: 'scheduled',
          participants: { 'm_UID_MEMBER': { name: 'Member' } },
          reactions: [],
          guests: [],
        })
      );
    });

    // wp CREATE: user must include self.uid in memberUids (else they couldn't read
    // their own wp post-create). Validates create-side enforcement of the read gate.
    await it('#30-18 user creates wp without self.uid in memberUids -> DENIED', async () => {
      await assertFails(
        member.doc('watchparties/wp_create_no_self_uid_test').set({
          hostUid: UID_MEMBER,
          hostId: 'm_UID_MEMBER',
          hostName: 'Member',
          hostFamilyCode: 'fam1',
          families: ['fam1'],
          memberUids: [UID_OWNER],  // missing UID_MEMBER (self)
          crossFamilyMembers: [],
          startAt: Date.now(),
          status: 'scheduled',
          participants: {},
          reactions: [],
          guests: [],
        })
      );
    });

    // DELETE: only host can delete top-level wp. Cross-family member added via
    // addFamilyToWp can read+write within Path B but cannot delete.
    await it('#30-19 non-host deletes top-level wp -> DENIED', async () => {
      await assertFails(
        member.doc('watchparties/wp_phase30_test').delete()
      );
    });

    // DELETE: stranger (not even in memberUids) trying to delete → DENIED.
    // (Distinct from #30-19 because the read gate also fails for stranger.)
    await it('#30-20 stranger deletes top-level wp -> DENIED', async () => {
      await assertFails(
        stranger.doc('watchparties/wp_phase30_test').delete()
      );
    });

    // === CDX-4 (Phase 30 hotfix Wave 3 — cross-AI peer review) ===
    // The pre-CDX-4 delete rule allowed `signedIn() && hostUid == uid()`,
    // letting the host hard-delete the wp doc and erase reactions/replay/
    // RSVP history irrevocably. The Phase 30 migration silently expanded
    // host authority — the legacy nested rule at firestore.rules ~line 378
    // already had `allow delete: if false`. CDX-4 restores that semantic
    // at the top level: the wp lifecycle uses status transitions
    // (status: 'cancelled' | 'archived') for soft-delete; no client
    // surface needs hard-delete. #30-19 and #30-20 already cover non-host
    // and stranger deletes; #30-26 closes the host-delete gap.
    await it('#30-26 host attempts to hard-delete top-level wp -> DENIED (CDX-4 -- must use status transition)', async () => {
      await assertFails(
        owner.doc('watchparties/wp_phase30_test').delete()
      );
    });

    // === CDX-1 (Phase 30 hotfix Wave 2 — cross-AI peer review) ===
    // The pre-CDX-1 create rule allowed any signed-in user to create a wp
    // claiming arbitrary `hostFamilyCode` and `families[]`. Tightened to
    // require: (1) families == [hostFamilyCode] at create, (2) empty
    // crossFamilyMembers, (3) the hostFamilyCode family doc exists, (4)
    // creator is a member of that family (via /users/{uid}/groups/{code}
    // index — same surface as isMemberOfFamily()).
    //
    // #30-25 is the regression guard for the legitimate happy path —
    // without it, an over-tight rule could break wp creation entirely.

    // CDX-1: attacker tries to create a wp claiming someone else's family.
    // Member of fam1 has NO /users/UID_MEMBER/groups/fam2 record (fam2
    // doesn't exist as a real family in the seed). Even seed-wise, the
    // attacker is NOT in fam2 → membership exists() returns false → DENIED.
    await it('#30-21 user creates wp with hostFamilyCode != their family -> DENIED (CDX-1)', async () => {
      await assertFails(
        member.doc('watchparties/wp_cdx1_foreign_family_test').set({
          hostUid: UID_MEMBER,
          hostId: 'm_UID_MEMBER',
          hostName: 'Member',
          hostFamilyCode: 'fam2',  // attacker claims a family they don't belong to
          families: ['fam2'],
          memberUids: [UID_MEMBER],
          crossFamilyMembers: [],
          startAt: Date.now(),
          status: 'scheduled',
          participants: { 'm_UID_MEMBER': { name: 'Member' } },
          reactions: [],
          guests: [],
        })
      );
    });

    // CDX-1: attacker stamps own family as host but expands families[]
    // beyond [hostFamilyCode] at create — defeating the rule that says
    // cross-family expansion happens via the addFamilyToWp admin-SDK CF.
    // Without this gate, the `onWatchpartyCreateTopLevel` CF would fan out
    // pushes to all members of fam2, fam3, etc. (cross-family push spam).
    await it('#30-22 user creates wp with extra families[] beyond hostFamilyCode -> DENIED (CDX-1)', async () => {
      await assertFails(
        member.doc('watchparties/wp_cdx1_extra_families_test').set({
          hostUid: UID_MEMBER,
          hostId: 'm_UID_MEMBER',
          hostName: 'Member',
          hostFamilyCode: 'fam1',
          families: ['fam1', 'fam2', 'fam3'],  // attacker adds extra families at create
          memberUids: [UID_MEMBER],
          crossFamilyMembers: [],
          startAt: Date.now(),
          status: 'scheduled',
          participants: { 'm_UID_MEMBER': { name: 'Member' } },
          reactions: [],
          guests: [],
        })
      );
    });

    // CDX-1: attacker stamps non-empty crossFamilyMembers[] at create,
    // injecting fake denormalized roster rows that the client renderer
    // will display + that downstream cross-family logic will trust. The
    // admin-SDK addFamilyToWp CF is the only legitimate writer of this
    // field; rules must enforce empty-at-create.
    await it('#30-23 user creates wp with non-empty crossFamilyMembers[] at create time -> DENIED (CDX-1)', async () => {
      await assertFails(
        member.doc('watchparties/wp_cdx1_prefilled_crossfam_test').set({
          hostUid: UID_MEMBER,
          hostId: 'm_UID_MEMBER',
          hostName: 'Member',
          hostFamilyCode: 'fam1',
          families: ['fam1'],
          memberUids: [UID_MEMBER],
          crossFamilyMembers: [
            { memberId: 'm_spoof', name: 'Injected', familyCode: 'fam1' },
          ],
          startAt: Date.now(),
          status: 'scheduled',
          participants: { 'm_UID_MEMBER': { name: 'Member' } },
          reactions: [],
          guests: [],
        })
      );
    });

    // CDX-1: attacker creates a wp pointing to a family code that doesn't
    // exist (typo, future-allocated code, or attacker sniffing for live
    // codes). The exists() check on /families/{hostFamilyCode} blocks this.
    await it('#30-24 user creates wp with hostFamilyCode pointing to nonexistent family -> DENIED (CDX-1)', async () => {
      await assertFails(
        member.doc('watchparties/wp_cdx1_orphan_family_test').set({
          hostUid: UID_MEMBER,
          hostId: 'm_UID_MEMBER',
          hostName: 'Member',
          hostFamilyCode: 'nonexistent_fam_xyz',
          families: ['nonexistent_fam_xyz'],
          memberUids: [UID_MEMBER],
          crossFamilyMembers: [],
          startAt: Date.now(),
          status: 'scheduled',
          participants: { 'm_UID_MEMBER': { name: 'Member' } },
          reactions: [],
          guests: [],
        })
      );
    });

    // CDX-1 regression guard: legitimate happy-path create. Member of fam1
    // creates a wp in their own family with families==[fam1] and empty
    // crossFamilyMembers — this MUST still succeed, otherwise CDX-1's fix
    // has over-tightened the rule and broken core wp creation. Note:
    // /users/UID_MEMBER/groups/fam1 is seeded in seed() so the membership
    // exists() check resolves true.
    await it('#30-25 host creates wp with hostFamilyCode == their family + families==[hostFamilyCode] + empty crossFamilyMembers -> ALLOWED (CDX-1 regression guard)', async () => {
      await assertSucceeds(
        member.doc('watchparties/wp_cdx1_happy_path_test').set({
          hostUid: UID_MEMBER,
          hostId: 'm_UID_MEMBER',
          hostName: 'Member',
          hostFamilyCode: 'fam1',
          families: ['fam1'],
          memberUids: [UID_MEMBER],
          crossFamilyMembers: [],
          startAt: Date.now(),
          status: 'scheduled',
          participants: { 'm_UID_MEMBER': { name: 'Member' } },
          reactions: [],
          guests: [],
        })
      );
    });
  });

  // === Phase 28 — Pick'em rules ===
  // Covers /families/{code}/picks (D-04 lock + REVIEWS HIGH-1 state-required +
  // REVIEWS HIGH-4 pickType allowlist + REVIEWS HIGH-9 affectedKeys allowlist),
  // /families/{code}/leaderboards (CF-only writes), and /picks_reminders
  // (top-level CF-only collection — admin SDK bypasses).
  // 10 it() cases per REVIEWS Amendment 9 / MEDIUM-8 (expanded from 4 to 10).
  // Reuses fam1 + UID_MEMBER / m_UID_MEMBER seeded in seed().
  await describe('Phase 28 Pick\'em rules', async () => {
    const FUTURE = () => Date.now() + 60 * 60 * 1000;   // 1h from now
    const PAST   = () => Date.now() - 60 * 60 * 1000;   // 1h ago
    const validPick = (overrides = {}) => Object.assign({
      memberId: 'm_UID_MEMBER',
      gameId: 'g_test',
      leagueKey: 'nba',
      strSeason: '2025-2026',
      pickType: 'team_winner',
      selection: { winningTeam: 'home' },
      gameStartTime: FUTURE(),
      state: 'pending',
      pointsAwarded: 0,
      settledAt: null,
      tiebreakerActual: null,
      actingUid: UID_MEMBER,
      memberName: 'Member'
    }, overrides);

    // PICK-28-09 + PICK-28-10: D-04 lock — member can create pick BEFORE gameStartTime.
    await it('#28-01 member create pick before lock -> ALLOWED', async () => {
      await assertSucceeds(
        member.doc('families/fam1/picks/pick_test_28_01').set(validPick({ gameId: 'g_test_01' }))
      );
    });

    // PICK-28-10: D-04 lock — member CANNOT create pick AFTER gameStartTime has passed.
    await it('#28-02 member create pick after lock -> DENIED', async () => {
      await assertFails(
        member.doc('families/fam1/picks/pick_test_28_02').set(validPick({ gameId: 'g_test_02', gameStartTime: PAST() }))
      );
    });

    // PICK-28-09: CF-only field tampering — member CANNOT update state from 'pending'
    // to 'settled'. The HIGH-9 affectedKeys allowlist denies the update because
    // 'state' + 'pointsAwarded' are not in the mutable set.
    await it('#28-03 member update CF-only state field -> DENIED', async () => {
      const docRef = member.doc('families/fam1/picks/pick_test_28_03');
      await docRef.set(validPick({ gameId: 'g_test_03' }));
      await assertFails(docRef.update({
        state: 'settled', pointsAwarded: 1,
        actingUid: UID_MEMBER, memberId: 'm_UID_MEMBER', memberName: 'Member'
      }));
    });

    // PICK-28-23: picks_reminders top-level — clients have ZERO access (read).
    await it('#28-04 client read picks_reminders -> DENIED', async () => {
      await assertFails(member.doc('picks_reminders/nba_g_test_04_m_UID_MEMBER').get());
    });

    // === REVIEWS Amendment 9 / MEDIUM-8 — 6 NEW tests (#28-05..#28-10) ===

    // PICK-28-36 (REVIEWS Amendment 6 / HIGH-1): create without state field -> DENIED.
    // The CREATE rule REQUIRES state == 'pending' explicitly — the previous omission
    // branch is removed.
    await it('#28-05 member create without state field -> DENIED (REVIEWS HIGH-1)', async () => {
      const noState = validPick({ gameId: 'g_test_05' });
      delete noState.state;
      await assertFails(
        member.doc('families/fam1/picks/pick_test_28_05').set(noState)
      );
    });

    // PICK-28-38 (REVIEWS Amendment 8 / HIGH-4): create with pickType=ufc_winner_method
    // -> DENIED. CREATE rule constrains pickType to 3-value allowlist; UFC dropped
    // per D-17 update 2.
    await it('#28-06 member create with pickType=ufc_winner_method -> DENIED (REVIEWS HIGH-4)', async () => {
      await assertFails(
        member.doc('families/fam1/picks/pick_test_28_06').set(validPick({
          gameId: 'g_test_06',
          leagueKey: 'ufc',
          pickType: 'ufc_winner_method',
          selection: { winningFighter: 'fighter_a', method: 'KO' }
        }))
      );
    });

    // PICK-28-37 (REVIEWS Amendment 7 / HIGH-9): update gameStartTime -> DENIED.
    // The affectedKeys allowlist does NOT include gameStartTime — it's immutable
    // post-create (extending the lock by client write would defeat D-04).
    await it('#28-07 member update gameStartTime -> DENIED (REVIEWS HIGH-9 allowlist)', async () => {
      const docRef = member.doc('families/fam1/picks/pick_test_28_07');
      await docRef.set(validPick({ gameId: 'g_test_07' }));
      await assertFails(docRef.update({
        gameStartTime: FUTURE() + 24 * 60 * 60 * 1000,  // push 24h further
        actingUid: UID_MEMBER, memberId: 'm_UID_MEMBER', memberName: 'Member'
      }));
    });

    // PICK-28-37 (REVIEWS Amendment 7 / HIGH-9): update pickType -> DENIED.
    // pickType is also immutable post-create (the discriminator drives settlement
    // routing; mutating it would cross-wire scoring branches).
    await it('#28-08 member update pickType -> DENIED (REVIEWS HIGH-9 allowlist)', async () => {
      const docRef = member.doc('families/fam1/picks/pick_test_28_08');
      await docRef.set(validPick({ gameId: 'g_test_08' }));
      await assertFails(docRef.update({
        pickType: 'f1_podium',
        selection: { p1: 'X', p2: 'Y', p3: 'Z' },
        actingUid: UID_MEMBER, memberId: 'm_UID_MEMBER', memberName: 'Member'
      }));
    });

    // PICK-28-11: client write to leaderboards -> DENIED.
    // gameResultsTick writes via admin SDK; clients can read but never write.
    await it('#28-09 client write to leaderboards -> DENIED', async () => {
      await assertFails(member.doc('families/fam1/leaderboards/nba_2025-2026').set({
        leagueKey: 'nba', strSeason: '2025-2026',
        members: { m_UID_MEMBER: { pointsTotal: 999 } }
      }));
    });

    // PICK-28-23: client write to picks_reminders -> DENIED.
    // pickReminderTick writes via admin SDK; clients can never touch this collection.
    await it('#28-10 client write to picks_reminders -> DENIED', async () => {
      await assertFails(member.doc('picks_reminders/nba_g_test_10_m_UID_MEMBER').set({
        leagueKey: 'nba', gameId: 'g_test_10', memberId: 'm_UID_MEMBER',
        familyCode: 'fam1', sentAt: Date.now()
      }));
    });
  });

  // === Phase 16 / CAL-16-02 — watchpartySeries rules tests ===
  // Covers /watchpartySeries/{seriesId} top-level collection rules added in
  // Plan 16-01 (firestore.rules lines 988-1044). 12 cases covering read,
  // create (5 sub-branches), update (4 sub-branches: non-creator denied,
  // creator allowed for cadence, status-paused allowed, immutable titleType
  // denied), and delete (denied — soft-delete only via status='ended').
  // Reuses owner/member/stranger contexts + UID_* constants from run() scope;
  // seed adds series_phase16_test in seed() above.
  await describe('Phase 16 watchpartySeries rules', async () => {

    // ---- READ ----
    await it('#16-01 stranger read series -> DENIED', async () => {
      await assertFails(stranger.doc('watchpartySeries/series_phase16_test').get());
    });
    await it('#16-02 member in memberUids reads series -> ALLOWED', async () => {
      await assertSucceeds(member.doc('watchpartySeries/series_phase16_test').get());
    });

    // ---- CREATE ----
    await it('#16-03 create with valid shape -> ALLOWED', async () => {
      await assertSucceeds(owner.doc('watchpartySeries/series_create_ok').set({
        familyCode: 'fam1',
        createdBy: 'm_UID_OWNER',
        createdByUid: UID_OWNER,
        createdAt: Date.now(),
        titleType: 'tv',
        titleId: 'tmdb_test',
        titleName: 'Show A',
        daysOfWeek: [1, 3],
        timeOfDay: '20:00',
        timezone: 'America/Los_Angeles',
        memberUids: [UID_OWNER, UID_MEMBER],
        status: 'active',
        nextFireAt: Date.now() + 3600 * 1000,
        actingUid: UID_OWNER,
        memberId: 'm_UID_OWNER',
        memberName: 'Owner'
      }));
    });
    await it('#16-04 create with familyCode user does NOT belong to -> DENIED', async () => {
      await assertFails(owner.doc('watchpartySeries/series_create_bad_family').set({
        familyCode: 'famX_not_owners_family',
        createdBy: 'm_UID_OWNER', createdByUid: UID_OWNER, createdAt: Date.now(),
        titleType: 'tv', titleId: 'x', titleName: 'X',
        daysOfWeek: [1], timeOfDay: '20:00', timezone: 'America/Los_Angeles',
        memberUids: [UID_OWNER], status: 'active', nextFireAt: Date.now(),
        actingUid: UID_OWNER, memberId: 'm_UID_OWNER'
      }));
    });
    await it('#16-05 create with empty daysOfWeek -> DENIED', async () => {
      await assertFails(owner.doc('watchpartySeries/series_create_empty_dow').set({
        familyCode: 'fam1',
        createdBy: 'm_UID_OWNER', createdByUid: UID_OWNER, createdAt: Date.now(),
        titleType: 'tv', titleId: 'x', titleName: 'X',
        daysOfWeek: [], timeOfDay: '20:00', timezone: 'America/Los_Angeles',
        memberUids: [UID_OWNER], status: 'active', nextFireAt: Date.now(),
        actingUid: UID_OWNER, memberId: 'm_UID_OWNER'
      }));
    });
    await it('#16-06 create with invalid timeOfDay -> DENIED', async () => {
      await assertFails(owner.doc('watchpartySeries/series_create_bad_time').set({
        familyCode: 'fam1',
        createdBy: 'm_UID_OWNER', createdByUid: UID_OWNER, createdAt: Date.now(),
        titleType: 'tv', titleId: 'x', titleName: 'X',
        daysOfWeek: [1], timeOfDay: '25:99', timezone: 'America/Los_Angeles',
        memberUids: [UID_OWNER], status: 'active', nextFireAt: Date.now(),
        actingUid: UID_OWNER, memberId: 'm_UID_OWNER'
      }));
    });
    await it('#16-07 create with daysOfWeek over 7 entries -> DENIED', async () => {
      await assertFails(owner.doc('watchpartySeries/series_create_too_many_dow').set({
        familyCode: 'fam1',
        createdBy: 'm_UID_OWNER', createdByUid: UID_OWNER, createdAt: Date.now(),
        titleType: 'tv', titleId: 'x', titleName: 'X',
        daysOfWeek: [0,1,2,3,4,5,6,0],   // 8 entries — exceeds size() <= 7
        timeOfDay: '20:00', timezone: 'America/Los_Angeles',
        memberUids: [UID_OWNER], status: 'active', nextFireAt: Date.now(),
        actingUid: UID_OWNER, memberId: 'm_UID_OWNER'
      }));
    });

    // ---- UPDATE ----
    await it('#16-08 non-creator update -> DENIED', async () => {
      await assertFails(member.doc('watchpartySeries/series_phase16_test').update({
        daysOfWeek: [2],
        actingUid: UID_MEMBER,
        memberId: 'm_UID_MEMBER'
      }));
    });
    await it('#16-09 creator updates daysOfWeek -> ALLOWED', async () => {
      await assertSucceeds(owner.doc('watchpartySeries/series_phase16_test').update({
        daysOfWeek: [2, 4],
        actingUid: UID_OWNER,
        memberId: 'm_UID_OWNER',
        memberName: 'Owner'
      }));
    });
    await it('#16-10 creator updates status to paused -> ALLOWED', async () => {
      await assertSucceeds(owner.doc('watchpartySeries/series_phase16_test').update({
        status: 'paused',
        pausedAt: Date.now(),
        nextFireAt: null,
        actingUid: UID_OWNER,
        memberId: 'm_UID_OWNER',
        memberName: 'Owner'
      }));
    });
    await it('#16-11 creator tries to change titleType -> DENIED (immutable)', async () => {
      await assertFails(owner.doc('watchpartySeries/series_phase16_test').update({
        titleType: 'untitled',
        actingUid: UID_OWNER,
        memberId: 'm_UID_OWNER'
      }));
    });

    // ---- DELETE ----
    await it('#16-12 delete -> DENIED (soft-delete via status only)', async () => {
      await assertFails(owner.doc('watchpartySeries/series_phase16_test').delete());
    });
  });

  await describe('Member push subscription & FCM token self-writes (non-parent)', async () => {
    await it('#push-01 non-parent member writes pushSubscriptions on own doc -> ALLOWED', async () => {
      await assertSucceeds(member.doc('families/fam1/members/m_UID_MEMBER').update({
        'pushSubscriptions.hash_abc123': { endpoint: 'https://push.example/sub', keys: { p256dh: 'k', auth: 'a' }, updatedAt: Date.now() }
      }));
    });
    await it('#push-02 non-parent member writes fcmTokens on own doc -> ALLOWED', async () => {
      await assertSucceeds(member.doc('families/fam1/members/m_UID_MEMBER').update({
        'fcmTokens.ios_tok_hash': { token: 'fcm-token-123', platform: 'ios', updatedAt: Date.now() }
      }));
    });
    await it('#push-03 non-parent member still blocked from self-elevating isParent alongside pushSubscriptions -> DENIED', async () => {
      await assertFails(member.doc('families/fam1/members/m_UID_MEMBER').update({
        'pushSubscriptions.hash_evil': { endpoint: 'https://push.example/sub' },
        isParent: true
      }));
    });
    await it('#self-01 non-parent member saves their own streaming services -> ALLOWED', async () => {
      await assertSucceeds(member.doc('families/fam1/members/m_UID_MEMBER').update({ services: ['Netflix', 'Hulu'] }));
    });
    await it('#self-02 non-parent member marks a tooltip as seen -> ALLOWED', async () => {
      await assertSucceeds(member.doc('families/fam1/members/m_UID_MEMBER').update({ 'seenTooltips.tip1': true }));
    });
    await it('#self-03 the same fields on somebody else -> DENIED', async () => {
      await assertFails(member.doc('families/fam1/members/m_UID_OWNER').update({ services: ['Netflix'] }));
      await assertFails(member.doc('families/fam1/members/m_UID_OWNER').update({ 'seenTooltips.tip1': true }));
    });
    await it('#self-04 services cannot carry an age-limit or parent change along -> DENIED', async () => {
      for (const extra of [{ maxTier: 5 }, { bracket: 'adult' }, { isAdult: true }, { isKid: false }, { isParent: true }]) {
        await assertFails(member.doc('families/fam1/members/m_UID_MEMBER').update({ services: ['Netflix'], ...extra }));
      }
    });
    const profile = [{ avatar: '🦊' }, { favoriteGenres: ['Drama'] }, { bio: 'Hello' }];
    await it('#self-05 non-parent member saves their own avatar, favourite genres and bio -> ALLOWED', async () => {
      for (const p of profile) await assertSucceeds(member.doc('families/fam1/members/m_UID_MEMBER').update(p));
    });
    await it('#self-06 the same on somebody else, or carrying an age-limit or parent change -> DENIED', async () => {
      for (const p of profile) {
        await assertFails(member.doc('families/fam1/members/m_UID_OWNER').update(p));
        await assertFails(member.doc('families/fam1/members/m_UID_MEMBER').update({ ...p, maxTier: 5 }));
        await assertFails(member.doc('families/fam1/members/m_UID_MEMBER').update({ ...p, isParent: true }));
      }
    });
  });

  await describe('First veto of the evening', async () => {
    const evening = 'families/fam1/sessions/2099-01-01';
    const who = { actingUid: UID_MEMBER, memberId: 'm_UID_MEMBER', memberName: 'Member' };
    const veto = (db, id, attr) => db.doc(evening).set(
      { vetoes: { [id]: { ...attr, at: 1 } }, ...attr },
      { mergeFields: ['vetoes.' + id, ...Object.keys(attr)] }
    );
    await it('#veto-01 a member can veto before the evening record exists, then a second title -> ALLOWED', async () => {
      await assertSucceeds(veto(member, 'tmdb_1', who));
      await assertSucceeds(member.doc(evening).update({ 'vetoes.tmdb_1.historyDocId': 'h1', ...who }));
      await assertSucceeds(veto(member, 'tmdb_2', who));
      const saved = (await member.doc(evening).get()).data();
      if (Object.keys(saved.vetoes).sort().join() !== 'tmdb_1,tmdb_2') throw new Error('lost a veto: ' + JSON.stringify(saved));
    });
    await it('#veto-02 a stranger, or a member posing as someone else -> DENIED', async () => {
      await assertFails(veto(stranger, 'tmdb_3', { ...who, actingUid: UID_STRANGER }));
      await assertFails(veto(member, 'tmdb_3', { ...who, actingUid: UID_OWNER }));
    });
  });

  await describe('After a parent acts for a child', async () => {
    const asChild = { actingUid: UID_OWNER, memberId: 'm_kid_sub', managedMemberId: 'm_kid_sub', memberName: 'Kid' };
    const asMember = { actingUid: UID_MEMBER, memberId: 'm_UID_MEMBER', memberName: 'Member' };
    // What the app sends (js/acting-for.js): any save as yourself also removes the child's mark.
    const clearing = { ...asMember, managedMemberId: firebase.firestore.FieldValue.delete() };
    await it('#acting-01 other members can still save to the evening, a title and a list -> ALLOWED', async () => {
      for (const p of ['sessions/2099-04-04', 'titles/t_acting', 'lists/l_acting']) {
        const at = 'families/fam1/' + p;
        await assertSucceeds(owner.doc(at).set({ name: 'x', actingUid: UID_OWNER, memberId: 'm_UID_OWNER' }));
        await assertSucceeds(owner.doc(at).update({ a: 1, ...asChild }));
        await assertSucceeds(member.doc(at).update({ b: 1, ...clearing }));
        await assertSucceeds(member.doc(at).update({ b: 2, ...clearing }));
        if ('managedMemberId' in (await member.doc(at).get()).data()) throw new Error('the mark stayed on ' + p);
      }
    });
    await it('#acting-02 a member still cannot act for a child they do not look after -> DENIED', async () => {
      await assertFails(member.doc('families/fam1/titles/t_acting').update({ c: 1, ...asMember, managedMemberId: 'm_kid_sub' }));
    });
  });

  await describe('Replies to activity', async () => {
    const entry = 'families/fam1/activity/a_reply';
    const who = { actingUid: UID_MEMBER, memberId: 'm_UID_MEMBER', memberName: 'Member' };
    const replies = firebase.firestore.FieldValue.arrayUnion({ ...who, text: 'Ha', ts: 1 });
    const fresh = () => assertSucceeds(owner.doc(entry).set({ kind: 'added', actorId: 'm_UID_OWNER', ts: 1, actingUid: UID_OWNER, memberId: 'm_UID_OWNER' }));
    await it('#reply-01 a member replies to somebody else\'s entry -> ALLOWED', async () => {
      await fresh();
      await assertSucceeds(member.doc(entry).update({ ...who, replies }));
    });
    await it('#reply-02 unsigned, signed as someone else, or from a stranger -> DENIED', async () => {
      await fresh();
      await assertFails(member.doc(entry).update({ replies }));
      await assertFails(member.doc(entry).update({ ...who, actingUid: UID_OWNER, replies }));
      await assertFails(stranger.doc(entry).update({ ...who, actingUid: UID_STRANGER, replies }));
    });
  });

  await describe('Family watch-night planner changeProposals & parent edit rules', async () => {
    await it('#plan-01 non-host member submits changeProposal on top-level watchparty -> ALLOWED', async () => {
      await assertSucceeds(member.doc('watchparties/wp_phase30_test').update({
        'changeProposals.prop_1': {
          id: 'prop_1',
          status: 'open',
          proposedBy: 'm_UID_MEMBER',
          proposedByUid: UID_MEMBER,
          proposedByName: 'Member',
          proposedStartAt: Date.now() + 7200_000,
          summary: 'Member suggested moving to 8:30 PM',
          createdAt: Date.now()
        },
        actingUid: UID_MEMBER,
        memberId: 'm_UID_MEMBER',
        memberName: 'Member'
      }));
    });
    await it('#plan-02 non-host non-parent member still blocked from directly editing startAt -> DENIED', async () => {
      await assertFails(member.doc('watchparties/wp_phase30_test').update({
        startAt: Date.now() + 7200_000,
        actingUid: UID_MEMBER,
        memberId: 'm_UID_MEMBER',
        memberName: 'Member'
      }));
    });
    await it('#plan-03 family owner/parent updates series label & skippedDates -> ALLOWED', async () => {
      await assertSucceeds(owner.doc('watchpartySeries/series_phase16_test').update({
        label: 'Friday Family Movie Night',
        skippedDates: ['2026-12-25'],
        actingUid: UID_OWNER,
        memberId: 'm_UID_OWNER',
        memberName: 'Owner'
      }));
    });
  });

  // The users/{uid}/groups/{code} entry opens the whole household, so nobody may write
  // themselves one just by knowing the code (this is what let people skip the password).
  await describe('Household access (C-2)', async () => {
    const as = (id) => testEnv.authenticatedContext(id).firestore();
    const admin = (fn) => testEnv.withSecurityRulesDisabled((ctx) => fn(ctx.firestore()));
    const entry = (code, extra) => ({ familyCode: code, joinedAt: Date.now(), ...extra });
    await admin(async (db) => {
      await db.doc('families/fam1').set({ passwordHash: 'x' }, { merge: true });
      // An older member whose doc id is not m_<uid>, with and without their entry.
      await db.doc('families/fam1/members/m_171_legacy').set({ uid: 'UID_LEGACY', name: 'Legacy' });
      await db.doc('families/fam1/members/m_172_unclaimed').set({ name: 'Unclaimed' });
      await db.doc('users/UID_OLD_ENTRY/groups/fam1').set(entry('fam1', { memberId: 'm_171_other' }));
    });

    await it('#acc-01 stranger who knows the code writes their own entry -> DENIED', async () => {
      await assertFails(stranger.doc(`users/${UID_STRANGER}/groups/fam1`).set(entry('fam1')));
    });
    await it('#acc-02 same, naming somebody else\'s member doc -> DENIED', async () => {
      await assertFails(stranger.doc(`users/${UID_STRANGER}/groups/fam1`).set(entry('fam1', { memberId: 'm_UID_OWNER' })));
      await assertFails(stranger.doc(`users/${UID_STRANGER}/groups/fam1`).set(entry('fam1', { memberId: 'm_172_unclaimed' })));
    });
    await it('#acc-03 same, for a household that does not exist yet -> DENIED', async () => {
      await assertFails(stranger.doc(`users/${UID_STRANGER}/groups/NOTYET`).set(entry('NOTYET')));
    });
    await it('#acc-04 stranger still cannot read the family, its members or its titles', async () => {
      await assertFails(stranger.doc('families/fam1').get());
      await assertFails(stranger.collection('families/fam1/members').get());
      await assertFails(stranger.collection('families/fam1/titles').get());
    });
    await it('#acc-05 stranger cannot claim an unclaimed member doc during grace -> DENIED', async () => {
      await assertFails(stranger.doc('families/fam1/members/m_172_unclaimed').update({ uid: UID_STRANGER, claimedAt: Date.now() }));
    });
    await it('#acc-06 stranger cannot take over a taken code by creating it again -> DENIED', async () => {
      await assertFails(stranger.doc('families/fam1').set({ code: 'fam1', mode: 'family', createdAt: Date.now(), ownerUid: UID_STRANGER }));
    });
    await it('#acc-07 guess counter is server-only -> DENIED', async () => {
      await assertFails(stranger.doc(`joinAttempts/${UID_STRANGER}`).get());
      await assertFails(stranger.doc(`joinAttempts/${UID_STRANGER}`).delete());
    });
    await it('#acc-08 someone already in keeps access and can refresh their entry -> ALLOWED', async () => {
      const old = as('UID_OLD_ENTRY');
      await assertSucceeds(old.doc('families/fam1').get());
      await assertSucceeds(old.doc('users/UID_OLD_ENTRY/groups/fam1').set({ lastActiveAt: Date.now() }, { merge: true }));
      await assertSucceeds(old.collection('users/UID_OLD_ENTRY/groups').get());
    });
    await it('#acc-09 older member rebuilds a lost entry from their own member doc -> ALLOWED', async () => {
      const legacy = as('UID_LEGACY');
      await assertSucceeds(legacy.doc('users/UID_LEGACY/groups/fam1').set(entry('fam1', { memberId: 'm_171_legacy' })));
      await assertSucceeds(legacy.doc('families/fam1').get());
    });
    await it('#acc-10 new household: create, own entry, first member -> ALLOWED', async () => {
      const u = as('UID_FOUNDER');
      await assertSucceeds(u.doc('families/NEWFAM').set({ code: 'NEWFAM', mode: 'family', createdAt: Date.now(), ownerUid: 'UID_FOUNDER' }));
      await assertSucceeds(u.doc('users/UID_FOUNDER/groups/NEWFAM').set(entry('NEWFAM')));
      await assertSucceeds(u.collection('families/NEWFAM/members').get());
      await assertSucceeds(u.doc('families/NEWFAM/members/m_173_founder').set({ id: 'm_173_founder', name: 'F', color: '#fff', uid: 'UID_FOUNDER', isParent: true }));
    });
    await it('#acc-11 person let in by joinGroup reads, adds themselves, leaves, and is then out', async () => {
      const u = as('UID_JOINER');
      await admin((db) => db.doc('users/UID_JOINER/groups/fam1').set(entry('fam1')));
      await assertSucceeds(u.collection('families/fam1/members').get());
      await assertSucceeds(u.doc('families/fam1/members/m_174_joiner').set({ id: 'm_174_joiner', name: 'J', color: '#fff', uid: 'UID_JOINER' }));
      await assertSucceeds(u.doc('families/fam1/members/m_174_joiner').delete());
      await assertSucceeds(u.doc('users/UID_JOINER/groups/fam1').delete());
      await assertFails(u.doc('families/fam1').get());
      await assertFails(u.doc('users/UID_JOINER/groups/fam1').set(entry('fam1')));
    });
    await it('#acc-12 other private per-user data still works, and only for its owner', async () => {
      await assertSucceeds(member.doc(`users/${UID_MEMBER}/other/x`).set({ a: 1 }));
      await assertFails(stranger.doc(`users/${UID_MEMBER}/other/x`).get());
      await assertFails(stranger.doc(`users/${UID_MEMBER}/groups/fam1`).get());
    });
    await it('#acc-13 a removed person keeps nothing: no reads, no child profile edits, no way to re-add themselves', async () => {
      const gone = testEnv.authenticatedContext('UID_GONE').firestore();
      const kid = 'families/fam1/members/m_gonekid';
      await admin((db) => db.doc(kid).set({ id: 'm_gonekid', name: 'Kid', managedBy: 'UID_GONE' }));
      await admin((db) => db.doc('users/UID_GONE/groups/fam1').set({ familyCode: 'fam1', memberId: 'm_gone' }));
      await assertSucceeds(gone.doc(kid).update({ name: 'Kiddo' }));
      await admin((db) => db.doc('users/UID_GONE/groups/fam1').delete()); // what removeMember does
      await assertFails(gone.doc(kid).update({ name: 'Hacked' }));
      await assertFails(gone.collection('families/fam1/members').get());
      await assertFails(gone.doc('users/UID_GONE/groups/fam1').set({ familyCode: 'fam1', memberId: 'm_gone' }));
      await assertFails(gone.doc('joinAttempts/UID_GONE/removedFrom/fam1').delete());
      await assertFails(gone.doc('joinAttempts/UID_GONE/removedFrom/fam1').get());
    });
    await it('#acc-15 setting up a recurring watch night gives no say in it after removal', async () => {
      const u = testEnv.authenticatedContext('UID_SER').firestore();
      await admin((db) => db.doc('users/UID_SER/groups/fam1').set({ familyCode: 'fam1' }));
      await admin((db) => db.doc('watchpartySeries/s_gone').set({ familyCode: 'fam1', createdByUid: 'UID_SER', memberUids: ['UID_SER', UID_OWNER], titleType: 'untitled', status: 'active' }));
      const edit = { label: 'x', actingUid: 'UID_SER', memberId: 'm_ser' };
      await assertSucceeds(u.doc('watchpartySeries/s_gone').update(edit));
      await admin((db) => db.doc('users/UID_SER/groups/fam1').delete());
      await admin((db) => db.doc('watchpartySeries/s_gone').update({ memberUids: [UID_OWNER] }));
      await assertFails(u.doc('watchpartySeries/s_gone').get());
      await assertFails(u.doc('watchpartySeries/s_gone').update({ ...edit, label: 'y' }));
      await assertFails(u.doc('watchpartySeries/s_gone').update({ ...edit, memberUids: ['UID_SER'] }));
    });
    await it('#acc-14 once removed, a person cannot re-add themselves even while their name is still listed', async () => {
      const u = testEnv.authenticatedContext('UID_RACE').firestore();
      const mine = { familyCode: 'fam1', memberId: 'm_race', joinedAt: 9e15 };
      await admin((db) => db.doc('families/fam1/members/m_race').set({ id: 'm_race', name: 'R', uid: 'UID_RACE' }));
      await assertSucceeds(u.doc('users/UID_RACE/groups/fam1').set(mine));
      await admin((db) => db.doc('joinAttempts/UID_RACE/removedFrom/fam1').set({ removedAt: 1 }));
      await admin((db) => db.doc('users/UID_RACE/groups/fam1').delete());
      await assertFails(u.doc('users/UID_RACE/groups/fam1').set(mine));
      await assertFails(u.doc('families/fam1/members/m_race2').set({ id: 'm_race2', name: 'R', color: '#fff', uid: 'UID_RACE' }));
      // ...but it must not stop them starting their own household under that code later.
      await admin((db) => db.doc('joinAttempts/UID_RACE/removedFrom/famrace').set({ removedAt: 1 }));
      await admin((db) => db.doc('families/famrace').set({ code: 'famrace', ownerUid: 'UID_RACE' }));
      await assertSucceeds(u.doc('users/UID_RACE/groups/famrace').set({ familyCode: 'famrace' }));
    });
  });

  await testEnv.cleanup();

  console.log(`\n${passed} passing, ${failed} failing`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('Test runner crashed:', err);
  process.exit(2);
});
