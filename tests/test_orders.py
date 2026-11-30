"""Offline tests for the order ticket's newer orders: take-profit and stop-loss attached to a buy (bracket and
one-triggers-other), take-profit + stop-loss on shares already owned (one-cancels-other), dollar-amount buys and
fractional shares. Alpaca is replaced by a fake that records what would be sent; nothing touches a real account.
Run from the Pulse folder:  python3 -m unittest discover -s tests
"""
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import broker  # noqa: E402


class FakeAlpaca:
    def __init__(self, held=0.0, avg=None, fractionable=True, market_open=True):
        self.held, self.avg, self.fractionable, self.market_open = held, avg, fractionable, market_open
        self.sent, self.paths = [], []

    def call(self, method, path, body=None, mode=None, timeout=12):
        self.paths.append((method, path))
        if path == "/v2/clock":
            return {"is_open": self.market_open}
        if path == "/v2/account":
            return {"buying_power": "100000", "equity": "100000", "daytrade_count": 0}
        if path.startswith("/v2/positions/"):
            if not self.held:
                raise broker.BrokerError("position does not exist", 404)
            return {"qty": str(self.held), "qty_available": str(self.held), "avg_entry_price": str(self.avg)}
        if path.startswith("/v2/assets/"):
            return {"symbol": path.rsplit("/", 1)[1], "tradable": True, "fractionable": self.fractionable}
        if method == "POST" and path == "/v2/orders":
            self.sent.append(body)
            return dict(body, id="00000000-1111-2222-3333-444444444444", status="accepted", qty=body.get("qty"),
                        notional=body.get("notional"), order_class=body.get("order_class", ""))
        raise AssertionError("unexpected call %s %s" % (method, path))


QUOTE = {"price": 100.0, "bid": 99.95, "ask": 100.05, "src": "CNBC", "age": 1.0, "tradeAge": 2.0}


class OrderTestCase(unittest.TestCase):
    def setUp(self):
        broker._previews.clear()
        self.fake = FakeAlpaca()

    def run_broker(self, fn, *a):
        with mock.patch.object(broker, "call", self.fake.call), \
                mock.patch.object(broker, "creds", lambda m: ("key", "secret")), \
                mock.patch.object(broker, "mode_now", lambda: "practice"), \
                mock.patch.object(broker, "limits", lambda: {"maxOrderValue": 1e6, "maxOrdersPerDay": 99}), \
                mock.patch.object(broker, "log", lambda *a, **k: None):
            return fn(*a)

    def preview(self, **raw):
        base = {"symbol": "NVDA", "side": "buy", "qty": "10", "type": "market", "tif": "gtc"}
        base.update(raw)
        return self.run_broker(broker.preview, base, lambda sym: dict(QUOTE))

    def refused(self, text, **raw):
        with self.assertRaises(broker.BrokerError) as e:
            self.preview(**raw)
        self.assertIn(text, str(e.exception))


class BracketTests(OrderTestCase):
    def test_a_buy_with_both_exits_is_a_bracket(self):
        s = self.preview(tp="110", sl="95")
        self.assertEqual(s["orderClass"], "bracket")
        self.assertEqual(s["order"], {"symbol": "NVDA", "side": "buy", "type": "market", "time_in_force": "gtc", "qty": "10",
                                      "order_class": "bracket", "take_profit": {"limit_price": "110.00"}, "stop_loss": {"stop_price": "95.00"}})
        self.assertAlmostEqual(s["atTarget"], (110 - 100.05) * 10, places=2)     # from the ask the buy would pay
        self.assertAlmostEqual(s["atStop"], (95 - 100.05) * 10, places=2)

    def test_one_exit_is_one_triggers_other(self):
        s = self.preview(sl="95")
        self.assertEqual(s["order"]["order_class"], "oto")
        self.assertEqual(s["order"]["stop_loss"], {"stop_price": "95.00"})
        self.assertNotIn("take_profit", s["order"])

    def test_a_limit_buy_checks_the_exits_against_its_limit_price(self):
        s = self.preview(type="limit", limit="90", tp="99", sl="85")
        self.assertEqual((s["order"]["type"], s["order"]["limit_price"]), ("limit", "90.00"))
        self.refused("must be above $90.00", type="limit", limit="90", tp="90", sl="85")
        self.refused("must be below $90.00", type="limit", limit="90", tp="99", sl="90")

    def test_exits_on_the_wrong_side_of_the_price_are_refused(self):
        self.refused("take-profit price must be above", tp="100", sl="95")
        self.refused("stop-loss price must be below", tp="110", sl="100.5")

    def test_only_market_and_limit_buys_take_exits(self):
        self.refused("Market or Limit buy", type="stop", stop="105", tp="110", sl="95")

    def test_exits_cannot_trade_in_extended_hours(self):
        self.refused("Turn off extended hours", type="limit", limit="99", tif="day", ext=True, tp="110", sl="95")

    def test_day_orders_say_the_exits_end_at_the_close(self):
        s = self.preview(tif="day", tp="110", sl="95")
        self.assertTrue(any("end at today's close" in w for w in s["warnings"]))

    def test_the_preview_is_placed_exactly_as_reviewed(self):
        s = self.preview(tp="110", sl="95")
        o = self.run_broker(broker.place, {"preview": s["id"]})
        self.assertEqual(self.fake.sent[0], dict(s["order"], client_order_id="ap-" + s["id"]))
        self.assertEqual(o["orderClass"], "bracket")


