// Paper trading's fill rules (paper.js), run against the fake DOM with a fake clock and a fake market status.
const NYZ = 'America/New_York';
const fT = new Intl.DateTimeFormat('en-US', {timeZone: NYZ, hour: 'numeric', minute: '2-digit'});
const fD = new Intl.DateTimeFormat('en-US', {timeZone: NYZ, month: 'short', day: 'numeric'});
const fDY = new Intl.DateTimeFormat('en-US', {timeZone: NYZ, month: 'short', day: 'numeric', year: 'numeric'});
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const usd = n => (n < 0 ? '-' : '') + '$' + Math.abs(n).toFixed(2);
const money = n => (+n).toFixed(2);
const pct = n => (n >= 0 ? '+' : '') + n.toFixed(2) + '%';
const cls = n => n > 0 ? 'up' : n < 0 ? 'down' : '';
const both = d => fT.format(d) + ' ET';
const setText = (el, t) => { if (el) el.textContent = t; };

var OPEN = false, ASKED = [];
function makeStore(init){
  const m = Object.assign({}, init || {});
  return {get: (k, d) => k in m ? JSON.parse(m[k]) : d, set: (k, v) => { m[k] = JSON.stringify(v); }};
}
// A fresh page with its own saved data. SNAP is the shared copy's snapshot, or null for the live app.
function make(opts){
  opts = opts || {};
  const dom = makeDom(), store = makeStore(opts.saved);
  const S = {q: {NVDA: {symbol: 'NVDA', price: 156.67, open: 150.1, status: OPEN ? 'REG_MKT' : 'POST_MKT'}}, xc: {}, sym: 'NVDA', viewTab: 'trade', chart: new Map()};
  const api = window.PulsePaper({$: dom.$, esc, store, S, SNAP: opts.snap || null, usd, money, pct, cls, fD, fT, fDY, both, setText,
    fetchChart: () => Promise.reject(new Error('offline')), inflight: new Map(),
    getJSON: url => { ASKED.push(url); return Promise.reject(new Error('offline')); },
    scheduleDraw(){}, mkt: () => OPEN ? 'open' : 'closed', due: () => true, settings: () => ({})});
  const press = (pt, v) => dom.fire('click', {target: {closest: () => ({dataset: v === undefined ? {pt} : {pt, v}})}});
  return {api, S, dom, press, type: (id, value) => dom.fire('input', {target: {id, value}}),
    msg: () => dom.$('#ptMsg').textContent, saved: () => store.get('ap.paper', {})};
}
const row = (strike, cb, ca, pb, pa) => ({strike, call: {bid: cb, ask: ca, last: cb}, put: {bid: pb, ask: pa, last: pb}});
const chain = (age, rows) => ({symbol: 'NVDA', expiry: '2026-12-04', age, asOf: NOW - age * 1000, status: OPEN ? 'REG_MKT' : 'POST_MKT', rows});
const C = (strike, right) => ({sym: 'NVDA', exp: '2026-12-04', right: right || 'C', strike});

test('an option order placed after the close waits, then fills at the first quote after the open', () => {
  OPEN = false; NOW = nyTime(2026, 12, 1, 20, 0);
  const t = make();
  t.api.feed(chain(30, [row(145, 12.6, 12.7, 1, 1.1)]));
  t.api.pick(C(145));
  t.press('go');
  eq(t.saved().orders.length, 1, 'queued'); eq(Object.keys(t.saved().pos).length, 0, 'nothing filled');
  ok(/Option order queued/.test(t.msg()), t.msg());
  // Next morning the chain still holds last night's quote: no fill, and a fresh quote is asked for.
  OPEN = true; NOW = nyTime(2026, 12, 2, 9, 31); t.S.q.NVDA.status = 'REG_MKT'; ASKED = [];
  t.api.renderPaperLive();
  eq(t.saved().orders.length, 1, 'still waiting on an old quote');
  ok(ASKED.some(u => /expiry=2026-12-04&strikes=145/.test(u)), 'asked for a current quote');
  t.api.feed(chain(2, [row(145, 12.9, 13.0, 1, 1.1)]));
  t.api.renderPaperLive();
  const s = t.saved();
  eq(s.orders.length, 0); eq(s.pos['NVDA|2026-12-04|C|145'].cost, 13.0); near(s.cash, 100000 - 1300, 1e-6);
  ok(/at the ask, quote from just now/.test(t.msg()), t.msg());
});

