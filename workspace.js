/* Workspace: arrange the panels in each view (order and which are shown), save layouts by name,
   and drive the app from the keyboard. Layouts are kept in this browser (ap.layout, ap.layouts). */
window.PulseWorkspace = function(AP){
const {S, $, esc, store, setH} = AP;
const VIEWS = {stock: 'Stock', trade: 'Trade', portfolio: 'Portfolio', markets: 'Markets', world: 'World', research: 'Research'};
const TITLE = id => { const el = $('#' + id), h = el && el.querySelector('h2'); return h ? h.textContent.trim() : id === 'sec-chart' ? 'Price chart' : id === 'sec-movers' ? 'Watchlist movers' : id; };

const css = document.createElement('style');
css.textContent = `
.lyt-edit [data-lyts]{position:relative;outline:2px dashed #1e4a6e;outline-offset:3px}
.lytc{display:none;position:absolute;top:8px;right:8px;z-index:6;gap:6px;background:var(--panel2);border:1px solid var(--line2);border-radius:10px;padding:4px}
.lyt-edit .lytc{display:flex}
.lytc button,#lytBar button,#lytBar select{height:30px;padding:0 10px;border-radius:8px;border:1px solid var(--line2);background:var(--panel);color:var(--text);font-size:12.5px;font-weight:700}
.lytc button:disabled{opacity:.35}
#lytBar{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:40;width:min(1100px,calc(100% - 24px));background:#0f1a2e;border:1px solid var(--accent);border-radius:14px;padding:10px 14px;box-shadow:0 10px 40px rgba(0,0,0,.5);display:flex;gap:8px 12px;flex-wrap:wrap;align-items:center;font-size:12.5px;color:#c5d0e6}
#lytBar b{color:var(--text)} #lytBar .sp{flex:1} #lytBar .hid{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
#lytBar .hid button{border-style:dashed;color:var(--muted)} #lytBar .done{background:var(--accent);color:#06202e;border-color:var(--accent)}
body.lyt-edit .wrap{padding-bottom:110px}
#kbd{position:fixed;inset:0;z-index:60;background:rgba(3,8,18,.7);display:flex;align-items:center;justify-content:center;padding:16px}
#kbd .box{background:var(--panel);border:1px solid var(--line2);border-radius:16px;padding:20px 22px;width:min(560px,100%);max-height:90vh;overflow:auto}
#kbd h2{margin:0 0 12px;font-size:17px} #kbd table{width:100%;border-collapse:collapse;font-size:13.5px}
#kbd td{padding:6px 0;border-top:1px solid var(--line)} #kbd td:first-child{width:130px}
kbd{display:inline-block;min-width:22px;text-align:center;padding:2px 6px;border-radius:6px;border:1px solid var(--line2);border-bottom-width:2px;background:var(--panel2);font:700 12px ui-monospace,Menlo,monospace;color:var(--text)}`;
document.head.append(css);

/* ---------- layouts ---------- */
const ids = v => Object.entries(AP.VIEW).filter(([id, view]) => view === v && $('#' + id)).map(([id]) => id);
const DEFAULT = {}; for (const v in VIEWS) DEFAULT[v] = ids(v);           // document order, as shipped
const blank = () => ({order: {}, hidden: {}});
// Saved layouts are checked before use: {order: {view: [panel ids]}, hidden: {view: [panel ids]}}. Anything else
// in them (from an old backup, say) is dropped rather than allowed to stop the page.
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
function clean(x){
  const out = blank(); if (!isObj(x)) return out;
  for (const part of ['order', 'hidden']) if (isObj(x[part])) for (const [v, list] of Object.entries(x[part]))
    if (VIEWS[v] && Array.isArray(list)) out[part][v] = list.filter(id => typeof id === 'string');
  return out;
}
function layouts(){
  const all = store.get('ap.layouts', {}), out = {};
  if (isObj(all)) for (const [n, l] of Object.entries(all)) if (isObj(l) && n.trim()) out[n] = l;
  return out;
}
let L = clean(store.get('ap.layout', {})), editing = false, naming = false;
const save = () => store.set('ap.layout', L);
function order(v){
  const want = (L.order[v] || []).filter(id => DEFAULT[v].includes(id));
  return want.concat(DEFAULT[v].filter(id => !want.includes(id)));        // panels added later go at the end
}
AP.layoutHidden = v => new Set((L.hidden[v] || []).filter(id => (DEFAULT[v] || []).includes(id)));
function apply(){
  const foot = document.querySelector('.wrap > footer');
  if (foot) for (const v in VIEWS) for (const id of order(v)) foot.before($('#' + id));
}
function refresh(){ apply(); AP.setView(S.viewTab); if (editing) bar(); }

function controls(){
  for (const v in VIEWS) order(v).forEach((id, i, all) => {
    const el = $('#' + id); el.dataset.lyts = v;
    let c = el.querySelector(':scope > .lytc');
    if (!c){ c = document.createElement('div'); c.className = 'lytc'; el.prepend(c); }
    const vis = all.filter(x => !AP.layoutHidden(v).has(x)), k = vis.indexOf(id);
    c.innerHTML = `<button data-lyt="up" data-id="${id}" ${k > 0 ? '' : 'disabled'} aria-label="Move ${esc(TITLE(id))} up">↑</button><button data-lyt="down" data-id="${id}" ${k < vis.length - 1 ? '' : 'disabled'} aria-label="Move ${esc(TITLE(id))} down">↓</button><button data-lyt="hide" data-id="${id}">Hide</button>`;
  });
}
function bar(){
  let b = $('#lytBar');
  if (!editing){ if (b) b.remove(); return; }
  if (!b){ b = document.createElement('div'); b.id = 'lytBar'; b.setAttribute('role', 'region'); b.setAttribute('aria-label', 'Customize layout'); document.body.append(b); }
  const v = S.viewTab, names = Object.keys(layouts());
  const hid = VIEWS[v] ? [...AP.layoutHidden(v)] : [];
  const can = Object.keys(VIEWS).filter(x => DEFAULT[x].length).map(x => VIEWS[x]);
  setH(b, `<span>${VIEWS[v] ? `Arranging <b>${VIEWS[v]}</b>: move panels with ↑ ↓, or hide them.` : `Open ${can.slice(0, -1).join(', ')} or ${can[can.length - 1]} to arrange its panels.`}</span>
    ${hid.length ? `<span class="hid">Hidden: ${hid.map(id => `<button data-lyt="show" data-id="${id}">+ ${esc(TITLE(id))}</button>`).join('')}</span>` : ''}
    <span class="sp"></span>
    ${naming ? '<input id="lytName" maxlength="40" placeholder="Layout name, e.g. Trading" aria-label="Name for this layout"><button data-lyt="savename">Save</button><button data-lyt="cancelname">Cancel</button>'
      : '<button data-lyt="saveas">Save layout as…</button>'}
    ${names.length ? `<select id="lytLoad" aria-label="Load a saved layout"><option value="">Load saved…</option>${names.map(n => `<option>${esc(n)}</option>`).join('')}</select><button data-lyt="del" title="Delete the layout chosen in the list">Delete</button>` : ''}
    ${VIEWS[v] ? '<button data-lyt="reset">Reset this view</button>' : ''}<button class="done" data-lyt="done">Done</button>`);
  controls();
}
function edit(on){
  editing = on ?? !editing; naming = false;
  document.body.classList.toggle('lyt-edit', editing);
  if (editing && !VIEWS[S.viewTab]) AP.setView('stock');
  bar();
}
function load(name){
  const all = layouts();
  if (!all[name]) return false;
  L = clean(all[name]); save(); refresh();
  AP.toast?.(`Layout “${name}” loaded.`);
  return true;
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-lyt]'); if (!b) return;
  const a = b.dataset.lyt, id = b.dataset.id, v = S.viewTab;
  if (a === 'up' || a === 'down'){
    const o = order(v), hid = AP.layoutHidden(v), vis = o.filter(x => !hid.has(x)), k = vis.indexOf(id), other = vis[k + (a === 'up' ? -1 : 1)];
    if (!other) return;
    const i = o.indexOf(id), j = o.indexOf(other); [o[i], o[j]] = [o[j], o[i]];
    L.order[v] = o; save(); refresh();
    $('#' + id).scrollIntoView({block: 'nearest'});
    $('#' + id).querySelector(`.lytc [data-lyt="${a}"]:not(:disabled)`)?.focus();
  }
  else if (a === 'hide'){ L.hidden[v] = [...new Set([...(L.hidden[v] || []), id])]; save(); refresh(); }
  else if (a === 'show'){ L.hidden[v] = (L.hidden[v] || []).filter(x => x !== id); save(); refresh(); $('#' + id).scrollIntoView({block: 'nearest'}); }
  else if (a === 'reset'){ delete L.order[v]; delete L.hidden[v]; save(); refresh(); }
  else if (a === 'saveas'){ naming = true; bar(); $('#lytName')?.focus(); }
  else if (a === 'savename') saveAs();
  else if (a === 'cancelname'){ naming = false; bar(); $('#lytBar [data-lyt="saveas"]')?.focus(); }
  else if (a === 'del'){
    const n = $('#lytLoad')?.value; if (!n) return AP.toast?.('Choose a layout in the list first.');
    const all = layouts(); delete all[n]; store.set('ap.layouts', all); bar();
  }
  else if (a === 'done') edit(false);
});
// Layouts are named in a field in the layout bar: browsers in some frames (claude.ai's, for one) block prompt().
function saveAs(){
  const f = $('#lytName'), n = (f?.value || '').trim().slice(0, 40);
  if (!n){ AP.toast?.('Type a name for the layout first.'); f?.focus(); return; }
  const all = layouts(), had = !!all[n]; all[n] = clean(L); store.set('ap.layouts', all);
  naming = false; bar(); $('#lytBar [data-lyt="saveas"]')?.focus();
  const i = Object.keys(all).indexOf(n);
  AP.toast?.(`Layout “${n}” ${had ? 'replaced' : 'saved'}.${i < 9 ? ` Press Shift+${i + 1} to switch to it.` : ''}`);
}
document.addEventListener('change', e => { if (e.target.id === 'lytLoad' && e.target.value) load(e.target.value); });
AP.onView.push(() => { if (editing) bar(); });

