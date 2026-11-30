/* Portfolio view (long-term holdings in the Alpaca account) and the Trade view's order history.
   Alpaca's records are the source of truth; this page only reads them. Order updates (fills, partial
   fills, cancels) arrive from the server's order stream and refresh everything that depends on them. */
window.AlphaPortfolio = function(AP){
const {S, $, esc, usd, pct, cls, sgn, SNAP, select, setH, toast, fDY, store} = AP;
if (SNAP || window.PULSE_USER || !$('#sec-pf-sum') || !window.AlphaBroker) return null;

const css = document.createElement('style');
css.textContent = `
.pf-bars{display:flex;flex-direction:column;gap:7px}
.pf-bar{display:grid;grid-template-columns:70px 1fr 120px;gap:10px;align-items:center;font-size:12.5px}
.pf-bar b{font-size:13px} .pf-bar .tr{height:12px;border-radius:6px;background:#1a2540;overflow:hidden}
.pf-bar .tr i{display:block;height:100%;border-radius:6px;background:var(--accent)} .pf-bar.cash .tr i{background:#64748b}
.pf-bar span{text-align:right;color:#c5d0e6}
.pf-chart{position:relative;margin-top:8px} .pf-chart svg{display:block;width:100%;height:200px}
.pf-chart .tip{position:absolute;top:0;pointer-events:none;background:var(--panel2);border:1px solid var(--line2);border-radius:8px;padding:4px 8px;font-size:12px;white-space:nowrap;transform:translateX(-50%)}
.pf-head{display:flex;gap:10px 16px;flex-wrap:wrap;align-items:baseline;justify-content:space-between}
.pf-hold tr[data-pfsym]{cursor:pointer} .pf-hold tr[data-pfsym]:hover td{background:#16213a}
.ord-prog{display:inline-block;width:60px;height:6px;border-radius:3px;background:#1a2540;overflow:hidden;vertical-align:middle;margin-right:6px}
.ord-prog i{display:block;height:100%;background:var(--up)}
.ord-ok{color:var(--up);font-size:12.5px;margin:0 0 10px} .ord-warn{color:var(--gold);font-size:12.5px;margin:0 0 10px}
.tg.app{background:#12233f;color:var(--accent)}
@media (max-width:520px){ .pf-bar{grid-template-columns:56px 1fr 92px} }`;
document.head.append(css);

const wait = '<div class="none">Loading…</div>';
let sum = null, perf = null, ords = null, period = store.get('ap.pfPeriod', '1M'), filt = 'all', seq = -1, evState = null, evT = 0, refreshT = 0;
async function api(path){
  const r = await fetch('/api/broker/' + path, {headers: {'X-AlphaPulse': '1'}});
  const j = await r.json().catch(() => ({error: 'The app did not answer.'}));
  if (!r.ok || j.error) throw Object.assign(new Error(j.error || 'Request failed'), {status: r.status});
  return j;
}
const when = s => { const d = new Date(s); return isNaN(d) ? '' : fDY.format(d) + ', ' + d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'}); };
const money = n => n == null ? '—' : sgn(n) + usd(Math.abs(n));
const tile = (l, v, sub, c) => `<div class="stat"><span>${l}</span><b class="num ${c || ''}">${v}</b>${sub ? `<span class="num">${sub}</span>` : ''}</div>`;
const setupMsg = e => `<div class="none">${esc(e.status === 409 ? 'Connect your Alpaca account to see your portfolio here.' : e.message || e)}</div>
  <div class="hm-acts"><button class="btn" data-pfgo="trade">${e.status === 409 ? 'Set up in the Trade view' : 'Open the Trade view'}</button></div>`;

/* ---------- portfolio ---------- */
async function loadSummary(fresh){
  try{ sum = await api('summary' + (fresh ? '?fresh=1' : '')); }catch(e){ sum = {error: e}; }
  renderSummary();
}
function renderSummary(){
  if (!sum){ ['#pfSum', '#pfAlloc', '#pfHold', '#pfIncome'].forEach(id => setH($(id), wait)); return; }
  if (sum.error){ const m = setupMsg(sum.error); ['#pfSum', '#pfAlloc', '#pfHold', '#pfIncome'].forEach((id, i) => setH($(id), i ? '' : m)); return; }
  const T = sum.totals, live = sum.mode === 'live', day = T.lastEquity != null ? T.equity - T.lastEquity : null;
  const b = $('#pfBadge'); b.hidden = false; b.className = 'bk-mode ' + (live ? 'live' : 'practice'); b.textContent = live ? 'REAL MONEY' : 'PRACTICE';
  setH($('#pfAsOf'), `Long-term holdings in your Alpaca account · as of ${esc(new Date(sum.asOf).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'}))}`);
  setH($('#pfSum'), `<div class="stats" style="margin-top:0;padding-top:0;border-top:0">
    ${tile('Account value', usd(T.equity), day != null ? `${money(day)} today` : '', '')}
    ${tile('Invested · cost basis', usd(T.cost), `Worth ${usd(T.invested)} now`)}
    ${tile('Unrealized gain', money(T.unrealized), T.unrealizedPct != null ? pct(T.unrealizedPct) + ' on cost' : '', cls(T.unrealized))}
    ${tile('Realized gain', money(T.realized), `${money(T.realizedYtd)} this year`, cls(T.realized))}
    ${tile('Dividends received', usd(T.dividends), `${usd(T.dividendsYtd)} this year`)}
    ${tile('Cash', usd(T.cash), `Buying power ${usd(T.buyingPower)}`)}</div>
    ${sum.partial.length ? `<p class="note">Realized gains for ${esc(sum.partial.join(', '))} are incomplete: some shares sold were bought before Alpaca's activity history begins.</p>` : ''}
    ${sum.history && !sum.history.complete ? '<p class="note">Pulse is still reading your full Alpaca history, so realized gains and dividends may be incomplete. It reads more each time this view refreshes.</p>' : ''}
    <p class="note" style="margin-bottom:0">From ${sum.fills} fills in Alpaca's records${sum.history?.since ? ` since ${esc(fDY.format(new Date(sum.history.since + 'T12:00:00')))}` : ''}. Realized gains match each sale to the earliest shares bought (first in, first out), which may differ from your tax lots; your broker's tax forms are the official figures.</p>`);
  // allocation
  const rows = sum.positions.filter(p => p.value > 0), eq = T.equity || 1;
  const top = rows.slice(0, 12), rest = rows.slice(12).reduce((a, p) => a + p.value, 0);
  const bars = top.map(p => [p.symbol, p.value]).concat(rest > 0 ? [['Other', rest]] : []).concat(T.cash > 0 ? [['Cash', T.cash]] : []);
  const mx = Math.max(...bars.map(x => x[1]), 1);
  setH($('#pfAlloc'), bars.length ? `<div class="pf-bars">${bars.map(([n, v]) => `<div class="pf-bar ${n === 'Cash' ? 'cash' : ''}"><b>${esc(n)}</b><div class="tr"><i style="width:${(v / mx * 100).toFixed(1)}%"></i></div><span class="num">${(v / eq * 100).toFixed(1)}% · ${usd(v)}</span></div>`).join('')}</div>` : '<div class="none">No holdings yet.</div>');
  // holdings
  setH($('#pfHold'), sum.positions.length ? `<table class="rs num pf-hold"><tr><th>Stock</th><th>Shares</th><th>Avg cost</th><th>Cost basis</th><th>Price</th><th>Value</th><th>Weight</th><th>Today</th><th>Unrealized</th><th>Realized</th><th>Dividends</th></tr>
    ${sum.positions.map(p => `<tr data-pfsym="${esc(p.symbol)}" title="Open ${esc(p.symbol)}"><td><b>${esc(p.symbol)}</b></td><td>${p.qty}</td><td>${usd(p.avgPrice)}</td><td>${usd(p.cost)}</td><td>${usd(p.price)}</td><td>${usd(p.value)}</td><td>${p.weight != null ? p.weight.toFixed(1) + '%' : '—'}</td>
      <td class="${cls(p.dayPl)}">${money(p.dayPl)} (${pct(p.dayPct)})</td><td class="${cls(p.pl)}">${money(p.pl)} (${pct(p.plPct)})</td><td class="${cls(p.realized)}">${p.realized ? money(p.realized) : '—'}</td><td>${p.dividends ? usd(p.dividends) : '—'}</td></tr>`).join('')}</table>`
    : '<div class="none">No holdings. Buy from the Trade view and they will appear here.</div>');
  // realized and income
  const sold = sum.closed.slice(0, 12), inc = sum.income.slice(0, 12);
  setH($('#pfIncome'), `<div class="grid2" style="gap:14px 18px">
    <div><div class="sub2">Recent sales</div>${sold.length ? sold.map(c => `<div class="fact"><span class="num">${esc(when(c.t))} · Sold ${c.qty} ${esc(c.symbol)} at ${usd(c.price)} · cost ${usd(c.cost)} · <b class="${cls(c.gain)}">${money(c.gain)}</b></span></div>`).join('') : '<div class="none">No sales yet.</div>'}</div>
    <div><div class="sub2">Dividends</div>${inc.length ? inc.map(d => `<div class="fact"><span class="num">${esc(d.date)} · ${esc(d.symbol || '')} · <b class="${cls(d.amount)}">${money(d.amount)}</b>${d.type && d.type !== 'DIV' ? ` <span class="muted">${esc(d.type)}</span>` : ''}</span></div>`).join('') : '<div class="none">No dividends yet.</div>'}</div></div>`);
}

async function loadPerf(){
  setH($('#pfPerf'), perfTabs() + wait);
  try{ perf = await api('performance?period=' + period); }catch(e){ perf = {error: e}; }
  renderPerf();
}
const perfTabs = () => `<div class="pf-head"><div class="tabs" role="group" aria-label="Period">${['1D', '1M', '3M', '1Y', 'ALL'].map(p => `<button data-pfper="${p}" class="${p === period ? 'on' : ''}">${p === 'ALL' ? 'All' : p}</button>`).join('')}</div><span class="num" id="pfPerfSum"></span></div>`;
function renderPerf(){
  if (!perf) return;
  if (perf.error){ setH($('#pfPerf'), perfTabs() + (perf.error.status === 409 ? '' : `<div class="none">${esc(perf.error.message)}</div>`)); return; }
  const pts = perf.points;
  if (pts.length < 2){ setH($('#pfPerf'), perfTabs() + '<div class="none">Not enough history for this period yet.</div>'); return; }
  const W = 600, H = 200, P = 6, ys = pts.map(p => p[1]), lo = Math.min(...ys), hi = Math.max(...ys), span = hi - lo || 1;
  const x = i => P + i / (pts.length - 1) * (W - 2 * P), y = v => H - P - (v - lo) / span * (H - 2 * P);
  const line = pts.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p[1]).toFixed(1)).join(' ');
  const first = ys[0], last = ys[ys.length - 1], chg = perf.pl != null ? perf.pl : last - first, chgPct = perf.plPct != null ? perf.plPct : (last / first - 1) * 100;
  const col = chg >= 0 ? 'var(--up)' : 'var(--down)';
  setH($('#pfPerf'), perfTabs() + `<div class="pf-chart" id="pfChart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Account value from ${usd(first)} to ${usd(last)}">
    <path d="${line} L ${x(pts.length - 1)} ${H} L ${x(0)} ${H} Z" fill="${col}" opacity=".12"/><path d="${line}" fill="none" stroke="${col}" stroke-width="2" vector-effect="non-scaling-stroke"/>
    <line id="pfX" y1="0" y2="${H}" stroke="#64748b" stroke-width="1" vector-effect="non-scaling-stroke" visibility="hidden"/></svg><div class="tip num" id="pfTip" hidden></div></div>
    <p class="note" style="margin-bottom:0">High ${usd(hi)} · low ${usd(lo)}. The gain is Alpaca's profit and loss for the period; the line is the account's value, which also moves with deposits and withdrawals.</p>`);
  setH($('#pfPerfSum'), `${usd(last)} · <b class="${cls(chg)}">${money(chg)} (${pct(chgPct)})</b>`);
  const box = $('#pfChart'), tip = $('#pfTip'), xl = $('#pfX');
  box.onpointermove = e => {
    const r = box.getBoundingClientRect(), i = Math.max(0, Math.min(pts.length - 1, Math.round((e.clientX - r.left) / r.width * (pts.length - 1))));
    const d = new Date(pts[i][0]);
    xl.setAttribute('x1', x(i)); xl.setAttribute('x2', x(i)); xl.setAttribute('visibility', 'visible');
    tip.hidden = false; tip.style.left = Math.max(60, Math.min(r.width - 60, x(i) / W * r.width)) + 'px';
    tip.textContent = `${period === '1D' ? d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'}) : fDY.format(d)} · ${usd(pts[i][1])}`;
  };
  box.onpointerleave = () => { tip.hidden = true; xl.setAttribute('visibility', 'hidden'); };
}

/* ---------- order history (Trade view) ---------- */
async function loadOrders(){
  try{ ords = await api('orders'); }catch(e){ ords = {error: e}; }
  renderOrders();
}
const DONE = new Set(['filled']), OPEN = new Set(['new', 'accepted', 'pending_new', 'partially_filled', 'held', 'accepted_for_bidding', 'pending_replace', 'pending_cancel', 'calculated']);
function renderOrders(){
  const box = $('#orders'); if (!box) return;
  setH($('#ordNote'), `From Alpaca, checked against what Pulse sent · order updates ${evState === 'live' ? '<span class="up">streaming</span>' : 'checked every few seconds'}`);
  if (!ords){ setH(box, wait); return; }
  if (ords.error){ setH(box, ords.error.status === 409 ? '<div class="none">Connect your Alpaca account above to see your order history.</div>' : `<div class="none">${esc(ords.error.message)}</div>`); return; }
  const R = ords.reconcile;
  const rec = !R.sentByApp ? '' : R.missing.length
    ? `<p class="ord-warn">⚠ ${R.missing.length} order${R.missing.length === 1 ? '' : 's'} Pulse logged sending ${R.missing.length === 1 ? 'is' : 'are'} not in Alpaca's records: ${R.missing.map(m => esc(m.id.slice(0, 8)) + ' (' + esc(when(m.sent)) + ')').join(', ')}. Alpaca's records are authoritative; check its dashboard.</p>`
    : `<p class="ord-ok">✓ Reconciled: all ${R.foundAtBroker} order${R.foundAtBroker === 1 ? '' : 's'} Pulse sent in the last 90 days are in Alpaca's records${R.unchecked ? ` (${R.unchecked} older ones not checked)` : ''}.</p>`;
  const list = ords.orders.filter(o => filt === 'all' || (filt === 'filled' ? DONE.has(o.status) || o.filled > 0 : filt === 'open' ? OPEN.has(o.status) : !DONE.has(o.status) && !OPEN.has(o.status)));
  const n = k => ords.orders.filter(o => k === 'filled' ? DONE.has(o.status) || o.filled > 0 : k === 'open' ? OPEN.has(o.status) : !DONE.has(o.status) && !OPEN.has(o.status)).length;
  setH(box, rec + `<div class="chips" role="group" aria-label="Filter orders">${[['all', 'All', ords.orders.length], ['open', 'Open', n('open')], ['filled', 'Filled', n('filled')], ['ended', 'Canceled or rejected', n('ended')]].map(([k, l, c]) => `<button data-ordf="${k}" class="${filt === k ? 'on' : ''}">${l} · ${c}</button>`).join('')}</div>
    ${list.length ? `<div class="scroll"><table class="rs num"><tr><th>Placed</th><th>Order</th><th>Status</th><th>Filled</th><th>Avg price</th><th>Value</th><th>From</th></tr>${list.slice(0, 100).map(o => {
      const f = o.filled || 0, share = o.qty ? Math.min(1, f / o.qty) : 0;
      return `<tr><td>${esc(when(o.created))}</td><td><b>${o.side === 'buy' ? 'Buy' : 'Sell'} ${o.qty ?? (o.notional != null ? usd(o.notional) + ' of' : '')} ${esc(o.symbol)}</b> · ${esc(String(o.type).replace('_', ' '))}${['bracket', 'oto', 'oco'].includes(o.orderClass) ? ' · ' + esc(o.orderClass) : ''}${o.limit ? ' ' + usd(o.limit) : ''}${o.stop ? ' stop ' + usd(o.stop) : ''}</td>
        <td>${esc(String(o.status).replace(/_/g, ' '))}</td><td>${o.qty ? `<span class="ord-prog" aria-hidden="true"><i style="width:${(share * 100).toFixed(0)}%"></i></span>${f} of ${o.qty}` : f}</td>
        <td>${o.avgPrice ? usd(o.avgPrice) : '—'}</td><td>${o.avgPrice && f ? usd(o.avgPrice * f) : '—'}</td><td>${o.app ? '<span class="tg app">Pulse</span>' : '<span class="tg">Elsewhere</span>'}</td></tr>`; }).join('')}</table></div>` : '<div class="none">No orders here.</div>'}`);
}

/* ---------- live order updates ---------- */
const VERB = {fill: 'Filled', partial_fill: 'Partly filled', canceled: 'Canceled', rejected: 'Rejected', expired: 'Expired'};
async function pollEvents(){
  clearTimeout(evT);
  const on = !document.hidden && ['trade', 'portfolio'].includes(S.viewTab);
  if (!on) return;
  try{
    const r = await api('events?since=' + Math.max(seq, 0));
    evState = r.state;
    if (seq < 0) seq = r.seq;                              // first look: older events were already shown by the order lists
    else if (r.events.length){
      seq = r.seq;
      for (const e of r.events){
        const o = e.order || {};
        if (VERB[e.event]) toast(`${e.mode === 'live' ? 'Real order' : 'Practice order'} ${VERB[e.event].toLowerCase()}: ${o.side === 'buy' ? 'buy' : 'sell'} ${e.qty ?? o.qty} ${o.symbol}${e.price ? ' at ' + usd(e.price) : ''}${e.event === 'partial_fill' ? ` (${o.filled} of ${o.qty} so far)` : ''}.`);
      }
      clearTimeout(refreshT);
      refreshT = setTimeout(() => { AP.broker?.load(); loadOrders(); if (S.viewTab === 'portfolio') loadSummary(true); }, 400);
    }
  }catch{ evState = null; }
  renderOrdersNote();
  evT = setTimeout(pollEvents, 2000);
}
function renderOrdersNote(){ if (ords) renderOrders(); }

/* ---------- wiring ---------- */
document.addEventListener('click', e => {
  const p = e.target.closest('[data-pfper]'); if (p){ period = p.dataset.pfper; store.set('ap.pfPeriod', period); loadPerf(); return; }
  const f = e.target.closest('[data-ordf]'); if (f){ filt = f.dataset.ordf; renderOrders(); return; }
  const r = e.target.closest('[data-pfsym]'); if (r){ select(r.dataset.pfsym); AP.setView('stock'); window.scrollTo({top: 0}); return; }
  const g = e.target.closest('[data-pfgo]'); if (g){ AP.setView(g.dataset.pfgo); window.scrollTo({top: 0}); }
});
function onView(v){
  if (v === 'portfolio'){ loadSummary(); loadPerf(); }
  if (v === 'trade') loadOrders();
  if (v === 'trade' || v === 'portfolio') pollEvents();
}
AP.onView.push(onView);
document.addEventListener('visibilitychange', () => { if (!document.hidden) onView(S.viewTab); });
setInterval(() => { if (!document.hidden && S.viewTab === 'portfolio') loadSummary(); }, 60000);
onView(S.viewTab);
return {loadSummary, loadOrders};
};
