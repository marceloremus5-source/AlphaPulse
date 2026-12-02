"""The NYSE calendar is worked out from the exchange's rules, so it keeps working after the hand-typed list
(2026 to 2028) it replaced. Run from the Pulse folder:  python3 -m unittest discover -s tests
"""
import datetime as dt
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import server  # noqa: E402

PUBLISHED = {   # nyse.com, as typed in by hand before
    "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
    "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
    "2028-01-17", "2028-02-21", "2028-04-14", "2028-05-29", "2028-06-19", "2028-07-04", "2028-09-04", "2028-11-23", "2028-12-25"}
EARLY = {"2026-11-27", "2026-12-24", "2027-11-26", "2028-07-03", "2028-11-24"}


class CalendarTests(unittest.TestCase):
    def test_matches_the_published_2026_to_2028_calendar(self):
        h, e = set(), set()
        for y in (2026, 2027, 2028):
            hy, ey = server.nyse_year(y)
            h |= set(hy)
            e |= ey
        self.assertEqual(h, PUBLISHED)
        self.assertEqual(e, EARLY)

    def test_keeps_going_after_2028(self):
        self.assertFalse(server.trading_day(dt.date(2030, 12, 25)))          # Christmas, a Wednesday
        self.assertFalse(server.trading_day(dt.date(2031, 4, 11)))           # Good Friday 2031
        self.assertFalse(server.trading_day(dt.date(2032, 7, 5)))            # July 4 on a Sunday: Monday off
        self.assertTrue(server.trading_day(dt.date(2032, 12, 31)))           # 2033's New Year's is a Saturday: no make-up day
        self.assertTrue(server.is_early_close("2030-11-29"))                 # day after Thanksgiving

    def test_one_off_closures_can_be_added(self):
        server.EXTRA_CLOSED.add("2031-03-04")
        try:
            self.assertFalse(server.trading_day(dt.date(2031, 3, 4)))
        finally:
            server.EXTRA_CLOSED.discard("2031-03-04")


if __name__ == "__main__":
    unittest.main()
