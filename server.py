#!/usr/bin/env python3
"""Pulse local server.

Serves index.html and proxies live market data (quotes, charts, symbol search,
news, analyst ratings, options, estimates, macro calendar) so the page shows
real numbers. It also keeps a daily log of each stock's outlook read in
outlook_log.json and scores it against what the price did next.
Uses only the Python standard library:  python3 server.py
"""
import datetime as dt
import json
import os
import re
import threading
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import gzip
import subprocess
import broker
import recurring
import accounts
import feed
import world
import html as htmllib
from xml.etree import ElementTree as ET
from zoneinfo import ZoneInfo

NYZ = ZoneInfo("America/New_York")
# NYSE full-day holidays and 1:00 PM ET early closes, worked out from the exchange's standing rules for any year
# (nyse.com/markets/hours-calendars), so recurring plans don't run past the end of a hand-typed list.
# One-off closures the rules can't predict (a national day of mourning, say) go in EXTRA_CLOSED.
EXTRA_CLOSED = set()


def easter(y):
    """Easter Sunday (Gregorian), by the anonymous Gregorian algorithm."""
    a, b, c = y % 19, y // 100, y % 100
    d, e = b // 4, b % 4
    g = (8 * b + 13) // 25
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 19 * l) // 433
    month = (h + l - 7 * m + 90) // 25
    return dt.date(y, month, (h + l - 7 * m + 33 * month + 19) % 32)


def nth_weekday(y, month, weekday, n):
    """The nth weekday (Monday 0) of a month; n = -1 is the last."""
    if n > 0:
        d = dt.date(y, month, 1)
        return d + dt.timedelta(days=(weekday - d.weekday()) % 7 + 7 * (n - 1))
    d = dt.date(y + (month == 12), month % 12 + 1, 1) - dt.timedelta(days=1)
    return d - dt.timedelta(days=(d.weekday() - weekday) % 7)


def observed(d):
    """A fixed-date holiday on a Saturday is taken the Friday before, on a Sunday the Monday after."""
    return d - dt.timedelta(days=1) if d.weekday() == 5 else d + dt.timedelta(days=1) if d.weekday() == 6 else d


_cal = {}


def nyse_year(y):
    """(full-day holidays {iso: name}, early-close days {iso}) for one year."""
    if y not in _cal:
        h = {}
        ny = dt.date(y, 1, 1)
        if ny.weekday() != 5:                       # New Year's on a Saturday is not made up on the Friday before
            h[observed(ny)] = "New Year's Day"
        h[nth_weekday(y, 1, 0, 3)] = "Martin Luther King Jr. Day"
        h[nth_weekday(y, 2, 0, 3)] = "Washington's Birthday"
        h[easter(y) - dt.timedelta(days=2)] = "Good Friday"
        h[nth_weekday(y, 5, 0, -1)] = "Memorial Day"
        if y >= 2022:
            h[observed(dt.date(y, 6, 19))] = "Juneteenth"
        h[observed(dt.date(y, 7, 4))] = "Independence Day"
        h[nth_weekday(y, 9, 0, 1)] = "Labor Day"
        thanks = nth_weekday(y, 11, 3, 4)
        h[thanks] = "Thanksgiving"
        h[observed(dt.date(y, 12, 25))] = "Christmas"
        early = {thanks + dt.timedelta(days=1)}
        for d in (dt.date(y, 7, 3), dt.date(y, 12, 24)):     # the day before July 4 and Christmas, when it's a normal weekday
            if d.weekday() < 4 and d not in h:
                early.add(d)
        _cal[y] = ({d.isoformat(): n for d, n in h.items() if d.year == y}, {d.isoformat() for d in early})
    return _cal[y]


def is_holiday(iso):
    return iso in EXTRA_CLOSED or iso in nyse_year(int(iso[:4]))[0]


def is_early_close(iso):
    return iso in nyse_year(int(iso[:4]))[1]


def ny_now():
    return dt.datetime.now(NYZ)


def trading_day(d):
    """True for a weekday the NYSE is open (d is a date)."""
    return d.weekday() < 5 and not is_holiday(d.isoformat())


def et_ms(s):
    """A feed time such as 2026-11-18T13:08:39.748-0500, or a bare date (that day's 4 PM ET close), as epoch ms."""
    s = (s or "").strip()
    m = re.match(r"(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)(\.\d+)?([+-]\d\d):?(\d\d)$", s)
    if m:
        return int(dt.datetime.fromisoformat("%sT%s%s:%s" % (m.group(1), m.group(2), m.group(4), m.group(5))).timestamp() * 1000)
    m = re.match(r"(\d{4})-(\d\d)-(\d\d)", s)
    if m:
        d = dt.datetime(int(m.group(1)), int(m.group(2)), int(m.group(3)), 16, tzinfo=NYZ)
        return int(d.timestamp() * 1000)
    return None

PORT = int(os.environ.get("PORT", "8765"))
# The public, multi-user website: PULSE_PUBLIC=1. Personal mode (the default) is the single-user app on this Mac.
PUBLIC = os.environ.get("PULSE_PUBLIC") == "1"
HOST = os.environ.get("PULSE_HOST") or "127.0.0.1"
TRUST_PROXY = os.environ.get("PULSE_TRUST_PROXY") == "1"      # behind a hosting provider's proxy, read the real client address
ROOT = os.path.dirname(os.path.abspath(__file__))
LOG_PATH = os.environ.get("PULSE_OUTLOOK_LOG") or os.path.join(ROOT, "outlook_log.json")
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0 Safari/537.36")
SYM_RE = re.compile(r"^[A-Z0-9.\-]{1,12}$")
# The shared copy's data files (make_share.py --split): <T>.json, <T>.<range>.json, <T>.more.json and symbols.json.
SNAP_FILE_RE = re.compile(r"^([A-Z0-9][A-Z0-9.\-]{0,15}(\.more)?|symbols|world)$")
NASDAQ = "https://api.nasdaq.com/api/"

_cache = {}
_lock = threading.Lock()
_log_lock = threading.Lock()
_nasdaq_gate = threading.BoundedSemaphore(3)
_google_gate = threading.BoundedSemaphore(2)       # Google News answers "too many requests" to bursts
GOOGLE_NEWS = "https://news.google.com/"
_pool = ThreadPoolExecutor(max_workers=12)
_news_pool = ThreadPoolExecutor(max_workers=10)     # feeds only, so they never wait behind other work
_bg = ThreadPoolExecutor(max_workers=6)             # background refreshes of cached prices (see fetch's stale)
_last_hit = [time.time()]                           # when a page last asked for data
SEC_UA = "Pulse personal research app admin@pulse.invalid"   # SEC asks automated clients to identify themselves


_inflight = {}          # url -> Event while one thread fetches it; other threads wait for that same answer
QUOTE_STALE = 30        # seconds: the page's prices may be this old while a fresh CNBC answer is on its way


def read_within(r, seconds):
    """Read a whole response, but give up after `seconds` in total. The socket timeout only limits each
    single read, so a source that trickles a few bytes at a time could otherwise hold the request, and
    everyone waiting for it, indefinitely."""
    end, parts = time.time() + seconds, []
    read = getattr(r, "read1", None) or r.read
    while True:
        if time.time() > end:
            raise TimeoutError("the response took longer than %d seconds" % seconds)
        b = read(65536)
        if not b:
            return b"".join(parts)
        parts.append(b)


def cache_age(url):
    """Seconds since this URL last answered successfully, or None if it never has. fetch() may hand back an
    older answer when the source fails, so callers use this to show (and act on) how old the data really is."""
    with _lock:
        hit = _cache.get(url)
    return max(0.0, time.time() - hit[0]) if hit else None


def fetch(url, ttl, timeout=10, ua=None, stale=0):
    """GET a URL with a small in-memory cache; serve the last good answer if the source fails.
    Requests for the same URL that arrive together share one upstream fetch instead of each sending their own.
    With stale (seconds), an answer older than ttl but younger than stale is handed back at once while a fresh one
    is fetched in the background, so a slow source never holds up the caller: the live price stream uses this,
    since CNBC can take several seconds to answer. cache_age() still reports the true age of what was handed back."""
    now = time.time()
    with _lock:
        hit = _cache.get(url)
        if hit and now - hit[0] < ttl:
            return hit[1]
        if hit and stale and now - hit[0] < stale:
            if url not in _inflight:
                ev = _inflight[url] = threading.Event()
                _bg.submit(_upstream, url, timeout, ua, ev, None)
            return hit[1]
        ev = _inflight.get(url)
        lead = ev is None
        if lead:
            ev = _inflight[url] = threading.Event()
    if not lead:                                 # another thread is already fetching this URL: wait for its answer
        ev.wait(timeout + 5)
        with _lock:
            got = _cache.get(url)
        if got:
            return got[1]
        raise ConnectionError("no answer from %s" % urllib.parse.urlparse(url).netloc)
    return _upstream(url, timeout, ua, ev, hit)


def _upstream(url, timeout, ua, ev, hit):
    """Fetch url from its source into the cache, then wake anyone waiting for it. On failure, hand back hit
    (the last good answer) if there is one."""
    try:
        req = urllib.request.Request(url, headers={
            "User-Agent": ua or UA, "Accept": "application/json, application/rss+xml, application/xml, text/xml, */*"})
        try:
            limit = max(2 * timeout, 20)               # whole-response deadline, on top of the per-read timeout
            gate = _nasdaq_gate if url.startswith(NASDAQ) else _google_gate if url.startswith(GOOGLE_NEWS) else None
            if gate:                                 # these sources drop or refuse requests that arrive in a burst
                with gate:
                    with urllib.request.urlopen(req, timeout=timeout) as r:
                        body = read_within(r, limit)
            else:
                with urllib.request.urlopen(req, timeout=timeout) as r:
                    body = read_within(r, limit)
        except Exception:
            if hit:
                return hit[1]
            raise
        with _lock:
            _cache[url] = (time.time(), body)    # the time the source answered: cache_age() counts from here
            if len(_cache) > 2500:
                for k in sorted(_cache, key=lambda k: _cache[k][0])[:600]:
                    _cache.pop(k, None)
        return body
    finally:
        with _lock:
            _inflight.pop(url, None)
        ev.set()


def num(s):
    if s is None:
        return None
    try:
        return float(re.sub(r"[,%+$]", "", str(s)))
    except ValueError:
        return None


def clean_symbols(raw):
    out = []
    for s in raw.upper().split(","):
        s = s.strip()
        if SYM_RE.match(s) and s not in out:
            out.append(s)
    return out[:40]


def attempt(fn, *a):
    try:
        return fn(*a)
    except Exception:
        return None


# ----------------------------------------------------------------- practice (paper) account

# The practice account lives here, in one file on this Mac, so every window and browser that opens Pulse trades the
# same account. Pages still do the trading; each save names the version it was based on, and a page whose copy is
# out of date gets the latest instead of overwriting it (two windows can no longer undo each other's fills, or fill
# the same order twice). The price stream carries the version number, so every open window updates within a second.
PAPER_PATH = os.path.join(ROOT, "paper.json")
PAPER_MAX = 4_000_000                   # bytes: far above a full account (hundreds of trades, notes and the value curve)
_paper = {"rev": None, "account": None}
_paper_lock = threading.Lock()
_paper_cv = threading.Condition()       # wakes the price streams when the account changes


def paper_get():
    """{"rev": version, "account": the account, or None before any page has saved one}."""
    with _paper_lock:
        if _paper["rev"] is None:
            try:
                with open(PAPER_PATH, encoding="utf-8") as f:
                    d = json.load(f)
                acct = d.get("account")
                _paper["rev"], _paper["account"] = int(d.get("rev") or 0), acct if isinstance(acct, dict) else None
            except (OSError, ValueError, TypeError, AttributeError):
                _paper["rev"], _paper["account"] = 0, None
        return {"rev": _paper["rev"], "account": _paper["account"]}


def paper_save(raw):
    """Save a page's practice account if it was based on the latest version. Returns (HTTP status, reply)."""
    acct, base = raw.get("account"), raw.get("base")
    if (not isinstance(acct, dict) or not isinstance(base, int) or isinstance(base, bool)
            or not isinstance(acct.get("cash"), (int, float)) or not isinstance(acct.get("pos"), dict)):
        return 400, {"error": "That is not a practice account."}
    paper_get()
    with _paper_lock:
        if base != _paper["rev"]:
            return 409, {"rev": _paper["rev"], "account": _paper["account"]}
        rev = _paper["rev"] + 1
        tmp = PAPER_PATH + ".tmp"
        try:
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump({"rev": rev, "saved": int(time.time()), "account": acct}, f, separators=(",", ":"))
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp, PAPER_PATH)                # all or nothing, even if the Mac loses power mid-save
        except (OSError, ValueError, TypeError) as e:  # a full disk, or numbers JSON can't hold: the page tries again
            return 500, {"error": "Could not save the practice account: %s" % e}
        _paper["rev"], _paper["account"] = rev, acct
    with _paper_cv:
        _paper_cv.notify_all()
    return 200, {"rev": rev}


# ----------------------------------------------------------------- quotes

def quotes(symbols, ttl=1.5, stale=0):
    """Quotes for the symbols from CNBC, with a newer Alpaca stream trade laid over each when there is one.
    stale: see fetch(); the price stream and the page's own polling pass it so they never wait on CNBC."""
    url = ("https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol"
           "?symbols=" + urllib.parse.quote("|".join(symbols)) +
           "&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1")
    data = json.loads(fetch(url, ttl, stale=stale))
    rows = data.get("FormattedQuoteResult", {}).get("FormattedQuote", [])
    if isinstance(rows, dict):
        rows = [rows]
    out, seen = [], set()
    for q in rows:
        price = num(q.get("last"))
        if q.get("code") not in (0, "0") or price is None:
            continue
        ext = q.get("ExtendedMktQuote") or {}
        ev = q.get("EventData") or {}
        seen.add(q.get("symbol"))
        out.append({
            "symbol": q.get("symbol"),
            "name": q.get("name"),
            "exchange": q.get("exchange"),
            "type": q.get("type"),
            "currency": q.get("currencyCode") or "USD",
            "price": price,
            "change": num(q.get("change")),
            "changePct": num(q.get("change_pct")),
            "prevClose": num(q.get("previous_day_closing")),
            "open": num(q.get("open")),
            "high": num(q.get("high")),
            "low": num(q.get("low")),
            "volume": num(q.get("volume")),
            "volumeText": q.get("volume_alt"),
            "volVsAvg": num(q.get("pcttendayvol")),        # read by insight() as the 10-day volume ratio
            "pe": num(q.get("pe")),
            "eps": num(q.get("eps")),
            "mktCap": q.get("mktcapView"),
            "yrHi": num(q.get("yrhiprice")),
            "yrLo": num(q.get("yrloprice")),
            "divYield": q.get("dividendyield"),
            "status": q.get("curmktstatus"),
            "time": q.get("last_time"),
            "realTime": q.get("realTime") == "true",
            "ext": {
                "type": ext.get("type"),
                "price": num(ext.get("last")),
                "change": num(ext.get("change")),
                "changePct": num(ext.get("change_pct")),
                "time": ext.get("last_time"),
            } if num(ext.get("last")) is not None else None,
            "earnings": {"date": ev.get("next_earnings_date"),
                         "when": ev.get("announce_time")} if ev.get("next_earnings_date") else None,
            "dividend": {"exDate": ev.get("div_ex_date"),
                         "amount": num(ev.get("div_amount"))} if ev.get("div_ex_date") else None,
        })
    overlay(out)
    age = round(cache_age(url) or 0.0, 1)        # seconds since CNBC last answered for these symbols
    for q in out:
        if q["src"]["how"] != "streamed":
            q["src"]["age"] = age
    return {"quotes": out, "missing": [s for s in symbols if s not in seen],
            "serverTime": int(time.time() * 1000), "feed": feed_health(), "baseAge": age}


