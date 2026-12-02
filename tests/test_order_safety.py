"""Offline tests for the market-order safety checks added on 2026-12-02: real-time status and the age of the bid and
ask, a second check right before an order is sent, and orders whose answer from Alpaca was lost (looked up by their
client order id). Alpaca is replaced by a fake; nothing touches a real account.
Run from the Pulse folder:  python3 -m unittest discover -s tests
"""
import os
import sys
import time
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import broker  # noqa: E402
import server  # noqa: E402

FRESH = {"price": 100.0, "bid": 99.95, "ask": 100.05, "src": "CNBC", "age": 1.0, "tradeAge": 2.0, "quoteAge": 1.0, "realTime": True}


class Fake:
    def __init__(self):
        self.orders, self.post = {}, "ok"      # post: "ok", "lost-after" (Alpaca got it), "lost-before" (it didn't), "down"
        self.lookup = "ok"                     # "ok" or "down"

    def call(self, method, path, body=None, mode=None, timeout=12):
        if path == "/v2/clock":
            return {"is_open": True}
        if path == "/v2/account":
            return {"buying_power": "100000", "equity": "100000", "daytrade_count": 0}
        if path.startswith("/v2/positions/"):
            raise broker.BrokerError("position does not exist", 404)
        if method == "POST" and path == "/v2/orders":
            o = dict(body, id="id-" + body["client_order_id"], status="accepted")
            if self.post in ("ok", "lost-after"):
                self.orders[body["client_order_id"]] = o
            if self.post == "ok":
                return o
            raise broker.BrokerError("Alpaca did not answer in time (TimeoutError).", 504)
        if path.startswith("/v2/orders:by_client_order_id"):
            if self.lookup == "down":
                raise broker.BrokerError("Could not reach Alpaca: down", 502)
            cid = path.split("client_order_id=")[1]
            if cid not in self.orders:
                raise broker.BrokerError("order not found", 404)
            return self.orders[cid]
        raise AssertionError("unexpected call %s %s" % (method, path))


class SafetyCase(unittest.TestCase):
    def setUp(self):
        broker._previews.clear()
        broker._unresolved.clear()
        self.fake, self.quote, self.placed = Fake(), dict(FRESH), []
        self.patches = [mock.patch.object(broker, "call", self.fake.call),
                        mock.patch.object(broker, "creds", lambda m: ("key", "secret")),
                        mock.patch.object(broker, "mode_now", lambda: "practice"),
                        mock.patch.object(broker, "limits", lambda: {"maxOrderValue": 1e6, "maxOrdersPerDay": 99}),
                        mock.patch.object(broker, "log", lambda *a, **k: None),
                        mock.patch.object(broker, "_restored", True),
                        mock.patch.object(broker.time, "sleep", lambda s: None)]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in self.patches:
            p.stop()

    def preview(self, **raw):
        base = {"symbol": "NVDA", "side": "buy", "qty": "10", "type": "market", "tif": "day"}
        base.update(raw)
        return broker.preview(base, lambda s: dict(self.quote))

    def place(self, pv):
        return broker.place({"preview": pv["id"]}, on_placed=lambda tag, o: self.placed.append(tag),
                            last_price=lambda s: dict(self.quote))


class FreshnessTests(SafetyCase):
    def test_delayed_data_refuses_a_market_order(self):
        self.quote["realTime"] = False
        with self.assertRaises(broker.BrokerError) as e:
            self.preview()
        self.assertIn("delayed", str(e.exception))

    def test_delayed_data_only_warns_on_a_limit_order(self):
        self.quote["realTime"] = False
        s = self.preview(type="limit", limit="99")
        self.assertTrue(any("delayed" in w for w in s["warnings"]))

    def test_an_old_bid_and_ask_is_left_out_of_the_estimate(self):
        self.quote["quoteAge"] = 40.0
        s = self.preview()
        self.assertIsNone(s["bid"])
        self.assertEqual(s["estimate"], 1000.0)                    # 10 shares at the last trade, not the old ask
        self.assertTrue(any("40 seconds old" in w for w in s["warnings"]))