class ExitPairTests(OrderTestCase):
    def test_take_profit_and_stop_loss_on_shares_owned(self):
        self.fake.held, self.fake.avg = 10.0, 80.0
        s = self.preview(side="sell", type="oco", tp="115", sl="90")
        self.assertEqual(s["order"], {"symbol": "NVDA", "side": "sell", "type": "limit", "time_in_force": "gtc", "qty": "10",
                                      "order_class": "oco", "take_profit": {"limit_price": "115.00"}, "stop_loss": {"stop_price": "90.00"}})
        self.assertEqual((s["atTarget"], s["atStop"]), (350.0, 100.0))            # against the $80 average cost
        self.assertIsNone(s["realizedEstimate"])

    def test_it_needs_shares_both_prices_and_the_right_sides(self):
        self.refused("You can sell at most 0", side="sell", type="oco", tp="115", sl="90")
        self.fake.held, self.fake.avg = 10.0, 80.0
        self.refused("both a take-profit price and a stop-loss price", side="sell", type="oco", tp="115")
        self.refused("must be above the current price", side="sell", type="oco", tp="99", sl="90")
        self.refused("must be below the current price", side="sell", type="oco", tp="115", sl="100")
        self.refused("for selling shares you own", side="buy", type="oco", tp="115", sl="90")
        self.refused("choose the order type Take profit + stop loss", side="sell", type="market", sl="90")


class DollarAndFractionTests(OrderTestCase):
    def test_a_dollar_amount_buy(self):
        s = self.preview(qty="", amount="250", tif="day")
        self.assertEqual(s["order"], {"symbol": "NVDA", "side": "buy", "type": "market", "time_in_force": "day", "notional": "250.00"})
        self.assertAlmostEqual(s["estShares"], 250 / 100.05, places=5)
        self.assertEqual(s["estimate"], 250.0)
        self.assertIn(("GET", "/v2/assets/NVDA"), self.fake.paths)

    def test_dollar_amount_rules(self):
        self.refused("at least $1", amount="0.5", tif="day")
        self.refused("Market order that is good for today only", amount="250", tif="gtc")
        self.refused("Market order that is good for today only", amount="250", type="limit", limit="99", tif="day")
        self.refused("Dollar amounts are for buying", side="sell", amount="250", tif="day")
        self.refused("needs a whole number of shares", amount="250", tif="day", sl="95")
        self.fake.fractionable = False
        self.refused("does not offer fractional shares of NVDA", amount="250", tif="day")

    def test_part_of_a_share(self):
        s = self.preview(qty="0.5", tif="day", type="limit", limit="99")
        self.assertEqual(s["order"]["qty"], "0.5")
        self.assertEqual(s["estimate"], 49.5)
        self.refused("good for today only", qty="0.5", tif="gtc")
        self.refused("needs a whole number of shares", qty="1.5", tif="day", tp="110")

    def test_selling_a_fractional_position_in_full(self):
        self.fake.held, self.fake.avg = 2.123456789, 90.0
        s = self.preview(side="sell", qty="2.123456789", tif="day")
        self.assertEqual(s["order"]["qty"], "2.123456789")
        self.refused("You can sell at most", side="sell", qty="2.2", tif="day")

    def test_whole_share_orders_do_not_ask_about_fractions(self):
        self.preview()
        self.assertFalse(any(p.startswith("/v2/assets/") for _, p in self.fake.paths))


class FormatTests(unittest.TestCase):
    def test_prices_are_sent_in_cents_or_four_places_below_a_dollar(self):
        self.assertEqual(broker.px(12.3), "12.30")
        self.assertEqual(broker.px(0.5), "0.5000")

    def test_linked_orders_keep_their_kind_and_legs(self):
        o = broker.slim_order({"id": "a", "symbol": "NVDA", "side": "buy", "type": "market", "order_class": "bracket", "qty": "10",
                               "legs": [{"id": "b", "symbol": "NVDA", "side": "sell", "type": "limit", "limit_price": "110", "qty": "10", "status": "new"}]})
        self.assertEqual(o["orderClass"], "bracket")
        self.assertEqual(o["legs"][0]["limit"], 110.0)
        self.assertEqual(broker.slim_order({"id": "c", "notional": "250", "type": "market"})["notional"], 250.0)


if __name__ == "__main__":
    unittest.main()
