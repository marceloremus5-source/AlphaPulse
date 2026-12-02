"""Offline tests for price freshness, order-preview safety, shared upstream requests and the full
activity history. Nothing here touches the network, an Alpaca account or Pulse's files: the data
sources are replaced with fakes. Run from the Pulse folder:  python3 -m unittest discover -s tests
"""
import json
import os
import sys
import threading
import time
import unittest
import urllib.parse
import urllib.request
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import broker  # noqa: E402
import server  # noqa: E402


class FakeResp:
    """Stands in for an HTTP response: hands out its body once, then nothing (end of response)."""
    def __init__(self, body):
        self.body = body

    def read1(self, n=-1):
        b, self.body = self.body, b""
        return b

    def read(self, n=-1):
        return self.read1(n)

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def answering(body):
    return lambda req, timeout=None: FakeResp(body)


def down(req, timeout=None):
    raise OSError("source is down")


CNBC = json.dumps({"FormattedQuoteResult": {"FormattedQuote": [{
    "symbol": "NVDA", "code": 0, "name": "NVIDIA Corporation", "last": "150.00", "change": "1.50", "change_pct": "1.01%",
    "previous_day_closing": "148.50", "curmktstatus": "REG_MKT", "realTime": "true",
    "last_time": "2026-11-30T12:00:00.000-0500"}]}}).encode()
NASDAQ = json.dumps({"data": {"marketStatus": "Open", "primaryData": {
    "lastSalePrice": "$150.01", "bidPrice": "$149.99", "askPrice": "$150.02", "bidSize": "100", "askSize": "200",
    "lastTradeTimestamp": "Nov 30, 2026 12:00 PM ET", "isRealTime": True}}}).encode()


class SharedFetchTests(unittest.TestCase):
    def setUp(self):
        server._cache.clear()

    def test_requests_arriving_together_share_one_upstream_fetch(self):
        calls = []

        def slow(req, timeout=None):
            calls.append(req.full_url)
            time.sleep(0.3)
            return FakeResp(b"answer")
        out = []
        with mock.patch.object(urllib.request, "urlopen", slow):
            threads = [threading.Thread(target=lambda: out.append(server.fetch("https://example.test/a", 10))) for _ in range(8)]
            [t.start() for t in threads]
            [t.join() for t in threads]
        self.assertEqual(len(calls), 1)
        self.assertEqual(out, [b"answer"] * 8)

    def test_a_failed_source_hands_back_its_last_answer_and_its_true_age(self):
        url = "https://example.test/b"
        with mock.patch.object(urllib.request, "urlopen", answering(b"old")):
            server.fetch(url, 1)
        server._cache[url] = (time.time() - 40, b"old")            # last good answer was 40 s ago
        with mock.patch.object(urllib.request, "urlopen", down):
            self.assertEqual(server.fetch(url, 1), b"old")
        self.assertGreater(server.cache_age(url), 39)

    def test_a_source_that_trickles_bytes_is_cut_off(self):
        class Trickle:
            def read1(self, n):
                time.sleep(0.02)
                return b"x"                      # never ends: one byte at a time, each within the socket timeout
        t = time.time()
        with self.assertRaises(TimeoutError):
            server.read_within(Trickle(), 0.3)
        self.assertLess(time.time() - t, 1.0)

    def test_a_normal_response_is_read_whole(self):
        class Chunks:
            def __init__(self):
                self.parts = [b"ab", b"cd", b""]

            def read1(self, n):
                return self.parts.pop(0)
        self.assertEqual(server.read_within(Chunks(), 5), b"abcd")

    def test_with_nothing_cached_a_failed_source_raises(self):
        with mock.patch.object(urllib.request, "urlopen", down):
            with self.assertRaises(OSError):
                server.fetch("https://example.test/c", 1)


