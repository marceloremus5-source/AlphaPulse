"""Offline tests for the server fixes from the December 2026 audit: the economic calendar's dates, the
track record's closing prices on early-close days, the close a chart's change is measured from, and the
outlet count on merged headlines. Nothing here touches the network or Pulse's files.
Run from the Pulse folder:  python3 -m unittest discover -s tests

Set PULSE_LIVE_TESTS=1 to also check the real Nasdaq calendar (needs the internet).
"""
import copy
import datetime as dt
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import server  # noqa: E402

NY = server.NYZ


def row(name, gmt="08:30", actual=""):
    return {"country": "United States", "eventName": name, "gmt": gmt, "actual": actual,
            "consensus": "", "previous": "", "description": ""}


# What Nasdaq really answered in December 2026: asked for a date, it returns the day before's events.
NASDAQ_BY_ASKED_DATE = {
    "2026-12-02": [row("ISM Manufacturing PMI", "10:00", "55.4"), row("JOLTS Job Openings", "10:00", "7.739M")],
    "2026-12-04": [row("Initial Jobless Claims")],
    "2026-12-05": [row("Nonfarm Payrolls"), row("Unemployment Rate")],
    "2026-12-10": [row("Fed Interest Rate Decision", "14:00"), row("FOMC Press Conference", "14:30")],
    "2026-12-11": [row("Initial Jobless Claims"), row("CPI (YoY)")],
}


def fake_fetch(url, ttl, timeout=10, ua=None):
    asked = url.rsplit("date=", 1)[1]
    return json.dumps({"data": {"rows": NASDAQ_BY_ASKED_DATE.get(asked, [])}}).encode()


def thursday_or_holiday_week(day):
    """Jobless claims come out on Thursday, or on Wednesday when that Thursday is a federal holiday."""
    if day.weekday() == 3:
        return True
    thu = day + dt.timedelta(days=1)
    holidays = server.nyse_year(thu.year)[0]
    return day.weekday() == 2 and (thu.isoformat() in holidays or (thu.month, thu.day) == (11, 11))


class MacroCalendar(unittest.TestCase):
    def events(self):
        with mock.patch.object(server, "fetch", fake_fetch):
            return server.macro(dt.date(2026, 12, 1))["events"]

    def day_of(self, events, name):
        return [e["date"] for e in events if e["event"] == name]

    def test_events_land_on_the_day_they_happen(self):
        ev = self.events()
        self.assertEqual(self.day_of(ev, "ISM Manufacturing PMI"), ["2026-12-01"])
        self.assertEqual(self.day_of(ev, "Nonfarm Payrolls"), ["2026-12-04"])
        self.assertEqual(self.day_of(ev, "Fed Interest Rate Decision"), ["2026-12-09"])    # the Fed decides on Wednesday

    def test_jobless_claims_land_on_thursdays(self):
        days = self.day_of(self.events(), "Initial Jobless Claims")
        self.assertEqual(days, ["2026-12-03", "2026-12-10"])
        for d in days:
            self.assertEqual(dt.date.fromisoformat(d).weekday(), 3, d)

    @unittest.skipUnless(os.environ.get("PULSE_LIVE_TESTS") == "1", "set PULSE_LIVE_TESTS=1 to check the real calendar")
    def test_live_calendar_jobless_claims_on_thursdays(self):
        ev = server.macro()["events"]
        days = [dt.date.fromisoformat(e["date"]) for e in ev if e["event"] == "Initial Jobless Claims"]
        self.assertTrue(days, "no jobless claims in the next two weeks of the calendar")
        for d in days:
            self.assertTrue(thursday_or_holiday_week(d), "jobless claims dated %s (%s)" % (d, d.strftime("%A")))


def et(y, mo, d, h, mi=0):
    return dt.datetime(y, mo, d, h, mi, tzinfo=NY)


