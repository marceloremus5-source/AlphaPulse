"""World: the news, prices, numbers, odds and trends that move markets beyond any single stock.

Every source here is free and public and needs no key or account. server.py hands itself in at start-up
(use(server)), so this module shares its cache, feed reader and quote source instead of keeping its own.

The page asks for one part at a time:  GET /api/world?part=<part>[&cat=<category>]
  drivers   the themes in the headlines right now (keyword matching, not a forecast), with related prices
  prices    futures, world indexes, Treasury yields, energy, metals, farm goods, currencies, crypto and funds
  econ      US inflation, jobs, rates, mortgages and debt, plus growth and inflation by country
  odds      real-money prediction markets (Kalshi, Polymarket) on the Fed, the economy, politics and more
  news      headlines for one category (cat=world, politics, energy, ...)
  trends    what people are searching, reading and talking about
  hazards   significant earthquakes, disaster alerts and active hurricanes
  calendar  Fed meetings, economic releases, big companies' earnings and IPOs
  sources   every source, whether it answered last time, and the free ones left out
API.md describes the replies.
"""
import csv
import datetime as dt
import html as htmllib
import io
import json
import re
import threading
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, wait
from xml.etree import ElementTree as ET

S = None                # the server module, handed in by use()


def use(server):
    global S
    S = server


_pool = ThreadPoolExecutor(max_workers=16)
_inner = ThreadPoolExecutor(max_workers=8)     # for work started from inside a _pool job, which must never wait on _pool


def now_ms():
    return int(time.time() * 1000)


# ----------------------------------------------------------------- news sources

def cnbc(n):
    return "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=%d" % n


def gnews(section):
    return "https://news.google.com/rss/headlines/section/topic/%s?hl=en-US&gl=US&ceid=US:en" % section


def dive(site):
    return "https://www.%s.com/feeds/news/" % site


SEC = "sec"             # stands for server.SEC_UA, which the SEC asks automated clients to send

# key, title, what it covers, related prices (symbols on the price board), hours of headlines to keep
CATS = [
    ("world", "World & conflict", "Wars, diplomacy and world affairs", ["ITA", "@CL.1", "@GC.1", ".VIX"], 72),
    ("defense", "Defense & security", "Militaries, Pentagon contracts and cyber threats", ["ITA", "CIBR"], 168),
    ("politics", "US politics", "The White House, Congress, the courts and elections", [".DXY", ".VIX", "US10Y"], 72),
    ("policy", "Policy & regulators", "Presidential actions, trade, sanctions and the agencies that police markets",
     ["FXI", "EEM", ".DXY"], 240),
    ("economy", "Central banks & economy", "The Fed and other central banks, inflation, jobs and growth",
     ["US2Y", "US10Y", ".DXY", "@GC.1"], 168),
    ("tech", "Technology & AI", "AI, chips, software and the big tech companies", ["XLK", "SMH"], 72),
    ("media", "Media & telecom", "Streaming, entertainment, advertising and telecoms", ["XLC"], 72),
    ("consumer", "Consumer & retail", "Shoppers, stores, restaurants and travel", ["XLY", "XLP"], 120),
    ("autos", "Autos & EVs", "Carmakers, electric vehicles and self-driving", ["CARZ"], 120),
    ("energy", "Energy & utilities", "Oil, gas, power and the companies that produce it", ["XLE", "@CL.1", "@NG.1", "XLU"], 120),
    ("finance", "Banks, deals & finance", "Banks, lenders, payments, deals and earnings", ["XLF", "KRE", "HYG"], 72),
    ("health", "Health & biotech", "Drugmakers, biotech, regulators and outbreaks", ["XLV", "XBI"], 120),
    ("industrials", "Industry, transport & space", "Factories, freight, shipping, airlines and space", ["XLI", "JETS", "BDRY"], 120),
    ("materials", "Materials, mining & farming", "Metals, mining, chemicals, crops and fertilizer",
     ["XLB", "@HG.1", "@GC.1", "@W.1"], 168),
    ("realestate", "Real estate & housing", "Home sales, mortgages, builders and commercial property", ["XLRE", "XHB", "US10Y"], 168),
    ("crypto", "Crypto", "Bitcoin, other coins and the companies around them", ["BTC.CM=", "ETH.CM=", "IBIT"], 72),
]
CAT = {c[0]: c for c in CATS}

# category, publisher (None: each story names its own), label, address, user agent
FEEDS = [
    ("world", "BBC", "BBC World", "https://feeds.bbci.co.uk/news/world/rss.xml", None),
    ("world", "Al Jazeera", "Al Jazeera", "https://www.aljazeera.com/xml/rss/all.xml", None),
    ("world", "NPR", "NPR World", "https://feeds.npr.org/1004/rss.xml", None),
    ("world", "The Guardian", "The Guardian World", "https://www.theguardian.com/world/rss", None),
    ("world", "The New York Times", "NYT World", "https://rss.nytimes.com/services/xml/rss/nyt/World.xml", None),
    ("world", "The Wall Street Journal", "WSJ World", "https://feeds.content.dowjones.io/public/rss/RSSWorldNews", None),
    ("world", "Financial Times", "FT World", "https://www.ft.com/world?format=rss", None),
    ("world", "CNBC", "CNBC World", cnbc(100727362), None),
    ("world", "France 24", "France 24", "https://www.france24.com/en/rss", None),
    ("world", "DW", "DW", "https://rss.dw.com/rdf/rss-en-all", None),
    ("world", "UN News", "UN News", "https://news.un.org/feed/subscribe/en/news/all/rss.xml", None),
    ("world", None, "Google News: World", gnews("WORLD"), None),
    ("world", "The Economist", "The Economist: International", "https://www.economist.com/international/rss.xml", None),
    ("world", "Foreign Policy", "Foreign Policy", "https://foreignpolicy.com/feed/", None),
    ("world", "Crisis Group", "International Crisis Group", "https://www.crisisgroup.org/rss", None),

    ("defense", "Defense News", "Defense News", "https://www.defensenews.com/arc/outboundfeeds/rss/?outputType=xml", None),
    ("defense", "Breaking Defense", "Breaking Defense", "https://breakingdefense.com/feed/", None),
    ("defense", "War on the Rocks", "War on the Rocks", "https://warontherocks.com/feed/", None),
    ("defense", "US Department of Defense", "Pentagon contract awards",
     "https://www.defense.gov/DesktopModules/ArticleCS/RSS.ashx?ContentType=400&Site=945&max=10", None),
    ("defense", "CISA", "CISA cybersecurity advisories", "https://www.cisa.gov/cybersecurity-advisories/all.xml", None),

    ("politics", "NPR", "NPR Politics", "https://feeds.npr.org/1014/rss.xml", None),
    ("politics", "Politico", "Politico", "https://rss.politico.com/politics-news.xml", None),
    ("politics", "Politico", "Politico Economy", "https://rss.politico.com/economy.xml", None),
    ("politics", "The Hill", "The Hill", "https://thehill.com/news/feed/", None),
    ("politics", "The New York Times", "NYT Politics", "https://rss.nytimes.com/services/xml/rss/nyt/Politics.xml", None),
    ("politics", "Fox News", "Fox News Politics", "https://moxie.foxnews.com/google-publisher/politics.xml", None),
    ("politics", "CBS News", "CBS News Politics", "https://www.cbsnews.com/latest/rss/politics", None),
    ("politics", "The Washington Post", "Washington Post Politics", "https://feeds.washingtonpost.com/rss/politics", None),
    ("politics", "Roll Call", "Roll Call", "https://rollcall.com/feed/", None),
    ("politics", "Axios", "Axios", "https://api.axios.com/feed/", None),
    ("politics", "The Wall Street Journal", "WSJ Politics", "https://feeds.content.dowjones.io/public/rss/socialpoliticsfeed", None),
    ("politics", "The Wall Street Journal", "WSJ US News", "https://feeds.content.dowjones.io/public/rss/RSSUSnews", None),
    ("politics", "CNBC", "CNBC Politics", cnbc(10000113), None),
    ("politics", "Bloomberg", "Bloomberg Politics", "https://feeds.bloomberg.com/politics/news.rss", None),
    ("politics", None, "Google News: US", gnews("NATION"), None),

    ("policy", "The White House", "White House presidential actions", "https://www.whitehouse.gov/presidential-actions/feed/", None),
    ("policy", "USTR", "US Trade Representative", "https://ustr.gov/rss.xml", None),
    ("policy", "Justice Department", "Justice Department", "https://www.justice.gov/news/rss?m=1", None),
    ("policy", "SEC", "SEC press releases", "https://www.sec.gov/news/pressreleases.rss", SEC),
    ("policy", "CFTC", "CFTC press releases", "https://www.cftc.gov/RSS/RSSGP/rssgp.xml", None),
    ("policy", "European Commission", "European Commission", "https://ec.europa.eu/commission/presscorner/api/rss?language=en", None),

    ("economy", "Federal Reserve", "Fed press releases", "https://www.federalreserve.gov/feeds/press_all.xml", None),
    ("economy", "Federal Reserve", "Fed speeches", "https://www.federalreserve.gov/feeds/speeches.xml", None),
    ("economy", "ECB", "European Central Bank", "https://www.ecb.europa.eu/rss/press.html", None),
    ("economy", "Bank of England", "Bank of England", "https://www.bankofengland.co.uk/rss/news", None),
    ("economy", "Bank of Japan", "Bank of Japan", "https://www.boj.or.jp/en/rss/whatsnew.xml", None),
    ("economy", "Bank of Canada", "Bank of Canada", "https://www.bankofcanada.ca/content_type/press-releases/feed/", None),
    ("economy", "Reserve Bank of Australia", "Reserve Bank of Australia", "https://www.rba.gov.au/rss/rss-cb-media-releases.xml", None),
    ("economy", "BIS", "Bank for International Settlements", "https://www.bis.org/doclist/all_pressrels.rss", None),
    ("economy", "CNBC", "CNBC Economy", cnbc(20910258), None),
    ("economy", "The Wall Street Journal", "WSJ Economy", "https://feeds.content.dowjones.io/public/rss/socialeconomyfeed", None),
    ("economy", "Bloomberg", "Bloomberg Economics", "https://feeds.bloomberg.com/economics/news.rss", None),
    ("economy", "The Economist", "The Economist: Finance & economics", "https://www.economist.com/finance-and-economics/rss.xml", None),
    ("economy", "Investing.com", "Investing.com Economy", "https://www.investing.com/rss/news_14.rss", None),
    ("economy", "Investing.com", "Investing.com Currencies", "https://www.investing.com/rss/news_1.rss", None),
    ("economy", "Calculated Risk", "Calculated Risk", "https://www.calculatedriskblog.com/feeds/posts/default", None),

    ("tech", "CNBC", "CNBC Tech", cnbc(19854910), None),
    ("tech", "The Wall Street Journal", "WSJ Tech", "https://feeds.content.dowjones.io/public/rss/RSSWSJD", None),
    ("tech", "Bloomberg", "Bloomberg Technology", "https://feeds.bloomberg.com/technology/news.rss", None),
    ("tech", "TechCrunch", "TechCrunch", "https://techcrunch.com/feed/", None),
    ("tech", "The Verge", "The Verge", "https://www.theverge.com/rss/index.xml", None),
    ("tech", "Ars Technica", "Ars Technica", "https://feeds.arstechnica.com/arstechnica/index", None),
    ("tech", "Wired", "Wired", "https://www.wired.com/feed/rss", None),
    ("tech", "MIT Technology Review", "MIT Technology Review", "https://www.technologyreview.com/feed/", None),
    ("tech", "Tom's Hardware", "Tom's Hardware", "https://www.tomshardware.com/feeds/all", None),
    ("tech", "EE Times", "EE Times (chips)", "https://www.eetimes.com/feed/", None),
    ("tech", None, "Google News: Technology", gnews("TECHNOLOGY"), None),

    ("media", "CNBC", "CNBC Media", cnbc(10000110), None),
    ("media", "Deadline", "Deadline", "https://deadline.com/feed/", None),

    ("consumer", "CNBC", "CNBC Retail", cnbc(10000116), None),
    ("consumer", "Retail Dive", "Retail Dive", dive("retaildive"), None),
    ("consumer", "Restaurant Dive", "Restaurant Dive", dive("restaurantdive"), None),
    ("consumer", "Skift", "Skift (travel)", "https://skift.com/feed/", None),

    ("autos", "CNBC", "CNBC Autos", cnbc(10000101), None),
    ("autos", "Electrek", "Electrek", "https://electrek.co/feed/", None),
    ("autos", "InsideEVs", "InsideEVs", "https://insideevs.com/rss/news/all/", None),

    ("energy", "CNBC", "CNBC Energy", cnbc(19836768), None),
    ("energy", "OilPrice.com", "OilPrice.com", "https://oilprice.com/rss/main", None),
    ("energy", "EIA", "EIA Today in Energy", "https://www.eia.gov/rss/todayinenergy.xml", None),
    ("energy", "EIA", "EIA press releases", "https://www.eia.gov/rss/press_rss.xml", None),
    ("energy", "Rigzone", "Rigzone", "https://www.rigzone.com/news/rss/rigzone_latest.aspx", None),
    ("energy", "Utility Dive", "Utility Dive", dive("utilitydive"), None),

    ("finance", "CNBC", "CNBC Finance", cnbc(10000664), None),
    ("finance", "CNBC", "CNBC Earnings", cnbc(15839135), None),
    ("finance", "Banking Dive", "Banking Dive", dive("bankingdive"), None),
    ("finance", "Payments Dive", "Payments Dive", dive("paymentsdive"), None),
    ("finance", "Bloomberg", "Bloomberg Markets", "https://feeds.bloomberg.com/markets/news.rss", None),
    ("finance", "Seeking Alpha", "Seeking Alpha market currents", "https://seekingalpha.com/market_currents.xml", None),
    ("finance", None, "Google News: Business", gnews("BUSINESS"), None),

    ("health", "CNBC", "CNBC Health", cnbc(10000108), None),
    ("health", "STAT", "STAT", "https://www.statnews.com/feed/", None),
    ("health", "BioPharma Dive", "BioPharma Dive", dive("biopharmadive"), None),
    ("health", "FDA", "FDA press releases",
     "https://www.fda.gov/about-fda/contact-fda/stay-informed/rss-feeds/press-releases/rss.xml", None),
    ("health", "WHO", "World Health Organization", "https://www.who.int/rss-feeds/news-english.xml", None),
    ("health", None, "Google News: Health", gnews("HEALTH"), None),

    ("industrials", "Bloomberg", "Bloomberg Industries", "https://feeds.bloomberg.com/industries/news.rss", None),
    ("industrials", "Manufacturing Dive", "Manufacturing Dive", dive("manufacturingdive"), None),
    ("industrials", "Supply Chain Dive", "Supply Chain Dive", dive("supplychaindive"), None),
    ("industrials", "FreightWaves", "FreightWaves", "https://www.freightwaves.com/news/feed", None),
    ("industrials", "gCaptain", "gCaptain (shipping)", "https://gcaptain.com/feed/", None),
    ("industrials", "SpaceNews", "SpaceNews", "https://spacenews.com/feed/", None),
    ("industrials", "Simple Flying", "Simple Flying (airlines)", "https://simpleflying.com/feed/", None),

    ("materials", "Mining.com", "Mining.com", "https://www.mining.com/feed/", None),
    ("materials", "Investing.com", "Investing.com Commodities", "https://www.investing.com/rss/news_11.rss", None),
    ("materials", "Farm Progress", "Farm Progress", "https://www.farmprogress.com/rss.xml", None),

    ("realestate", "CNBC", "CNBC Real Estate", cnbc(10000115), None),
    ("realestate", "HousingWire", "HousingWire", "https://www.housingwire.com/feed/", None),
    ("realestate", "Construction Dive", "Construction Dive", dive("constructiondive"), None),

    ("crypto", "CoinDesk", "CoinDesk", "https://www.coindesk.com/arc/outboundfeeds/rss/", None),
    ("crypto", "Cointelegraph", "Cointelegraph", "https://cointelegraph.com/rss", None),
    ("crypto", "Decrypt", "Decrypt", "https://decrypt.co/feed", None),
]

