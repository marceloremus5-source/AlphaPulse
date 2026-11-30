"""Live data from Alpaca over WebSocket, used by server.py.

MarketFeed streams trades and quotes for the symbols open pages are watching. It uses the Alpaca keys
in broker_keys.json (practice or real-money keys both work for market data) and the data feed named
there in "data_feed":
  "iex"  free plan: trades and quotes from the IEX exchange only (a few percent of US volume), real time,
         at most 30 symbols at once
  "sip"  paid plan (Algo Trader Plus): every US exchange, real time
  "off"  don't stream; quotes come from CNBC polling only
TradeFeed streams this account's order updates (fills, partial fills, cancels) as they happen.

Both reconnect by themselves with a growing wait, and report their health so the page never shows a
dead connection as a live price.
"""
import collections
import datetime as dt
import json
import re
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import broker
import ws

DATA_WS = "wss://stream.data.alpaca.markets/v2/%s"
DATA_REST = "https://data.alpaca.markets/v2/stocks/snapshots?feed=%s&symbols=%s"
TRADE_WS = {"practice": "wss://paper-api.alpaca.markets/stream", "live": "wss://api.alpaca.markets/stream"}
CAP = {"iex": 30, "sip": 500}
FEED_NAME = {"iex": "Alpaca · IEX", "sip": "Alpaca · all US exchanges (SIP)"}
WANT_FOR = 90          # seconds a symbol stays subscribed after the last page asked for it
ERRORS = {
    401: "Alpaca did not accept the keys for market data.",
    402: "Alpaca did not accept the keys for market data.",
    405: "Too many symbols for this data plan; the extra ones use CNBC.",
    406: "Alpaca allows one market-data connection per account, and another app is using it.",
    409: "This Alpaca plan doesn't include that data feed. Set data_feed to \"iex\" in broker_keys.json, or upgrade the plan.",
}


def ts_ms(s):
    """Alpaca's RFC 3339 time (nanoseconds, Z) as epoch milliseconds."""
    m = re.match(r"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d+)?(Z|[+-]\d\d:\d\d)$", s or "")
    if not m:
        return None
    frac = (m.group(2) or ".0")[:7].ljust(7, "0")
    tz = "+00:00" if m.group(3) == "Z" else m.group(3)
    return int(dt.datetime.fromisoformat(m.group(1) + frac + tz).timestamp() * 1000)


class FeedError(Exception):
    pass


def settings():
    """(key id, secret) for market data and the feed to use, or (None, feed)."""
    k = broker.keys()
    feed = str(k.get("data_feed") or "iex").lower()
    if feed not in ("iex", "sip", "off"):
        feed = "iex"
    if feed == "off":
        return None, feed
    mode = broker.mode_now()
    return broker.creds(mode) or broker.creds("live" if mode == "practice" else "practice"), feed


