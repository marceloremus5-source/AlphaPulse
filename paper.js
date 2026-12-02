/* Pulse paper trading: a simulator kept in this browser. Nothing is sent to a broker. */
window.PulsePaper = function(env){
const {$, esc, store, S, SNAP, usd, money, pct, cls, fD, fT, fDY, both, setText, fetchChart, inflight} = env;
const mkt = env.mkt || (() => 'open');
const getJSON = env.getJSON || (() => Promise.reject(new Error('no data')));
const redraw = env.scheduleDraw || (() => {});
const due = env.due || (() => true);                 // the page's timer gate: slower on the Saver setting
const NY = 'America/New_York';
const ptStyle = document.createElement('style');
ptStyle.textContent = `.pt-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:14px 0 10px}
.pt-in{height:36px;width:118px;padding:0 10px;border-radius:9px;border:1px solid var(--line2);background:var(--panel2);color:var(--text)}
.pt-in.wide{width:168px}
.pt-go{height:38px;padding:0 18px;border-radius:10px;border:0;font-weight:700;background:var(--up);color:#052e1f}
.pt-go.sell{background:var(--down);color:#3b0a0f}
.pt-go:disabled{opacity:.45;cursor:not-allowed}
.pt-sm{border:1px solid var(--line2);background:#16213a;border-radius:7px;padding:3px 10px;min-height:30px;font-size:12px;font-weight:600}
.pt-sm:hover{background:#1c2a47}
.pt-msg{font-size:12.5px;min-height:18px;margin-bottom:6px}
.pt-sec{margin-top:16px;padding-top:14px;border-top:1px solid var(--line)}
.pt-box{border:1px solid var(--line);background:var(--panel2);border-radius:12px;padding:12px 14px;margin:4px 0 10px}
.pt-box svg{display:block;width:100%;max-width:620px;height:auto;margin-top:8px}
.pt-note{width:100%;min-width:150px;height:30px;padding:0 8px;border-radius:7px;border:1px solid var(--line2);background:var(--bg);color:var(--text);font-size:12.5px}
.pt-warn{color:var(--gold)}`;
document.body.append(ptStyle);

const PT_RATE = 0.04, set = () => (env.settings ? env.settings() : {});
const startCash = () => Math.max(1000, Math.min(1e8, +set().paperStart || 100000));   // from Settings, used on reset
// The saved account is checked field by field, so a damaged or hand-edited one (say, from an old backup) loses
// the bad entries instead of stopping the page.
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v), fin = Number.isFinite;
const ptSaved = store.get('ap.paper', null);
const PA = Object.assign({cash: startCash(), start: startCash(), pos: {}, orders: [], hist: [], dt: [], realized: 0, closed: [], eq: []}, isObj(ptSaved) ? ptSaved : {});
for (const k of ['orders', 'hist', 'dt', 'closed', 'eq']) if (!Array.isArray(PA[k])) PA[k] = [];
if (!isObj(PA.pos)) PA.pos = {};
if (!(fin(PA.start) && PA.start > 0)) PA.start = 100000;   // accounts made before the setting existed
if (!fin(PA.cash)) PA.cash = PA.start;
if (!fin(PA.realized)) PA.realized = 0;
const okContract = o => o.kind === 'S' || (typeof o.exp === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.exp) && (o.right === 'C' || o.right === 'P') && fin(o.strike) && o.strike > 0);
for (const [k, p] of Object.entries(PA.pos))
  if (!isObj(p) || (p.kind !== 'S' && p.kind !== 'O') || typeof p.sym !== 'string' || !fin(p.qty) || !p.qty || !fin(p.cost) || !okContract(p)) delete PA.pos[k];
PA.orders = PA.orders.filter(o => {
  if (!isObj(o) || typeof o.sym !== 'string' || !fin(o.qty) || !(o.qty > 0) || (o.side !== 'buy' && o.side !== 'sell')) return false;
  if (o.px == null && o.limit != null) o.px = o.limit;   // orders saved by the first version
  if (!o.kind) o.kind = 'S'; if (!o.type) o.type = 'lmt';
  return (o.kind === 'S' || o.kind === 'O') && okContract(o) && (o.type === 'moo' || o.type === 'mkt' || (fin(o.px) && o.px > 0));
});
PA.hist = PA.hist.filter(f => isObj(f) && fin(f.t) && fin(f.px));
PA.closed = PA.closed.filter(c => isObj(c) && fin(c.t) && fin(c.pl));
PA.eq = PA.eq.filter(e => isObj(e) && fin(e.t) && fin(e.v));
PA.dt = PA.dt.filter(fin);
const TK = {sym: null, tab: 'S', side: 'buy', qty: '', type: 'mkt', px: '', stop: '', target: '', c: null, oside: 'buy', msg: '', bad: false};
const ptVol = new Map(), ptVolBad = new Set(), OQ = new Map();
const ptISO = new Intl.DateTimeFormat('en-CA', {timeZone: NY, year: 'numeric', month: '2-digit', day: '2-digit'});
const ptDay = t => ptISO.format(t ?? Date.now());
const ptR2 = n => Math.round(n * 100) / 100;
const ptSave = () => store.set('ap.paper', PA);
const sg = n => (n >= 0 ? '+' : '−') + usd(Math.abs(n));
function paperSyms(){ return [...new Set(Object.values(PA.pos).map(p => p.sym).concat(PA.orders.map(o => o.sym)))]; }
const ptExpMs = d => { const [y, m, dd] = d.split('-').map(Number); return Date.UTC(y, m - 1, dd, 21); };

/* ---------- option prices: real quotes from the chain when we have them, a model estimate otherwise ---------- */
// Each strike keeps the time its quote was taken. The server says how old its answer is (age, in seconds), which
// is measured here against this device's clock; the shared copy uses the time the snapshot saved it.
function feed(d){                                    // d is an /api/options reply
  if (!d || !d.expiry || !Array.isArray(d.rows)) return;
  const key = d.symbol + '|' + d.expiry, rows = OQ.get(key)?.rows || new Map();
  const t = SNAP ? (d.asOf || SNAP.savedAt) : d.age != null ? Date.now() - d.age * 1000 : (d.asOf || Date.now());
  for (const r of d.rows) rows.set(r.strike, {...r, t});
  OQ.set(key, {rows});
}
// The contract's chain quote as given. A crossed quote (bid above ask) is out of date, as many are after the
// close: it is flagged rather than quietly swapped, and fills take the less favourable side of it.
function realQ(c){
  const r = OQ.get(c.sym + '|' + c.exp)?.rows.get(c.strike); if (!r) return null;
  const s = c.right === 'C' ? r.call : r.put; if (!s) return null;
  let b = s.bid, a = s.ask;
  const lastOnly = b == null && a == null;
  if (lastOnly){ if (s.last == null) return null; b = a = s.last; }
  if (b == null) b = 0; if (a == null) a = b;
  return {bid: b, ask: Math.max(0.01, a), mid: ptR2((a + b) / 2), real: true, t: r.t, lastOnly,
    crossed: b > a, locked: !lastOnly && s.bid != null && s.ask != null && b === a && b > 0};
}
// The price an order takes from a quote: the ask to buy, the bid to sell; on a crossed quote, the worse of the two.
const fillPx = (q, side) => side === 'buy' ? Math.max(q.ask, q.bid) : Math.min(q.bid, q.ask);
function ptNcdf(x){
  const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989423 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}
