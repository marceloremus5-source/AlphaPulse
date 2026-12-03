/* World: what moves markets beyond any single stock. The themes in the news, prices around the world, the
   economy in numbers, prediction-market odds, news by area, what is coming up, internet trends and disasters.
   Loaded the first time the World view opens; the data comes from /api/world (world.py on the server). */
window.PulseWorld = function(AP){
const {S, $, esc, getJSON, money, pct, cls, SNAP, fLocalD, isoDay, canOpen, LIVE_ONLY} = AP;

const css = document.createElement('style');
css.textContent = `
.wthemes{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.wthemes .theme{margin:0}
.wthemes .theme p{margin:6px 0 8px;color:#c5d0e6;font-size:12.5px}
.wthemes .theme p span{color:var(--muted)}
.wbar{height:6px;border-radius:99px;background:var(--line);overflow:hidden}
.wbar i{display:block;height:100%;background:var(--accent);border-radius:99px}
.wchips{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 8px}
.wchip{border:1px solid var(--line2);border-radius:8px;padding:2px 8px;font-size:12px;background:var(--panel);color:#c5d0e6;white-space:nowrap}
.wchip b{margin-left:5px;font-weight:700} button.wchip:hover{border-color:var(--accent)}
.wgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;margin-bottom:14px}
.wcell{border:1px solid var(--line);border-radius:10px;padding:8px 11px;text-align:left;color:var(--text);min-width:0;background:none;font:inherit}
.wcell b{display:block;font-size:12px;font-weight:600;color:#c5d0e6;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wcell .p{display:block;font-size:14px;font-weight:700;margin-top:1px}
.wcell .c{font-size:12px;font-weight:700} .wcell small{display:block;color:var(--muted);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
button.wcell:hover{border-color:var(--accent)}
.wcurve{display:flex;gap:16px;align-items:center;flex-wrap:wrap;margin:-2px 0 10px}
.wcurve svg{width:300px;max-width:100%;height:96px;flex:none}
.wcurve p{margin:0;flex:1;min-width:220px;color:#c5d0e6;font-size:12.5px}
.wodds{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px}
.wodd{border:1px solid var(--line);background:var(--panel2);border-radius:11px;padding:11px 14px;min-width:0}
.wodd>a{color:var(--text);text-decoration:none;font-weight:700;font-size:13.5px} .wodd>a:hover{text-decoration:underline}
.wodd .wwhen{color:var(--muted);font-size:12px;margin-left:6px}
.wo{display:grid;grid-template-columns:minmax(0,1fr) 90px 42px 48px;gap:8px;align-items:center;font-size:12.5px;margin-top:6px}
.wo>span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wo b{text-align:right} .wo .mv{text-align:right;font-size:11.5px}
.wmeta{color:var(--muted);font-size:11.5px;margin-top:8px}
.wlists{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}
.wlist{border:1px solid var(--line);background:var(--panel2);border-radius:11px;padding:11px 14px;min-width:0}
.wlist>a{color:var(--text);font-weight:700;text-decoration:none;font-size:13.5px} .wlist>a:hover{text-decoration:underline}
.wlist>span{display:block;color:var(--muted);font-size:12px;margin:2px 0 6px}
.wlist ol{margin:0;padding-left:22px} .wlist li{padding:4px 0;border-top:1px solid var(--line);font-size:13px}
.wlist li:first-child{border-top:0}
.wlist li a{color:#dbe3f2;text-decoration:none} .wlist li a:hover{text-decoration:underline}
.wlist li small{display:block;color:var(--muted);font-size:11.5px}
.wsym{border:1px solid var(--line2);background:#16213a;color:var(--text);border-radius:6px;padding:0 6px;font-weight:700;font-size:12px;margin-right:6px}
.wsym:hover{border-color:var(--accent)}
.wday{margin-bottom:14px}
.wlvl{text-transform:capitalize}
.wlvl.red{background:#2c1418;color:var(--down);border:1px solid #5a2026} .wlvl.orange{background:#2a1d0d;color:#fdba74;border:1px solid #5a3a1f}
.wlvl.yellow{background:#2a230d;color:var(--gold);border:1px solid #5a4a1f} .wlvl.green{background:#0d2a25;color:var(--up);border:1px solid #1f5a47}
.wsrc details{border:1px solid var(--line);border-radius:10px;padding:8px 12px;margin-bottom:8px;background:var(--panel2)}
.wsrc summary{cursor:pointer;font-weight:700;font-size:13px}
.wsrc .wf{display:inline-block;margin:3px 12px 3px 0;font-size:12.5px;color:#c5d0e6}
.wsrc .wf i{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:5px;background:var(--dim)}
.wsrc .wf i.ok{background:var(--up)} .wsrc .wf i.no{background:var(--down)}
.wwide{width:100%}
@media (max-width:820px){ .wthemes,.wodds,.wlists{grid-template-columns:1fr} .wo{grid-template-columns:minmax(0,1fr) 60px 40px 44px} }`;
document.head.append(css);

/* ---------- loading ---------- */
const D = {}, MORE = {}, PUB = {news: 'All'};
let CAT = 'world', CATS = [];
const SECS = {drivers: 'sec-wdrivers', prices: 'sec-wprices', odds: 'sec-wodds', econ: 'sec-wecon', news: 'sec-wnews',
  calendar: 'sec-wcal', trends: 'sec-wtrends', hazards: 'sec-whaz', sources: 'sec-wsrc'};
// how often each part is fetched again while World is open (three times less often on the Saver setting)
const EVERY = {prices: 60000, drivers: 300000, news: 300000, odds: 180000, econ: 1800000, trends: 600000, hazards: 600000,
  calendar: 1800000, sources: 300000};
const key = part => part === 'news' ? 'news:' + CAT : part;
const now = () => SNAP ? SNAP.savedAt : Date.now();
const busy = new Set(), last = {};
const bad = d => d.failed === true;                             // the request failed (a list of names means some sources did)

async function load(part){
  const k = key(part), cat = part === 'news' ? CAT : '';
  if (busy.has(k)) return;
  busy.add(k); last[k] = Date.now();
  try{
    const d = await getJSON('/api/world?part=' + part + (cat ? '&cat=' + encodeURIComponent(cat) : ''));
    D[k] = d;
    if (part === 'news' && d.cats) CATS = d.cats;
  }catch(e){
    if (!D[k] || bad(D[k])) D[k] = {failed: true, missing: !!SNAP};      // a failed refresh keeps what is shown
  }finally{ busy.delete(k); }
  render(part);
  if (part === 'drivers' && !SNAP) load('sources');           // the source list shows how each feed just answered
}
function shown(part){
  const el = $('#' + SECS[part]);
  return el && !el.hidden && !el.classList.contains('collapsed');
}
function tick(first){
  if (S.viewTab !== 'world' || document.hidden) return;
  for (const part of Object.keys(EVERY)){
    const k = key(part);
    if (!D[k] && !busy.has(k)){ if (shown(part) || first) load(part); continue; }
    if (SNAP || !shown(part)) continue;
    if (Date.now() - (last[k] || 0) >= EVERY[part] * (S.set.speed === 'saver' ? 3 : 1) - 500) load(part);
  }
}
setInterval(() => tick(false), 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(false); });

