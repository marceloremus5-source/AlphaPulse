// A small stand-in for the browser's DOM: enough for paper.js to draw its card and take clicks and typing.
// Elements keep what is written to them; a table row's cells come from the <td>s in the HTML it is given.
class FakeEl {
  constructor(tag){
    this.tag = tag; this.dataset = {}; this.children = []; this.listeners = {}; this._q = {}; this._html = '';
    this.className = ''; this.textContent = ''; this.style = {}; this.attrs = {}; this.parent = null; this.disabled = false;
  }
  get innerHTML(){ return this._html; }
  set innerHTML(h){
    this._html = String(h); this._q = {};
    this.children = this.tag === 'tr' ? (this._html.match(/<td\b/g) || []).map(() => new FakeEl('td')) : [];
  }
  get classList(){
    const el = this;
    return {
      toggle(c, on){ const s = new Set(el.className.split(' ').filter(Boolean)); if (on ?? !s.has(c)) s.add(c); else s.delete(c); el.className = [...s].join(' '); },
      add(c){ this.toggle(c, true); }, remove(c){ this.toggle(c, false); },
      contains(c){ return el.className.split(' ').includes(c); }
    };
  }
  addEventListener(t, f){ (this.listeners[t] = this.listeners[t] || []).push(f); }
  querySelector(sel){ return this._q[sel] || (this._q[sel] = new FakeEl(sel)); }
  querySelectorAll(){ return []; }
  contains(x){ return Object.values(this._q).includes(x) || this.children.includes(x); }
  insertBefore(x, ref){
    x.remove(); x.parent = this;
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i < 0) this.children.push(x); else this.children.splice(i, 0, x);
    return x;
  }
  append(...xs){ for (const x of xs) if (x instanceof FakeEl){ x.remove(); x.parent = this; this.children.push(x); } }
  remove(){ if (this.parent){ const c = this.parent.children, i = c.indexOf(this); if (i >= 0) c.splice(i, 1); this.parent = null; } }
  setAttribute(k, v){ this.attrs[k] = String(v); }
  getAttribute(k){ return k in this.attrs ? this.attrs[k] : null; }
  scrollIntoView(){} focus(){}
  closest(){ return null; }
}
var document = {createElement: t => new FakeEl(t), body: new FakeEl('body'), head: new FakeEl('head'), hidden: false,
  addEventListener(){}, activeElement: null};
var setInterval = () => 0, clearInterval = () => {}, setTimeout = () => 0, clearTimeout = () => {};
// Each page gets its own elements, found by selector: $('#ptMsg') is the same element every time it is asked for.
function makeDom(){
  const m = new Map();
  const $ = sel => { if (!m.has(sel)) m.set(sel, new FakeEl(sel)); return m.get(sel); };
  return {$, fire: (type, e) => ($('#paper').listeners[type] || []).forEach(f => f(e))};
}