// Black-Scholes value per share: only a fallback for contracts with no live quote loaded.
function ptOpt(s0, k, exp, right, iv){
  const yrs = (ptExpMs(exp) - Date.now()) / 31557600e3, call = right === 'C';
  let mid;
  if (yrs <= 0 || !(iv > 0)) mid = Math.max(0, call ? s0 - k : k - s0);
  else {
    const sq = iv * Math.sqrt(yrs), d1 = (Math.log(s0 / k) + (PT_RATE + iv * iv / 2) * yrs) / sq, d2 = d1 - sq, df = Math.exp(-PT_RATE * yrs);
    mid = call ? s0 * ptNcdf(d1) - k * df * ptNcdf(d2) : k * df * ptNcdf(-d2) - s0 * ptNcdf(-d1);
  }
  const half = Math.max(0.01, mid * 0.015);
  return {mid: ptR2(Math.max(0, mid)), bid: Math.max(0, ptR2(mid - half)), ask: Math.max(0.01, ptR2(mid + half)), real: false};
}
function optQ(c){
  const real = realQ(c); if (real) return real;
  const px = S.q[c.sym]?.price, iv = c.iv || ptVol.get(c.sym);
  return px != null && iv ? ptOpt(px, c.strike, c.exp, c.right, iv) : null;
}
function ptLoadVol(sym){
  if (ptVol.has(sym) || ptVolBad.has(sym)) return;
  ptVolBad.add(sym);
  fetchChart(sym, '1Y').then(d => {
    const c = (d.bars || []).map(b => b.c).filter(x => x > 0).slice(-31), r = [];
    for (let i = 1; i < c.length; i++) r.push(Math.log(c[i] / c[i - 1]));
    if (r.length < 10) throw new Error('short');
    const mean = r.reduce((a, b) => a + b, 0) / r.length;
    const sd = Math.sqrt(r.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (r.length - 1));
    ptVol.set(sym, Math.max(0.15, sd * Math.sqrt(252))); ptVolBad.delete(sym);
    if (sym === S.sym) renderPaperLive();
  }).catch(() => {});
}
// Fresh chain quotes for some strikes of one expiry, asked for at most every 10 seconds per expiry.
const asked = new Map();
function ptAsk(sym, exp, strikes){
  const k = sym + '|' + exp; if (Date.now() - (asked.get(k) || 0) < 10e3) return; asked.set(k, Date.now());
  getJSON(`/api/options?symbol=${encodeURIComponent(sym)}&expiry=${exp}&strikes=${[...new Set(strikes)].join(',')}`)
    .then(d => { if (d.expiry === exp){ feed(d); renderPaperLive(); } }).catch(() => {});
}
function refreshHeld(){                               // quotes for the options you hold and the option orders waiting
  const groups = new Map();
  for (const p of [...Object.values(PA.pos), ...PA.orders]) if (p.kind === 'O'){ const k = p.sym + '|' + p.exp; groups.set(k, [...(groups.get(k) || []), p.strike]); ptLoadVol(p.sym); }
  for (const [k, ks] of groups){ const [sym, exp] = k.split('|'); ptAsk(sym, exp, ks); }
}
// Every minute while the market is open (every three on Saver); after the close the chain barely moves, so every ten.
setInterval(() => {
  if (SNAP || document.hidden) return;
  const open = [...Object.values(PA.pos), ...PA.orders].some(p => p.kind === 'O' && isOpen(p.sym));
  if (due('ptHeld', open ? 60e3 : 600e3)) refreshHeld();
}, 60000);
// Eastern time only: these words sit inside brackets in the fill message, and the page's banner already gives the
// viewer's own time for the snapshot.
const savedWhen = t => `${fD.format(t)}, ${fT.format(t)} ET`;
// How old the contract's chain quote is, for the ticket and the fill message.
function quoteAge(c){
  const t = OQ.get(c.sym + '|' + c.exp)?.rows.get(c.strike)?.t; if (!t) return 'quote time unknown';
  if (SNAP) return 'snapshot price, saved ' + savedWhen(t);
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 5 ? 'quote from just now' : s < 120 ? `quote from ${s}s ago` : s < 3600 ? `quote from ${Math.round(s / 60)} min ago` : 'quote from ' + savedWhen(t);
}
// A quote an order can fill at in the live app: taken today after the 9:30 AM ET open, and under two minutes old.
const freshQ = q => !!q && q.real && ptDay(q.t) === ptDay() && etMin(q.t) >= 570 && Date.now() - q.t < 120e3;
// How an option fill was priced, for the fill message.
function optHow(c, side, q){
  if (!q.real) return 'model estimate, no quote loaded for this contract';
  const at = q.lastOnly ? 'at the last traded price, no bid or ask' : q.crossed ? `crossed quote, so at the ${side === 'buy' ? 'higher' : 'lower'} of bid and ask` : side === 'buy' ? 'at the ask' : 'at the bid';
  return at + ', ' + quoteAge(c);
}
// The contract loaded in the ticket refreshes every 15 seconds while Trade is open in market hours, so an order
// fills at a current bid or ask rather than the chain's last two-minute refresh.
setInterval(() => {
  const c = TK.c;
  if (SNAP || document.hidden || !c || TK.tab !== 'O' || S.viewTab !== 'trade' || !isOpen(c.sym) || !due('ptTicket', 15000)) return;
  ptAsk(c.sym, c.exp, [c.strike]);
}, 15000);

const ptKey = o => o.kind === 'S' ? o.sym : [o.sym, o.exp, o.right, o.strike].join('|');
const ptLabel = o => o.kind === 'S' ? o.sym : `${o.sym} ${fD.format(ptExpMs(o.exp))} $${money(o.strike)} ${o.right === 'C' ? 'call' : 'put'}`;
const ptMult = o => o.kind === 'S' ? 1 : 100;
function ptMark(p, closing){
  if (p.kind === 'S') return S.q[p.sym]?.price ?? p.cost;
  const q = optQ(p); if (!q) return p.cost;
  return closing ? fillPx(q, p.qty > 0 ? 'sell' : 'buy') : q.mid;
}
const ptEquity = () => PA.cash + Object.values(PA.pos).reduce((a, p) => a + p.qty * ptMark(p) * ptMult(p), 0);
function ptSay(msg, bad){ TK.msg = msg; TK.bad = !!bad; }