/* ---------- small helpers ---------- */
const safeUrl = u => { try{ const x = new URL(String(u || ''), location.href); return /^https?:$/.test(x.protocol) ? x.href : ''; }catch{ return ''; } };
const ext = (u, inner, c) => { const h = safeUrl(u), k = c ? ` class="${c}"` : '';
  return h ? `<a${k} href="${esc(h)}" target="_blank" rel="noopener noreferrer">${inner}</a>` : `<span${k}>${inner}</span>`; };
const ago = t => { if (!t) return ''; const m = Math.max(0, Math.round((now() - t) / 60000));
  return m < 1 ? 'just now' : m < 60 ? m + 'm ago' : m < 1440 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + 'd ago'; };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const failMsg = (d, what) => `<div class="none">${d.missing ? `${what} ${/s$/.test(what) ? 'are' : 'is'} not saved in this shared copy. The live app has it.` : `Could not load ${what.toLowerCase()} right now. The app tries again in a few minutes.`}</div>`;
const sym = s => canOpen(s) ? `<button class="wsym" data-sym="${esc(s)}" title="Open ${esc(s)} in Pulse">${esc(s)}</button>`
  : `<span class="wsym nolink" title="${esc(LIVE_ONLY)}">${esc(s)}</span>`;
const bpText = bp => bp == null ? '—' : (bp > 0 ? '+' : bp < 0 ? '−' : '') + Math.abs(bp).toFixed(1) + ' bp';
const chance = c => c == null ? '—' : c < 1 && c > 0 ? '<1%' : c > 99 && c < 100 ? '>99%' : Math.round(c) + '%';
const big = n => n >= 1e9 ? (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(Math.round(n));
const shade = (v, scale) => { const a = Math.min(.5, Math.abs(v) / scale * .45 + .07);
  return v > 0 ? `rgba(52,211,153,${a})` : v < 0 ? `rgba(248,113,113,${a})` : 'transparent'; };
const setNote = (id, t) => { const el = $(id); if (el && el.textContent !== t) el.textContent = t; };
const day = iso => { const d = isoDay(iso), t = isoDay(new Date(now()).toLocaleDateString('en-CA', {timeZone: 'America/New_York'}));
  const n = Math.round((d - t) / 864e5); return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n === -1 ? 'Yesterday' : fLocalD.format(d); };
const etTime = hm => { const [h, m] = String(hm || '').split(':').map(Number); if (isNaN(h)) return '';
  return `${(h + 11) % 12 + 1}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'} ET`; };
// one asset with today's move; funds open in Pulse
function asset(a){
  const mv = a.bp != null ? bpText(a.bp) : pct(a.changePct), c = cls(a.bp != null ? a.bp : a.changePct);
  const inner = `${esc(a.name)}<b class="num ${c}">${mv}</b>`;
  return a.open && canOpen(a.symbol) ? `<button class="wchip" data-sym="${esc(a.symbol)}" title="Open ${esc(a.symbol)} in Pulse">${inner}</button>`
    : `<span class="wchip">${inner}</span>`;
}
const assets = list => list?.length ? `<div class="wchips">${list.map(asset).join('')}</div>` : '';

/* ---------- what's driving markets ---------- */
function renderDrivers(){
  const d = D.drivers, box = $('#wDrivers'); if (!d) return;
  if (bad(d)){ box.innerHTML = failMsg(d, 'The news themes'); return; }
  setNote('#wdNote', `${d.stories.toLocaleString()} stories in the 24 hours to ${fLocalD.format(d.asOf)}, ${new Date(d.asOf).toLocaleTimeString('en-US', {hour: 'numeric', minute: '2-digit'})}, from ${d.answered} of ${d.feeds} news sources`);
  const list = d.themes || [], n = MORE.drivers ? list.length : 8, top = Math.max(1, ...list.map(t => t.count));
  box.innerHTML = list.length ? `<div class="wthemes">${list.slice(0, n).map(t => {
      const trend = !t.prev ? 'none the day before' : t.count >= t.prev ? `up from ${t.prev} the day before` : `down from ${t.prev} the day before`;
      const heads = t.items.slice(0, MORE['t-' + t.id] ? 6 : 3);
      return `<div class="theme"><h3>${esc(t.name)} <em class="num">${t.count} ${t.count === 1 ? 'story' : 'stories'}</em></h3>
        <div class="wbar" title="${t.share}% of the last day's stories"><i style="width:${Math.max(2, t.count / top * 100).toFixed(1)}%"></i></div>
        <p>${esc(t.about)} <span>${t.share}% of the day's stories, ${trend}.</span></p>${assets(t.assets)}
        ${heads.map(i => ext(i.link, `${esc(i.title)} <span>${esc(i.source)}${i.outlets > 1 ? ` and ${i.outlets - 1} more` : ''} · ${ago(i.time)}</span>`)).join('')}
        ${t.items.length > 3 && !MORE['t-' + t.id] ? `<button class="more" data-wmore="t-${esc(t.id)}">${t.items.length - 3} more ${t.items.length === 4 ? 'headline' : 'headlines'}</button>` : ''}</div>`; }).join('')}</div>
      ${list.length > n ? `<button class="more" data-wmore="drivers">Show all ${list.length} themes</button>` : ''}
      <p class="note">Themes are found by matching words in headlines, so a story can count toward more than one, and a few land in the wrong place. The count shows what the news is about, not which way prices will go. The moves beside each theme are today's.</p>`
    : '<div class="none">No headlines from the last day yet.</div>';
}

/* ---------- prices around the world ---------- */
function priceText(gid, r){
  const p = r.price; if (p == null) return '—';
  if (gid === 'yields') return p.toFixed(3) + '%';
  const unit = r.unit || '', dollar = gid === 'funds' || unit === '$' || unit.startsWith('$ ');
  const digits = gid === 'fx' && p < 10 ? 4 : p < 10 && gid !== 'world' && gid !== 'futures' ? 3 : 2;
  return (dollar ? '$' : '') + p.toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits});
}
function cell(gid, r){
  const y = gid === 'yields', v = y ? r.bp : r.changePct, unit = (r.unit || '').replace(/^\$ ?/, '');
  const inner = `<b>${esc(r.name)}</b><span class="p num">${priceText(gid, r)}</span><span class="c num ${cls(v)}">${y ? bpText(r.bp) : pct(r.changePct)}</span>${unit ? `<small>${esc(unit)}</small>` : ''}`;
  const title = `${r.name}${r.unit ? ` (${r.unit.replace(/^\$ ?/, '$ ')})` : ''}`;
  const style = ` style="background:${shade(v || 0, y ? 12 : 3)}"`;
  return r.open && canOpen(r.symbol) ? `<button class="wcell" data-sym="${esc(r.symbol)}"${style} title="${esc(title)}: open ${esc(r.symbol)} in Pulse">${inner}</button>`
    : `<div class="wcell"${style} title="${esc(title)}">${inner}</div>`;
}
const MATURITY = {US1M: 1 / 12, US3M: .25, US6M: .5, US1Y: 1, US2Y: 2, US5Y: 5, US7Y: 7, US10Y: 10, US20Y: 20, US30Y: 30};
function curve(rows, spreads){
  const pts = rows.filter(r => MATURITY[r.symbol] != null && r.price != null).map(r => ({x: Math.log(MATURITY[r.symbol] * 12), y: r.price, n: r.name}));
  if (pts.length < 4) return '';
  const W = 300, H = 96, x0 = Math.min(...pts.map(p => p.x)), x1 = Math.max(...pts.map(p => p.x));
  const lo = Math.min(...pts.map(p => p.y)) - .1, hi = Math.max(...pts.map(p => p.y)) + .1;
  const X = x => 14 + (x - x0) / (x1 - x0) * (W - 28), Y = y => 10 + (1 - (y - lo) / (hi - lo)) * (H - 30);
  const line = pts.map(p => X(p.x).toFixed(1) + ',' + Y(p.y).toFixed(1)).join(' ');
  const labels = pts.filter(p => /^(1 month|1 year|2 years|10 years|30 years)$/.test(p.n))
    .map(p => `<text x="${X(p.x).toFixed(1)}" y="${H - 4}" text-anchor="middle" fill="var(--muted)" font-size="9">${esc(p.n.replace(/ (years?|months?)/, m => m.trim()[0] === 'y' ? 'y' : 'm'))}</text>`).join('');
  const inv = (spreads || []).some(s => s.bp < 0);
  return `<div class="wcurve"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Treasury yield curve from 1 month to 30 years">
    <polyline fill="none" stroke="var(--accent)" stroke-width="2" points="${line}"/>${pts.map(p => `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="2.6" fill="var(--accent)"><title>${esc(p.n)}: ${p.y.toFixed(3)}%</title></circle>`).join('')}${labels}</svg>
    <p><b>The yield curve.</b> ${(spreads || []).map(s => `${esc(s.name)}: <b class="num ${s.bp < 0 ? 'down' : ''}">${s.bp > 0 ? '+' : s.bp < 0 ? '−' : ''}${Math.abs(s.bp)} bp</b>`).join(', ')}.
    ${inv ? 'Part of the curve is inverted (short-term yields above long-term ones), which has come before most US recessions, though not always soon after.' : 'Long-term yields are above short-term ones, the usual shape. When it inverts, short-term yields above long-term ones, a recession has often followed.'}</p></div>`;
}
function renderPrices(){
  const d = D.prices, box = $('#wPrices'); if (!d) return;
  if (bad(d)){ box.innerHTML = failMsg(d, 'Prices'); return; }
  setNote('#wpNote', SNAP ? `Saved ${fLocalD.format(SNAP.savedAt)}` : `Futures, world stocks, yields, commodities, currencies and crypto · updated ${ago(d.asOf)}`);
  box.innerHTML = d.groups.filter(g => g.rows.length).map(g => `<div class="sub2">${esc(g.name)}</div>${g.id === 'yields' ? curve(g.rows, d.spreads) : ''}<div class="wgrid">${g.rows.map(r => cell(g.id, r)).join('')}</div>`).join('') +
    `<p class="note">Changes are since the previous close (yields in basis points: 100 bp is one percentage point). Futures, currencies and crypto trade almost around the clock; world indexes show their last session while their market is shut. A currency shown as dollars per euro rises when the euro strengthens; one shown per dollar rises when the dollar strengthens. Sector and theme funds open in Pulse. Prices from CNBC.</p>`;
}

