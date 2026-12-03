# Pulse data API

What each `/api` reply from `server.py` holds, and which page code reads it. Use it when a field is added,
renamed or dropped on either side: the page and the server must agree on these names. The shared copy
(`make_share.py`) saves the same replies, so they apply there too. The personal app's own endpoints (`/api/state`,
`/api/alerts`, `/api/auth/*`, `/api/me`, `/api/broker/*`) are not described here.

Conventions:

- Times are milliseconds since 1970 (`t`, `time` in news, `asOf`, `serverTime`) unless noted.
- Trading days are `"YYYYMMDD"` strings (`d`) and calendar days `"YYYY-MM-DD"`.
- `age` is how many seconds old the data was when the server sent it. The page adds the time since it arrived
  (`_rx`, set by the page), so its own clock never has to agree with the server's.
- A failed lookup answers `{"error": "..."}` with status 400, 401, 404 or 502.

## Prices

### `GET /api/quotes?symbols=NVDA,TSLA`

`{quotes: [Quote], missing: [symbol], serverTime, feed: FeedHealth, baseAge}`

A `Quote` is `{symbol, name, exchange, type, price, change, changePct, prevClose, open, high, low, volume,
volumeText, pe, eps, mktCap, yrHi, yrLo, divYield, status, time, realTime, ext, earnings, dividend, src}`.

- `status`: `REG_MKT`, `PRE_MKT` or `POST_MKT`. The feed keeps saying `POST_MKT` overnight and on holidays;
  the page's `mkt(q)` only trusts it during the hours it can be right.
- `time`: the last trade, ISO with its Eastern offset (`2026-12-01T16:00:00.000-0500`). Its first ten characters
  are the quote's trading day (`quoteDay(q)`).
- `ext`: `{type, price, change, changePct, time}` for pre- or after-hours trading.
- `earnings`: `{date: "MM/DD/YYYY", when}`; `dividend`: `{exDate, amount}`.
- `src`: where the price came from, `{name, how, realTime, t, coverage, age}`.
- `volVsAvg` is read by the server's `insight()` (the 10-day volume ratio), not by the page.

### `GET /api/stream?symbols=...`

Server-Sent Events: each message is a `/api/quotes` reply. The page falls back to polling `/api/quotes` when the
stream fails, and backs off (1, 2, 4 … up to 10 minutes) instead of reopening it on every poll.

### `GET /api/check?symbol=NVDA`

A second, independent quote from Nasdaq: `{symbol, price, bid, ask, bidSize, askSize, time, realTime, status,
checkedAt, age}`. The page stores it in `S.xc[symbol]` with `_rx` (when it arrived). Paper market orders fill at
its ask or bid while `age + (now - _rx)` is under 30 seconds.

## Charts

### `GET /api/chart?symbol=NVDA&range=1D` (ranges `1D 1W 1M 6M 1Y 5Y`)

`{symbol, range, intraday, bars: [Bar], base?, warm?, warmD?, avgDays?}`

- `Bar`: `{t, c, v, o?, h?, l?, vw?, m50?, m200?}`, plus `d` on daily and weekly bars. 1D and 1W bars are
  intraday (`intraday: true`): 1-minute bars for 1D, 5-minute bars for 1W.
- `base`: the close before the range starts. Every range's change is measured from it, on every interval, in the
  main chart, the side-by-side charts, the tooltip and Compare (`rangeBase`, `chartMove` in index.html).
- `warm`, `warmD`: closes and their days from before the range, so indicators are settled at the left edge.
- `avgDays` (1W only): `[[first bar's t, 50-day average, 200-day average], ...]`, one per day. The page copies
  them onto that day's bars (`withAvg`), rather than the server repeating them on every 5-minute bar.

After the session the page pins the last regular-session bar to the quote's price (the official close), so the
1D chart and the header show the same move.

## Stock research

### `GET /api/insight?symbol=NVDA`

`{symbol, sectorEtf, relative, tech, volume, events, outlook, track}`

