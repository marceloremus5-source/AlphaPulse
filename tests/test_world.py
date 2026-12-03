"""World (world.py): sorting headlines into themes, turning prediction markets and agency figures into what the
World view shows, reading feeds, and what World lets into the shared copy. Nothing here touches the network:
fetch() gives canned answers. Run from the Pulse folder:  python3 -m unittest discover -s tests
"""
import datetime as dt
import json
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import server  # noqa: E402  (importing it sets World up)
import world  # noqa: E402
import make_share  # noqa: E402


class Themes(unittest.TestCase):
    # headline -> themes it must be counted in
    CASES = [
        ("Israel and Hamas agree to a ceasefire in Gaza", {"war"}),
        ("Fed holds interest rates steady as inflation cools", {"rates", "inflation"}),
        ("Oil jumps as OPEC+ agrees to deeper output cuts", {"energy"}),
        ("Nvidia unveils new AI chips for data centers", {"ai"}),
        ("European Union fines Apple over App Store rules", {"regulation", "europe"}),
        ("US imposes new tariffs on Chinese imports", {"trade", "china"}),
        ("Bitcoin tops $100,000 as crypto rally builds", {"crypto"}),
        ("Hurricane makes landfall in Florida", {"disasters"}),
        ("UAW members vote to approve new contract", {"jobs"}),
        ("Senate passes spending bill to avoid a government shutdown", {"politics", "fiscal"}),
        ("Ransomware attack forces hospital network outage", {"cyber", "health"}),
    ]
    # headline -> a theme that only looks like it applies
    LOOKALIKES = [
        ("The streaming wars heat up as Netflix raises prices", "war"),
        ("A price war breaks out among budget airlines", "war"),
        ("Settlers clash with residents in the West Bank", "banks"),
        ("Server farms strain the power grid", "food"),
        ("Blue chips rally after strong earnings", "ai"),
        ("Coast Guard seizes drug boats in the Caribbean", "health"),
        ("Union Pacific shares climb on volume", "jobs"),
        ("Climbers reach the summit of Everest", "geo"),
        ("Fine dining chains struggle to fill tables", "regulation"),
    ]

    def test_headlines_land_in_their_themes(self):
        for title, want in self.CASES:
            self.assertLessEqual(want, set(world.themes_of(title)), title)

    def test_lookalike_words_stay_out(self):
        for title, theme in self.LOOKALIKES:
            self.assertNotIn(theme, world.themes_of(title), title)

    def test_every_theme_has_a_name_an_explanation_and_prices(self):
        for tid, name, about, words, caps, assets in world.THEMES:
            self.assertTrue(name and about.endswith(".") and assets, tid)


def km(sub, bid, ask, last=None, prev=None, floor=None, kind=None, vol=0, status="active"):
    """A Kalshi market as its API gives it: prices in dollars, as strings."""
    m = {"yes_sub_title": sub, "yes_bid_dollars": "%.4f" % bid, "yes_ask_dollars": "%.4f" % ask,
         "last_price_dollars": "%.4f" % (last if last is not None else (bid + ask) / 2), "volume_24h_fp": str(vol),
         "status": status, "close_time": "2026-12-10T19:00:00Z"}
    if prev is not None:
        m["previous_price_dollars"] = "%.4f" % prev
    if floor is not None:
        m["floor_strike"] = floor
    if kind:
        m["strike_type"] = kind
    return m