def iso_et(ms):
    return dt.datetime.fromtimestamp(ms / 1000, NYZ).isoformat(timespec="milliseconds")


def feed_health():
    h = feed.market.health()
    return dict(h, streaming=h["state"] == "live", fallback="CNBC (polled every few seconds)")


def overlay(rows):
    """Label every quote with where it came from, and use a newer Alpaca stream trade when one is available.
    CNBC stays the base (name, previous close, ranges, statistics); the stream only replaces the last price."""
    h = feed.market.health()
    now = time.time() * 1000
    for q in rows:
        t = et_ms(q.get("time")) if "T" in (q.get("time") or "") else None
        q["src"] = {"name": "CNBC", "how": "polled", "realTime": q.get("realTime"), "t": t,
                    "coverage": "Consolidated US price" if q.get("realTime") else "Delayed price"}
        tr, qu = (None, None) if PUBLIC else feed.market.latest(q["symbol"])
        if qu and qu.get("bp") and qu.get("ap") and qu.get("t") and now - qu["t"] < 120000:
            q["bid"], q["ask"], q["bidSize"], q["askSize"] = qu["bp"], qu["ap"], qu.get("bs"), qu.get("as")
            q["quoteSrc"], q["quoteT"] = h["name"], qu["t"]
        if not tr or not tr.get("p"):
            continue
        st, p = q.get("status"), tr["p"]
        if st == "REG_MKT" and tr["t"] > (t or 0):
            q["price"], q["time"] = p, iso_et(tr["t"])
            if q.get("prevClose"):
                q["change"] = round(p - q["prevClose"], 4)
                q["changePct"] = round((p / q["prevClose"] - 1) * 100, 4)
            if q.get("high") is not None and p > q["high"]:
                q["high"] = p
            if q.get("low") is not None and p < q["low"]:
                q["low"] = p
            q["src"] = {"name": h["name"], "how": "streamed", "realTime": True, "t": tr["t"], "coverage": h["coverage"], "venue": tr.get("x")}
        elif st in ("PRE_MKT", "POST_MKT") and q.get("ext"):
            x = q["ext"]
            xt = et_ms(x.get("time")) if "T" in (x.get("time") or "") else None
            if tr["t"] > (xt or 0):
                x["price"], x["time"] = p, iso_et(tr["t"])
                if q.get("price"):
                    x["change"] = round(p - q["price"], 4)
                    x["changePct"] = round((p / q["price"] - 1) * 100, 4)
                x["src"] = h["name"]


def qdate(q):
    """Trading date of a quote as YYYYMMDD (exchange time)."""
    return (q.get("time") or "")[:10].replace("-", "")


# ----------------------------------------------------------------- price history

def series(symbol, name, ttl):
    url = "https://ts-api.cnbc.com/harmony/app/charts/%s.json?symbol=%s" % (
        name, urllib.parse.quote(symbol))
    raw = (json.loads(fetch(url, ttl)).get("barData") or {}).get("priceBars") or []
    bars = []
    for b in raw:
        c, t = num(b.get("close")), b.get("tradeTimeinMills")
        if c is None or not t:
            continue
        tt = str(b.get("tradeTime", ""))
        bars.append({"t": int(t), "d": tt[:8], "hm": tt[8:12], "o": num(b.get("open")),
                     "h": num(b.get("high")), "l": num(b.get("low")), "c": c,
                     "v": b.get("volume") or 0})
    bars.sort(key=lambda b: b["t"])
    return bars


def daily(symbol, q=None):
    """About two years of daily bars; today's live quote is appended as the last bar."""
    bars = series(symbol, "1Y", 300)
    if q and bars and qdate(q) > bars[-1]["d"]:
        # The feed's time carries its Eastern offset; reading it as this computer's local time put the bar hours off.
        t = et_ms(q.get("time")) or int(time.time() * 1000)
        bars.append({"t": t, "d": qdate(q), "hm": "", "o": q.get("open"), "h": q.get("high"),
                     "l": q.get("low"), "c": q["price"], "v": q.get("volume") or 0, "live": True})
    return bars


def sma(vals, n):
    out, run = [None] * len(vals), 0.0
    for i, v in enumerate(vals):
        run += v
        if i >= n:
            run -= vals[i - n]
        if i >= n - 1:
            out[i] = run / n
    return out


def rsi(closes, n=14):
    if len(closes) <= n:
        return None
    gain = loss = 0.0
    for i in range(1, n + 1):
        d = closes[i] - closes[i - 1]
        gain += max(d, 0)
        loss += max(-d, 0)
    gain, loss = gain / n, loss / n
    for i in range(n + 1, len(closes)):
        d = closes[i] - closes[i - 1]
        gain = (gain * (n - 1) + max(d, 0)) / n
        loss = (loss * (n - 1) + max(-d, 0)) / n
    return 100.0 if loss == 0 else 100 - 100 / (1 + gain / loss)


def with_vwap(bars):
    """Session VWAP from the regular-hours bars (9:30-16:00 ET)."""
    pv = vol = 0.0
    for b in bars:
        if "0930" <= b["hm"] < "1600" and b["v"]:
            tp = ((b["h"] or b["c"]) + (b["l"] or b["c"]) + b["c"]) / 3
            pv += tp * b["v"]
            vol += b["v"]
            b["vw"] = round(pv / vol, 4)
    return bars


RANGES = {"1D": None, "1W": None, "1M": 31, "6M": 183, "1Y": 366, "5Y": 1830}
WARM = 200         # bars before the range, so EMA, Bollinger, RSI and MACD are already settled at its left edge,
                   # also when the page combines them into weekly or monthly bars (warmD dates each one for that)


def session_bars(bars):
    """Drop intraday bars outside 4:00 AM to 8:00 PM ET or on days the market is closed (stray prints)."""
    out = []
    for b in bars:
        try:
            day = dt.date(int(b["d"][:4]), int(b["d"][4:6]), int(b["d"][6:8]))
        except (ValueError, KeyError):
            continue
        if trading_day(day) and "0400" <= (b.get("hm") or "") < "2000":
            out.append(b)
    return out


def prior_close(dl, day):
    """The close of the last daily bar before `day` (YYYYMMDD), or None."""
    before = [b["c"] for b in dl if b["d"] < day and not b.get("live")]
    return before[-1] if before else None


def chart(symbol, rng):
    # "base" is the close before the range starts: the page measures the range's change from it, so
    # the change is the same whatever interval the bars are combined into.
    warm, warm_d, base, avg_days = [], [], None, []
    if rng == "1D":
        bars = session_bars(series(symbol, "1D", 20))
        if bars:
            last = bars[-1]["d"]
            bars = with_vwap([b for b in bars if b["d"] == last])
            base = prior_close(attempt(daily, symbol) or [], last)
    elif rng == "1W":
        bars = session_bars(series(symbol, "5D", 60))
        keep = sorted({b["d"] for b in bars})[-5:]
        bars = [b for b in bars if b["d"] in keep]
        # each day's 50/200-day averages, sent once per day as [first bar's time, 50-day, 200-day];
        # the page carries them onto that day's intraday bars
        dl = attempt(daily, symbol) or []
        closes = [b["c"] for b in dl]
        avg = {b["d"]: (a, c) for b, a, c in zip(dl, sma(closes, 50), sma(closes, 200))}
        last, seen = (None, None), set()
        for b in bars:
            last = avg.get(b["d"], last)
            if b["d"] not in seen:
                seen.add(b["d"])
                avg_days.append([b["t"]] + [round(v, 4) if v is not None else None for v in last])
        if keep:
            base = prior_close(dl, keep[0])
    elif rng == "5Y":
        bars = series(symbol, "5Y", 3600)          # weekly bars
        if bars:
            cutoff = bars[-1]["t"] - RANGES[rng] * 86400000
            pre = [b for b in bars if b["t"] < cutoff][-WARM:]
            warm, warm_d = [b["c"] for b in pre], [b["d"] for b in pre]
            bars = [b for b in bars if b["t"] >= cutoff]
    else:
        q = attempt(lambda: quotes([symbol])["quotes"][0])
        bars = daily(symbol, q)
        closes = [b["c"] for b in bars]
        for b, a, c in zip(bars, sma(closes, 50), sma(closes, 200)):
            if a is not None:
                b["m50"] = round(a, 4)
            if c is not None:
                b["m200"] = round(c, 4)
        if bars:
            cutoff = bars[-1]["t"] - RANGES[rng] * 86400000
            pre = [b for b in bars if b["t"] < cutoff][-WARM:]
            warm, warm_d = [b["c"] for b in pre], [b["d"] for b in pre]
            bars = [b for b in bars if b["t"] >= cutoff]
    intraday = rng in ("1D", "1W")
    keep = ("t", "c", "v", "o", "h", "l", "vw", "m50", "m200") + (() if intraday else ("d",))
    out = {"symbol": symbol, "range": rng, "intraday": intraday,
           "bars": [{k: b[k] for k in keep if b.get(k) is not None} for b in bars]}
    if warm:
        out["warm"] = warm
        out["warmD"] = warm_d
        base = warm[-1]
    if base is not None:
        out["base"] = base
    if avg_days:
        out["avgDays"] = avg_days
    return out


def event_dates(symbol):
    """Past earnings reports, ex-dividend dates and the next earnings date, as YYYYMMDD."""
    s, out = urllib.parse.quote(symbol), []

    def ymd(text):
        m = re.match(r"(\d{1,2})/(\d{1,2})/(\d{4})$", text or "")
        return "%s%02d%02d" % (m.group(3), int(m.group(1)), int(m.group(2))) if m else None
    try:
        d = json.loads(fetch(NASDAQ + "company/%s/earnings-surprise" % s, 21600, 8)).get("data") or {}
        for r in (d.get("earningsSurpriseTable") or {}).get("rows") or []:
            if ymd(r.get("dateReported")):
                out.append({"d": ymd(r["dateReported"]), "type": "E",
                            "label": "Earnings: $%s a share vs $%s expected" % (
                                r.get("eps"), r.get("consensusForecast"))})
    except Exception:
        pass
    try:
        d = json.loads(fetch(NASDAQ + "quote/%s/dividends?assetclass=stocks" % s, 21600, 8)).get("data") or {}
        for r in ((d.get("dividends") or {}).get("rows") or [])[:24]:
            if ymd(r.get("exOrEffDate")):
                out.append({"d": ymd(r["exOrEffDate"]), "type": "D",
                            "label": "Ex-dividend %s" % (r.get("amount") or "")})
    except Exception:
        pass
    q = attempt(lambda: quotes([symbol])["quotes"][0]) or {}
    nxt = ymd((q.get("earnings") or {}).get("date"))
    if nxt and not any(e["d"] == nxt for e in out):
        out.append({"d": nxt, "type": "E", "label": "Earnings report"})
    return sorted(out, key=lambda e: e["d"])


# ----------------------------------------------------------------- search / news

def search(q):
    url = ("https://symlookup.cnbc.com/symlookup.do?prefix=" + urllib.parse.quote(q) +
           "&partnerid=20064&pgok=1&pgsize=20&output=json")
    rows = json.loads(fetch(url, 3600))
    out = []
    for r in rows:
        sym = r.get("symbolName")
        if not sym or r.get("countryCode") != "US" or not SYM_RE.match(sym):
            continue
        if r.get("issueType") not in ("STOCK", "ETF", "FUND", "INDEX"):
            continue
        out.append({"symbol": sym, "name": r.get("companyName"),
                    "exchange": r.get("exchangeName"), "type": r.get("issueType")})
        if len(out) >= 8:
            break
    return {"results": out}


def headlines(query, limit):
    url = ("https://news.google.com/rss/search?q=" +
           urllib.parse.quote(query) + "&hl=en-US&gl=US&ceid=US:en")
    root = ET.fromstring(fetch(url, 300))
    items = []
    for it in root.iter("item"):
        title = (it.findtext("title") or "").strip()
        src = (it.findtext("source") or "").strip()
        link = (it.findtext("link") or "").strip()
        if src and title.endswith(" - " + src):
            title = title[: -len(src) - 3]
        try:
            ts = int(parsedate_to_datetime(it.findtext("pubDate")).timestamp() * 1000)
        except Exception:
            ts = None
        if title and link.startswith("https://"):
            items.append({"title": title, "source": src, "link": link, "time": ts})
        if len(items) >= max(limit, 12) + 10:
            break
    items.sort(key=lambda i: i["time"] or 0, reverse=True)
    return items[:limit]


DOMAIN_NAMES = {
    "stocktwits.com": "Stocktwits", "finance.yahoo.com": "Yahoo Finance", "yahoo.com": "Yahoo", "reuters.com": "Reuters",
    "bloomberg.com": "Bloomberg", "cnbc.com": "CNBC", "marketwatch.com": "MarketWatch", "barrons.com": "Barron's",
    "wsj.com": "The Wall Street Journal", "fool.com": "The Motley Fool", "investopedia.com": "Investopedia",
    "benzinga.com": "Benzinga", "seekingalpha.com": "Seeking Alpha", "nasdaq.com": "Nasdaq",
    "investors.com": "Investor's Business Daily", "forbes.com": "Forbes", "businessinsider.com": "Business Insider",
    "ft.com": "Financial Times", "nytimes.com": "The New York Times", "theverge.com": "The Verge",
    "techcrunch.com": "TechCrunch", "zacks.com": "Zacks", "tipranks.com": "TipRanks", "msn.com": "MSN",
    "fortune.com": "Fortune", "axios.com": "Axios", "apnews.com": "AP News", "cnn.com": "CNN",
    "foxbusiness.com": "Fox Business", "thestreet.com": "TheStreet", "morningstar.com": "Morningstar",
    "investing.com": "Investing.com", "247wallst.com": "24/7 Wall St.", "insidermonkey.com": "Insider Monkey",
    "gurufocus.com": "GuruFocus", "marketbeat.com": "MarketBeat", "bbc.co.uk": "BBC", "bbc.com": "BBC",
    "theguardian.com": "The Guardian", "prnewswire.com": "PR Newswire", "globenewswire.com": "GlobeNewswire",
    "businesswire.com": "Business Wire", "federalreserve.gov": "Federal Reserve", "sec.gov": "SEC",
    "washingtonpost.com": "The Washington Post", "economist.com": "The Economist", "wired.com": "Wired",
    "tomshardware.com": "Tom's Hardware", "electrek.co": "Electrek", "teslarati.com": "Teslarati",
    "9to5mac.com": "9to5Mac", "macrumors.com": "MacRumors", "investorplace.com": "InvestorPlace",
    "kiplinger.com": "Kiplinger", "barchart.com": "Barchart", "fxstreet.com": "FXStreet", "proactiveinvestors.com": "Proactive",
}


