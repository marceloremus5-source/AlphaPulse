#!/usr/bin/env python3
"""Build share/Pulse.html: a copy of the page with a saved snapshot of market data, for places that cannot
reach the live data server.

    python3 make_share.py              # the five default tickers, everything in one page
    python3 make_share.py NVDA NFLX    # or name your own
    python3 make_share.py --split      # small page + data files in share/snap/, loaded as they are needed,
                                       # which must then be published alongside the page

With --split each ticker gets three kinds of file, so opening a stock fetches only what is on screen:
    snap/<T>.json          outlook, events, news, profile, Barron's and MarketWatch
    snap/<T>.<range>.json  one chart range (1D, 1W, ...)
    snap/<T>.more.json     company details and the options chain (Research and Trade)
plus snap/symbols.json, every US-listed symbol, for search, and snap/world.json, everything the World view shows
(news themes, world prices, the economy, prediction-market odds, headlines for each area, the calendar, internet
trends, disaster alerts and the source list), loaded when World is opened.

The shared copy is public to anyone with its link, so the writer only copies the data kinds it knows to be
market data, and refuses to write if a field that could hold personal data (a cost, a position, an alert, a
key or an account) turns up anywhere in it.
"""
import glob
import json
import os
import re
import sys
import time

import server
import world      # the module server set up on import

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_SYMS = ["NVDA", "TSLA", "AAPL", "MSFT", "AMZN"]

# The page shows at most 80 headlines in a list, and never reads where a feed item came through ("via").
NEWS_MAX = 80
WORLD_NEWS_MAX = 40       # per World area: the page lists 12 and more on request; 16 areas of 80 would double the file

# Only these kinds of data go into the shared copy, and no field anywhere in it may be named like personal data.
SYM = r"[A-Z0-9][A-Z0-9.\-]{0,9}"
DATA_KEY = re.compile(r"^(chart:%s:(%s)|(insight|company|options|events|news|profile|premium):%s|macro:|market:|marketnews:"
                      r"|world:(%s)|world:news:(%s))$"
                      % (SYM, "|".join(map(re.escape, server.RANGES)), SYM, "|".join(world.PARTS), "|".join(world.CAT)))
SNAP_KEYS = {"savedAt", "split", "quotes", "data", "reads", "spark", "dir", "world"}
PRIVATE = {"cost", "costbasis", "basis", "avgcost", "position", "positions", "holding", "holdings", "cash", "buyingpower",
           "alert", "alerts", "ntfy", "ntfytopic", "topic", "key", "keys", "apikey", "secret", "secretkey", "token",
           "accesstoken", "account", "accounts", "accountid", "password", "email", "user", "username", "watchlist"}


class Refused(Exception):
    """The snapshot holds something that must not be published."""


def page_parts():
    """The live page's styles and body, minus the brokerage parts, which trade or read a real account."""
    with open(os.path.join(HERE, "index.html"), encoding="utf-8") as f:
        src = f.read()
    style = re.search(r"<style>.*?</style>", src, re.S).group(0)
    body = re.search(r"<body>(.*)</body>", src, re.S).group(1)
    body = re.sub(r'\s*<section class="card" id="sec-broker".*?</section>', "", body, flags=re.S).replace('<script src="broker.js"></script>', "")
    body = re.sub(r'\s*<section class="card" id="sec-(pf-\w+|orders)".*?</section>', "", body, flags=re.S).replace('<script src="portfolio.js"></script>', "")
    return style, body


def trim_news(d, limit=NEWS_MAX):
    """Headlines as the page shows them: at most limit per list, without the unused "via" field."""
    if not isinstance(d, dict):
        return d
    d = dict(d)
    for k in ("items", "filings"):
        if isinstance(d.get(k), list):
            d[k] = [{f: v for f, v in i.items() if f != "via"} for i in d[k][:limit]]
    return d


