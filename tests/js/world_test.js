// World (world.js), drawn from a small saved World snapshot (world_fixture.json, as FIXTURE): every panel renders
// without an error and shows what it should, a part that failed or wasn't saved says so, and text and links from
// feeds can't add HTML or a script link. Loading goes through promises, which jsc settles after the last line, so
// the file ends by running the loading tests and then done().
NOW = FIXTURE.savedAt;
var location = {href: 'https://pulse.test/'};
var errors = [];
var console = {error: (...a) => { errors.push(a.map(x => x && x.message ? x.message : String(x)).join(' ')); }, log: print};
// jsc has no URL: a stand-in with what world.js reads (protocol and href) and the query, for the fake server below.
var URL = class {
  constructor(u, base){
    u = String(u);
    const m = /^([a-z][a-z0-9+.-]*:)/i.exec(u);
    if (m){ this.protocol = m[1].toLowerCase(); this.href = u; }
    else if (base){ const b = new URL(base); this.protocol = b.protocol; this.href = b.href.replace(/[^/]*$/, '') + u.replace(/^\//, ''); }
    else throw new TypeError('Invalid URL');
    const q = new Map(), i = this.href.indexOf('?');
    if (i >= 0) for (const kv of this.href.slice(i + 1).split('#')[0].split('&')){ const [k, v] = kv.split('='); q.set(decodeURIComponent(k), decodeURIComponent(v || '')); }
    this.searchParams = {get: k => q.has(k) ? q.get(k) : null};
  }
};
var docClicks = [];
document.addEventListener = (type, f) => { if (type === 'click') docClicks.push(f); };

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const sgn = n => n > 0 ? '+' : n < 0 ? '−' : '';
const money = n => n == null ? '—' : n.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const pct = n => n == null ? '—' : sgn(n) + Math.abs(n).toFixed(2) + '%';
const cls = n => n > 0 ? 'up' : n < 0 ? 'down' : '';
const fLocalD = new Intl.DateTimeFormat('en-US', {weekday: 'short', month: 'short', day: 'numeric'});
const isoDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const parts = ['drivers', 'prices', 'odds', 'econ', 'calendar', 'trends', 'hazards', 'sources'];

// A World page. snap: the shared copy (World reads its saved data and times); answers: what /api/world returns.
function world(opts){
  opts = opts || {};
  const dom = makeDom(), asked = [];
  const S = {viewTab: opts.view || 'stock', set: {speed: 'live'}};
  const getJSON = url => { asked.push(url);
    const u = new URL(url, 'https://pulse.test'), k = u.searchParams.get('part') + (u.searchParams.get('cat') ? ':' + u.searchParams.get('cat') : '');
    const a = (opts.answers || {})[k];
    return a ? Promise.resolve(JSON.parse(JSON.stringify(a))) : Promise.reject(new Error(opts.snap ? 'Not in snapshot' : 'Request failed')); };
  docClicks = [];
  const W = window.PulseWorld({S, $: dom.$, esc, getJSON, money, pct, cls, SNAP: opts.snap || null, fLocalD, isoDay,
    canOpen: s => !opts.only || opts.only.includes(s), LIVE_ONLY: 'Live app only'});
  return {W, $: dom.$, S, asked, click: target => docClicks.forEach(f => f({target}))};
}
// A click target inside World: closest() finds the World card and the given data- attribute.
const target = (attr, val) => ({closest: sel => sel === '.wsec' ? {} : sel === '[data-' + attr + ']' ? {dataset: {[attr]: val}} : null});
const fill = (W, extra) => { for (const p of parts) W.data[p] = JSON.parse(JSON.stringify(FIXTURE[p])); Object.assign(W.data, extra || {}); };

test('every panel renders from saved data without an error', () => {
  const p = world({snap: {savedAt: FIXTURE.savedAt}});
  fill(p.W, {'news:world': FIXTURE['news:energy']});
  p.W.show();
  eq(errors, [], 'errors');
  const h = id => p.$(id).innerHTML;
  ok(h('#wDrivers').includes(esc(FIXTURE.drivers.themes[0].name)), 'the busiest theme');
  ok(/class="theme"/.test(h('#wDrivers')) && h('#wDrivers').includes('stories'), 'theme cards');
  ok(h('#wPrices').includes('<svg') && h('#wPrices').includes('The yield curve'), 'the yield curve');
  ok(h('#wPrices').includes('class="wcell"'), 'price tiles');
  ok(h('#wOdds').includes(esc(FIXTURE.odds.markets[0].title)) && /\d+%</.test(h('#wOdds')), 'odds with chances');
  ok(h('#wEcon').includes('class="stat"') && h('#wEcon').includes('World Bank'), 'figures and the world table');
  ok(h('#wCal').includes('Fed interest-rate decision'), 'the Fed meeting');
  ok(h('#wCal').includes('class="wday"'), 'days');
  ok(h('#wTrends').includes('class="wlist"'), 'trend lists');
  ok(h('#wHaz').includes(esc(FIXTURE.hazards.events[0].title)), 'the top alert');
  ok(h('#wSrc').includes('news feeds') && h('#wSrc').includes('<details>'), 'the source list');
  ok(h('#wNews').includes('class="nl"') && h('#wnChips').includes('data-wpub="All"'), 'headlines and publisher chips');
});

test('times in the shared copy are counted from when it was saved', () => {
  const p = world({snap: {savedAt: FIXTURE.savedAt}});
  NOW = FIXTURE.savedAt + 30 * 864e5;               // a month later, the saved headlines still read as fresh
  fill(p.W, {'news:world': FIXTURE['news:energy']});
  p.W.show();
  NOW = FIXTURE.savedAt;
  ok(!/\b30d ago\b/.test(p.$('#wNews').innerHTML), 'ages from the save, not from today');
  ok(p.$('#wpNote').textContent.startsWith('Saved '), 'the price note says when it was saved');
});

test('a part that was not saved, or did not load, says so', () => {
  const s = world({snap: {savedAt: FIXTURE.savedAt}});
  s.W.data.odds = {failed: true, missing: true};
  s.W.show();
  ok(s.$('#wOdds').innerHTML.includes('not saved in this shared copy'), s.$('#wOdds').innerHTML);
  const l = world();
  l.W.data.calendar = {failed: true, missing: false};
  l.W.show();
  ok(l.$('#wCal').innerHTML.includes('Could not load the calendar right now'), l.$('#wCal').innerHTML);
});

test('a list of sources that failed still shows the rest, and names them', () => {
  const p = world();
  fill(p.W);
  p.W.data.econ = Object.assign({}, FIXTURE.econ, {failed: ['World Bank', 'Freddie Mac']});
  p.W.show();
  ok(p.$('#wEcon').innerHTML.includes('class="stat"'), 'the figures that did answer');
  ok(p.$('#wEcon').innerHTML.includes('Not answering right now: World Bank, Freddie Mac'), 'the ones that did not');
});

test('a disaster that names itself is not named twice, and a long one says when it began', () => {
  const p = world();
  fill(p.W);
  p.W.data.hazards = {asOf: NOW, failed: [], events: [
    {kind: 'Drought', title: 'Drought in Aruba, Brazil', place: 'Aruba, Brazil', level: 'orange', time: Date.UTC(2022, 8, 21), link: 'https://www.gdacs.org/'},
    {kind: 'Tropical storm', title: 'Tropical storm Ana', place: 'Atlantic or East Pacific', level: 'yellow', time: NOW - 3 * 3600e3, link: 'https://www.nhc.noaa.gov/'},
    {kind: 'Earthquake', title: '5 km SW of Manhattan Beach, CA', place: '', level: 'green', time: NOW - 2 * 864e5, link: 'https://earthquake.usgs.gov/'}]};
  p.W.show();
  eq(errors, [], 'errors');
  const h = p.$('#wHaz').innerHTML;
  ok(h.includes('>Drought in Aruba, Brazil<') && !h.includes('Drought: Drought'), 'the drought is named once: ' + h.slice(0, 300));
  ok(h.includes('since Sep 2022'), 'the drought says when it began');
  ok(h.includes('>Tropical storm Ana<') && h.includes('3h ago'), 'the storm is named once, with its age');
  ok(h.includes('Earthquake: 5 km SW of Manhattan Beach, CA') && h.includes('2d ago'), 'an earthquake still says what it is');
});

test('text and links from feeds cannot add HTML or script links', () => {
  const p = world();
  const bad = '<img src=x onerror=alert(1)>';
  fill(p.W, {'news:world': Object.assign({}, FIXTURE['news:energy'], {items: [
    {title: bad, link: 'javascript:alert(1)', source: 'Evil "Times"', time: NOW - 60000, outlets: 1},
    {title: 'Fine', link: 'https://example.com/a?b=1&c="2"', source: 'Good', time: NOW - 60000, outlets: 2}]})});
  p.W.data.drivers.themes[0].items[0] = {title: bad, link: 'data:text/html,hi', source: bad, time: NOW, outlets: 1};
  p.W.data.hazards.events[0] = Object.assign({}, p.W.data.hazards.events[0], {title: bad, level: 'red" onclick="x', link: 'javascript:x'});
  p.W.show();
  eq(errors, [], 'errors');
  for (const id of ['#wNews', '#wDrivers', '#wHaz', '#wnChips']){
    const h = p.$(id).innerHTML;
    ok(!h.includes('<img'), id + ' let a tag through');
    ok(!/href="(javascript|data):/i.test(h), id + ' let a script link through');
    ok(!h.includes('" onclick="'), id + ' let an attribute through');
  }
  ok(p.$('#wNews').innerHTML.includes('href="https://example.com/a?b=1&amp;c='), 'a good link is kept, escaped');
  ok(!p.$('#wNews').innerHTML.includes('c="2"'), 'a quote in a link cannot end the attribute');
});

test('funds open in Pulse; a ticker the shared copy lacks is marked instead', () => {
  const p = world({snap: {savedAt: FIXTURE.savedAt}, only: ['XLE']});
  fill(p.W);
  p.W.data.prices = {asOf: NOW, groups: [{id: 'funds', name: 'Sector funds', rows: [
    {symbol: 'XLE', name: 'Energy', price: 90.1, changePct: 1.2, open: true},
    {symbol: 'XLK', name: 'Technology', price: 230.5, changePct: -0.4, open: true}]}], spreads: []};
  p.W.data.calendar = {asOf: NOW, fed: [], macro: [], ipos: [], earnings: [
    {date: new Date(NOW).toLocaleDateString('en-CA', {timeZone: 'America/New_York'}), symbol: 'ZZZZ', name: 'Zed', when: 'after the close'}]};
  p.W.show();
  ok(p.$('#wPrices').innerHTML.includes('data-sym="XLE"'), 'a saved fund opens');
  ok(!p.$('#wPrices').innerHTML.includes('data-sym="XLK"'), 'an unsaved fund does not');
  ok(p.$('#wCal').innerHTML.includes('class="wsym nolink"'), 'an unsaved ticker is marked');
});

const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
test('the Fed decision shows once, with its time from the economic calendar', () => {
  const p = world({snap: {savedAt: FIXTURE.savedAt}});
  const day = new Date(NOW + 3 * 864e5).toLocaleDateString('en-CA', {timeZone: 'America/New_York'});
  p.W.data.calendar = {asOf: NOW, earnings: [], ipos: [],
    fed: [{date: day, title: 'Fed rate decision', detail: 'Prediction markets: Hold 80%', link: 'https://www.federalreserve.gov/'}],
    macro: [{date: day, time: '14:00', event: 'Fed Interest Rate Decision', previous: '4.00%'},
            {date: day, time: '14:00', event: 'FOMC Statement'}, {date: day, time: '14:30', event: 'FOMC Press Conference'}]};
  p.W.show();
  const h = p.$('#wCal').innerHTML;
  eq((h.match(/Fed interest-rate decision|Fed Interest Rate Decision|FOMC Statement/g) || []).length, 1, 'Fed rows');
  ok(h.includes('2:00 PM ET · Prediction markets: Hold 80%'), 'with its time');
  ok(h.includes('FOMC Press Conference'), 'the press conference stays');
});

async function loading(){
  // Opening World asks for every part, and the news for the chosen area, whose reply also lists the areas.
  const answers = {'news:world': Object.assign({}, FIXTURE['news:energy'], {cat: 'world'}), 'news:energy': FIXTURE['news:energy']};
  for (const k of parts) answers[k] = FIXTURE[k];
  const p = world({view: 'world', answers});
  const asked = () => p.asked.map(u => { const q = new URL(u, 'https://pulse.test').searchParams; return q.get('part') + (q.get('cat') ? ':' + q.get('cat') : ''); });
  p.W.show();
  await settle();
  test('opening World loads every part, each once (the source list again after the news themes)', () => {
    const got = asked();
    for (const k of parts.concat('news:world')) ok(got.includes(k), 'asked for ' + k);
    for (const k of got) ok(k === 'sources' || got.filter(x => x === k).length === 1, k + ' asked twice');
    eq(errors, [], 'errors');
  });
  test('the areas come from the news reply', () => {
    ok(p.$('#wnCats').innerHTML.includes('data-wcat="energy"'), 'area chips');
    ok(p.$('#wnCats').innerHTML.includes('data-wcat="world" class="on"'), 'the first area chosen');
  });
  p.click(target('wcat', 'energy'));
  test('picking an area shows it at once and loads its headlines', () => {
    ok(p.$('#wnCats').innerHTML.includes('data-wcat="energy" class="on"'), 'energy chosen');
    ok(p.$('#wNews').innerHTML.includes('Loading'), 'loading');
  });
  await settle();
  test('then its headlines arrive', () => {
    ok(p.$('#wNews').innerHTML.includes(esc(FIXTURE['news:energy'].items[0].title)), 'its headlines');
  });
  p.click(target('wcat', 'world'));
  test('an area already loaded is not asked for again', () => {
    eq(asked().filter(k => k === 'news:world').length, 1, 'asks for world news');
    ok(p.$('#wNews').innerHTML.includes('class="nl"'), 'its headlines at once');
  });
  test('publisher filters and more headlines', () => {
    const items = answers['news:world'].items, pub = items[0].source;
    p.click(target('wpub', pub));
    eq((p.$('#wNews').innerHTML.match(/class="nl"/g) || []).length, items.filter(i => i.source === pub).length, 'only that publisher');
    const t = FIXTURE.drivers.themes.find(x => x.items.length > 3);
    ok(t, 'a theme with more than three headlines');
    ok(p.$('#wDrivers').innerHTML.includes('data-wmore="t-' + t.id + '"'), 'a button for the rest');
    p.click(target('wmore', 't-' + t.id));
    ok(!p.$('#wDrivers').innerHTML.includes('data-wmore="t-' + t.id + '"'), 'the rest shown');
  });

  const s = world({view: 'world', snap: {savedAt: FIXTURE.savedAt}, answers: {}});
  s.W.show();
  await settle();
  test('a shared copy without World says what is missing', () => {
    ok(s.$('#wPrices').innerHTML.includes('not saved in this shared copy'), s.$('#wPrices').innerHTML);
    ok(s.$('#wNews').innerHTML.includes('not saved in this shared copy'), s.$('#wNews').innerHTML);
  });

  // A refresh that fails keeps what was there, including a reply in which only some sources failed.
  const up = {econ: Object.assign({}, FIXTURE.econ, {failed: ['BLS']})};
  const r = world({view: 'world', answers: up});
  r.W.show();
  await settle();
  delete up.econ;                         // the server is now down: every request fails
  r.W.load('econ');
  await settle();
  test('a failed refresh keeps the figures already shown', () => {
    ok(r.$('#wEcon').innerHTML.includes('class="stat"'), r.$('#wEcon').innerHTML.slice(0, 200));
  });
}
loading().then(done, e => { print('FAIL loading: ' + (e && e.message || e)); done(); });
