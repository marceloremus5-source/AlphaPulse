// The page's market calendar, New York time, feed status and chart-change helpers, cut from index.html.

test('holidays and early closes are worked out for any year', () => {
  eq(session('2026-12-01'), {open: true, start: 570, end: 960, extEnd: 1200, early: false});
  eq(session('2026-11-26').why, 'Thanksgiving');
  eq(session('2026-11-27').end, 780, 'the day after Thanksgiving closes at 1 PM');
  eq(session('2026-12-24').end, 780, 'Christmas Eve on a Thursday');
  eq(session('2026-07-03').why, 'Independence Day', 'July 4 on a Saturday is taken on the Friday');
  eq(session('2027-12-31').open, true, 'a Saturday New Year is not made up on the Friday');
  eq(session('2029-03-30').why, 'Good Friday', 'past the old table, which ended in 2028');
  eq(session('2030-11-28').why, 'Thanksgiving');
  eq(session('2030-11-29').early, true);
  eq(session('2031-01-01').open, false);
});

test('etDate gives the instant for a New York wall-clock time, in summer and winter', () => {
  eq(etDate(2026, 12, 1, 9, 30).toISOString(), '2026-12-01T14:30:00.000Z');
  eq(etDate(2026, 7, 1, 23, 0).toISOString(), '2026-07-02T03:00:00.000Z', '11 PM on a summer evening');
  eq(etDate(2026, 3, 8, 12, 0).toISOString(), '2026-03-08T16:00:00.000Z', 'the day clocks go forward');
  eq(etDate(2026, 11, 1, 12, 0).toISOString(), '2026-11-01T17:00:00.000Z', 'the day clocks go back');
});

test('the feed status is trusted only in the hours it can be right', () => {
  NOW = nyTime(2026, 11, 27, 13, 5);
  eq(mkt({status: 'POST_MKT'}), 'post', 'after the 1 PM early close');
  NOW = nyTime(2026, 11, 28, 10, 0);
  eq(mkt({status: 'POST_MKT'}), 'closed', 'a Saturday');
  NOW = nyTime(2026, 12, 1, 8, 0);
  eq(mkt({status: 'PRE_MKT'}), 'pre');
  NOW = nyTime(2026, 12, 1, 21, 0);
  eq(mkt({status: 'POST_MKT'}), 'closed', 'after 8 PM');
  eq(mkt({status: 'REG_MKT'}), 'open');
});

// One day of 1-minute bars from 9:30 AM to 7:59 PM: the regular session climbs from 152.55 to 156.33 at 3:59 PM.
function dayBars(y, mo, d){
  const out = [];
  for (let m = 570; m < 1200; m++){
    const c = m < 960 ? 152.55 + (m - 570) / 389 * (156.33 - 152.55) : 156.5 + Math.sin(m) / 10;
    out.push({t: nyTime(y, mo, d, Math.floor(m / 60), m % 60), c: Math.round(c * 100) / 100, v: 1000});
  }
  return out;
}

test('after the close the 1D chart ends at the official close and agrees with the header', () => {
  NOW = nyTime(2026, 12, 1, 20, 0); S.ext = false;
  const data = {range: '1D', intraday: true, bars: dayBars(2026, 12, 1)};
  const q = {price: 156.67, status: 'POST_MKT', time: '2026-12-01T19:58:00.000-0500', prevClose: 152.55, change: 4.12, changePct: 2.70};
  for (const iv of ['1m', '5m', '15m', '1h']){
    const prep = prepBars(data, q, iv), last = prep.bars[prep.bars.length - 1];
    eq(last.c, 156.67, iv + ' last close');
    eq(prep.edge, true, iv + ' ends at the quote');
    const mv = chartMove(data, q, prep, 0, prep.bars.length);
    eq([mv.change, mv.pct], [4.12, 2.70], iv + ' move');
  }
});

test('during the session the 1D chart ends at the live price', () => {
  NOW = nyTime(2026, 12, 1, 11, 0); S.ext = false;
  const bars = dayBars(2026, 12, 1).filter(b => b.t < NOW);
  const prep = prepBars({range: '1D', intraday: true, bars}, {price: 153.1, status: 'REG_MKT', time: '2026-12-01T11:00:00.000-0500', prevClose: 152.55}, '1m');
  eq(prep.bars[prep.bars.length - 1].c, 153.1);
});

// Five trading days of 5-minute bars ending Dec 1 (Thanksgiving week: the 26th closed, the 27th a half day).
function weekBars(){
  const out = []; let i = 0;
  for (const [mo, d] of [[11, 24], [11, 25], [11, 27], [11, 30], [12, 1]]){
    const end = session('2026-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0')).end;
    for (let m = 570; m < end; m += 5){ i++; out.push({t: nyTime(2026, mo, d, Math.floor(m / 60), m % 60), c: 140 + Math.sin(i / 7) * 3 + i / 40, v: 500}); }
  }
  return out;
}

test("a range's change is the same on every interval", () => {
  NOW = nyTime(2026, 12, 1, 20, 0); S.ext = false;
  const data = {range: '1W', intraday: true, bars: weekBars(), base: 139.2};
  const q = {price: 150, status: 'POST_MKT', time: '2026-12-01T19:00:00.000-0500', prevClose: 149};
  const moves = ['5m', '15m', '30m', '1h', '1d'].map(iv => { const p = prepBars(data, q, iv); return chartMove(data, q, p, 0, p.bars.length); });
  for (const mv of moves){ eq(mv.base, 139.2); near(mv.pct, (150 / 139.2 - 1) * 100, 1e-9); }
});

test('daily and weekly bars measure 6M from the same close', () => {
  const bars = [], warm = [], warmD = []; let t = Date.UTC(2026, 0, 2, 21), n = 0;
  while (bars.length < 230){
    const d = new Date(t), iso = d.toISOString().slice(0, 10), ymd8 = iso.replace(/-/g, '');
    if (session(iso).open){ n++; const c = 180 + Math.sin(n / 9) * 12 - n / 12;
      if (n <= 104){ warm.push(c); warmD.push(ymd8); } else bars.push({t, d: ymd8, o: c + 0.5, h: c + 1, l: c - 1, c, v: 1e6}); }
    t += 864e5;
  }
  const lastD = bars[bars.length - 1].d, q = {price: bars[bars.length - 1].c, status: 'POST_MKT', time: isoOf(lastD) + 'T19:00:00.000-0500'};
  NOW = Date.parse(isoOf(lastD) + 'T23:00:00Z');
  const data = {range: '6M', intraday: false, bars, warm, warmD, base: warm[warm.length - 1]};
  const daily = prepBars(data, q, '1d'), weekly = prepBars(data, q, '1w');
  const a = chartMove(data, q, daily, 0, daily.bars.length), b = chartMove(data, q, weekly, 0, weekly.bars.length);
  eq(a.base, data.base); eq(b.base, data.base); near(a.pct, b.pct, 1e-9);
});

test('a zoomed-in chart measures from the bar before the window', () => {
  const data = {range: '1M', intraday: false, bars: [{c: 10}, {c: 11}, {c: 12}, {c: 15}], base: 9};
  const prep = {bars: data.bars, edge: false};
  eq(chartMove(data, null, prep, 2, 2), {base: 11, change: 4, pct: (15 / 11 - 1) * 100});
  eq(chartMove(data, null, prep, 0, 4).base, 9, 'the whole range starts from the close before it');
  eq(rangeBase({bars: [{c: 5, o: 4}], warm: [3, 3.5]}, null), 3.5, 'older replies without base use the warm-up closes');
});