def domain_name(link):
    host = (urllib.parse.urlparse(link).hostname or "").lower()
    host = host[4:] if host.startswith("www.") else host
    parts = host.split(".")
    for i in range(len(parts) - 1):
        if ".".join(parts[i:]) in DOMAIN_NAMES:
            return DOMAIN_NAMES[".".join(parts[i:])]
    return ".".join(parts[-2:]) if len(parts) >= 2 else host


def clean_text(t):
    t = htmllib.unescape(htmllib.unescape(t or ""))
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", t)).strip()


def parse_time(t):
    t = (t or "").strip()
    if not t:
        return None
    try:
        return int(parsedate_to_datetime(t).timestamp() * 1000)
    except Exception:
        pass
    try:
        d = dt.datetime.fromisoformat(t.replace("Z", "+00:00"))
        if d.tzinfo is None:
            d = d.replace(tzinfo=dt.timezone.utc)
        return int(d.timestamp() * 1000)
    except Exception:
        return None


def parse_feed(body, source=None, limit=60):
    """Items from an RSS or Atom feed: title, publisher, link and time."""
    try:
        root = ET.fromstring(body)
    except ET.ParseError:
        body = re.sub(rb"&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)", b"&amp;", body)
        root = ET.fromstring(body)
    local = lambda e: e.tag.rsplit("}", 1)[-1]
    out = []
    for el in root.iter():
        if local(el) not in ("item", "entry"):
            continue
        kids = {}
        for c in el:
            kids.setdefault(local(c), c)
        title = clean_text(kids["title"].text if "title" in kids else "")
        link = ""
        if "link" in kids:
            link = (kids["link"].text or "").strip() or kids["link"].get("href", "")
        if "bing.com/news/apiclick" in link:                     # Bing wraps the real address
            link = (urllib.parse.parse_qs(urllib.parse.urlparse(link).query).get("url") or [link])[0]
        ts = None
        for k in ("pubDate", "published", "updated", "date"):
            if k in kids and ts is None:
                ts = parse_time(kids[k].text)
        pub = clean_text(kids["source"].text) if "source" in kids and kids["source"].text else ""
        if not pub:
            pub = source or domain_name(link)
        if pub and title.endswith(" - " + pub):
            title = title[: -len(pub) - 3]
        if title and link.startswith(("https://", "http://")):
            out.append({"title": title, "source": pub, "link": link.replace("http://", "https://", 1), "time": ts})
        if len(out) >= limit:
            break
    return out


def feed_items(url, source=None, ttl=300, ua=None, limit=60):
    return parse_feed(fetch(url, ttl, 12, ua), source, limit)


def short_name(name):
    name = re.sub(r"\s*\b(Corporation|Corp\.?|Incorporated|Inc\.?|Company|Co\.|Ltd\.?|Limited|plc|PLC|Holdings?|Group|N\.V\.|S\.A\.|L\.P\.|Class [A-Z]|Common Stock|Ordinary Shares?)\b.*$", "", name or "")
    return name.strip(" ,.&")


_sec = {"t": 0, "map": {}}
FORM_NAMES = {
    "8-K": "Current report: a significant company event", "10-Q": "Quarterly report", "10-K": "Annual report",
    "4": "Insider trade by an officer, director or large holder", "3": "New insider's initial holdings",
    "5": "Annual insider trade summary", "144": "Notice of a planned insider share sale",
    "13F-HR": "Quarterly holdings report of an investment manager", "SC 13G": "Stake of more than 5% (passive)",
    "SC 13D": "Stake of more than 5% (active)", "SC 13G/A": "Amended passive 5%+ stake", "SC 13D/A": "Amended active 5%+ stake",
    "DEF 14A": "Proxy statement for the shareholder meeting", "S-1": "Registration to sell new shares",
    "S-3": "Shelf registration to sell securities", "S-8": "Shares registered for employee plans",
    "6-K": "Current report from a foreign company", "20-F": "Annual report from a foreign company",
    "11-K": "Employee stock plan annual report", "SD": "Specialized disclosure (conflict minerals)",
}


def sec_filings(symbol, days=30, limit=10):
    if time.time() - _sec["t"] > 86400 or not _sec["map"]:
        rows = json.loads(fetch("https://www.sec.gov/files/company_tickers.json", 86400, 15, SEC_UA))
        _sec["map"] = {r["ticker"].upper(): int(r["cik_str"]) for r in rows.values()}
        _sec["t"] = time.time()
    cik = _sec["map"].get(symbol.replace(".", "-"))
    if not cik:
        return []
    d = json.loads(fetch("https://data.sec.gov/submissions/CIK%010d.json" % cik, 1800, 12, SEC_UA))
    r = (d.get("filings") or {}).get("recent") or {}
    cutoff = (dt.date.today() - dt.timedelta(days=days)).isoformat()
    out = []
    for i, form in enumerate(r.get("form") or []):
        day = r["filingDate"][i]
        if day < cutoff:
            break
        acc = r["accessionNumber"][i]
        link = "https://www.sec.gov/Archives/edgar/data/%d/%s/%s" % (cik, acc.replace("-", ""), r["primaryDocument"][i])
        y, m, dd = map(int, day.split("-"))
        out.append({"form": form, "title": FORM_NAMES.get(form, (r.get("primaryDocDescription") or [""] * (i + 1))[i] or "Filing"),
                    "link": link, "time": int(dt.datetime(y, m, dd, 17, tzinfo=dt.timezone.utc).timestamp() * 1000)})
        if len(out) >= limit:
            break
    return out


STOP = {"a", "an", "the", "and", "or", "of", "to", "in", "on", "for", "as", "at", "by", "with", "is", "its", "it", "s"}


def title_words(t):
    t = re.split(r"\s+[-|–—]\s+(?=[^-|–—]{2,40}$)", t.lower())[0]       # drop a trailing " - Publisher"
    return {w for w in re.findall(r"[a-z0-9]+", t) if w not in STOP}


def merge(items, hours):
    """Newest first, with the same story from several outlets kept once (near-identical titles).
    Each kept story counts the other outlets that carried it in "outlets", to rank top headlines."""
    cutoff = (time.time() - hours * 3600) * 1000
    seen, kept, out = {}, [], []
    for it in sorted((i for i in items if i.get("time") and i["time"] >= cutoff), key=lambda i: i["time"], reverse=True):
        key = re.sub(r"[^a-z0-9]", "", it["title"].lower())[:70]
        if not key:
            continue
        words = title_words(it["title"])
        dup = seen.get(key)
        if dup is None and len(words) >= 4:
            dup = next((i for i, w in enumerate(kept) if len(words & w) / len(words | w) >= 0.75), None)
        if dup is not None:
            first = out[dup]
            src = it.get("source") or it.get("via")
            if src and src != (first.get("source") or first.get("via")) and src not in first.setdefault("_srcs", set()):
                first["_srcs"].add(src)
                first["outlets"] = len(first["_srcs"]) + 1
            continue
        seen[key] = len(out)
        kept.append(words)
        out.append(it)
    for it in out:
        it.pop("_srcs", None)
    return out


def gather(jobs):
    """Run feed jobs side by side; report which ones answered."""
    futs = [(name, _news_pool.submit(attempt, fn)) for name, fn in jobs]
    items, feeds = [], []
    for name, f in futs:
        try:
            got = f.result(timeout=20)
        except Exception:
            got = None
        feeds.append({"name": name, "ok": got is not None, "count": len(got or [])})
        for it in got or []:
            it["via"] = name
            items.append(it)
    return items, feeds


def news(symbol):
    q = attempt(lambda: quotes([symbol])["quotes"][0]) or {}
    name = short_name(q.get("name") or "")
    sq = urllib.parse.quote
    jobs = [("Google News", lambda: headlines('%s stock when:2d' % symbol, 60))]
    if name and name.upper() != symbol and len(name) > 2:
        jobs.append(("Google News (company name)", lambda: headlines('"%s" when:2d' % name, 60)))
    jobs += [
        ("Bing News", lambda: feed_items("https://www.bing.com/news/search?q=%s&format=rss" % sq(symbol + " stock"))),
        ("Nasdaq", lambda: feed_items("https://www.nasdaq.com/feed/rssoutbound?symbol=%s" % sq(symbol), "Nasdaq")),
        ("Seeking Alpha", lambda: feed_items("https://seekingalpha.com/api/sa/combined/%s.xml" % sq(symbol), "Seeking Alpha")),
    ]
    jobs.append(("SEC EDGAR", lambda: sec_filings(symbol)))
    items, feeds = gather(jobs)
    filings = [i for i in items if i["via"] == "SEC EDGAR"]
    stories = merge([i for i in items if i["via"] != "SEC EDGAR"], 48)
    return {"symbol": symbol, "items": stories[:120], "filings": filings, "feeds": feeds}


MARKET_FEEDS = [
    ("CNBC", "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114", None),
    ("CNBC", "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=20910258", None),
    ("MarketWatch", "https://feeds.content.dowjones.io/public/rss/mw_topstories", None),
    ("MarketWatch", "https://feeds.content.dowjones.io/public/rss/mw_marketpulse", None),
    ("The Wall Street Journal", "https://feeds.content.dowjones.io/public/rss/RSSMarketsMain", None),
    ("Financial Times", "https://www.ft.com/markets?format=rss", None),
    ("The New York Times", "https://rss.nytimes.com/services/xml/rss/nyt/Business.xml", None),
    ("BBC", "https://feeds.bbci.co.uk/news/business/rss.xml", None),
    ("The Guardian", "https://www.theguardian.com/business/rss", None),
    ("Fortune", "https://fortune.com/feed/fortune-feeds/?id=3230629", None),
    ("Investor's Business Daily", "https://www.investors.com/feed/", None),
    ("Investing.com", "https://www.investing.com/rss/news_25.rss", None),
    ("PR Newswire", "https://www.prnewswire.com/rss/financial-services-latest-news/financial-services-latest-news-list.rss", None),
    ("Federal Reserve", "https://www.federalreserve.gov/feeds/press_all.xml", None),
    ("SEC", "https://www.sec.gov/news/pressreleases.rss", SEC_UA),
]


def market_news():
    jobs = [(name, (lambda u=url, n=name, a=ua: feed_items(u, n, 300, a, 40))) for name, url, ua in MARKET_FEEDS]
    items, feeds = gather(jobs)
    merged = {}
    for f in feeds:                                   # one row per publisher, even with two feeds
        m = merged.setdefault(f["name"], {"name": f["name"], "ok": False, "count": 0})
        m["ok"] = m["ok"] or f["ok"]
        m["count"] += f["count"]
    return {"items": merge(items, 72)[:150], "feeds": list(merged.values())}


def check(symbol):
    """A second, independent real-time quote (Nasdaq), with the current bid and ask."""
    for ac in ("stocks", "etf"):
        u = NASDAQ + "quote/%s/info?assetclass=%s" % (urllib.parse.quote(symbol), ac)
        try:
            d = json.loads(fetch(u, 8, 6)).get("data")
        except Exception:
            d = None
        p = (d or {}).get("primaryData") or {}
        if num(p.get("lastSalePrice")) is not None:
            age = cache_age(u) or 0.0               # if Nasdaq stopped answering, this is its last answer
            return {"symbol": symbol, "price": num(p["lastSalePrice"]), "bid": num(p.get("bidPrice")),
                    "ask": num(p.get("askPrice")), "bidSize": num(p.get("bidSize")), "askSize": num(p.get("askSize")),
                    "time": p.get("lastTradeTimestamp"), "realTime": bool(p.get("isRealTime")),
                    "status": d.get("marketStatus"), "checkedAt": int((time.time() - age) * 1000), "age": round(age, 1)}
    return {"symbol": symbol, "price": None}


def premium(symbol):
    """Headlines from the two Dow Jones sites that actually mention the stock; links open the article on their site."""
    q = attempt(lambda: quotes([symbol])["quotes"][0]) or {}
    name = short_name(q.get("name") or "")
    terms = [symbol.lower()] + ([name.lower()] if len(name) > 2 else [])
    pat =re.compile(r"(?<![a-z0-9])(%s)(?![a-z0-9])" % "|".join(re.escape(t) for t in terms))
    out = {"symbol": symbol}
    for key, site, label in (("barrons", "barrons.com", "barron's"), ("marketwatch", "marketwatch.com", "marketwatch")):
        query = '(%s OR "%s") site:%s when:7d' % (symbol, name, site) if len(name) > 2 else '%s site:%s when:7d' % (symbol, site)
        rows = attempt(headlines, query, 20)
        if rows is not None:
            rows = [r for r in rows if pat.search(r["title"].lower())
                    and r["title"].strip(" -").lower() not in (label, "barrons", "barron's", "marketwatch")][:5]
        out[key] = rows
    return out


# ----------------------------------------------------------------- fundamentals

def profile(symbol):
    out = {"symbol": symbol, "sector": None, "industry": None, "analysts": None}
    s = urllib.parse.quote(symbol)
    try:
        d = json.loads(fetch(NASDAQ + "quote/%s/summary?assetclass=stocks" % s, 3600, 8))
        sd = (d.get("data") or {}).get("summaryData") or {}
        out["sector"] = (sd.get("Sector") or {}).get("value") or None
        out["industry"] = (sd.get("Industry") or {}).get("value") or None
    except Exception:
        pass
    try:
        d = json.loads(fetch(NASDAQ + "analyst/%s/targetprice" % s, 3600, 8)).get("data") or {}
        co = d.get("consensusOverview") or {}
        if (co.get("buy") or 0) + (co.get("hold") or 0) + (co.get("sell") or 0) > 0:
            a = {"buy": co.get("buy") or 0, "hold": co.get("hold") or 0,
                 "sell": co.get("sell") or 0, "target": co.get("priceTarget"),
                 "low": co.get("lowPriceTarget"), "high": co.get("highPriceTarget")}
            hist = sorted([h for h in d.get("historicalConsensus") or [] if h.get("y")],
                          key=lambda h: h.get("x") or 0)
            if len(hist) >= 2 and a["target"]:
                prev = hist[-2]
                z = prev.get("z") or {}
                a["prevTarget"] = prev["y"]
                a["prevDate"] = z.get("date")
                # The month-ago counts are sometimes partial (31 Buy, 0 Hold, 0 Sell against 29/13/1 now);
                # only compare them when the two totals are within about a quarter of each other.
                tot = a["buy"] + a["hold"] + a["sell"]
                ptot = sum(int(num(z.get(k)) or 0) for k in ("buy", "hold", "sell"))
                if tot and ptot and abs(ptot - tot) / tot <= 0.25:
                    a["prevBuy"], a["prevHold"], a["prevSell"] = z.get("buy"), z.get("hold"), z.get("sell")
            out["analysts"] = a
    except Exception:
        pass
    return out