# The Federal Register's own API: presidential documents, and rules from the agencies that matter most to markets.
FR_API = "https://www.federalregister.gov/api/v1/documents.json?per_page=40&order=newest"
FR_AGENCIES = {
    "trade-representative-office-of-united-states": "US Trade Representative",
    "industry-and-security-bureau": "Commerce (export controls)",
    "foreign-assets-control-office": "Treasury (sanctions)",
    "securities-and-exchange-commission": "SEC",
    "federal-reserve-system": "Federal Reserve",
    "commodity-futures-trading-commission": "CFTC",
}
FR_JOBS = [("policy", "Federal Register: presidential documents", "pres"),
           ("policy", "Federal Register: rules from market regulators", "rules")]

_parsed = {}            # url -> (the bytes fetch() returned, their stories), so an unchanged feed isn't parsed again
_parsed_lock = threading.Lock()

# One name per publisher, so the publisher filters and the count of outlets that ran a story see one outlet, not two.
SOURCE_ALIAS = {"Bloomberg.com": "Bloomberg", "DW.com": "DW", "WIRED": "Wired", "WSJ": "The Wall Street Journal",
                "Euronews.com": "Euronews", "vox.com": "Vox", "Polygon.com": "Polygon", "Reuters.com": "Reuters",
                "The Associated Press": "AP News", "Associated Press": "AP News", "Barrons": "Barron's"}


def tidy_source(name):
    """A publisher's name as Google News gives it, tidied: it sometimes sends a site's page title instead
    ("ABC News - Breaking News, Latest News and Videos")."""
    name = re.split(r"\s+[-|\u2013\u2014]\s+", (name or "").strip(), 1)[0]
    return SOURCE_ALIAS.get(name, name)


def items_for(url, publisher=None, ua=None, ttl=600):
    if url.startswith(S.GOOGLE_NEWS):
        ttl = 900                                         # Google News refuses clients that ask too often
    body = S.fetch(url, ttl, 12, S.SEC_UA if ua == SEC else ua)
    with _parsed_lock:
        hit = _parsed.get(url)
    if hit and hit[0] is body:
        got = hit[1]
    else:
        site = re.match(r"https://[^/]+", url).group(0).encode()
        got = S.parse_feed(re.sub(rb"<link>\s*/(?!/)", b"<link>" + site + b"/", body), publisher, 60)   # a few feeds give links without the site
        for i in got:
            # A publisher's own feed is all theirs: a <source> tag in it is a photo credit or an image address.
            src = publisher or tidy_source(i["source"])
            if src != i["source"] and i["title"].endswith(" - " + src):
                i["title"] = i["title"][: -len(src) - 3]       # Google News ends titles with the publisher's name
            i["source"] = src
        with _parsed_lock:
            _parsed[url] = (body, got)
    return [dict(i) for i in got]


def fr_time(day):
    """Federal Register documents go public at 8:45 AM Eastern on their publication day."""
    try:
        y, m, d = map(int, day.split("-"))
        return int(dt.datetime(y, m, d, 8, 45, tzinfo=S.NYZ).timestamp() * 1000)
    except Exception:
        return None


def fr_items(kind):
    if kind == "pres":
        url = FR_API + "&conditions%5Btype%5D%5B%5D=PRESDOCU"
    else:
        url = (FR_API + "".join("&conditions%5Bagencies%5D%5B%5D=" + a for a in FR_AGENCIES)
               + "&conditions%5Btype%5D%5B%5D=RULE&conditions%5Btype%5D%5B%5D=PRORULE")
    out = []
    for r in json.loads(S.fetch(url, 1800, 15)).get("results") or []:
        title, link, t = S.clean_text(r.get("title")), r.get("html_url") or "", fr_time(r.get("publication_date") or "")
        if not title or not link.startswith("https://") or not t:
            continue
        if kind == "rules":
            ags = r.get("agencies") or []
            who = next((FR_AGENCIES[a["slug"]] for a in ags if a.get("slug") in FR_AGENCIES), None) or (ags[-1].get("name") if ags else "")
            title = "%s%s: %s" % ("Proposed rule, " if r.get("type") == "Proposed Rule" else "", who, title)
        out.append({"title": title, "source": "Federal Register", "link": link, "time": t})
    return out


def jobs_for(cat):
    jobs = [(label, (lambda u=url, p=pub, a=ua: items_for(u, p, a))) for c, pub, label, url, ua in FEEDS if c == cat]
    jobs += [(label, (lambda k=kind: fr_items(k))) for c, label, kind in FR_JOBS if c == cat]
    return jobs


_status = {}            # source name -> {"ok", "count", "t"}: how it answered last time
_status_lock = threading.Lock()


def mark(name, ok, count=None):
    with _status_lock:
        _status[name] = {"ok": bool(ok), "count": count, "t": now_ms()}


def run(jobs, wait_s=25, record=True):
    """Run (name, fn) jobs side by side. A job still running after wait_s counts as not answering this time;
    it carries on, and its answer is cached for the next request."""
    futs = [(name, _pool.submit(S.attempt, fn)) for name, fn in jobs]
    done, _ = wait([f for _, f in futs], timeout=wait_s)
    out = []
    for name, f in futs:
        got = f.result() if f in done else None
        if record:
            mark(name, got is not None, len(got) if isinstance(got, list) else None)
        out.append((name, got))
    return out


_got = {}               # category -> (when read, raw stories, feed report)
_got_lock = threading.Lock()


def collect(cats, fresh=240):
    """Each category's stories and feed report, read again when older than `fresh` seconds.
    Stale categories are read together, side by side."""
    with _got_lock:
        stale = [c for c in cats if time.time() - _got.get(c, (0,))[0] > fresh]
        if stale:
            jobs = [((c, name), fn) for c in stale for name, fn in jobs_for(c)]
            res = run([("%s|%s" % k, fn) for k, fn in jobs], record=False)
            for c in stale:
                items, feeds = [], []
                for (cat, name), (_, got) in zip([k for k, _ in jobs], res):
                    if cat != c:
                        continue
                    feeds.append({"name": name, "ok": got is not None, "count": len(got or [])})
                    items += got or []
                _got[c] = (time.time(), items, feeds)
                for f in feeds:
                    mark(f["name"], f["ok"], f["count"])
        return {c: _got[c] for c in cats}