/* ---------- prediction markets ---------- */
function renderOdds(){
  const d = D.odds, box = $('#wOdds'); if (!d) return;
  if (bad(d)){ box.innerHTML = failMsg(d, 'Prediction markets'); return; }
  const groups = [];
  for (const m of d.markets || []){ let g = groups.find(x => x.name === m.group); if (!g) groups.push(g = {name: m.group, list: []}); g.list.push(m); }
  box.innerHTML = groups.map(g => `<div class="sub2">${esc(g.name)}</div><div class="wodds">${g.list.map(m => {
      const vol = m.volume24h ? (m.venue === 'Kalshi' ? `${big(m.volume24h)} contracts traded in 24 hours` : `$${big(m.volume24h)} traded in 24 hours`) : 'little trading in the last day';
      const ends = m.ends ? ` · settles ${fLocalD.format(m.ends)}` : '';
      return `<div class="wodd">${ext(m.link, esc(m.title))}${m.when ? `<span class="wwhen">${esc(m.when)}</span>` : ''}
        ${m.outcomes.map(o => `<div class="wo"><span title="${esc(o.name)}">${esc(o.name)}</span><span class="wbar"><i style="width:${Math.max(1, Math.min(100, o.chance))}%"></i></span><b class="num">${chance(o.chance)}</b><span class="mv num ${cls(o.move)}">${o.move ? (o.move > 0 ? '+' : '−') + Math.abs(o.move).toFixed(o.move % 1 ? 1 : 0) + ' pt' : ''}</span></div>`).join('')}
        <div class="wmeta">${esc(m.venue)} · ${vol}${ends}</div></div>`; }).join('')}</div>`).join('') +
    `<p class="note">Each price is what traders pay for a contract that pays $1 if the outcome happens, read here as its chance. Moves are in percentage points over the last day. These are bets, not forecasts: they can be wrong, and thinly traded ones can swing on a few trades. Kalshi is a US exchange regulated by the CFTC. Ranges between two levels are worked out from Kalshi's "above" contracts.${d.failed?.length ? ` Not answering right now: ${esc(d.failed.join(', '))}.` : ''}</p>`;
}