SECTOR_ETF = [
    (r"semiconductor", "SMH"), (r"software|computer programming|edp services", "IGV"),
    (r"biotech", "XBI"), (r"pharmaceutic", "XLV"), (r"\bbank", "KBE"),
    (r"oil|gas|petroleum|coal", "XLE"), (r"retail|department|apparel store", "XRT"),
    (r"air freight|airline|trucking|railroad|transport", "IYT"),
    (r"real estate|reit", "XLRE"), (r"aerospace|defense|military", "ITA"),
    (r"home ?build", "XHB"), (r"insur", "KIE"), (r"gold|silver|precious", "GDX"),
]
SECTOR_FALLBACK = {
    "technology": "XLK", "health care": "XLV", "finance": "XLF",
    "consumer discretionary": "XLY", "consumer staples": "XLP", "energy": "XLE",
    "industrials": "XLI", "utilities": "XLU", "real estate": "XLRE",
    "basic materials": "XLB", "telecommunications": "XLC",
}


# Hand-checked sector funds and peers for the largest companies, where Nasdaq's industry tags give odd results
# (Tesla tagged as Industrials, Apple's "peers" including a hospital-pharmacy maker). Everything else uses the tags.
SECTOR_OVERRIDE = {
    "TSLA": "XLY", "AMZN": "XLY", "HD": "XLY", "MCD": "XLY", "NKE": "XLY", "SBUX": "XLY", "BKNG": "XLY",
    "GOOGL": "XLC", "GOOG": "XLC", "META": "XLC", "NFLX": "XLC", "DIS": "XLC", "T": "XLC", "VZ": "XLC", "CMCSA": "XLC",
    "AAPL": "XLK", "MSFT": "XLK", "NVDA": "SMH", "AVGO": "SMH", "AMD": "SMH", "ORCL": "XLK", "CRM": "XLK",
    "BRK.B": "XLF", "JPM": "XLF", "V": "XLF", "MA": "XLF", "WMT": "XLP", "COST": "XLP",
}
PEER_OVERRIDE = {
    "AAPL": ["MSFT", "GOOGL", "DELL", "HPQ", "SONY"],
    "MSFT": ["AAPL", "GOOGL", "ORCL", "AMZN", "CRM"],
    "NVDA": ["AMD", "AVGO", "INTC", "QCOM", "TSM"],
    "AMD": ["NVDA", "INTC", "AVGO", "QCOM", "TSM"],
    "AMZN": ["WMT", "COST", "GOOGL", "MSFT", "BABA"],
    "TSLA": ["GM", "F", "TM", "RIVN", "LI"],
    "GOOGL": ["META", "MSFT", "AMZN", "AAPL", "NFLX"], "GOOG": ["META", "MSFT", "AMZN", "AAPL", "NFLX"],
    "META": ["GOOGL", "SNAP", "PINS", "RDDT", "MSFT"],
    "NFLX": ["DIS", "WBD", "ROKU", "SPOT", "CMCSA"],
    "WMT": ["COST", "TGT", "AMZN", "KR", "DG"], "COST": ["WMT", "TGT", "BJ", "AMZN", "KR"],
    "JPM": ["BAC", "WFC", "C", "GS", "MS"],
}


def sector_etf(prof):
    if prof.get("symbol") in SECTOR_OVERRIDE:
        return SECTOR_OVERRIDE[prof["symbol"]]
    ind = (prof.get("industry") or "").lower()
    for pat, etf in SECTOR_ETF:
        if ind and re.search(pat, ind):
            return etf
    return SECTOR_FALLBACK.get((prof.get("sector") or "").lower())


def peers(symbol, prof, n=5):
    """Largest US-listed companies in the same industry, by market value."""
    if symbol in PEER_OVERRIDE:
        return PEER_OVERRIDE[symbol][:n]
    ind = prof.get("industry")
    if not ind:
        return []
    url = NASDAQ + "screener/stocks?tableonly=true&limit=25&offset=0&download=true"
    rows = (json.loads(fetch(url, 86400, 25)).get("data") or {}).get("rows") or []
    # Skip preferred shares, notes and other second listings (SMCIP is a Super Micro preferred, not its stock).
    extra = re.compile(r"\b(preferred|depositary|notes? due|debentures?|warrants?|units?|rights?)\b", re.I)
    same = [r for r in rows if r.get("industry") == ind and SYM_RE.match(r.get("symbol") or "")
            and not extra.search(r.get("name") or "")
            and not (len(r["symbol"]) == 5 and r["symbol"][-1] in "PWUR" and r["symbol"][:4].isalpha())]
    same.sort(key=lambda r: num(r.get("marketCap")) or 0, reverse=True)
    out, names = [], set()
    me = next((" ".join((r.get("name") or "").split()[:2]) for r in same
               if r["symbol"] == symbol), None)
    for r in same:
        key = " ".join((r.get("name") or "").split()[:2])
        if r["symbol"] == symbol or key in names or key == me:
            continue
        names.add(key)
        out.append(r["symbol"])
        if len(out) >= n:
            break
    return out


# ----------------------------------------------------------------- forward-looking data

def implied_move(symbol, q):
    """Move priced in by options: at-the-money straddle for the first expiry that
    covers the next earnings report (or the first one at least a week out)."""
    today = dt.date.today()
    earn = None
    m = re.match(r"(\d\d)/(\d\d)/(\d{4})$", (q.get("earnings") or {}).get("date") or "")
    if m:
        earn = dt.date(int(m.group(3)), int(m.group(1)), int(m.group(2)))
        if not (today <= earn <= today + dt.timedelta(days=40)):
            earn = None
    need = earn or today + dt.timedelta(days=7)
    url = (NASDAQ + "quote/%s/option-chain?assetclass=stocks&limit=600&offset=0&fromdate=%s"
           "&todate=%s&excode=oprac&callput=callput&money=at&type=all") % (
        urllib.parse.quote(symbol), today.isoformat(),
        (need + dt.timedelta(days=10)).isoformat())
    rows = ((json.loads(fetch(url, 300, 10)).get("data") or {}).get("table") or {}).get("rows") or []
    exp, groups = None, {}
    for r in rows:
        if r.get("expirygroup"):
            try:
                exp = dt.datetime.strptime(r["expirygroup"], "%B %d, %Y").date()
            except ValueError:
                exp = None
        elif exp and r.get("strike"):
            groups.setdefault(exp, []).append(r)
    for exp in sorted(groups):
        if exp <= today or exp < need:
            continue
        row = min(groups[exp], key=lambda r: abs((num(r["strike"]) or 1e9) - q["price"]))

        def mid(side):
            b, a = num(row.get(side + "_Bid")), num(row.get(side + "_Ask"))
            return (a + b) / 2 if a and b else num(row.get(side + "_Last"))
        c, p = mid("c"), mid("p")
        if not c or not p:
            continue
        return {"expiry": exp.isoformat(), "days": (exp - today).days,
                "strike": num(row["strike"]), "straddle": round(c + p, 2),
                "pct": round((c + p) / q["price"] * 100, 2), "coversEarnings": bool(earn)}
    return None


def estimates(symbol):
    d = json.loads(fetch(NASDAQ + "analyst/%s/earnings-forecast" % urllib.parse.quote(symbol),
                         3600, 8)).get("data") or {}
    rows = (d.get("quarterlyForecast") or {}).get("rows") or []
    if not rows:
        return None
    r = rows[0]
    return {"quarter": r.get("fiscalEnd"), "eps": r.get("consensusEPSForecast"),
            "high": r.get("highEPSForecast"), "low": r.get("lowEPSForecast"),
            "count": r.get("noOfEstimates"), "up": r.get("up") or 0, "down": r.get("down") or 0}


MACRO_RE = re.compile(
    r"(CPI|Core CPI|PPI|Core PPI|Fed Interest Rate Decision|FOMC (Meeting Minutes|Statement|"
    r"Economic Projections|Press Conference)|Nonfarm Payrolls|Unemployment Rate|GDP|"
    r"Core PCE Price Index|PCE Price Index|Retail Sales|Initial Jobless Claims|"
    r"ISM Manufacturing PMI|ISM Non-Manufacturing PMI|ISM Services PMI|"
    r"CB Consumer Confidence|JOLTs Job Openings|Fed Chair \w+ Speaks)"
    r"( \((MoM|YoY|QoQ)\))?$", re.I)


# Nasdaq's calendar answers date=D with the events of the day before: asked for Thu 2026-12-10 it returns
# Wednesday's FOMC decision, and asked for Saturday it returns Friday's jobs report. So each day is
# fetched with the next day's date. tests/test_audit_fixes.py (MacroCalendar) checks that jobless claims land on Thursdays.
NASDAQ_CAL_LAG = 1


def macro_url(day):
    return NASDAQ + "calendar/economicevents?date=" + (day + dt.timedelta(days=NASDAQ_CAL_LAG)).isoformat()


def macro(start=None):
    days, d = [], start or dt.date.today()
    while len(days) < 11:
        if d.weekday() < 5:
            days.append(d)
        d += dt.timedelta(days=1)

    def one(day):
        url = macro_url(day)
        rows = (json.loads(fetch(url, 21600, 10)).get("data") or {}).get("rows")
        if rows is None:                     # throttled reply: don't keep it, count the day as failed
            with _lock:
                _cache.pop(url, None)
            raise ValueError("no calendar rows")
        out = []
        for r in rows:
            name = (r.get("eventName") or "").strip()
            if r.get("country") != "United States" or not MACRO_RE.match(name):
                continue
            clean = lambda v: (v or "").replace("&nbsp;", "").strip() or None
            out.append({"date": day.isoformat(), "time": r.get("gmt"), "event": name,
                        "actual": clean(r.get("actual")), "consensus": clean(r.get("consensus")),
                        "previous": clean(r.get("previous"))})
        return out
    events, seen, missing = [], set(), 0
    # The source intermittently answers "no record" for a day. Good days stay cached,
    # failed ones get one quick retry here and are retried again on the next request.
    results = list(_pool.map(lambda day: attempt(one, day), days))
    for i, day in enumerate(days):
        if results[i] is None:
            time.sleep(0.3)
            results[i] = attempt(one, day)
    for res in results:
        if res is None:
            missing += 1
            continue
        for e in res:
            if (e["date"], e["event"].lower()) not in seen:
                seen.add((e["date"], e["event"].lower()))
                events.append(e)
    return {"events": events[:16], "missingDays": missing}


# ----------------------------------------------------------------- outlook + track record