def fresh_merge(items, hours):
    return S.merge([dict(i) for i in items], hours)       # merge() writes "outlets" into the stories it keeps


# ----------------------------------------------------------------- remembered answers

_memo = {}
_memo_lock = threading.Lock()
_memo_keys = {}


def memo(key, ttl, fn):
    """fn()'s answer, reused for ttl seconds. Requests that arrive while it is being worked out wait for that answer."""
    with _memo_lock:
        hit = _memo.get(key)
        if hit and time.time() - hit[0] < ttl:
            return hit[1]
        lk = _memo_keys.setdefault(key, threading.Lock())
    with lk:
        with _memo_lock:
            hit = _memo.get(key)
            if hit and time.time() - hit[0] < ttl:
                return hit[1]
        val = fn()
        with _memo_lock:
            _memo[key] = (time.time(), val)
        return val


# ----------------------------------------------------------------- prices

# group id, title, [(CNBC symbol, name, unit)]
BOARD = [
    ("futures", "US stock futures", [("@SP.1", "S&P 500 futures", ""), ("@ND.1", "Nasdaq 100 futures", ""),
                                     ("@DJ.1", "Dow futures", "")]),
    ("world", "Fear gauge and world stocks", [
        (".VIX", "VIX (expected S&P 500 swings)", ""), (".STOXX", "Europe: STOXX 600", ""), (".FTSE", "UK: FTSE 100", ""),
        (".GDAXI", "Germany: DAX", ""), (".FCHI", "France: CAC 40", ""), (".N225", "Japan: Nikkei 225", ""),
        (".HSI", "Hong Kong: Hang Seng", ""), (".SSEC", "China: Shanghai", ""), (".KS11", "South Korea: KOSPI", ""),
        (".BVSP", "Brazil: Bovespa", "")]),
    ("yields", "Treasury yields", [
        ("US1M", "1 month", ""), ("US3M", "3 months", ""), ("US6M", "6 months", ""), ("US1Y", "1 year", ""),
        ("US2Y", "2 years", ""), ("US5Y", "5 years", ""), ("US7Y", "7 years", ""), ("US10Y", "10 years", ""),
        ("US20Y", "20 years", ""), ("US30Y", "30 years", "")]),
    ("energy", "Energy", [
        ("@CL.1", "WTI crude oil", "$ a barrel"), ("@BZ.1", "Brent crude oil", "$ a barrel"),
        ("@NG.1", "Natural gas", "$ per million BTU"), ("@RB.1", "Gasoline", "$ a gallon"), ("@HO.1", "Heating oil", "$ a gallon")]),
    ("metals", "Metals", [
        ("@GC.1", "Gold", "$ an ounce"), ("@SI.1", "Silver", "$ an ounce"), ("@HG.1", "Copper", "$ a pound"),
        ("@PL.1", "Platinum", "$ an ounce"), ("@PA.1", "Palladium", "$ an ounce")]),
    ("farm", "Farm goods", [
        ("@W.1", "Wheat", "cents a bushel"), ("@C.1", "Corn", "cents a bushel"), ("@S.1", "Soybeans", "cents a bushel"),
        ("@KC.1", "Coffee", "cents a pound"), ("@SB.1", "Sugar", "cents a pound"), ("@CT.1", "Cotton", "cents a pound")]),
    ("fx", "Dollar and currencies", [
        (".DXY", "US dollar index", "against six major currencies"), ("EUR=", "Euro", "dollars per euro"),
        ("JPY=", "Japanese yen", "yen per dollar"), ("GBP=", "British pound", "dollars per pound"),
        ("CNY=", "Chinese yuan", "yuan per dollar"), ("CAD=", "Canadian dollar", "Canadian dollars per US dollar"),
        ("MXN=", "Mexican peso", "pesos per dollar"), ("INR=", "Indian rupee", "rupees per dollar"),
        ("CHF=", "Swiss franc", "francs per dollar"), ("AUD=", "Australian dollar", "US dollars per Australian dollar")]),
    ("crypto", "Crypto", [("BTC.CM=", "Bitcoin", "$"), ("ETH.CM=", "Ether", "$"), ("SOL.CM=", "Solana", "$")]),
    ("funds", "Sector and theme funds", [
        ("ITA", "Aerospace & defense", ""), ("SMH", "Semiconductors", ""), ("XLK", "Technology", ""),
        ("XLC", "Communication", ""), ("XLY", "Consumer discretionary", ""), ("XLP", "Consumer staples", ""),
        ("XLE", "Energy", ""), ("XLU", "Utilities", ""), ("XLF", "Financials", ""), ("KRE", "Regional banks", ""),
        ("KIE", "Insurance", ""), ("XLV", "Health care", ""), ("XBI", "Biotech", ""), ("XLI", "Industrials", ""),
        ("JETS", "Airlines", ""), ("BDRY", "Dry-bulk shipping", ""), ("XLB", "Materials", ""), ("XHB", "Homebuilders", ""),
        ("XLRE", "Real estate", ""), ("CARZ", "Automakers", ""), ("CIBR", "Cybersecurity", ""), ("IBIT", "Bitcoin fund", ""),
        ("FXI", "China large companies", ""), ("EEM", "Emerging markets", ""), ("HYG", "High-yield bonds", ""),
        ("TLT", "Long-term Treasuries", "")]),
]
BOARD_NAME = {s: n for _, _, rows in BOARD for s, n, _ in rows}
SPREADS = [("US10Y", "US2Y", "10-year minus 2-year"), ("US10Y", "US3M", "10-year minus 3-month")]


def prices():
    syms = [s for _, _, rows in BOARD for s, _, _ in rows]
    got = S.quotes(syms, 10)
    qm = {q["symbol"]: q for q in got["quotes"]}
    groups = []
    for gid, title, rows in BOARD:
        out = []
        for sym, name, unit in rows:
            q = qm.get(sym)
            if not q:
                continue
            chg, chg_pct = q.get("change"), q.get("changePct")
            if chg is None and q.get("prevClose") is not None and q.get("prevClose") == q["price"]:
                chg = chg_pct = 0.0                            # CNBC says "UNCH": no change, or no trade yet since its reset
            row = {"symbol": sym, "name": name, "unit": unit, "price": q["price"], "change": chg,
                   "changePct": chg_pct, "time": q.get("time"), "status": q.get("status")}
            if gid == "yields" and chg is not None:
                row["bp"] = round(chg * 100, 1)                # a yield's change, in hundredths of a percentage point
            if gid == "funds":
                row["open"] = True                             # a fund Pulse can open like any stock
            out.append(row)
        groups.append({"id": gid, "name": title, "rows": out})
    ylds = {q["symbol"]: q["price"] for q in got["quotes"] if q["symbol"].startswith("US") and q["symbol"].endswith(("M", "Y"))}
    spreads = [{"name": label, "bp": round((ylds[a] - ylds[b]) * 100)} for a, b, label in SPREADS if a in ylds and b in ylds]
    mark("CNBC quotes", bool(got["quotes"]), len(got["quotes"]))
    return {"groups": groups, "spreads": spreads, "missing": got["missing"], "asOf": now_ms()}


def moves(symbols):
    """Today's move for symbols on the price board, from the last price check."""
    board = attempt_quiet(lambda: memo("prices", 15, prices)) or {"groups": []}
    rows = {r["symbol"]: r for g in board["groups"] for r in g["rows"]}
    out = []
    for s in symbols:
        r = rows.get(s)
        if r:
            out.append({k: r[k] for k in ("symbol", "name", "changePct", "bp", "open") if k in r})
    return out


def attempt_quiet(fn):
    try:
        return fn()
    except Exception:
        return None


# ----------------------------------------------------------------- what's driving markets

