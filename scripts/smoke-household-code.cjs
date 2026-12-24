'use strict';

// Smoke contract: generated household codes are hard to guess and survive normalizeCode.
const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');

(async () => {
  const load = (f) => import(pathToFileURL(path.join(__dirname, '..', 'js', f)).href);
  const { makeHouseholdCode } = await load('household-code.js');
  const { normalizeCode } = await load('constants.js');

  const N = 50000;
  const seen = new Set();
  const lastChar = {};
  for (let i = 0; i < N; i++) {
    const c = makeHouseholdCode();
    assert.strictEqual(normalizeCode(c), c, `changed by normalizeCode: ${c}`);
    assert(c.length <= 20, `longer than the input box: ${c}`);
    assert(/^[A-Z]{4,7}[2-9A-HJKMNP-TV-Z]{6}$/.test(c), `unexpected shape: ${c}`);
    seen.add(c);
    lastChar[c.slice(-1)] = (lastChar[c.slice(-1)] || 0) + 1;
  }
  // ~8.7 billion codes: 50,000 draws should clash about 0.14 times.
  assert(seen.size >= N - 3, `${N - seen.size} repeats in ${N}`);
  const counts = Object.values(lastChar);
  assert.strictEqual(counts.length, 30);
  assert(Math.min(...counts) > (N / 30) * 0.8 && Math.max(...counts) < (N / 30) * 1.2, 'characters are not evenly picked');
  console.log('smoke-household-code: all checks passed');
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
