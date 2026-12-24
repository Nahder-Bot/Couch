'use strict';

// Smoke contract: when a parent acts for a child, that mark lasts for that one save. If it
// stays on the record, the access rules refuse everyone else's saves to it.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

let passed = 0;
let failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ok', name); }
  else { failed++; console.error('  FAIL', name, detail || ''); }
}

async function run() {
  console.log('--- smoke-acting-for: acting for a child lasts one save ---');
  const root = path.resolve(__dirname, '..');
  const { updateFields, setFields } = await import(pathToFileURL(path.join(root, 'js', 'acting-for.js')).href);
  const CLEAR = { clear: true };
  const clear = () => CLEAR;
  const self = { actingUid: 'u1', memberId: 'm_a', memberName: 'A' };
  const forKid = { ...self, memberId: 'm_kid', managedMemberId: 'm_kid' };

  ok('a save as yourself clears an old mark', updateFields({ votes: 1, ...self }, clear).managedMemberId === CLEAR);
  ok('a save for a child keeps the child', updateFields({ votes: 1, ...forKid }, clear).managedMemberId === 'm_kid');
  const plain = { services: ['Netflix'] };
  ok('an unsigned save (your own profile, say) is untouched', updateFields(plain, clear) === plain);
  ok('the caller\'s data is not changed', (() => { const d = { ...self }; updateFields(d, clear); return !('managedMemberId' in d); })());

  let [data, opts] = setFields({ spin: 1, ...self }, { merge: true }, clear);
  ok('a merging save clears it too', data.managedMemberId === CLEAR && opts.merge === true);
  const fields = ['vetoes.t1', 'actingUid'];
  [data, opts] = setFields({ vetoes: {}, ...self }, { mergeFields: fields }, clear);
  ok('a save of named fields names the mark as well', data.managedMemberId === CLEAR && opts.mergeFields.join() === 'vetoes.t1,actingUid,managedMemberId' && fields.length === 2);
  [data, opts] = setFields({ vetoes: {}, ...forKid }, { mergeFields: ['vetoes.t1', 'managedMemberId'] }, clear);
  ok('named fields for a child stay as they are', data.managedMemberId === 'm_kid' && opts.mergeFields.length === 2);
  [data] = setFields({ name: 'New', ...self }, undefined, clear);
  ok('a brand new record is untouched', !('managedMemberId' in data));

  // It only helps if every save goes through it.
  const source = (f) => fs.readFileSync(path.join(root, 'js', f), 'utf8');
  const firebase = source('firebase.js');
  ok('firebase.js sends both kinds of save through it',
    /firestoreUpdateDoc\(ref, updateFields\(data, deleteField\)/.test(firebase) && /setFields\(data, options, deleteField\)/.test(firebase));
  const strays = fs.readdirSync(path.join(root, 'js')).filter(f => f.endsWith('.js') && f !== 'firebase.js' && /firebase-firestore\.js/.test(source(f)));
  ok('no other file talks to the database directly', strays.length === 0, strays.join());
  ok('no batched saves skip it', !/writeBatch\(/.test(source('app.js')));

  console.log(`--- ${passed} passed, ${failed} failed ---`);
  if (failed > 0) process.exit(1);
}

run().catch(err => { console.error(err); process.exit(1); });
