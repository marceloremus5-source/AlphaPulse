// Test helpers for Pulse's page code. tests/test_page_js.py joins this file, the code under test and a test file
// into one script and runs it in the JavaScript engine that ships with macOS (jsc).
// The clock is fake: set NOW (milliseconds) and both new Date() and Date.now() follow it.
var window = globalThis;
var NOW = Date.UTC(2026, 11, 1, 17, 0);
(() => {
  const Real = Date;
  globalThis.Date = class extends Real {
    constructor(...a){ if (a.length) super(...a); else super(NOW); }
    static now(){ return NOW; }
  };
})();
// A New York wall-clock time as an instant, for setting NOW: nyTime(2026, 12, 1, 9, 31).
var nyParts = new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', hourCycle: 'h23', hour: 'numeric', minute: 'numeric', day: 'numeric'});
function nyTime(y, mo, d, h, mi){
  const f = nyParts;
  for (const off of [5, 4]){
    const t = Date.UTC(y, mo - 1, d, h + off, mi || 0), p = {};
    for (const x of f.formatToParts(t)) p[x.type] = +x.value;
    if (p.day === d && p.hour % 24 === h && p.minute === (mi || 0)) return t;
  }
  throw new Error('no such New York time');
}
var PASSES = 0, FAILS = 0;
function test(name, fn){
  try{ fn(); PASSES++; print('ok ' + name); }
  catch(e){ FAILS++; print('FAIL ' + name + ': ' + (e && e.message || e)); }
}
function eq(a, b, what){
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((what ? what + ': ' : '') + 'expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a));
}
function near(a, b, eps, what){
  if (!(Math.abs(a - b) <= (eps || 1e-9))) throw new Error((what ? what + ': ' : '') + 'expected about ' + b + ', got ' + a);
}
function ok(c, what){ if (!c) throw new Error(what || 'expected true'); }
function done(){ print('done ' + PASSES + ' passed, ' + FAILS + ' failed'); }
