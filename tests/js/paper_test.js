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

var OPEN = false, ASKED = [], SESSION = null;           // SESSION: 'pre' or 'post' for extended hours, else OPEN decides
// Pulse's shared practice account (/api/paper), faked: saves carry the version they were based on, as in server.py.
var SRV = null;
globalThis.queueMicrotask = f => Promise.resolve().then(f);
globalThis.fetch = (url, opts) => SRV.fetch(url, opts);
const settle = () => { for (let i = 0; i < 5; i++) drainMicrotasks(); };
// Timers are held, to run when a test says so (the fake DOM's setTimeout drops them).
var TIMERS = [];
setTimeout = f => { TIMERS.push(f); return 0; };
const runTimers = () => { const t = TIMERS; TIMERS = []; t.forEach(f => f()); settle(); };
function fakeServer(){
  // lose: the next save is made but its answer never arrives; drop: the next save never arrives at all.
  const srv = {rev: 0, account: null, posts: 0, gets: 0, status: 0, hold: false, release: null, lose: false, drop: false};
  const reply = (status, body) => Promise.resolve({ok: status < 300, status, json: () => Promise.resolve(JSON.parse(JSON.stringify(body)))});
  srv.fetch = (url, opts) => {
    if (srv.status) return reply(srv.status, {error: 'not allowed'});
    if (opts && opts.method === 'POST'){
      if (srv.drop){ srv.drop = false; return Promise.reject(new TypeError('Failed to fetch')); }
      srv.posts++;
      const b = JSON.parse(opts.body);
      if (b.base !== srv.rev) return reply(409, {rev: srv.rev, account: srv.account});
      srv.rev++; srv.account = b.account;
      if (srv.lose){ srv.lose = false; return Promise.reject(new TypeError('Failed to fetch')); }
      return reply(200, {rev: srv.rev});
    }
    srv.gets++;
    if (srv.hold) return new Promise(r => { srv.release = () => { srv.hold = false; r(reply(200, {rev: srv.rev, account: srv.account})); }; });
    return reply(200, {rev: srv.rev, account: srv.account});
  };
  return srv;
}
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
    scheduleDraw(){}, mkt: () => SESSION || (OPEN ? 'open' : 'closed'), due: () => true, settings: () => ({}), paperServer: !!opts.server});
  const press = (pt, v) => dom.fire('click', {target: {closest: () => ({dataset: v === undefined ? {pt} : {pt, v}})}});
  return {api, S, dom, press, store, type: (id, value) => dom.fire('input', {target: {id, value}}),
    tick: (pt, checked) => dom.fire('click', {target: {closest: () => ({dataset: {pt}, checked})}}),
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

test('fractional shares: buy half a share at the ask, then sell part of it at the bid', () => {
  OPEN = true; SESSION = null; NOW = nyTime(2026, 12, 2, 10, 0);
  const t = make(); t.S.xc.NVDA = {bid: 156.6, ask: 156.7, age: 1, _rx: NOW};
  t.type('ptQty', '0.5'); t.press('go');
  eq(t.saved().pos.NVDA.qty, 0.5); near(t.saved().cash, 100000 - 78.35, 1e-6);
  ok(/bought 0\.5 NVDA at \$156\.70 \(at the ask\)/.test(t.msg()), t.msg());
  t.press('side', 'sell'); t.type('ptQty', '0.2'); t.press('go');
  eq(t.saved().pos.NVDA.qty, 0.3, 'no 0.30000000000000004 left over');
  ok(/sold 0\.2 NVDA at \$156\.60/.test(t.msg()), t.msg());
});

test('a dollar amount buys the fraction of a share it covers, never costing more than the amount', () => {
  OPEN = true; SESSION = null; NOW = nyTime(2026, 12, 2, 10, 0);
  const t = make(); t.S.xc.NVDA = {bid: 156.6, ask: 156.7, age: 1, _rx: NOW};
  t.press('by', 'dollars'); t.type('ptAmt', '100');
  ok(/^\$100\.00 buys about 0\.638162 shares at the ask, \$156\.70 · Bid \$156\.60 · Ask \$156\.70$/.test(t.dom.$('#ptEst').textContent), t.dom.$('#ptEst').textContent);
  t.press('go');
  const s = t.saved(), spent = 100000 - s.cash;
  eq(s.pos.NVDA.qty, 0.638162); ok(spent <= 100 && spent > 99.99, 'spent ' + spent);
  t.press('by', 'dollars'); t.type('ptAmt', '0.5'); t.press('go');
  ok(/an amount of \$1 or more/.test(t.msg()), t.msg());
  t.type('ptAmt', '200000'); t.press('go');
  ok(/Not enough cash/.test(t.msg()), t.msg());
});

test('pre-market: a market order waits for the open (and says how to trade now), then fills at the opening price', () => {
  OPEN = false; SESSION = 'pre'; NOW = nyTime(2026, 12, 2, 8, 0);
  const t = make(); t.S.q.NVDA.ext = {price: 151, type: 'PRE_MKT', changePct: 0.4};
  t.press('by', 'dollars'); t.type('ptAmt', '150'); t.press('go');
  const o = t.saved().orders[0]; eq([o.type, o.amt], ['moo', 150]);
  ok(/Market order queued: buy \$150\.00 of NVDA/.test(t.msg()) && /use a Limit order with Extended hours on/.test(t.msg()), t.msg());
  SESSION = null; OPEN = true; NOW = nyTime(2026, 12, 2, 9, 31); t.S.q.NVDA.open = 150;
  t.api.renderPaperLive();
  const s = t.saved(); eq(s.orders.length, 0); eq(s.pos.NVDA.qty, 1); near(s.cash, 100000 - 150, 1e-6);
});

test('a limit order with Extended hours on fills in pre-market at the limit or the better price', () => {
  OPEN = false; SESSION = 'pre'; NOW = nyTime(2026, 12, 2, 8, 0);
  const t = make(); t.S.q.NVDA.ext = {price: 158, type: 'PRE_MKT', changePct: 0.85};
  t.press('type', 'lmt'); t.type('ptPx', '160'); t.type('ptQty', '2'); t.tick('ext', true); t.press('go');
  const s = t.saved(); eq(s.pos.NVDA.qty, 2); eq(s.hist[0].px, 158);
  ok(/limit, pre-market/.test(t.msg()), t.msg());
  t.api.renderPaperLive();
  ok(/\+0\.85% pre-market/.test(t.dom.$('#ptPos')._rows.children[0].children[3].innerHTML), 'the move shown is the pre-market one');
  SESSION = null;
});

test('after hours only extended-hours limit orders fill; a plain limit waits for the regular session', () => {
  OPEN = false; SESSION = 'post'; NOW = nyTime(2026, 12, 2, 17, 0);
  const t = make(); t.S.q.NVDA.ext = {price: 158, type: 'POST_MKT', changePct: 0.85};
  t.press('type', 'lmt'); t.type('ptPx', '157'); t.type('ptQty', '1'); t.press('go');
  ok(/during regular hours/.test(t.msg()) && /After-hours trading is on now/.test(t.msg()), t.msg());
  t.tick('ext', true); t.type('ptQty', '3'); t.press('go');
  ok(/in pre-market, regular or after-hours trading/.test(t.msg()), t.msg());
  eq(t.saved().orders.length, 2);
  t.S.q.NVDA.ext.price = 156.9; t.api.renderPaperLive();
  const s = t.saved(); eq(s.orders.length, 1, 'the plain limit still waits'); eq(s.pos.NVDA.qty, 3); eq(s.hist[0].px, 156.9);
  ok(/limit, after hours/.test(t.msg()), t.msg());
  SESSION = null;
});

test('Pulse keeps one account for every window: a new window takes it, and saves go back with their version', () => {
  OPEN = true; SESSION = null; NOW = nyTime(2026, 12, 2, 10, 0);
  SRV = fakeServer(); SRV.rev = 4; SRV.account = {cash: 90000, start: 100000, pos: {NVDA: {kind: 'S', sym: 'NVDA', qty: 10, cost: 150}}};
  const t = make({server: true}); settle();
  eq([t.api.summary().cash, t.api.summary().positions], [90000, 1], 'took the shared account');
  const r0 = SRV.rev;
  t.type('ptQty', '1'); t.press('go'); settle();
  eq([SRV.rev, SRV.account.pos.NVDA.qty, t.store.get('ap.paperRev', null)], [r0 + 1, 11, r0 + 1]);
  t.api.renderPaperLive(); ok(/every window and browser/.test(t.dom.$('#ptKept').textContent), t.dom.$('#ptKept').textContent);
});

// Two windows, both up to date with Pulse's account.
function pair(){
  SRV = fakeServer();
  const a = make({server: true}); settle();          // nothing shared yet: a's new account becomes the shared one
  const b = make({server: true}); settle();
  a.api.remote(SRV.rev); b.api.remote(SRV.rev); settle();
  eq([a.store.get('ap.paperRev', null), b.store.get('ap.paperRev', null)], [SRV.rev, SRV.rev], 'both current');
  return [a, b];
}

test('two windows never fill the same order twice: the save based on an older copy is turned down', () => {
  OPEN = true; SESSION = null; NOW = nyTime(2026, 12, 2, 10, 0);
  const [a, b] = pair();
  a.press('type', 'lmt'); a.type('ptPx', '150'); a.type('ptQty', '2'); a.press('go'); settle();
  b.api.remote(SRV.rev); settle();
  eq(b.api.summary().orders, 1, 'the price update told b, and b fetched the order');
  a.S.q.NVDA.price = 149; b.S.q.NVDA.price = 149;
  a.api.renderPaperLive(); b.api.renderPaperLive(); settle();      // both see the price reach the limit
  eq([SRV.account.hist.length, SRV.account.pos.NVDA.qty], [1, 2], 'filled once');
  eq([b.api.summary().positions, b.api.summary().orders], [1, 0]);
  near(b.api.summary().cash, SRV.account.cash, 1e-9);
  ok(/bought 2 NVDA at \$149\.00/i.test(b.msg()), b.msg());
  // A fill made only in the other window is announced here when the account arrives.
  a.press('side', 'sell'); a.type('ptPx', '151'); a.type('ptQty', '2'); a.press('go'); settle();
  b.api.remote(SRV.rev); settle();
  NOW += 60e3; a.S.q.NVDA.price = 151.2; a.api.renderPaperLive(); settle();
  b.api.remote(SRV.rev); settle();
  eq(b.api.summary().positions, 0);
  ok(/Sold 2 NVDA at \$151\.20, in another Pulse window/.test(b.msg()), b.msg());
});

test('a trade made on an old copy runs again on the newer account: nothing lost, nothing doubled', () => {
  OPEN = true; SESSION = null; NOW = nyTime(2026, 12, 2, 10, 0);
  const [a, b] = pair();
  a.type('ptQty', '1'); a.press('go'); settle();      // b has not heard about this yet
  b.type('ptQty', '3'); b.press('go'); settle();      // b's save is turned down, then its order is placed again
  eq([SRV.account.pos.NVDA.qty, SRV.account.hist.length], [4, 2]);
  near(SRV.account.cash, 100000 - 4 * 156.67, 1e-6);
  ok(/Filled: bought 3 NVDA/.test(b.msg()), b.msg());
  eq(b.saved().pos.NVDA.qty, 4, 'b shows the shared account');
  eq(b.dom.$('#ptQty').value, undefined);
  // Closing a position another window has just closed says so, instead of selling it twice.
  a.dom.fire('click', {target: {closest: () => ({dataset: {pt: 'close', k: 'NVDA'}})}}); settle();
  b.dom.fire('click', {target: {closest: () => ({dataset: {pt: 'close', k: 'NVDA'}})}}); settle();
  eq([SRV.account.pos.NVDA, SRV.account.hist.length], [undefined, 3]);
  ok(/already closed/.test(b.msg()), b.msg());
});

test('a save whose answer was lost is recognised, not made twice; one that never arrived is sent again', () => {
  OPEN = true; SESSION = null; NOW = nyTime(2026, 12, 2, 10, 0);
  const [a] = pair();
  SRV.lose = true;
  a.type('ptQty', '2'); a.press('go'); settle();      // saved, but the answer is lost
  eq(SRV.account.pos.NVDA.qty, 2);
  runTimers();                                         // a looks again: its save is there
  eq([SRV.account.pos.NVDA.qty, SRV.account.hist.length, a.saved().pos.NVDA.qty], [2, 1, 2], 'not bought twice');
  const r0 = SRV.rev;
  SRV.drop = true;
  a.type('ptQty', '1'); a.press('go'); settle();      // this save never reaches Pulse
  eq(SRV.rev, r0);
  runTimers();
  eq([SRV.account.pos.NVDA.qty, SRV.account.hist.length], [3, 2], 'sent again, once');
});

test('a window catching up with another holds its order checks until it has the latest account', () => {
  OPEN = true; SESSION = null; NOW = nyTime(2026, 12, 2, 10, 0);
  SRV = fakeServer();
  const a = make({server: true}); settle();
  a.press('type', 'lmt'); a.type('ptPx', '150'); a.type('ptQty', '2'); a.press('go'); settle();
  const old = {'ap.paper': JSON.stringify(a.saved()), 'ap.paperRev': JSON.stringify(SRV.rev)};
  a.S.q.NVDA.price = 149; a.api.renderPaperLive(); settle();      // a fills it
  eq(SRV.account.hist.length, 1);
  SRV.hold = true; const p0 = SRV.posts;
  const b = make({server: true, saved: old});                     // b opens with the copy from before the fill
  b.S.q.NVDA.price = 148; b.api.renderPaperLive(); settle();
  eq([b.saved().orders.length, SRV.posts], [1, p0], 'no fill from the old copy');
  SRV.release(); settle();
  eq([b.api.summary().orders, b.saved().pos.NVDA.qty, SRV.account.hist.length], [0, 2, 1]);
});

test('a browser that had its own account keeps it, and can switch every window to it', () => {
  OPEN = true; SESSION = null; NOW = nyTime(2026, 12, 2, 10, 0);
  SRV = fakeServer(); SRV.rev = 2;
  SRV.account = {cash: 100000, start: 100000, pos: {}, hist: [{t: NOW - 3600e3, px: 151, side: 'sell', qty: 1, label: 'NVDA', sym: 'NVDA', kind: 'S'}]};
  const own = {cash: 95500, start: 100000, pos: {NVDA: {kind: 'S', sym: 'NVDA', qty: 30, cost: 150}},
    hist: [{t: NOW - 86400e3, px: 150, side: 'buy', qty: 30, label: 'NVDA', sym: 'NVDA', kind: 'S'}]};
  const t = make({server: true, saved: {'ap.paper': JSON.stringify(own)}}); settle();
  eq(t.api.summary().positions, 0, 'shows the shared account');
  t.api.renderPaperLive();
  ok(/An earlier practice account/.test(t.dom.$('#ptOld').innerHTML) && /\$95500\.00 in cash, 1 open position/.test(t.dom.$('#ptOld').innerHTML), t.dom.$('#ptOld').innerHTML);
  t.press('useold'); settle();
  eq([SRV.account.pos.NVDA.qty, SRV.account.cash, t.api.summary().cash], [30, 95500, 95500]);
  eq(t.store.get('ap.paper.backup', null).account.cash, 100000, 'the replaced account is kept, to switch back');
});

test('an app that does not share the account keeps it in this browser', () => {
  OPEN = true; SESSION = null; NOW = nyTime(2026, 12, 2, 10, 0);
  SRV = fakeServer(); SRV.status = 403;
  const t = make({server: true}); settle();
  t.type('ptQty', '1'); t.press('go'); settle();
  eq([t.saved().pos.NVDA.qty, SRV.posts], [1, 0]);
  t.api.renderPaperLive(); ok(/in this browser only/.test(t.dom.$('#ptKept').textContent), t.dom.$('#ptKept').textContent);
});

test("an empty shared account never sets aside a browser's own trades: they become the shared account", () => {
  OPEN = true; SESSION = null; NOW = nyTime(2026, 12, 2, 10, 0);
  SRV = fakeServer(); SRV.rev = 1; SRV.account = {cash: 100000, start: 100000, pos: {}};   // a window with no trades got there first
  const own = {cash: 95500, start: 100000, pos: {NVDA: {kind: 'S', sym: 'NVDA', qty: 30, cost: 150}},
    hist: [{t: NOW - 86400e3, px: 150, side: 'buy', qty: 30, label: 'NVDA', sym: 'NVDA', kind: 'S'}]};
  const t = make({server: true, saved: {'ap.paper': JSON.stringify(own)}}); settle();
  eq([SRV.rev, SRV.account.pos.NVDA.qty, t.api.summary().positions], [2, 30, 1]);
  eq(t.store.get('ap.paper.backup', null), null, 'nothing set aside');
});