class PlaceRecheckTests(SafetyCase):
    def test_a_fresh_unchanged_price_is_sent(self):
        o = self.place(self.preview())
        self.assertEqual(o["symbol"], "NVDA")

    def test_stale_data_at_place_stops_the_order(self):
        pv = self.preview()
        self.quote["age"] = 30.0
        with self.assertRaises(broker.BrokerError) as e:
            self.place(pv)
        self.assertIn("checked the price again", str(e.exception))
        self.assertEqual(self.fake.orders, {})

    def test_a_big_move_since_the_review_stops_the_order(self):
        pv = self.preview()
        self.quote.update(price=103.0, ask=103.1, bid=102.9)
        with self.assertRaises(broker.BrokerError) as e:
            self.place(pv)
        self.assertIn("moved 3.0%", str(e.exception))
        self.assertEqual(self.fake.orders, {})

    def test_limit_orders_are_not_rechecked(self):
        pv = self.preview(type="limit", limit="99")
        self.quote["age"] = 300.0
        self.assertEqual(self.place(pv)["symbol"], "NVDA")


class LostAnswerTests(SafetyCase):
    def test_lost_answer_but_alpaca_has_it_counts_as_placed(self):
        self.fake.post = "lost-after"
        o = self.place(self.preview())
        self.assertEqual(o["symbol"], "NVDA")
        self.assertEqual(broker._unresolved, {})

    def test_lost_answer_and_alpaca_does_not_have_it_is_not_placed(self):
        self.fake.post = "lost-before"
        with self.assertRaises(broker.BrokerError) as e:
            self.place(self.preview())
        self.assertIn("was not placed", str(e.exception))
        self.assertEqual(broker._unresolved, {})

    def test_unknown_outcome_blocks_new_orders_until_settled(self):
        self.fake.post, self.fake.lookup = "lost-after", "down"
        r = self.place(self.preview())
        self.assertTrue(r["pending"])
        with self.assertRaises(broker.BrokerError) as e:
            self.preview()
        self.assertIn("still checking", str(e.exception))
        self.assertEqual(broker.order_check({"preview": r["preview"]})["pending"], True)
        self.fake.lookup = "ok"
        c = broker.order_check({"preview": r["preview"]})
        self.assertEqual((c["pending"], c["placed"]), (False, True))
        self.assertEqual(c["order"]["symbol"], "NVDA")
        self.preview()                                             # now allowed again

    def test_a_recurring_buy_is_marked_once_the_lost_order_is_found(self):
        self.fake.post, self.fake.lookup = "lost-after", "down"
        broker._previews.clear()
        pv = broker.preview({"symbol": "NVDA", "side": "buy", "qty": "1", "type": "market", "tif": "day"}, lambda s: dict(self.quote), tag="plan-1")
        r = self.place(pv)
        self.assertEqual(self.placed, [])
        self.fake.lookup = "ok"
        broker.order_check({"preview": r["preview"]})
        self.assertEqual(self.placed, ["plan-1"])

    def test_a_definite_refusal_is_not_looked_up(self):
        def refuse(method, path, body=None, mode=None, timeout=12):
            if method == "POST":
                raise broker.BrokerError("insufficient buying power", 403)
            return self.fake.call(method, path, body, mode, timeout)
        pv = self.preview()
        with mock.patch.object(broker, "call", refuse):
            with self.assertRaises(broker.BrokerError):
                self.place(pv)
        self.assertEqual(broker._unresolved, {})


class ServerPriceTests(unittest.TestCase):
    def test_delayed_cnbc_is_reported_as_not_real_time(self):
        q = {"quotes": [{"price": 150.0, "src": {"how": "polled", "name": "CNBC", "realTime": False, "t": time.time() * 1000}}], "baseAge": 2.0}
        with mock.patch.object(server, "quotes", return_value=q), mock.patch.object(server, "check", return_value={}):
            p = server.broker_price("NVDA")
        self.assertIs(p["realTime"], False)

    def test_the_freshest_bid_and_ask_wins_and_its_age_is_reported(self):
        now = time.time() * 1000
        q = {"quotes": [{"price": 150.0, "bid": 149.95, "ask": 150.05, "quoteT": now - 60000,
                         "src": {"how": "streamed", "name": "Alpaca · IEX", "t": now}}], "baseAge": 1.0}
        with mock.patch.object(server, "quotes", return_value=q), \
                mock.patch.object(server, "check", return_value={"price": 150.0, "bid": 149.9, "ask": 150.1, "age": 3.0, "realTime": True}):
            p = server.broker_price("NVDA")
        self.assertEqual((p["bid"], p["ask"], p["quoteAge"]), (149.9, 150.1, 3.0))


if __name__ == "__main__":
    unittest.main()
