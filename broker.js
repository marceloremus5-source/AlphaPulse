/* Brokerage section: trade a real Alpaca account (practice or real money) from the Trade view.
   Every order is previewed by the server first; only a reviewed preview can be placed. */
window.AlphaBroker = function(AP){
const {S, $, esc, usd, money, pct, cls, sgn, SNAP, fLocalD} = AP;
const box = $('#broker');
if (SNAP || !box || window.PULSE_USER){   // not part of the shared copy or the public website
  const sec = $('#sec-broker'); if (sec) sec.remove(); return null; }

const css = document.createElement('style');
css.textContent = `
.bk-mode{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:800;padding:4px 10px;border-radius:999px;letter-spacing:.03em}
.bk-mode.practice{background:#12233f;color:var(--accent);border:1px solid #1e4a6e}
.bk-mode.live{background:#4a0f16;color:#fecaca;border:1px solid var(--down)}
.bk-live{border:2px solid var(--down)!important}
.bk-banner{border-radius:10px;padding:10px 14px;margin-bottom:12px;font-size:13px;font-weight:600}
.bk-banner.live{background:#2c1418;border:1px solid #5a2026;color:#fecaca}
.bk-banner.practice{background:#12233f;border:1px solid #1e4a6e;color:#bfe3ff}
.bk-row{display:flex;gap:10px 12px;align-items:flex-end;flex-wrap:wrap;margin:14px 0 8px}
.bk-row label{font-size:11.5px;color:var(--muted);display:block}
.bk-row input,.bk-row select{display:block;margin-top:3px;height:36px;padding:0 10px;border-radius:9px;border:1px solid var(--line2);background:var(--panel2);color:var(--text);font-size:13.5px}
.bk-row input{width:110px} .bk-row input.sym{width:96px;text-transform:uppercase}
.bk-row .chk{display:flex;gap:8px;align-items:center;height:36px;font-size:13px;color:var(--text)}
.bk-row .chk input{display:inline-block;width:18px;height:18px;margin:0;padding:0;accent-color:var(--accent)}
.bk-pv{border:1px solid var(--line2);background:var(--panel2);border-radius:12px;padding:14px;margin:10px 0}
.bk-pv.live{border-color:var(--down)}
.bk-pv h3{margin:0 0 6px;font-size:16px}
.bk-pv ul{margin:8px 0 0;padding-left:18px;color:var(--gold);font-size:12.5px}
.bk-pv .acts{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;align-items:center}
.bk-steps{margin:0;padding-left:20px;color:#c5d0e6;font-size:13.5px;line-height:1.6}
.bk-steps code{background:#0c1424;border:1px solid var(--line2);border-radius:5px;padding:1px 5px;font-size:12px}
.bk-err{color:var(--down);font-size:13px;margin-top:6px}
.bk-ok{color:var(--up);font-size:13px;margin-top:6px}`;
document.head.append(css);

let st = null, pf = null, pv = null, msg = '', bad = false, pvTimer = 0, pollT = 0, busy = false;
const H = {'Content-Type': 'application/json', 'X-AlphaPulse': '1'};
async function api(path, body){
  const r = await fetch('/api/broker/' + path, body === undefined ? {headers: {'X-AlphaPulse': '1'}} : {method: 'POST', headers: H, body: JSON.stringify(body)});
  const j = await r.json().catch(() => ({error: 'The app did not answer.'}));
  if (!r.ok || j.error) throw new Error(j.error || 'Request failed');
  return j;
}
const live = () => st && st.mode === 'live';
const say = (m, b) => { msg = m; bad = !!b; };
const when = s => { if (!s) return ''; const d = new Date(s); return isNaN(d) ? '' : fLocalD.format(d) + ', ' + d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'}); };

async function load(full){
  try{ st = await api('status'); }catch(e){ st = {error: e.message}; }
  if (st.configured && !st.error && full !== false){ try{ pf = await api('portfolio'); }catch(e){ pf = null; say(e.message, true); } }
  render();
  clearTimeout(pollT);
  if (!document.hidden && S.viewTab === 'trade' && st.configured) pollT = setTimeout(() => load(), pf && pf.open.length ? 3000 : 15000);
}

function keyForm(which){
  return `<form class="bk-row" data-keys="${which}" autocomplete="off" style="margin-top:6px">
    <label>Key ID<input name="kid" style="width:230px" autocomplete="off" spellcheck="false" placeholder="${which === 'practice' ? 'Starts with PK' : 'Starts with AK'}"></label>
    <label>Secret Key<input name="sec" type="password" style="width:300px" autocomplete="new-password" spellcheck="false" placeholder="The longer value"></label>
    ${which === 'live' ? '<label class="chk"><input type="checkbox" name="allow"> Allow real-money trading</label>' : ''}
    <button class="btn buy" type="submit">${which === 'practice' ? 'Save and connect' : 'Save real-money keys'}</button></form>`;
}
function setup(){
  return `<div class="bk-banner practice">Connect an Alpaca brokerage account to trade real stocks from this app. Start with Alpaca's practice account, which uses pretend money on the real market.</div>
  <ol class="bk-steps">
    <li>Sign up at <a href="https://alpaca.markets" target="_blank" rel="noopener noreferrer">alpaca.markets</a>; opening a practice account is free.</li>
    <li>In the Alpaca dashboard, switch to <b>Paper Trading</b>, find the <b>API Keys</b> card and press <b>Generate New Keys</b> (or <b>Regenerate</b>).</li>
    <li>Alpaca shows two values. Copy each into its own box below: the <b>Key ID</b> (shorter, starts with PK) and the <b>Secret Key</b> (longer). Then press <b>Save and connect</b>.</li>
  </ol>
  ${keyForm('practice')}
  <p class="note">Your keys are saved in a file on this Mac (${esc(st.keysFile || 'broker_keys.json')}). Pulse never shows them in the page and sends them only to Alpaca. Do not paste keys into a chat or email.</p>`;
}

function render(){
  if (!st){ box.innerHTML = '<div class="none">Checking your brokerage connection…</div>'; return; }
  const sec = $('#sec-broker'); sec.classList.toggle('bk-live', live());
  const badge = $('#bkBadge'); badge.className = 'bk-mode ' + (live() ? 'live' : 'practice'); badge.textContent = live() ? 'REAL MONEY' : 'PRACTICE';
  badge.hidden = !st.configured;
  if (!st.configured){ box.innerHTML = (st.error ? `<div class="bk-err">${esc(st.error)}</div>` : '') + setup() + (msg ? `<div class="${bad ? 'bk-err' : 'bk-ok'}" role="status">${esc(msg)}</div>` : ''); return; }
  if (st.error && /did not accept/.test(st.error)){ box.innerHTML = `<div class="bk-err">${esc(st.error)}</div><p class="note">Paste your practice Key ID and Secret Key again. If you no longer have the secret, press Regenerate on the API Keys card in Alpaca's dashboard and use the new pair.</p>${keyForm('practice')}` + (msg ? `<div class="${bad ? 'bk-err' : 'bk-ok'}" role="status">${esc(msg)}</div>` : ''); return; }
  const a = st.account || {}, lm = st.limits || {};
  const tile = (l, v, sub, c) => `<div class="stat"><span>${l}</span><b class="num ${c || ''}">${v}</b>${sub ? `<span class="num">${sub}</span>` : ''}</div>`;
  const day = a.equity != null && a.lastEquity != null ? a.equity - a.lastEquity : null;
  let h = live() ? `<div class="bk-banner live">Real money. Orders placed here buy and sell real shares in your Alpaca account ••${esc(a.number || '')}.</div>`
    : `<div class="bk-banner practice">Practice account at Alpaca: real market prices, pretend money. Switch to real money below once your live account is set up.</div>`;
  if (st.error) h += `<div class="bk-err">${esc(st.error)}</div>`;
  h += `<div class="stats" style="margin-top:0;padding-top:0;border-top:0">${tile('Account value', a.equity != null ? usd(a.equity) : '—', day != null ? `${sgn(day)}${usd(Math.abs(day))} today` : '', '')}
    ${tile('Buying power', a.buyingPower != null ? usd(a.buyingPower) : '—', a.cash != null ? 'Cash ' + usd(a.cash) : '')}
    ${tile('Market', st.clock ? (st.clock.open ? 'Open' : 'Closed') : '—', st.clock ? (st.clock.open ? 'Closes ' + when(st.clock.nextClose) : 'Opens ' + when(st.clock.nextOpen)) : '')}
    ${tile('Day trades (5 days)', a.dayTrades != null ? String(a.dayTrades) : '—', a.pdt ? 'Flagged as a pattern day trader' : 'Limit is 3 under $25,000')}</div>`;
  if (a.blocked) h += '<div class="bk-err">Alpaca has blocked trading on this account. Check your Alpaca dashboard.</div>';
  // ticket
  const T = ticket;
  h += `<form class="bk-row" id="bkForm" autocomplete="off">
    <label>Stock<input class="sym" id="bkSym" value="${esc(T.sym || S.sym || '')}" maxlength="10" aria-label="Ticker"></label>
    <div class="tabs" role="group" aria-label="Side"><button type="button" data-bkside="buy" class="${T.side === 'buy' ? 'on' : ''}">Buy</button><button type="button" data-bkside="sell" class="${T.side === 'sell' ? 'on' : ''}">Sell</button></div>
    <label>Shares<input id="bkQty" type="number" inputmode="numeric" min="1" step="1" value="${esc(T.qty)}"></label>
    <label>Order type<select id="bkType">${[['market', 'Market'], ['limit', 'Limit'], ['stop', 'Stop'], ['stop_limit', 'Stop limit']].map(([v, l]) => `<option value="${v}" ${T.type === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    ${T.type === 'limit' || T.type === 'stop_limit' ? `<label>Limit price<input id="bkLimit" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(T.limit)}"></label>` : ''}
    ${T.type === 'stop' || T.type === 'stop_limit' ? `<label>Stop price<input id="bkStop" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(T.stop)}"></label>` : ''}
    <label>Good for<select id="bkTif"><option value="day" ${T.tif === 'day' ? 'selected' : ''}>Today only</option><option value="gtc" ${T.tif === 'gtc' ? 'selected' : ''}>Until canceled</option></select></label>
    ${T.type === 'limit' && T.tif === 'day' ? `<label class="chk"><input type="checkbox" id="bkExt" ${T.ext ? 'checked' : ''}> Allow pre-market and after hours</label>` : ''}
    <button class="btn ${T.side === 'buy' ? 'buy' : 'sell'}" type="submit" ${busy || a.blocked ? 'disabled' : ''}>Review order</button></form>
    <div class="note" style="margin:0">Largest order allowed: ${usd(lm.maxOrderValue || 0)}.${live() ? ` Real-money orders today: ${st.ordersToday} of ${lm.maxOrdersPerDay}.` : ''} Change these limits in the keys file. Short selling is turned off.</div>`;
  if (pv){
    const left = Math.max(0, 60 - Math.round((Date.now() - pv._at) / 1000));
    const what = `${pv.side === 'buy' ? 'Buy' : 'Sell'} ${pv.qty} ${esc(pv.symbol)} ${({market: 'at market', limit: 'with a limit of ' + usd(pv.limit), stop: 'with a stop at ' + usd(pv.stop), stop_limit: 'with a stop at ' + usd(pv.stop) + ' and a limit of ' + usd(pv.limit)})[pv.type]}`;
    h += `<div class="bk-pv ${pv.mode === 'live' ? 'live' : ''}" role="alertdialog" aria-label="Order review"><h3>${what}</h3>
      <div class="num" style="font-size:13.5px;color:#c5d0e6">Estimated ${pv.side === 'buy' ? 'cost' : 'proceeds'}: <b>${usd(pv.estimate)}</b> · last ${usd(pv.price)}${pv.bid ? ` · bid ${usd(pv.bid)} · ask ${usd(pv.ask)}` : ''} · ${pv.tif === 'gtc' ? 'good until canceled' : 'good for today'}${pv.ext ? ', including extended hours' : ''}</div>
      <div class="num" style="font-size:12.5px;color:var(--muted);margin-top:4px">${pv.mode === 'live' ? 'Real money' : 'Practice account'}</div>
      <div class="stats" style="margin:10px 0 0;padding-top:10px">
        <div class="stat"><span>Buying power</span><b class="num">${usd(pv.buyingPower || 0)} → ${usd(pv.buyingPowerAfter ?? pv.buyingPower ?? 0)}</b><span class="num">${pv.side === 'buy' ? `uses ${usd(pv.estimate)}` : 'sale proceeds may take a day to settle'}</span></div>
        <div class="stat"><span>${esc(pv.symbol)} shares</span><b class="num">${pv.sharesNow ?? 0} → ${pv.sharesAfter ?? '—'}</b><span class="num">${pv.avgCost ? 'avg cost ' + usd(pv.avgCost) : 'new position'}</span></div>
        <div class="stat"><span>Size</span><b class="num">${pv.pctOfEquity != null ? pv.pctOfEquity.toFixed(1) + '% of account' : '—'}</b><span class="num">limit ${usd((st.limits || {}).maxOrderValue || 0)} per order</span></div>
        ${pv.realizedEstimate != null ? `<div class="stat"><span>Estimated realized gain</span><b class="num ${cls(pv.realizedEstimate)}">${sgn(pv.realizedEstimate)}${usd(Math.abs(pv.realizedEstimate))}</b><span class="num">against your average cost</span></div>` : ''}</div>
      ${pv.warnings.length ? '<ul>' + pv.warnings.map(w => `<li>${esc(w)}</li>`).join('') + '</ul>' : ''}
      <div class="acts"><button class="btn ${pv.side === 'buy' ? 'buy' : 'sell'}" data-bk="place" ${busy || !left ? 'disabled' : ''}>${pv.mode === 'live' ? 'Place real order' : 'Place practice order'}</button>
      <button class="btn ghost" data-bk="cancelpv">Cancel</button><span class="note num" style="margin:0">${left ? `Valid for ${left}s` : 'Expired: review the order again'}</span></div></div>`;
  }
  if (msg) h += `<div class="${bad ? 'bk-err' : 'bk-ok'}" role="status">${esc(msg)}</div>`;
  // orders and positions
  const P = pf || {positions: [], open: [], recent: []};
  h += `<div class="sub2" style="margin-top:18px">Open orders${P.open.length ? ` <button class="btn ghost" data-bk="cancelall" style="margin-left:8px;height:28px">Cancel all</button>` : ''}</div>`;
  h += P.open.length ? P.open.map(o => `<div class="ev"><div><b>${o.side === 'buy' ? 'Buy' : 'Sell'} ${o.qty} ${esc(o.symbol)} · ${esc(o.type.replace('_', ' '))}${o.limit ? ' ' + usd(o.limit) : ''}${o.stop ? ' stop ' + usd(o.stop) : ''}</b><span>${esc(o.status.replace(/_/g, ' '))}${o.filled ? ` · <span class="ord-prog" aria-hidden="true"><i style="width:${Math.min(100, o.filled / o.qty * 100).toFixed(0)}%"></i></span>${o.filled} of ${o.qty} filled${o.avgPrice ? ' at avg ' + usd(o.avgPrice) : ''}, ${o.qty - o.filled} still working` : ''} · placed ${esc(when(o.created))}</span></div><button class="btn ghost" data-bk="cancel" data-id="${esc(o.id)}">Cancel</button></div>`).join('')
    : '<div class="none">No open orders.</div>';
  h += `<div class="sub2" style="margin-top:16px">Positions <button class="btn ghost" data-bk="toportfolio" style="margin-left:8px;height:28px">Cost basis, gains and income in Portfolio →</button></div>`;
  h += P.positions.length ? `<div class="scroll"><table class="rs num"><tr><th>Stock</th><th>Shares</th><th>Avg cost</th><th>Price</th><th>Value</th><th>Today</th><th>Total gain / loss</th><th></th></tr>${P.positions.map(p =>
    `<tr><td>${esc(p.symbol)}</td><td>${p.qty}</td><td>${usd(p.avgPrice)}</td><td>${usd(p.price)}</td><td>${usd(p.value)}</td><td class="${cls(p.dayPl)}">${p.dayPl == null ? '—' : sgn(p.dayPl) + usd(Math.abs(p.dayPl))}</td><td class="${cls(p.pl)}">${sgn(p.pl)}${usd(Math.abs(p.pl))} (${pct(p.plPct)})</td><td><button class="btn ghost" data-bk="sellall" data-s="${esc(p.symbol)}" data-qty="${p.available ?? p.qty}" style="height:30px">Sell…</button></td></tr>`).join('')}</table></div>`
    : '<div class="none">No positions.</div>';
  // Past orders are in the Order history panel below, reconciled with Alpaca's records.
  // mode switch
  h += `<div class="sub2" style="margin-top:18px">Account mode</div>`;
  if (live()) h += `<div class="hm-acts" style="margin-top:0"><button class="btn" data-bk="topractice">Switch to the practice account</button></div>`;
  else if (!st.allowLive || !st.liveKeys) h += `<p class="note" style="margin:0">Real-money trading is off. Once your live Alpaca account is approved and funded, switch Alpaca's dashboard to <b>Live</b>, generate keys there, paste them below and tick <b>Allow real-money trading</b>. You will still have to type REAL MONEY to switch.</p>${keyForm('live')}`;
  else h += `<div class="bk-row" style="margin-top:0"><label>Type REAL MONEY to switch<input id="bkConfirm" style="width:160px" autocomplete="off"></label><button class="btn sell" data-bk="tolive">Switch to real money</button></div>`;
  box.innerHTML = h;
}

const ticket = {sym: '', side: 'buy', qty: '', type: 'market', limit: '', stop: '', tif: 'day', ext: false};
function readTicket(){
  const v = id => $(id)?.value ?? '';
  ticket.sym = v('#bkSym').trim().toUpperCase(); ticket.qty = v('#bkQty'); ticket.type = v('#bkType') || 'market';
  ticket.limit = v('#bkLimit') || ticket.limit; ticket.stop = v('#bkStop') || ticket.stop; ticket.tif = v('#bkTif') || 'day';
  ticket.ext = !!$('#bkExt')?.checked;
}
async function review(){
  readTicket(); busy = true; pv = null; say(''); render();
  try{
    pv = await api('preview', {symbol: ticket.sym, side: ticket.side, qty: ticket.qty, type: ticket.type, limit: ticket.limit, stop: ticket.stop, tif: ticket.tif, ext: ticket.ext});
    pv._at = Date.now();
    clearInterval(pvTimer); pvTimer = setInterval(() => { if (!pv) return clearInterval(pvTimer); render(); if (Date.now() - pv._at > 61000) clearInterval(pvTimer); }, 1000);
  }catch(e){ say(e.message, true); }
  busy = false; render();
}
async function place(){
  if (!pv) return;
  const p = pv; busy = true; render();
  try{
    const o = await api('order', {preview: p.id});
    say(`${p.mode === 'live' ? 'Real order' : 'Practice order'} sent: ${o.side} ${o.qty} ${o.symbol}, status ${String(o.status).replace(/_/g, ' ')}.`);
    pv = null; ticket.qty = '';
  }catch(e){ say(e.message, true); pv = null; }
  busy = false; load();
}

box.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target.closest('[data-keys]');
  if (!f) return review();
  const which = f.dataset.keys, kid = f.kid.value, sec = f.sec.value, allow = !!f.allow?.checked;
  busy = true; say('Saving your keys and checking them with Alpaca…'); render();
  try{
    st = await api('keys', {account: which, key_id: kid, secret: sec, allow_live: allow});
    if (which === 'practice') say(st.configured && !st.error ? 'Connected to your Alpaca practice account.' : (st.error || 'Saved, but the connection did not work.'), !(st.configured && !st.error));
    else say(st.liveCheck === 'ok' ? 'Real-money keys saved and accepted by Alpaca. Type REAL MONEY below to switch.' : 'Real-money keys saved. ' + (st.liveCheck || (allow ? '' : 'Tick Allow real-money trading to use them.')), st.liveCheck && st.liveCheck !== 'ok');
  }catch(err){ say(err.message, true); }
  busy = false; await load(); 
});
box.addEventListener('change', e => { if (['bkType', 'bkTif'].includes(e.target.id)){ readTicket(); pv = null; render(); } });
box.addEventListener('input', e => { if (pv && e.target.closest('#bkForm')){ pv = null; say(''); render(); } });
box.addEventListener('click', async e => {
  const s = e.target.closest('[data-bkside]'); if (s){ readTicket(); ticket.side = s.dataset.bkside; pv = null; render(); return; }
  const b = e.target.closest('[data-bk]'); if (!b) return;
  const a = b.dataset.bk;
  try{
    if (a === 'check'){ say(''); await load(); if (st.configured && !st.error) say('Connected to Alpaca.'); render(); }
    else if (a === 'reveal'){ await api('reveal', {}); say('The keys file is selected in a Finder window. Open it with TextEdit, paste your keys and save.'); render(); }
    else if (a === 'place') place();
    else if (a === 'cancelpv'){ pv = null; say(''); render(); }
    else if (a === 'cancel'){ await api('cancel', {id: b.dataset.id}); say('Cancel request sent.'); load(); }
    else if (a === 'cancelall'){ if (!b.dataset.sure){ b.dataset.sure = 1; b.textContent = 'Press again to cancel every open order'; return; } await api('cancel', {id: 'all'}); say('Cancel requests sent for all open orders.'); load(); }
    else if (a === 'sellall'){ Object.assign(ticket, {sym: b.dataset.s, side: 'sell', qty: String(Math.floor(+b.dataset.qty)), type: 'market'}); pv = null; say('The ticket is filled in to sell the whole position. Press Review order to see the details.'); render(); $('#bkForm').scrollIntoView({block: 'center'}); }
    else if (a === 'tolive'){ st = await api('mode', {mode: 'live', confirm: $('#bkConfirm').value}); pv = null; say('Switched to real money.'); load(); }
    else if (a === 'toportfolio'){ AP.setView('portfolio'); window.scrollTo({top: 0}); }
    else if (a === 'topractice'){ st = await api('mode', {mode: 'practice'}); pv = null; say('Switched to the practice account.'); load(); }
  }catch(err){ say(err.message, true); render(); }
});
AP.onView.push(v => { if (v === 'trade') load(); });
AP.onSelect.push(() => { if (!ticket.qty && !pv){ ticket.sym = S.sym; if (S.viewTab === 'trade') render(); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.viewTab === 'trade') load(); });
if (S.viewTab === 'trade') load(); else render();
// Fill in the ticket from a keyboard shortcut: the selected stock, Buy or Sell, cursor in Shares.
function prefill(side){
  if (!st || !st.configured) return false;
  readTicket(); Object.assign(ticket, {sym: S.sym || ticket.sym, side}); pv = null; say(''); render();
  const q = $('#bkQty'); if (q){ q.scrollIntoView({block: 'center'}); q.focus(); }
  return true;
}
return {load, prefill};
};