test('in the session, an old option quote is refreshed before the order fills', () => {
  OPEN = true; NOW = nyTime(2026, 12, 2, 10, 0);
  const t = make();
  t.api.feed(chain(600, [row(145, 12.6, 12.7, 1, 1.1)]));
  t.api.pick(C(145)); t.press('go');
  eq(t.saved().orders.length, 1); ok(/Getting a current quote/.test(t.msg()), t.msg());
  t.api.feed(chain(1, [row(145, 12.4, 12.5, 1, 1.1)]));
  t.api.renderPaperLive();
  eq(t.saved().pos['NVDA|2026-12-04|C|145'].cost, 12.5);
});

test('a crossed option quote is flagged and fills at the worse side', () => {
  OPEN = true; NOW = nyTime(2026, 12, 2, 10, 0);
  const t = make();
  t.api.feed(chain(1, [row(160, 1.25, 1.13, 5, 5.2)]));
  t.api.pick(C(160));
  ok(/Crossed quote/.test(t.dom.$('#ptOpt').innerHTML), 'flag in the ticket');
  t.press('go');
  eq(t.saved().pos['NVDA|2026-12-04|C|160'].cost, 1.25, 'a buy pays the higher of the two');
  ok(/crossed quote, so at the higher of bid and ask/.test(t.msg()), t.msg());
});

test('the option ticket starts at 1 contract, and the estimate matches what Buy does', () => {
  OPEN = true; NOW = nyTime(2026, 12, 2, 10, 0);
  const t = make();
  t.api.feed(chain(1, [row(145, 12.6, 12.7, 1, 1.1)]));
  t.api.pick(C(145));
  ok(/^1 contract at \$12\.70 = \$1270\.00 paid/.test(t.dom.$('#ptEst').textContent), t.dom.$('#ptEst').textContent);
  t.type('ptQty', '');
  ok(/a contract/.test(t.dom.$('#ptEst').textContent) && !/^1 contract/.test(t.dom.$('#ptEst').textContent), 'an empty quantity promises nothing');
});

test('stock market orders fill at the ask while the Nasdaq check is fresh, else at the last trade', () => {
  OPEN = true; NOW = nyTime(2026, 12, 2, 10, 0);
  const t = make(); t.S.q.NVDA.status = 'REG_MKT';
  t.S.xc.NVDA = {bid: 156.6, ask: 156.7, age: 2, _rx: NOW - 1000};
  t.type('ptQty', '10'); t.press('go');
  eq(t.saved().hist[0].px, 156.7); ok(/at the ask/.test(t.msg()), t.msg());
  t.S.xc.NVDA = {bid: 156.6, ask: 156.7, age: 2, _rx: NOW - 60000};
  t.type('ptQty', '1'); t.press('go');
  eq(t.saved().hist[0].px, 156.67); ok(/at the last trade/.test(t.msg()), t.msg());
});

test('a limit already past the price after hours says it fills at the next open', () => {
  OPEN = false; NOW = nyTime(2026, 12, 1, 20, 0);
  const t = make();
  t.press('type', 'lmt'); t.type('ptPx', '200'); t.type('ptQty', '5'); t.press('go');
  ok(/already past that level, so it fills at the next open/.test(t.msg()), t.msg());
  eq(t.saved().orders[0].type, 'lmt');
});