/* ---------- the economy in numbers ---------- */
function renderEcon(){
  const d = D.econ, box = $('#wEcon'); if (!d) return;
  if (bad(d)){ box.innerHTML = failMsg(d, 'The economic figures'); return; }
  const groups = [];
  for (const r of d.indicators || []){ let g = groups.find(x => x.name === r.group); if (!g) groups.push(g = {name: r.group, list: []}); g.list.push(r); }
  let h = groups.map(g => `<div class="sub2">${esc(g.name)}</div><div class="stats" style="margin:0 0 14px;padding:0;border:0">${g.list.map(r => {
      const dir = r.value != null && r.prev != null ? (r.value > r.prev ? 'up' : r.value < r.prev ? 'down' : '') : '';
      return `<div class="stat" title="${esc(r.about || '')}"><span>${esc(r.name)}</span><b class="num">${esc(r.shown || '—')}</b>
        <span>${esc(r.period || '')}${r.prevShown ? ` · ${dir === 'up' ? 'up from' : dir === 'down' ? 'down from' : 'same as'} ${esc(r.prevShown)}${r.prevPeriod ? ' (' + esc(r.prevPeriod) + ')' : ''}` : ''}</span>
        ${r.note ? `<span>${esc(r.note)}</span>` : ''}<span>${ext(r.link, esc(r.source))}</span></div>`; }).join('')}</div>`).join('');
  if (d.world?.length) h += `<div class="sub2">Growth and inflation around the world</div><div class="scroll"><table class="rs num"><tr><th>Economy</th><th>Growth (real GDP)</th><th>Inflation</th></tr>${d.world.map(c =>
      `<tr><td>${esc(c.country)}</td><td>${c.growth == null ? '—' : `<span class="${cls(c.growth)}">${c.growth.toFixed(1)}%</span> <span class="k" style="display:inline">${esc(c.growthYear || '')}</span>`}</td><td>${c.inflation == null ? '—' : `${c.inflation.toFixed(1)}% <span class="k" style="display:inline">${esc(c.inflationYear || '')}</span>`}</td></tr>`).join('')}</table></div>
      <p class="note">Yearly figures from the World Bank, for the latest year each country has reported.</p>`;
  h += `<p class="note">US figures from the Bureau of Labor Statistics, the New York Fed, Freddie Mac and the Treasury, as each publishes them (monthly, daily or weekly). Inflation and pay compare the same month a year earlier.${d.failed?.length ? ` Not answering right now: ${esc(d.failed.join(', '))}.` : ''}</p>`;
  box.innerHTML = h;
}