# id, name, why it matters, words (any case), short forms (exact case), related prices
THEMES = [
    ("war", "War and conflict",
     "Fighting can lift oil, gold and defense stocks and send investors toward safer assets.",
     r"(?<!trade )(?<!price )(?<!star )(?<!bidding )(?<!talent )(?<!culture )(?<!console )(?<!streaming )wars?|wartime|missiles?|air ?strikes?|drone (?:attacks?|strikes?)|troops|invasion|invad(?:e|es|ed|ing)|ceasefire|"
     r"cease-fire|truce|shelling|front ?lines?|counteroffensive|hostages?|militants?|insurgents?|rebels?|bombings?|"
     r"bombard\w*|armed forces|warships?|military|soldiers|casualties|peace (?:talks|deal|plan)",
     r"NATO|IDF|Hamas|Hezbollah|Houthis?", ["ITA", "@CL.1", "@GC.1", ".VIX"]),
    ("geo", "Geopolitics and sanctions",
     "Sanctions, summits and rivalries between big powers shape trade, energy supplies and currencies.",
     r"sanction(?:s|ed)?|embargo(?:es)?|export controls?|diplomat(?:s|ic|acy)?|geopolitic\w*|kremlin|putin|"
     r"summit (?:with|between|talks)|(?:peace|leaders'?|nato|bilateral|security|nuclear|trade|apec|asean|eu|g7|g20) summit|"
     r"xi jinping|tehran|pyongyang|south china sea|taiwan strait|united nations|security council|"
     r"nuclear (?:deal|talks|program|weapons?)",
     r"G7|G20|BRICS|UN", [".DXY", "@GC.1", "@CL.1", "FXI"]),
    ("trade", "Trade and tariffs",
     "Tariffs and trade deals change costs for importers and exporters and for the companies that rely on them.",
     r"tariffs?|trade (?:war|deal|talks|deficit|surplus|pact|agreement|truce|tensions|barriers?|policy|partners?)|imports?|"
     r"exports?|customs|import duties|duties on|anti-dumping|quotas?|supply chains?|reshoring|section 232|section 301|de minimis",
     r"USTR|WTO|USMCA", ["FXI", "CNY=", "MXN=", ".DXY", "XLI"]),
    ("rates", "Central banks and interest rates",
     "Rate decisions and hints from central bankers move bond yields, the dollar and what stocks are worth.",
     r"federal reserve|interest rates?|rate (?:cut|cuts|hike|hikes|decision|path|outlook)|basis points?|central banks?|"
     r"monetary policy|fed chair|bank of england|bank of japan|treasury yields?|bond yields?|yield curve|rate-setters?",
     r"Fed|FOMC|ECB|BOJ|BoJ|BOE|BoE|PBOC|PBoC|RBA|SNB", ["US2Y", "US10Y", ".DXY", "TLT"]),
    ("inflation", "Inflation and growth",
     "Prices and growth decide how far interest rates can fall and how much companies can earn.",
     r"inflation|deflation|disinflation|consumer prices|producer prices|price index|prices (?:rose|fell|climb|jump)\w*|"
     r"cost of living|affordability|stagflation|recession|economic growth|economy (?:grew|shrank|slows?|slowed)|"
     r"gross domestic product|retail sales|consumer spending|consumer confidence|consumer sentiment|soft landing|"
     r"hard landing|slowdown",
     r"CPI|PCE|PPI|GDP|PMI|ISM", ["US2Y", "US10Y", ".DXY", "@GC.1"]),
    ("jobs", "Jobs and labor",
     "Hiring, layoffs and pay show how strong the economy is, and feed into rate decisions.",
     r"jobs report|payrolls?|nonfarm|unemployment|jobless|job openings|layoffs?|laid off|job cuts|cut(?:s|ting)? jobs|"
     r"hiring|wages?|labou?r market|workforce|(?:labou?r|trade) unions?|union (?:workers|members|contract|vote)|walkouts?|"
     r"on strike|minimum wage",
     r"JOLTS|UAW", ["US2Y", "XLY", "XLI"]),
    ("fiscal", "Government spending, debt and taxes",
     "Budgets, deficits and tax changes move Treasury yields and the companies that depend on government money.",
     r"government shutdown|shutdowns?|debt ceiling|debt limit|deficits?|budgets?|spending bill|appropriations|tax cuts?|"
     r"tax bill|taxes|national debt|treasury auctions?|bond auctions?|stimulus|funding bill|continuing resolution|"
     r"treasury secretary",
     r"IRS|CBO", ["US10Y", "US30Y", "TLT", ".DXY"]),
    ("energy", "Oil and energy",
     "Energy prices feed straight into inflation and company costs, and into what oil and gas producers earn.",
     r"oil|crude|brent|natural gas|gasoline|gas prices|diesel|refiner(?:y|ies|s)|pipelines?|drilling|shale|barrels?|"
     r"energy prices|power grids?|electricity|power prices|nuclear power|uranium|coal|solar|wind farms?|renewables?",
     r"OPEC\+?|LNG|WTI", ["@CL.1", "@BZ.1", "@NG.1", "XLE"]),
    ("ai", "AI and chips",
     "Spending on AI and the chips behind it drives the biggest tech companies, a large share of the stock market.",
     r"artificial intelligence|openai|chatgpt|anthropic|(?<!bargaining )(?<!blue )(?<!potato )chips?|chipmakers?|semiconductors?|nvidia|tsmc|broadcom|"
     r"data cent(?:er|ers|re|res)|gpus?|machine learning|language models?|chatbots?|superintelligence|asml|micron|"
     r"qualcomm",
     r"AI|A\.I\.|AMD|LLMs?|HBM", ["SMH", "XLK"]),
    ("politics", "Politics and elections",
     "Elections and fights in Washington change the outlook for taxes, rules and government spending.",
     r"white house|congress(?:ional)?|senate|senators?|house (?:speaker|republicans|democrats|votes?|passe[sd])|"
     r"republicans?|democrats?|democratic party|elections?|midterms?|campaign|impeach\w*|supreme court|"
     r"executive orders?|lawmakers|legislation|governors?|trump|ballots?|voters?|primary elections?|primaries",
     r"GOP", [".VIX", ".DXY", "US10Y"]),
    ("regulation", "Regulation, lawsuits and antitrust",
     "New rules, fines and court cases can cut into profits or block deals.",
     r"antitrust|regulators?|regulations?|regulatory|lawsuits?|sued|sues|suing|fined|penalt(?:y|ies)|probe|"
     r"fines? (?:\w+ ){1,3}(?:over|for)|record fine|(?:million|billion) fine|"
     r"investigations?|crackdown|bans?|banned|monopoly|competition (?:authority|regulator|watchdog)|justice department|"
     r"digital markets act|class action|court ruling|rul(?:es|ed|ing) (?:against|in favou?r)|judge|watchdog|"
     r"settles? (?:lawsuit|charges|case|claims|probe)|legal settlement",
     r"SEC|FTC|DOJ|CFTC|FCC|CFPB|GDPR", ["XLK", "XLC", "XLF"]),
    ("crypto", "Crypto",
     "Crypto prices swing with investors' appetite for risk and with new rules, and move the companies that hold or mine it.",
     r"bitcoin|ethereum|ether|crypto\w*|stablecoins?|blockchain|coinbase|binance|solana|ripple|dogecoin|memecoins?|"
     r"defi|nfts?|tokeni[sz]ation|digital assets?",
     r"BTC|ETH|XRP", ["BTC.CM=", "ETH.CM=", "IBIT"]),
    ("china", "China and Asia",
     "Asia's big economies are major customers, suppliers and competitors for US companies.",
     r"china|chinese|beijing|shanghai|shenzhen|hong kong|taiwan(?:ese)?|japan(?:ese)?|tokyo|south korea(?:n)?|seoul|"
     r"india|indian|new delhi|mumbai|asia|asian|yuan|renminbi|yen|nikkei|hang seng|vietnam|indonesia|singapore|philippines",
     r"", [".HSI", ".SSEC", ".N225", "CNY=", "JPY="]),
    ("europe", "Europe and the UK",
     "Europe's economy, politics and currency affect global companies and the dollar.",
     r"europe|european|eurozone|euro area|euro|germany|german|berlin|france|french|paris|britain|british|london|italy|"
     r"italian|spain|spanish|brussels|poland|netherlands|dutch|switzerland|swiss|sweden|norway|bank of england",
     r"EU|UK|U\.K\.|ECB", [".STOXX", ".GDAXI", ".FTSE", "EUR=", "GBP="]),
    ("health", "Health, drugs and outbreaks",
     "Drug approvals, drug prices and outbreaks move drugmakers and insurers, and sometimes the whole market.",
     r"(?<!illegal )(?<!illicit )drugs?(?! (?:cartels?|traffick\w*|smuggl\w*|boats?|lords?|gangs?|war|dealers?))|"
     r"drugmakers?|vaccines?|pharma\w*|biotech\w*|clinical trials?|outbreaks?|pandemic|epidemic|virus(?:es)?|"
     r"bird flu|measles|medicare|medicaid|health insurers?|obesity|weight-loss|glp-1|ozempic|wegovy|zepbound|cancer|"
     r"alzheimer'?s|hospitals?|public health|world health organization",
     r"FDA|WHO|CDC|NIH|HHS|H5N1", ["XLV", "XBI"]),
    ("disasters", "Disasters and weather",
     "Storms, quakes, floods and droughts disrupt supplies, raise insurance costs and move crop and energy prices.",
     r"earthquakes?|quakes?|hurricanes?|typhoons?|cyclones?|tornado(?:es|s)?|floods?|flooding|wildfires?|bushfires?|"
     r"droughts?|heat ?waves?|winter storms?|snowstorms?|blizzards?|tropical storms?|tsunamis?|volcan\w*|eruptions?|"
     r"landslides?|el ni[nñ]o|la ni[nñ]a|extreme weather|natural disasters?",
     r"", ["KIE", "@NG.1", "@C.1"]),
    ("cyber", "Cyberattacks and outages",
     "Hacks and outages hurt the companies involved and lift spending on cybersecurity.",
     r"cyber ?attacks?|cyber\w*|hack(?:s|ed|ers?|ing)?|ransomware|(?:data|security) breach(?:es)?|outages?|malware|"
     r"spyware|zero-day|vulnerabilit(?:y|ies)|phishing",
     r"CISA|DDoS", ["CIBR", "XLK"]),
    ("food", "Food and farming",
     "Harvests, weather and trade set crop prices, which feed into food costs and farm-equipment sales.",
     r"wheat|corn|soybeans?|grains?|crops?|harvests?|fertili[sz]ers?|farmers?|(?<!server )(?<!wind )(?<!solar )(?<!troll )farms?|farming|agricultur\w*|cattle|beef|"
     r"pork|poultry|eggs|cocoa|coffee|sugar|food prices|groceries|grocery prices",
     r"USDA", ["@W.1", "@C.1", "@S.1", "@KC.1"]),
    ("housing", "Housing and real estate",
     "Mortgage rates and home sales move homebuilders, lenders and the suppliers they buy from.",
     r"housing|home sales|home prices|house prices|homebuyers?|home ?builders?|mortgages?|rents?|rental|renters|"
     r"real estate|property market|commercial property|office (?:buildings?|space|vacanc\w+)|reits?|foreclosures?|"
     r"housing starts|case-shiller|existing-home|new-home|landlords?",
     r"REITs?", ["XHB", "XLRE", "US10Y"]),
    ("banks", "Banks and credit",
     "Lending, defaults and the health of banks decide how easily money flows through the economy.",
     r"(?<!west )banks?|banking|bankers?|lenders?|lending|loans?|credit|defaults?|bankruptc(?:y|ies)|chapter 11|private credit|"
     r"junk bonds?|high-yield|bond market|bank deposits|deposit outflows|capital rules|basel|jpmorgan|goldman|morgan stanley|citigroup|"
     r"wells fargo|bank of america|stress tests?",
     r"", ["XLF", "KRE", "HYG"]),
    ("autos", "Autos and EVs",
     "Car sales, demand for electric vehicles and tariffs on parts move carmakers and their suppliers.",
     r"automakers?|carmakers?|car sales|auto sales|autos|electric vehicles?|tesla|ford|general motors|stellantis|toyota|"
     r"honda|volkswagen|byd|rivian|lucid|robotaxis?|self-driving|autonomous (?:driving|vehicles?)|car prices|auto parts",
     r"EVs?|GM", ["CARZ"]),
    ("travel", "Travel, airlines and shipping",
     "Travel demand, fuel and blocked shipping lanes move airlines, shippers and the cost of moving goods.",
     r"airlines?|airports?|flights?|air travel|travel|tourism|tourists|hotels?|cruises?|boeing|airbus|shipping|"
     r"container ships?|freight|ports?|suez|panama canal|strait of hormuz|red sea|railroads?|trucking|logistics",
     r"FAA", ["JETS", "BDRY", "XLI"]),
]


def _rx(words, caps):
    out = [re.compile(r"\b(?:%s)\b" % words, re.I)]
    if caps:
        out.append(re.compile(r"(?<![A-Za-z])(?:%s)(?![A-Za-z])" % caps))
    return out


THEME_RX = {t[0]: _rx(t[3], t[4]) for t in THEMES}


def themes_of(title):
    """The ids of the themes a headline mentions."""
    return [tid for tid, rxs in THEME_RX.items() if any(r.search(title) for r in rxs)]