class Kalshi(unittest.TestCase):
    def test_price_is_the_middle_of_a_tight_market_else_the_last_trade(self):
        self.assertAlmostEqual(world.kprice(km("", .68, .72, last=.60)), .70)
        self.assertAlmostEqual(world.kprice(km("", .30, .60, last=.55)), .55)      # too wide to trust the middle
        self.assertAlmostEqual(world.kprice({"last_price_dollars": "0.4"}), .40)

    def test_above_contracts_become_ranges_that_add_up_to_100(self):
        out = world.ladder([km("Above 3.5%", .19, .21, floor=3.5, kind="greater"),
                            km("Above 3.0%", .69, .71, floor=3.0, kind="greater")])
        self.assertEqual([o["name"] for o in out], ["3.0% or lower", "3.0% to 3.5%", "above 3.5%"])
        self.assertEqual([o["chance"] for o in out], [30.0, 50.0, 20.0])

    def test_a_higher_strike_never_gets_a_negative_range(self):
        out = world.ladder([km("Above 3.0%", .49, .51, floor=3.0, kind="greater"),
                            km("Above 3.5%", .59, .61, floor=3.5, kind="greater")])
        self.assertEqual([o["chance"] for o in out], [50.0, 0.0, 50.0])

    def test_only_the_three_likeliest_ranges_are_kept_in_order(self):
        out = world.ladder([km("Above %.1f%%" % f, p - .01, p + .01, floor=f, kind="greater")
                            for f, p in ((2.5, .90), (3.0, .60), (3.5, .30), (4.0, .05))])
        self.assertEqual([o["name"] for o in out], ["2.5% to 3.0%", "3.0% to 3.5%", "3.5% to 4.0%"])

    def test_a_decision_with_several_outcomes(self):
        ev = {"title": "Fed decision in Dec 2026?", "sub_title": "On Dec 9, 2026", "series_ticker": "KXFEDDECISION",
              "markets": [km("Cut 25bps", .05, .07, last=.06, prev=.10, vol=1000),
                          km("Hold", .90, .92, last=.91, prev=.85, vol=5000),
                          km("Hike 25bps", .01, .03, last=.02, prev=.02, vol=200),
                          km("Hike 50bps", .50, .50, status="settled")]}
        c = world.kalshi_card(ev, "Fed and interest rates", "")
        self.assertEqual([(o["name"], o["chance"], o["move"]) for o in c["outcomes"]],
                         [("Hold", 91.0, 6.0), ("Cut 25bps", 6.0, -4.0), ("Hike 25bps", 2.0, 0.0)])
        self.assertEqual((c["venue"], c["title"], c["when"], c["volume24h"]), ("Kalshi", ev["title"], ev["sub_title"], 6200))
        self.assertEqual(c["link"], "https://kalshi.com/markets/kxfeddecision")
        self.assertEqual(c["ends"], server.parse_time("2026-12-10T19:00:00Z"))

    def test_a_yes_or_no_question(self):
        c = world.kalshi_card({"title": "Recession in 2026?", "series_ticker": "KXRECSSNBER",
                               "markets": [km("", .10, .12, last=.11, prev=.13)]}, "Economy", "")
        self.assertEqual(c["outcomes"], [{"name": "Yes", "chance": 11.0, "move": -2.0}])

    def test_an_event_with_no_markets_is_left_out(self):
        self.assertIsNone(world.kalshi_card({"title": "x", "markets": []}, "Economy", ""))


def pm(name, yes, change=None, active=True, closed=False):
    """A Polymarket market: outcomes and prices come as JSON text."""
    return {"groupItemTitle": name, "question": name + "?", "active": active, "closed": closed,
            "outcomes": '["Yes", "No"]', "outcomePrices": json.dumps(["%.3f" % yes, "%.3f" % (1 - yes)]),
            "oneDayPriceChange": change}


class Polymarket(unittest.TestCase):
    def event(self, title, markets, **kw):
        return dict({"title": title, "slug": "some-event", "volume24hr": 12345.6, "endDate": "2027-01-28T00:00:00Z",
                     "markets": markets}, **kw)

    def test_a_yes_or_no_question_shows_yes_and_its_move(self):
        c = world.poly_card(self.event("Will the Fed cut in January?", [pm("", .62, change=.05)]), "Economy")
        self.assertEqual(c["outcomes"], [{"name": "Yes", "chance": 62.0, "move": 5.0}])
        self.assertEqual((c["venue"], c["link"], c["volume24h"]), ("Polymarket", "https://polymarket.com/event/some-event", 12346))

    def test_one_winner_among_many_shows_the_four_likeliest(self):
        names = [("A", .40), ("B", .25), ("C", .15), ("D", .10), ("E", .06), ("F", .04)]
        c = world.poly_card(self.event("Who will win?", [pm(n, p) for n, p in names], negRisk=True), "Politics")
        self.assertEqual([o["name"] for o in c["outcomes"]], ["A", "B", "C", "D"])

    def test_separate_questions_show_the_four_nearest_even_odds_in_order(self):
        dates = [("March", .10), ("June", .35), ("September", .52), ("December", .66), ("2027", .80), ("2028", .90)]
        c = world.poly_card(self.event("When will it happen?", [pm(n, p) for n, p in dates]), "World affairs")
        self.assertEqual([o["name"] for o in c["outcomes"]], ["June", "September", "December", "2027"])

    def test_coin_flips_and_word_games_are_skipped(self):
        for title in ("Bitcoin Up or Down on December 3?", "Elon Musk # of tweets Dec 1-8?",
                      "Will Powell say 'inflation' at the press conference?", "What will Trump mention this week?"):
            self.assertIsNone(world.poly_card(self.event(title, [pm("", .5)]), "Economy"), title)

    def test_closed_markets_and_events_without_a_link_are_skipped(self):
        self.assertIsNone(world.poly_card(self.event("Over?", [pm("", .5, closed=True)]), "Economy"))
        self.assertIsNone(world.poly_card(self.event("No link?", [pm("", .5)], slug=""), "Economy"))