def world_snapshot():
    """What the World view shows: each part, and the headlines for every area. The news themes go first, since they
    read every feed once and the areas reuse what they read; the source list goes last, so it shows how each feed
    answered while the rest was saved. A part that fails is left out, and the page says it isn't saved."""
    out = {}
    def put(key, part, cat=""):
        d = server.attempt(world.reply, part, cat)
        if d:
            out[key] = d
    for part in world.PARTS:
        if part != "sources":
            put("world:" + part, part)
    for cat in world.CAT:
        put("world:news:" + cat, "news", cat)
    put("world:sources", "sources")
    for k, d in out.items():
        if k.startswith("world:news:"):
            out[k] = trim_news(d, WORLD_NEWS_MAX)
        elif k == "world:drivers":
            out[k] = dict(d, themes=[trim_news(t) for t in d.get("themes", [])])
    return out


def check(x, where):
    """Refuse a field named like personal data anywhere in x."""
    if isinstance(x, dict):
        for k, v in x.items():
            if re.sub(r"[_\-\s]", "", str(k)).lower() in PRIVATE:
                raise Refused("%s has a field named %r, which could be personal data" % (where, k))
            check(v, "%s.%s" % (where, k))
    elif isinstance(x, list):
        for v in x:
            check(v, where + "[]")


def check_snapshot(snap, files):
    """The snapshot and its files hold only known kinds of market data, and nothing named like personal data."""
    extra = set(snap) - SNAP_KEYS
    if extra:
        raise Refused("unexpected snapshot parts: " + ", ".join(sorted(extra)))
    for name, data in [("the page", snap.get("data", {}))] + [("snap/%s.json" % n, d) for n, d in files.items()]:
        bad = [k for k in data if not DATA_KEY.match(k)]
        if bad:
            raise Refused("%s holds data kinds it shouldn't: %s" % (name, ", ".join(bad)))
    check(snap, "the snapshot")
    for n, d in files.items():
        check(d, "snap/%s.json" % n)


def build(syms, split):
    """Fetch everything the page shows for these tickers. Returns the snapshot and, when split, its files."""
    # Split mode 2: per-range chart files and a research file (the page also reads mode 1, one file per ticker).
    snap = {"savedAt": int(time.time() * 1000), "split": 2 if split else False, "quotes": {}, "data": {}, "reads": {}}
    files = {}    # file name (without .json) -> {data key: reply}
    for q in server.quotes(syms)["quotes"]:
        snap["quotes"][q["symbol"]] = q
    for s in snap["quotes"]:
        core, more = {}, {}
        for r in server.RANGES:
            c = server.chart(s, r)
            if r == "1D" and len(c["bars"]) > 1:     # a 60-point line for Home, so it needn't load every stock's file
                b = c["bars"]
                snap.setdefault("spark", {})[s] = [b[round(i * (len(b) - 1) / 59)]["c"] for i in range(60)]
            if c["intraday"]:                     # keep the page small: no candles on minute bars
                for b in c["bars"]:
                    for k in ("o", "h", "l"):
                        b.pop(k, None)
            files["%s.%s" % (s, r)] = {"chart:%s:%s" % (s, r): c}
        core["insight:" + s] = server.insight(s)
        read = ((core["insight:" + s] or {}).get("outlook") or {}).get("read")
        if read:                                  # Home's outlook tag for every saved stock, before its file loads
            snap["reads"][s] = read
        more["company:" + s] = server.company(s)
        opt = server.attempt(server.options, s)
        if opt:
            more["options:" + s] = opt
        core["events:" + s] = {"symbol": s, "events": server.attempt(server.event_dates, s) or []}
        core["news:" + s] = trim_news(server.news(s))
        core["profile:" + s] = server.profile(s)
        core["premium:" + s] = server.premium(s)
        files[s], files[s + ".more"] = core, more
    snap["data"]["macro:"] = server.macro()
    snap["data"]["market:"] = server.market()
    snap["data"]["marketnews:"] = trim_news(server.market_news())
    w = world_snapshot()
    if w:
        files["world"] = w
        if split:
            snap["world"] = True                   # the page fetches snap/world.json when World opens
    if not split:                                  # one self-contained page
        for data in files.values():
            snap["data"].update(data)
        files = {}
    return snap, files


