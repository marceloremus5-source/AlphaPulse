"""Offline tests for recurring buys: the schedule (with market holidays), when a buy is due, reminders, the rules for
adding a plan, and the link from a due buy's review to the placed order. Pulse never places these orders itself;
these tests also check that a reminder is all the server does. Run from the Pulse folder:
python3 -m unittest discover -s tests
"""
import datetime as dt
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import broker  # noqa: E402
import recurring  # noqa: E402
import server  # noqa: E402
from test_orders import QUOTE, FakeAlpaca  # noqa: E402

TD = server.trading_day


def at(y, m, d, h=10, mi=0):
    """A time in New York."""
    return dt.datetime(y, m, d, h, mi, tzinfo=server.NYZ)


def days(*isos):
    return [dt.date.fromisoformat(s) for s in isos]


class PlanTestCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.patch = mock.patch.object(recurring, "PATH", os.path.join(self.tmp.name, "recurring.json"))
        self.patch.start()

    def tearDown(self):
        self.patch.stop()
        self.tmp.cleanup()

    def add(self, now, mode="practice", **raw):
        base = {"action": "add", "symbol": "VOO", "by": "dollars", "amount": "50", "every": "week", "weekday": "0", "start": now.date().isoformat()}
        base.update(raw)
        return recurring.act(base, mode, 1000.0, now, TD)

    def plan(self, i=0):
        return recurring.load()[i]


class ScheduleTests(PlanTestCase):
    def test_weekly_moves_off_a_holiday_to_the_next_trading_day(self):
        p = {"every": "week", "weekday": 0, "start": "2026-01-07"}             # Mondays; Jan 19 is Martin Luther King Jr. Day
        self.assertEqual(recurring.dates(p, dt.date(2026, 1, 7), dt.date(2026, 2, 2), TD), days("2026-01-12", "2026-01-20", "2026-01-26", "2026-02-02"))

    def test_every_other_week_keeps_its_rhythm(self):
        p = {"every": "2weeks", "weekday": 4, "start": "2026-01-02"}
        self.assertEqual(recurring.dates(p, dt.date(2026, 1, 1), dt.date(2026, 2, 5), TD), days("2026-01-02", "2026-01-16", "2026-01-30"))

    def test_monthly_on_a_weekend_moves_to_monday(self):
        p = {"every": "month", "monthday": 15, "start": "2026-08-01"}           # Aug 15 is a Saturday, Nov 15 a Sunday
        self.assertEqual(recurring.dates(p, dt.date(2026, 8, 1), dt.date(2026, 11, 30), TD), days("2026-08-17", "2026-09-15", "2026-10-15", "2026-11-16"))

    def test_every_trading_day_skips_weekends_and_holidays(self):
        p = {"every": "day", "start": "2026-11-25"}                             # Thanksgiving is Nov 26
        self.assertEqual(recurring.dates(p, dt.date(2026, 11, 25), dt.date(2026, 12, 1), TD), days("2026-11-25", "2026-11-27", "2026-11-30", "2026-12-01"))

    def test_the_schedule_is_described_in_words(self):
        self.assertEqual(recurring.schedule_text({"every": "2weeks", "weekday": 2}), "Every other Wednesday")
        self.assertEqual(recurring.schedule_text({"every": "month", "monthday": 22}), "Every month on the 22nd")
        self.assertEqual(recurring.amount_text({"by": "shares", "qty": 1.5, "sym": "VOO"}), "1.5 shares of VOO")


class DueTests(PlanTestCase):
    def test_a_buy_comes_due_at_the_open_and_skipping_moves_on(self):
        self.add(at(2026, 11, 30, 8, 0))                                           # Mondays, from today (Monday Nov 30)
        p = self.plan()
        self.assertIsNone(recurring.due_date(p, at(2026, 11, 30, 9, 0), TD))
        self.assertEqual(recurring.next_date(p, at(2026, 11, 30, 9, 0), TD), dt.date(2026, 11, 30))
        self.assertEqual(recurring.due_date(p, at(2026, 11, 30, 9, 31), TD), dt.date(2026, 11, 30))
        v = recurring.act({"action": "skip", "id": p["id"], "date": "2026-11-30"}, "practice", 1000.0, at(2026, 11, 30, 9, 40), TD)
        self.assertIsNone(v["plans"][0]["due"])
        self.assertEqual(v["plans"][0]["next"], "2026-12-07")
        self.assertEqual(v["plans"][0]["history"][0]["status"], "skipped")

    def test_an_unhandled_buy_stays_due_until_the_next_one_opens(self):
        self.add(at(2026, 11, 27, 8, 0), every="day")
        p = self.plan()
        self.assertEqual(recurring.due_date(p, at(2026, 11, 30, 9, 0), TD), dt.date(2026, 11, 27))   # Friday's, before Monday's open
        self.assertEqual(recurring.due_date(p, at(2026, 11, 30, 9, 30), TD), dt.date(2026, 11, 30))

    def test_paused_plans_are_quiet_and_resuming_skips_what_was_missed(self):
        self.add(at(2026, 11, 30, 8, 0))
        pid = self.plan()["id"]
        recurring.act({"action": "pause", "id": pid}, "practice", 1000.0, at(2026, 11, 30, 8, 0), TD)
        self.assertIsNone(recurring.due_date(self.plan(), at(2026, 11, 30, 10, 0), TD))
        v = recurring.act({"action": "resume", "id": pid}, "practice", 1000.0, at(2026, 12, 2, 10, 0), TD)
        self.assertIsNone(v["plans"][0]["due"])                                   # Monday Nov 30 was missed while paused
        self.assertEqual(v["plans"][0]["next"], "2026-12-07")

    def test_each_due_buy_is_announced_once(self):
        self.add(at(2026, 11, 30, 8, 0))
        first = recurring.reminders(at(2026, 11, 30, 9, 31), TD)
        self.assertEqual([(p["sym"], d) for p, d in first], [("VOO", dt.date(2026, 11, 30))])
        self.assertEqual(recurring.reminders(at(2026, 11, 30, 9, 32), TD), [])