class Figures(unittest.TestCase):
    BLS_REPLY = {"Results": {"series": [
        {"seriesID": "CUUR0000SA0", "data": [
            {"year": "2026", "period": "M10", "value": "330.0"},          # no Oct 2025 figure to compare with
            {"year": "2026", "period": "M09", "value": "329.0"},
            {"year": "2026", "period": "M08", "value": "328.0"},
            {"year": "2025", "period": "M13", "value": "999"},            # the yearly average, not a month
            {"year": "2025", "period": "M09", "value": "317.26"},
            {"year": "2025", "period": "M08", "value": "317.0"}]},
        {"seriesID": "LNS14000000", "data": [{"year": "2026", "period": "M10", "value": "4.1"},
                                             {"year": "2026", "period": "M09", "value": "4.2"}]},
        {"seriesID": "CES0000000001", "data": [{"year": "2026", "period": "M10", "value": "160,165"},
                                               {"year": "2026", "period": "M09", "value": "160,000"}]},
    ]}}

    def test_labor_figures(self):
        rows = {r["name"]: r for r in world.bls_rows(self.BLS_REPLY)}
        self.assertEqual(list(rows), ["Consumer prices (CPI)", "Unemployment rate", "Jobs added"])
        cpi = rows["Consumer prices (CPI)"]
        self.assertEqual((cpi["shown"], cpi["period"], cpi["prevShown"], cpi["prevPeriod"]), ("3.7%", "Sep 2026", "3.5%", "Aug 2026"))
        self.assertEqual(cpi["note"], "There's no Oct 2025 figure to compare Oct 2026 with, so this is Sep 2026")
        u = rows["Unemployment rate"]
        self.assertEqual((u["shown"], u["prevShown"], u["period"], u["note"]), ("4.1%", "4.2%", "Oct 2026", None))
        jobs = rows["Jobs added"]
        self.assertEqual((jobs["shown"], jobs["prevShown"]), ("+165,000", None))
        self.assertEqual(cpi["link"], "https://data.bls.gov/timeseries/CUUR0000SA0")

    def test_mortgage_rates_with_a_year_earlier(self):
        text = ("date,pmms30,pmms30p,pmms15,pmms15p\n11/27/2025,6.23,0.6,5.51,0.6\n"
                "11/26/2026,7.21,0.6,6.41,0.6\n11/19/2026,7.10,0.6,6.30,0.6\n")
        r30, r15 = world.mortgage_rows(text)
        self.assertEqual((r30["shown"], r30["prevShown"], r30["period"], r30["note"]),
                         ("7.21%", "7.10%", "Week of Nov 26, 2026", "6.23% a year earlier"))
        self.assertEqual((r15["name"], r15["shown"], r15["note"]), ("15-year mortgage rate", "6.41%", "5.51% a year earlier"))
        self.assertEqual(world.mortgage_rows("date,pmms30,pmms15\n11/26/2026,7.21,6.41\n"), [])


def fake_fetch(answers, log=None):
    def fetch(url, ttl, timeout=10, ua=None):
        if log is not None:
            log.append((url, ttl, ua))
        for part, body in answers.items():
            if part in url:
                return body
        raise OSError("no canned answer for " + url)
    return fetch


