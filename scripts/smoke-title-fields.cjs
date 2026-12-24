'use strict';

// Smoke contract: title records have a dependable shape by the time a screen sees them.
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
  console.log('--- smoke-title-fields: title records are tidied on arrival ---');
  const root = path.resolve(__dirname, '..');
  const { cleanImageUrl, cleanTitle, cleanTitleHolder } = await import(pathToFileURL(path.join(root, 'js', 'title-fields.js')).href);

  // Ordinary addresses must come through unchanged, or posters go missing.
  const tmdb = 'https://image.tmdb.org/t/p/w200/8Gxv8gSFCU0XGDykEGv7zR1n2ua.jpg';
  ok('TMDB poster unchanged', cleanImageUrl(tmdb) === tmdb);
  ok('address with a query unchanged', cleanImageUrl('https://img.example/p?id=7&w=200') === 'https://img.example/p?id=7&w=200');
  ok('address with brackets still points at the same picture',
    cleanImageUrl('https://img.example/Alien_(film).jpg') === 'https://img.example/Alien_%28film%29.jpg');
  ok('plain http address kept', cleanImageUrl(' http://img.example/a.jpg ') === 'http://img.example/a.jpg');
  for (const junk of ['', null, undefined, 7, {}, 'poster.jpg', 'javascript:void 0', 'data:text/html,x']) {
    ok(`not a picture address: ${JSON.stringify(junk)}`, cleanImageUrl(junk) === '');
  }
  const odd = [
    `https://img.example/a.jpg');x:y('`, 'https://img.example/a.jpg" x="y', 'https://img.example/a.jpg?q=\'")<b>',
    'https://img.example/&#39;&#41;;x:y', 'https://img.example/a\\27.jpg', 'https://img.example/a\n.jpg', 'https://img.example/a?`b`#\')'
  ];
  for (const url of odd) {
    const out = cleanImageUrl(url);
    ok(`no quotes, brackets or spaces survive: ${JSON.stringify(url)}`, /^https:\/\/img\.example\//.test(out) && !/[\s'"`()<>\\;#]/.test(out), out);
  }

  const good = {
    id: 'tmdb_1', name: `Ocean's "8" <Two>`, year: '2018', kind: 'TV', runtime: 110, seasons: 2, poster: tmdb, backdrop: tmdb,
    providers: [{ name: 'Netflix', logo: tmdb }], cast: [{ name: 'A', photo: '' }], votes: { m_a: 'yes' },
    similar: [{ id: 'tmdb_2', name: 'B', poster: tmdb }], progress: { m_a: { season: 1, episode: 2, updatedAt: 9 } },
    diary: [{ id: 'd1', date: '2026-01-01' }], nextEpisode: { season: 2, episode: 1, airDate: '2026-02-01' }, moods: ['cozy']
  };
  ok('an ordinary title is unchanged', JSON.stringify(cleanTitle(good, 'tmdb_1')) === JSON.stringify(good));
  ok('a title with few fields gains none', JSON.stringify(cleanTitle({ id: 'manual_1_a', name: 'X', poster: '', runtime: null }, 'manual_1_a'))
    === JSON.stringify({ id: 'manual_1_a', name: 'X', poster: '', runtime: null }));

  const messy = cleanTitle({
    id: `x');y('`, name: 'M', runtime: '<b>', seasons: '3', poster: `https://img.example/');x('`,
    providers: [{ name: 'N', logo: '" x="' }, null], rentProviders: 'none', cast: [{ photo: 'x' }],
    similar: [{ id: `a'b`, name: 'S' }, { id: 'tmdb_9', name: 'T' }],
    progress: { m_a: { season: '<b>', episode: '4' } }, diary: [{ id: `d'1` }], nextEpisode: { season: '<i>', episode: 2 }
  }, 'tmdb_5');
  ok('the record\'s own id wins', messy.id === 'tmdb_5');
  ok('counts are numbers or empty', messy.runtime === null && messy.seasons === 3 && messy.progress.m_a.season === null
    && messy.progress.m_a.episode === 4 && messy.nextEpisode.season === null);
  ok('lists hold only usable entries', messy.providers.length === 1 && messy.providers[0].logo === '' && messy.rentProviders.length === 0
    && messy.cast[0].photo === '' && messy.similar.length === 1 && messy.diary[0].id === '');
  ok('a record with an unusable id is skipped', cleanTitle({ name: 'M' }, `a'b`) === null);

  const night = cleanTitleHolder({ id: 'x', titleId: `a'b`, titlePoster: `https://img.example/')`, titleName: `Ocean's` }, 'wp_1');
  ok('watch nights and plans are tidied too', night.id === 'wp_1' && night.titleId === null && night.titlePoster === 'https://img.example/%27%29' && night.titleName === `Ocean's`);

  // The tidying only helps if every live list goes through it.
  const app = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
  ok('titles, plans and watch nights all pass through on arrival',
    /state\.titles = s\.docs\.map\(d => cleanTitle\(/.test(app) && /state\.intents = s\.docs\.map\(d => cleanTitleHolder\(/.test(app)
    && /state\.watchparties = s\.docs\.map\(d => cleanTitleHolder\(/.test(app));

  console.log(`--- ${passed} passed, ${failed} failed ---`);
  if (failed > 0) process.exit(1);
}

run().catch(err => { console.error(err); process.exit(1); });