- `relative`: `[{symbol, name, kind, today, w1, m1, m3}]`, the stock and its peers, `kind: "self"` for itself.
- `tech`: `{price, sma50, sma200, rsi, vwap}`; `volume`: `{today, avg65, days, fraction, projected, pace, tenDay}`.
- `events`: `{implied: {expiry, days, strike, straddle, pct, coversEarnings}, estimates, target}`.
- `outlook`: `{read, score, max, cut, signals: [{name, vote, detail, weight}]}`. `read` is `Bullish`,
  `Neutral` or `Bearish`.
- `track`: the outlook's track record, `{today, loggedToday, sessionOpen, history: [{date, read, score, price,
  atClose}], days, symbol: {d1, d5}, all}`. Each read is logged at the session's real close, 1 PM on early-close
  days, and corrected to the official close once the daily bar is in.

### `GET /api/company?symbol=NVDA`

`{symbol, about: {description, url, sector, industry, region}, earnings: [{quarter, reported, eps, estimate,
surprisePct, reaction}], reactionBasis, financials: [{period, revenue, netIncome}], short: [{date, shares,
daysToCover}]}`. `reported` and `period` are `"M/D/YYYY"`. The financials source can trail the earnings list by
a quarter; the page labels the table "latest available" and says when it does.

### `GET /api/options?symbol=NVDA&expiry=2026-12-04&strikes=145,150`

`{symbol, price, expiries, expiry, asOf, age, status, rows: [{strike, call: Side, put: Side}], allStrikes,
stats, unusual}`

- `Side`: `{bid, ask, last, volume, openInterest}`. A side whose bid is above its ask is crossed (out of date,
  common after the close); the page flags it, and paper fills take the less favourable side of it.
- `asOf`, `age`: when Nasdaq gave these quotes. `status` is the stock's market status then.
- `strikes` adds those strikes to the 14 nearest the price (paper trading asks for the contracts it holds).
- `stats`: `{callVolume, putVolume, callOI, putOI, pcVolume, pcOI}`; `unusual`: `[{strike, right, volume, openInterest}]`.

### `GET /api/events?symbol=NVDA`

`{symbol, events: [{d, type, label}]}`: past earnings, ex-dividend dates and the next earnings date.

### `GET /api/profile?symbol=NVDA`

`{symbol, sector, industry, analysts: {buy, hold, sell, target, low, high, prevTarget, prevDate}}`

## News

### `GET /api/news?symbol=NVDA`

`{symbol, items: [Item], filings: [{form, title, link, time}], feeds: [{name, ok, count}]}`

`Item`: `{title, source, link, time, outlets?}`. `outlets` is how many different outlets carried the story when
the server merged copies of it; Home ranks top headlines by it and by publisher. Links are only put on the page
when they are http or https (`safeUrl`).

### `GET /api/premium?symbol=NVDA`

`{symbol, barrons: [Item], marketwatch: [Item]}`

### `GET /api/marketnews`

`{items: [Item], feeds: [{name, ok, count}]}`

## Markets

### `GET /api/market`

`{indexes, sectors, gainers, losers, active}`. Indexes and sectors are `[{symbol, name, price, change,
changePct}]`; the three mover lists are `[{symbol, name, price, changePct, volume, cap, sector, industry}]`.

### `GET /api/screener?sector=&mincap=&minchg=&maxchg=&minprice=&maxprice=&sort=`

`{sectors: [name], total, rows: [{symbol, name, price, changePct, cap, volume, sector}]}`, at most 50 rows.

### `GET /api/macro`

`{events: [{date: "YYYY-MM-DD", time, event, actual, consensus, previous}], missingDays}`. Dates are the day the
release happens (the Nasdaq calendar is asked for the next day, because it answers with the day before's events).

### `GET /api/search?q=nvidia`

`{results: [{symbol, name, exchange}]}`. In the shared copy, search reads `snap/symbols.json` and marks the
saved tickers.

## World

### `GET /api/world?part=<part>[&cat=<area>]`

World's data, built by `world.py` and drawn by `world.js`. Every reply has `asOf` and `age`. A reply that gathers
several sources lists the ones that did not answer in `failed: [name]`, and the page shows the rest; the page
itself writes `{failed: true}` for a request that failed outright, so `failed === true` and a list mean different
things. An unknown part or area answers 400. Replies are cached for the time shown.

| `part` | Cached | Reply |
| --- | --- | --- |
| `drivers` | 5 min | `{themes: [Theme], stories, feeds, answered}`: the last 24 hours of headlines from every feed, sorted into themes, busiest first |
| `prices` | 15 s | `{groups: [{id, name, rows: [Price]}], spreads: [{name, bp}], missing: [symbol]}` |
| `econ` | 30 min | `{indicators: [Figure], world: [{country, growth, growthYear, inflation, inflationYear}], failed}` |
| `odds` | 2 min | `{markets: [Market], failed}` |
| `news` | 2 min | with `cat`: `{cat, name, about, items: [Item], feeds: [{name, ok, count}], assets: [Move], cats: [{id, name, about}]}` |
| `calendar` | 30 min | `{fed: [{date, title, detail, link}], macro: [macro event], earnings: [{date, symbol, name, cap, when, eps, ests}], ipos: [{date, symbol, name, exchange, price, shares, value, status}], failed}` |
| `trends` | 10 min | `{lists: [{id, name, about, home, ok, rows: [{title, link, detail?, note?, symbol?, time?}]}]}` |
| `hazards` | 10 min | `{events: [{kind, title, place, detail, level, time, link, mag?, current}], failed}` |
| `sources` | none | `{feeds: [{name, cat, ok, count, checked}], data: [{name, group, what, home, ok, checked}], skipped: [{name, why}]}` |

- `Theme`: `{id, name, about, count, prev, share, items: [Item] (top 6), assets: [Move]}`. `count` and `prev` are
  stories in the last 24 hours and the 24 before; `share` is the percent of the day's stories.
- `Move`: `{symbol, name, changePct, bp?, open?}`. `bp` is a yield's change in basis points; `open` marks a fund the
  page can open as a stock.
- `Price`: `{symbol, name, unit, price, change, changePct, time, status, bp?, open?}`, from CNBC. Group ids:
  `futures world yields energy metals farm fx crypto funds`.
- `Figure`: `{group, name, value, shown, prev, prevShown, period, prevPeriod, source, link, about, note}`. `shown`
  is the value as text; `note` says when a figure is older than the newest month (a month with nothing to compare).
- `Market`: `{venue: "Kalshi" | "Polymarket", group, title, when, link, volume24h, ends, outcomes: [{name, chance,
  move}]}`. `chance` is 0 to 100 and `move` the change in points over a day. Kalshi `volume24h` counts contracts,
  Polymarket's dollars. Kalshi's "above" contracts are turned into ranges that add up to 100, the likeliest three
  shown.
- `level` in hazards is `green yellow orange red`. Areas (`cat`): `world defense politics policy economy tech
  media consumer autos energy finance health industrials materials realestate crypto`.

## The shared copy's files

`make_share.py --split` writes `share/Pulse.html` with `window.PULSE_SNAPSHOT = {savedAt, split: 2, quotes,
data, reads, spark, dir, world}` and, in `share/snap/`:

| File | Holds | Loaded when |
| --- | --- | --- |
| `<T>.json` | insight, events, news, profile, premium | the stock opens |
| `<T>.<range>.json` | one chart range | that range is drawn, in the main or a side-by-side chart |
| `<T>.more.json` | company, options | Research or Trade opens |
| `symbols.json` | every US-listed symbol, `[symbol, name, exchange]` | the first search |
| `world.json` | every World part, as `world:<part>`, and each area's news, as `world:news:<area>` (40 headlines each) | World opens |

Each data file is `{data: {"<kind>:<symbol>[:<range>]": reply}}` (World's: `{data: {"world:<part>[:<area>]": reply}}`). The writer refuses to save any data kind not
in this list, and any field named like personal data (cost, position, alert, key, token, account and the like).