/* ---------- fills, orders, checks ---------- */
function ptFill(o, px, at){                          // at: when it filled, for a fill found in bars the page missed
  const key = ptKey(o), mult = ptMult(o), sq = o.side === 'buy' ? o.qty : -o.qty, when = at || Date.now(), today = ptDay(when);
  const p = PA.pos[key] || (PA.pos[key] = {kind: o.kind, sym: o.sym, qty: 0, cost: 0, exp: o.exp, right: o.right, strike: o.strike, iv: o.iv, openDay: today});
  PA.cash -= sq * px * mult;
  if (p.qty === 0 || Math.sign(p.qty) === Math.sign(sq)){
    p.cost = (Math.abs(p.qty) * p.cost + o.qty * px) / (Math.abs(p.qty) + o.qty); p.qty += sq; p.openDay = today;
  } else {
    const closed = Math.min(o.qty, Math.abs(p.qty)), pl = (px - p.cost) * closed * mult * Math.sign(p.qty);
    PA.realized += pl;
    PA.closed.unshift({id: Date.now() + '-' + Math.round(Math.random() * 1e6), t: when, label: ptLabel(o), qty: closed, entry: p.cost, exit: px, pl: ptR2(pl), note: ''});
    PA.closed = PA.closed.slice(0, 200);
    if (p.openDay === today) PA.dt.push(when);
    p.qty += sq;
    if (Math.sign(p.qty) === Math.sign(sq)){ p.cost = px; p.openDay = today; }
  }
  if (p.qty === 0) delete PA.pos[key];
  PA.hist.unshift({t: when, side: o.side, qty: o.qty, label: ptLabel(o), sym: o.sym, px, kind: o.kind, expired: !!o.expired});
  PA.hist = PA.hist.slice(0, 80);
  PA.dt = PA.dt.filter(t => Date.now() - t < 8 * 86400e3);
  ptPoint(true); ptSave(); redraw();
  ptSay(o.expired ? `${ptLabel(o)} expired and settled at $${money(px)}${o.settle ? ', from the closing share price on its expiry day' : ''}.` :
    `Filled: ${o.side === 'buy' ? 'bought' : 'sold'} ${o.qty} ${ptLabel(o)} at $${money(px)}${o.how ? ' (' + o.how + ')' : ''}${at ? ', ' + fD.format(at) + ' at ' + both(new Date(at)) : ''}.`);
}
function ptStockCheck(o, px){
  const held = PA.pos[o.sym]?.qty || 0;
  if (o.side === 'buy'){
    if (o.qty * px > PA.cash + 1e-9) return `Not enough cash: this order costs ${usd(o.qty * px)} and you have ${usd(PA.cash)}.`;
  } else {
    const extra = Math.max(0, o.qty - Math.max(0, held));
    if (extra > 0 && (Math.max(0, -held) + extra) * px > ptEquity()) return 'Short sales are limited to your account value in this simulator.';
  }
  return null;
}
// Selling an option to open needs collateral: the strike in cash for a put, the shares (or their value in cash)
// for a call, or only the gap between strikes when a long option of the same kind and expiry covers it (a spread).
function ptOptCheck(o, px){
  const held = PA.pos[ptKey(o)]?.qty || 0;
  if (o.side === 'buy'){
    const cost = o.qty * px * 100;
    return cost > PA.cash + 1e-9 ? `Not enough cash: this order costs ${usd(cost)} and you have ${usd(PA.cash)}.` : null;
  }
  const opening = Math.max(0, o.qty - Math.max(0, held)); if (!opening) return null;
  const cover = Object.values(PA.pos).find(p => p.kind === 'O' && p.sym === o.sym && p.exp === o.exp && p.right === o.right && p.qty >= opening && p.strike !== o.strike);
  let need, why;
  if (cover){ need = Math.max(0, o.right === 'C' ? cover.strike - o.strike : o.strike - cover.strike) * 100 * opening; why = 'the gap between the two strikes'; }
  else if (o.right === 'P'){ need = o.strike * 100 * opening; why = 'the strike price in cash'; }
  else if ((PA.pos[o.sym]?.qty || 0) >= 100 * opening){ need = 0; why = ''; }
  else { need = (S.q[o.sym]?.price || o.strike) * 100 * opening; why = 'the value of 100 shares per contract, since you do not hold the shares'; }
  return need > PA.cash + px * 100 * opening + 1e-9 ? `Selling this to open needs ${usd(need)} of collateral (${why}) and you have ${usd(PA.cash)} in cash.` : null;
}
const hit = (o, px) => o.type === 'stp' ? (o.side === 'sell' ? px <= o.px : px >= o.px) : (o.side === 'buy' ? px <= o.px : px >= o.px);
const isOpen = sym => mkt(S.q[sym]) === 'open';
const ptHM = new Intl.DateTimeFormat('en-US', {timeZone: NY, hour: 'numeric', minute: '2-digit', hourCycle: 'h23'});
const etMin = t => { const [h, m] = ptHM.format(t).split(':').map(Number); return h * 60 + m; };
// Where a real broker fills a stock: the ask to buy and the bid to sell, from the Nasdaq quote the app checks every
// 15 seconds for the stock on screen; the last trade when no fresh, sensible bid and ask is loaded. The quote's age
// is the server's (age, seconds old when sent) plus the time since this page got it (_rx), so clocks needn't agree.
// The shared copy fills at its saved price.
function stockPx(sym, side){
  const last = S.q[sym]?.price, x = S.xc?.[sym]; if (last == null) return null;
  if (SNAP) return {px: last, how: 'snapshot price, saved ' + savedWhen(SNAP.savedAt)};
  const age = x && x._rx ? (x.age || 0) + (Date.now() - x._rx) / 1000 : Infinity;
  if (x && x.bid > 0 && x.ask >= x.bid && age < 30 && Math.abs(x.ask / last - 1) < 0.02 && Math.abs(x.bid / last - 1) < 0.02)
    return side === 'buy' ? {px: x.ask, how: 'at the ask'} : {px: x.bid, how: 'at the bid'};
  return {px: last, how: 'at the last trade'};
}
// Fill a working order: reduce-only orders shrink to the shares still held, then cash and short limits are checked.
function ptWork(o, px, how, at){
  PA.orders = PA.orders.filter(x => x !== o);
  let qty = o.qty;
  if (o.reduce){ const held = PA.pos[o.sym]?.qty || 0; if (held <= 0){ ptSave(); return; } qty = Math.min(qty, held); }
  const fo = {kind: 'S', sym: o.sym, side: o.side, qty, how}, err = ptStockCheck(fo, px);
  const name = o.type === 'moo' ? 'Market order' : o.type === 'stp' ? 'Stop order' : 'Limit order';
  if (err){ ptSave(); ptSay(`${name} for ${o.sym} was cancelled. ${err}`, true); return; }
  ptFill(fo, ptR2(px), at);
  TK.msg = `${o.type === 'moo' ? 'Queued market order filled.' : name + ' triggered.'} ` + TK.msg;
  if (o.oco) PA.orders = PA.orders.filter(x => x.oco !== o.oco);
  if (o.br) ptBracket(o.sym, qty, o.br.stop, o.br.target);
  ptSave();
}
// Orders are checked against live prices only while the page is open. When it comes back, look through the bars
// it missed: a limit fills at its price (or at the open, if the price gapped through it), a stop at its price or
// the open after a gap, and a market order queued while the market was closed at the next session's opening price.
let catching = false;
async function ptCatchUp(){
  if (SNAP || catching || !PA.orders.length) return; catching = true;
  try{
    for (const o of [...PA.orders]){
      if (!PA.orders.includes(o) || o.kind === 'O') continue;      // option prices have no history to look back through
      const from = o.chk || o.id; if (Date.now() - from < 120e3) continue;
      const range = Date.now() - from < 4.5 * 86400e3 ? '1W' : '1M';
      let d; try{ d = await fetchChart(o.sym, range); }catch{ continue; }
      const bars = (d.bars || []).filter(b => b.t > from && b.t < Date.now() - 60e3 && (range !== '1W' || (etMin(b.t) >= 570 && etMin(b.t) < 960)));
      let done = false;
      for (const b of bars){
        const op = b.o ?? b.c, lo = b.l ?? b.c, hi = b.h ?? b.c;
        if (o.type === 'moo'){ ptWork(o, op, 'at the opening price', b.t); done = true; break; }
        const touched = o.type === 'stp' ? (o.side === 'sell' ? lo <= o.px : hi >= o.px) : (o.side === 'buy' ? lo <= o.px : hi >= o.px);
        if (!touched) continue;
        const gapped = o.type === 'stp' ? (o.side === 'sell' ? op <= o.px : op >= o.px) : (o.side === 'buy' ? op <= o.px : op >= o.px);
        ptWork(o, gapped ? op : o.px, gapped ? 'at the open, after the price gapped past your level' : 'at your ' + (o.type === 'stp' ? 'stop' : 'limit') + ' price', b.t);
        done = true; break;
      }
      if (!done && PA.orders.includes(o)){ if (bars.length) o.chk = bars[bars.length - 1].t; o.caught = true; ptSave(); }
    }
  } finally { catching = false; }
  renderPaperLive();
}
if (!SNAP){ setTimeout(ptCatchUp, 3000); setInterval(() => { if (!document.hidden) ptCatchUp(); }, 600e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(ptCatchUp, 2000); }); }
function ptBracket(sym, qty, stop, target){
  const oco = stop && target ? 'b' + Date.now() : undefined;
  if (stop) PA.orders.push({id: Date.now() + 1, kind: 'S', sym, side: 'sell', qty, type: 'stp', px: stop, oco, reduce: true});
  if (target) PA.orders.push({id: Date.now() + 2, kind: 'S', sym, side: 'sell', qty, type: 'lmt', px: target, oco, reduce: true});
}
function ptPlace(){
  const sym = S.sym, q = S.q[sym], qty = Math.floor(+TK.qty);
  if (!q || q.price == null) return ptSay('No price for ' + sym + ' yet.', true);
  if (!(qty > 0) || qty > 1e6) return ptSay('Enter a quantity of 1 or more.', true);
  if (TK.tab === 'O'){
    const c = TK.c;
    if (!c || c.sym !== sym) return ptSay('Tap a call or put price in the Options chain card first.', true);
    if (ptExpMs(c.exp) <= Date.now()) return ptSay('That contract has expired.', true);
    const o = {kind: 'O', sym, side: TK.oside, qty, exp: c.exp, right: c.right, strike: c.strike, iv: ptVol.get(sym)};
    const oq = optQ(c);
    if (!SNAP && (!isOpen(sym) || (oq?.real && !freshQ(oq)))){
      // Options trade only in the regular session, so outside it the order waits for the first quote after the next
      // open. In the session, an old quote is refreshed first and the order fills at the new one.
      if (oq){ const err = ptOptCheck(o, fillPx(oq, o.side)); if (err) return ptSay(err, true); }
      const open = isOpen(sym);
      o.type = open ? 'mkt' : 'moo'; o.id = Date.now();
      PA.orders.push(o); ptSave(); ptAsk(sym, c.exp, [c.strike]);
      TK.qty = '1';
      return ptSay(open ? `Getting a current quote for ${ptLabel(o)}: the one loaded is ${quoteAge(c).replace('quote from ', 'from ')}. The order fills at the new ${o.side === 'buy' ? 'ask' : 'bid'} in a few seconds.`
        : `Option order queued: ${o.side} ${qty} ${ptLabel(o)}. Options trade from 9:30 AM to 4:00 PM ET, so it fills at the ${o.side === 'buy' ? 'ask' : 'bid'} of the first quote after the next open, while this page is open.`);
    }
    if (!oq) return ptSay('No price is available for that contract right now.', true);
    const px = fillPx(oq, o.side);
    if (!(px > 0)) return ptSay('There is no bid for that contract, so it cannot be sold.', true);
    const err = ptOptCheck(o, px); if (err) return ptSay(err, true);
    o.how = optHow(c, o.side, oq);
    ptFill(o, px);
  } else {
    const o = {kind: 'S', sym, side: TK.side, qty};
    if (TK.type !== 'mkt'){ const p = ptR2(+TK.px); if (!(p > 0)) return ptSay(`Enter a ${TK.type === 'stp' ? 'stop' : 'limit'} price.`, true); o.type = TK.type; o.px = p; }
    const stop = o.side === 'buy' && +TK.stop > 0 ? ptR2(+TK.stop) : null, target = o.side === 'buy' && +TK.target > 0 ? ptR2(+TK.target) : null;
    const ref = o.type === 'lmt' ? o.px : q.price;
    if (stop && stop >= ref) return ptSay('A stop-loss must be below the price you are buying at.', true);
    if (target && target <= ref) return ptSay('A take-profit must be above the price you are buying at.', true);
    const err = ptStockCheck(o, o.type === 'lmt' ? o.px : q.price); if (err) return ptSay(err, true);
    const reached = !o.type || hit(o, q.price);
    // The shared copy's prices are saved and never move: orders fill at the saved price, and a limit or stop the
    // saved price hasn't reached would wait forever, so it is refused with the reason.
    if (SNAP && !reached) return ptSay(`Prices in this shared copy are saved and don't move, so a ${o.type === 'stp' ? 'stop' : 'limit'} at $${money(o.px)} would never fill here. Use a market order, or a level the saved price of $${money(q.price)} has already reached.`, true);
    if (!SNAP && (!isOpen(sym) || !reached)){
      // Outside the regular session nothing fills: a market order waits for the next open, as at a broker.
      if (!o.type) o.type = 'moo';
      o.id = Date.now(); if (stop || target) o.br = {stop, target};
      if (o.side === 'sell' && (PA.pos[sym]?.qty || 0) > 0) o.reduce = true;
      PA.orders.push(o); ptSave();
      const kind = o.type === 'stp' ? 'Stop' : 'Limit';
      ptSay(o.type === 'moo' ? `Market order queued: ${o.side} ${qty} ${sym}. The market is closed, so it fills at the opening price of the next regular session (9:30 AM ET).`
        : reached ? `${kind} order queued: ${o.side} ${qty} ${sym} at $${money(o.px)}. The price is already past that level, so it fills at the next open (9:30 AM ET)${o.type === 'lmt' ? ', at your limit or better' : ', as a market order'}.`
        : `${kind} order working: ${o.side} ${qty} ${sym} at $${money(o.px)}. It fills during regular hours (9:30 AM to 4:00 PM ET) when the price ${hitWord(o)} that level.`);
    } else {
      const sp = stockPx(sym, o.side);
      const px = o.type === 'lmt' ? (o.side === 'buy' ? Math.min(o.px, sp.px) : Math.max(o.px, sp.px)) : sp.px;
      o.how = o.type === 'lmt' ? (SNAP ? 'limit; ' + sp.how : 'limit') : sp.how;
      ptFill(o, px);
      if (stop || target){ ptBracket(sym, qty, stop, target); ptSave();
        TK.msg += ` ${[stop && 'Stop-loss at ' + usd(stop), target && 'take-profit at ' + usd(target)].filter(Boolean).join(' and ')} set${SNAP ? ', in Working orders; saved prices don\'t move, so they won\'t trigger here' : ''}.`; }
    }
    TK.stop = TK.target = '';
  }
  TK.qty = TK.tab === 'O' ? '1' : '';
}
const hitWord = o => (o.type === 'stp' ? (o.side === 'sell' ? 'falls to' : 'rises to') : (o.side === 'buy' ? 'falls to' : 'rises to'));
function ptClose(key){
  const p = PA.pos[key]; if (!p) return;
  const side = p.qty > 0 ? 'sell' : 'buy', qty = Math.abs(p.qty);
  const mine = o => p.kind === 'S' ? o.kind !== 'O' && (o.reduce || o.close) && o.sym === p.sym : o.kind === 'O' && o.close && ptKey(o) === key;
  if (!SNAP && !isOpen(p.sym)){                         // outside the session a close waits for the next open
    PA.orders = PA.orders.filter(o => !mine(o));
    if (p.kind === 'S'){
      PA.orders.push({id: Date.now(), kind: 'S', sym: p.sym, side, qty, type: 'moo', reduce: p.qty > 0, close: true});
      ptSave(); return ptSay(`The market is closed, so closing ${p.sym} is queued as a market order for the next open (9:30 AM ET).`);
    }
    PA.orders.push({id: Date.now(), kind: 'O', sym: p.sym, side, qty, exp: p.exp, right: p.right, strike: p.strike, iv: p.iv, type: 'moo', close: true});
    ptSave(); refreshHeld();
    return ptSay(`Options trade from 9:30 AM to 4:00 PM ET, so closing ${ptLabel(p)} is queued for the ${side === 'sell' ? 'bid' : 'ask'} of the first quote after the next open.`);
  }
  if (p.kind === 'S' && S.q[p.sym]?.price == null) return ptSay('No price for ' + p.sym + ' right now.', true);
  const oq = p.kind === 'O' ? optQ(p) : null;
  if (p.kind === 'O' && !oq) return ptSay('No price is available for that contract right now.', true);
  if (oq && !SNAP && oq.real && !freshQ(oq)){         // an old quote in the session: refresh it, then fill at the new one
    PA.orders = PA.orders.filter(o => !mine(o));
    PA.orders.push({id: Date.now(), kind: 'O', sym: p.sym, side, qty, exp: p.exp, right: p.right, strike: p.strike, iv: p.iv, type: 'mkt', close: true});
    ptSave(); ptAsk(p.sym, p.exp, [p.strike]);
    return ptSay(`Getting a current quote to close ${ptLabel(p)}; it fills at the new ${side === 'sell' ? 'bid' : 'ask'} in a few seconds.`);
  }
  const sp = p.kind === 'S' ? stockPx(p.sym, side) : null;
  ptFill({kind: p.kind, sym: p.sym, side, qty, exp: p.exp, right: p.right, strike: p.strike, iv: p.iv, how: sp ? sp.how : optHow(p, side, oq)}, sp ? sp.px : fillPx(oq, side));
  PA.orders = PA.orders.filter(o => !mine(o));          // its stop and target, or a queued close, go with it
  ptSave();
}
// The share price an option settles against: the close on its expiry day (from daily bars), not whatever the price
// is when the page is next opened. Returns null while those bars are still loading.
const settleTry = new Map();
function settlePx(p){
  const want = p.exp.replace(/-/g, ''), bar = (S.chart.get(p.sym + '|1M')?.data?.bars || []).find(b => b.d === want);
  if (bar) return {px: bar.c, bar: true};
  const px = S.q[p.sym]?.price;
  if (ptDay() === p.exp && px != null) return {px, bar: false};            // the evening of expiry day: today's close
  const n = (settleTry.get(p.sym) || 0) + 1; settleTry.set(p.sym, n);
  if (n > 3) return px != null ? {px, bar: false} : null;                  // no history available: fall back to the price now
  fetchChart(p.sym, '1M').then(() => renderPaperLive()).catch(() => {});
  return null;
}
// A waiting option order fills at the first current chain quote in the session (see freshQ): the ask to buy, the
// bid to sell. It is dropped if the contract expires first, and a close shrinks to what is still held.
function ptOptWork(o){
  const drop = (msg) => { PA.orders = PA.orders.filter(x => x !== o); ptSave(); if (msg) ptSay(msg, true); };
  if (ptExpMs(o.exp) <= Date.now()) return drop(`The waiting order for ${ptLabel(o)} was cancelled: the contract expired before it could fill.`);
  if (SNAP || !isOpen(o.sym)) return;
  let qty = o.qty;
  if (o.close){ const held = PA.pos[ptKey(o)]?.qty || 0; qty = Math.min(qty, Math.max(0, o.side === 'sell' ? held : -held)); if (!qty) return drop(); }
  const q = realQ(o);
  if (!freshQ(q)){ ptAsk(o.sym, o.exp, [o.strike]); return; }
  const px = fillPx(q, o.side);
  if (!(px > 0) && o.side === 'sell' && !o.close) return drop(`The waiting order to sell ${ptLabel(o)} was cancelled: there was no bid for it.`);
  const fo = {kind: 'O', sym: o.sym, side: o.side, qty, exp: o.exp, right: o.right, strike: o.strike, iv: o.iv, how: optHow(o, o.side, q)};
  const err = ptOptCheck(fo, px); if (err) return drop(`The waiting order for ${ptLabel(o)} was cancelled. ${err}`);
  PA.orders = PA.orders.filter(x => x !== o);
  ptFill(fo, px);
  TK.msg = `${o.type === 'moo' ? 'Option order queued while the market was closed has filled.' : 'Option order filled at a current quote.'} ` + TK.msg;
  ptSave();
}
function ptHousekeeping(){
  for (const p of Object.values(PA.pos)){
    if (p.kind !== 'O' || ptExpMs(p.exp) > Date.now()) continue;
    const s = settlePx(p); if (!s) continue;
    ptFill({kind: 'O', sym: p.sym, side: p.qty > 0 ? 'sell' : 'buy', qty: Math.abs(p.qty), exp: p.exp, right: p.right, strike: p.strike, expired: true, settle: s.bar}, ptR2(Math.max(0, p.right === 'C' ? s.px - p.strike : p.strike - s.px)));
  }
  for (const o of [...PA.orders]){
    if (!PA.orders.includes(o)) continue;
    if (o.kind === 'O'){ ptOptWork(o); continue; }
    const q = S.q[o.sym], px = q?.price; if (px == null) continue;
    if (SNAP){                                         // orders queued here before the shared copy filled at its saved price
      if (o.type === 'moo' || hit(o, px)){ const sp = stockPx(o.sym, o.side);
        ptWork(o, o.type === 'lmt' ? (o.side === 'buy' ? Math.min(o.px, sp.px) : Math.max(o.px, sp.px)) : sp.px, sp.how); }
      continue;
    }
    if (!isOpen(o.sym)) continue;
    if (o.type === 'moo'){
      const today = ptDay(o.id) === ptDay();
      if (today && etMin(o.id) < 570 && q.open > 0) ptWork(o, q.open, 'at the opening price');
      else if (today) { const sp = stockPx(o.sym, o.side); ptWork(o, sp.px, sp.how); }
      else if (o.caught && q.open > 0) ptWork(o, q.open, 'at the opening price');      // missed sessions checked first
      continue;
    }
    if (!hit(o, px)) continue;
    const sp = stockPx(o.sym, o.side);
    if (o.type === 'lmt') ptWork(o, o.side === 'buy' ? Math.min(o.px, sp.px) : Math.max(o.px, sp.px), 'limit');
    else ptWork(o, sp.px, 'stop triggered, filled ' + sp.how);
  }
}
function ptPoint(force){                             // account value over time, for the curve
  if (SNAP) return;
  for (const p of Object.values(PA.pos)) if (p.kind === 'S' && S.q[p.sym]?.price == null) return;
  const v = ptR2(ptEquity()), last = PA.eq[PA.eq.length - 1], now = Date.now();
  if (!last || force || (now - last.t > 300e3 && Math.abs(v - last.v) > 0.005) || now - last.t > 6 * 3600e3){
    if (!last && v !== PA.start) PA.eq.push({t: now - 1000, v: PA.start});
    PA.eq.push({t: now, v});
    if (PA.eq.length > 600) PA.eq = PA.eq.filter((_, i) => i % 2 === 0 || i > PA.eq.length - 100);
    if (!force) ptSave();
  }
}

