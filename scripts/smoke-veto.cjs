'use strict';

// Smoke contract: passing on a title works at any point in the evening, including as the
// very first thing anyone does. Runs the app's real submitVeto against a tiny stand-in for
// the database that, like the real one, refuses to update a record that does not exist.
const fs = require('fs');
const path = require('path');

let passed = 0;
let failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ok', name); }
  else { failed++; console.error('  FAIL', name, detail || ''); }
}

const appSource = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const submitSource = (appSource.match(/^window\.submitVeto = async function\(\) \{\n[\s\S]*?^\};/m) || [''])[0];

const clone = (x) => JSON.parse(JSON.stringify(x));
function put(target, dottedPath, value) {
  const keys = dottedPath.split('.');
  let at = target;
  for (const k of keys.slice(0, -1)) at = at[k] = at[k] || {};
  at[keys[keys.length - 1]] = clone(value);
}
const pick = (source, dottedPath) => dottedPath.split('.').reduce((at, k) => at[k], source);

// Returns { tonight, history, toasts } after one veto of 'tmdb_1' on top of `tonight`.
async function veto(tonight) {
  const db = { tonight, history: [] };
  const toasts = [];
  const window = {};
  const document = { getElementById: () => ({ value: ' not again ' }) };
  const api = {
    window, document,
    state: { me: { id: 'm_a' }, titles: [{ id: 'tmdb_1', name: 'Film One' }], session: null },
    guardReadOnlyWrite: () => false,
    writeAttribution: () => ({ actingUid: 'uidA', memberId: 'm_a', memberName: 'A' }),
    sessionRef: () => 'tonight',
    vetoHistoryRef: () => 'history',
    todayKey: () => '2026-01-01',
    updateDoc: async (ref, fields) => {
      if (!db[ref]) throw new Error('NOT_FOUND');
      for (const [k, v] of Object.entries(fields)) put(db[ref], k, v);
    },
    setDoc: async (ref, data, opts) => {
      if (!opts || !opts.mergeFields) { db[ref] = clone(data); return; }
      db[ref] = db[ref] || {};
      for (const f of opts.mergeFields) put(db[ref], f, pick(data, f));
    },
    addDoc: async (ref, data) => { db[ref].push(data); return { id: 'h' + db[ref].length }; },
    logActivity: () => {}, closeVetoModal: () => {}, showRespinShimmer: () => {}, setTimeout: () => {},
    flashToast: (msg) => toasts.push(msg)
  };
  new Function(...Object.keys(api), `let vetoTitleId = 'tmdb_1'; let vetoFromSpinResult = false; ${submitSource}`)(...Object.values(api));
  await window.submitVeto();
  return { ...db, toasts };
}

async function run() {
  console.log('--- smoke-veto: passing on a title for tonight ---');
  ok('found submitVeto in js/app.js', submitSource.length > 0);

  const first = await veto(null);
  ok('first veto of the evening saves with no error', first.toasts.length === 0, first.toasts.join());
  const entry = first.tonight && first.tonight.vetoes && first.tonight.vetoes.tmdb_1;
  ok('it is recorded under the right title and person', !!entry && entry.memberId === 'm_a' && entry.comment === 'not again');
  ok('the evening record says who wrote it, as the access rules require', !!first.tonight && first.tonight.actingUid === 'uidA');
  ok('it can be undone later (history link stored)', !!entry && entry.historyDocId === 'h1' && first.history.length === 1);

  const later = await veto({
    spinnerId: 'm_b', spinnerAt: 5,
    vetoes: { tmdb_2: { memberId: 'm_b', at: 1 }, tmdb_1: { memberId: 'm_b', managedMemberId: 'm_kid', at: 2 } }
  });
  ok('a later veto keeps the spin and other vetoes', later.tonight.spinnerAt === 5 && later.tonight.vetoes.tmdb_2.memberId === 'm_b');
  ok('a repeat veto replaces the old entry whole', later.tonight.vetoes.tmdb_1.memberId === 'm_a' && !('managedMemberId' in later.tonight.vetoes.tmdb_1));

  console.log(`--- ${passed} passed, ${failed} failed ---`);
  if (failed > 0) process.exit(1);
}

run().catch(err => { console.error(err); process.exit(1); });