class PriceAgeTests(unittest.TestCase):
    def setUp(self):
        server._cache.clear()

    def test_quotes_carry_how_old_the_cnbc_data_is(self):
        with mock.patch.object(urllib.request, "urlopen", answering(CNBC)):
            fresh = server.quotes(["NVDA"])
        self.assertLess(fresh["baseAge"], 2)
        url = next(u for u in server._cache if "quote.cnbc.com" in u)
        server._cache[url] = (time.time() - 45, CNBC)              # CNBC last answered 45 s ago, and is now down
        with mock.patch.object(urllib.request, "urlopen", down):
            stale = server.quotes(["NVDA"])
        self.assertEqual(stale["quotes"][0]["price"], 150.0)
        self.assertGreater(stale["baseAge"], 44)
        self.assertGreater(stale["quotes"][0]["src"]["age"], 44)

    def test_the_nasdaq_check_reports_when_nasdaq_answered(self):
        with mock.patch.object(urllib.request, "urlopen", answering(NASDAQ)):
            server.check("NVDA")
        url = next(u for u in server._cache if "api.nasdaq.com" in u)
        server._cache[url] = (time.time() - 50, NASDAQ)
        with mock.patch.object(urllib.request, "urlopen", down):
            x = server.check("NVDA")
        self.assertGreater(x["age"], 49)
        self.assertLess(x["checkedAt"], time.time() * 1000 - 49000)

    def test_order_previews_get_the_price_age_and_source(self):
        q = {"quotes": [{"price": 150.0, "bid": None, "ask": None, "src": {"how": "polled", "name": "CNBC", "t": time.time() * 1000 - 5000}}],
             "baseAge": 40.0}
        with mock.patch.object(server, "quotes", return_value=q), \
                mock.patch.object(server, "check", return_value={"price": 150.0, "bid": 149.9, "ask": 150.1, "age": 3.0}):
            p = server.broker_price("NVDA")
        self.assertEqual(p["age"], 40.0)
        self.assertEqual(p["src"], "CNBC")
        self.assertEqual((p["bid"], p["ask"]), (149.9, 150.1))
        self.assertAlmostEqual(p["tradeAge"], 5, delta=1)

    def test_a_streamed_price_counts_as_current(self):
        q = {"quotes": [{"price": 150.0, "bid": 149.95, "ask": 150.05, "quoteT": time.time() * 1000 - 1000, "src": {"how": "streamed", "name": "Alpaca · IEX", "t": time.time() * 1000}}],
             "baseAge": 90.0}
        with mock.patch.object(server, "quotes", return_value=q), \
                mock.patch.object(server, "check", return_value={"price": 150.0, "bid": 149.9, "ask": 150.1, "age": 120.0}):
            p = server.broker_price("NVDA")
        self.assertEqual(p["age"], 0.0)
        self.assertEqual((p["bid"], p["ask"]), (149.95, 150.05))   # Nasdaq's are too old, so the stream's are used


def fake_alpaca(clock_open):
    def call(method, path, body=None, mode=None, timeout=12):
        if path == "/v2/clock":
            return {"is_open": clock_open}
        if path == "/v2/account":
            return {"buying_power": "100000", "equity": "100000", "daytrade_count": 0}
        if path.startswith("/v2/positions/"):
            raise broker.BrokerError("position does not exist", 404)
        raise AssertionError("unexpected call " + path)
    return call