/* ---------- keyboard ---------- */
// Built from the view tabs on the page, so the numbers match what each key opens (the shared copy has no Portfolio).
const tabs = () => [...document.querySelectorAll('#views button')].filter(b => !b.hidden).slice(0, 9);
const KEYS = () => [
  [`1 – ${tabs().length}`, `Switch views (${tabs().map((b, i) => `${i + 1} ${b.textContent.trim()}`).join(', ')})`],
  ['[  ]', 'Previous or next view'],
  ['/', 'Search for a stock'],
  ['j  k', 'Next or previous stock in your watchlist'],
  ['b  s', AP.broker ? 'Buy or sell the current stock (opens the order ticket, or the paper ticket without an Alpaca account)' : 'Buy or sell the current stock on the paper-trading ticket (opens Trade)'],
  ['w', 'Open or close the watchlist'],
  ['f', 'Jump to the price chart'],
  ['Shift + 1 – 9', 'Load a saved layout'],
  ['L', 'Customize the layout'],
  [',', 'Settings'],
  ['?', 'Show these shortcuts'],
  ['Esc', 'Close this, or finish customizing'],
];
function help(on){
  let k = $('#kbd');
  if (on === false || (on === undefined && k)){ if (k){ k.remove(); help.back?.focus?.(); } return; }
  if (k) return;
  help.back = document.activeElement;
  const names = Object.keys(layouts());
  k = document.createElement('div'); k.id = 'kbd'; k.setAttribute('role', 'dialog'); k.setAttribute('aria-modal', 'true'); k.setAttribute('aria-label', 'Keyboard shortcuts');
  k.innerHTML = `<div class="box"><h2>Keyboard shortcuts</h2><table>${KEYS().map(([a, b]) => `<tr><td>${a.split(/\s+/).map(x => /^[–+]$/.test(x) ? x : `<kbd>${esc(x)}</kbd>`).join(' ')}</td><td>${esc(b)}</td></tr>`).join('')}</table>
    ${names.length ? `<p class="note">Saved layouts: ${names.slice(0, 9).map((n, i) => `<kbd>Shift+${i + 1}</kbd> ${esc(n)}`).join(' · ')}</p>` : ''}
    <div class="hm-acts"><button class="btn" id="kbdClose">Close</button></div></div>`;
  document.body.append(k);
  k.addEventListener('click', e => { if (e.target === k || e.target.id === 'kbdClose') help(false); });
  // Keep keyboard focus inside the dialog, as the tutorials dialog does: Tab wraps from the last control to the first.
  k.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    const f = [...k.querySelectorAll('button,[href],input,select,[tabindex]:not([tabindex="-1"])')].filter(x => x.offsetParent !== null);
    if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0){ e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && (i === -1 || i === f.length - 1)){ e.preventDefault(); f[0].focus(); }
  });
  $('#kbdClose').focus();
}
const views = () => [...document.querySelectorAll('#views button')].map(b => b.dataset.view);
function go(v){ AP.setView(v); window.scrollTo({top: 0}); }
function step(n){
  const w = S.watch; if (!w.length) return;
  const i = w.indexOf(S.sym), next = w[((i < 0 ? (n > 0 ? -1 : 0) : i) + n + w.length) % w.length];
  AP.select(next);
}
document.addEventListener('keydown', e => {
  if (e.target.id === 'lytName'){                     // Enter saves the name, Esc puts the button back
    if (e.key === 'Enter'){ e.preventDefault(); saveAs(); }
    else if (e.key === 'Escape'){ e.preventDefault(); naming = false; bar(); $('#lytBar [data-lyt="saveas"]')?.focus(); }
    return;
  }
  if (e.key === 'Escape'){ if ($('#kbd')){ help(false); e.preventDefault(); } else if (editing){ edit(false); e.preventDefault(); } return; }
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target; if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
  if ($('#kbd') && e.key !== '?') return;
  const vs = views(), digit = /^Digit([1-9])$/.exec(e.code);
  if (digit && e.shiftKey){
    const n = Object.keys(layouts())[+digit[1] - 1];
    if (n){ e.preventDefault(); load(n); }
    return;
  }
  const k = e.key;
  if (/^[1-9]$/.test(k) && vs[+k - 1]){ e.preventDefault(); go(vs[+k - 1]); }
  else if (k === '[' || k === ']'){ e.preventDefault(); const i = vs.indexOf(S.viewTab); go(vs[((i < 0 ? 0 : i) + (k === ']' ? 1 : -1) + vs.length) % vs.length]); }
  else if (k === 'j' || k === 'k'){ e.preventDefault(); step(k === 'j' ? 1 : -1); }
  else if (k === 'b' || k === 's'){
    // The Alpaca ticket when an account is connected; otherwise the paper ticket, set to Buy or Sell with the cursor
    // in its quantity field.
    const side = k === 'b' ? 'buy' : 'sell';
    e.preventDefault(); go('trade');
    if (AP.broker && AP.broker.prefill(side)) return;
    AP.paper?.side?.(side);
    const p = $('#sec-paper');
    if (p){ p.scrollIntoView({block: 'start'}); requestAnimationFrame(() => $('#ptQty')?.focus({preventScroll: true})); }
    AP.toast?.(`Paper ticket set to ${side === 'buy' ? 'Buy' : 'Sell'}.${AP.broker ? ' Connect an Alpaca account in the order ticket to trade for real.' : ''}`);
  }
  else if (k === 'w'){ e.preventDefault(); $('#wlBtn')?.click(); }
  else if (k === 'f'){ e.preventDefault(); go('stock'); $('#chart')?.focus(); }
  else if (k === 'L' || k === 'l'){ e.preventDefault(); edit(); }
  else if (k === ','){ e.preventDefault(); go('settings'); }
  else if (k === '?'){ e.preventDefault(); help(); }
});
$('#setLayout')?.addEventListener('click', () => edit(true));
$('#setKeys')?.addEventListener('click', () => help(true));

apply(); AP.setView(S.viewTab);
return {edit, help, load};
};