/* ---------- drawings ---------- */
function ptCurve(){
  const e = PA.eq; if (e.length < 2) return '<div class="none">The account-value curve appears after your first trade.</div>';
  const W = 600, H = 120, vs = e.map(p => p.v), lo = Math.min(...vs, PA.start), hi = Math.max(...vs, PA.start), pad = (hi - lo) * 0.1 || 50;
  const t0 = e[0].t, span = Math.max(1, e[e.length - 1].t - t0);       // spaced by time, not by point
  const X = i => 4 + (e[i].t - t0) / span * (W - 8), Y = v => 6 + (1 - (v - (lo - pad)) / (hi - lo + 2 * pad)) * (H - 12);
  const last = vs[vs.length - 1], col = last >= PA.start ? 'var(--up)' : 'var(--down)';
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Account value over time"><line x1="4" x2="${W - 4}" y1="${Y(PA.start)}" y2="${Y(PA.start)}" stroke="var(--line2)" stroke-dasharray="4 4"/>
    <polyline fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" points="${e.map((p, i) => X(i).toFixed(1) + ',' + Y(p.v).toFixed(1)).join(' ')}"/></svg>
    <div class="note num" style="margin:4px 0 0">Account value since ${esc(fDY.format(e[0].t))}: low ${usd(Math.min(...vs))}, high ${usd(Math.max(...vs))}, now ${usd(last)}. The dashed line is the ${usd(PA.start)} you started with.</div>`;
}
// Profit or loss at expiry for the option positions in this ticker and expiry, plus the order in the ticket.
function ptPayoff(sym, exp, extra){
  const legs = Object.values(PA.pos).filter(p => p.kind === 'O' && p.sym === sym && p.exp === exp).map(p => ({right: p.right, strike: p.strike, qty: p.qty, prem: p.cost}));
  if (extra){ const m = legs.find(l => l.right === extra.right && l.strike === extra.strike);
    if (m){ const q = m.qty + extra.qty; m.prem = q && Math.sign(q) === Math.sign(m.qty) && Math.sign(extra.qty) === Math.sign(m.qty) ? (Math.abs(m.qty) * m.prem + Math.abs(extra.qty) * extra.prem) / Math.abs(q) : (Math.sign(q) === Math.sign(m.qty) ? m.prem : extra.prem); m.qty = q; }
    else legs.push(extra); }
  const live = legs.filter(l => l.qty); if (!live.length) return '';
  const px = S.q[sym]?.price || live[0].strike;
  const P = s => live.reduce((a, l) => a + l.qty * 100 * (Math.max(0, l.right === 'C' ? s - l.strike : l.strike - s) - l.prem), 0);
  const ks = [...new Set(live.map(l => l.strike))].sort((a, b) => a - b);
  const lo = Math.min(px * 0.75, ks[0] * 0.9), hi = Math.max(px * 1.25, ks[ks.length - 1] * 1.1);
  const xs = [lo, ...ks.filter(k => k > lo && k < hi), hi], ys = xs.map(P);
  const slope = live.filter(l => l.right === 'C').reduce((a, l) => a + l.qty * 100, 0);        // as the stock rises without limit
  const ends = [P(0), ...ks.map(P)], best = slope > 0 ? Infinity : Math.max(...ends), worst = slope < 0 ? -Infinity : Math.min(...ends);
  const be = []; const pts = [0, ...ks, ks[ks.length - 1] * 3];
  for (let i = 1; i < pts.length; i++){ const a = P(pts[i - 1]), b = P(pts[i]); if ((a < 0) !== (b < 0) && a !== b) be.push(pts[i - 1] + (pts[i] - pts[i - 1]) * (0 - a) / (b - a)); }
  const W = 600, H = 150, mn = Math.min(...ys, 0), mx = Math.max(...ys, 0), pad = (mx - mn) * 0.12 || 1;
  const X = s => 6 + (s - lo) / (hi - lo) * (W - 12), Y = v => 8 + (1 - (v - (mn - pad)) / (mx - mn + 2 * pad)) * (H - 26);
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Profit or loss at expiry by share price">
    <line x1="6" x2="${W - 6}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--line2)"/>
    <line x1="${X(px)}" x2="${X(px)}" y1="8" y2="${H - 18}" stroke="var(--muted)" stroke-dasharray="3 4"/>
    <polyline fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round" points="${xs.map((s, i) => X(s).toFixed(1) + ',' + Y(ys[i]).toFixed(1)).join(' ')}"/>
    <text x="6" y="${H - 4}" font-size="11" fill="var(--muted)">${usd(lo)}</text><text x="${W - 6}" y="${H - 4}" font-size="11" fill="var(--muted)" text-anchor="end">${usd(hi)}</text>
    <text x="${Math.max(40, Math.min(W - 40, X(px)))}" y="${H - 4}" font-size="11" fill="var(--muted)" text-anchor="middle">now ${usd(px)}</text></svg>
    <div class="note num" style="margin:4px 0 0">At expiry: ${be.length ? 'breaks even at ' + be.map(b => usd(b)).join(' and ') : 'no breakeven in range'} · most you can make ${best === Infinity ? 'is unlimited' : sg(best)} · most you can lose ${worst === -Infinity ? 'is unlimited' : sg(worst)}.${live.length > 1 || (extra && legs.length > 1) ? ' Includes the options you already hold in this ticker and expiry.' : ''} Shares you hold are not included.</div>`;
}

