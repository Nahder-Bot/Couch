'use strict';

// Smoke contract: every on-page button calls something that exists. Code written inside
// onclick="..." only sees what the page exposes on `window`; a function that stays private
// to a module makes the button silently do nothing.
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');
let passed = 0;
let failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ok', name); }
  else { failed++; console.error('  FAIL', name, detail || ''); }
}

// Words the browser itself provides inside a handler.
const BUILT_IN = new Set(('this event window document location navigator console history localStorage sessionStorage '
  + 'if else return true false null undefined new typeof void var let const try catch function async await '
  + 'parseInt parseFloat Number String Boolean Date Math JSON Array Object encodeURIComponent decodeURIComponent '
  + 'setTimeout clearTimeout requestAnimationFrame alert confirm prompt open close print').split(' '));

// Drops ${...} (filled in when the button is drawn), allowing for nested braces.
function dropFilledIn(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '$' && text[i + 1] === '{') {
      let depth = 1; i += 2;
      while (i < text.length && depth) { if (text[i] === '{') depth++; if (text[i] === '}') depth--; i++; }
      i--; out += ' 0 ';
    } else out += text[i];
  }
  return out;
}

function namesUsed(source) {
  const found = new Map();
  for (const m of dropFilledIn(source).matchAll(/[\s"'`]on(?:click|change|input|keydown|keyup|submit|error|load|focus|blur|touchstart|touchend|pointerdown)="([^"]*)"/g)) {
    const code = m[1].replace(/\/\*[\s\S]*?\*\//g, '') // comments
      .replace(/\\'' \+ [\s\S]*? \+ '\\'/g, '0') // buttons built with '...' + value + '...'
      .replace(/&quot;|&#39;/g, "'").replace(/'[^']*'/g, '0') // text
      .replace(/([{,]\s*)[\w$]+\s*:/g, '$1'); // option names: { manual: true }
    for (const n of code.matchAll(/(^|[^.\w$])([A-Za-z_$][\w$]*)/g)) if (!BUILT_IN.has(n[2])) found.set(n[2], m[1]);
  }
  return found;
}

console.log('--- smoke-button-handlers: every button calls something that exists ---');
const modules = fs.readdirSync(path.join(root, 'js')).filter(f => f.endsWith('.js') && !f.endsWith('.test.js')).map(f => 'js/' + f);
const app = ['app.html', ...modules].map(read).join('\n');
const pages = { app, 'rsvp.html': read('rsvp.html'), 'landing.html': read('landing.html') };
for (const [page, source] of Object.entries(pages)) {
  const exposed = new Set([...source.matchAll(/window\.([A-Za-z_$][\w$]*)\s*=(?!=)/g)].map(m => m[1]));
  const used = namesUsed(source);
  const missing = [...used].filter(([n]) => !exposed.has(n));
  ok(`${page}: ${used.size} names used by buttons are all reachable`, missing.length === 0,
    missing.map(([n, code]) => `\n    ${n}  in  ${code.slice(0, 110)}`).join(''));
}
// data-action="back" steps back in the browser, which can leave Couch. A button that also has
// its own onclick would do both.
const both = (app.match(/<[a-z]+\b[^>]*>/g) || []).filter(t => /data-action="back"/.test(t) && /\sonclick=/.test(t));
ok('no button both does its own thing and steps back', both.length === 0, '\n    ' + both.join('\n    ').slice(0, 300));
ok('the scan is finding buttons', namesUsed(app).size > 100);

console.log(`--- ${passed} passed, ${failed} failed ---`);
if (failed > 0) process.exit(1);