def drivers():
    got = collect([c[0] for c in CATS])
    raw = [i for c in got.values() for i in c[1]]
    feeds = [f for c in got.values() for f in c[2]]
    stories = fresh_merge(raw, 48)
    now = time.time() * 1000
    day = [s for s in stories if s["time"] >= now - 86400000]
    counts = {t[0]: {"count": 0, "prev": 0, "items": []} for t in THEMES}
    for s in stories:
        recent = s["time"] >= now - 86400000
        for tid in themes_of(s["title"]):
            c = counts[tid]
            if recent:
                c["count"] += 1
                c["items"].append(s)
            else:
                c["prev"] += 1
    out = []
    for tid, name, about, _, _, syms in THEMES:
        c = counts[tid]
        if not c["count"]:
            continue
        top = sorted(c["items"], key=lambda s: (s.get("outlets") or 1, s["time"]), reverse=True)[:6]
        out.append({"id": tid, "name": name, "about": about, "count": c["count"], "prev": c["prev"],
                    "share": round(c["count"] * 100 / max(1, len(day)), 1),
                    "items": [{k: s[k] for k in ("title", "source", "link", "time", "outlets") if k in s} for s in top],
                    "assets": moves(syms)})
    out.sort(key=lambda t: t["count"], reverse=True)
    return {"themes": out, "stories": len(day), "feeds": len(feeds), "answered": sum(1 for f in feeds if f["ok"]),
            "asOf": now_ms()}


def news(cat):
    key, title, about, syms, hours = CAT[cat]
    c = collect([cat])[cat]
    items = fresh_merge(c[1], hours)[:150]
    for i in items:
        i.pop("via", None)
    return {"cat": key, "name": title, "about": about, "items": items, "feeds": c[2], "assets": moves(syms),
            "cats": categories(), "asOf": now_ms()}


# ----------------------------------------------------------------- the economy in numbers

BLS_URL = "https://api.bls.gov/publicAPI/v1/timeseries/data/"
# series, name, how to read it, group, what it is
BLS = [
    ("CUUR0000SA0", "Consumer prices (CPI)", "yoy", "Inflation", "What people pay for goods and services, compared with a year earlier"),
    ("CUUR0000SA0L1E", "Core consumer prices", "yoy", "Inflation", "CPI without food and energy: the steadier trend the Fed watches"),
    ("WPUFD4", "Producer prices (PPI)", "yoy", "Inflation", "What businesses get for what they sell, compared with a year earlier"),
    ("LNS14000000", "Unemployment rate", "rate", "Jobs", "The share of people looking for work who can't find it"),
    ("CES0000000001", "Jobs added", "change", "Jobs", "Change in the number of jobs from the month before (nonfarm payrolls)"),
    ("CES0500000003", "Average hourly pay", "yoy", "Jobs", "Private-sector pay, compared with a year earlier"),
    ("JTS000000000000000JOL", "Job openings", "level", "Jobs", "Jobs employers are trying to fill (the JOLTS survey)"),
]
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()

_post = {}              # url -> (when, reply)
_post_fail = {}         # url -> when it last failed, so a refused request isn't repeated on every page refresh
_post_lock = threading.Lock()


def post_json(url, payload, ttl, good):
    """POST JSON and keep the reply for ttl seconds; serve the last good reply if the source fails or refuses.
    After a failure the source is left alone for 30 minutes (BLS allows 25 requests a day without a key)."""
    with _post_lock:
        hit = _post.get(url)
        if hit and time.time() - hit[0] < ttl:
            return hit[1]
        if time.time() - _post_fail.get(url, 0) < 1800:
            if hit:
                return hit[1]
            raise ConnectionError("waiting before asking %s again" % urllib.parse.urlparse(url).netloc)
        try:
            req = urllib.request.Request(url, data=json.dumps(payload).encode(),
                                         headers={"Content-Type": "application/json", "User-Agent": S.UA})
            with urllib.request.urlopen(req, timeout=20) as r:
                d = json.loads(S.read_within(r, 30))
            if not good(d):
                raise ValueError("the source refused the request")
        except Exception:
            _post_fail[url] = time.time()
            if hit:
                return hit[1]
            raise
        _post[url] = (time.time(), d)
        return d


def fmt(v, how):
    if v is None:
        return None
    if how in ("yoy", "rate", "pct"):
        return "%.1f%%" % v
    if how == "pct2":
        return "%.2f%%" % v
    if how == "change":
        return "{:+,.0f}".format(v * 1000)
    if how == "level":
        return "%.1f million" % (v / 1000)
    if how == "trillion":
        return "$%.2f trillion" % (v / 1e12)
    return str(v)


def indicator(group, name, value, prev, how, period, prev_period, source, link, about, note=None):
    return {"group": group, "name": name, "value": None if value is None else round(value, 4), "shown": fmt(value, how),
            "prev": None if prev is None else round(prev, 4), "prevShown": fmt(prev, how), "period": period,
            "prevPeriod": prev_period, "source": source, "link": link, "about": about, "note": note}


def month_before(ym):
    y, m = ym
    return (y, m - 1) if m > 1 else (y - 1, 12)


def bls_reading(vals, how, ym):
    v = vals.get(ym)
    if v is None:
        return None
    if how == "yoy":
        base = vals.get((ym[0] - 1, ym[1]))
        return (v / base - 1) * 100 if base else None
    if how == "change":
        pm = vals.get(month_before(ym))
        return v - pm if pm is not None else None
    return v


def bls_rows(reply):
    """Inflation and jobs from a BLS reply. A month with no reading to compare (BLS skipped some months during
    the 2025 government shutdown) falls back to the newest month that has one."""
    by = {s.get("seriesID"): s.get("data") or [] for s in (reply.get("Results") or {}).get("series") or []}
    out = []
    for sid, name, how, group, about in BLS:
        vals = {}
        for r in by.get(sid, []):
            p, v = r.get("period") or "", S.num(r.get("value"))
            if p.startswith("M") and p != "M13" and v is not None:
                vals[(int(r["year"]), int(p[1:]))] = v
        label = lambda x: "%s %d" % (MONTHS[x[1] - 1], x[0])
        months = sorted(vals, reverse=True)
        for ym in months[:6]:
            now = bls_reading(vals, how, ym)
            if now is None:
                continue
            pm = month_before(ym)
            note = None
            if ym != months[0]:
                base = (months[0][0] - 1, months[0][1]) if how == "yoy" else month_before(months[0])
                note = "There's no %s figure to compare %s with, so this is %s" % (label(base), label(months[0]), label(ym))
            out.append(indicator(group, name, now, bls_reading(vals, how, pm), how, label(ym), label(pm), "BLS",
                                 "https://data.bls.gov/timeseries/" + sid, about, note))
            break
    return out


def bls():
    year = S.ny_now().year
    reply = post_json(BLS_URL, {"seriesid": [b[0] for b in BLS], "startyear": str(year - 2), "endyear": str(year)},
                      6 * 3600, lambda d: d.get("status") == "REQUEST_SUCCEEDED" and (d.get("Results") or {}).get("series"))
    return bls_rows(reply)


def short_day(iso):
    try:
        d = dt.date.fromisoformat(iso[:10])
        return "%s %d, %d" % (MONTHS[d.month - 1], d.day, d.year)
    except Exception:
        return iso


def nyfed():
    base = "https://markets.newyorkfed.org/api/rates/"
    e = json.loads(S.fetch(base + "unsecured/effr/last/2.json", 3600, 12)).get("refRates") or []
    s = json.loads(S.fetch(base + "secured/sofr/last/2.json", 3600, 12)).get("refRates") or []
    out = []
    if e:
        r, p = e[0], (e[1] if len(e) > 1 else {})
        lo, hi = S.num(r.get("targetRateFrom")), S.num(r.get("targetRateTo"))
        out.append(indicator("Interest rates", "Fed funds rate", S.num(r.get("percentRate")), S.num(p.get("percentRate")), "pct2",
                             short_day(r.get("effectiveDate") or ""), short_day(p.get("effectiveDate") or ""), "New York Fed",
                             "https://www.newyorkfed.org/markets/reference-rates/effr",
                             "What banks charge each other overnight, the rate the Fed steers",
                             "The Fed's target range is %.2f%% to %.2f%%" % (lo, hi) if lo is not None and hi is not None else None))
    if s:
        r, p = s[0], (s[1] if len(s) > 1 else {})
        out.append(indicator("Interest rates", "SOFR", S.num(r.get("percentRate")), S.num(p.get("percentRate")), "pct2",
                             short_day(r.get("effectiveDate") or ""), short_day(p.get("effectiveDate") or ""), "New York Fed",
                             "https://www.newyorkfed.org/markets/reference-rates/sofr",
                             "The overnight rate for loans backed by Treasuries, used to price many loans"))
    return out


def parse_day(s):
    s = (s or "").strip()
    for f in ("%m/%d/%Y", "%Y-%m-%d"):
        try:
            return dt.datetime.strptime(s, f).date()
        except ValueError:
            pass
    return None


def mortgage_rows(text):
    rows = list(csv.reader(io.StringIO(text)))
    head = [h.strip().lower() for h in rows[0]]
    i30, i15 = head.index("pmms30"), head.index("pmms15")
    data = []
    for r in rows[1:]:
        if len(r) > max(i30, i15):
            d, v30, v15 = parse_day(r[0]), S.num(r[i30]), S.num(r[i15])
            if d and v30:
                data.append((d, v30, v15))
    data.sort()
    if len(data) < 2:
        return []
    last, prev = data[-1], data[-2]
    ago = next((x for x in reversed(data) if x[0] <= last[0] - dt.timedelta(days=362)), None)
    out = []
    for i, name in ((1, "30-year mortgage rate"), (2, "15-year mortgage rate")):
        if last[i] is None:
            continue
        note = "%.2f%% a year earlier" % ago[i] if ago and ago[i] is not None else None
        out.append(indicator("Interest rates", name, last[i], prev[i], "pct2", "Week of " + short_day(last[0].isoformat()),
                             "the week before", "Freddie Mac", "https://www.freddiemac.com/pmms",
                             "The average rate on a new fixed-rate home loan", note))
    return out


def mortgages():
    return mortgage_rows(S.fetch("https://www.freddiemac.com/pmms/docs/PMMS_history.csv", 6 * 3600, 20).decode("utf-8", "replace"))


def debt():
    base = "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/debt_to_penny?sort=-record_date&page%5Bsize%5D=2"
    rows = json.loads(S.fetch(base, 6 * 3600, 15)).get("data") or []
    if not rows:
        return []
    r = rows[0]
    day = dt.date.fromisoformat(r["record_date"])
    ago = json.loads(S.fetch(base + "&filter=record_date:lte:" + (day - dt.timedelta(days=365)).isoformat(), 86400, 15)).get("data") or []
    now_v, before = S.num(r.get("tot_pub_debt_out_amt")), S.num(ago[0].get("tot_pub_debt_out_amt")) if ago else None
    prev = S.num(rows[1].get("tot_pub_debt_out_amt")) if len(rows) > 1 else None
    note = ("%s $%.2f trillion from a year earlier" % ("Up" if now_v >= before else "Down", abs(now_v - before) / 1e12)
            if now_v and before else None)
    return [indicator("Government", "National debt", now_v, prev, "trillion", short_day(r["record_date"]),
                      short_day(rows[1]["record_date"]) if len(rows) > 1 else None, "US Treasury",
                      "https://fiscaldata.treasury.gov/americas-finance-guide/national-debt/",
                      "Everything the federal government owes, including what it owes its own trust funds", note)]


