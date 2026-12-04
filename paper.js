/* Pulse paper trading: a simulator kept in this browser. Nothing is sent to a broker. */
window.PulsePaper = function(env){
const {$, esc, store, S, SNAP, usd, money, pct, cls, fD, fT, fDY, both, setText, fetchChart, inflight} = env;
const mkt = env.mkt || (() => 'open');
const getJSON = env.getJSON || (() => Promise.reject(new Error('no data')));
const redraw = env.scheduleDraw || (() => {});
const due = env.due || (() => true);                 // the page's timer gate: slower on the Saver setting
const trust = env.trust || (() => null), srcText = env.srcText || (() => ''), secsAgo = env.secsAgo || (() => '');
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
.pt-warn{color:var(--gold)}
.pt-chk{display:inline-flex;gap:6px;align-items:center;font-size:12.5px;color:var(--muted);cursor:pointer;min-height:30px}
.pt-chk input{width:16px;height:16px;accent-color:var(--up)}
.pt-live{font-size:12px;color:var(--muted);margin:10px 0 0;display:flex;gap:4px 14px;flex-wrap:wrap;align-items:center}
.pt-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--up);margin-right:6px;vertical-align:1px}
.pt-dot.delay{background:var(--gold)} .pt-dot.bad{background:var(--down)}
.pt-sub{display:block;font-size:11px;margin-top:1px}`;
document.body.append(ptStyle);

const PT_RATE = 0.04, set = () => (env.settings ? env.settings() : {});
const startCash = () => Math.max(1000, Math.min(1e8, +set().paperStart || 100000));   // from Settings, used on reset
// A saved account is checked field by field, so a damaged or hand-edited one (say, from an old backup) loses the bad
// entries instead of stopping the page. The same check runs on an account that arrives from another window.
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v), fin = Number.isFinite;
const okContract = o => o.kind === 'S' || (typeof o.exp === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.exp) && (o.right === 'C' || o.right === 'P') && fin(o.strike) && o.strike > 0);
function ptNorm(saved){
  const A = Object.assign({cash: startCash(), start: startCash(), pos: {}, orders: [], hist: [], dt: [], realized: 0, closed: [], eq: []}, isObj(saved) ? saved : {});
  for (const k of ['orders', 'hist', 'dt', 'closed', 'eq']) if (!Array.isArray(A[k])) A[k] = [];
  if (!isObj(A.pos)) A.pos = {};
  if (!(fin(A.start) && A.start > 0)) A.start = 100000;   // accounts made before the setting existed
  if (!fin(A.cash)) A.cash = A.start;
  if (!fin(A.realized)) A.realized = 0;
  for (const [k, p] of Object.entries(A.pos))
    if (!isObj(p) || (p.kind !== 'S' && p.kind !== 'O') || typeof p.sym !== 'string' || !fin(p.qty) || !p.qty || !fin(p.cost) || !okContract(p)) delete A.pos[k];
  A.orders = A.orders.filter(o => {
    if (!isObj(o) || typeof o.sym !== 'string' || !fin(o.qty) || !(o.qty > 0) || (o.side !== 'buy' && o.side !== 'sell')) return false;
    if (o.px == null && o.limit != null) o.px = o.limit;   // orders saved by the first version
    if (!o.kind) o.kind = 'S'; if (!o.type) o.type = 'lmt';
    if (o.amt != null && !(fin(o.amt) && o.amt > 0)) delete o.amt;
    return (o.kind === 'S' || o.kind === 'O') && okContract(o) && (o.type === 'moo' || o.type === 'mkt' || (fin(o.px) && o.px > 0));
  });
  A.hist = A.hist.filter(f => isObj(f) && fin(f.t) && fin(f.px));
  A.closed = A.closed.filter(c => isObj(c) && fin(c.t) && fin(c.pl));
  A.eq = A.eq.filter(e => isObj(e) && fin(e.t) && fin(e.v));
  A.dt = A.dt.filter(fin);
  if (A.sids !== undefined) A.sids = Array.isArray(A.sids) ? A.sids.filter(x => typeof x === 'string').slice(-40) : [];
  return A;
}
const PA = ptNorm(store.get('ap.paper', null));
// Replace the account in place (other code holds on to PA itself).
function ptAdopt(acct){ const n = ptNorm(acct); for (const k of Object.keys(PA)) delete PA[k]; Object.assign(PA, n); }
// Share counts can be fractional (a dollar amount buys part of a share): kept to 6 decimal places, so adding and
// selling never leaves a position of 0.0000000001 shares behind.
const r6 = n => Math.round(n * 1e6) / 1e6;
const fq = n => String(r6(n));
const f6 = n => Math.floor(n * 1e6 + 1e-6) / 1e6;      // a dollar amount's shares round down, so they never cost more than it
const TK = {sym: null, tab: 'S', side: 'buy', qty: '', amt: '', by: 'shares', ext: false, type: 'mkt', px: '', stop: '', target: '', c: null, oside: 'buy', msg: '', bad: false};
const ptVol = new Map(), ptVolBad = new Set(), OQ = new Map();
const ptISO = new Intl.DateTimeFormat('en-CA', {timeZone: NY, year: 'numeric', month: '2-digit', day: '2-digit'});
const ptDay = t => ptISO.format(t ?? Date.now());
const ptR2 = n => Math.round(n * 100) / 100;
/* ---------- one account for every window ----------
   In the app on your Mac (not the shared copy or the website), Pulse itself keeps the account (/api/paper), so every
   tab and browser trades the same one. Each save names the version it was based on. If another window saved first,
   this one takes the newer account instead of saving over it, so two windows can't undo each other's fills or fill
   one order twice; your own action (an order, a close, a cancel, a note) then runs again on the newer account, the
   way a broker takes an order rather than a whole account: checked again against the cash, the shares held and the
   price now. The price stream carries the version number, so other windows update within a second. This browser's
   own copy is only a cache, for a fast start. */
let SERVER = !!env.paperServer && !SNAP;
let rev = SERVER ? store.get('ap.paperRev', null) : null;   // the shared version this copy matches; null: never matched
let synced = !SERVER, behind = false, pushing = false, pushQ = false, dirty = false, pulling = false, wantPull = false;
// curAct: the user's action being run. acts: user actions in changes not saved yet. unsure: a save whose answer never
// came ({sid, acts, swap}). swapAfter: the account "Switch to that account" replaced, kept once the switch is saved.
let curAct = null, acts = [], unsure = null, swapAfter = null;
const lostMsg = 'Another Pulse window kept changing this practice account at the same moment, so your last action was not applied. The latest account is shown: check it, then try again.';
const goneMsg = 'Another Pulse window changed this practice account at the same moment, so your last action no longer applied. The latest account is shown.';
function ptUser(fn, quiet){                            // run a user's action, remembered in case it must run again
  const a = {fn, quiet, tk: JSON.parse(JSON.stringify(TK)), tries: 0};
  curAct = a; try{ fn(); } finally { curAct = null; }
}
const ptSave = () => { store.set('ap.paper', PA); if (SERVER){ if (curAct && !acts.includes(curAct)) acts.push(curAct); ptPush(); } };
function ptPush(){ dirty = true; if (!pushQ){ pushQ = true; queueMicrotask(ptSend); } }   // several saves in one step go as one
// One request at a time: a save never overlaps a fetch of the account, so an older answer can't undo a newer save.
async function ptSend(){
  pushQ = false;
  if (pushing || pulling || !dirty) return;             // a fetch in progress sends this when it finishes
  if (rev == null || behind || !synced) return ptPull();   // not matched to the shared account yet: get it first
  pushing = true; dirty = false;
  // Each save leaves its id in the account, so one whose answer was lost is recognised instead of made twice.
  const sid = Date.now().toString(36) + Math.random().toString(36).slice(2, 8), mine = acts, swap = swapAfter;
  acts = []; swapAfter = null;
  PA.sids = (Array.isArray(PA.sids) ? PA.sids : []).concat(sid).slice(-40);
  store.set('ap.paper', PA);
  let res = null, body = {};
  try{ res = await fetch('/api/paper', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Pulse': '1'}, body: JSON.stringify({base: rev, account: PA})});
    body = await res.json().catch(() => ({})); }catch{}
  pushing = false;
  if (res?.ok && Number.isInteger(body.rev)){
    rev = body.rev; store.set('ap.paperRev', rev);
    if (swap) store.set('ap.paper.backup', {t: Date.now(), account: swap});
  } else if (res?.status === 409 && Number.isInteger(body.rev) && isObj(body.account)){
    ptRebase(body, mine.concat(acts.splice(0)));       // another window saved first: its account, then these again
  } else if (res?.status === 409 && Number.isInteger(body.rev)){   // Pulse has no account any more (its file was removed)
    rev = body.rev; dirty = true; acts = mine.concat(acts); swapAfter = swapAfter || swap;
  } else if (res && res.status >= 400 && res.status < 500) return ptLocal();
  else { unsure = {sid, acts: mine, swap}; behind = true; setTimeout(ptPull, 2000); return; }   // no answer: see if it was saved
  if (dirty) ptPush(); else if (wantPull) ptPull();
}
function ptApply(d){                                   // take Pulse's account as it is
  const was = synced;
  rev = d.rev; behind = false; synced = true; dirty = false;
  if (isObj(d.account)){ if (was) ptNews(d.account); ptAdopt(d.account); }
  store.set('ap.paper', PA); store.set('ap.paperRev', rev);
}
// A fill made in another window shows here too, so an order doesn't just vanish from Working orders.
function ptNews(acct){
  const f = Array.isArray(acct.hist) ? acct.hist[0] : null;
  if (isObj(f) && fin(f.t) && fin(f.px) && f.t > (PA.hist[0]?.t || 0) && Date.now() - f.t < 600e3)
    ptSay(`${f.expired ? 'Expired' : f.side === 'buy' ? 'Bought' : 'Sold'} ${fq(+f.qty || 0)} ${f.label || f.sym || ''} at $${money(f.px)}, in another Pulse window.`);
}
// Take the newer account, then run the user's own actions again on it.
function ptRebase(d, list){
  ptApply(d);
  let failed = false;
  for (const a of list){
    if (a.tries >= 2){ failed = true; continue; }
    a.tries++; Object.assign(TK, JSON.parse(JSON.stringify(a.tk))); TK.msg = ''; TK.bad = false;
    curAct = a;
    try{ a.fn(); }catch{ failed = true; } finally { curAct = null; }
    if (!a.quiet && !TK.msg) ptSay(goneMsg, true);
  }
  if (failed) ptSay(lostMsg, true);
  redraw();
  if (list.length) renderPaper(); else renderPaperLive();
}
// An app that doesn't share the account (an older Pulse, or the page opened from another address): keep it here.
function ptLocal(){
  if (!SERVER) return;
  SERVER = false; synced = true; behind = false; dirty = false; acts = []; unsure = null;
  store.set('ap.paperRev', null); store.set('ap.paper', PA);
  redraw(); renderPaperLive();
}
const ptHasTrades = A => A.hist.length || A.orders.length || A.closed.length || Object.keys(A.pos).length;
async function ptPull(){
  if (!SERVER) return;
  if (pulling || pushing){ wantPull = true; return; }
  pulling = true; wantPull = false;
  let d = null, status = 0;
  try{ const r = await fetch('/api/paper', {headers: {'X-Pulse': '1'}}); status = r.status; if (r.ok) d = await r.json(); }catch{}
  pulling = false;
  if (status >= 400 && status < 500) return ptLocal();
  if (!d || !Number.isInteger(d.rev)){ setTimeout(ptPull, 5000); return; }
  const u = unsure; unsure = null;
  if (u && isObj(d.account) && Array.isArray(d.account.sids) && d.account.sids.includes(u.sid)){
    // That save went through; only its answer was lost. Anything done here since runs again on it.
    if (u.swap) store.set('ap.paper.backup', {t: Date.now(), account: u.swap});
    ptRebase(d, acts.splice(0));
  } else if (!isObj(d.account)){                       // nothing shared yet: this browser's account becomes the shared one
    rev = d.rev; behind = false; synced = true; dirty = true;
    if (u){ acts = u.acts.concat(acts); swapAfter = swapAfter || u.swap; }
  } else if (d.rev !== rev && rev == null && ptHasTrades(PA) && !ptHasTrades(ptNorm(d.account))){
    rev = d.rev; behind = false; synced = true; dirty = true;   // Pulse's account has no trades yet: this browser's become it
  } else if (d.rev !== rev){
    // A browser that kept its own account before Pulse shared one keeps it as a backup, to switch to if wanted.
    if (rev == null && ptHasTrades(PA) && !store.get('ap.paper.backup', null) && JSON.stringify(ptNorm(d.account)) !== JSON.stringify(PA))
      store.set('ap.paper.backup', {t: Date.now(), account: JSON.parse(JSON.stringify(PA))});
    ptRebase(d, (u ? u.acts : []).concat(acts.splice(0)));
  } else if (u){                                       // not saved, and nothing newer: send it again
    behind = false; synced = true; dirty = true; acts = u.acts.concat(acts); swapAfter = swapAfter || u.swap;
  } else if (!synced && !dirty){ ptApply(d); redraw(); renderPaperLive(); }   // first contact, same version: Pulse's copy, in case this cache differs
  else { behind = false; synced = true; }               // changes made here since are based on this version: they go next
  if (wantPull) ptPull(); else if (dirty) ptPush();
}
// The page hands over the version number that comes with every price update.
function ptRemote(n){
  if (!SERVER || !Number.isInteger(n) || n === rev) return;
  if (pushing) wantPull = true; else { behind = true; ptPull(); }
}
// A window that was in the background may hold an old copy: hold its order checks until it has the latest.
document.addEventListener('visibilitychange', () => { if (SERVER && !document.hidden){ behind = true; ptPull(); } });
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
  if (p.kind === 'S') return lastPx(p.sym) ?? p.cost;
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
    p.cost = (Math.abs(p.qty) * p.cost + o.qty * px) / (Math.abs(p.qty) + o.qty); p.qty = r6(p.qty + sq); p.openDay = today;
  } else {
    const closed = r6(Math.min(o.qty, Math.abs(p.qty))), pl = (px - p.cost) * closed * mult * Math.sign(p.qty);
    PA.realized += pl;
    PA.closed.unshift({id: Date.now() + '-' + Math.round(Math.random() * 1e6), t: when, label: ptLabel(o), qty: closed, entry: p.cost, exit: px, pl: ptR2(pl), note: ''});
    PA.closed = PA.closed.slice(0, 200);
    if (p.openDay === today) PA.dt.push(when);
    p.qty = r6(p.qty + sq);
    if (Math.sign(p.qty) === Math.sign(sq)){ p.cost = px; p.openDay = today; }
  }
  if (p.qty === 0) delete PA.pos[key];
  PA.hist.unshift({t: when, side: o.side, qty: o.qty, label: ptLabel(o), sym: o.sym, px, kind: o.kind, expired: !!o.expired});
  PA.hist = PA.hist.slice(0, 80);
  PA.dt = PA.dt.filter(t => Date.now() - t < 8 * 86400e3);
  ptPoint(true); ptSave(); redraw();
  ptSay(o.expired ? `${ptLabel(o)} expired and settled at $${money(px)}${o.settle ? ', from the closing share price on its expiry day' : ''}.` :
    `Filled: ${o.side === 'buy' ? 'bought' : 'sold'} ${fq(o.qty)} ${ptLabel(o)} at $${money(px)}${o.how ? ' (' + o.how + ')' : ''}${at ? ', ' + fD.format(at) + ' at ' + both(new Date(at)) : ''}.`);
}
function ptStockCheck(o, px){
  const held = PA.pos[o.sym]?.qty || 0;
  if (o.side === 'buy'){
    if (o.qty * px > PA.cash + 1e-9) return `Not enough cash: this order costs ${usd(o.qty * px)} and you have ${usd(PA.cash)}.`;
  } else {
    const extra = r6(Math.max(0, o.qty - Math.max(0, held)));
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
// Pre-market (4:00 to 9:30 AM ET) and after hours (4:00 to 8:00 PM ET), when only extended-hours limit orders trade.
const inExt = sym => { const m = mkt(S.q[sym]); return m === 'pre' || m === 'post'; };
// A stock's latest price: in pre-market and after hours its extended-hours trade (CNBC's, or a newer one from the
// Alpaca stream), as Robinhood shows it; otherwise the regular session's last trade.
const lastPx = sym => { const q = S.q[sym]; if (!q || q.price == null) return null; return inExt(sym) && q.ext?.price > 0 ? q.ext.price : q.price; };
const ptHM = new Intl.DateTimeFormat('en-US', {timeZone: NY, hour: 'numeric', minute: '2-digit', hourCycle: 'h23'});
const etMin = t => { const [h, m] = ptHM.format(t).split(':').map(Number); return h * 60 + m; };
// Where a real broker fills a stock: the ask to buy and the bid to sell, from the Nasdaq quote the app checks every
// 15 seconds for the stock on screen; the last trade when no fresh, sensible bid and ask is loaded. The quote's age
// is the server's (age, seconds old when sent) plus the time since this page got it (_rx), so clocks needn't agree.
// The shared copy fills at its saved price.
function ptBA(sym){                                  // the bid and ask, when a fresh and sensible one is loaded
  const last = S.q[sym]?.price, x = S.xc?.[sym]; if (last == null || !x || SNAP) return null;
  const age = x._rx ? (x.age || 0) + (Date.now() - x._rx) / 1000 : Infinity;
  return x.bid > 0 && x.ask >= x.bid && age < 30 && Math.abs(x.ask / last - 1) < 0.02 && Math.abs(x.bid / last - 1) < 0.02 ? {bid: x.bid, ask: x.ask, age} : null;
}
function stockPx(sym, side){
  const last = S.q[sym]?.price; if (last == null) return null;
  if (SNAP) return {px: last, how: 'snapshot price, saved ' + savedWhen(SNAP.savedAt)};
  const ba = ptBA(sym);
  if (ba) return side === 'buy' ? {px: ba.ask, how: 'at the ask'} : {px: ba.bid, how: 'at the bid'};
  return {px: last, how: 'at the last trade'};
}
// Fill a working order: reduce-only orders shrink to the shares still held, then cash and short limits are checked.
function ptWork(o, px, how, at){
  PA.orders = PA.orders.filter(x => x !== o);
  px = ptR2(px);
  let qty = o.amt ? f6(o.amt / px) : o.qty;             // a dollar amount buys what it covers at the fill price
  if (o.reduce){ const held = PA.pos[o.sym]?.qty || 0; if (held <= 0){ ptSave(); return; } qty = Math.min(qty, held); }
  const fo = {kind: 'S', sym: o.sym, side: o.side, qty, how}, err = ptStockCheck(fo, px);
  const name = o.type === 'moo' ? 'Market order' : o.type === 'stp' ? 'Stop order' : 'Limit order';
  if (err){ ptSave(); ptSay(`${name} for ${o.sym} was cancelled. ${err}`, true); return; }
  ptFill(fo, px, at);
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
  if (SNAP || catching || !PA.orders.length || !synced || behind) return; catching = true;
  try{
    for (const o of [...PA.orders]){
      if (!PA.orders.includes(o) || o.kind === 'O') continue;      // option prices have no history to look back through
      const from = o.chk || o.id; if (Date.now() - from < 120e3) continue;
      const range = Date.now() - from < 4.5 * 86400e3 ? '1W' : '1M';
      let d; try{ d = await fetchChart(o.sym, range); }catch{ continue; }
      const lo = o.ext && o.type === 'lmt' ? 240 : 570, hi = o.ext && o.type === 'lmt' ? 1200 : 960;   // ET minutes it can trade in
      const bars = (d.bars || []).filter(b => b.t > from && b.t < Date.now() - 60e3 && (range !== '1W' || (etMin(b.t) >= lo && etMin(b.t) < hi)));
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
  const sym = S.sym, q = S.q[sym];
  if (!q || q.price == null) return ptSay('No price for ' + sym + ' yet.', true);
  if (TK.tab === 'O'){
    const qty = Math.floor(+TK.qty);
    if (!(qty > 0) || qty > 1e6) return ptSay('Enter a number of contracts of 1 or more.', true);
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
    // Shares can be a fraction (to 6 decimal places). A dollar amount is a market buy of whatever it covers, as at
    // Robinhood. A limit order with Extended hours on also trades in pre-market and after hours.
    const dollars = TK.side === 'buy' && TK.by === 'dollars' && TK.type === 'mkt', amt = dollars ? ptR2(+TK.amt) : null;
    const now = lastPx(sym) ?? q.price, sess = mkt(q), qty = dollars ? f6(amt / now) : r6(+TK.qty);
    if (dollars && !(amt >= 1)) return ptSay('Enter an amount of $1 or more.', true);
    if (!dollars && (!(qty > 0) || qty > 1e6)) return ptSay('Enter a number of shares, such as 10 or 0.5.', true);
    const o = {kind: 'S', sym, side: TK.side, qty};
    if (dollars) o.amt = amt;
    if (TK.type !== 'mkt'){ const p = ptR2(+TK.px); if (!(p > 0)) return ptSay(`Enter a ${TK.type === 'stp' ? 'stop' : 'limit'} price.`, true); o.type = TK.type; o.px = p; }
    if (TK.type === 'lmt' && TK.ext) o.ext = true;
    const stop = o.side === 'buy' && +TK.stop > 0 ? ptR2(+TK.stop) : null, target = o.side === 'buy' && +TK.target > 0 ? ptR2(+TK.target) : null;
    const ref = o.type === 'lmt' ? o.px : now;
    if (stop && stop >= ref) return ptSay('A stop-loss must be below the price you are buying at.', true);
    if (target && target <= ref) return ptSay('A take-profit must be above the price you are buying at.', true);
    const err = dollars ? (amt > PA.cash + 1e-9 ? `Not enough cash: this order is ${usd(amt)} and you have ${usd(PA.cash)}.` : null)
      : ptStockCheck(o, o.type === 'lmt' ? o.px : now);
    if (err) return ptSay(err, true);
    const reached = !o.type || hit(o, now);
    // The shared copy's prices are saved and never move: orders fill at the saved price, and a limit or stop the
    // saved price hasn't reached would wait forever, so it is refused with the reason.
    if (SNAP && !reached) return ptSay(`Prices in this shared copy are saved and don't move, so a ${o.type === 'stp' ? 'stop' : 'limit'} at $${money(o.px)} would never fill here. Use a market order, or a level the saved price of $${money(q.price)} has already reached.`, true);
    const tradable = isOpen(sym) || (o.ext && inExt(sym)), what = dollars ? `${usd(amt)} of ${sym}` : `${fq(qty)} ${sym}`;
    if (!SNAP && (!tradable || !reached)){
      // Outside the session it can trade in, an order waits: a market order for the next open, as at a broker.
      if (!o.type) o.type = 'moo';
      o.id = Date.now(); if (stop || target) o.br = {stop, target};
      if (o.side === 'sell' && (PA.pos[sym]?.qty || 0) > 0) o.reduce = true;
      PA.orders.push(o); ptSave();
      const kind = o.type === 'stp' ? 'Stop' : 'Limit';
      const extNow = inExt(sym) && !o.ext ? ` ${sess === 'pre' ? 'Pre-market' : 'After-hours'} trading is on now: to trade in it, use a Limit order with Extended hours on.` : '';
      ptSay(o.type === 'moo' ? `Market order queued: ${o.side} ${what}. The regular session is closed, so it fills at the opening price of the next one (9:30 AM ET).${extNow}`
        : reached ? `${kind} order queued: ${o.side} ${what} at $${money(o.px)}. The price is already past that level, so it fills at the next open (9:30 AM ET)${o.type === 'lmt' ? ', at your limit or better' : ', as a market order'}.${extNow}`
        : `${kind} order working: ${o.side} ${what} at $${money(o.px)}. It fills ${o.ext ? 'in pre-market, regular or after-hours trading (4:00 AM to 8:00 PM ET)' : 'during regular hours (9:30 AM to 4:00 PM ET)'} when the price ${hitWord(o)} that level.${extNow}`);
    } else {
      let px, how;
      if (isOpen(sym) || SNAP){
        const sp = stockPx(sym, o.side);
        px = o.type === 'lmt' ? (o.side === 'buy' ? Math.min(o.px, sp.px) : Math.max(o.px, sp.px)) : sp.px;
        how = o.type === 'lmt' ? (SNAP ? 'limit; ' + sp.how : 'limit') : sp.how;
      } else {                                         // an extended-hours limit, at its limit or the better trade price
        px = o.side === 'buy' ? Math.min(o.px, now) : Math.max(o.px, now);
        how = `limit, ${sess === 'pre' ? 'pre-market' : 'after hours'}`;
      }
      if (dollars) o.qty = f6(amt / px);
      o.how = how;
      ptFill(o, px);
      if (stop || target){ ptBracket(sym, o.qty, stop, target); ptSave();
        TK.msg += ` ${[stop && 'Stop-loss at ' + usd(stop), target && 'take-profit at ' + usd(target)].filter(Boolean).join(' and ')} set${SNAP ? ', in Working orders; saved prices don\'t move, so they won\'t trigger here' : ''}.`; }
    }
    TK.stop = TK.target = ''; TK.amt = '';
  }
  TK.qty = TK.tab === 'O' ? '1' : '';
}
const ptWhat = o => o.amt ? `${usd(o.amt)} of ${o.sym}` : `${fq(o.qty)} ${o.sym}`;
const hitWord = o => (o.type === 'stp' ? (o.side === 'sell' ? 'falls to' : 'rises to') : (o.side === 'buy' ? 'falls to' : 'rises to'));
function ptClose(key){
  const p = PA.pos[key]; if (!p) return ptSay('That position is already closed.', true);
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
    if (!isOpen(o.sym)){
      // Pre-market and after hours: only limit orders with Extended hours on trade, at the limit or the better price.
      const now = o.ext && o.type === 'lmt' && inExt(o.sym) ? lastPx(o.sym) : null;
      if (now != null && hit(o, now)) ptWork(o, o.side === 'buy' ? Math.min(o.px, now) : Math.max(o.px, now), `limit, ${mkt(q) === 'pre' ? 'pre-market' : 'after hours'}`);
      continue;
    }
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
  if (!PA.eq.length) return '<div class="none">The account-value curve appears after your first trade.</div>';
  const e = SNAP ? PA.eq : PA.eq.concat([{t: Date.now(), v: ptR2(ptEquity())}]);   // ends at the value now
  if (e.length < 2) return '<div class="none">The account-value curve appears after your first trade.</div>';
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
// A market buy can be for a dollar amount instead of a number of shares, as at Robinhood.
const dollarsOn = () => TK.side === 'buy' && TK.by === 'dollars' && TK.type === 'mkt';
function ptRenderTicket(){
  const tabs = (act, cur, opts) => `<div class="tabs">${opts.map(([v, l]) => `<button data-pt="${act}" data-v="${v}" class="${v === cur ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const inp = (id, ph, val, wide) => `<input class="pt-in num ${wide ? 'wide' : ''}" id="${id}" inputmode="decimal" placeholder="${ph}" value="${esc(val)}" aria-label="${ph}">`;
  let h = tabs('tab', TK.tab, [['S', 'Stock'], ['O', 'Options']]);
  if (TK.tab === 'S'){
    h += tabs('side', TK.side, [['buy', 'Buy'], ['sell', 'Sell']]);
    if (TK.side === 'buy' && TK.type === 'mkt') h += tabs('by', TK.by, [['shares', 'Shares'], ['dollars', 'Dollars']]);
    h += dollarsOn() ? inp('ptAmt', 'Amount in dollars', TK.amt) : inp('ptQty', 'Shares', TK.qty);
    h += tabs('type', TK.type, [['mkt', 'Market'], ['lmt', 'Limit'], ['stp', 'Stop']]);
    if (TK.type !== 'mkt') h += inp('ptPx', TK.type === 'stp' ? 'Stop price' : 'Limit price', TK.px);
    if (TK.type === 'lmt' && !SNAP) h += `<label class="pt-chk"><input type="checkbox" data-pt="ext"${TK.ext ? ' checked' : ''}>Extended hours</label>`;
    if (TK.side === 'buy') h += inp('ptStop', 'Stop-loss (optional)', TK.stop, true) + inp('ptTarget', 'Take-profit (optional)', TK.target, true);
  } else h += tabs('oside', TK.oside, [['buy', 'Buy'], ['sell', 'Sell']]) + inp('ptQty', 'Contracts', TK.qty);
  $('#ptTicket').innerHTML = h;
}
// What the session allows right now, above the stock ticket.
function ptStockNote(){
  const m = SNAP ? 'open' : mkt(S.q[S.sym]), parts = [];
  if (m === 'pre' || m === 'post'){
    const name = m === 'pre' ? 'Pre-market trading (4:00 to 9:30 AM ET)' : 'After-hours trading (4:00 to 8:00 PM ET)';
    parts.push(TK.type === 'lmt' && TK.ext ? `${name} is on: this limit order can fill now, at your limit or better.`
      : `${name} is on. Only limit orders with Extended hours on fill now; ${TK.type === 'lmt' ? 'tick Extended hours to trade this one now, or it waits for 9:30 AM ET' : 'other orders wait for the regular session at 9:30 AM ET'}.`);
  } else if (m === 'closed') parts.push('The market is closed. Orders wait for the next session: limit orders with Extended hours on from 4:00 AM ET, the rest from the 9:30 AM open.');
  if (TK.side === 'sell') parts.push('A sell stop below the price is a stop-loss; a sell limit above it is a take-profit.');
  return parts.length ? `<p class="note" style="margin:0 0 8px">${parts.join(' ')}</p>` : '';
}
function ptRenderOpt(){
  if (TK.tab !== 'O') return ptSet('#ptOpt', ptStockNote());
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
    const ba = ptBA(sym), last = lastPx(sym) ?? q?.price, mk = TK.type === 'mkt';
    const px = !mk && +TK.px > 0 ? +TK.px : mk && ba && isOpen(sym) ? (sell ? ba.bid : ba.ask) : last;
    const word = TK.type === 'lmt' ? 'a limit of' : TK.type === 'stp' ? 'a stop of' : mk && ba && isOpen(sym) ? `the ${sell ? 'bid' : 'ask'},` : 'about';
    if (dollarsOn()){ const amt = +TK.amt;
      if (px) est = amt > 0 ? `${usd(amt)} buys about ${fq(f6(amt / px))} share${f6(amt / px) === 1 ? '' : 's'} at ${word} ${usd(px)}` : `Any amount from $1 buys a fraction of a share · last ${usd(last)}`; }
    else if (px != null){ const n = r6(+TK.qty) || 0;
      est = n > 0 ? `${fq(n)} share${n === 1 ? '' : 's'} at ${word} ${usd(px)} = ${usd(n * px)}` : `Last price ${usd(last)}`; }
    if (ba) est += ` · Bid ${usd(ba.bid)} · Ask ${usd(ba.ask)}`;
  }
  if (TK.armed) label = 'Confirm: ' + label;
  setText($('#ptEst'), est); setText(go, label); go.classList.toggle('sell', sell); go.disabled = !q || q.price == null;
  const m = $('#ptMsg'); setText(m, TK.msg); m.className = 'pt-msg ' + (TK.bad ? 'down' : 'up');
}
// Positions update in place, row by row and cell by cell, so a Close button under the pointer (or holding keyboard
// focus) is the same element after the next price tick and the press still lands.
function ptFlash(el, up){ if (!el) return; el.classList.remove('flash-up', 'flash-down'); void el.offsetWidth; el.classList.add(up ? 'flash-up' : 'flash-down'); }
// A stock's move: today's in the regular session, the extended-hours move in pre-market and after hours.
function ptMove(p){
  const q = p.kind === 'S' ? S.q[p.sym] : null; if (!q || SNAP) return '';
  const m = mkt(q), x = q.ext, ext = (m === 'pre' || m === 'post') && x?.changePct != null;
  const v = ext ? x.changePct : q.changePct; if (v == null) return '';
  return `<span class="pt-sub ${cls(v)}">${pct(v)} ${ext ? (x.type === 'PRE_MKT' ? 'pre-market' : 'after hours') : m === 'open' ? 'today' : 'last session'}</span>`;
}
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
    [`${esc(ptLabel(p))}<span class="k">${kind}</span>`, fq(p.qty), usd(p.cost), usd(m) + ptMove(p), (p.qty < 0 ? '−' : '') + usd(Math.abs(m * p.qty * ptMult(p))),
      `${sg(pl)}${base ? ` (${pct(pl / base * 100)})` : ''}`].forEach((h, j) => { const td = tr.children[j]; if (td._h !== h){ td.innerHTML = h; td._h = h; } });
    const c = cls(pl); if (tr.children[5].className !== c) tr.children[5].className = c;
    if (tr._m != null && m !== tr._m) ptFlash(tr.children[3], m > tr._m);
    tr._m = m;
  });
  for (const tr of have.values()) tr.remove();
}
// This browser's own account from before Pulse shared one, offered once so nothing is lost.
function ptOldBox(){
  const b = SERVER && synced ? store.get('ap.paper.backup', null) : null;
  if (!b || !isObj(b.account)) return '';
  const A = ptNorm(b.account), n = Object.keys(A.pos).length;
  return `<div class="pt-box"><b>An earlier practice account in this browser</b><div class="note" style="margin:4px 0 8px">Before Pulse kept one practice account for every window, this browser had its own: ${usd(A.cash)} in cash, ${n} open position${n === 1 ? '' : 's'} and ${A.closed.length} closed trade${A.closed.length === 1 ? '' : 's'}, saved ${esc(fDY.format(b.t || Date.now()))}. Switch to make it the account every window uses; the one shown now is then kept here instead, so you can switch back.</div>
    <button class="pt-sm" data-pt="useold">Switch to that account</button> <button class="pt-sm" data-pt="dropold">Delete it</button></div>`;
}
// One line on how live the prices are: the stock's source and age, the session, and where the account is kept.
let lastEq = null;
function ptLive(){
  if (SNAP) return '';
  const sym = S.sym, q = S.q[sym], tr = q ? trust(q) : null, m = mkt(q), parts = [];
  if (tr) parts.push(`<span><span class="pt-dot ${tr.k === 'live' ? '' : tr.k === 'delay' ? 'delay' : 'bad'}"></span>${esc(sym)}: ${esc(tr.label)} · ${esc(srcText(q))}${S.tick ? ' · updated ' + esc(secsAgo(q.src?.how === 'streamed' ? S.tick : S.tick - (S.baseAge || 0) * 1000)) : ''}</span>`);
  parts.push(`<span>${({open: 'Market open: every order type fills', pre: 'Pre-market: extended-hours limit orders fill', post: 'After hours: extended-hours limit orders fill', closed: 'Market closed: orders wait for the next session'})[m] || ''}</span>`);
  if (SERVER) parts.push(`<span>${synced ? 'Same account in every Pulse window' : 'Getting the latest account…'}</span>`);
  return parts.join('');
}
function renderPaperLive(){
  const root = $('#paper'); if (!root) return;
  if (!$('#ptStats')){
    root.innerHTML = `<div id="ptOld"></div><div class="stats" id="ptStats" style="margin-top:0;padding-top:0;border-top:0"></div>
      <div class="pt-live" id="ptLive" aria-live="off"></div>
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
        : 'Market and stop orders fill in regular hours (9:30 AM to 4:00 PM ET): at the ask to buy and the bid to sell when a current quote is loaded, otherwise at the last trade. Limit orders with Extended hours on also fill in pre-market (from 4:00 AM ET) and after hours (to 8:00 PM ET), at your limit or better. Other orders wait for the next open. Shares can be fractional, and a dollar amount buys part of a share. When you come back to the page, stock orders are checked against the prices you missed; option orders fill only while the page is open. '}<span id="ptKept"></span> <button class="pt-sm" data-pt="reset">Reset account</button></p>`;
    refreshHeld();
  }
  if (!S.sym) return;
  if (synced && !behind){ ptHousekeeping(); ptPoint(); }   // not on an old copy: another window may have filled it already
  if (S.viewTab !== 'trade') return;                   // orders are still checked; the card draws when Trade is open
  if (TK.sym !== S.sym){ if (TK.sym) TK.msg = ''; TK.sym = S.sym; ptRenderTicket(); }   // keep a fill message from before Trade first opened
  const pos = Object.entries(PA.pos), eq = ptEquity(), open = pos.reduce((a, [, p]) => a + (ptMark(p) - p.cost) * p.qty * ptMult(p), 0);
  const tile = (l, v, c) => `<div class="stat"><span>${l}</span><b class="num ${c || ''}">${v}</b></div>`;
  ptSet('#ptStats', tile('Account value', usd(eq)) + tile('Cash', usd(PA.cash)) +
    tile('Open profit / loss', sg(open), pos.length ? cls(open) : '') + tile('Closed profit / loss', sg(PA.realized), PA.realized ? cls(PA.realized) : ''));
  const eqc = ptR2(eq); if (lastEq != null && eqc !== lastEq) ptFlash($('#ptStats b'), eqc > lastEq); lastEq = eqc;
  ptSet('#ptOld', ptOldBox()); ptSet('#ptLive', ptLive());
  setText($('#ptKept'), `The account starts with ${usd(PA.start)} of pretend cash and is kept ${SERVER ? 'by Pulse on this Mac, so every window and browser shows the same one' : 'in this browser only'}.`);
  ptSet('#ptEq', ptCurve());
  ptPosTable(pos);
  ptSet('#ptOrders', PA.orders.length ? `<div class="pt-sec"><div class="sub2">Working orders</div>${SNAP ? '<p class="note" style="margin:4px 0 8px">Prices in this shared copy are saved and don\'t move, so these orders won\'t trigger here.</p>' : ''}${PA.orders.map(o => o.kind === 'O' ?
    `<div class="ev"><div><b>${o.side === 'buy' ? 'Buy' : 'Sell'} ${o.qty} ${esc(ptLabel(o))}${o.close ? ' to close' : ''} · market order</b><span>${o.type === 'moo' ? `Placed while the market was closed; fills at the ${o.side === 'buy' ? 'ask' : 'bid'} of the first quote after the next open, while this page is open.` : `Waiting for a current quote; fills at its ${o.side === 'buy' ? 'ask' : 'bid'} in a few seconds.`}</span></div><button class="pt-sm" data-pt="cancel" data-k="${o.id}">Cancel</button></div>` :
    o.type === 'moo' ?
    `<div class="ev"><div><b>${o.side === 'buy' ? 'Buy' : 'Sell'} ${esc(ptWhat(o))} at the open · market order</b><span>Placed outside regular hours; fills at the opening price of the next regular session (9:30 AM ET).</span></div><button class="pt-sm" data-pt="cancel" data-k="${o.id}">Cancel</button></div>` :
    `<div class="ev"><div><b>${o.side === 'buy' ? 'Buy' : 'Sell'} ${esc(ptWhat(o))} at ${usd(o.px)} · ${o.type === 'stp' ? (o.reduce ? 'stop-loss' : 'stop') : (o.reduce ? 'take-profit' : 'limit')}${o.ext ? ' · extended hours' : ''}</b><span>Fills when the price ${hitWord(o)} ${usd(o.px)}${o.ext ? ', in pre-market and after hours too' : ''}${o.oco ? '; filling it cancels its partner order' : ''}${o.br ? '; then sets ' + [o.br.stop && 'a stop-loss at ' + usd(o.br.stop), o.br.target && 'a take-profit at ' + usd(o.br.target)].filter(Boolean).join(' and ') : ''}.</span></div><button class="pt-sm" data-pt="cancel" data-k="${o.id}">Cancel</button></div>`).join('')}</div>` : '');
  const cl = PA.closed, wins = cl.filter(c => c.pl > 0), losses = cl.filter(c => c.pl < 0), avg = a => a.length ? a.reduce((x, c) => x + c.pl, 0) / a.length : null;
  ptSet('#ptJournal', cl.length ? `<div class="stats" style="margin-top:0;padding-top:0;border-top:0">${
    tile('Closed trades', cl.length) + tile('Win rate', Math.round(wins.length / cl.length * 100) + '%') +
    tile('Average win / loss', `${avg(wins) == null ? '—' : sg(avg(wins))} / ${avg(losses) == null ? '—' : sg(avg(losses))}`) +
    tile('Best / worst', `${sg(Math.max(...cl.map(c => c.pl)))} / ${sg(Math.min(...cl.map(c => c.pl)))}`)}</div>
    <div class="scroll" style="margin-top:10px"><table class="rs num"><tr><th>Closed</th><th>Position</th><th>Qty</th><th>Entry</th><th>Exit</th><th>Profit / loss</th><th style="text-align:left;width:32%">Note</th></tr>${cl.slice(0, 15).map(c =>
      `<tr><td>${esc(fD.format(c.t))}</td><td>${esc(c.label)}</td><td>${fq(c.qty)}</td><td>${usd(c.entry)}</td><td>${usd(c.exit)}</td><td class="${cls(c.pl)}">${sg(c.pl)}</td><td style="text-align:left"><input class="pt-note" id="ptNote-${esc(c.id)}" data-note="${esc(c.id)}" maxlength="200" placeholder="Why did you take it? What happened?" value="${esc(c.note || '')}" aria-label="Note for ${esc(c.label)}"></td></tr>`).join('')}</table></div>` :
    '<div class="none">Closed trades appear here with their result and a note you can write for each.</div>');
  ptSet('#ptHist', PA.hist.length ? PA.hist.slice(0, 6).map(f =>
    `<div class="fact"><span>${f.expired ? 'Expired' : f.side === 'buy' ? 'Bought' : 'Sold'} ${fq(f.qty)} ${esc(f.label)} at ${usd(f.px)} <span class="muted">· ${esc(fD.format(f.t))}, ${esc(both(new Date(f.t)))}</span></span></div>`).join('') :
    '<div class="none">No fills yet.</div>');
  const today = ptDay(), dToday = PA.dt.filter(t => ptDay(t) === today).length, dWeek = PA.dt.filter(t => Date.now() - t < 7 * 86400e3).length;
  setText($('#ptDT'), `Day trades: ${dToday} today, ${dWeek} in the past 7 days. A day trade is a position opened and closed on the same trading day.`);
  ptRenderOpt(); ptRenderEst();
}
function renderPaper(){ ptRenderTicket(); renderPaperLive(); }
function ptCancel(id){
  if (!PA.orders.some(o => String(o.id) === id)) return ptSay('That order is no longer working: it has filled or was cancelled.', true);
  PA.orders = PA.orders.filter(o => String(o.id) !== id); ptSave(); ptSay('Order cancelled.');
}
function ptUseOld(){
  const old = store.get('ap.paper.backup', null);
  if (!old || !isObj(old.account)) return ptSay('There is no earlier account in this browser.', true);
  if (!synced || behind) return ptSay('The account is still loading. Try again in a moment.', true);
  swapAfter = JSON.parse(JSON.stringify(PA)); ptAdopt(old.account); ptSave(); redraw();
  ptSay('Switched to the earlier account from this browser. Every window now uses it; the one you had is kept here, so you can switch back.');
}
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
    ptUser(() => { ptReset(); ptSay('Account reset.'); });
  }
  else if (a === 'tab'){ if (TK.tab !== v) TK.qty = v === 'O' ? '1' : ''; TK.tab = v; TK.msg = ''; }   // shares and contracts don't carry over
  else if (a === 'side') TK.side = v;
  else if (a === 'by') TK.by = v;
  else if (a === 'ext') TK.ext = !!b.checked;
  else if (a === 'useold') ptUser(ptUseOld);
  else if (a === 'dropold'){
    if (!b.dataset.sure){ b.dataset.sure = '1'; b.textContent = 'Tap again to delete it for good'; return; }
    store.set('ap.paper.backup', null); ptSay('The earlier account was deleted.');
  }
  else if (a === 'oside') TK.oside = v;
  else if (a === 'type') TK.type = v;
  else if (a === 'go') ptUser(ptGo);
  else if (a === 'close'){ const k = b.dataset.k; ptUser(() => ptClose(k)); }
  else if (a === 'cancel'){ const k = b.dataset.k; ptUser(() => ptCancel(k)); }
  const inTicket = b.closest?.('#ptTicket') ? `#ptTicket [data-pt="${a}"]${v ? `[data-v="${v}"]` : ''}` : '';
  renderPaper();
  if (inTicket) $(inTicket)?.focus();                   // the ticket is redrawn: keep keyboard focus on the same control
});
$('#paper').addEventListener('input', e => {
  const map = {ptQty: 'qty', ptAmt: 'amt', ptPx: 'px', ptStop: 'stop', ptTarget: 'target'};
  if (map[e.target.id]){ TK.armed = false; TK[map[e.target.id]] = e.target.value; ptRenderOpt(); ptRenderEst(); }
});
$('#paper').addEventListener('change', e => {
  const id = e.target.dataset.note; if (!id) return;
  const note = e.target.value.slice(0, 200);
  ptUser(() => { const c = PA.closed.find(x => String(x.id) === id); if (c){ c.note = note; ptSave(); } }, true);
});
$('#paper').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.pt-in')){ ptUser(ptGo); renderPaper(); } });
if (SERVER) ptPull();                                  // match the account Pulse keeps for every window
return {
  renderPaperLive, paperSyms, feed, remote: ptRemote,
  reset(){ ptUser(ptReset, true); TK.msg = ''; renderPaper(); },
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