class AddRuleTests(PlanTestCase):
    def refused(self, text, **raw):
        with self.assertRaises(recurring.PlanError) as e:
            self.add(at(2026, 11, 30, 8, 0), **raw)
        self.assertIn(text, str(e.exception))

    def test_bad_plans_are_refused(self):
        self.refused("valid US stock ticker", symbol="not a ticker")
        self.refused("at least $1", amount="0.5")
        self.refused("above your limit of $1,000.00", amount="5000")
        self.refused("today or within the next year", start="2026-11-29")
        self.refused("how often", every="yearly")
        self.refused("Monday to Friday", weekday="5")
        self.refused("from 1 to 28", every="month", monthday="31")
        self.refused("more than 0", by="shares", qty="0")

    def test_shares_and_months_are_kept(self):
        v = self.add(at(2026, 11, 30, 8, 0), by="shares", qty="1.5", every="month", monthday="3")
        p = v["plans"][0]
        self.assertEqual((p["qty"], p["monthday"], p["schedule"], p["mode"]), (1.5, 3, "Every month on the 3rd", "practice"))
        self.assertEqual(p["next"], "2026-12-03")

    def test_there_is_a_limit_on_plans(self):
        with mock.patch.object(recurring, "MAX_PLANS", 2):
            self.add(at(2026, 11, 30, 8, 0))
            self.add(at(2026, 11, 30, 8, 0))
            with self.assertRaises(recurring.PlanError):
                self.add(at(2026, 11, 30, 8, 0))


class ReviewLinkTests(PlanTestCase):
    def setUp(self):
        super().setUp()
        broker._previews.clear()
        self.add(at(2026, 11, 30, 8, 0))
        self.ref = self.plan()["id"] + ":2026-11-30"
        self.now = at(2026, 11, 30, 10, 0)

    def test_only_a_due_buy_of_the_same_stock_is_linked(self):
        tag = recurring.check_due(self.ref, {"side": "buy", "symbol": "VOO"}, "practice", self.now, TD)
        self.assertEqual((tag["date"], tag["what"]), ("2026-11-30", "$50.00 of VOO"))
        self.assertIsNone(recurring.check_due(self.ref, {"side": "buy", "symbol": "SPY"}, "practice", self.now, TD))
        self.assertIsNone(recurring.check_due(self.ref, {"side": "sell", "symbol": "VOO"}, "practice", self.now, TD))
        with self.assertRaises(recurring.PlanError) as e:
            recurring.check_due(self.ref, {"side": "buy", "symbol": "VOO"}, "live", self.now, TD)
        self.assertIn("set up for your practice account", str(e.exception))
        with self.assertRaises(recurring.PlanError):
            recurring.check_due(self.ref, {"side": "buy", "symbol": "VOO"}, "practice", at(2026, 11, 30, 9, 0), TD)   # before the open

    def test_placing_the_reviewed_order_marks_the_date_done(self):
        fake = FakeAlpaca()
        with mock.patch.object(broker, "call", fake.call), \
                mock.patch.object(broker, "creds", lambda m: ("key", "secret")), \
                mock.patch.object(broker, "mode_now", lambda: "practice"), \
                mock.patch.object(broker, "limits", lambda: {"maxOrderValue": 1e6, "maxOrdersPerDay": 99}), \
                mock.patch.object(broker, "log", lambda *a, **k: None):
            raw = {"symbol": "VOO", "side": "buy", "amount": "50", "type": "market", "tif": "day", "plan": self.ref}
            tag = recurring.check_due(raw["plan"], raw, "practice", self.now, TD)
            s = broker.preview(raw, lambda sym: dict(QUOTE), tag=tag)
            self.assertEqual(s["plan"]["date"], "2026-11-30")
            self.assertEqual(fake.sent, [])                                     # a review sends nothing
            broker.place({"preview": s["id"]}, on_placed=recurring.mark_placed)
        self.assertEqual(len(fake.sent), 1)
        done = self.plan()["done"]["2026-11-30"]
        self.assertEqual((done["status"], done["order"]), ("placed", "00000000-1111-2222-3333-444444444444"))
        self.assertIsNone(recurring.due_date(self.plan(), self.now, TD))


class ReminderTests(PlanTestCase):
    def test_the_server_only_reminds(self):
        self.add(at(2026, 11, 30, 8, 0))
        sent, alerts = [], os.path.join(self.tmp.name, "alerts.json")
        with mock.patch.object(server, "ALERTS_PATH", alerts), \
                mock.patch.object(server, "send", lambda st, title, msg: sent.append((title, msg)) or ["mac"]), \
                mock.patch.object(server, "ny_now", lambda: at(2026, 11, 30, 9, 35)), \
                mock.patch.object(broker, "call", side_effect=AssertionError("no order may be sent")):
            server.remind_recurring()
            server.remind_recurring()                                              # the second pass finds nothing new
        self.assertEqual(len(sent), 1)
        self.assertEqual(sent[0][0], "VOO")
        self.assertIn("$50.00 of VOO", sent[0][1])
        self.assertIn("nothing is bought until you press Place", sent[0][1])
        with open(alerts, encoding="utf-8") as f:
            self.assertEqual(json.load(f)["log"][0]["kind"], "recurring")


if __name__ == "__main__":
    unittest.main()