WB = [("USA", "United States"), ("CHN", "China"), ("EUU", "European Union"), ("JPN", "Japan"), ("DEU", "Germany"),
      ("GBR", "United Kingdom"), ("FRA", "France"), ("IND", "India"), ("BRA", "Brazil"), ("CAN", "Canada"),
      ("KOR", "South Korea"), ("MEX", "Mexico"), ("WLD", "The whole world")]
WB_URL = "https://api.worldbank.org/v2/country/%s/indicator/%s?format=json&mrnev=1&per_page=60"


def worldbank():
    out = {code: {"country": name} for code, name in WB}
    for ind, field in (("NY.GDP.MKTP.KD.ZG", "growth"), ("FP.CPI.TOTL.ZG", "inflation")):
        d = json.loads(S.fetch(WB_URL % (";".join(c for c, _ in WB), ind), 86400, 20))
        for r in (d[1] if isinstance(d, list) and len(d) > 1 and d[1] else []):
            code = r.get("countryiso3code") or (r.get("country") or {}).get("id")
            if code in out and r.get("value") is not None:
                out[code][field] = round(r["value"], 1)
                out[code][field + "Year"] = r.get("date")
    return [out[c] for c, _ in WB if len(out[c]) > 1]


def econ():
    got = dict(run([("BLS", bls), ("New York Fed", nyfed), ("Freddie Mac", mortgages), ("US Treasury", debt),
                    ("World Bank", worldbank)], 40))
    rows = [r for name in ("New York Fed", "BLS", "Freddie Mac", "US Treasury") for r in got[name] or []]
    order = ["Inflation", "Jobs", "Interest rates", "Government"]
    rows.sort(key=lambda r: order.index(r["group"]))
    return {"indicators": rows, "world": got["World Bank"] or [],
            "failed": [n for n, v in got.items() if v is None], "asOf": now_ms()}


# ----------------------------------------------------------------- prediction markets

KALSHI = "https://api.elections.kalshi.com/trade-api/v2/"
# series, group, how many upcoming events, prefix for its numbers
KALSHI_SERIES = [
    ("KXFEDDECISION", "Fed and interest rates", 3, ""),
    ("KXRECSSNBER", "Economy", 2, ""),
    ("KXECONSTATCPIYOY", "Economy", 1, ""),
    ("KXECONSTATCORECPIYOY", "Economy", 1, ""),
    ("KXECONSTATU3", "Economy", 1, ""),
    ("KXPAYROLLS", "Economy", 1, ""),
    ("KXGDP", "Economy", 1, ""),
    ("KXAAAGASM", "Economy", 1, "$"),
]
POLY_TAGS = [("economy", "Economy"), ("geopolitics", "World affairs"), ("politics", "Politics"), ("tech", "Tech and AI"),
             ("crypto", "Crypto")]
POLY_SKIP = re.compile(r"up or down|tweets?\b|\bsays?\b|\bmention", re.I)    # coin flips and word games, not news


def kalshi_events(series, n):
    url = KALSHI + "events?status=open&series_ticker=%s&with_nested_markets=true&limit=%d" % (series, n)
    return json.loads(S.fetch(url, 120, 12)).get("events") or []


def kprice(m):
    """A Kalshi market's chance of yes (0 to 1): the middle of the bid and ask when they are close, else the last trade."""
    bid, ask, last = S.num(m.get("yes_bid_dollars")), S.num(m.get("yes_ask_dollars")), S.num(m.get("last_price_dollars"))
    if bid is not None and ask and ask - bid <= 0.1:
        return (bid + ask) / 2
    return last


def strike_text(m, unit):
    t = re.sub(r"^(Above|At least|Over|More than)\s+", "", (m.get("yes_sub_title") or "").strip(), flags=re.I)
    return unit + t if unit and not t.startswith(unit) else t


def ladder(ms, unit=""):
    """Kalshi's 'above X' markets turned into the chance of each range between two strikes (they add up to 100)."""
    kind = ms[0].get("strike_type")
    rungs = sorted(((S.num(m.get("floor_strike")), kprice(m), strike_text(m, unit)) for m in ms
                    if S.num(m.get("floor_strike")) is not None and kprice(m) is not None), key=lambda r: r[0])
    if len(rungs) < 2:
        return []
    out, above, lo = [], 1.0, None
    for _, p, txt in rungs:
        p = min(p, above)                      # chances of 'above' can only fall as the strike rises
        name = (("%s or lower" if kind == "greater" else "below %s") % txt) if lo is None else "%s to %s" % (lo, txt)
        out.append({"name": name, "chance": round((above - p) * 100, 1)})
        above, lo = p, txt
    out.append({"name": ("above %s" if kind == "greater" else "%s or more") % lo, "chance": round(above * 100, 1)})
    keep = sorted(range(len(out)), key=lambda i: -out[i]["chance"])[:3]
    return [out[i] for i in sorted(keep)]


def kalshi_card(ev, group, unit):
    ms = [m for m in ev.get("markets") or [] if (m.get("status") or "active") in ("active", "open")] or ev.get("markets") or []
    if not ms:
        return None
    if ms[0].get("strike_type") in ("greater", "greater_or_equal") and len(ms) > 1:
        outs = ladder(ms, unit)
    else:
        outs = []
        for m in ms:
            p, prev = kprice(m), S.num(m.get("previous_price_dollars"))
            if p is None:
                continue
            last = S.num(m.get("last_price_dollars"))
            outs.append({"name": (m.get("yes_sub_title") or "Yes") if len(ms) > 1 else "Yes", "chance": round(p * 100, 1),
                         "move": round((last - prev) * 100, 1) if last is not None and prev else None})
        outs = sorted(outs, key=lambda o: -o["chance"])[:4]
    if not outs:
        return None
    vol = sum(S.num(m.get("volume_24h_fp")) or 0 for m in ms)
    ends = S.parse_time(ms[0].get("close_time"))
    return {"venue": "Kalshi", "group": group, "title": ev.get("title") or "", "when": ev.get("sub_title") or "",
            "link": "https://kalshi.com/markets/" + (ev.get("series_ticker") or "").lower(),
            "volume24h": round(vol), "ends": ends, "outcomes": outs}


def jlist(s):
    try:
        v = json.loads(s) if isinstance(s, str) else s
        return v if isinstance(v, list) else []
    except Exception:
        return []


def poly_card(e, group):
    ms = [m for m in e.get("markets") or [] if m.get("active") and not m.get("closed")]
    if not ms or POLY_SKIP.search(e.get("title") or ""):
        return None
    outs = []
    if len(ms) == 1:
        m = ms[0]
        names, ps = jlist(m.get("outcomes")), jlist(m.get("outcomePrices"))
        for n, p in zip(names, ps):
            if S.num(p) is not None:
                outs.append({"name": n, "chance": round(S.num(p) * 100, 1), "move": None})
        if [o["name"] for o in outs] == ["Yes", "No"]:
            ch = S.num(m.get("oneDayPriceChange"))
            outs = [dict(outs[0], move=round(ch * 100, 1) if ch is not None else None)]
    else:
        for m in ms:
            ps = jlist(m.get("outcomePrices"))
            p = S.num(ps[0]) if ps else None
            if p is None:
                continue
            ch = S.num(m.get("oneDayPriceChange"))
            outs.append({"name": m.get("groupItemTitle") or m.get("question") or "", "chance": round(p * 100, 1),
                         "move": round(ch * 100, 1) if ch is not None else None})
        if e.get("negRisk"):                  # one winner among them (candidates): the likeliest four
            outs = sorted(outs, key=lambda o: -o["chance"])[:4]
        else:                                 # separate yes/no questions (dates, price levels): the four nearest even odds
            keep = sorted(range(len(outs)), key=lambda i: abs(outs[i]["chance"] - 50))[:4]
            outs = [outs[i] for i in sorted(keep)]
    if not outs or not e.get("slug"):
        return None
    return {"venue": "Polymarket", "group": group, "title": e.get("title") or "", "when": "",
            "link": "https://polymarket.com/event/" + urllib.parse.quote(e["slug"]),
            "volume24h": round(S.num(e.get("volume24hr")) or 0), "ends": S.parse_time(e.get("endDate")), "outcomes": outs}


def kalshi_all():
    out = []
    evs = _inner.map(lambda x: S.attempt(kalshi_events, x[0], x[2]) or [], KALSHI_SERIES)
    for (series, group, n, unit), got in zip(KALSHI_SERIES, evs):
        for ev in got:
            c = S.attempt(kalshi_card, ev, group, unit)
            if c:
                out.append(c)
    if not out:
        raise ConnectionError("no answer from Kalshi")
    return out


def poly_all():
    out, seen = [], set()
    for tag, group in POLY_TAGS:
        url = "https://gamma-api.polymarket.com/events?closed=false&tag_slug=%s&order=volume24hr&ascending=false&limit=8" % tag
        evs = S.attempt(lambda: json.loads(S.fetch(url, 120, 15))) or []
        kept = 0
        for e in evs if isinstance(evs, list) else []:
            if e.get("id") in seen or kept >= 4:
                continue
            c = S.attempt(poly_card, e, group)
            if c:
                seen.add(e.get("id"))
                out.append(c)
                kept += 1
    if not out:
        raise ConnectionError("no answer from Polymarket")
    return out


def odds():
    got = dict(run([("Kalshi", kalshi_all), ("Polymarket", poly_all)], 45))
    k, p = got["Kalshi"], got["Polymarket"]
    return {"markets": (k or []) + (p or []), "failed": [n for n, v in (("Kalshi", k), ("Polymarket", p)) if not v],
            "asOf": now_ms()}


# ----------------------------------------------------------------- internet trends

def local(el):
    return el.tag.rsplit("}", 1)[-1]


def xml(body):
    try:
        return ET.fromstring(body)
    except ET.ParseError:                   # a stray "&" is the usual fault
        return ET.fromstring(re.sub(rb"&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)", b"&amp;", body))


def rss_rows(body, limit=15, about_len=140, first_para=False):
    """Title, link, short description and time of each item in an RSS or Atom feed. first_para keeps only the
    description's first paragraph, for feeds that put a README or link labels after it."""
    root = xml(body)
    out = []
    for el in root.iter():
        if local(el) not in ("item", "entry"):
            continue
        kids = {}
        for c in el:
            kids.setdefault(local(c), c)
        title = S.clean_text(kids["title"].text if "title" in kids else "")
        link = ""
        if "link" in kids:
            link = (kids["link"].text or "").strip() or kids["link"].get("href", "")
        desc = ""
        for k in ("description", "summary", "content"):
            if k in kids and kids[k].text:
                raw = kids[k].text
                desc = S.clean_text(raw.split("</p>", 1)[0] if first_para else raw)
                break
        if not about_len:
            desc = ""
        elif len(desc) > about_len:
            desc = desc[:about_len].rsplit(" ", 1)[0] + "…"
        t = None
        for k in ("pubDate", "published", "updated"):
            if k in kids and t is None:
                t = S.parse_time(kids[k].text)
        if title and link.startswith(("https://", "http://")):
            out.append({"title": title, "link": link.replace("http://", "https://", 1), "note": desc, "time": t})
        if len(out) >= limit:
            break
    return out