/* ---------- news by area ---------- */
function renderNews(){
  const d = D['news:' + CAT], box = $('#wNews');
  $('#wnCats').innerHTML = CATS.map(c => `<button data-wcat="${esc(c.id)}" class="${c.id === CAT ? 'on' : ''}" title="${esc(c.about)}">${esc(c.name)}</button>`).join('');
  if (!d){ box.innerHTML = '<div class="none">Loading headlines…</div>'; $('#wnHead').innerHTML = $('#wnFeeds').innerHTML = $('#wnChips').innerHTML = ''; return; }
  if (bad(d)){ box.innerHTML = failMsg(d, 'These headlines'); $('#wnHead').innerHTML = $('#wnFeeds').innerHTML = $('#wnChips').innerHTML = ''; return; }
  const items = d.items || [], counts = new Map();
  items.forEach(i => counts.set(i.source, (counts.get(i.source) || 0) + 1));
  const pubs = [...counts].sort((a, b) => b[1] - a[1]);
  if (PUB.news !== 'All' && !counts.has(PUB.news)) PUB.news = 'All';
  $('#wnHead').innerHTML = `<p class="about" style="margin-bottom:4px">${esc(d.about)}.${d.assets?.length ? ' Related prices today:' : ''}</p>${assets(d.assets)}`;
  $('#wnFeeds').innerHTML = `${items.length} stories from ${pubs.length} publishers, collected from ${(d.feeds || []).map(f => f.ok ? `<b>${esc(f.name)}</b>` : `<s title="Did not answer this time">${esc(f.name)} (unavailable)</s>`).join(', ')}.`;
  $('#wnChips').innerHTML = items.length ? [['All', items.length], ...pubs].map(([p, c]) => `<button data-wpub="${esc(p)}" class="${p === PUB.news ? 'on' : ''}">${esc(p)} <span class="num">${c}</span></button>`).join('') : '';
  const list = PUB.news === 'All' ? items : items.filter(i => i.source === PUB.news), n = MORE.news ? 80 : 12;
  box.innerHTML = list.length ? list.slice(0, n).map(i => ext(i.link, `<div class="m"><span>${esc(i.source)}${i.outlets > 1 ? ` · ${i.outlets} outlets` : ''}</span><span>${ago(i.time)}</span></div><b>${esc(i.title)}</b>`, 'nl')).join('') +
    (list.length > n ? `<button class="more" data-wmore="news">Show ${Math.min(list.length, 80) - n} more</button>` : '') : '<div class="none">No headlines in this area right now.</div>';
}

