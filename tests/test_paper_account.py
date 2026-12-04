"""Offline tests for the practice account Pulse keeps for every window (/api/paper) and for the price cache that
never makes the live stream wait on a slow source. Nothing here touches the network, an Alpaca account or Pulse's
own files: the account is kept in a temporary folder and the data sources are fakes.
Run from the Pulse folder:  python3 -m unittest discover -s tests
"""
import http.client
import json
import os
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
from http.server import ThreadingHTTPServer
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import server  # noqa: E402


class FakeResp:
    def __init__(self, body):
        self.body = body

    def read1(self, n=-1):
        b, self.body = self.body, b""
        return b

    read = read1

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


ACCOUNT = {"cash": 99000.5, "start": 100000, "pos": {"NVDA": {"kind": "S", "sym": "NVDA", "qty": 0.5, "cost": 156.7}},
           "orders": [], "hist": [], "closed": [], "eq": [], "dt": [], "realized": 0}


class TempAccount(unittest.TestCase):
    """Each test gets its own empty folder for paper.json, as if Pulse had just been installed."""

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.dir.name, "paper.json")
        self.patch = mock.patch.object(server, "PAPER_PATH", self.path)
        self.patch.start()
        server._paper.update(rev=None, account=None)

    def tearDown(self):
        self.patch.stop()
        server._paper.update(rev=None, account=None)
        self.dir.cleanup()


class PaperStoreTests(TempAccount):
    def test_a_new_install_has_no_account_until_a_page_saves_one(self):
        self.assertEqual(server.paper_get(), {"rev": 0, "account": None})
        self.assertEqual(server.paper_save({"base": 0, "account": ACCOUNT}), (200, {"rev": 1}))
        self.assertEqual(server.paper_get(), {"rev": 1, "account": ACCOUNT})

    def test_a_save_based_on_an_older_version_is_turned_down_with_the_latest(self):
        server.paper_save({"base": 0, "account": ACCOUNT})
        newer = dict(ACCOUNT, cash=50000)
        self.assertEqual(server.paper_save({"base": 1, "account": newer}), (200, {"rev": 2}))
        code, body = server.paper_save({"base": 1, "account": dict(ACCOUNT, cash=1)})   # made on version 1
        self.assertEqual(code, 409)
        self.assertEqual(body, {"rev": 2, "account": newer})
        self.assertEqual(server.paper_get()["account"]["cash"], 50000, "the newer account was kept")

    def test_the_account_is_written_whole_and_survives_a_restart(self):
        server.paper_save({"base": 0, "account": ACCOUNT})
        server.paper_save({"base": 1, "account": dict(ACCOUNT, cash=7)})
        with open(self.path, encoding="utf-8") as f:
            saved = json.load(f)
        self.assertEqual((saved["rev"], saved["account"]["cash"]), (2, 7))
        self.assertFalse(os.path.exists(self.path + ".tmp"), "no half-written file left behind")
        server._paper.update(rev=None, account=None)              # Pulse restarts
        self.assertEqual(server.paper_get()["rev"], 2)
        self.assertEqual(server.paper_save({"base": 2, "account": ACCOUNT})[0], 200)

    def test_anything_that_is_not_an_account_is_refused(self):
        bad = [{}, {"base": 0}, {"base": "0", "account": ACCOUNT}, {"base": True, "account": ACCOUNT}, {"base": 0, "account": []},
               {"base": 0, "account": dict(ACCOUNT, cash="lots")}, {"base": 0, "account": dict(ACCOUNT, pos=[])}]
        for raw in bad:
            self.assertEqual(server.paper_save(raw)[0], 400, raw)
        self.assertEqual(server.paper_get(), {"rev": 0, "account": None})

    def test_a_damaged_file_starts_a_fresh_account_instead_of_stopping_pulse(self):
        with open(self.path, "w", encoding="utf-8") as f:
            f.write("{not json")
        self.assertEqual(server.paper_get(), {"rev": 0, "account": None})

    def test_a_failed_write_changes_nothing_and_the_page_can_try_again(self):
        server.paper_save({"base": 0, "account": ACCOUNT})
        with mock.patch.object(server.os, "replace", side_effect=OSError("disk full")):
            code, body = server.paper_save({"base": 1, "account": dict(ACCOUNT, cash=1)})
        self.assertEqual(code, 500)
        self.assertIn("disk full", body["error"])
        self.assertEqual(server.paper_get(), {"rev": 1, "account": ACCOUNT})
        self.assertEqual(server.paper_save({"base": 1, "account": dict(ACCOUNT, cash=1)}), (200, {"rev": 2}))

    def test_a_save_wakes_the_price_streams_so_other_windows_hear_at_once(self):
        woke = threading.Event()

        def wait():
            with server._paper_cv:
                if server._paper_cv.wait(5):
                    woke.set()
        t = threading.Thread(target=wait)
        t.start()
        time.sleep(0.1)
        server.paper_save({"base": 0, "account": ACCOUNT})
        t.join(6)
        self.assertTrue(woke.is_set())


