#!/usr/bin/env python3
"""Build share/AlphaPulse.html: a self-contained copy of the page with a saved
snapshot of market data, for places that cannot reach the live data server.

    python3 make_share.py              # the five default tickers, everything in one page
    python3 make_share.py NVDA NFLX    # or name your own
    python3 make_share.py --split      # small page + one data file per ticker in share/snap/,
                                       # which must then be published alongside the page
"""
import json
import os
import re
import sys
import time

import server

SPLIT = "--split" in sys.argv
SYMS = [s.upper() for s in sys.argv[1:] if not s.startswith("--")] or ["NVDA", "TSLA", "AAPL", "MSFT", "AMZN"]
here = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(here, "index.html"), encoding="utf-8") as f:
    src = f.read()
style = re.search(r"<style>.*?</style>", src, re.S).group(0)
body = re.search(r"<body>(.*)</body>", src, re.S).group(1)
# The brokerage section trades a real account through this computer, so the shared copy leaves it out.
body = re.sub(r'\s*<section class="card" id="sec-broker".*?</section>', "", body, flags=re.S).replace('<script src="broker.js"></script>', "")
# So do the brokerage portfolio and order history, which read that same account.
body = re.sub(r'\s*<section class="card" id="sec-(pf-\w+|orders)".*?</section>', "", body, flags=re.S).replace('<script src="portfolio.js"></script>', "")

snap = {"savedAt": int(time.time() * 1000), "split": SPLIT, "quotes": {}, "data": {}}
per = {}      # each ticker's data goes in its own file, loaded when the ticker is opened
for q in server.quotes(SYMS)["quotes"]:
    snap["quotes"][q["symbol"]] = q
for s in snap["quotes"]:
    real, snap["data"] = snap["data"], {}
    for r in server.RANGES:
        c = server.chart(s, r)
        if r == "1D" and len(c["bars"]) > 1:     # a 60-point line for Home, so it needn't load every stock's file
            b = c["bars"]
            snap.setdefault("spark", {})[s] = [b[round(i * (len(b) - 1) / 59)]["c"] for i in range(60)]
        if c["intraday"]:                     # keep the page small: no candles on minute bars
            for b in c["bars"]:
                for k in ("o", "h", "l"):
                    b.pop(k, None)
        snap["data"]["chart:%s:%s" % (s, r)] = c
    snap["data"]["insight:" + s] = server.insight(s)
    snap["data"]["company:" + s] = server.company(s)
    opt = server.attempt(server.options, s)
    if opt:
        snap["data"]["options:" + s] = opt
    snap["data"]["events:" + s] = {"symbol": s, "events": server.attempt(server.event_dates, s) or []}
    snap["data"]["news:" + s] = server.news(s)
    snap["data"]["profile:" + s] = server.profile(s)
    snap["data"]["premium:" + s] = server.premium(s)
    per[s], snap["data"] = snap["data"], real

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


dir_rows = server.attempt(directory) or []
if dir_rows:
    snap["dir"] = True
snap["data"]["macro:"] = server.macro()
snap["data"]["market:"] = server.market()
snap["data"]["marketnews:"] = server.market_news()
if not SPLIT:                                  # one self-contained page
    for data in per.values():
        snap["data"].update(data)
    per = {}

blob = json.dumps(snap, separators=(",", ":")).replace("</", "<\\/")
out = ('<title>Pulse</title>\n<meta name="claude:viewport-fit-sides" content="cover">\n'
       + style + "\n<script>window.ALPHAPULSE_SNAPSHOT=" + blob + ";</script>\n"
       + body.strip() + "\n")
os.makedirs(os.path.join(here, "share", "snap"), exist_ok=True)
for s, data in per.items():
    with open(os.path.join(here, "share", "snap", s + ".json"), "w", encoding="utf-8") as f:
        json.dump({"symbol": s, "data": data}, f, separators=(",", ":"))
if dir_rows:                                   # loaded by the page on the first search
    with open(os.path.join(here, "share", "snap", "symbols.json"), "w", encoding="utf-8") as f:
        json.dump(dir_rows, f, separators=(",", ":"))
dest = os.path.join(here, "share", "AlphaPulse.html")
with open(dest, "w", encoding="utf-8") as f:
    f.write(out)
print("wrote share/AlphaPulse.html, %d KB%s: %s" % (
    len(out) // 1024, ", plus share/snap/<ticker>.json" if SPLIT else "", ", ".join(snap["quotes"])))
print("search directory: %d US-listed stocks and ETFs in share/snap/symbols.json" % len(dir_rows) if dir_rows
      else "search directory: could not be fetched, search covers only the saved tickers")
