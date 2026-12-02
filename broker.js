/* Brokerage section: trade a real Alpaca account (practice or real money) from the Trade view.
   Every order is previewed by the server first; only a reviewed preview can be placed. */
window.PulseBroker = function(AP){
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
.bk-ok{color:var(--up);font-size:13px;margin-top:6px}
.bk-tag{display:inline-block;font-size:11px;font-weight:700;color:#bfe3ff;background:#12233f;border:1px solid #1e4a6e;border-radius:999px;padding:1px 8px;margin:0 8px 0 6px;vertical-align:1px}
.bk-due{display:flex;gap:10px 14px;align-items:center;justify-content:space-between;flex-wrap:wrap;background:#2a230d;border:1px solid #5a4a1f;color:#fde68a;border-radius:10px;padding:10px 14px;margin-bottom:10px;font-size:13px}
.bk-due span{color:#e9d9a6;font-weight:500} .bk-due .acts{display:flex;gap:8px}
.bk-rec td,.bk-rec th{white-space:nowrap} .bk-rec td:last-child{text-align:right}
.bk-pv details{margin-top:10px;font-size:12.5px;color:var(--muted)} .bk-pv details code{display:block;white-space:pre-wrap;word-break:break-all;margin-top:6px;background:#0c1424;border:1px solid var(--line2);border-radius:8px;padding:8px;font-size:11.5px;color:#c5d0e6}`;
document.head.append(css);

let st = null, pf = null, pv = null, msg = '', bad = false, pvTimer = 0, pollT = 0, busy = false;
let unsure = null, unsureT = 0;      // an order sent to Alpaca whose answer was lost, while Pulse checks whether it went through
let rec = null, recOpen = false;            // recurring buys: the plans from the server, and whether the add form is open
const recDraft = {sym: '', by: 'dollars', amount: '', qty: '', every: 'week', weekday: '0', monthday: '1', start: ''};
const dayName = iso => iso ? fLocalD.format(new Date(iso + 'T12:00:00')) : '';
const H = {'Content-Type': 'application/json', 'X-Pulse': '1'};
async function api(path, body){
  const r = await fetch('/api/broker/' + path, body === undefined ? {headers: {'X-Pulse': '1'}} : {method: 'POST', headers: H, body: JSON.stringify(body)});
  const j = await r.json().catch(() => ({error: 'The app did not answer.'}));
  if (!r.ok || j.error) throw new Error(j.error || 'Request failed');
  return j;
}
const live = () => st && st.mode === 'live';
const fmtQty = q => q == null ? '—' : Number.isInteger(q) ? String(q) : String(+(+q).toFixed(6));
const orderRole = o => ['bracket', 'oto', 'oco'].includes(o.orderClass) ? (o.side === 'buy' ? 'entry' : o.type === 'limit' ? 'take-profit' : 'stop-loss') : '';
const orderQty = o => o.qty != null ? fmtQty(o.qty) : o.notional != null ? usd(o.notional) + ' of' : '';
const orderHow = o => o.type === 'stop' ? 'stop at ' + usd(o.stop) : o.type === 'limit' ? 'limit ' + usd(o.limit) : o.type === 'stop_limit' ? `stop ${usd(o.stop)}, limit ${usd(o.limit)}` : esc(String(o.type).replace('_', ' '));
const statusWord = s => s === 'held' ? 'waiting on the linked order' : String(s || '').replace(/_/g, ' ');
const say = (m, b) => { msg = m; bad = !!b; };
const when = s => { if (!s) return ''; const d = new Date(s); return isNaN(d) ? '' : fLocalD.format(d) + ', ' + d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'}); };

async function load(full){
  try{ st = await api('status'); }catch(e){ st = {error: e.message}; }
  if (st.configured && !st.error && full !== false){ try{ pf = await api('portfolio'); }catch(e){ pf = null; say(e.message, true); } }
  if (st.configured && !st.error){ try{ rec = await api('recurring'); }catch{ rec = null; } }
  const u = (st.unconfirmed || [])[0];
  if (u && !unsure){ unsure = u; checkUnsure(); }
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
  if (unsure) h += `<div class="bk-err" role="status"><b>Checking with Alpaca whether your ${esc(unsure.side || '')} ${esc(unsure.symbol || '')} order went through…</b> Alpaca did not answer when it was sent. Don't place it again; new orders are paused until Pulse knows. You can also look in your Alpaca dashboard.</div>`;
  if (a.blocked) h += '<div class="bk-err">Alpaca has blocked trading on this account. Check your Alpaca dashboard.</div>';
  // recurring buys that are due: Pulse fills in the order, you review and place it
  for (const p of (rec?.plans || []).filter(x => x.due)){
    const other = p.mode !== st.mode;
    h += `<div class="bk-due" role="status"><div><b>Recurring buy due: ${esc(p.what)}</b><br><span>${esc(p.schedule)} · ${p.due === rec.today ? 'due today' : 'due since ' + esc(dayName(p.due))}${other ? ` · set up for your ${p.mode === 'live' ? 'real-money' : 'practice'} account` : ''}</span></div>
      <div class="acts"><button class="btn buy" data-bk="recreview" data-id="${esc(p.id)}" ${other ? 'disabled title="Switch to that account to place this buy"' : ''}>Review</button><button class="btn ghost" data-bk="recskip" data-id="${esc(p.id)}" data-date="${esc(p.due)}">Skip this one</button></div></div>`;
  }
  // ticket
  const T = ticket, buy = T.side === 'buy', dollars = buy && T.by === 'dollars';
  if (!buy && T.type === 'oco') T.ext = false;
  const canProtect = buy && !dollars && (T.type === 'market' || T.type === 'limit') && !T.ext, exits = T.type === 'oco' || (canProtect && T.protect);
  const types = [['market', 'Market'], ['limit', 'Limit'], ['stop', 'Stop'], ['stop_limit', 'Stop limit']].concat(buy ? [] : [['oco', 'Take profit + stop loss']]);
  const cur = S.q[T.sym]?.price, base = T.type === 'limit' && +T.limit > 0 ? +T.limit : cur;
  h += `<form class="bk-row" id="bkForm" autocomplete="off">
    <label>Stock<input class="sym" id="bkSym" value="${esc(T.sym || S.sym || '')}" maxlength="10" aria-label="Ticker"></label>
    <div class="tabs" role="group" aria-label="Side"><button type="button" data-bkside="buy" class="${buy ? 'on' : ''}">Buy</button><button type="button" data-bkside="sell" class="${!buy ? 'on' : ''}">Sell</button></div>
    ${buy ? `<div class="tabs" role="group" aria-label="Buy by"><button type="button" data-bkby="shares" class="${!dollars ? 'on' : ''}" title="Buy a number of shares">Shares</button><button type="button" data-bkby="dollars" class="${dollars ? 'on' : ''}" title="Buy a dollar amount, including part of a share">Dollars</button></div>` : ''}
    ${dollars ? `<label>Amount ($)<input id="bkAmt" type="number" inputmode="decimal" min="1" step="0.01" value="${esc(T.amount)}" placeholder="e.g. 250"></label>`
      : `<label>Shares<input id="bkQty" type="number" inputmode="decimal" min="0" step="any" value="${esc(T.qty)}" title="Whole shares, or part of a share such as 0.5 (good for today only)"></label>`}
    <label>Order type<select id="bkType" ${dollars ? 'disabled title="A dollar amount is always a market order"' : ''}>${types.map(([v, l]) => `<option value="${v}" ${(dollars ? 'market' : T.type) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    ${!dollars && (T.type === 'limit' || T.type === 'stop_limit') ? `<label>Limit price<input id="bkLimit" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(T.limit)}"></label>` : ''}
    ${!dollars && (T.type === 'stop' || T.type === 'stop_limit') ? `<label>Stop price<input id="bkStop" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(T.stop)}"></label>` : ''}
    <label>Good for<select id="bkTif" ${dollars ? 'disabled title="A dollar amount is good for today only"' : ''}><option value="day" ${dollars || T.tif === 'day' ? 'selected' : ''}>Today only</option><option value="gtc" ${!dollars && T.tif === 'gtc' ? 'selected' : ''}>Until canceled</option></select></label>
    ${!dollars && T.type === 'limit' && T.tif === 'day' && !(canProtect && T.protect) ? `<label class="chk"><input type="checkbox" id="bkExt" ${T.ext ? 'checked' : ''}> Allow pre-market and after hours</label>` : ''}
    ${canProtect ? `<label class="chk" title="When the buy fills, Alpaca places a sell order at your take-profit price and a stop order at your stop-loss price; when one fills, the other is canceled"><input type="checkbox" id="bkProt" ${T.protect ? 'checked' : ''}> Add take-profit / stop-loss</label>` : ''}
    ${exits ? `<label>Take profit at ($)<input id="bkTp" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(T.tp)}" placeholder="${T.type === 'oco' ? 'required' : 'optional'}"></label>
      <label>Stop loss at ($)<input id="bkSl" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(T.sl)}" placeholder="${T.type === 'oco' ? 'required' : 'optional'}"></label>` : ''}
    <button class="btn ${buy ? 'buy' : 'sell'}" type="submit" ${busy || a.blocked || unsure ? 'disabled' : ''}>Review order</button></form>
    ${exits && base ? `<div class="note" style="margin:0 0 6px">${T.type === 'limit' && +T.limit > 0 ? 'Your limit price' : esc(T.sym) + ' is at'} ${usd(base)}: a stop-loss 5% below would be ${usd(base * 0.95)} and a take-profit 10% above ${usd(base * 1.1)}. <button type="button" class="btn ghost" data-bk="fillexits" style="height:28px;margin-left:4px">Use these</button></div>` : ''}
    ${dollars ? '<div class="note" style="margin:0 0 6px">A dollar amount buys whole and part shares at the market price, during regular trading hours. Not every stock can be bought in parts; the review checks with Alpaca.</div>' : ''}
    <div class="note" style="margin:0">Largest order allowed: ${usd(lm.maxOrderValue || 0)}.${live() ? ` Real-money orders today: ${st.ordersToday} of ${lm.maxOrdersPerDay}.` : ''} Change these limits in the keys file. Short selling is turned off.</div>`;
  if (pv){
    const left = Math.max(0, 60 - Math.round((Date.now() - pv._at) / 1000));
    const what = `${pv.side === 'buy' ? 'Buy' : 'Sell'} ${pv.amount != null ? usd(pv.amount) + ' of' : fmtQty(pv.qty)} ${esc(pv.symbol)} ${({market: 'at market', limit: 'with a limit of ' + usd(pv.limit), stop: 'with a stop at ' + usd(pv.stop), stop_limit: 'with a stop at ' + usd(pv.stop) + ' and a limit of ' + usd(pv.limit),
      oco: `at ${usd(pv.tp)} to take profit, or at ${usd(pv.sl)} to stop the loss, whichever comes first`})[pv.type]}`;
    const then = pv.orderClass === 'bracket' ? `Then sell at ${usd(pv.tp)} to take profit, or at ${usd(pv.sl)} to stop the loss, whichever comes first.`
      : pv.orderClass === 'oto' ? (pv.tp ? `Then sell at ${usd(pv.tp)} to take profit.` : `Then sell if the price falls to ${usd(pv.sl)} (stop-loss).`) : '';
    h += `<div class="bk-pv ${pv.mode === 'live' ? 'live' : ''}" role="alertdialog" aria-label="Order review">${pv.plan ? `<div class="note" style="margin:0 0 6px;color:#fde68a">Recurring buy due ${esc(dayName(pv.plan.date))}. Placing it marks that date done.</div>` : ''}<h3>${what}</h3>${then ? `<div style="font-size:13.5px;font-weight:600;margin:-2px 0 6px">${then}</div>` : ''}
      <div class="num" style="font-size:13.5px;color:#c5d0e6">${pv.type === 'oco' ? 'Worth at today\'s price' : 'Estimated ' + (pv.side === 'buy' ? 'cost' : 'proceeds')}: <b>${usd(pv.estimate)}</b> · last ${usd(pv.price)}${pv.bid ? ` · bid ${usd(pv.bid)} · ask ${usd(pv.ask)}` : ''} · ${pv.tif === 'gtc' ? 'good until canceled' : 'good for today'}${pv.ext ? ', including extended hours' : ''}${pv.priceSource ? ` · price from ${esc(pv.priceSource)}${pv.priceAge != null ? `, ${pv.priceAge < 2 ? 'just now' : Math.round(pv.priceAge) + 's old'}` : ''}` : ''}</div>
      <div class="num" style="font-size:12.5px;color:var(--muted);margin-top:4px">${pv.mode === 'live' ? 'Real money' : 'Practice account'}</div>
      <div class="stats" style="margin:10px 0 0;padding-top:10px">
        <div class="stat"><span>Buying power</span><b class="num">${usd(pv.buyingPower || 0)} → ${usd(pv.buyingPowerAfter ?? pv.buyingPower ?? 0)}</b><span class="num">${pv.side === 'buy' ? `uses ${usd(pv.estimate)}` : 'sale proceeds may take a day to settle'}</span></div>
        <div class="stat"><span>${esc(pv.symbol)} shares</span><b class="num">${fmtQty(pv.sharesNow ?? 0)} → ${pv.amount != null ? 'about ' : ''}${fmtQty(pv.sharesAfter)}</b><span class="num">${pv.avgCost ? 'avg cost ' + usd(pv.avgCost) : 'new position'}</span></div>
        ${pv.atTarget != null ? `<div class="stat"><span>If the take-profit fills</span><b class="num ${cls(pv.atTarget)}">${sgn(pv.atTarget)}${usd(Math.abs(pv.atTarget))}</b><span class="num">selling at ${usd(pv.tp)}${pv.side === 'sell' ? ', against your cost' : ''}</span></div>` : ''}
        ${pv.atStop != null ? `<div class="stat"><span>If the stop-loss fills</span><b class="num ${cls(pv.atStop)}">${sgn(pv.atStop)}${usd(Math.abs(pv.atStop))}</b><span class="num">at ${usd(pv.sl)}; a fast drop can fill lower</span></div>` : ''}
        ${pv.side === 'buy' && pv.atTarget > 0 && pv.atStop < 0 ? `<div class="stat"><span>Reward to risk</span><b class="num">${(pv.atTarget / -pv.atStop).toFixed(1)} to 1</b><span class="num">possible gain per $1 at risk</span></div>` : ''}
        <div class="stat"><span>Size</span><b class="num">${pv.pctOfEquity != null ? pv.pctOfEquity.toFixed(1) + '% of account' : '—'}</b><span class="num">limit ${usd((st.limits || {}).maxOrderValue || 0)} per order</span></div>
        ${pv.realizedEstimate != null ? `<div class="stat"><span>Estimated realized gain</span><b class="num ${cls(pv.realizedEstimate)}">${sgn(pv.realizedEstimate)}${usd(Math.abs(pv.realizedEstimate))}</b><span class="num">against your average cost</span></div>` : ''}</div>
      ${pv.warnings.length ? '<ul>' + pv.warnings.map(w => `<li>${esc(w)}</li>`).join('') + '</ul>' : ''}
      ${pv.order ? `<details><summary>Exactly what will be sent to Alpaca</summary><code>${esc(JSON.stringify(pv.order, null, 1))}</code></details>` : ''}
      <div class="acts"><button class="btn ${pv.side === 'buy' ? 'buy' : 'sell'}" data-bk="place" ${busy || !left ? 'disabled' : ''}>${pv.mode === 'live' ? 'Place real order' : 'Place practice order'}</button>
      <button class="btn ghost" data-bk="cancelpv">Cancel</button><span class="note num" style="margin:0">${left ? `Valid for ${left}s` : 'Expired: review the order again'}</span></div></div>`;
  }
  if (msg) h += `<div class="${bad ? 'bk-err' : 'bk-ok'}" role="status">${esc(msg)}</div>`;
  // orders and positions
  const P = pf || {positions: [], open: [], recent: []};
  h += `<div class="sub2" style="margin-top:18px">Open orders${P.open.length ? ` <button class="btn ghost" data-bk="cancelall" style="margin-left:8px;height:28px">Cancel all</button>` : ''}</div>`;
  h += P.open.length ? P.open.map(o => `<div class="ev"><div><b>${o.side === 'buy' ? 'Buy' : 'Sell'} ${orderQty(o)} ${esc(o.symbol)} · ${orderHow(o)}</b>${orderRole(o) ? `<span class="bk-tag" title="${o.orderClass === 'oco' ? 'One of two linked exit orders: when one fills, the other is canceled' : 'Part of a buy with a take-profit and/or stop-loss attached'}">${esc(o.orderClass)} · ${orderRole(o)}</span>` : ''}<span>${esc(statusWord(o.status))}${o.filled && o.qty ? ` · <span class="ord-prog" aria-hidden="true"><i style="width:${Math.min(100, o.filled / o.qty * 100).toFixed(0)}%"></i></span>${fmtQty(o.filled)} of ${fmtQty(o.qty)} filled${o.avgPrice ? ' at avg ' + usd(o.avgPrice) : ''}, ${fmtQty(o.qty - o.filled)} still working` : ''} · placed ${esc(when(o.created))}</span></div><button class="btn ghost" data-bk="cancel" data-id="${esc(o.id)}" ${orderRole(o) ? 'title="Canceling one linked order also cancels the other"' : ''}>Cancel</button></div>`).join('')
    : '<div class="none">No open orders.</div>';
  h += `<div class="sub2" style="margin-top:16px">Positions <button class="btn ghost" data-bk="toportfolio" style="margin-left:8px;height:28px">Cost basis, gains and income in Portfolio →</button></div>`;
  h += P.positions.length ? `<div class="scroll"><table class="rs num"><tr><th>Stock</th><th>Shares</th><th>Avg cost</th><th>Price</th><th>Value</th><th>Today</th><th>Total gain / loss</th><th></th></tr>${P.positions.map(p =>
    `<tr><td>${esc(p.symbol)}</td><td>${fmtQty(p.qty)}</td><td>${usd(p.avgPrice)}</td><td>${usd(p.price)}</td><td>${usd(p.value)}</td><td class="${cls(p.dayPl)}">${p.dayPl == null ? '—' : sgn(p.dayPl) + usd(Math.abs(p.dayPl))}</td><td class="${cls(p.pl)}">${sgn(p.pl)}${usd(Math.abs(p.pl))} (${pct(p.plPct)})</td><td><button class="btn ghost" data-bk="sellall" data-s="${esc(p.symbol)}" data-qty="${p.available ?? p.qty}" style="height:30px">Sell…</button> <button class="btn ghost" data-bk="protect" data-s="${esc(p.symbol)}" data-qty="${p.available ?? p.qty}" style="height:30px" title="Set a take-profit and stop-loss on these shares">Protect…</button></td></tr>`).join('')}</table></div>`
    : '<div class="none">No positions.</div>';
  h += recBlock();
  // Past orders are in the Order history panel below, reconciled with Alpaca's records.
  // mode switch
  h += `<div class="sub2" style="margin-top:18px">Account mode</div>`;
  if (live()) h += `<div class="hm-acts" style="margin-top:0"><button class="btn" data-bk="topractice">Switch to the practice account</button></div>`;
  else if (!st.allowLive || !st.liveKeys) h += `<p class="note" style="margin:0">Real-money trading is off. Once your live Alpaca account is approved and funded, switch Alpaca's dashboard to <b>Live</b>, generate keys there, paste them below and tick <b>Allow real-money trading</b>. You will still have to type REAL MONEY to switch.</p>${keyForm('live')}`;
  else h += `<div class="bk-row" style="margin-top:0"><label>Type REAL MONEY to switch<input id="bkConfirm" style="width:160px" autocomplete="off"></label><button class="btn sell" data-bk="tolive">Switch to real money</button></div>`;
  box.innerHTML = h;
}

// Recurring buys: the plans, with Pause, Resume and Delete, and the form to add one.
function recBlock(){
  if (!rec) return '';
  const D = recDraft, today = rec.today;
  const last = p => { const e = p.history[0]; return e ? `${e.status === 'placed' ? 'Placed' : 'Skipped'} ${esc(dayName(e.date))}` : '—'; };
  const when = p => p.paused ? 'Paused' : p.due ? '<b style="color:var(--gold)">Due now</b>' : p.next === today ? 'Today, at the open' : p.next ? esc(dayName(p.next)) : '—';
  let h = `<div class="sub2" style="margin-top:18px">Recurring buys ${rec.plans.length < rec.max ? `<button class="btn ghost" data-bk="recnew" style="margin-left:8px;height:28px">${recOpen ? 'Close' : '+ New recurring buy'}</button>` : ''}</div>
    <p class="note" style="margin:0 0 8px">On each date, Pulse reminds you at the 9:30 AM ET open (Mac, phone and this page) and fills in the order. Nothing is bought until you review it and press Place.</p>`;
  if (recOpen){
    const ds = (k, opts) => opts.map(([v, l]) => `<option value="${v}" ${String(D[k]) === String(v) ? 'selected' : ''}>${l}</option>`).join('');
    h += `<form class="bk-row" id="recForm" autocomplete="off" style="margin-top:4px">
      <label>Stock<input class="sym" name="sym" value="${esc(D.sym || S.sym || '')}" maxlength="10" aria-label="Ticker for the recurring buy"></label>
      <div class="tabs" role="group" aria-label="Buy by"><button type="button" data-recby="dollars" class="${D.by === 'dollars' ? 'on' : ''}">Dollars</button><button type="button" data-recby="shares" class="${D.by === 'shares' ? 'on' : ''}">Shares</button></div>
      ${D.by === 'dollars' ? `<label>Amount ($)<input name="amount" type="number" inputmode="decimal" min="1" step="0.01" value="${esc(D.amount)}" placeholder="e.g. 50"></label>`
        : `<label>Shares<input name="qty" type="number" inputmode="decimal" min="0" step="any" value="${esc(D.qty)}"></label>`}
      <label>How often<select name="every">${ds('every', [['day', 'Every trading day'], ['week', 'Every week'], ['2weeks', 'Every two weeks'], ['month', 'Every month']])}</select></label>
      ${D.every === 'week' || D.every === '2weeks' ? `<label>On<select name="weekday">${ds('weekday', ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'].map((d, i) => [i, d]))}</select></label>` : ''}
      ${D.every === 'month' ? `<label>On day<select name="monthday">${ds('monthday', Array.from({length: 28}, (_, i) => [i + 1, String(i + 1)]))}</select></label>` : ''}
      <label>Starting<input name="start" type="date" min="${esc(today)}" value="${esc(D.start || today)}"></label>
      <button class="btn buy" type="submit">Add recurring buy</button></form>
      <p class="note" style="margin:0 0 8px">${live() ? 'Real money: these reminders are for your real-money account.' : 'This plan is for your practice account; real-money plans are added while real money is on.'} A date that falls on a market holiday moves to the next trading day.</p>`;
  }
  h += rec.plans.length ? `<div class="scroll"><table class="rs num bk-rec"><tr><th>Stock</th><th>Each time</th><th>How often</th><th>Next</th><th>Last</th><th></th></tr>${rec.plans.map(p =>
    `<tr><td>${esc(p.sym)}${p.mode !== st.mode ? ` <span class="bk-tag">${p.mode === 'live' ? 'real money' : 'practice'}</span>` : ''}</td><td>${p.by === 'dollars' ? usd(p.amount) : fmtQty(p.qty) + ' sh'}</td><td>${esc(p.schedule)}</td><td>${when(p)}</td><td>${last(p)}</td>
      <td><button class="btn ghost" data-bk="${p.paused ? 'recresume' : 'recpause'}" data-id="${esc(p.id)}" style="height:30px">${p.paused ? 'Resume' : 'Pause'}</button> <button class="btn ghost" data-bk="recdel" data-id="${esc(p.id)}" style="height:30px">Delete</button></td></tr>`).join('')}</table></div>`
    : (recOpen ? '' : '<div class="none">No recurring buys yet.</div>');
  return h;
}
function readRec(){
  const f = $('#recForm'); if (!f) return;
  for (const k of ['sym', 'amount', 'qty', 'every', 'weekday', 'monthday', 'start']) if (f[k]) recDraft[k] = f[k].value;
  recDraft.sym = recDraft.sym.trim().toUpperCase();
}
async function recAction(body, done){
  busy = true;
  try{ rec = await api('recurring', body); if (done) say(done); }catch(e){ say(e.message, true); }
  busy = false; render();
}

const ticket = {sym: '', side: 'buy', by: 'shares', qty: '', amount: '', type: 'market', limit: '', stop: '', tif: 'day', ext: false, protect: false, tp: '', sl: '', plan: null, planSym: ''};
function readTicket(){
  const v = id => $(id)?.value ?? '', on = id => $(id) && !$(id).disabled;
  ticket.sym = v('#bkSym').trim().toUpperCase();
  if ($('#bkQty')) ticket.qty = v('#bkQty');
  if ($('#bkAmt')) ticket.amount = v('#bkAmt');
  if (on('#bkType')) ticket.type = v('#bkType') || 'market';
  ticket.limit = v('#bkLimit') || ticket.limit; ticket.stop = v('#bkStop') || ticket.stop;
  if (on('#bkTif')) ticket.tif = v('#bkTif') || 'day';
  ticket.ext = !!$('#bkExt')?.checked;
  if ($('#bkProt')) ticket.protect = $('#bkProt').checked;
  if ($('#bkTp')) ticket.tp = v('#bkTp');
  if ($('#bkSl')) ticket.sl = v('#bkSl');
}
async function review(){
  readTicket(); busy = true; pv = null; say(''); render();
  const T = ticket, dollars = T.side === 'buy' && T.by === 'dollars';
  const exits = T.type === 'oco' || (T.side === 'buy' && T.protect && !dollars && (T.type === 'market' || T.type === 'limit') && !T.ext);
  try{
    pv = await api('preview', Object.assign({symbol: T.sym, side: T.side, type: dollars ? 'market' : T.type, limit: T.limit, stop: T.stop, tif: dollars ? 'day' : T.tif, ext: T.ext && !dollars},
      dollars ? {amount: T.amount} : {qty: T.qty}, exits ? {tp: T.tp, sl: T.sl} : {}, T.plan && T.sym === T.planSym && T.side === 'buy' ? {plan: T.plan} : {}));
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
    if (o.pending){ pv = null; unsure = o; say(''); busy = false; render(); return checkUnsure(); }
    say(`${p.mode === 'live' ? 'Real order' : 'Practice order'} sent: ${o.side} ${orderQty(o)} ${o.symbol}${p.orderClass === 'bracket' ? ' with a take-profit and stop-loss' : p.orderClass === 'oto' ? (p.tp ? ' with a take-profit' : ' with a stop-loss') : p.orderClass === 'oco' ? ' (take-profit or stop-loss)' : ''}, status ${statusWord(o.status)}.`);
    if (p.plan) say(msg + ` Recorded as your recurring buy for ${dayName(p.plan.date)}.`);
    pv = null; ticket.qty = ''; ticket.amount = ''; ticket.tp = ''; ticket.sl = ''; ticket.plan = null;
  }catch(e){ say(e.message, true); pv = null; }
  busy = false; load();
}

// After a lost answer, ask the server every few seconds until Alpaca says whether it has the order.
async function checkUnsure(){
  clearTimeout(unsureT); if (!unsure) return;
  let r = null;
  try{ r = await api('order-check', {preview: unsure.preview}); }catch{}
  if (!r || r.pending){ unsureT = setTimeout(checkUnsure, 4000); return; }
  const u = unsure; unsure = null;
  if (r.placed && r.order) say(`Confirmed with Alpaca: your order went through (${r.order.side} ${orderQty(r.order)} ${r.order.symbol}, status ${statusWord(r.order.status)}).`);
  else if (r.known) say(`Confirmed with Alpaca: the ${u.side || ''} ${u.symbol || ''} order was not placed. Nothing was bought or sold. Review it again to send it.`, true);
  load();
}

box.addEventListener('submit', async e => {
  e.preventDefault();
  if (e.target.id === 'recForm'){
    readRec(); const D = recDraft;
    return recAction(Object.assign({action: 'add', symbol: D.sym, by: D.by, every: D.every, start: D.start || rec?.today},
      D.by === 'dollars' ? {amount: D.amount} : {qty: D.qty}, D.every === 'month' ? {monthday: D.monthday} : D.every === 'day' ? {} : {weekday: D.weekday}),
      `Recurring buy added: ${D.by === 'dollars' ? '$' + D.amount + ' of' : D.qty + ' shares of'} ${D.sym}. Pulse will remind you on each date.`).then(() => { if (!bad){ recOpen = false; Object.assign(recDraft, {amount: '', qty: '', start: ''}); render(); } });
  }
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
box.addEventListener('change', e => {
  if (['bkType', 'bkTif', 'bkProt', 'bkExt'].includes(e.target.id)){ readTicket(); pv = null; render(); }
  else if (e.target.closest('#recForm')){ readRec(); if (e.target.name === 'every') render(); }
});
box.addEventListener('input', e => { if (pv && e.target.closest('#bkForm')){ pv = null; say(''); render(); } });
box.addEventListener('click', async e => {
  const s = e.target.closest('[data-bkside]'); if (s){ readTicket(); ticket.side = s.dataset.bkside; if (ticket.side === 'buy' && ticket.type === 'oco') ticket.type = 'market'; pv = null; render(); return; }
  const rb = e.target.closest('[data-recby]'); if (rb){ readRec(); recDraft.by = rb.dataset.recby; render(); return; }
  const by = e.target.closest('[data-bkby]');
  if (by){ readTicket(); ticket.by = by.dataset.bkby; if (ticket.by === 'dollars') Object.assign(ticket, {type: 'market', tif: 'day', ext: false, protect: false}); pv = null; render(); return; }
  const b = e.target.closest('[data-bk]'); if (!b) return;
  const a = b.dataset.bk;
  try{
    if (a === 'check'){ say(''); await load(); if (st.configured && !st.error) say('Connected to Alpaca.'); render(); }
    else if (a === 'reveal'){ await api('reveal', {}); say('The keys file is selected in a Finder window. Open it with TextEdit, paste your keys and save.'); render(); }
    else if (a === 'place') place();
    else if (a === 'cancelpv'){ pv = null; say(''); render(); }
    else if (a === 'cancel'){ await api('cancel', {id: b.dataset.id}); say('Cancel request sent.'); load(); }
    else if (a === 'cancelall'){ if (!b.dataset.sure){ b.dataset.sure = 1; b.textContent = 'Press again to cancel every open order'; return; } await api('cancel', {id: 'all'}); say('Cancel requests sent for all open orders.'); load(); }
    else if (a === 'sellall'){ Object.assign(ticket, {sym: b.dataset.s, side: 'sell', qty: String(+b.dataset.qty), type: 'market', tif: 'day', ext: false, plan: null}); pv = null; say('The ticket is filled in to sell the whole position. Press Review order to see the details.'); render(); $('#bkForm').scrollIntoView({block: 'center'}); }
    else if (a === 'protect'){ Object.assign(ticket, {sym: b.dataset.s, side: 'sell', qty: String(Math.floor(+b.dataset.qty)), type: 'oco', tif: 'gtc', ext: false, tp: '', sl: '', plan: null}); pv = null;
      say(+b.dataset.qty >= 1 ? 'Enter a take-profit price above the current price and a stop-loss price below it, then press Review order. When one fills, the other is canceled.' : 'A take-profit and stop-loss need at least one whole share.', +b.dataset.qty < 1); render(); $('#bkForm').scrollIntoView({block: 'center'}); }
    else if (a === 'recnew'){ readRec(); recOpen = !recOpen; if (recOpen && !recDraft.sym) recDraft.sym = S.sym || ''; render(); }
    else if (a === 'recreview'){ const p = rec?.plans.find(x => x.id === b.dataset.id); if (!p || !p.due) return;
      Object.assign(ticket, {sym: p.sym, side: 'buy', by: p.by, amount: p.by === 'dollars' ? String(p.amount) : '', qty: p.by === 'shares' ? String(p.qty) : '',
        type: 'market', tif: 'day', ext: false, protect: false, tp: '', sl: '', plan: p.id + ':' + p.due, planSym: p.sym});
      pv = null; say(''); render(); $('#bkForm')?.scrollIntoView({block: 'center'}); review(); }
    else if (a === 'recskip') recAction({action: 'skip', id: b.dataset.id, date: b.dataset.date}, 'Skipped. The next one is on the list below.');
    else if (a === 'recpause') recAction({action: 'pause', id: b.dataset.id}, 'Paused. No reminders until you resume it.');
    else if (a === 'recresume') recAction({action: 'resume', id: b.dataset.id}, 'Resumed. Dates missed while it was paused are skipped.');
    else if (a === 'recdel'){ if (!b.dataset.sure){ b.dataset.sure = 1; b.textContent = 'Press again to delete'; return; } recAction({action: 'delete', id: b.dataset.id}, 'Recurring buy deleted.'); }
    else if (a === 'fillexits'){ readTicket(); const q = S.q[ticket.sym], base = ticket.type === 'limit' && +ticket.limit > 0 ? +ticket.limit : q?.price;
      if (base){ const d = base < 1 ? 4 : 2; ticket.sl = (base * 0.95).toFixed(d); ticket.tp = (base * 1.1).toFixed(d); } pv = null; render(); }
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
  readTicket(); Object.assign(ticket, {sym: S.sym || ticket.sym, side, plan: null}); pv = null; say(''); render();
  const q = $('#bkQty'); if (q){ q.scrollIntoView({block: 'center'}); q.focus(); }
  return true;
}
return {load, prefill};
};