/* ---------- coming up ---------- */
function renderCal(){
  const d = D.calendar, box = $('#wCal'); if (!d) return;
  if (bad(d)){ box.innerHTML = failMsg(d, 'The calendar'); return; }
  const today = new Date(now()).toLocaleDateString('en-CA', {timeZone: 'America/New_York'}), days = new Map();
  const add = (date, html) => { if (!date || date < today) return; if (!days.has(date)) days.set(date, []); days.get(date).push(html); };
  // Nasdaq lists the Fed's decision and statement too: their time goes on the Fed card instead of two more rows.
  const fedAt = new Map((d.fed || []).map(f => [f.date, '']));
  const fedRow = e => fedAt.has(e.date) && /^(fed interest rate decision|fomc statement)$/i.test(e.event || '');
  for (const e of d.macro || []) if (fedRow(e) && !fedAt.get(e.date)) fedAt.set(e.date, etTime(e.time));
  for (const f of d.fed || []) add(f.date, `<div class="ev hot"><div><b>${ext(f.link, 'Fed interest-rate decision')}</b><span>${esc([fedAt.get(f.date), f.detail || 'Federal Open Market Committee'].filter(Boolean).join(' · '))}</span></div></div>`);
  for (const e of (d.macro || []).filter(e => !fedRow(e))){
    const det = [etTime(e.time), e.consensus && 'Forecast ' + e.consensus, e.previous && 'Previous ' + e.previous, e.actual && 'Actual ' + e.actual].filter(Boolean).join(' · ');
    add(e.date, `<div class="ev"><div><b>${esc(e.event)}</b><span>${esc(det || 'US economic release')}</span></div></div>`);
  }
  const byDay = new Map();
  for (const e of d.earnings || []){ if (!byDay.has(e.date)) byDay.set(e.date, []); byDay.get(e.date).push(e); }
  for (const [date, list] of byDay) add(date, `<div class="ev"><div><b>Earnings from companies worth $10 billion or more</b><span>${list.map(e =>
    `${sym(e.symbol)}${esc(e.name)}${e.when ? ` (${esc(e.when)})` : ''}`).join(' &nbsp; ')}</span></div></div>`);
  for (const i of (d.ipos || []).filter(i => i.status === 'expected'))
    add(i.date, `<div class="ev"><div><b>IPO: ${esc(i.name)}${i.symbol ? ` (${esc(i.symbol)})` : ''}</b><span>${esc([i.exchange, i.price && (i.price.includes('-') ? 'price range $' + i.price.replace('-', ' to $') : 'expected at $' + i.price + ' a share'), i.shares && i.shares + ' shares', i.value && 'about ' + i.value].filter(Boolean).join(' · '))}</span></div></div>`);
  const dates = [...days.keys()].sort().slice(0, 12);
  const recent = (d.ipos || []).filter(i => i.status === 'priced').slice(-8).reverse();
  box.innerHTML = (dates.length ? dates.map(dt => `<div class="wday"><div class="sub2">${esc(day(dt))}</div>${days.get(dt).join('')}</div>`).join('') : '<div class="none">Nothing listed for the coming days.</div>') +
    (recent.length ? `<div class="sub2">Recently priced IPOs</div>${recent.map(i => `<div class="ev"><div><b>${esc(i.name)}${i.symbol ? ` (${esc(i.symbol)})` : ''}</b><span>${esc([day(i.date), i.exchange, i.price && '$' + i.price + ' a share', i.value].filter(Boolean).join(' · '))}</span></div></div>`).join('')}` : '') +
    `<p class="note">Fed meeting dates and odds come from Kalshi, economic releases (times in Eastern time) and the earnings and IPO calendars from Nasdaq. Dates can move; companies confirm their own.${d.failed?.length ? ` Not answering right now: ${esc(d.failed.join(', '))}.` : ''}</p>`;
}