class Feeds(unittest.TestCase):
    def setUp(self):
        world._parsed.clear()

    RSS = (b'<?xml version="1.0"?><rss version="2.0"><channel><title>EIA</title>'
           b'<item><title>Oil output rises</title><link>/pressroom/releases/press123.php</link><pubDate>Tue, 01 Dec 2026 15:00:00 GMT</pubDate></item>'
           b'<item><title>Full link</title><link>https://www.eia.gov/a.php</link><pubDate>Tue, 01 Dec 2026 14:00:00 GMT</pubDate></item>'
           b'<item><title>Elsewhere</title><link>//cdn.example.com/x</link></item></channel></rss>')
    URL = "https://www.eia.gov/rss/press_rss.xml"

    def test_links_without_the_site_get_it(self):
        with mock.patch.object(server, "fetch", fake_fetch({"eia.gov": self.RSS})):
            got = world.items_for(self.URL, "EIA")
        self.assertEqual([(i["title"], i["link"], i["source"]) for i in got],
                         [("Oil output rises", "https://www.eia.gov/pressroom/releases/press123.php", "EIA"),
                          ("Full link", "https://www.eia.gov/a.php", "EIA")])

    def test_an_unchanged_feed_is_not_parsed_again_and_answers_are_copies(self):
        with mock.patch.object(server, "fetch", fake_fetch({"eia.gov": self.RSS})), \
                mock.patch.object(server, "parse_feed", wraps=server.parse_feed) as parse:
            first = world.items_for(self.URL, "EIA")
            first[0]["title"] = "changed by a caller"
            again = world.items_for(self.URL, "EIA")
            self.assertEqual(parse.call_count, 1)
            self.assertEqual(again[0]["title"], "Oil output rises")
        with mock.patch.object(server, "fetch", fake_fetch({"eia.gov": self.RSS + b" "})), \
                mock.patch.object(server, "parse_feed", wraps=server.parse_feed) as parse:
            world.items_for(self.URL, "EIA")                    # a new answer is parsed
            self.assertEqual(parse.call_count, 1)

    def test_google_news_is_asked_less_often_and_the_sec_gets_its_contact_header(self):
        log = []
        with mock.patch.object(server, "fetch", fake_fetch({"": self.RSS}, log)):
            world.items_for(server.GOOGLE_NEWS + "rss/search?q=tariffs", None)
            world.items_for("https://www.sec.gov/news/pressreleases.rss", "SEC", world.SEC)
        self.assertEqual(log[0][1], 900)
        self.assertEqual(log[1][2], server.SEC_UA)

    def test_a_publishers_own_feed_keeps_its_name_and_google_names_are_tidied(self):
        own = (b'<rss><channel><item><title>A</title><link>https://www.france24.com/a</link>'
               b'<source>\xc2\xa9 Someone, AFP</source></item></channel></rss>')
        with mock.patch.object(server, "fetch", fake_fetch({"france24": own})):
            self.assertEqual(world.items_for("https://www.france24.com/en/rss", "France 24")[0]["source"], "France 24")
        google = (b'<rss><channel><item><title>B - ABC News</title><link>https://news.google.com/rss/articles/x</link>'
                  b'<source url="https://abcnews.go.com">ABC News - Breaking News, Latest News and Videos</source></item>'
                  b'<item><title>C - WSJ</title><link>https://news.google.com/rss/articles/y</link><source>WSJ</source></item>'
                  b'<item><title>D</title><link>https://news.google.com/rss/articles/z</link><source>Reuters</source></item></channel></rss>')
        with mock.patch.object(server, "fetch", fake_fetch({"news.google.com": google})):
            got = world.items_for(server.GOOGLE_NEWS + "rss/search?q=x", None)
        self.assertEqual([(i["title"], i["source"]) for i in got],
                         [("B", "ABC News"), ("C", "The Wall Street Journal"), ("D", "Reuters")])

    def test_federal_register_documents(self):
        pres = {"results": [
            {"title": "Adjusting Imports of Steel", "html_url": "https://www.federalregister.gov/d/2026-1",
             "publication_date": "2026-12-01", "type": "Presidential Document"},
            {"title": "", "html_url": "https://www.federalregister.gov/d/2026-2", "publication_date": "2026-12-01"},
            {"title": "No link", "html_url": "", "publication_date": "2026-12-01"}]}
        rules = {"results": [
            {"title": "Treasury Clearing", "html_url": "https://www.federalregister.gov/d/2026-3", "publication_date": "2026-11-30",
             "type": "Proposed Rule", "agencies": [{"slug": "securities-and-exchange-commission", "name": "Securities and Exchange Commission"}]},
            {"title": "Swap Reporting", "html_url": "https://www.federalregister.gov/d/2026-4", "publication_date": "2026-11-30",
             "type": "Rule", "agencies": [{"slug": "some-office", "name": "Some Office"}]}]}
        with mock.patch.object(server, "fetch", fake_fetch({"PRESDOCU": json.dumps(pres).encode(),
                                                            "RULE": json.dumps(rules).encode()})):
            p, r = world.fr_items("pres"), world.fr_items("rules")
        at = int(dt.datetime(2026, 12, 1, 8, 45, tzinfo=server.NYZ).timestamp() * 1000)
        self.assertEqual(p, [{"title": "Adjusting Imports of Steel", "source": "Federal Register",
                              "link": "https://www.federalregister.gov/d/2026-1", "time": at}])
        self.assertEqual([i["title"] for i in r], ["Proposed rule, SEC: Treasury Clearing", "Some Office: Swap Reporting"])

    def test_every_feed_is_in_a_known_area_with_a_secure_address(self):
        names = [label for _, _, label, _, _ in world.FEEDS]
        self.assertEqual(len(names), len(set(names)), "feed names are unique, since their status is kept by name")
        for cat, pub, label, url, ua in world.FEEDS:
            self.assertIn(cat, world.CAT, label)
            self.assertTrue(url.startswith("https://"), label)


