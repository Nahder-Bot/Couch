'use strict';

// Smoke contract for "3-2-1 Couch Runoff" pure helpers + app wiring sentinels.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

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
  console.log('--- smoke-runoff: 3-2-1 Couch Runoff pure logic + UI sentinels ---');
  const root = path.resolve(__dirname, '..');
  const mod = await import(pathToFileURL(path.join(root, 'js', 'runoff.js')).href);

  const t1 = { id: 'm1', name: 'Knives Out', watched: false };
  const t2 = { id: 'm2', name: 'Paddington 2', watched: false };
  const t3 = { id: 'm3', name: 'Spider-Verse', watched: false };
  const t4 = { id: 'm4', name: 'Spirited Away', watched: false };
  const t5 = { id: 'm5', name: 'Already Watched', watched: true };

  // 1. Pool priority & deduplication & watched exclusion
  const pool = mod.buildRunoffPool({
    matches: [t1, t2],
    considerable: [t2, t3],
    allTitles: [t1, t2, t3, t4, t5],
    isEligible: t => !t.watched
  });
  ok('buildRunoffPool deduplicates and excludes watched', pool.length === 4 && pool.map(p => p.title.id).join(',') === 'm1,m2,m3,m4');
  ok('buildRunoffPool preserves priority tiers', pool[0].tier === 'match' && pool[2].tier === 'considerable' && pool[3].tier === 'queue');

  // A child's unapproved request already has their yes vote, so it can arrive as a "match".
  const gated = mod.buildRunoffPool({
    matches: [{ ...t1, approvalStatus: 'pending' }, t2],
    considerable: [{ ...t3, approvalStatus: 'declined' }],
    allTitles: [t4],
    isEligible: t => !t.approvalStatus
  });
  ok('unapproved requests are never dealt, even as matches', gated.map(p => p.title.id).join(',') === 'm2,m4');

  // Same promise for Spin: run the app's real getCurrentMatches for a child alone on the couch.
  const appSource = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
  const matchesSource = (appSource.match(/^function getCurrentMatches\(\) \{\n[\s\S]*?^\}/m) || [''])[0];
  const yes = { votes: { m_kid: 'yes' } };
  const offered = new Function('state', 'isWatchedByCouch', 'titleMatchesProviders', 'tierFor', 'ageToMaxTier', 'getEffectiveTierCap', 'isHiddenByScope', 'isVetoed',
    `${matchesSource}; return getCurrentMatches();`)(
    {
      selectedMembers: ['m_kid'], couchMemberIds: ['m_kid'], members: [{ id: 'm_kid', age: 8 }], kidModeOverrides: new Set(),
      titles: [
        { id: 'asked', approvalStatus: 'pending', ...yes },
        { id: 'refused', approvalStatus: 'declined', ...yes },
        { id: 'approved', approvalStatus: 'approved', ...yes },
        { id: 'adults', approvalStatus: 'approved', scope: 'adults', ...yes },
        { id: 'plain', ...yes },
        { id: 'vetoed', ...yes }
      ]
    },
    () => false, () => true, () => null, () => 2, () => null, t => t.scope === 'adults', id => id === 'vetoed'
  ).map(t => t.id).join(',');
  ok('Spin only offers titles a parent has approved and nobody passed on tonight', offered === 'approved,plain', offered);

  // 2. Dealing hands & cycling without duplicates
  const d1 = mod.dealRunoffHand(pool, new Set(), 3);
  ok('dealRunoffHand deals 3 distinct titles', d1.hand.length === 3 && d1.hand[0].title.id === 'm1' && d1.hand[2].title.id === 'm3');
  const d2 = mod.dealRunoffHand(pool, d1.nextSeenIds, 3);
  ok('second deal leads with unseen 4th title and wraps cleanly', d2.hand.length === 3 && d2.hand[0].title.id === 'm4' && d2.wrapped === true);

  // 3. 3 -> 2 -> 1 elimination flow + winner crowning
  let s = mod.createRunoffSession(d1.hand);
  ok('initial session has 3 remaining and no winner', mod.getRemainingCandidates(s).length === 3 && s.winnerId === null);
  s = mod.eliminateRunoffCard(s, 'm1');
  ok('after 1 pass, 2 remain and no winner yet', mod.getRemainingCandidates(s).length === 2 && s.winnerId === null);
  s = mod.eliminateRunoffCard(s, 'm3');
  ok('after 2 passes, last survivor m2 is crowned winner', mod.getRemainingCandidates(s).length === 1 && s.winnerId === 'm2');

  // 4. Undo restores previous state and clears winner
  const undone = mod.undoRunoffStep(s);
  ok('undoRunoffStep clears winner and restores 2 candidates', undone.winnerId === null && mod.getRemainingCandidates(undone).length === 2);

  // 5. Direct pick crowns winner immediately from 2-card showdown
  const direct = mod.pickRunoffWinnerDirect(undone, 'm3');
  ok('pickRunoffWinnerDirect crowns chosen card immediately', direct.winnerId === 'm3' && mod.getRemainingCandidates(direct).length === 1);

  // 6. Source sentinels in app.html, js/app.js, css/app.css
  const appHtml = fs.readFileSync(path.join(root, 'app.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
  const appCss = fs.readFileSync(path.join(root, 'css', 'app.css'), 'utf8');
  ok('app.html has #runoff-modal-bg', appHtml.includes('id="runoff-modal-bg"'));
  ok('js/app.js imports js/runoff.js', appJs.includes("from './runoff.js'"));
  ok('js/app.js exposes openRunoffPicker', appJs.includes('window.openRunoffPicker'));
  ok('css/app.css styles .runoff-modal', appCss.includes('.runoff-modal'));

  console.log(`--- ${passed} passed, ${failed} failed ---`);
  if (failed > 0) process.exit(1);
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