class MarketFeed:
    def __init__(self):
        self.lock = threading.Lock()
        self.trades, self.quotes, self.want = {}, {}, {}
        self.subbed = set()
        self.state, self.error, self.feed = "off", None, "iex"
        self.since = 0
        self.thread = None
        self.wake = threading.Event()

    # ---- what the server asks for

    def request(self, syms):
        now = time.time()
        with self.lock:
            for s in syms:
                self.want[s] = now
        if not self.thread:
            self.thread = threading.Thread(target=self.run, daemon=True)
            self.thread.start()
        self.wake.set()

    def live(self):
        return self.state == "live"

    def latest(self, sym):
        """(last trade, last quote) for a symbol while the stream is live, else (None, None)."""
        if not self.live():
            return None, None
        with self.lock:
            return self.trades.get(sym), self.quotes.get(sym)

    def health(self):
        with self.lock:
            n = len(self.subbed)
        return {"state": self.state, "feed": self.feed, "name": FEED_NAME.get(self.feed, "Alpaca"),
                "error": self.error, "symbols": n, "cap": CAP.get(self.feed, 30),
                "since": self.since, "coverage": "IEX exchange only (a few percent of US volume)" if self.feed == "iex"
                else "Every US exchange (consolidated tape)" if self.feed == "sip" else None}

    # ---- the connection

    def wanted(self):
        cut = time.time() - WANT_FOR
        with self.lock:
            for s in [s for s, t in self.want.items() if t < cut]:
                del self.want[s]
            syms = sorted(self.want, key=lambda s: (-self.want[s], s))
        return set(syms[:CAP.get(self.feed, 30)])

    def set(self, state, error=None):
        self.state, self.error = state, error
        if state == "live":
            self.since = int(time.time() * 1000)

    def run(self):
        wait = 2
        while True:
            c, feed = settings()
            self.feed = feed
            if not c:
                self.set("off", None if feed == "off" else "Connect an Alpaca account in the Trade view to stream prices.")
                self.wake.wait(30)
                self.wake.clear()
                continue
            if not self.wanted():
                self.set("idle")
                self.wake.wait(10)
                self.wake.clear()
                continue
            started = time.time()
            try:
                self.session(c, feed)
            except FeedError as e:
                self.set("error", str(e))
            except (OSError, ws.WSClosed) as e:
                self.set("error", "Connection to Alpaca lost (%s). Reconnecting." % (str(e) or type(e).__name__))
            except Exception as e:
                self.set("error", "Stream error: %s" % type(e).__name__)
            with self.lock:
                self.subbed = set()
            wait = 2 if time.time() - started > 60 else min(wait * 2, 120)
            if self.state == "error" and self.error and ("one market-data connection" in self.error or "plan" in self.error):
                wait = max(wait, 60)
            time.sleep(wait)

    def session(self, c, feed):
        self.set("connecting")
        conn = ws.WS(DATA_WS % feed)
        try:
            conn.settimeout(15)
            self.expect(conn, "connected")
            conn.send(json.dumps({"action": "auth", "key": c[0], "secret": c[1]}))
            self.expect(conn, "authenticated")
            self.set("live")
            conn.settimeout(1)
            idle, pinged = None, 0
            while True:
                if settings() != (c, feed):
                    return                                   # keys or feed changed: reconnect with the new ones
                want = self.wanted()
                with self.lock:
                    add, drop = want - self.subbed, self.subbed - want
                if drop:
                    conn.send(json.dumps({"action": "unsubscribe", "trades": sorted(drop), "quotes": sorted(drop)}))
                    with self.lock:
                        self.subbed -= drop
                if add:
                    conn.send(json.dumps({"action": "subscribe", "trades": sorted(add), "quotes": sorted(add)}))
                    with self.lock:
                        self.subbed |= add
                    threading.Thread(target=self.seed, args=(c, feed, sorted(add)), daemon=True).start()
                if not want:
                    idle = idle or time.time()
                    if time.time() - idle > 60:
                        return
                else:
                    idle = None
                try:
                    self.handle(conn.recv())
                except socket.timeout:
                    quiet = time.time() - conn.last_rx
                    if quiet > 20 and time.time() - pinged > 20:
                        conn.ping()
                        pinged = time.time()
                    if quiet > 45:
                        raise FeedError("Alpaca stopped answering. Reconnecting.")
        finally:
            conn.close()

    def expect(self, conn, what):
        for _ in range(5):
            for m in json.loads(conn.recv()):
                if m.get("T") == "error":
                    raise FeedError(ERRORS.get(m.get("code"), "Alpaca: %s" % m.get("msg")))
                if m.get("T") == "success" and m.get("msg") == what:
                    return
        raise FeedError("Alpaca did not confirm the %s step." % what)

    def handle(self, raw):
        try:
            msgs = json.loads(raw)
        except ValueError:
            return
        for m in msgs if isinstance(msgs, list) else [msgs]:
            T, s = m.get("T"), m.get("S")
            if T == "t" and s:
                t = ts_ms(m.get("t"))
                with self.lock:
                    old = self.trades.get(s)
                    if t and (not old or t >= old["t"]):
                        self.trades[s] = {"p": m.get("p"), "s": m.get("s"), "t": t, "x": m.get("x")}
            elif T == "q" and s:
                with self.lock:
                    self.quotes[s] = {"bp": m.get("bp"), "bs": m.get("bs"), "ap": m.get("ap"), "as": m.get("as"), "t": ts_ms(m.get("t"))}
            elif T == "subscription":
                with self.lock:
                    self.subbed = set(m.get("trades") or [])
            elif T == "error":
                code = m.get("code")
                if code == 405:                               # over the symbol limit: keep streaming what fits
                    self.error = ERRORS[405]
                else:
                    raise FeedError(ERRORS.get(code, "Alpaca: %s" % m.get("msg")))

    def seed(self, c, feed, syms):
        """Fill in the last trade and quote for newly added symbols, so a quiet stock doesn't wait for its next trade."""
        req = urllib.request.Request(DATA_REST % (feed, urllib.parse.quote(",".join(syms))), headers={
            "APCA-API-KEY-ID": c[0], "APCA-API-SECRET-KEY": c[1], "Accept": "application/json", "User-Agent": "AlphaPulse"})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                snap = json.loads(r.read())
        except (urllib.error.URLError, OSError, ValueError):
            return
        snap = snap.get("snapshots", snap) if isinstance(snap, dict) else {}
        with self.lock:
            for s, d in snap.items():
                lt, lq = (d or {}).get("latestTrade") or {}, (d or {}).get("latestQuote") or {}
                t = ts_ms(lt.get("t"))
                if t and (s not in self.trades or self.trades[s]["t"] < t):
                    self.trades[s] = {"p": lt.get("p"), "s": lt.get("s"), "t": t, "x": lt.get("x")}
                if lq and s not in self.quotes:
                    self.quotes[s] = {"bp": lq.get("bp"), "bs": lq.get("bs"), "ap": lq.get("ap"), "as": lq.get("as"), "t": ts_ms(lq.get("t"))}


