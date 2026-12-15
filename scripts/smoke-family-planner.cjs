'use strict';

// Smoke contract for Family Watch-Night Planner, iOS FCM Push Bridge, Change Proposals & Popups
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { resolveCouchDeploy } = require('./resolve-deploy-path.cjs');

let passed = 0;
let failed = 0;
function ok(name, cond, detail) {
  if (cond) {
    passed++;
    console.log('  ok', name);
  } else {
    failed++;
    console.error('  FAIL', name, detail || '');
  }
}

async function run() {
  console.log('--- smoke-family-planner: pure helpers + cross-repo push/planner sentinels ---');
  const root = path.resolve(__dirname, '..');
  const mod = await import(pathToFileURL(path.join(root, 'js', 'family-planner.js')).href);

  // 1. Recurring occurrence expansion + skippedDates
  const now = Date.UTC(2026, 11, 14, 18, 0, 0); // Mon Dec 14, 2026 18:00 UTC (1pm EST)
  const fridaySeries = {
    id: 'series_fri',
    status: 'active',
    daysOfWeek: [5], // Friday
    timeOfDay: '20:00',
    timezone: 'America/New_York',
    titleType: 'untitled',
    label: 'Friday Family Movie Night',
    skippedDates: ['2026-12-25'],
    memberUids: ['u1', 'u2']
  };
  const occs = mod.expandSeriesOccurrences(fridaySeries, now, 14);
  ok('expandSeriesOccurrences returns Dec 18 and skips Dec 25', occs.length === 1 && occs[0].dateKey === '2026-12-18', JSON.stringify(occs));
  ok('expandSeriesOccurrences uses deterministic series_<id>_<dateKey> wpId', occs[0].wpId === 'series_series_fri_2026-12-18');
  ok('expandSeriesOccurrences carries custom series.label', occs[0].titleName === 'Friday Family Movie Night');

  // 2. Schedule merge deduplicates materialized & cancelled instances
  const cancelledWp = { id: 'series_series_fri_2026-12-18', status: 'cancelled', startAt: occs[0].startAt };
  const mergedWhenCancelled = mod.buildUpcomingFamilySchedule([cancelledWp], [fridaySeries], now, 14);
  ok('cancelled materialized series instance suppresses virtual duplicate', mergedWhenCancelled.length === 0);

  const liveWp = {
    id: 'series_series_fri_2026-12-18',
    status: 'scheduled',
    startAt: occs[0].startAt,
    titleName: 'Friday Family Movie Night',
    seriesId: 'series_fri',
    hostId: 'm_u1',
    hostUid: 'u1',
    memberUids: ['u1', 'u2', 'u3'],
    participants: {
      m_u1: { name: 'Dad', rsvpStatus: 'in' },
      m_u2: { name: 'Kid', rsvpStatus: 'out' }
    }
  };
  const merged = mod.buildUpcomingFamilySchedule([liveWp], [fridaySeries], now, 14);
  ok('materialized series instance replaces virtual slot cleanly', merged.length === 1 && merged[0].kind === 'wp');

  // 3. RSVP counts accurately separate in / maybe / out / waiting
  const members = [
    { id: 'm_u1', uid: 'u1', name: 'Dad' },
    { id: 'm_u2', uid: 'u2', name: 'Kid' },
    { id: 'm_u3', uid: 'u3', name: 'Mom' }
  ];
  const counts = mod.getRsvpCounts(liveWp, members);
  ok('getRsvpCounts separates in/out/waiting', counts.in.length === 1 && counts.out.length === 1 && counts.waiting.length === 1);
  ok('getMyRsvpStatus detects out', mod.getMyRsvpStatus(liveWp, 'm_u2') === 'out');
  ok('getMyRsvpStatus detects waiting as null', mod.getMyRsvpStatus(liveWp, 'm_u3') === null);

  // 4. A2 Permission model: host or parent direct edit; others propose
  ok('host can directly alter', mod.canDirectlyAlterNight(liveWp, 'u1', false) === true);
  ok('parent can directly alter even if not host', mod.canDirectlyAlterNight(liveWp, 'u3', true) === true);
  ok('non-host non-parent cannot directly alter (must propose)', mod.canDirectlyAlterNight(liveWp, 'u2', false) === false);

  // 5. Action popup queue priority: proposal > changed > 48h rsvp-checkin
  const soonWp = {
    id: 'wp_soon',
    status: 'scheduled',
    startAt: now + 6 * 60 * 60 * 1000,
    titleName: 'Inside Out 2',
    hostId: 'm_u1',
    hostUid: 'u1',
    memberUids: ['u1', 'u2', 'u3'],
    participants: { m_u1: { name: 'Dad', rsvpStatus: 'in' } },
    lastChange: { byId: 'm_u1', byUid: 'u1', byName: 'Dad', kind: 'rescheduled', summary: 'Dad moved Inside Out 2 to 8:30 PM', at: now - 1000 },
    changeProposals: {
      p1: { id: 'p1', status: 'open', proposedBy: 'm_u2', proposedByName: 'Kid', summary: 'Kid suggested 9:00 PM', createdAt: now - 500, votes: { m_u2: 'yes' } }
    }
  };
  const queueForMom = mod.buildFamilyActionQueue([soonWp], [], 'm_u3', 'u3', true, now);
  ok('action queue orders proposal -> changed -> rsvp-checkin',
    queueForMom.length === 3 && queueForMom[0].type === 'proposal' && queueForMom[1].type === 'changed' && queueForMom[2].type === 'rsvp-checkin',
    JSON.stringify(queueForMom.map(x => x.type)));

  // 5b. Smart context-aware Tonight priority (A1)
  ok('shouldWatchNightsLead returns true when night is within 24h or has open proposal',
    mod.shouldWatchNightsLead([soonWp], [], 'm_u3', 'u3', true, now) === true);
  ok('shouldWatchNightsLead returns false when next night is 4+ days out with no pending actions',
    mod.shouldWatchNightsLead([], [fridaySeries], 'm_u1', 'u1', true, now) === false);

  // 5c. Countdown badges & RFC 5545 Apple Calendar (.ics) export
  const liveBadge = mod.formatCountdownBadge(now - 5 * 60000, 'active', now, 'America/New_York');
  ok('formatCountdownBadge marks active night LIVE NOW', liveBadge.label === 'LIVE NOW' && liveBadge.tone === 'live');
  const soonBadge = mod.formatCountdownBadge(now + 45 * 60000, 'scheduled', now, 'America/New_York');
  ok('formatCountdownBadge marks <1h night in minutes', soonBadge.label === 'In 45m' && soonBadge.tone === 'today');
  const multiDayBadge = mod.formatCountdownBadge(now + 5 * 24 * 3600000, 'scheduled', now, 'America/New_York');
  ok('formatCountdownBadge marks multi-day night in days', multiDayBadge.label === 'In 5 days' && multiDayBadge.tone === 'upcoming');
  const ics = mod.buildNightIcsContent({ id: 'wp_test_1', title: 'American Idol', startAt: now + 3600000, url: 'https://couchtonight.app/app?wp=wp_test_1' });
  ok('buildNightIcsContent produces valid VCALENDAR/VEVENT with VALARM',
    ics.includes('BEGIN:VCALENDAR') && ics.includes('SUMMARY:Couch: American Idol') && ics.includes('TRIGGER:-PT30M') && ics.includes('END:VCALENDAR'));

  // 6. Source sentinels across couch + couch-deploy
  const appHtml = fs.readFileSync(path.join(root, 'app.html'), 'utf8');
  ok('app.html has #notif-bell-btn', appHtml.includes('id="notif-bell-btn"'));
  ok('app.html has #family-planner-strip', appHtml.includes('id="family-planner-strip"'));
  ok('app.html has #plan-night-modal-bg', appHtml.includes('id="plan-night-modal-bg"'));
  ok('app.html has #alter-night-modal-bg', appHtml.includes('id="alter-night-modal-bg"'));
  ok('app.html has #family-action-popup-bg', appHtml.includes('id="family-action-popup-bg"'));

  const appJs = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
  ok('app.js wires iOS native FCM bridge', appJs.includes('hasIosNativePush') && appJs.includes('saveIosFcmToken'));
  ok('app.js wires unified handleAppDeepLink', appJs.includes('function handleAppDeepLink'));

  const deployInfo = resolveCouchDeploy();
  if (deployInfo && deployInfo.root) {
    const fnIndex = fs.readFileSync(path.join(deployInfo.root, 'functions', 'index.js'), 'utf8');
    ok('functions/index.js sends FCM via admin.messaging()', fnIndex.includes('admin.messaging()') && fnIndex.includes('memberData.fcmTokens'));
    ok('functions/index.js handles changeProposals & watchpartyChanged', fnIndex.includes("eventType: 'changeProposal'") && fnIndex.includes("eventType: 'watchpartyChanged'"));
  }

  console.log(`--- ${passed} passed, ${failed} failed ---`);
  if (failed > 0) process.exit(1);
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