/* ---------- rendering ---------- */
// Compare with the HTML last written: innerHTML reads back &#39; as ', so notes with an apostrophe re-rendered the
// journal on every tick and wiped a note being typed in another row.
function ptSet(id, html){ const el = $(id); if (el && el._h !== html){ el.innerHTML = html; el._h = html; } }
function ptRenderTicket(){
  const tabs = (act, cur, opts) => `<div class="tabs">${opts.map(([v, l]) => `<button data-pt="${act}" data-v="${v}" class="${v === cur ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const inp = (id, ph, val, wide) => `<input class="pt-in num ${wide ? 'wide' : ''}" id="${id}" inputmode="decimal" placeholder="${ph}" value="${esc(val)}" aria-label="${ph}">`;
  let h = tabs('tab', TK.tab, [['S', 'Stock'], ['O', 'Options']]);
  if (TK.tab === 'S'){
    h += tabs('side', TK.side, [['buy', 'Buy'], ['sell', 'Sell']]) + inp('ptQty', 'Shares', TK.qty) + tabs('type', TK.type, [['mkt', 'Market'], ['lmt', 'Limit'], ['stp', 'Stop']]);
    if (TK.type !== 'mkt') h += inp('ptPx', TK.type === 'stp' ? 'Stop price' : 'Limit price', TK.px);
    if (TK.side === 'buy') h += inp('ptStop', 'Stop-loss (optional)', TK.stop, true) + inp('ptTarget', 'Take-profit (optional)', TK.target, true);
  } else h += tabs('oside', TK.oside, [['buy', 'Buy'], ['sell', 'Sell']]) + inp('ptQty', 'Contracts', TK.qty);
  $('#ptTicket').innerHTML = h;
}
function ptRenderOpt(){
  if (TK.tab !== 'O') return ptSet('#ptOpt', TK.side === 'buy' ? '' : '<p class="note" style="margin:0 0 8px">A sell stop below the price is a stop-loss; a sell limit above it is a take-profit.</p>');
  const c = TK.c, sym = S.sym;
  if (!c || c.sym !== sym) return ptSet('#ptOpt', `<div class="pt-box"><b>No contract selected</b><div class="note" style="margin:4px 0 0">Tap any call or put price in the Options chain card below to load that contract here. Prices come from the ${SNAP ? 'chain saved with this copy' : 'chain'}.</div></div>`);
  const q = optQ(c); if (!q){ ptLoadVol(sym); return ptSet('#ptOpt', '<div class="pt-box"><div class="none">Getting a price for that contract…</div></div>'); }
  const n = Math.floor(+TK.qty) || 1, px = fillPx(q, TK.oside);
  const flag = q.crossed ? `<div class="note pt-warn" style="margin:4px 0 0">⚠ Crossed quote: the bid is above the ask, so this quote is out of date (common after the close). A buy fills at the higher of the two and a sell at the lower.</div>`
    : q.locked ? '<div class="note" style="margin:4px 0 0">Locked quote: the bid equals the ask.</div>' : '';
  const hours = !SNAP && !isOpen(sym) ? '<div class="note" style="margin:4px 0 0">The market is closed. An order placed now waits and fills at the first quote after the next open (9:30 AM ET).</div>' : '';
  ptSet('#ptOpt', `<div class="pt-box"><b>${esc(ptLabel({kind: 'O', ...c}))}</b>
    <div class="note num" style="margin:4px 0 0">Bid ${usd(q.bid)} · Ask ${usd(q.ask)} · ${q.real ? esc(quoteAge(c)) : 'model estimate, because no quote is loaded for this contract'}</div>${flag}${hours}
    ${ptPayoff(sym, c.exp, {right: c.right, strike: c.strike, qty: TK.oside === 'buy' ? n : -n, prem: px})}</div>`);
}
function ptRenderEst(){
  const sym = S.sym, q = S.q[sym], qty = Math.floor(+TK.qty) || 0, go = $('#ptGo');
  let est = '', label = 'Buy', sell = false;
  if (TK.tab === 'O'){
    sell = TK.oside === 'sell'; label = sell ? 'Sell option' : 'Buy option';
    const oq = TK.c && TK.c.sym === sym ? optQ(TK.c) : null;
    if (oq){ const px = fillPx(oq, TK.oside);
      est = qty ? `${qty} contract${qty === 1 ? '' : 's'} at ${usd(px)} = ${usd(px * 100 * qty)} ${sell ? 'received' : 'paid'} (each covers 100 shares)`
        : `${usd(px)} a share, ${usd(px * 100)} a contract (each covers 100 shares)`; }
  } else {
    sell = TK.side === 'sell'; label = (sell ? 'Sell ' : 'Buy ') + sym;
    const px = TK.type !== 'mkt' && +TK.px > 0 ? +TK.px : q?.price;
    if (px != null) est = qty ? `${qty} share${qty === 1 ? '' : 's'} at ${TK.type === 'lmt' ? 'a limit of' : TK.type === 'stp' ? 'a stop of' : 'about'} ${usd(px)} = ${usd(qty * px)}` : `Last price ${usd(px)}`;
  }
  if (TK.armed) label = 'Confirm: ' + label;
  setText($('#ptEst'), est); setText(go, label); go.classList.toggle('sell', sell); go.disabled = !q || q.price == null;
  const m = $('#ptMsg'); setText(m, TK.msg); m.className = 'pt-msg ' + (TK.bad ? 'down' : 'up');
}
// Positions update in place, row by row and cell by cell, so a Close button under the pointer (or holding keyboard
// focus) is the same element after the next price tick and the press still lands.
function ptPosTable(pos){
  const box = $('#ptPos');
  if (!pos.length){ box._rows = null; return ptSet('#ptPos', '<div class="none">No open positions. Place an order above to start.</div>'); }
  let tb = box._rows;
  if (!tb || !box.contains(tb)){
    box.innerHTML = '<div class="scroll"><table class="rs num"><thead><tr><th>Position</th><th>Qty</th><th>Avg cost</th><th>Now</th><th>Value</th><th>Profit / loss</th><th></th></tr></thead><tbody></tbody></table></div>';
    box._h = null; tb = box._rows = box.querySelector('tbody');
  }
  const have = new Map([...tb.children].map(tr => [tr.dataset.k, tr]));
  pos.forEach(([k, p], i) => {
    let tr = have.get(k);
    if (!tr){
      tr = document.createElement('tr'); tr.dataset.k = k;
      tr.innerHTML = '<td></td><td></td><td></td><td></td><td></td><td></td><td><button class="pt-sm" data-pt="close">Close</button></td>';
      const b = tr.querySelector('button'); b.dataset.k = k; b.setAttribute('aria-label', 'Close ' + ptLabel(p));
    }
    have.delete(k);
    if (tb.children[i] !== tr) tb.insertBefore(tr, tb.children[i] || null);
    const m = ptMark(p), pl = (m - p.cost) * p.qty * ptMult(p), base = Math.abs(p.cost * p.qty * ptMult(p)), oq = p.kind === 'O' ? optQ(p) : null;
    const kind = p.kind === 'S' ? (p.qty < 0 ? 'Short stock' : 'Stock') : (p.qty < 0 ? 'Short option' : 'Option') + ' · ' + (oq?.real ? (SNAP ? 'saved quote' : 'chain quote') : 'model estimate');
    [`${esc(ptLabel(p))}<span class="k">${kind}</span>`, String(p.qty), usd(p.cost), usd(m), (p.qty < 0 ? '−' : '') + usd(Math.abs(m * p.qty * ptMult(p))),
      `${sg(pl)}${base ? ` (${pct(pl / base * 100)})` : ''}`].forEach((h, j) => { const td = tr.children[j]; if (td._h !== h){ td.innerHTML = h; td._h = h; } });
    const c = cls(pl); if (tr.children[5].className !== c) tr.children[5].className = c;
  });
  for (const tr of have.values()) tr.remove();
}
function renderPaperLive(){
  const root = $('#paper'); if (!root) return;
  if (!$('#ptStats')){
    root.innerHTML = `<div class="stats" id="ptStats" style="margin-top:0;padding-top:0;border-top:0"></div>
      <div id="ptEq" style="margin-top:12px"></div>
      <div id="ptTicket" class="pt-row"></div><div id="ptOpt"></div>
      <div class="pt-row"><button class="pt-go" id="ptGo" data-pt="go">Buy</button><span id="ptEst" class="num muted"></span></div>
      <div class="pt-msg" id="ptMsg" role="status"></div>
      <div class="pt-sec"><div class="sub2">Positions</div><div id="ptPos"></div></div>
      <div id="ptOrders"></div>
      <div class="pt-sec"><div class="sub2">Trade journal</div><div id="ptJournal"></div></div>
      <div class="pt-sec"><div class="sub2">Recent fills</div><div id="ptHist"></div></div>
      <p class="note" id="ptDT"></p>
      <p class="note">${SNAP ? 'This shared copy uses saved prices, so positions don\'t move until the snapshot is refreshed. Orders fill right away at the saved price, marked "snapshot price"; a limit or stop must already be reached, since saved prices never move. '
        : 'Orders fill only in regular hours (9:30 AM to 4:00 PM ET): at the ask to buy and the bid to sell when a current quote is loaded, otherwise stocks at the last trade. Outside those hours they wait for the next open. When you come back to the page, stock orders are checked against the prices you missed; option orders fill only while the page is open. '}The account starts with ${usd(PA.start)} of pretend cash and is kept in this browser only. <button class="pt-sm" data-pt="reset">Reset account</button></p>`;
    refreshHeld();
  }
  if (!S.sym) return;
  ptHousekeeping(); ptPoint();
  if (S.viewTab !== 'trade') return;                   // orders are still checked; the card draws when Trade is open
  if (TK.sym !== S.sym){ if (TK.sym) TK.msg = ''; TK.sym = S.sym; ptRenderTicket(); }   // keep a fill message from before Trade first opened
  const pos = Object.entries(PA.pos), eq = ptEquity(), open = pos.reduce((a, [, p]) => a + (ptMark(p) - p.cost) * p.qty * ptMult(p), 0);
  const tile = (l, v, c) => `<div class="stat"><span>${l}</span><b class="num ${c || ''}">${v}</b></div>`;
  ptSet('#ptStats', tile('Account value', usd(eq)) + tile('Cash', usd(PA.cash)) +
    tile('Open profit / loss', sg(open), pos.length ? cls(open) : '') + tile('Closed profit / loss', sg(PA.realized), PA.realized ? cls(PA.realized) : ''));
  ptSet('#ptEq', ptCurve());
  ptPosTable(pos);
  ptSet('#ptOrders', PA.orders.length ? `<div class="pt-sec"><div class="sub2">Working orders</div>${SNAP ? '<p class="note" style="margin:4px 0 8px">Prices in this shared copy are saved and don\'t move, so these orders won\'t trigger here.</p>' : ''}${PA.orders.map(o => o.kind === 'O' ?
    `<div class="ev"><div><b>${o.side === 'buy' ? 'Buy' : 'Sell'} ${o.qty} ${esc(ptLabel(o))}${o.close ? ' to close' : ''} · market order</b><span>${o.type === 'moo' ? `Placed while the market was closed; fills at the ${o.side === 'buy' ? 'ask' : 'bid'} of the first quote after the next open, while this page is open.` : `Waiting for a current quote; fills at its ${o.side === 'buy' ? 'ask' : 'bid'} in a few seconds.`}</span></div><button class="pt-sm" data-pt="cancel" data-k="${o.id}">Cancel</button></div>` :
    o.type === 'moo' ?
    `<div class="ev"><div><b>${o.side === 'buy' ? 'Buy' : 'Sell'} ${o.qty} ${esc(o.sym)} at the open · market order</b><span>Placed while the market was closed; fills at the opening price of the next regular session.</span></div><button class="pt-sm" data-pt="cancel" data-k="${o.id}">Cancel</button></div>` :
    `<div class="ev"><div><b>${o.side === 'buy' ? 'Buy' : 'Sell'} ${o.qty} ${esc(o.sym)} at ${usd(o.px)} · ${o.type === 'stp' ? (o.reduce ? 'stop-loss' : 'stop') : (o.reduce ? 'take-profit' : 'limit')}</b><span>Fills when the price ${hitWord(o)} ${usd(o.px)}${o.oco ? '; filling it cancels its partner order' : ''}${o.br ? '; then sets ' + [o.br.stop && 'a stop-loss at ' + usd(o.br.stop), o.br.target && 'a take-profit at ' + usd(o.br.target)].filter(Boolean).join(' and ') : ''}.</span></div><button class="pt-sm" data-pt="cancel" data-k="${o.id}">Cancel</button></div>`).join('')}</div>` : '');
  const cl = PA.closed, wins = cl.filter(c => c.pl > 0), losses = cl.filter(c => c.pl < 0), avg = a => a.length ? a.reduce((x, c) => x + c.pl, 0) / a.length : null;
  ptSet('#ptJournal', cl.length ? `<div class="stats" style="margin-top:0;padding-top:0;border-top:0">${
    tile('Closed trades', cl.length) + tile('Win rate', Math.round(wins.length / cl.length * 100) + '%') +
    tile('Average win / loss', `${avg(wins) == null ? '—' : sg(avg(wins))} / ${avg(losses) == null ? '—' : sg(avg(losses))}`) +
    tile('Best / worst', `${sg(Math.max(...cl.map(c => c.pl)))} / ${sg(Math.min(...cl.map(c => c.pl)))}`)}</div>
    <div class="scroll" style="margin-top:10px"><table class="rs num"><tr><th>Closed</th><th>Position</th><th>Qty</th><th>Entry</th><th>Exit</th><th>Profit / loss</th><th style="text-align:left;width:32%">Note</th></tr>${cl.slice(0, 15).map(c =>
      `<tr><td>${esc(fD.format(c.t))}</td><td>${esc(c.label)}</td><td>${c.qty}</td><td>${usd(c.entry)}</td><td>${usd(c.exit)}</td><td class="${cls(c.pl)}">${sg(c.pl)}</td><td style="text-align:left"><input class="pt-note" id="ptNote-${esc(c.id)}" data-note="${esc(c.id)}" maxlength="200" placeholder="Why did you take it? What happened?" value="${esc(c.note || '')}" aria-label="Note for ${esc(c.label)}"></td></tr>`).join('')}</table></div>` :
    '<div class="none">Closed trades appear here with their result and a note you can write for each.</div>');
  ptSet('#ptHist', PA.hist.length ? PA.hist.slice(0, 6).map(f =>
    `<div class="fact"><span>${f.expired ? 'Expired' : f.side === 'buy' ? 'Bought' : 'Sold'} ${f.qty} ${esc(f.label)} at ${usd(f.px)} <span class="muted">· ${esc(fD.format(f.t))}, ${esc(both(new Date(f.t)))}</span></span></div>`).join('') :
    '<div class="none">No fills yet.</div>');
  const today = ptDay(), dToday = PA.dt.filter(t => ptDay(t) === today).length, dWeek = PA.dt.filter(t => Date.now() - t < 7 * 86400e3).length;
  setText($('#ptDT'), `Day trades: ${dToday} today, ${dWeek} in the past 7 days. A day trade is a position opened and closed on the same trading day.`);
  ptRenderOpt(); ptRenderEst();
}
function renderPaper(){ ptRenderTicket(); renderPaperLive(); }
function ptReset(){ const c = startCash(); Object.assign(PA, {cash: c, start: c, pos: {}, orders: [], hist: [], dt: [], realized: 0, closed: [], eq: []}); ptSave(); redraw(); }
// With "Confirm before placing orders" on in Settings, the first press arms the order and the second places it.
function ptGo(){ if (set().confirmOrders && !TK.armed){ TK.armed = true; ptSay('Check the order details beside the button, then press Confirm to place it.'); } else { TK.armed = false; ptPlace(); } }
$('#paper').addEventListener('click', e => {
  const b = e.target.closest('[data-pt]'); if (!b) return;
  const a = b.dataset.pt, v = b.dataset.v;
  if (a !== 'go') TK.armed = false;
  if (a === 'reset'){
    if (!b.dataset.sure){ b.dataset.sure = '1'; b.textContent = 'Tap again to erase all paper trades'; return; }
    delete b.dataset.sure; b.textContent = 'Reset account';
    ptReset(); ptSay('Account reset.');
  }
  else if (a === 'tab'){ if (TK.tab !== v) TK.qty = v === 'O' ? '1' : ''; TK.tab = v; TK.msg = ''; }   // shares and contracts don't carry over
  else if (a === 'side') TK.side = v;
  else if (a === 'oside') TK.oside = v;
  else if (a === 'type') TK.type = v;
  else if (a === 'go') ptGo();
  else if (a === 'close') ptClose(b.dataset.k);
  else if (a === 'cancel'){ PA.orders = PA.orders.filter(o => String(o.id) !== b.dataset.k); ptSave(); ptSay('Order cancelled.'); }
  renderPaper();
});
$('#paper').addEventListener('input', e => {
  const map = {ptQty: 'qty', ptPx: 'px', ptStop: 'stop', ptTarget: 'target'};
  if (map[e.target.id]){ TK.armed = false; TK[map[e.target.id]] = e.target.value; ptRenderOpt(); ptRenderEst(); }
});
$('#paper').addEventListener('change', e => {
  const id = e.target.dataset.note; if (!id) return;
  const c = PA.closed.find(x => String(x.id) === id); if (c){ c.note = e.target.value.slice(0, 200); ptSave(); }
});
$('#paper').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.pt-in')){ ptGo(); renderPaper(); } });
return {
  renderPaperLive, paperSyms, feed,
  reset(){ ptReset(); TK.msg = ''; renderPaper(); },
  summary(){ const pos = Object.values(PA.pos);
    return {start: PA.start, equity: ptEquity(), cash: PA.cash, realized: PA.realized, positions: pos.length, orders: PA.orders.length, trades: PA.closed.length,
      open: pos.reduce((a, p) => a + (ptMark(p) - p.cost) * p.qty * ptMult(p), 0)}; },
  fills: sym => PA.hist.filter(f => f.kind === 'S' && (f.sym || f.label) === sym && !f.expired),   // for the chart's entry and exit markers
  selected: () => TK.c,
  pick(c){ if (TK.tab !== 'O' || !TK.qty) TK.qty = '1'; TK.tab = 'O'; TK.c = c; TK.msg = ''; ptLoadVol(c.sym); ptRenderTicket(); renderPaperLive(); $('#ptTicket').scrollIntoView({block: 'center', behavior: 'smooth'}); },
  side(s){                                             // the b and s keys: Buy or Sell on the ticket that is showing
    if (s !== 'buy' && s !== 'sell') return;
    if (TK.tab === 'O') TK.oside = s; else TK.side = s;
    TK.armed = false; ptRenderTicket(); renderPaperLive();
  }
};
};