class TradeFeed:
    """This account's order updates. Every event is kept (last 200) with a sequence number for the page."""

    def __init__(self):
        self.lock = threading.Lock()
        self.events = collections.deque(maxlen=200)
        self.seq = 0
        self.state, self.error, self.mode = "off", None, None
        self.thread = None
        self.wake = threading.Event()

    def start(self):
        if not self.thread:
            self.thread = threading.Thread(target=self.run, daemon=True)
            self.thread.start()
        self.wake.set()

    def since(self, n):
        with self.lock:
            return {"seq": self.seq, "state": self.state, "error": self.error,
                    "events": [e for e in self.events if e["seq"] > n]}

    def run(self):
        wait = 2
        while True:
            mode = broker.mode_now()
            c = broker.creds(mode)
            self.mode = mode
            if not c:
                self.state, self.error = "off", None
                self.wake.wait(30)
                self.wake.clear()
                continue
            started = time.time()
            try:
                self.session(c, mode)
            except Exception as e:
                self.state, self.error = "error", "Order updates disconnected (%s). Reconnecting." % (str(e) or type(e).__name__)
            wait = 2 if time.time() - started > 60 else min(wait * 2, 120)
            time.sleep(wait)

    def session(self, c, mode):
        self.state = "connecting"
        conn = ws.WS(TRADE_WS[mode])
        try:
            conn.settimeout(15)
            conn.send(json.dumps({"action": "auth", "key": c[0], "secret": c[1]}))
            m = json.loads(conn.recv())
            if (m.get("data") or {}).get("status") != "authorized":
                raise FeedError("Alpaca did not accept the keys for order updates.")
            conn.send(json.dumps({"action": "listen", "data": {"streams": ["trade_updates"]}}))
            self.state, self.error = "live", None
            conn.settimeout(1)
            pinged = 0
            while True:
                if broker.mode_now() != mode or broker.creds(mode) != c:
                    return
                try:
                    raw = conn.recv()
                except socket.timeout:
                    quiet = time.time() - conn.last_rx
                    if quiet > 25 and time.time() - pinged > 25:
                        conn.ping()
                        pinged = time.time()
                    if quiet > 60:
                        raise FeedError("no answer")
                    continue
                try:
                    m = json.loads(raw)
                except ValueError:
                    continue
                if m.get("stream") == "trade_updates":
                    self.add(m.get("data") or {}, mode)
        finally:
            conn.close()

    def add(self, d, mode):
        o = d.get("order") or {}
        e = {"event": d.get("event"), "mode": mode, "order": broker.slim_order(o),
             "price": broker.f(d.get("price")), "qty": broker.f(d.get("qty")),
             "positionQty": broker.f(d.get("position_qty")), "t": d.get("timestamp") or o.get("updated_at")}
        with self.lock:
            self.seq += 1
            e["seq"] = self.seq
            self.events.append(e)
        if e["event"] in ("fill", "partial_fill", "canceled", "rejected", "expired"):
            try:
                broker.log("update", mode=mode, id=o.get("id"), update=e["event"], price=e["price"], qty=e["qty"],
                           filled=e["order"]["filled"], status=o.get("status"))
            except OSError:
                pass


market = MarketFeed()
trades = TradeFeed()
