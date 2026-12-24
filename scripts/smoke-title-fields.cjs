'use strict';

// Smoke contract: household records have a dependable shape by the time a screen sees them.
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
  console.log('--- smoke-title-fields: household records are tidied on arrival ---');
  const root = path.resolve(__dirname, '..');
  const { cleanImageUrl, cleanColor, cleanTitle, cleanTitleHolder, cleanMember, cleanRecord } = await import(pathToFileURL(path.join(root, 'js', 'title-fields.js')).href);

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

  const plan = cleanTitleHolder({ rsvps: { m_a: { value: 'yes' }, [`b'c`]: {} }, participants: { m_a: { name: 'A', teamColor: 'x;y' }, [`b"c`]: {} },
    changeProposals: { p1: { createdAt: '5' }, [`p'2`]: {} }, lastChange: { at: `1'`, byName: 'A' }, sportEvent: { homeTeamColor: '#fff', awayTeamColor: 'url(x)' } }, 'wp_2');
  ok('people, replies and suggestions on them are kept by plain id', [plan.rsvps, plan.participants, plan.changeProposals].every(m => Object.keys(m).length === 1)
    && plan.participants.m_a.teamColor === '#888' && plan.changeProposals.p1.createdAt === 5 && plan.lastChange.at === null
    && plan.sportEvent.homeTeamColor === '#fff' && plan.sportEvent.awayTeamColor === '#888');

  for (const c of ['#e8a04a', '#fff', 'd97757', 'tomato', 'rgb(1, 2, 3)', 'hsl(20 40% 50%)', 'var(--ink-dim)']) ok(`colour unchanged: ${c}`, cleanColor(c) === c);
  for (const c of ['red;x:y', 'url(https://img.example/a)', '#fff" x="', '', null, 7, {}, 'var(--a);b']) ok(`not a colour: ${JSON.stringify(c)}`, cleanColor(c) === '#888');

  const ana = { id: 'm_1', uid: 'u1', name: `Ana "A" O'Neil`, color: '#d97757', age: 9, avatar: '🦊', bio: 'Hi <3', services: ['Netflix'], isParent: false };
  ok('an ordinary member is unchanged', JSON.stringify(cleanMember(ana, 'm_1')) === JSON.stringify(ana));
  ok('a member with few fields gains none', JSON.stringify(cleanMember({ id: 'm_2', name: 'B' }, 'm_2')) === JSON.stringify({ id: 'm_2', name: 'B' }));
  const oddMember = cleanMember({ id: 'm_1', name: 7, color: 'red;x', age: '<b>' }, 'm_3');
  ok('a member\'s own record id, colour and age', oddMember.id === 'm_3' && oddMember.color === '#888' && oddMember.age === null && oddMember.name === '7');
  ok('a member with an unusable id is skipped', cleanMember({ name: 'B' }, `m'1`) === null);

  const note = { id: 'c1', authorId: 'm_1', body: `It's "fine" <3`, createdAt: 5 };
  ok('an ordinary comment is unchanged', JSON.stringify(cleanRecord(note, 'c1')) === JSON.stringify(note));
  const act = cleanRecord({ id: 'other', ts: `1'`, stars: '4', actorId: `m'1`, actorName: 'A' }, 'a1');
  ok('activity ids and times are plain', act.id === 'a1' && act.ts === null && act.stars === 4 && act.actorId === '');
  ok('a record with an unusable id is skipped (lists, comments, weekly nights)', cleanRecord({ name: 'L' }, `l');x('`) === null);

  const rated = cleanTitle({ reviews: { m_a: { body: 'x' }, [`m'b`]: {} }, ratings: { m_a: { score: 8, stars: '4' }, m_b: { stars: '<b>' } } }, 'tmdb_6');
  ok('reviews and ratings too', Object.keys(rated.reviews).join() === 'm_a' && rated.ratings.m_a.score === 8 && rated.ratings.m_a.stars === 4 && rated.ratings.m_b.stars === null);

  // The tidying only helps if every live list goes through it.
  const app = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
  ok('titles, plans and watch nights all pass through on arrival',
    /state\.titles = s\.docs\.map\(d => cleanTitle\(/.test(app) && /state\.intents = s\.docs\.map\(d => cleanTitleHolder\(/.test(app)
    && /state\.watchparties = s\.docs\.map\(d => cleanTitleHolder\(/.test(app));

  ok('members, comments, activity, lists and weekly nights do too',
    /state\.members = s\.docs\.map\(d => cleanMember\(/.test(app) && /existingRaw = snap\.docs\.map\(d => cleanMember\(/.test(app)
    && ['const comments = snap', 'recentActivity = snap', 'allLists = snap', 'state.series = s'].every(s => app.includes(s + '.docs.map(d => cleanRecord(')));
  // Text fields are escaped where they are printed. These once were not.
  const raw = app.match(/>\$\{(m|c)\.name\}<|>\$\{r\.(emoji|value)[^}]*\}<|>\$\{g\.name[^}]*\}<|>\$\{who\}<|>\$\{wp\.sportEvent\.[^}]*\}<|>\$\{p\.topGenre\.name\}</g);
  ok('names, reactions and replies are escaped where they are printed', !raw, raw && raw.join(' '));

  console.log(`--- ${passed} passed, ${failed} failed ---`);
  if (failed > 0) process.exit(1);
}

run().catch(err => { console.error(err); process.exit(1); });