def load_log():
    try:
        with open(LOG_PATH, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def close_hm(iso):
    """The regular session's closing time on a trading day, as HHMM Eastern: 1 PM on early-close days."""
    return "1300" if is_early_close(iso) else "1600"


def session_over(q):
    """True once the quote's trading day has ended. The feed's status says so after a normal close,
    but on an early-close day it can keep saying the market is open until 4 PM, so the clock decides too."""
    st = q.get("status")
    if st not in ("REG_MKT", "PRE_MKT"):
        return True
    day, now = qdate(q), ny_now()
    if st != "REG_MKT" or day != now.strftime("%Y%m%d"):
        return False
    return now.strftime("%H%M") >= close_hm("%s-%s-%s" % (day[:4], day[4:6], day[6:]))


def regular_close(symbol, day):
    """The last regular-session price of a day from its intraday bars, for when the feed's last price
    may already include after-hours trades (early closes). None when the bars aren't there."""
    hm = close_hm("%s-%s-%s" % (day[:4], day[4:6], day[6:]))
    bars = [b for b in session_bars(series(symbol, "1D", 20)) if b["d"] == day and "0930" <= b["hm"] < hm]
    return bars[-1]["c"] if bars else None


def track(symbol, q, bars, read, score):
    """Log the read once per stock per trading day, at that day's closing price,
    score past reads against the closes that followed, and return the record."""
    day = qdate(q)
    closed = session_over(q)                                    # today's session is over
    done = [b for b in bars if b["d"] < day or (closed and b["d"] == day)]
    close_on = {b["d"]: b["c"] for b in done}
    # Official closes of finished sessions, from the daily bars. They replace the price an entry was
    # logged at, so a close logged late (after an early close) or mid-day is corrected the next day.
    final = {b["d"]: b["c"] for b in bars if b["d"] < day and not b.get("live")}
    with _log_lock:
        log = load_log()
        key = "%s|%s" % (symbol, day)
        if key not in log and day and closed:
            price = q["price"]
            if q.get("status") == "REG_MKT":                     # the feed hasn't noticed an early close
                price = attempt(regular_close, symbol, day) or price
            log[key] = {"symbol": symbol, "date": day, "read": read, "score": score,
                        "price": price, "atClose": True}
        for e in log.values():
            if e["symbol"] != symbol:
                continue
            if e["date"] in final:
                if e["price"] != final[e["date"]]:
                    e["price"] = final[e["date"]]
                e["atClose"] = True
            elif not e.get("atClose") and e["date"] in close_on:   # older entries were logged mid-day
                e["price"], e["atClose"] = close_on[e["date"]], True
            after = [b for b in done if b["d"] > e["date"]]
            if after:
                e["d1"] = round((after[0]["c"] / e["price"] - 1) * 100, 2)
            if len(after) >= 5:
                e["d5"] = round((after[4]["c"] / e["price"] - 1) * 100, 2)
        try:
            tmp = LOG_PATH + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(log, f, indent=1, sort_keys=True)
            os.replace(tmp, LOG_PATH)
        except OSError:
            pass
        entries = list(log.values())

    def stats(rows, field):
        calls = [e for e in rows if e["read"] != "Neutral" and e.get(field) is not None]
        hits = [e for e in calls if (e[field] > 0 and e["read"] == "Bullish")
                or (e[field] < 0 and e["read"] == "Bearish")]
        return {"calls": len(calls), "hits": len(hits),
                "rose": len([e for e in calls if e[field] > 0])}   # the "always bullish" baseline
    mine = sorted((e for e in entries if e["symbol"] == symbol),
                  key=lambda e: e["date"], reverse=True)
    return {"today": day, "loggedToday": key in log, "sessionOpen": not closed,
            "history": mine[:10], "days": len(mine),
            "symbol": {"d1": stats(mine, "d1"), "d5": stats(mine, "d5")},
            "all": {"d1": stats(entries, "d1"), "d5": stats(entries, "d5"),
                    "stocks": len({e["symbol"] for e in entries})}}


# Share of a normal day's volume that has usually traded by each half hour of the
# regular session (volume is heaviest at the open and the close). The per-minute
# volume feed has bad spikes, so a fixed typical curve is used instead of it.
VOLUME_CURVE = [0, .13, .21, .28, .34, .39, .44, .48, .53, .58, .63, .70, .79, 1.0]


def day_fraction(minute_of_day):
    x = min(389.999, max(0.0, minute_of_day - 570)) / 30.0
    i = int(x)
    return max(0.02, VOLUME_CURVE[i] + (VOLUME_CURVE[i + 1] - VOLUME_CURVE[i]) * (x - i))


def insight(symbol):
    prof = profile(symbol)
    etf = sector_etf(prof)
    if etf == symbol:
        etf = None
    peer = attempt(peers, symbol, prof) or []
    syms = [symbol] + ([etf] if etf else []) + [s for s in ("QQQ", "SPY") if s != symbol] + peer
    syms = list(dict.fromkeys(syms))
    qmap = {x["symbol"]: x for x in quotes(syms)["quotes"]}
    q = qmap.get(symbol)
    if not q:
        raise LookupError(symbol)
    have = [s for s in syms if s in qmap]
    f_bars = {s: _pool.submit(attempt, daily, s, qmap[s]) for s in have}
    f_day = _pool.submit(attempt, chart, symbol, "1D")
    f_opt = _pool.submit(attempt, implied_move, symbol, q)
    f_est = _pool.submit(attempt, estimates, symbol)
    hist = {s: f.result() or [] for s, f in f_bars.items()}
    bars = hist[symbol]
    closes = [b["c"] for b in bars]

    def ret(bs, n):
        return round((bs[-1]["c"] / bs[-1 - n]["c"] - 1) * 100, 2) if len(bs) > n else None

    # 1. relative strength
    kind = {symbol: "self", "QQQ": "market", "SPY": "market"}
    if etf:
        kind[etf] = "sector"
    label = {"QQQ": "Nasdaq-100 (QQQ)", "SPY": "S&P 500 (SPY)"}
    rel = [{"symbol": s, "name": label.get(s) or qmap[s]["name"], "kind": kind.get(s, "peer"),
            "today": qmap[s]["changePct"], "w1": ret(hist[s], 5), "m1": ret(hist[s], 21),
            "m3": ret(hist[s], 63)} for s in have]

    # 2. trend and momentum
    m50, m200 = sma(closes, 50), sma(closes, 200)
    day_bars = (f_day.result() or {}).get("bars") or []
    vw = next((b["vw"] for b in reversed(day_bars) if b.get("vw")), None)
    tech = {"price": q["price"], "sma50": m50[-1] if m50 else None,
            "sma200": m200[-1] if m200 else None, "rsi": rsi(closes), "vwap": vw}

    # 3. volume against a 65-day average, adjusted for time of day
    day = qdate(q)
    past = [b["v"] for b in bars if not b.get("live") and b["d"] < day and b["v"]][-65:]
    avg65 = sum(past) / len(past) if past else None
    frac, hm = 1.0, (q.get("time") or "")[11:13] + (q.get("time") or "")[14:16]
    if q.get("status") == "REG_MKT" and len(hm) == 4:
        frac = day_fraction(int(hm[:2]) * 60 + int(hm[2:]))
    v = q.get("volume")
    vol = {"today": v, "avg65": avg65, "days": len(past), "fraction": round(frac, 3),
           "projected": v / frac if v else None,
           "pace": round(v / frac / avg65, 2) if v and avg65 and q.get("status") != "PRE_MKT" else None,
           "tenDay": q.get("volVsAvg")}

    # 4. forward-looking
    a = prof.get("analysts") or {}
    events = {"implied": f_opt.result(), "estimates": f_est.result(),
              "target": {"now": a.get("target"), "prev": a.get("prevTarget"),
                         "prevDate": a.get("prevDate"),
                         "changePct": round((a["target"] / a["prevTarget"] - 1) * 100, 2)
                         if a.get("target") and a.get("prevTarget") else None,
                         "buy": a.get("buy"), "hold": a.get("hold"), "sell": a.get("sell"),
                         "prevBuy": a.get("prevBuy"), "prevHold": a.get("prevHold"),
                         "prevSell": a.get("prevSell")} if a else None}

    # 6. outlook scorecard
    sig = []

    def add(name, vote, detail, weight=1.0):
        sig.append({"name": name, "vote": vote, "detail": detail, "weight": weight})

    def cmp_(x, y, pad=0.0):
        return 1 if x > y * (1 + pad) else -1 if x < y * (1 - pad) else 0
    p = q["price"]
    if tech["sma50"]:
        add("Price vs 50-day average", cmp_(p, tech["sma50"]),
            "%+.1f%% from $%.2f" % ((p / tech["sma50"] - 1) * 100, tech["sma50"]))
    if tech["sma200"]:
        add("Price vs 200-day average", cmp_(p, tech["sma200"]),
            "%+.1f%% from $%.2f" % ((p / tech["sma200"] - 1) * 100, tech["sma200"]), 2.0)
    if tech["sma50"] and tech["sma200"]:
        add("50-day vs 200-day average", cmp_(tech["sma50"], tech["sma200"]),
            "50-day is %s the 200-day" % ("above" if tech["sma50"] > tech["sma200"] else "below"), 2.0)
    if tech["rsi"] is not None:
        r = tech["rsi"]
        add("RSI (14-day)", 1 if r < 30 else -1 if r > 70 else 0,
            "%.0f, %s" % (r, "oversold" if r < 30 else "overbought" if r > 70 else "mid-range"))
    me = next(x for x in rel if x["symbol"] == symbol)
    for other, nm in ((etf, "sector ETF (%s)" % etf), ("SPY", "S&P 500")):
        o = next((x for x in rel if x["symbol"] == other), None) if other else None
        if o and me["m1"] is not None and o["m1"] is not None and other != symbol:
            diff = me["m1"] - o["m1"]
            add("1-month return vs " + nm, 1 if diff > 2 else -1 if diff < -2 else 0,
                "%+.1f%% vs %+.1f%% (%+.1f pts)" % (me["m1"], o["m1"], diff))
    if vol["pace"] is not None and q.get("changePct") is not None:
        heavy = vol["pace"] >= 1.3
        add("Volume behind today's move", (1 if q["changePct"] > 0 else -1) if heavy else 0,
            "%.2fx normal pace on a %+.2f%% day" % (vol["pace"], q["changePct"]), 0.5)
    if a.get("target") and a["buy"] + a["hold"] + a["sell"] > 0:
        tot = a["buy"] + a["hold"] + a["sell"]
        share, upside = a["buy"] / tot * 100, (a["target"] / p - 1) * 100
        add("Analyst consensus", 1 if share >= 60 and upside >= 10 else
            -1 if share < 40 or upside <= -5 else 0,
            "%.0f%% Buy, average target %+.0f%% from price" % (share, upside))
    if events["target"] and events["target"]["changePct"] is not None:
        ch = events["target"]["changePct"]
        add("Price-target revisions", 1 if ch > 2 else -1 if ch < -2 else 0,
            "average target %+.1f%% vs a month ago" % ch)
    est = events["estimates"]
    if est:
        add("Earnings-estimate revisions (4 weeks)", cmp_(est["up"], est["down"]),
            "%d raised, %d cut" % (est["up"], est["down"]))
    # Slow, structural signals (200-day trend) weigh 2; one day's volume weighs 0.5.
    score = round(sum(s["vote"] * s["weight"] for s in sig), 1)
    top = sum(s["weight"] for s in sig)
    cut = round(top * 0.25, 1)                 # a quarter of the maximum possible score
    read = "Bullish" if score >= cut else "Bearish" if score <= -cut else "Neutral"
    outlook = {"read": read, "score": score, "max": top, "cut": cut, "signals": sig}
    return {"symbol": symbol, "sectorEtf": etf, "relative": rel, "tech": tech, "volume": vol,
            "events": events, "outlook": outlook,
            "track": track(symbol, q, bars, read, score) if bars else None}


# ----------------------------------------------------------------- markets, screener, company, options

INDEXES = [(".SPX", "S&P 500"), (".IXIC", "Nasdaq Composite"), (".DJI", "Dow Jones"),
           (".RUT", "Russell 2000"), (".VIX", "VIX volatility"), ("US10Y", "10-year Treasury yield")]
SECTORS = [("XLK", "Technology"), ("XLC", "Communication"), ("XLY", "Consumer Discretionary"),
           ("XLP", "Consumer Staples"), ("XLF", "Financials"), ("XLV", "Health Care"),
           ("XLI", "Industrials"), ("XLE", "Energy"), ("XLB", "Materials"),
           ("XLU", "Utilities"), ("XLRE", "Real Estate")]


def universe():
    """Every US-listed stock with its sector and value. Prices in this list are the
    previous close, so it is only used to decide which companies to quote live."""
    url = NASDAQ + "screener/stocks?tableonly=true&limit=25&offset=0&download=true"
    rows = (json.loads(fetch(url, 3600, 25)).get("data") or {}).get("rows") or []
    out = []
    for r in rows:
        sym, price = (r.get("symbol") or "").strip(), num(r.get("lastsale"))
        if not SYM_RE.match(sym) or not price:
            continue
        out.append({"symbol": sym, "name": re.sub(r"\s+(Common Stock|Class [A-Z] .*|Ordinary Shares?|American Depositary Shares?).*$", "", (r.get("name") or "").strip()),
                    "price": price, "changePct": num(r.get("pctchange")),
                    "cap": num(r.get("marketCap")) or 0, "volume": num(r.get("volume")) or 0,
                    "sector": r.get("sector") or "", "industry": r.get("industry") or ""})
    return out


_live = {"t": 0.0, "rows": []}
_live_lock = threading.Lock()


def live_table():
    """Live quotes for every US-listed company worth $2 billion or more, rebuilt at most once a minute."""
    with _live_lock:
        if _live["rows"] and time.time() - _live["t"] < 60:
            return _live["rows"]
        base = {r["symbol"]: r for r in universe() if r["cap"] >= 2e9}
        syms = list(base)
        rows = []
        for res in _pool.map(lambda c: attempt(quotes, c), [syms[i:i + 100] for i in range(0, len(syms), 100)]):
            for q in (res or {}).get("quotes", []):
                b = base.get(q["symbol"])
                if not b or q["changePct"] is None:
                    continue
                rows.append({"symbol": q["symbol"], "name": b["name"], "price": q["price"],
                             "changePct": q["changePct"], "volume": q.get("volume") or 0,
                             "cap": b["cap"] * q["price"] / b["price"],
                             "sector": b["sector"], "industry": b["industry"]})
        if rows:
            _live.update(t=time.time(), rows=rows)
        return rows or _live["rows"]


def market():
    names = dict(INDEXES + SECTORS)
    qm = {q["symbol"]: q for q in quotes(list(names))["quotes"]}
    pick = lambda pairs: [{"symbol": s, "name": n, "price": qm[s]["price"], "change": qm[s]["change"],
                           "changePct": qm[s]["changePct"]} for s, n in pairs if s in qm]
    big = attempt(live_table) or []
    top = lambda key, rev: sorted(big, key=key, reverse=rev)[:8]
    return {"indexes": pick(INDEXES), "sectors": pick(SECTORS),
            "gainers": top(lambda r: r["changePct"], True), "losers": top(lambda r: r["changePct"], False),
            "active": top(lambda r: r["volume"], True)}


def screener(qs):
    f = lambda k: num((qs.get(k) or [""])[0])
    sector = (qs.get("sector") or [""])[0]
    rows = live_table()
    sectors = sorted({r["sector"] for r in rows if r["sector"]})
    lo, hi, pmin, pmax, cap = f("minchg"), f("maxchg"), f("minprice"), f("maxprice"), f("mincap")
    hit = [r for r in rows if r["changePct"] is not None
           and (not sector or r["sector"] == sector)
           and (cap is None or r["cap"] >= cap * 1e9)
           and (lo is None or r["changePct"] >= lo) and (hi is None or r["changePct"] <= hi)
           and (pmin is None or r["price"] >= pmin) and (pmax is None or r["price"] <= pmax)]
    sort = (qs.get("sort") or ["cap"])[0]
    keys = {"cap": (lambda r: r["cap"], True), "gain": (lambda r: r["changePct"], True),
            "loss": (lambda r: r["changePct"], False), "volume": (lambda r: r["volume"], True)}
    key, rev = keys.get(sort, keys["cap"])
    hit.sort(key=key, reverse=rev)
    return {"sectors": sectors, "total": len(hit), "rows": hit[:50]}


def company(symbol):
    s, out = urllib.parse.quote(symbol), {"symbol": symbol}
    try:
        d = json.loads(fetch(NASDAQ + "company/%s/company-profile" % s, 86400, 8)).get("data") or {}
        val = lambda k: (d.get(k) or {}).get("value")
        out["about"] = {"description": val("CompanyDescription"), "url": val("CompanyUrl"),
                        "sector": val("Sector"), "industry": val("Industry"), "region": val("Region")}
    except Exception:
        out["about"] = None
    try:
        d = json.loads(fetch(NASDAQ + "company/%s/earnings-surprise" % s, 21600, 8)).get("data") or {}
        out["earnings"] = [{"quarter": r.get("fiscalQtrEnd"), "reported": r.get("dateReported"),
                            "eps": num(r.get("eps")), "estimate": num(r.get("consensusForecast")),
                            "surprisePct": num(r.get("percentageSurprise"))}
                           for r in (d.get("earningsSurpriseTable") or {}).get("rows") or []][::-1]
    except Exception:
        out["earnings"] = None
    try:                                         # how the stock moved in the session after each report
        q = attempt(lambda: quotes([symbol])["quotes"][0]) or {}
        after = (q.get("earnings") or {}).get("when") != "B"
        bars = daily(symbol)
        for e in out["earnings"] or []:
            m = re.match(r"(\d{1,2})/(\d{1,2})/(\d{4})$", e.get("reported") or "")
            if not m:
                continue
            day = "%s%02d%02d" % (m.group(3), int(m.group(1)), int(m.group(2)))
            i = next((k for k, b in enumerate(bars) if b["d"] >= day), None)
            if i is None:
                continue
            a, b = (i, i + 1) if after else (i - 1, i)
            if a >= 0 and b < len(bars):
                e["reaction"] = round((bars[b]["c"] / bars[a]["c"] - 1) * 100, 2)
        out["reactionBasis"] = "after the close" if after else "before the open"
    except Exception:
        pass
    try:
        d = json.loads(fetch(NASDAQ + "company/%s/financials?frequency=2" % s, 21600, 8)).get("data") or {}
        t = d.get("incomeStatementTable") or {}
        cols = [k for k in sorted(t.get("headers") or {}) if k != "value1"]
        row = lambda name: next((r for r in t.get("rows") or [] if (r.get("value1") or "").strip() == name), None)
        rev, inc = row("Total Revenue"), row("Net Income")
        out["financials"] = [{"period": t["headers"][c], "revenue": (num(rev[c]) or 0) * 1000 if rev else None,
                              "netIncome": (num(inc[c].replace("(", "-").replace(")", "")) or 0) * 1000 if inc and inc.get(c) else None}
                             for c in cols][::-1] if rev else None
    except Exception:
        out["financials"] = None
    try:
        d = json.loads(fetch(NASDAQ + "quote/%s/short-interest?assetClass=stocks" % s, 21600, 8)).get("data") or {}
        rows = (d.get("shortInterestTable") or {}).get("rows") or []
        out["short"] = [{"date": r.get("settlementDate"), "shares": num(r.get("interest")),
                         "daysToCover": r.get("daysToCover")} for r in rows[:2]] or None
    except Exception:
        out["short"] = None
    return out


def options(symbol, expiry="", strikes=""):
    """Real option quotes for one expiry: the strikes nearest the price (plus any asked for),
    put/call totals across every strike, and contracts trading unusually heavily."""
    q = quotes([symbol])["quotes"][0]
    today = dt.date.today()
    base = (NASDAQ + "quote/%s/option-chain?assetclass=stocks&limit=1500&offset=0&fromdate=%%s"
            "&todate=%%s&excode=oprac&callput=callput&money=%%s&type=all") % urllib.parse.quote(symbol)
    first_url = base % (today.isoformat(), (today + dt.timedelta(days=60)).isoformat(), "at")
    rows = ((json.loads(fetch(first_url, 300, 12)).get("data") or {}).get("table") or {}).get("rows") or []
    exp, groups = None, {}
    for r in rows:
        if r.get("expirygroup"):
            try:
                exp = dt.datetime.strptime(r["expirygroup"], "%B %d, %Y").date().isoformat()
            except ValueError:
                exp = None
        elif exp and num(r.get("strike")) is not None:
            groups.setdefault(exp, []).append(r)
    dates = sorted(groups)
    pick = expiry if expiry in groups else next((d for d in dates if d > today.isoformat()), dates[0] if dates else None)
    full, full_url = [], base % (pick, pick, "all") if pick else None
    if pick:                                     # every strike for the chosen expiry
        try:
            got = ((json.loads(fetch(full_url, 300, 15)).get("data") or {}).get("table") or {}).get("rows") or []
            full = [r for r in got if num(r.get("strike")) is not None]
        except Exception:
            full = []
    complete = bool(full)
    full = full or groups.get(pick, [])
    side = lambda r, c: {"bid": num(r.get(c + "_Bid")), "ask": num(r.get(c + "_Ask")),
                         "last": num(r.get(c + "_Last")), "volume": num(r.get(c + "_Volume")),
                         "openInterest": num(r.get(c + "_Openinterest"))}
    seen, allrows = set(), []
    for r in full:
        k = num(r["strike"])
        if k not in seen:
            seen.add(k)
            allrows.append({"strike": k, "call": side(r, "c"), "put": side(r, "p")})
    want = {num(x) for x in strikes.split(",") if num(x) is not None}
    near = sorted(allrows, key=lambda r: abs(r["strike"] - q["price"]))[:14]
    shown = {r["strike"]: r for r in near + [r for r in allrows if r["strike"] in want]}
    tot = lambda sd, f: sum(r[sd][f] or 0 for r in allrows)
    cv, pv, co, po = tot("call", "volume"), tot("put", "volume"), tot("call", "openInterest"), tot("put", "openInterest")
    unusual = []
    for r in allrows:
        for sd, right in (("call", "C"), ("put", "P")):
            v, oi = r[sd]["volume"] or 0, r[sd]["openInterest"] or 0
            if v >= 500 and oi and v >= 2 * oi:
                unusual.append({"strike": r["strike"], "right": right, "volume": v, "openInterest": oi})
    unusual.sort(key=lambda u: u["volume"], reverse=True)
    age = cache_age(full_url if complete else first_url) or 0.0     # when Nasdaq gave these quotes
    return {"symbol": symbol, "price": q["price"], "expiries": dates, "expiry": pick,
            "asOf": int((time.time() - age) * 1000), "age": round(age, 1), "status": q.get("status"),
            "rows": [shown[k] for k in sorted(shown)], "allStrikes": complete,
            "stats": {"callVolume": cv, "putVolume": pv, "callOI": co, "putOI": po,
                      "pcVolume": round(pv / cv, 2) if cv else None, "pcOI": round(po / co, 2) if co else None},
            "unusual": unusual[:6]}


# ----------------------------------------------------------------- saved watchlist

STATE_PATH = os.path.join(ROOT, "watchlist.json")
DEFAULT_WATCH = ["NVDA", "TSLA", "AAPL", "MSFT", "AMZN"]


def load_state():
    try:
        with open(STATE_PATH, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def save_state(raw):
    state = clean_state(raw)
    tmp = STATE_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f, indent=1)
    os.replace(tmp, STATE_PATH)
    return state


def clean_state(raw):
    """Keep only well-formed watchlist, alert, price-line and practice-account data."""
    watch = [s for s in raw.get("watch") or [] if isinstance(s, str) and SYM_RE.match(s)]
    watch = list(dict.fromkeys(watch))[:40]
    meta = {}
    for sym, m in (raw.get("meta") or {}).items():
        if sym in watch and isinstance(m, dict):
            row = {}
            for k in ("cost", "above", "below", "movePct", "volX"):
                if isinstance(m.get(k), (int, float)) and 0 < m[k] < 1e7:
                    row[k] = m[k]
            for k in ("firedAbove", "firedBelow"):
                if m.get(k) is True:
                    row[k] = True
            for k in ("firedMove", "firedVol"):          # the day a once-a-day alert last fired
                if isinstance(m.get(k), str) and re.match(r"\d{4}-\d\d-\d\d$", m[k]):
                    row[k] = m[k]
            if row:
                meta[sym] = row
    lines = {}                                  # price lines drawn on charts, any ticker
    for sym, vals in (raw.get("lines") or {}).items():
        if isinstance(sym, str) and SYM_RE.match(sym) and isinstance(vals, list):
            keep = [v for v in vals if isinstance(v, (int, float)) and 0 < v < 1e7][:20]
            if keep:
                lines[sym] = keep
    state = {"watch": watch, "meta": meta, "lines": dict(list(lines.items())[:100])}
    pa = raw.get("paper")
    if isinstance(pa, dict) and isinstance(pa.get("cash"), (int, float)):   # practice account
        pos = {}
        for sym, v in (pa.get("positions") or {}).items():
            if (isinstance(sym, str) and SYM_RE.match(sym) and isinstance(v, dict)
                    and isinstance(v.get("sh"), (int, float)) and v["sh"] > 0
                    and isinstance(v.get("cost"), (int, float)) and v["cost"] > 0):
                pos[sym] = {"sh": v["sh"], "cost": v["cost"]}
        trades = [t for t in (pa.get("trades") or []) if isinstance(t, dict)
                  and isinstance(t.get("sym"), str) and SYM_RE.match(t["sym"])
                  and t.get("side") in ("buy", "sell")
                  and all(isinstance(t.get(k), (int, float)) for k in ("t", "sh", "price"))]
        state["paper"] = {"cash": max(0.0, float(pa["cash"])), "positions": dict(list(pos.items())[:60]),
                          "trades": [{k: t[k] for k in ("t", "sym", "side", "sh", "price")} for t in trades[-200:]]}
    return state


def log_close(verbose=False):
    """Log the closing read for every watchlist stock whose session has ended."""
    syms = load_state().get("watch") or DEFAULT_WATCH
    log, out = load_log(), []
    for q in (attempt(quotes, syms) or {}).get("quotes", []):
        if not session_over(q):                  # also true after 1 PM on early-close days
            out.append("%s: session still open, nothing logged" % q["symbol"])
        elif "%s|%s" % (q["symbol"], qdate(q)) in log:
            out.append("%s: already logged for %s" % (q["symbol"], qdate(q)))
        else:
            r = attempt(insight, q["symbol"])
            hist = ((r or {}).get("track") or {}).get("history") or [{}]
            out.append("%s: %s" % (q["symbol"], "logged %s at $%.2f" % (
                r["outlook"]["read"], hist[0].get("price", q["price"])) if r else "could not be logged"))
    if verbose:
        print("\n".join(out))
    return out


_ins_memo = {}


def insight_cached(symbol):
    """insight() takes a few seconds; reuse a result for a minute so reopening a stock is instant."""
    hit = _ins_memo.get(symbol)
    if hit and time.time() - hit[0] < 60:
        return hit[1]
    r = insight(symbol)
    _ins_memo[symbol] = (time.time(), r)
    return r


def prewarm():
    """Fetch what the page will ask for before it asks, so sections open instantly.
    Runs at start-up, then every 4 minutes while a page has been used in the last 15."""
    first = True
    while True:
        if first or time.time() - _last_hit[0] < 900:
            syms = (load_state().get("watch") or DEFAULT_WATCH)[:12]
            attempt(quotes, syms)
            for job in (market, macro, market_news):
                attempt(job)
            for sym in syms:
                for fn in (lambda: chart(sym, "1D"), lambda: insight_cached(sym), lambda: news(sym),
                           lambda: company(sym), lambda: options(sym), lambda: premium(sym)):
                    attempt(fn)
                    time.sleep(0.2)
        first = False
        time.sleep(240)


def close_logger():
    while True:
        time.sleep(600)
        attempt(log_close)


# ----------------------------------------------------------------- alerts that work while the page is closed
#
# The server checks the watchlist's alerts itself, so they fire whenever Pulse is running on this computer,
# with or without a browser open. Each alert goes to Mac Notification Center and, if set up, to a phone through
# the free ntfy app; the page shows the same alerts as it receives them. Settings, what has fired and a log of
# recent alerts are kept in alerts.json beside the watchlist.

ALERTS_PATH = os.path.join(ROOT, "alerts.json")
_alerts_lock = threading.Lock()
ALERT_DEFAULTS = {
    "mac": True,                  # Mac Notification Center
    "ntfy": "",                   # an ntfy topic (or full https URL); empty means off
    "quiet": False, "quietFrom": "22:00", "quietTo": "07:00",     # this computer's local time
    "earnings": True,             # the day before and the day of each report
    "ma": True,                   # price crossing its 50- or 200-day average
    "rsi": True,                  # 14-day RSI going above 70 or below 30
    "filings": True,              # a new 8-K (major company event) at the SEC
    "analysts": True,             # analyst ratings or the average price target changing
    "options": False,             # unusually heavy options trading
}


def load_alerts():
    try:
        with open(ALERTS_PATH, encoding="utf-8") as f:
            a = json.load(f)
    except Exception:
        a = {}
    a.setdefault("settings", {})
    a["settings"] = {**ALERT_DEFAULTS, **{k: v for k, v in a["settings"].items() if k in ALERT_DEFAULTS}}
    for k, v in (("fired", {}), ("seen", {}), ("last", {}), ("log", []), ("held", []), ("nextId", 1)):
        a.setdefault(k, v)
    return a


def save_alerts(a):
    a["log"] = a["log"][-200:]
    cutoff = (ny_now().date() - dt.timedelta(days=60)).isoformat()
    a["fired"] = {k: d for k, d in a["fired"].items() if d >= cutoff}
    tmp = ALERTS_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(a, f, indent=1)
    os.replace(tmp, ALERTS_PATH)


def clean_alert_settings(raw):
    s = {}
    for k in ("mac", "quiet", "earnings", "ma", "rsi", "filings", "analysts", "options"):
        if isinstance(raw.get(k), bool):
            s[k] = raw[k]
    for k in ("quietFrom", "quietTo"):
        if isinstance(raw.get(k), str) and re.match(r"([01]\d|2[0-3]):[0-5]\d$", raw[k]):
            s[k] = raw[k]
    t = raw.get("ntfy")
    if isinstance(t, str):
        t = t.strip()
        if t == "" or re.match(r"[A-Za-z0-9_-]{1,64}$", t) or re.match(r"https://[A-Za-z0-9.-]+(:\d+)?/[A-Za-z0-9_-]{1,64}$", t):
            s["ntfy"] = t
    return s


def in_quiet(st, now=None):
    if not st.get("quiet"):
        return False
    hm = (now or dt.datetime.now()).strftime("%H:%M")
    a, b = st["quietFrom"], st["quietTo"]
    return (a <= hm < b) if a <= b else (hm >= a or hm < b)


def mac_notify(title, msg):
    """A Mac Notification Center banner. The text is passed as arguments, never pasted into the script."""
    if sys.platform != "darwin":
        return False
    script = ['-e', 'on run argv', '-e',
              'display notification (item 2 of argv) with title "Pulse" subtitle (item 1 of argv) sound name "Glass"',
              '-e', 'end run']
    try:
        return subprocess.run(["osascript"] + script + [title, msg], timeout=10,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
    except Exception:
        return False


def ntfy_notify(target, title, msg, tags="chart_with_upwards_trend"):
    """Push to a phone with the ntfy app subscribed to the same topic."""
    url = target if target.startswith("https://") else "https://ntfy.sh/" + target
    req = urllib.request.Request(url, data=msg.encode("utf-8"), method="POST",
                                 headers={"Title": ("Pulse: " + title).encode("ascii", "ignore").decode(),
                                          "Tags": tags, "User-Agent": "Pulse"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return 200 <= r.status < 300
    except Exception:
        return False


def send(st, title, msg):
    sent = []
    if st.get("mac") and mac_notify(title, msg):
        sent.append("mac")
    if st.get("ntfy") and ntfy_notify(st["ntfy"], title, msg):
        sent.append("phone")
    return sent


def raise_alert(a, sym, kind, key, msg):
    """Record and deliver one alert, unless `key` already fired. During quiet hours it is held for a summary."""
    if key in a["fired"]:
        return False
    a["fired"][key] = ny_now().date().isoformat()
    st = a["settings"]
    entry = {"id": a["nextId"], "t": int(time.time() * 1000), "sym": sym, "kind": kind, "msg": msg, "sent": []}
    a["nextId"] += 1
    if in_quiet(st):
        entry["held"] = True
        a["held"].append(entry["id"])
    else:
        entry["sent"] = send(st, sym, msg)
    a["log"].append(entry)
    return True


def flush_held(a):
    """When quiet hours end, send one summary of what was held."""
    if not a["held"] or in_quiet(a["settings"]):
        return
    held = [e for e in a["log"] if e["id"] in set(a["held"])]
    a["held"] = []
    if held:
        body = "\n".join("%s: %s" % (e["sym"], e["msg"]) for e in held[-8:])
        n = len(held)
        sent = send(a["settings"], "%d alert%s during quiet hours" % (n, "" if n == 1 else "s"), body)
        for e in held:
            e["sent"] = sent
            e.pop("held", None)


def crossed(prev, now, level):
    return prev is not None and level and (prev - level) * (now - level) <= 0 and prev != now


_alert_clock = {"events": 0, "options": 0, "vol": {}}


def check_alerts():
    """One pass over every alert. Called every 30 seconds in market hours and every 5 minutes otherwise."""
    state = load_state()
    watch = (state.get("watch") or DEFAULT_WATCH)[:40]
    meta, lines = state.get("meta") or {}, state.get("lines") or {}
    syms = list(dict.fromkeys(watch + list(lines)))[:60]           # price lines can be on any ticker
    qs = {q["symbol"]: q for q in (attempt(quotes, syms) or {}).get("quotes", [])}
    now = ny_now()
    today = now.date().isoformat()
    session = trading_day(now.date()) and (now.hour, now.minute) >= (9, 30) and now.hour < 16
    with _alerts_lock:
        a = load_alerts()
        st = a["settings"]
        a["lastCheck"] = int(time.time() * 1000)
        flush_held(a)
        for sym, q in qs.items():
            px, m = q.get("price"), meta.get(sym) or {}
            if px is None:
                continue
            prev = a["last"].get(sym)
            live = q.get("status") == "REG_MKT"
            # price targets set in the watchlist panel: once, until the level is changed
            if m.get("above") and px >= m["above"] and live:
                raise_alert(a, sym, "price", "%s|above|%s" % (sym, m["above"]),
                            "rose to $%.2f, past your alert at $%.2f." % (px, m["above"]))
            if m.get("below") and px <= m["below"] and live:
                raise_alert(a, sym, "price", "%s|below|%s" % (sym, m["below"]),
                            "fell to $%.2f, past your alert at $%.2f." % (px, m["below"]))
            # a day's move: once a day
            if m.get("movePct") and q.get("changePct") is not None and abs(q["changePct"]) >= m["movePct"] and live:
                raise_alert(a, sym, "move", "%s|move|%s" % (sym, today),
                            "is %s %.2f%% today at $%.2f, past your ±%s%% alert." % (
                                "up" if q["changePct"] > 0 else "down", abs(q["changePct"]), px, m["movePct"]))
            # volume pace for the time of day against the 65-day average: once a day
            if m.get("volX") and live and time.time() - _alert_clock["vol"].get(sym, 0) > 120:
                _alert_clock["vol"][sym] = time.time()
                pace = ((attempt(insight_cached, sym) or {}).get("volume") or {}).get("pace")
                if pace is not None and pace >= m["volX"]:
                    raise_alert(a, sym, "volume", "%s|vol|%s" % (sym, today),
                                "is trading %.2f× its normal volume for this time of day (65-day average), past your %s× alert." % (pace, m["volX"]))
            # price lines drawn on the chart: crossing one, once per line per day
            if live:
                for v in lines.get(sym) or []:
                    if crossed(prev, px, v):
                        raise_alert(a, sym, "line", "%s|line|%s|%s" % (sym, v, today),
                                    "%s through your price line at $%.2f (now $%.2f)." % ("rose" if px >= v else "fell", v, px))
                a["last"][sym] = px
            # earnings: the day before and the day of, from 8 AM ET
            ed = re.match(r"(\d\d)/(\d\d)/(\d{4})", (q.get("earnings") or {}).get("date") or "")
            if st["earnings"] and ed and sym in watch and now.hour >= 8:
                days = (dt.date(int(ed.group(3)), int(ed.group(1)), int(ed.group(2))) - now.date()).days
                when = {"A": " after the close", "B": " before the open"}.get(q["earnings"].get("when"), "")
                if days in (0, 1):
                    raise_alert(a, sym, "earnings", "%s|earn|%s" % (sym, today),
                                "reports earnings %s%s." % ("today" if days == 0 else "tomorrow", when))
        save_alerts(a)
    # Slower checks, every 10 minutes: trend and RSI levels, filings, analysts; options every 15 in market hours.
    if time.time() - _alert_clock["events"] >= 600:
        _alert_clock["events"] = time.time()
        check_events(watch, qs, session)


def check_events(watch, qs, session):
    today = ny_now().date().isoformat()
    want_opts = time.time() - _alert_clock["options"] >= 900 and session
    if want_opts:
        _alert_clock["options"] = time.time()
    for sym in watch[:20]:
        with _alerts_lock:
            st = load_alerts()["settings"]
        ins = attempt(insight_cached, sym) if (st["ma"] or st["rsi"]) and session else None
        prof = attempt(profile, sym) if st["analysts"] else None
        fil = attempt(sec_filings, sym) if st["filings"] else None
        opt = attempt(options, sym) if st["options"] and want_opts else None
        with _alerts_lock:
            a = load_alerts()
            seen = a["seen"].setdefault(sym, {})
            if ins:
                t, px = ins["tech"], ins["tech"]["price"]
                for k, nm in (("sma50", "50-day"), ("sma200", "200-day")):
                    lvl = t.get(k)
                    if not (st["ma"] and lvl):
                        continue
                    side = "above" if px > lvl * 1.002 else "below" if px < lvl * 0.998 else seen.get(k)
                    if seen.get(k) and side != seen[k]:
                        raise_alert(a, sym, "trend", "%s|%s|%s" % (sym, k, today),
                                    "crossed %s its %s average ($%.2f), now $%.2f." % (side, nm, lvl, px))
                    seen[k] = side
                r = t.get("rsi")
                if st["rsi"] and r is not None:
                    zone = "high" if r > 70 else "low" if r < 30 else "mid"
                    if seen.get("rsi") and zone != seen["rsi"] and zone != "mid":
                        raise_alert(a, sym, "rsi", "%s|rsi|%s" % (sym, today),
                                    "RSI (14-day) is %.0f, %s." % (r, "above 70 (overbought)" if zone == "high" else "below 30 (oversold)"))
                    seen["rsi"] = zone
            if fil is not None:
                links = [f["link"] for f in fil if f["form"] in ("8-K", "8-K/A")]
                if "filings" in seen:
                    for f in fil:
                        if f["link"] in links and f["link"] not in seen["filings"]:
                            raise_alert(a, sym, "filing", "%s|filing|%s" % (sym, f["link"]),
                                        "filed a %s with the SEC: %s." % (f["form"], f["title"].lower()))
                seen["filings"] = links[:20]
            an = (prof or {}).get("analysts")
            if an:
                cur = [an["buy"], an["hold"], an["sell"], an.get("target")]
                old = seen.get("analysts")
                if old and old[:3] != cur[:3] and abs(sum(cur[:3]) - sum(old[:3])) <= max(3, sum(old[:3]) // 4):
                    raise_alert(a, sym, "analysts", "%s|analysts|%s" % (sym, today),
                                "analyst ratings changed: %d Buy, %d Hold, %d Sell (was %d, %d, %d)." % tuple(cur[:3] + old[:3]))
                elif old and old[3] and cur[3] and abs(cur[3] / old[3] - 1) >= 0.02:
                    raise_alert(a, sym, "analysts", "%s|target|%s" % (sym, today),
                                "average analyst price target moved to $%.2f from $%.2f." % (cur[3], old[3]))
                seen["analysts"] = cur
            if opt and opt.get("unusual"):
                u = opt["unusual"][0]
                raise_alert(a, sym, "options", "%s|options|%s" % (sym, today),
                            "unusually heavy options trading: %s $%s %s traded %s contracts against %s open." % (
                                opt.get("expiry", ""), ("%g" % u["strike"]), "calls" if u["right"] == "C" else "puts",
                                "{:,}".format(int(u["volume"])), "{:,}".format(int(u["openInterest"]))))
            save_alerts(a)


def remind_recurring():
    """Announce recurring buys that have come due, through the alert channels (Mac, phone, the page). Pulse only
    reminds: the buy is placed when you review it and press Place in the Trade view."""
    due = recurring.reminders(ny_now(), trading_day)
    if not due:
        return
    today = ny_now().date()
    with _alerts_lock:
        a = load_alerts()
        for p, d in due:
            raise_alert(a, p["sym"], "recurring", "recurring|%s|%s" % (p["id"], d.isoformat()),
                        "recurring buy is due%s: %s (%s). Review and place it in Pulse's Trade view; nothing is bought until you press Place." % (
                            "" if d == today else " since " + d.strftime("%a %b ") + str(d.day), recurring.amount_text(p),
                            "real money" if p.get("mode") == "live" else "practice account"))
        save_alerts(a)


def alert_loop():
    time.sleep(15)
    while True:
        attempt(check_alerts)
        attempt(remind_recurring)
        now = ny_now()
        busy = trading_day(now.date()) and 4 <= now.hour < 20
        time.sleep(30 if busy else 300)


def alerts_view(since):
    with _alerts_lock:
        a = load_alerts()
    today = ny_now().date().isoformat()
    fired = {}
    for k in a["fired"]:
        p = k.split("|")
        if len(p) == 3 and p[1] in ("above", "below"):
            fired.setdefault(p[0], {})[p[1]] = float(p[2])
    return {"engine": True, "mac": sys.platform == "darwin", "settings": a["settings"], "lastCheck": a.get("lastCheck"),
            "quietNow": in_quiet(a["settings"]), "today": today, "nextId": a["nextId"], "fired": fired,
            "log": [e for e in a["log"] if e["id"] > since][-50:]}


def alert_settings(raw):
    with _alerts_lock:
        a = load_alerts()
        a["settings"].update(clean_alert_settings(raw))
        save_alerts(a)
        return a["settings"]


def alert_test():
    with _alerts_lock:
        st = load_alerts()["settings"]
    sent = send(st, "Test", "This is a test alert from Pulse. Real alerts look like this.")
    return {"sent": sent}


# ----------------------------------------------------------------- http

class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def end_headers(self):
        # Standard protections for a website: no framing by other sites, no content sniffing, no leaking addresses.
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "same-origin")
        if PUBLIC:
            self.send_header("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
            if accounts.ORIGIN.startswith("https://"):
                self.send_header("Strict-Transport-Security", "max-age=31536000")
        for c in getattr(self, "_cookies", []):
            self.send_header("Set-Cookie", c)
        self._cookies = []
        super().end_headers()

    def set_session(self, token):
        secure = "; Secure" if accounts.ORIGIN.startswith("https://") else ""
        if token:
            self._cookies = [f"pulse_sid={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={accounts.SESSION_DAYS * 86400}{secure}"]
        else:
            self._cookies = [f"pulse_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0{secure}"]

    def session_token(self):
        for part in (self.headers.get("Cookie") or "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == "pulse_sid":
                return v
        return None

    def current_user(self):
        if not hasattr(self, "_user"):
            self._user = attempt(accounts.user_for, self.session_token())
        return self._user

    def client_ip(self):
        if TRUST_PROXY and self.headers.get("X-Forwarded-For"):
            return self.headers["X-Forwarded-For"].split(",")[0].strip()
        return self.client_address[0]

    def page(self, name):
        with open(os.path.join(ROOT, name), "rb") as f:
            return self.send(200, f.read(), "text/html; charset=utf-8")

    def app_page(self, user):
        """The app, with this user's saved data placed in the page before any script reads it."""
        with open(os.path.join(ROOT, "index.html"), encoding="utf-8") as f:
            html = f.read()
        boot = ("<script>window.PULSE_USER=%s;window.PULSE_DATA=%s;(function(){try{var id=String(PULSE_USER.id),L=localStorage;"
                "if(L.getItem('ap.__user')!==id){var r=[];for(var i=0;i<L.length;i++){var k=L.key(i);if(k&&k.indexOf('ap.')===0)r.push(k)}"
                "r.forEach(function(k){L.removeItem(k)});L.setItem('ap.__user',id)}for(var k in PULSE_DATA)L.setItem(k,PULSE_DATA[k])}catch(e){}})();</script>") % (
            json.dumps(user).replace("</", "<\\/"), json.dumps({k: v for k, v in accounts.get_data(user["id"]).items() if k != "state"}).replace("</", "<\\/"))
        html = html.replace("<head>", "<head>\n" + boot, 1)
        # The brokerage section trades the owner's own account; it is not part of the website.
        html = re.sub(r'\s*<section class="card" id="sec-broker".*?</section>', "", html, flags=re.S).replace('<script src="broker.js"></script>', "")
        return self.send(200, html.encode(), "text/html; charset=utf-8")

    def public_post(self):
        """Every POST on the public site: same-origin only, then accounts or per-user data."""
        if (self.headers.get("Origin") or "") != accounts.ORIGIN:
            return self.json({"error": "not allowed"}, 403)
        size = int(self.headers.get("Content-Length") or 0)
        if not 0 <= size <= 400_000:
            return self.json({"error": "too large"}, 413)
        try:
            raw = json.loads(self.rfile.read(size) or b"{}")
        except Exception:
            raw = {}
        if not isinstance(raw, dict):
            raw = {}
        ip, agent, path = self.client_ip(), self.headers.get("User-Agent"), self.path
        try:
            if path in ("/api/auth/signup", "/api/auth/login", "/api/auth/reset"):
                fn = {"/api/auth/signup": lambda: accounts.signup(raw, ip, agent), "/api/auth/login": lambda: accounts.login(raw, ip, agent),
                      "/api/auth/reset": lambda: accounts.reset(raw, agent)}[path]
                token, user = fn()
                self.set_session(token)
                return self.json({"ok": True, "user": user})
            if path == "/api/auth/forgot":
                return self.json(accounts.forgot(raw, ip))
            user = self.current_user()
            if not user:
                return self.json({"error": "Please log in again."}, 401)
            uid, tok = user["id"], self.session_token()
            if path == "/api/auth/logout":
                accounts.logout(tok)
                self.set_session(None)
                return self.json({"ok": True})
            if path == "/api/auth/logout-all":
                accounts.logout(tok, everywhere=True, uid=uid)
                self.set_session(None)
                return self.json({"ok": True})
            if path == "/api/auth/password":
                return self.json(accounts.change_password(user, raw, tok))
            if path == "/api/auth/resend":
                return self.json(accounts.resend_verify(user))
            if path == "/api/auth/delete":
                accounts.delete_account(user, raw)
                self.set_session(None)
                return self.json({"ok": True})
            if path == "/api/me/data":
                return self.json(accounts.put_data(uid, raw))
            if path == "/api/state":
                state = clean_state(raw)
                accounts.put_state(uid, state)
                return self.json(state)
            return self.json({"error": "not found"}, 404)
        except accounts.AuthError as e:
            return self.json({"error": str(e)}, e.status)

    def public_get(self, u, qs):
        """Routes that differ on the public site. Returns True when the request was answered."""
        user = self.current_user()
        if u.path in ("/terms", "/privacy", "/disclaimer", "/legal"):
            self.page("legal.html")
            return True
        if u.path == "/verify":
            ok = accounts.verify((qs.get("token") or [""])[0])
            self.send_response(302)
            self.send_header("Location", "/?verified=%d" % ok)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return True
        if u.path in ("/", "/index.html"):
            self.app_page(user) if user else self.page("welcome.html")
            return True
        if u.path == "/api/me":
            self.json({"user": user} if user else {"error": "not logged in"}, 200 if user else 401)
            return True
        # owner-only features of the personal app are not part of the website
        if (u.path.startswith(("/api/broker", "/api/alerts", "/snap/")) or u.path in ("/share", "/broker.js", "/portfolio.js")):
            self.json({"error": "not found"}, 404)
            return True
        if u.path.startswith("/api/") and not user:
            self.json({"error": "Please log in."}, 401)
            return True
        if u.path == "/api/me/export":
            body = json.dumps(accounts.export(user["id"]), indent=1).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Disposition", 'attachment; filename="pulse-account-data.json"')
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return True
        if u.path == "/api/state":
            self.json(accounts.get_state(user["id"]))
            return True
        return False

    def log_message(self, *a):
        pass

    def send(self, code, body, ctype):
        gz = len(body) > 1400 and "gzip" in (self.headers.get("Accept-Encoding") or "")
        if gz:                                       # compress pages and data: much smaller, faster to load
            body = gzip.compress(body, 5)
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        if gz:
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def json(self, obj, code=200):
        self.send(code, json.dumps(obj, separators=(",", ":")).encode(), "application/json")

    def broker_ok(self, post):
        """Brokerage requests must come from this app's own page: right host, right origin, and our header.
        Other websites open in the browser can't add the header without a preflight check this server never approves."""
        host = (self.headers.get("Host") or "").lower()
        if host not in ("localhost:%d" % PORT, "127.0.0.1:%d" % PORT):
            return False
        if self.headers.get("X-Pulse") != "1" and self.headers.get("X-AlphaPulse") != "1":    # the second: pages opened before the rename
            return False
        if post and (self.headers.get("Origin") or "") not in ("http://localhost:%d" % PORT, "http://127.0.0.1:%d" % PORT):
            return False
        return True

    def broker_reply(self, fn, *a):
        try:
            return self.json(fn(*a))
        except (broker.BrokerError, recurring.PlanError) as e:
            return self.json({"error": str(e)}, e.status if 400 <= e.status < 600 else 400)

    def do_POST(self):
        if PUBLIC:
            return self.public_post()
        if self.path == "/api/paper":
            size = int(self.headers.get("Content-Length") or 0)
            if not self.broker_ok(True) or not 0 < size <= PAPER_MAX:
                return self.json({"error": "not allowed"}, 403)
            try:
                raw = json.loads(self.rfile.read(size))
            except ValueError:
                return self.json({"error": "That is not a practice account."}, 400)
            code, body = paper_save(raw if isinstance(raw, dict) else {})
            return self.json(body, code)
        if self.path.startswith("/api/broker/"):
            if not self.broker_ok(True):
                return self.json({"error": "not allowed"}, 403)
            size = int(self.headers.get("Content-Length") or 0)
            try:
                raw = json.loads(self.rfile.read(size)) if 0 < size <= 4000 else {}
            except Exception:
                raw = {}
            if not isinstance(raw, dict):
                raw = {}
            acts = {"/api/broker/preview": preview_order, "/api/broker/recurring": recurring_act,
                    "/api/broker/order": place_order, "/api/broker/order-check": broker.order_check, "/api/broker/cancel": broker.cancel,
                    "/api/broker/mode": broker.set_mode, "/api/broker/reveal": lambda r: reveal_keys(),
                    "/api/broker/keys": broker.save_keys, "/api/broker/forget": broker.remove_keys}
            if self.path not in acts:
                return self.json({"error": "not found"}, 404)
            return self.broker_reply(acts[self.path], raw)
        try:
            origin = self.headers.get("Origin") or ""
            ok = (not origin) or re.match(r"https?://(localhost|127\.0\.0\.1)(:\d+)?$", origin)
            size = int(self.headers.get("Content-Length") or 0)
            posts = {"/api/state": save_state, "/api/alerts/settings": alert_settings, "/api/alerts/test": lambda raw: alert_test()}
            if self.path not in posts or not ok or not 0 < size <= 80000:
                return self.json({"error": "not allowed"}, 400)
            return self.json(posts[self.path](json.loads(self.rfile.read(size))))
        except Exception:
            try:
                self.json({"error": "could not save"}, 400)
            except Exception:
                pass

    def stream(self, syms):
        """Push quotes to the page as they change (Server-Sent Events), instead of the page asking."""
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        self.wfile.write(b"retry: 3000\n\n")
        self.wfile.flush()
        last, sent, start = None, 0.0, time.time()
        while time.time() - start < 600:             # the page reconnects by itself after ten minutes
            _last_hit[0] = time.time()
            if not PUBLIC:                           # Alpaca data is licensed to you alone, never served on the public site
                feed.market.request(syms)
            live = feed.market.live() and not PUBLIC
            r = attempt(quotes, syms, 4 if live else 1.5, QUOTE_STALE)   # with the stream on, CNBC is only the base and the fallback
            st = None
            if r:
                if not PUBLIC:
                    r["paperRev"] = paper_get()["rev"]     # so every window picks up a change to the practice account
                key = json.dumps([(q["symbol"], q["price"], q.get("volume"), q.get("time"), (q.get("ext") or {}).get("price"), q.get("bid"), q.get("ask"))
                                  for q in r["quotes"]] + [r["feed"]["state"], r["feed"]["error"], r.get("paperRev")])
                if key != last or time.time() - sent > 10:   # a heartbeat at least every 10 s, so the page can tell a quiet market from a dead stream
                    self.wfile.write(("data: " + json.dumps(r, separators=(",", ":")) + "\n\n").encode())
                    self.wfile.flush()
                    last, sent = key, time.time()
                st = next((q.get("status") for q in r["quotes"]), None)
            else:
                self.wfile.write(b": waiting for data\n\n")
                self.wfile.flush()
            ny = ny_now()
            busy = trading_day(ny.date()) and 4 <= ny.hour < 20
            with _paper_cv:                          # a practice-account change wakes the stream early
                _paper_cv.wait((0.5 if live else 1) if st == "REG_MKT" else (1 if live else 3) if busy else 10 if live else 30)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        qs = urllib.parse.parse_qs(u.query)
        arg = lambda k: (qs.get(k) or [""])[0].strip()
        bget = {"/api/broker/status": broker.status, "/api/broker/portfolio": broker.portfolio, "/api/broker/orders": broker.orders,
                "/api/broker/summary": lambda: broker.summary(arg("fresh") == "1"), "/api/broker/performance": lambda: broker.performance(arg("period").upper()),
                "/api/broker/recurring": recurring_view,
                "/api/broker/events": lambda: dict(feed.trades.since(int(arg("since")) if arg("since").isdigit() else 0), started=feed.trades.start() or True)}
        if u.path in bget and not PUBLIC:
            if not self.broker_ok(False):
                return self.json({"error": "not allowed"}, 403)
            return self.broker_reply(bget[u.path])
        if u.path.startswith("/api/"):
            _last_hit[0] = time.time()
        if PUBLIC:
            try:
                if self.public_get(u, qs):
                    return
            except (BrokenPipeError, ConnectionResetError):
                return
        try:
            if u.path == "/api/paper" and not PUBLIC:
                if not self.broker_ok(False):
                    return self.json({"error": "not allowed"}, 403)
                return self.json(paper_get())
            if u.path == "/api/stream":
                syms = clean_symbols(arg("symbols"))
                return self.stream(syms) if syms else self.json({"error": "no symbols"}, 400)
            if u.path == "/api/marketnews":
                return self.json(market_news())
            if u.path == "/api/feed":
                return self.json(feed_health())
            if u.path in ("/", "/index.html", "/share"):
                name = os.path.join("share", "Pulse.html") if u.path == "/share" else "index.html"
                with open(os.path.join(ROOT, name), "rb") as f:
                    return self.send(200, f.read(), "text/html; charset=utf-8")
            if u.path.startswith("/snap/") and u.path.endswith(".json") and SNAP_FILE_RE.match(u.path[6:-5]):
                with open(os.path.join(ROOT, "share", "snap", u.path[6:]), "rb") as f:
                    return self.send(200, f.read(), "application/json")
            if u.path in ("/paper.js", "/guide.js", "/broker.js", "/portfolio.js", "/workspace.js", "/world.js"):
                with open(os.path.join(ROOT, u.path[1:]), "rb") as f:
                    return self.send(200, f.read(), "text/javascript; charset=utf-8")
            if u.path == "/api/quotes":
                syms = clean_symbols(arg("symbols"))
                if not syms:
                    return self.json({"error": "no symbols"}, 400)
                if not PUBLIC:
                    feed.market.request(syms)
                return self.json(dict(quotes(syms, 1.5, QUOTE_STALE), **({} if PUBLIC else {"paperRev": paper_get()["rev"]})))
            if u.path == "/api/search":
                q = arg("q")[:40]
                return self.json(search(q) if q else {"results": []})
            if u.path == "/api/macro":
                return self.json(macro())
            if u.path == "/api/state":
                return self.json(load_state())
            if u.path == "/api/alerts":
                return self.json(alerts_view(int(arg("since")) if arg("since").isdigit() else 0))
            if u.path == "/api/market":
                return self.json(market())
            if u.path == "/api/world":
                if not world.valid(arg("part"), arg("cat")):
                    return self.json({"error": "unknown part"}, 400)
                return self.json(world.reply(arg("part"), arg("cat")))
            if u.path == "/api/screener":
                return self.json(screener(qs))
            if u.path == "/api/options":
                syms = clean_symbols(arg("symbol"))
                if not syms:
                    return self.json({"error": "bad symbol"}, 400)
                return self.json(options(syms[0], arg("expiry")[:10], arg("strikes")[:200]))
            routes = {"/api/company": company, "/api/events": lambda s: {"symbol": s, "events": event_dates(s)},
                      "/api/news": news, "/api/profile": profile, "/api/premium": premium,
                      "/api/insight": insight_cached, "/api/check": check}
            if u.path == "/api/chart" or u.path in routes:
                syms = clean_symbols(arg("symbol"))
                if not syms:
                    return self.json({"error": "bad symbol"}, 400)
                if u.path == "/api/chart":
                    rng = arg("range") if arg("range") in RANGES else "1D"
                    return self.json(chart(syms[0], rng))
                return self.json(routes[u.path](syms[0]))
            self.json({"error": "not found"}, 404)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:
            try:
                self.json({"error": "upstream data source failed: %s" % type(e).__name__}, 502)
            except Exception:
                pass


def preview_order(raw):
    """An order review; one started from a due recurring buy carries a link to it, recorded when it is placed."""
    tag = recurring.check_due(raw["plan"], raw, broker.mode_now(), ny_now(), trading_day) if raw.get("plan") else None
    return broker.preview(raw, broker_price, tag=tag)


def place_order(raw):
    return broker.place(raw, on_placed=recurring.mark_placed, last_price=broker_price)


def recurring_view():
    return recurring.view(broker.mode_now(), ny_now(), trading_day)


def recurring_act(raw):
    return recurring.act(raw, broker.mode_now(), broker.limits()["maxOrderValue"], ny_now(), trading_day)


def broker_price(sym):
    """The price an order is checked against: the last trade (Alpaca stream, CNBC or Nasdaq), the bid and ask,
    and for each how old it is. age is seconds since the price source last answered (a live stream answers as
    trades happen); tradeAge is seconds since the last trade itself; quoteAge is seconds since the bid and ask
    were set (the stream's own quote time, or when Nasdaq answered); realTime is False when the source says
    its price is delayed. The freshest real-time bid and ask is used."""
    r = attempt(quotes, [sym])
    q = (r or {}).get("quotes", [None])[0] if (r or {}).get("quotes") else None
    c = attempt(check, sym) or {}
    if not q and c.get("price") is None:
        return None
    now = time.time() * 1000
    if q:
        src = q.get("src") or {}
        streamed = src.get("how") == "streamed"
        price, name = q.get("price"), src.get("name") or "CNBC"
        age = 0.0 if streamed else (r.get("baseAge") or 0.0)      # a live stream delivers trades as they happen
        real = True if streamed else src.get("realTime")
        trade_age = (now - src["t"]) / 1000 if src.get("t") else None
    else:
        price, name, age, trade_age = c.get("price"), "Nasdaq", c.get("age") or 0.0, None
        real = c.get("realTime")
    books = []                                                   # (age in seconds, bid, ask)
    if c.get("bid") and c.get("ask") and c.get("realTime") is not False:
        books.append((c.get("age") or 0.0, c["bid"], c["ask"]))
    if q and q.get("bid") and q.get("ask") and q.get("quoteT"):
        books.append((max(0.0, (now - q["quoteT"]) / 1000), q["bid"], q["ask"]))
    bid = ask = quote_age = None
    if books:
        quote_age, bid, ask = min(books)
    return {"price": price, "bid": bid, "ask": ask, "src": name, "realTime": None if real is None else bool(real),
            "age": round(age, 1), "tradeAge": round(trade_age, 1) if trade_age is not None else None,
            "quoteAge": round(quote_age, 1) if quote_age is not None else None}


def reveal_keys():
    broker.ensure_template()
    subprocess.Popen(["open", "-R", broker.KEYS_PATH])     # shows the keys file in Finder
    return {"ok": True}


world.use(sys.modules[__name__])        # the World view's sources share this module's cache, feed reader and quotes


if __name__ == "__main__":
    class Server(ThreadingHTTPServer):
        def handle_error(self, request, client_address):
            # A browser closing a connection (a page reload, a stream reconnecting) is normal, not an error.
            if isinstance(sys.exc_info()[1], (ConnectionResetError, BrokenPipeError, ConnectionAbortedError)):
                return
            super().handle_error(request, client_address)
    if PUBLIC:
        accounts.init()
    srv = Server((HOST, PORT), Handler)
    srv.daemon_threads = True
    threading.Thread(target=close_logger, daemon=True).start()
    threading.Thread(target=prewarm, daemon=True).start()
    if not PUBLIC:                                   # Mac and phone alerts belong to the personal app
        threading.Thread(target=alert_loop, daemon=True).start()
        feed.trades.start()                          # order updates from Alpaca, once keys are set up
    print("Pulse %s running at http://%s:%d  (Ctrl+C to stop)" % ("website" if PUBLIC else "app", "localhost" if HOST == "127.0.0.1" else HOST, PORT), flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