class PaperRouteTests(TempAccount):
    """The /api/paper route on a real server: only Pulse's own page, on this Mac, may read or change the account."""

    def setUp(self):
        super().setUp()
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        self.port = self.httpd.server_address[1]
        self.port_patch = mock.patch.object(server, "PORT", self.port)
        self.port_patch.start()
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.port_patch.stop()
        super().tearDown()

    def call(self, method, body=None, **headers):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        data = None if body is None else json.dumps(body).encode()
        h = {"Host": "127.0.0.1:%d" % self.port}
        h.update({k.replace("_", "-"): v for k, v in headers.items()})
        if data is not None:
            h["Content-Type"] = "application/json"
        c.request(method, "/api/paper", body=data, headers=h)
        r = c.getresponse()
        out = (r.status, json.loads(r.read() or b"null"))
        c.close()
        return out

    def test_the_page_reads_and_saves_the_account(self):
        origin = "http://127.0.0.1:%d" % self.port
        self.assertEqual(self.call("GET", X_Pulse="1"), (200, {"rev": 0, "account": None}))
        self.assertEqual(self.call("POST", {"base": 0, "account": ACCOUNT}, X_Pulse="1", Origin=origin), (200, {"rev": 1}))
        self.assertEqual(self.call("GET", X_Pulse="1"), (200, {"rev": 1, "account": ACCOUNT}))
        self.assertEqual(self.call("POST", {"base": 0, "account": ACCOUNT}, X_Pulse="1", Origin=origin)[0], 409)

    def test_other_websites_and_other_addresses_are_refused(self):
        origin = "http://127.0.0.1:%d" % self.port
        self.assertEqual(self.call("GET")[0], 403, "no Pulse header: another site's page")
        self.assertEqual(self.call("POST", {"base": 0, "account": ACCOUNT}, X_Pulse="1", Origin="https://evil.example")[0], 403)
        self.assertEqual(self.call("POST", {"base": 0, "account": ACCOUNT}, X_Pulse="1")[0], 403, "a save needs Pulse's origin")
        self.assertEqual(self.call("GET", X_Pulse="1", Host="evil.example")[0], 403, "a renamed host (DNS rebinding)")
        self.assertEqual(server.paper_get(), {"rev": 0, "account": None}, "nothing was saved")
        self.assertEqual(self.call("POST", {"base": 0, "account": ACCOUNT}, X_Pulse="1", Origin=origin)[0], 200)


class StaleWhileRefreshingTests(unittest.TestCase):
    """The live stream passes stale=: an answer a little past its time comes back at once, and a fresh one is
    fetched in the background, so CNBC taking seconds to answer never holds up the prices on screen."""

    def setUp(self):
        server._cache.clear()

    def test_a_slightly_old_answer_comes_back_at_once_and_is_refreshed_behind_it(self):
        url = "https://example.test/swr"
        server._cache[url] = (time.time() - 5, b"old")
        started, calls = threading.Event(), []

        def slow(req, timeout=None):
            calls.append(1)
            started.set()
            time.sleep(0.5)
            return FakeResp(b"new")
        with mock.patch.object(urllib.request, "urlopen", slow):
            t0 = time.time()
            self.assertEqual(server.fetch(url, 2, stale=30), b"old")
            self.assertEqual(server.fetch(url, 2, stale=30), b"old", "a second caller doesn't start a second fetch")
            self.assertLess(time.time() - t0, 0.2, "did not wait for the source")
            self.assertTrue(started.wait(2))
            for _ in range(40):
                if server._cache[url][1] == b"new" and url not in server._inflight:
                    break
                time.sleep(0.05)
        self.assertEqual(server._cache[url][1], b"new")
        self.assertEqual(len(calls), 1)
        self.assertEqual(server.fetch(url, 2, stale=30), b"new")

    def test_an_answer_too_old_to_show_is_waited_for(self):
        url = "https://example.test/swr2"
        server._cache[url] = (time.time() - 60, b"old")
        with mock.patch.object(urllib.request, "urlopen", lambda req, timeout=None: FakeResp(b"new")):
            self.assertEqual(server.fetch(url, 2, stale=30), b"new")

    def test_a_failed_refresh_keeps_the_last_answer(self):
        url = "https://example.test/swr3"
        server._cache[url] = (time.time() - 5, b"old")

        def down(req, timeout=None):
            raise OSError("down")
        with mock.patch.object(urllib.request, "urlopen", down):
            self.assertEqual(server.fetch(url, 2, stale=30), b"old")
            for _ in range(40):
                if url not in server._inflight:
                    break
                time.sleep(0.05)
        self.assertEqual(server._cache[url][1], b"old")
        self.assertGreater(server.cache_age(url), 4, "its true age is still reported")


if __name__ == "__main__":
    unittest.main()