def google_trends():
    root = xml(S.fetch("https://trends.google.com/trending/rss?geo=US", 600, 12))
    out = []
    for item in root.iter():
        if local(item) != "item":
            continue
        title, traffic, t, news_t, news_u, news_s = "", "", None, "", "", ""
        for c in item:
            n = local(c)
            if n == "title":
                title = S.clean_text(c.text)
            elif n == "approx_traffic":
                traffic = (c.text or "").strip()
            elif n == "pubDate":
                t = S.parse_time(c.text)
            elif n == "news_item" and not news_u:
                for g in c:
                    if local(g) == "news_item_title":
                        news_t = S.clean_text(g.text)
                    elif local(g) == "news_item_url":
                        news_u = (g.text or "").strip()
                    elif local(g) == "news_item_source":
                        news_s = S.clean_text(g.text)
        if not title:
            continue
        out.append({"title": title, "detail": (traffic + " searches") if traffic else "",
                    "note": ("%s (%s)" % (news_t, news_s) if news_s else news_t) if news_t else "",
                    "link": news_u if news_u.startswith("https://") else "https://www.google.com/search?q=" + urllib.parse.quote(title),
                    "time": t})
        if len(out) >= 20:
            break
    return out


WIKI_SKIP = re.compile(r"^(Main_Page|Special:|Wikipedia:|Portal:|File:|Help:|Template:|Category:|Talk:|User:|Draft:|-$)")
# adult sites, whose pages bots push up the list; Wikipedia's own Top 25 Report leaves them out too
WIKI_NOISE = re.compile(r"(?i)porn|xvideos|xhamster|onlyfans|hentai|(^|\W)xxx(\W|$)")


def wikipedia():
    for back in (1, 2):
        day = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=back)).strftime("%Y/%m/%d")
        url = "https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia/all-access/" + day
        d = S.attempt(lambda: json.loads(S.fetch(url, 3600, 15, S.SEC_UA)))
        arts = ((d or {}).get("items") or [{}])[0].get("articles") or []
        if arts:
            out = []
            for a in arts:
                name = a.get("article") or ""
                if WIKI_SKIP.match(name) or WIKI_NOISE.search(name):
                    continue
                out.append({"title": name.replace("_", " "), "detail": "{:,} views".format(a.get("views") or 0),
                            "link": "https://en.wikipedia.org/wiki/" + urllib.parse.quote(name), "n": a.get("views")})
                if len(out) >= 15:
                    break
            return out
    raise ValueError("no Wikipedia list yet")


def hacker_news():
    try:
        d = json.loads(S.fetch("https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=20", 600, 8))
    except Exception:                         # the search service is sometimes slow: the site's own feed has no scores
        rows = rss_rows(S.fetch("https://news.ycombinator.com/rss", 600, 12), 15, 0)
        return [dict(r, note=S.domain_name(r["link"]), detail="") for r in rows]
    out = []
    for h in d.get("hits") or []:
        item = "https://news.ycombinator.com/item?id=%s" % h.get("objectID")
        url = h.get("url") or item
        out.append({"title": S.clean_text(h.get("title")), "link": url,
                    "detail": "%s points, %s comments" % (h.get("points") or 0, h.get("num_comments") or 0),
                    "note": S.domain_name(url) if h.get("url") else "Hacker News", "time": (h.get("created_at_i") or 0) * 1000 or None,
                    "n": h.get("points")})
    return sorted(out, key=lambda r: -(r["n"] or 0))[:15]


def reddit_stocks():
    d = json.loads(S.fetch("https://apewisdom.io/api/v1.0/filter/all-stocks/page/1", 900, 12))
    out = []
    for r in (d.get("results") or [])[:15]:
        sym = (r.get("ticker") or "").upper()
        now, before = S.num(r.get("mentions")) or 0, S.num(r.get("mentions_24h_ago"))
        change = ""
        if before:
            pct = (now / before - 1) * 100
            change = " (%s%.0f%% from a day earlier)" % ("+" if pct >= 0 else "", pct)
        out.append({"title": sym, "symbol": sym if S.SYM_RE.match(sym) else None,
                    "note": htmllib.unescape(htmllib.unescape(r.get("name") or "")),
                    "detail": "{:,.0f} mentions".format(now) + change,
                    "link": "https://apewisdom.io/stocks/%s/" % urllib.parse.quote(sym), "n": now})
    return out


def stocktwits():
    d = json.loads(S.fetch("https://api.stocktwits.com/api/2/trending/symbols.json", 900, 12))
    out = []
    for s in (d.get("symbols") or [])[:15]:
        sym = (s.get("symbol") or "").upper()
        stock = bool(S.SYM_RE.match(sym)) and not sym.endswith(".X") and (s.get("exchange") or "").upper() not in ("CRYPTO", "")
        out.append({"title": sym, "symbol": sym if stock else None, "note": s.get("title") or "",
                    "detail": "{:,} watching".format(s.get("watchlist_count") or 0) if s.get("watchlist_count") else "",
                    "link": "https://stocktwits.com/symbol/" + urllib.parse.quote(sym)})
    return out


def price_text(p):
    p = S.num(p)
    if p is None:
        return ""
    return "${:,.2f}".format(p) if p >= 1 else "$%.4g" % p


def coingecko():
    d = json.loads(S.fetch("https://api.coingecko.com/api/v3/search/trending", 900, 12))
    out = []
    for c in (d.get("coins") or [])[:15]:
        it = c.get("item") or {}
        data = it.get("data") or {}
        ch = S.num((data.get("price_change_percentage_24h") or {}).get("usd"))
        bits = [price_text(data.get("price"))]
        if ch is not None:
            bits.append("%+.1f%% in 24 hours" % ch)
        out.append({"title": "%s (%s)" % (it.get("name") or "", (it.get("symbol") or "").upper()),
                    "detail": ", ".join(b for b in bits if b),
                    "note": "#%d by market value" % it["market_cap_rank"] if it.get("market_cap_rank") else "",
                    "link": "https://www.coingecko.com/en/coins/" + urllib.parse.quote(it.get("id") or "")})
    return out


def github():
    # each description is the project's own line, then its whole README
    return rss_rows(S.fetch("https://mshibanami.github.io/GitHubTrendingRSS/daily/all.xml", 3600, 15), 15, first_para=True)


def product_hunt():
    # each description is the product's tagline, then "Discussion | Link"
    return rss_rows(S.fetch("https://www.producthunt.com/feed", 1800, 15), 15, first_para=True)


# id, title, what it is, fetcher, home page
TREND_LISTS = [
    ("google", "Google searches", "Trending searches in the US right now", google_trends,
     "https://trends.google.com/trending?geo=US"),
    ("reddit", "Most-mentioned stocks on Reddit", "Mentions across investing communities in the past day, counted by ApeWisdom",
     reddit_stocks, "https://apewisdom.io/"),
    ("stocktwits", "Trending on Stocktwits", "Symbols traders are talking about most", stocktwits,
     "https://stocktwits.com/sentiment/trending"),
    ("wiki", "Most-read on Wikipedia", "Yesterday's most-read English Wikipedia articles", wikipedia,
     "https://en.wikipedia.org/wiki/Wikipedia:Top_25_Report"),
    ("hn", "Hacker News", "What people in tech and startups are reading", hacker_news, "https://news.ycombinator.com/"),
    ("coins", "Trending coins", "The most-searched coins on CoinGecko", coingecko,
     "https://www.coingecko.com/en/highlights/trending-crypto"),
    ("github", "Trending on GitHub", "Code projects gaining the most stars today", github, "https://github.com/trending"),
    ("launches", "New on Product Hunt", "Products launched today", product_hunt, "https://www.producthunt.com/"),
]
TREND_NAMES = {"google": "Google Trends", "reddit": "ApeWisdom (Reddit)", "stocktwits": "Stocktwits",
               "wiki": "Wikipedia pageviews", "hn": "Hacker News", "coins": "CoinGecko", "github": "GitHub trending",
               "launches": "Product Hunt"}


def trends():
    got = run([(TREND_NAMES[tid], fn) for tid, _, _, fn, _ in TREND_LISTS], 30)
    out = []
    for (tid, title, about, _, home), (_, rows) in zip(TREND_LISTS, got):
        out.append({"id": tid, "name": title, "about": about, "home": home, "ok": rows is not None, "rows": rows or []})
    return {"lists": out, "asOf": now_ms()}


# ----------------------------------------------------------------- disasters and storms

LEVELS = {"red": 3, "orange": 2, "yellow": 1, "green": 0}
GDACS_KIND = {"TC": "Tropical cyclone", "FL": "Flood", "VO": "Volcano", "DR": "Drought", "WF": "Wildfire", "EQ": "Earthquake"}


def quakes():
    d = json.loads(S.fetch("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_week.geojson", 600, 15))
    out = []
    for f in d.get("features") or []:
        p = f.get("properties") or {}
        # USGS's "tsunami" flag only marks a large quake at sea, not a warning, so it isn't shown
        out.append({"kind": "Earthquake", "title": p.get("place") or p.get("title") or "Earthquake", "place": "",
                    "level": (p.get("alert") or "").lower() or None, "time": p.get("time"), "link": p.get("url") or "",
                    "detail": "Magnitude %.1f" % p["mag"] if p.get("mag") is not None else "", "mag": p.get("mag"), "current": True})
    return out


def tidy_list(s):
    """'Aruba, , Brazil' as 'Aruba, Brazil': GDACS leaves blanks in its lists of countries."""
    return re.sub(r"\s*,(\s*,)+\s*", ", ", s or "").strip(" ,")


def gdacs():
    url = ("https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC;FL;VO;DR;WF&alertlevel=orange;red")
    d = json.loads(S.fetch(url, 900, 20))
    week = time.time() * 1000 - 7 * 86400000
    out = []
    for f in d.get("features") or []:
        p = f.get("properties") or {}
        start, end = S.parse_time(p.get("fromdate")), S.parse_time(p.get("todate"))
        current = str(p.get("iscurrent")).lower() == "true"
        if not current and (end or 0) < week:
            continue
        sev = (p.get("severitydata") or {}).get("severitytext") or ""
        link = (p.get("url") or {}).get("report") or "https://www.gdacs.org/"
        out.append({"kind": GDACS_KIND.get(p.get("eventtype"), "Disaster"), "title": tidy_list(p.get("name") or p.get("eventname")),
                    "place": tidy_list(p.get("country")), "level": (p.get("alertlevel") or "").lower() or None, "time": start,
                    "until": end, "link": link, "detail": sev, "current": current})
    return out


def storms():
    d = json.loads(S.fetch("https://www.nhc.noaa.gov/CurrentStorms.json", 900, 15))
    out = []
    names = {"HU": "Hurricane", "TS": "Tropical storm", "TD": "Tropical depression", "STS": "Subtropical storm",
             "PTC": "Potential tropical cyclone", "PC": "Post-tropical cyclone"}
    for s in d.get("activeStorms") or []:
        kind = names.get(s.get("classification"), "Tropical system")
        bits = []
        if S.num(s.get("intensity")):
            bits.append("top winds near %d mph" % round(S.num(s["intensity"]) * 1.15078))     # the feed gives knots
        out.append({"kind": kind, "title": "%s %s" % (kind, s.get("name") or ""), "place": "Atlantic or East Pacific",
                    "level": "orange" if s.get("classification") == "HU" else "yellow", "time": S.parse_time(s.get("lastUpdate")),
                    "link": ((s.get("publicAdvisory") or {}).get("url")) or "https://www.nhc.noaa.gov/", "detail": ", ".join(bits),
                    "current": True})
    return out