test('the shared copy fills at the saved price, says so, and refuses levels it can never reach', () => {
  OPEN = false; NOW = nyTime(2026, 12, 2, 11, 0);
  const snap = {savedAt: nyTime(2026, 12, 1, 19, 58), quotes: {NVDA: {}}};
  const t = make({snap});
  t.type('ptQty', '2'); t.press('go');
  eq(t.saved().hist[0].px, 156.67); ok(/snapshot price, saved Dec 1, 7:58 PM ET/.test(t.msg()), t.msg());
  t.press('type', 'lmt'); t.type('ptPx', '150'); t.type('ptQty', '1'); t.press('go');
  ok(/would never fill here/.test(t.msg()), t.msg()); eq(t.saved().orders.length, 0);
  t.api.feed({symbol: 'NVDA', expiry: '2026-12-04', asOf: snap.savedAt, rows: [row(145, 12.6, 12.7, 1, 1.1)]});
  t.api.pick(C(145)); t.press('go');
  eq(t.saved().pos['NVDA|2026-12-04|C|145'].cost, 12.7);
  ok(/at the ask, snapshot price, saved Dec 1, 7:58 PM ET/.test(t.msg()), t.msg());
});

test('closing an option after hours waits for the open', () => {
  OPEN = false; NOW = nyTime(2026, 12, 1, 20, 0);
  const t = make({saved: {'ap.paper': JSON.stringify({pos: {'NVDA|2026-12-04|C|145': {kind: 'O', sym: 'NVDA', qty: 2, cost: 10, exp: '2026-12-04', right: 'C', strike: 145}}})}});
  t.api.feed(chain(30, [row(145, 12.6, 12.7, 1, 1.1)]));
  t.dom.fire('click', {target: {closest: () => ({dataset: {pt: 'close', k: 'NVDA|2026-12-04|C|145'}})}});   // the row's Close
  const o = t.saved().orders;
  eq(o.length, 1); eq([o[0].side, o[0].qty, o[0].close], ['sell', 2, true]);
  ok(/queued for the bid of the first quote after the next open/.test(t.msg()), t.msg());
});

test('a damaged saved account loads without stopping the page', () => {
  const bad = {cash: 'lots', start: -5, realized: null, pos: {a: {kind: 'S', sym: 5, qty: 1, cost: 1}, NVDA: {kind: 'S', sym: 'NVDA', qty: 3, cost: 150}},
    orders: 'none', hist: [null, {t: 1, px: 2}], closed: {}, eq: [{t: 1, v: 'x'}], dt: ['a', 5]};
  const t = make({saved: {'ap.paper': JSON.stringify(bad)}});
  const s = t.api.summary();
  eq([s.start, s.cash, s.realized, s.positions, s.orders, s.trades], [100000, 100000, 0, 1, 0, 0]);
  const t2 = make({saved: {'ap.paper': JSON.stringify([1, 2, 3])}});
  eq(t2.api.summary().cash, 100000, 'a list instead of an account');
});

test('position rows are updated in place, so a Close press survives a price tick', () => {
  OPEN = true; NOW = nyTime(2026, 12, 2, 10, 0);
  const t = make({saved: {'ap.paper': JSON.stringify({pos: {NVDA: {kind: 'S', sym: 'NVDA', qty: 3, cost: 150}}})}});
  t.api.renderPaperLive();
  const tb = t.dom.$('#ptPos')._rows, tr = tb.children[0], btn = tr.querySelector('button');
  t.S.q.NVDA.price = 157.5; t.api.renderPaperLive();
  ok(t.dom.$('#ptPos')._rows === tb && tb.children[0] === tr && tr.querySelector('button') === btn, 'same row and button');
  ok(/157\.50/.test(tr.children[3].innerHTML), 'the price cell changed');
  eq(btn.dataset.k, 'NVDA');
});

test('b and s set the side on the ticket that is showing', () => {
  OPEN = true; NOW = nyTime(2026, 12, 2, 10, 0);
  const t = make();
  t.api.side('sell'); eq(t.dom.$('#ptGo').textContent, 'Sell NVDA');
  t.api.side('buy'); eq(t.dom.$('#ptGo').textContent, 'Buy NVDA');
  t.api.feed(chain(1, [row(145, 12.6, 12.7, 1, 1.1)])); t.api.pick(C(145));
  t.api.side('sell'); eq(t.dom.$('#ptGo').textContent, 'Sell option');
});