class PreviewTests(unittest.TestCase):
    def preview(self, typ="market", clock_open=True, **price):
        quote = dict({"price": 150.0, "bid": 149.9, "ask": 150.1, "src": "CNBC", "age": 2.0, "tradeAge": 3.0}, **price)
        raw = {"symbol": "NVDA", "side": "buy", "qty": "2", "type": typ, "tif": "day", "limit": "149", "stop": "151"}
        with mock.patch.object(broker, "call", fake_alpaca(clock_open)), \
                mock.patch.object(broker, "creds", lambda m: ("key", "secret")), \
                mock.patch.object(broker, "mode_now", lambda: "practice"), \
                mock.patch.object(broker, "limits", lambda: {"maxOrderValue": 1e9, "maxOrdersPerDay": 99}), \
                mock.patch.object(broker, "log", lambda *a, **k: None):
            return broker.preview(raw, lambda sym: quote)

    def test_a_market_order_is_refused_when_the_price_is_stale_and_the_market_is_open(self):
        with self.assertRaises(broker.BrokerError) as e:
            self.preview(age=40.0)
        self.assertIn("40 seconds old", str(e.exception))
        self.assertEqual(e.exception.status, 409)

    def test_a_fresh_price_is_accepted_and_reported(self):
        s = self.preview(age=2.0)
        self.assertEqual((s["priceSource"], s["priceAge"]), ("CNBC", 2.0))

    def test_a_limit_order_on_stale_data_gets_a_warning_instead(self):
        s = self.preview(typ="limit", age=40.0)
        self.assertTrue(any("40 seconds old" in w for w in s["warnings"]))

    def test_closed_market_prices_are_not_refused(self):
        s = self.preview(clock_open=False, age=5000.0)
        self.assertTrue(any("market is closed" in w for w in s["warnings"]))

    def test_an_old_last_trade_is_flagged(self):
        s = self.preview(tradeAge=900.0)
        self.assertTrue(any("15 minutes ago" in w for w in s["warnings"]))

    def test_the_old_three_value_price_still_works(self):
        with mock.patch.object(broker, "call", fake_alpaca(True)), \
                mock.patch.object(broker, "creds", lambda m: ("key", "secret")), \
                mock.patch.object(broker, "mode_now", lambda: "practice"), \
                mock.patch.object(broker, "limits", lambda: {"maxOrderValue": 1e9, "maxOrdersPerDay": 99}), \
                mock.patch.object(broker, "log", lambda *a, **k: None):
            s = broker.preview({"symbol": "NVDA", "side": "buy", "qty": "1", "type": "market", "tif": "day"}, lambda sym: (150.0, 149.9, 150.1))
        self.assertEqual(s["estimate"], 150.1)


class ActivityHistoryTests(unittest.TestCase):
    def setUp(self):
        broker._act.clear()
        self.rows = [{"id": "a%05d" % i, "transaction_time": "2024-01-%02dT15:00:00Z" % (1 + i % 28)} for i in range(3456)]
        self.paths = []

    def fake(self, method, path, body=None, mode=None, timeout=12):
        self.paths.append(path)
        token = urllib.parse.parse_qs(urllib.parse.urlparse(path).query).get("page_token", [None])[0]
        start = 0 if token is None else next(i for i, r in enumerate(self.rows) if r["id"] == token) + 1
        return self.rows[start:start + 100]

    def read(self):
        with mock.patch.object(broker, "call", self.fake), \
                mock.patch.object(broker, "creds", lambda m: ("key", "secret")), \
                mock.patch.object(broker, "mode_now", lambda: "practice"):
            return broker.activities("FILL")

    def test_reads_the_whole_history_beyond_3000_rows(self):
        rows, complete = self.read()
        self.assertEqual(len(rows), 3456)
        self.assertTrue(complete)

    def test_later_reads_only_fetch_new_rows(self):
        self.read()
        before = len(self.paths)
        self.rows += [{"id": "b%05d" % i, "transaction_time": "2026-11-30T15:00:00Z"} for i in range(5)]
        rows, complete = self.read()
        self.assertEqual(len(rows), 3461)
        self.assertEqual(len(self.paths) - before, 1)

    def test_a_very_long_history_says_it_is_incomplete_until_fully_read(self):
        with mock.patch.object(broker, "ACT_PAGES", 20):
            first = self.read()
            self.assertEqual((len(first[0]), first[1]), (2000, False))
            second = self.read()
            self.assertEqual((len(second[0]), second[1]), (3456, True))

    def test_the_history_start_date_is_reported(self):
        self.assertEqual(broker.history_start([{"transaction_time": "2024-03-05T15:00:00Z"}], [{"date": "2023-12-01"}]), "2023-12-01")
        self.assertIsNone(broker.history_start([], []))


if __name__ == "__main__":
    unittest.main()