def hazards():
    got = dict(run([("USGS earthquakes", quakes), ("GDACS disaster alerts", gdacs), ("National Hurricane Center", storms)], 30))
    events = [e for v in got.values() for e in v or []]
    events.sort(key=lambda e: (e["current"], LEVELS.get(e["level"] or "", -1), e.get("mag") or 0, e["time"] or 0), reverse=True)
    return {"events": events[:30], "failed": [n for n, v in got.items() if v is None], "asOf": now_ms()}


# ----------------------------------------------------------------- what's coming

WHEN = {"time-pre-market": "before the open", "time-after-hours": "after the close"}


def earnings_day(day):
    d = json.loads(S.fetch(S.NASDAQ + "calendar/earnings?date=" + day.isoformat(), 3 * 3600, 15))
    out = []
    for r in ((d.get("data") or {}).get("rows") or []):
        sym, cap = (r.get("symbol") or "").strip().upper(), S.num(r.get("marketCap"))
        if not S.SYM_RE.match(sym) or not cap or cap < 1e10:
            continue
        out.append({"date": day.isoformat(), "symbol": sym, "name": S.short_name(r.get("name") or ""), "cap": cap,
                    "when": WHEN.get(r.get("time"), ""), "eps": r.get("epsForecast") or "", "ests": r.get("noOfEsts") or ""})
    return sorted(out, key=lambda r: -r["cap"])[:12]


def earnings():
    days, d = [], S.ny_now().date()
    while len(days) < 5:
        if S.trading_day(d):
            days.append(d)
        d += dt.timedelta(days=1)
    rows = []
    for res in _inner.map(lambda day: S.attempt(earnings_day, day), days):
        rows += res or []
    return rows


def ipo_month(month):
    d = (json.loads(S.fetch(S.NASDAQ + "ipo/calendar?date=" + month, 3 * 3600, 15)).get("data") or {})
    out = []
    for status, rows in (("expected", ((d.get("upcoming") or {}).get("upcomingTable") or {}).get("rows")),
                         ("priced", (d.get("priced") or {}).get("rows"))):
        for r in rows or []:
            day = parse_day(r.get("expectedPriceDate") or r.get("pricedDate") or "")
            if not day:
                continue
            out.append({"date": day.isoformat(), "symbol": (r.get("proposedTickerSymbol") or "").strip(),
                        "name": S.short_name(r.get("companyName") or ""), "exchange": r.get("proposedExchange") or "",
                        "price": r.get("proposedSharePrice") or "", "shares": r.get("sharesOffered") or "",
                        "value": r.get("dollarValueOfSharesOffered") or "", "status": status})
    return out


def ipos():
    today = S.ny_now().date()
    nxt = (today.replace(day=1) + dt.timedelta(days=32)).replace(day=1)
    rows = []
    for m in (today.strftime("%Y-%m"), nxt.strftime("%Y-%m")):
        rows += S.attempt(ipo_month, m) or []
    lo, hi = (today - dt.timedelta(days=14)).isoformat(), (today + dt.timedelta(days=45)).isoformat()
    seen, out = set(), []
    for r in sorted(rows, key=lambda r: r["date"]):
        k = (r["symbol"], r["name"])
        if lo <= r["date"] <= hi and k not in seen:
            seen.add(k)
            out.append(r)
    return out[:30]


def fed_meetings():
    out = []
    for ev in kalshi_events("KXFEDDECISION", 4):
        day = (ev.get("strike_date") or "")[:10]
        card = S.attempt(kalshi_card, ev, "", "")
        top = (card or {}).get("outcomes") or []
        out.append({"date": day, "title": "Fed rate decision",
                    "detail": ("Prediction markets: %s %.0f%%" % (top[0]["name"], top[0]["chance"])) if top else "",
                    "link": "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm"})
    return [r for r in out if r["date"]]


def calendar():
    jobs = [("Fed meetings (Kalshi)", fed_meetings), ("Economic calendar (Nasdaq)", lambda: S.macro()["events"]),
            ("Earnings calendar (Nasdaq)", earnings), ("IPO calendar (Nasdaq)", ipos)]
    got = dict(run(jobs, 40))
    today = S.ny_now().date().isoformat()
    return {"fed": got["Fed meetings (Kalshi)"] or [],
            "macro": [e for e in got["Economic calendar (Nasdaq)"] or [] if e.get("date", "") >= today],
            "earnings": got["Earnings calendar (Nasdaq)"] or [], "ipos": got["IPO calendar (Nasdaq)"] or [],
            "failed": [n for n, v in got.items() if v is None], "asOf": now_ms()}


# ----------------------------------------------------------------- every source

DATA_SOURCES = [
    ("CNBC quotes", "Prices", "Futures, world indexes, yields, commodities, currencies, crypto and funds", "https://www.cnbc.com/markets/"),
    ("BLS", "Economy", "Inflation, jobs, pay and job openings (US Bureau of Labor Statistics)", "https://www.bls.gov/"),
    ("New York Fed", "Economy", "The fed funds rate and SOFR", "https://www.newyorkfed.org/markets/reference-rates"),
    ("Freddie Mac", "Economy", "Weekly mortgage rates", "https://www.freddiemac.com/pmms"),
    ("US Treasury", "Economy", "The national debt (Fiscal Data)", "https://fiscaldata.treasury.gov/"),
    ("World Bank", "Economy", "Growth and inflation by country", "https://data.worldbank.org/"),
    ("Kalshi", "Odds", "A regulated US prediction market: the Fed, inflation, jobs, growth and recession",
     "https://kalshi.com/"),
    ("Polymarket", "Odds", "A prediction market: world affairs, politics, the economy, tech and crypto", "https://polymarket.com/"),
    ("Google Trends", "Trends", "Trending searches in the US", "https://trends.google.com/trending?geo=US"),
    ("ApeWisdom (Reddit)", "Trends", "Stock mentions on Reddit's investing communities", "https://apewisdom.io/"),
    ("Stocktwits", "Trends", "Symbols traders are talking about", "https://stocktwits.com/"),
    ("Wikipedia pageviews", "Trends", "The most-read articles", "https://wikimedia.org/api/rest_v1/"),
    ("Hacker News", "Trends", "The tech front page", "https://news.ycombinator.com/"),
    ("CoinGecko", "Trends", "Trending coins", "https://www.coingecko.com/"),
    ("GitHub trending", "Trends", "Fast-rising code projects", "https://github.com/trending"),
    ("Product Hunt", "Trends", "New product launches", "https://www.producthunt.com/"),
    ("USGS earthquakes", "Hazards", "Significant earthquakes in the past week", "https://earthquake.usgs.gov/"),
    ("GDACS disaster alerts", "Hazards", "Orange and red alerts for storms, floods, volcanoes, droughts and wildfires",
     "https://www.gdacs.org/"),
    ("National Hurricane Center", "Hazards", "Active Atlantic and East Pacific storms", "https://www.nhc.noaa.gov/"),
    ("Fed meetings (Kalshi)", "Calendar", "Upcoming Fed decisions and what markets expect", "https://kalshi.com/markets/kxfeddecision"),
    ("Economic calendar (Nasdaq)", "Calendar", "US economic releases", "https://www.nasdaq.com/market-activity/economic-calendar"),
    ("Earnings calendar (Nasdaq)", "Calendar", "Earnings from companies worth $10 billion or more",
     "https://www.nasdaq.com/market-activity/earnings"),
    ("IPO calendar (Nasdaq)", "Calendar", "New listings, expected and recently priced", "https://www.nasdaq.com/market-activity/ipos"),
]

# Free sources that were checked and left out, and why.
SKIPPED = [
    ("FRED (St. Louis Fed)", "Needs a free API key, and its site didn't answer from here; BLS, the New York Fed, Freddie Mac "
                             "and the Treasury supply the same numbers"),
    ("EIA data API", "Needs a free API key; EIA's news feeds are included and oil and gas prices come from CNBC"),
    ("BEA (GDP and spending)", "Needs a free API key; GDP odds come from Kalshi and world growth from the World Bank"),
    ("Congress.gov", "Needs a free API key; Congress news comes from Politico, Roll Call, The Hill and others"),
    ("ACLED (conflict data)", "Needs a free account"),
    ("NewsAPI, Finnhub, Alpha Vantage, Polygon", "Need free API keys"),
    ("GDELT (world news database)", "Free, but turned away every request as too many"),
    ("IMF data", "Turns away automated requests"),
    ("Reddit", "Blocks apps without an approved key; ApeWisdom's count of Reddit stock mentions is used instead"),
    ("CNN Fear & Greed", "Turns away automated requests"),
    ("ReliefWeb", "Its old free API has shut down; GDACS covers disasters"),
    ("USDA", "Turns away automated requests; crop prices come from CNBC and farm news from Farm Progress"),
    ("PredictIt", "Its free data has no trading volume, so its odds can't be weighed"),
    ("Manifold", "Play money rather than real-money odds"),
]


def sources():
    with _status_lock:
        st = dict(_status)
    feeds = []
    for c, pub, label, url, ua in FEEDS:
        s = st.get(label) or {}
        feeds.append({"name": label, "cat": CAT[c][1], "ok": s.get("ok"), "count": s.get("count"), "checked": s.get("t")})
    for c, label, _ in FR_JOBS:
        s = st.get(label) or {}
        feeds.append({"name": label, "cat": CAT[c][1], "ok": s.get("ok"), "count": s.get("count"), "checked": s.get("t")})
    data = []
    for name, group, what, home in DATA_SOURCES:
        s = st.get(name) or {}
        data.append({"name": name, "group": group, "what": what, "home": home, "ok": s.get("ok"), "checked": s.get("t")})
    return {"feeds": feeds, "data": data, "skipped": [{"name": n, "why": w} for n, w in SKIPPED], "asOf": now_ms()}


# ----------------------------------------------------------------- the reply

PARTS = {"drivers": (drivers, 300), "prices": (prices, 15), "econ": (econ, 1800), "odds": (odds, 120),
         "trends": (trends, 600), "hazards": (hazards, 600), "calendar": (calendar, 1800), "sources": (sources, 0)}


def valid(part, cat=""):
    return part in PARTS or (part == "news" and cat in CAT)


def reply(part, cat=""):
    if part == "news":
        d = memo(("news", cat), 120, lambda: news(cat))
    else:
        fn, ttl = PARTS[part]
        d = memo(part, ttl, fn) if ttl else fn()
    return dict(d, age=round(max(0, time.time() - d["asOf"] / 1000), 1))


def categories():
    return [{"id": k, "name": t, "about": a} for k, t, a, _, _ in CATS]