def directory():
    """Every US-listed stock (NYSE, NYSE American, Nasdaq) and ETF, as [symbol, name, exchange], for search."""
    base, out = "https://www.nasdaqtrader.com/dynamic/SymDir/", {}
    etf_ex = {"N": "NYSE", "A": "NYSE American", "P": "NYSE Arca", "Z": "Cboe", "V": "IEX"}
    skip = re.compile(r"\b(warrants?|units?|rights?)\b", re.I)
    for name, sym_col, ex_col, etf_col, test_col in (("nasdaqlisted.txt", 0, None, 6, 3),
                                                     ("otherlisted.txt", 0, 2, 4, 6)):
        txt = server.fetch(base + name, 3600, 20)
        txt = txt.decode() if isinstance(txt, bytes) else txt
        for line in txt.splitlines()[1:]:
            c = line.split("|")
            if len(c) < 7 or c[0].startswith("File Creation"):
                continue
            sym = c[sym_col].strip()
            etf = c[etf_col] == "Y"
            if etf:                                   # funds (SPY, QQQ, VOO) are searchable too, marked as ETFs
                e = "NASDAQ" if ex_col is None else etf_ex.get(c[ex_col])
                ex = e + " · ETF" if e else None
            else:
                ex = "NASDAQ" if ex_col is None else {"N": "NYSE", "A": "NYSE American"}.get(c[ex_col])
            if not ex or c[test_col] == "Y" or not server.SYM_RE.match(sym):
                continue
            nm = c[1].split(" - ")[0].strip()
            if skip.search(nm):
                continue
            nm = re.sub(r"\s+(Common Stock|Common Shares|Ordinary Shares|Class [A-Z] Common Stock)$", "", nm, flags=re.I)
            out[sym] = [sym, nm, ex]
    return sorted(out.values())


def page(style, body, snap):
    blob = json.dumps(snap, separators=(",", ":")).replace("</", "<\\/")
    return ('<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
            '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
            '<title>Pulse</title>\n<meta name="claude:viewport-fit-sides" content="cover">\n'
            + style + "\n<script>window.PULSE_SNAPSHOT=" + blob + ";</script>\n</head>\n<body>\n"
            + body.strip() + "\n</body>\n</html>\n"), len(blob)


def main(argv):
    split = "--split" in argv
    syms = [s.upper() for s in argv if not s.startswith("--")] or DEFAULT_SYMS
    style, body = page_parts()
    snap, files = build(syms, split)
    try:
        check_snapshot(snap, files)
    except Refused as e:
        sys.exit("Not writing the shared copy: %s." % e)

    # The search directory: fetched fresh, or the one saved by an earlier run if the fetch fails. The page asks for
    # it only when the snapshot says it ships (dir), and only a split build ships files beside the page.
    snap_dir = os.path.join(HERE, "share", "snap")
    os.makedirs(snap_dir, exist_ok=True)
    sym_path = os.path.join(snap_dir, "symbols.json")
    dir_rows = (server.attempt(directory) or []) if split else []
    if dir_rows:
        with open(sym_path, "w", encoding="utf-8") as f:
            json.dump(dir_rows, f, separators=(",", ":"))
    if split and os.path.exists(sym_path):
        snap["dir"] = True
    dir_note = ("%d US-listed stocks and ETFs in share/snap/symbols.json" % len(dir_rows) if dir_rows
                else "could not be fetched; reusing the saved share/snap/symbols.json" if snap.get("dir")
                else "not included; search covers only the saved tickers")

    out, blob_len = page(style, body, snap)
    # Data files from earlier builds that this one doesn't replace are removed, so nothing stale ships beside the page.
    keep = {n + ".json" for n in files} | {"symbols.json"}
    for old in glob.glob(os.path.join(snap_dir, "*.json")):
        if os.path.basename(old) not in keep:
            os.remove(old)
    for n, data in files.items():
        with open(os.path.join(snap_dir, n + ".json"), "w", encoding="utf-8") as f:
            json.dump({"data": data}, f, separators=(",", ":"))
    with open(os.path.join(HERE, "share", "Pulse.html"), "w", encoding="utf-8") as f:
        f.write(out)
    print("wrote share/Pulse.html, %d KB (snapshot %d KB)%s: %s" % (
        len(out) // 1024, blob_len // 1024, ", plus %d files in share/snap/" % len(files) if split else "",
        ", ".join(snap["quotes"])))
    print("search directory: " + dir_note)


if __name__ == "__main__":
    main(sys.argv[1:])
