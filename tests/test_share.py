"""The shared copy's builder (make_share.py): what it lets into the public snapshot, and how it trims headlines.
Nothing here touches the network or writes files. Run from the Pulse folder:  python3 -m unittest discover -s tests
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import make_share  # noqa: E402


def snapshot(**extra):
    snap = {"savedAt": 1, "split": 2, "quotes": {"NVDA": {"symbol": "NVDA", "price": 156.67}},
            "data": {"macro:": {"events": []}, "market:": {}, "marketnews:": {"items": []}},
            "reads": {"NVDA": "Bullish"}, "spark": {"NVDA": [1, 2]}}
    snap.update(extra)
    files = {"NVDA": {"insight:NVDA": {"outlook": {"read": "Bullish"}}, "news:NVDA": {"items": []}},
             "NVDA.1D": {"chart:NVDA:1D": {"bars": []}}, "BRK.B.5Y": {"chart:BRK.B:5Y": {"bars": []}},
             "NVDA.more": {"company:NVDA": {"reactionBasis": "after the close"}, "options:NVDA": {"rows": []}}}
    return snap, files


class PrivacyCheck(unittest.TestCase):
    def test_market_data_passes(self):
        make_share.check_snapshot(*snapshot())

    def test_personal_fields_are_refused_anywhere(self):
        for field in ("cost", "costBasis", "cost_basis", "positions", "alerts", "ntfy", "apiKey", "api-key", "secret",
                      "token", "accountId", "password", "email", "watchlist"):
            snap, files = snapshot()
            files["NVDA"]["insight:NVDA"]["outlook"]["history"] = [{"date": "20261201", field: 1}]
            with self.assertRaises(make_share.Refused, msg=field):
                make_share.check_snapshot(snap, files)
        snap, files = snapshot()
        snap["quotes"]["NVDA"]["position"] = 3
        with self.assertRaises(make_share.Refused):
            make_share.check_snapshot(snap, files)

    def test_unknown_data_kinds_are_refused(self):
        snap, files = snapshot()
        files["NVDA"]["state:"] = {}
        with self.assertRaises(make_share.Refused):
            make_share.check_snapshot(snap, files)
        snap, files = snapshot()
        snap["data"]["chart:NVDA:2D"] = {}
        with self.assertRaises(make_share.Refused):
            make_share.check_snapshot(snap, files)
        with self.assertRaises(make_share.Refused):
            make_share.check_snapshot(*snapshot(portfolio={"cash": 1}))


class News(unittest.TestCase):
    def test_trimmed_to_what_the_page_shows(self):
        d = {"symbol": "NVDA", "items": [{"title": "t%d" % i, "source": "s", "link": "https://x", "time": i, "via": "v"}
                                         for i in range(105)],
             "filings": [{"form": "8-K", "title": "f", "link": "https://sec", "time": 1, "via": "SEC EDGAR"}], "feeds": [{"name": "s"}]}
        out = make_share.trim_news(d)
        self.assertEqual(len(out["items"]), make_share.NEWS_MAX)
        self.assertEqual(out["items"][0], {"title": "t0", "source": "s", "link": "https://x", "time": 0})
        self.assertNotIn("via", out["filings"][0])
        self.assertEqual(out["feeds"], d["feeds"])
        self.assertEqual(len(d["items"]), 105, "the input is left alone")


if __name__ == "__main__":
    unittest.main()