/* ---------- internet trends ---------- */
function renderTrends(){
  const d = D.trends, box = $('#wTrends'); if (!d) return;
  if (bad(d)){ box.innerHTML = failMsg(d, 'Trends'); return; }
  box.innerHTML = `<div class="wlists">${d.lists.map(l => {
      const n = MORE['l-' + l.id] ? 15 : 8;
      const rows = l.rows.slice(0, n).map(r => r.symbol
        ? `<li>${sym(r.symbol)}${esc(r.note || '')}<small>${r.detail ? esc(r.detail) + ' · ' : ''}${ext(r.link, 'details')}</small></li>`
        : `<li>${ext(r.link, esc(r.title))}${r.detail || r.note ? `<small>${esc([r.detail, r.note].filter(Boolean).join(' · '))}</small>` : ''}</li>`).join('');
      return `<div class="wlist">${ext(l.home, esc(l.name))}<span>${esc(l.about)}</span>${l.ok ? (rows ? `<ol>${rows}</ol>` : '<div class="none">Nothing listed right now.</div>') : '<div class="none">Did not answer this time.</div>'}
        ${l.rows.length > n ? `<button class="more" data-wmore="l-${esc(l.id)}">${l.rows.length - n} more</button>` : ''}</div>`; }).join('')}</div>
    <p class="note">What is popular is not advice: crowds pile into stocks that then fall as often as rise. Tickers open in Pulse.</p>`;
}

/* ---------- disasters and storms ---------- */
function renderHaz(){
  const d = D.hazards, box = $('#wHaz'); if (!d) return;
  if (bad(d)){ box.innerHTML = failMsg(d, 'Disaster alerts'); return; }
  const list = d.events || [], n = MORE.haz ? list.length : 8;
  // "Drought in Peru" and "Tropical storm Ana" already say what they are; a drought that began years ago reads "since Sep 2022"
  const head = e => String(e.title || '').toLowerCase().startsWith(String(e.kind || '').toLowerCase()) ? e.title : `${e.kind}: ${e.title}`;
  const when = t => !t ? '' : now() - t > 30 * 864e5 ? `since ${MONTHS[new Date(t).getUTCMonth()]} ${new Date(t).getUTCFullYear()}` : ago(t);
  box.innerHTML = (list.length ? list.slice(0, n).map(e => `<div class="ev${e.level === 'red' || e.level === 'orange' ? ' hot' : ''}"><div><b>${ext(e.link, esc(head(e)))}</b><span>${esc([e.detail, e.place, when(e.time)].filter(Boolean).join(' · '))}</span></div>${e.level ? `<span class="date wlvl ${esc(e.level)}" title="Expected impact, from green (lowest) to red (highest)">${esc(e.level)}</span>` : ''}</div>`).join('')
      : '<div class="none">No significant earthquakes, major disaster alerts or active hurricanes right now.</div>') +
    (list.length > n ? `<button class="more" data-wmore="haz">${list.length - n} more</button>` : '') +
    `<p class="note">Significant earthquakes from the past week (USGS, with its estimate of the damage they could cause), orange and red alerts for storms, floods, volcanoes, droughts and wildfires (GDACS), and active Atlantic and East Pacific storms (National Hurricane Center).${d.failed?.length ? ` Not answering right now: ${esc(d.failed.join(', '))}.` : ''}</p>`;
}