class EarlyClose(unittest.TestCase):
    def quote(self, status, day="2026-11-27"):
        return {"symbol": "NVDA", "status": status, "price": 150.65, "time": day + "T13:05:00.000-0500"}

    def test_session_over_follows_the_real_close(self):
        q = self.quote("REG_MKT")                                  # the feed hasn't noticed the 1 PM close
        with mock.patch.object(server, "ny_now", lambda: et(2026, 11, 27, 12, 30)):
            self.assertFalse(server.session_over(q))
        with mock.patch.object(server, "ny_now", lambda: et(2026, 11, 27, 13, 5)):
            self.assertTrue(server.session_over(q))
        normal = self.quote("REG_MKT", "2026-11-30")
        with mock.patch.object(server, "ny_now", lambda: et(2026, 11, 30, 13, 5)):
            self.assertFalse(server.session_over(normal))
        with mock.patch.object(server, "ny_now", lambda: et(2026, 11, 30, 16, 1)):
            self.assertTrue(server.session_over(normal))
        self.assertTrue(server.session_over(self.quote("POST_MKT")))

    def test_logged_close_is_corrected_to_the_official_close(self):
        tmp = tempfile.mkdtemp()
        log_path = os.path.join(tmp, "outlook_log.json")
        with open(log_path, "w") as f:      # logged at 4 PM from an after-hours price, as on Nov 27
            json.dump({"NVDA|20261127": {"symbol": "NVDA", "date": "20261127", "read": "Bullish", "score": 2,
                                         "price": 150.65, "atClose": True}}, f)
        bars = [{"d": "20261126", "c": 149.0}, {"d": "20261127", "c": 150.49},
                {"d": "20261130", "c": 152.0, "live": True}]
        q = {"symbol": "NVDA", "status": "REG_MKT", "price": 152.0, "time": "2026-11-30T11:00:00.000-0500"}
        with mock.patch.object(server, "LOG_PATH", log_path), \
                mock.patch.object(server, "ny_now", lambda: et(2026, 11, 30, 11, 0)):
            rec = server.track("NVDA", q, bars, "Bullish", 2)
        self.assertEqual(rec["history"][0]["price"], 150.49)
        with open(log_path) as f:
            self.assertEqual(json.load(f)["NVDA|20261127"]["price"], 150.49)

    def test_early_close_logs_the_regular_session_price(self):
        tmp = tempfile.mkdtemp()
        log_path = os.path.join(tmp, "outlook_log.json")
        intraday = [{"t": 0, "d": "20261127", "hm": "1255", "c": 150.40}, {"t": 1, "d": "20261127", "hm": "1259", "c": 150.49},
                    {"t": 2, "d": "20261127", "hm": "1330", "c": 150.65}]
        q = {"symbol": "NVDA", "status": "REG_MKT", "price": 150.65, "time": "2026-11-27T13:30:00.000-0500"}
        with mock.patch.object(server, "LOG_PATH", log_path), \
                mock.patch.object(server, "ny_now", lambda: et(2026, 11, 27, 13, 30)), \
                mock.patch.object(server, "series", lambda *a: copy.deepcopy(intraday)):
            rec = server.track("NVDA", q, [{"d": "20261126", "c": 149.0}], "Bullish", 2)
        self.assertTrue(rec["loggedToday"])
        self.assertEqual(rec["history"][0]["price"], 150.49)


def ms(day, hm):
    return int(dt.datetime(day.year, day.month, day.day, int(hm[:2]), int(hm[2:]), tzinfo=NY).timestamp() * 1000)


def trading_days(start, end):
    d, out = start, []
    while d <= end:
        if server.trading_day(d):
            out.append(d)
        d += dt.timedelta(days=1)
    return out


DAYS = trading_days(dt.date(2024, 6, 3), dt.date(2026, 12, 1))
DAILY = [{"t": ms(d, "1600"), "d": d.strftime("%Y%m%d"), "hm": "", "o": 100 + i * .1, "h": 101 + i * .1,
          "l": 99 + i * .1, "c": 100 + i * .1, "v": 1000} for i, d in enumerate(DAYS)]


def intraday(days):
    out = []
    for d in days:
        for k in range(0, 390, 5):
            hm = "%02d%02d" % (9 + (30 + k) // 60, (30 + k) % 60)
            out.append({"t": ms(d, hm), "d": d.strftime("%Y%m%d"), "hm": hm, "o": 1.0, "h": 1.0, "l": 1.0,
                        "c": 200 + k / 100, "v": 10})
    return out


def fake_series(symbol, name, ttl):
    if name == "1Y":
        return copy.deepcopy(DAILY)
    if name == "5D":
        return intraday(DAYS[-6:])
    if name == "1D":
        return intraday(DAYS[-2:])
    raise KeyError(name)


class ChangeBase(unittest.TestCase):
    def chart(self, rng):
        with mock.patch.object(server, "series", fake_series):
            return server.chart("TEST", rng)

    def test_1d_measures_from_the_previous_close(self):
        out = self.chart("1D")
        self.assertEqual(out["base"], DAILY[-2]["c"])         # the close of the day before the chart's day

    def test_1w_measures_from_the_close_before_its_first_day(self):
        out = self.chart("1W")
        first_day = DAYS[-5].strftime("%Y%m%d")
        before = [b["c"] for b in DAILY if b["d"] < first_day]
        self.assertEqual(out["base"], before[-1])

    def test_1w_sends_the_averages_once_per_day(self):
        out = self.chart("1W")
        self.assertEqual(len(out["avgDays"]), 5)
        self.assertFalse(any("m50" in b or "m200" in b for b in out["bars"]))
        self.assertEqual([a[0] for a in out["avgDays"]], sorted(a[0] for a in out["avgDays"]))

    def test_daily_ranges_measure_from_the_last_close_before_the_range(self):
        out = self.chart("6M")
        self.assertEqual(out["base"], out["warm"][-1])
        self.assertLess(out["warmD"][-1], out["bars"][0]["d"])


class HeadlineOutlets(unittest.TestCase):
    def test_same_story_counts_its_outlets(self):
        now = (server.time.time() - 60) * 1000
        items = [{"title": "Fed holds rates steady as inflation cools further", "source": s, "time": now - i, "link": "https://x/%d" % i}
                 for i, s in enumerate(("Reuters", "CNBC", "Bloomberg", "CNBC"))]
        items.append({"title": "Senior living communities expand amenities", "source": "PR Newswire", "time": now, "link": "https://y"})
        out = server.merge(items, 24)
        self.assertEqual(len(out), 2)
        fed = [i for i in out if i["title"].startswith("Fed")][0]
        self.assertEqual(fed["outlets"], 3)
        self.assertNotIn("_srcs", fed)


if __name__ == "__main__":
    unittest.main()