class Lists(unittest.TestCase):
    def test_github_and_product_hunt_show_only_the_first_paragraph(self):
        gh = (b'<rss><channel><item><title>obra/superpowers</title><link>https://github.com/obra/superpowers</link>'
              b'<description>&lt;p&gt;An agentic skills framework.&lt;/p&gt;&lt;hr&gt;&lt;h1&gt;Superpowers&lt;/h1&gt;'
              b'&lt;p&gt;Sponsor: a proxy network&lt;/p&gt;</description></item></channel></rss>')
        ph = (b'<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Localhero.ai</title>'
              b'<link rel="alternate" href="https://www.producthunt.com/products/localhero"/><content type="html">'
              b'&lt;p&gt;\n  Make your app multilingual\n &lt;/p&gt;\n &lt;p&gt;&lt;a href="https://x"&gt;Discussion&lt;/a&gt; |'
              b' &lt;a href="https://y"&gt;Link&lt;/a&gt;&lt;/p&gt;</content></entry></feed>')
        with mock.patch.object(server, "fetch", fake_fetch({"GitHubTrending": gh, "producthunt": ph})):
            self.assertEqual(world.github()[0]["note"], "An agentic skills framework.")
            self.assertEqual(world.product_hunt()[0]["note"], "Make your app multilingual")

    def test_wikipedia_leaves_out_adult_sites(self):
        names = ["Main_Page", ".xxx", "Pornhub", "XXXTentacion", "Warren_Buffett", "xXx_(film_series)"]
        top = {"items": [{"articles": [{"article": n, "views": 1000 - i} for i, n in enumerate(names)]}]}
        with mock.patch.object(server, "fetch", fake_fetch({"wikimedia.org": json.dumps(top).encode()})):
            got = [r["title"] for r in world.wikipedia()]
        self.assertEqual(got, ["XXXTentacion", "Warren Buffett", "xXx (film series)"])

    def test_disaster_alerts_lose_the_blanks_in_their_country_lists(self):
        self.assertEqual(world.tidy_list("Aruba, , Brazil, Colombia, , French Guiana"), "Aruba, Brazil, Colombia, French Guiana")
        self.assertEqual(world.tidy_list(", Peru, "), "Peru")
        self.assertEqual(world.tidy_list(None), "")
        alerts = {"features": [{"properties": {
            "eventtype": "DR", "name": "Drought in Aruba, , Brazil", "country": "Aruba, , Brazil, ", "alertlevel": "Orange",
            "iscurrent": "true", "fromdate": "2026-11-01T00:00:00", "todate": "2026-12-01T00:00:00"}}]}
        with mock.patch.object(server, "fetch", fake_fetch({"gdacs.org": json.dumps(alerts).encode()})):
            got = world.gdacs()[0]
        self.assertEqual((got["kind"], got["title"], got["place"], got["level"]),
                         ("Drought", "Drought in Aruba, Brazil", "Aruba, Brazil", "orange"))