/* ---------- sources ---------- */
function renderSrc(){
  const d = D.sources, box = $('#wSrc'); if (!d) return;
  if (bad(d)){ box.innerHTML = failMsg(d, 'The source list'); return; }
  const dot = ok => `<i class="${ok === true ? 'ok' : ok === false ? 'no' : ''}" title="${ok === true ? 'Answered last time' : ok === false ? 'Did not answer last time' : 'Not checked yet'}"></i>`;
  const cats = new Map(); for (const f of d.feeds){ if (!cats.has(f.cat)) cats.set(f.cat, []); cats.get(f.cat).push(f); }
  const okFeeds = d.feeds.filter(f => f.ok).length, checked = d.feeds.filter(f => f.ok != null).length;
  box.innerHTML = `<div class="wsrc"><p class="about">World reads <b>${d.feeds.length} news feeds</b> and <b>${d.data.length} data sources</b>, all free and public, with no keys or sign-ups.${checked ? ` On the last check ${okFeeds} of ${checked} feeds answered.` : ''}</p>
    <details><summary>News feeds by area (${d.feeds.length})</summary>${[...cats].map(([c, list]) => `<div class="sub2" style="margin-top:10px">${esc(c)}</div>${list.map(f => `<span class="wf">${dot(f.ok)}${esc(f.name)}${f.ok && f.count != null ? ` <span class="muted num">${f.count}</span>` : ''}</span>`).join('')}`).join('')}</details>
    <details><summary>Data sources (${d.data.length})</summary><div class="scroll"><table class="rs"><tr><th>Source</th><th style="text-align:left">What it gives</th><th>Status</th></tr>${d.data.map(s =>
      `<tr><td>${ext(s.home, esc(s.name))}<span class="k">${esc(s.group)}</span></td><td style="text-align:left;white-space:normal">${esc(s.what)}</td><td>${s.ok === true ? '<span class="up">Answered</span>' : s.ok === false ? '<span class="down">Not answering</span>' : '<span class="muted">Not checked yet</span>'}</td></tr>`).join('')}</table></div></details>
    <details><summary>Free sources left out, and why (${d.skipped.length})</summary>${d.skipped.map(s => `<div class="fact"><span><b>${esc(s.name)}</b>: ${esc(s.why)}</span></div>`).join('')}</details></div>`;
}

const RENDER = {drivers: renderDrivers, prices: renderPrices, odds: renderOdds, econ: renderEcon, news: renderNews, calendar: renderCal,
  trends: renderTrends, hazards: renderHaz, sources: renderSrc};
function render(part){ try{ RENDER[part](); }catch(e){ console.error('World ' + part, e); } }
function renderAll(){ for (const p in RENDER) render(p); }

/* ---------- clicks ---------- */
document.addEventListener('click', e => {
  const sec = e.target.closest('.wsec'); if (!sec) return;
  const c = e.target.closest('[data-wcat]'), p = e.target.closest('[data-wpub]'), m = e.target.closest('[data-wmore]');
  if (c){ CAT = c.dataset.wcat; PUB.news = 'All'; MORE.news = false; renderNews(); if (!D['news:' + CAT]) load('news'); }
  else if (p){ PUB.news = p.dataset.wpub; MORE.news = false; renderNews(); }
  else if (m){ const k = m.dataset.wmore; MORE[k] = true;
    render(k === 'news' ? 'news' : k === 'drivers' || k.startsWith('t-') ? 'drivers' : k === 'haz' ? 'hazards' : 'trends'); }
});

function show(){ renderAll(); tick(true); }
return {show, data: D, load};
};