class Prices(unittest.TestCase):
    def setUp(self):
        world._memo.pop("prices", None)

    tearDown = setUp

    def test_unchanged_is_a_zero_change_not_a_missing_one(self):
        got = {"missing": [], "quotes": [
            {"symbol": ".DXY", "price": 104.836, "change": None, "changePct": None, "prevClose": 104.836},   # CNBC: UNCH
            {"symbol": "US10Y", "price": 5.054, "change": None, "changePct": None, "prevClose": 5.054},
            {"symbol": ".HSI", "price": 22663.35, "change": None, "changePct": None, "prevClose": None},
            {"symbol": "EUR=", "price": 1.0836, "change": -0.0001, "changePct": -0.0092, "prevClose": 1.0837}]}
        with mock.patch.object(server, "quotes", lambda syms, ttl=1.5: got):
            rows = {r["symbol"]: r for g in world.prices()["groups"] for r in g["rows"]}
        self.assertEqual((rows[".DXY"]["change"], rows[".DXY"]["changePct"]), (0.0, 0.0))
        self.assertEqual(rows["US10Y"]["bp"], 0.0)
        self.assertIsNone(rows[".HSI"]["changePct"])                  # nothing to compare with: unknown, not unchanged
        self.assertEqual(rows["EUR="]["changePct"], -0.0092)


class Replies(unittest.TestCase):
    def setUp(self):
        world._memo.pop("prices", None)

    tearDown = setUp

    def test_only_known_parts_and_areas_are_answered(self):
        for part in world.PARTS:
            self.assertTrue(world.valid(part), part)
        self.assertTrue(world.valid("news", "energy"))
        for part, cat in (("news", "nope"), ("news", ""), ("bogus", ""), ("", "")):
            self.assertFalse(world.valid(part, cat), (part, cat))

    def test_a_reply_is_reused_for_a_while_and_says_how_old_it_is(self):
        calls = []
        def prices():
            calls.append(1)
            return {"groups": [], "asOf": world.now_ms() - 5000}
        with mock.patch.dict(world.PARTS, {"prices": (prices, 15)}):
            a, b = world.reply("prices"), world.reply("prices")
        self.assertEqual(len(calls), 1)
        self.assertGreaterEqual(b["age"], 5)

    def test_the_source_list_covers_every_feed_and_source(self):
        d = world.reply("sources")
        self.assertEqual(len(d["feeds"]), len(world.FEEDS) + len(world.FR_JOBS))
        self.assertEqual(len(d["data"]), len(world.DATA_SOURCES))
        self.assertTrue(all(s["why"] for s in d["skipped"]))


class SharedCopy(unittest.TestCase):
    def snapshot(self, world_data):
        snap = {"savedAt": 1, "split": 2, "quotes": {}, "data": {"macro:": {}}, "world": True}
        return snap, {"world": world_data}

    def test_world_data_is_let_in(self):
        make_share.check_snapshot(*self.snapshot({"world:drivers": {"themes": []}, "world:news:energy": {"items": []},
                                                  "world:sources": {"feeds": []}}))

    def test_unknown_world_parts_are_refused(self):
        for key in ("world:bogus", "world:news:nope", "world:news:", "world:"):
            with self.assertRaises(make_share.Refused, msg=key):
                make_share.check_snapshot(*self.snapshot({key: {}}))

    def test_the_snapshot_trims_headlines_and_saves_the_source_list_last(self):
        def reply(part, cat=""):
            if part == "odds":
                raise OSError("down")
            if part == "news":
                return {"asOf": 1, "cat": cat, "items": [{"title": str(i), "via": "Google News"} for i in range(100)]}
            if part == "drivers":
                return {"asOf": 1, "themes": [{"id": "war", "items": [{"title": "a", "via": "Google News"}]}]}
            return {"asOf": 1}
        with mock.patch.object(world, "reply", reply):
            out = make_share.world_snapshot()
        self.assertNotIn("world:odds", out)                           # a part that failed is left out
        self.assertEqual(list(out)[-1], "world:sources")
        self.assertEqual(len(out), len(world.PARTS) - 1 + len(world.CAT))
        news = out["world:news:energy"]["items"]
        self.assertEqual(len(news), make_share.WORLD_NEWS_MAX)
        self.assertFalse(any("via" in i for i in news))
        self.assertNotIn("via", out["world:drivers"]["themes"][0]["items"][0])
        make_share.check_snapshot(*self.snapshot(out))


if __name__ == "__main__":
    unittest.main()
