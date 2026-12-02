"""Connection to a real brokerage account (Alpaca), used by server.py.

Keys live only in broker_keys.json on this computer; they are never sent to the browser or anywhere
but Alpaca. Every order goes through a preview first: the page asks for a preview, the user reviews
it, and only then can that exact preview be placed, once, within 60 seconds. Limits from the keys
file (largest order, orders per day) are checked here on the server, not only in the page.
"""
import http.client
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from decimal import ROUND_DOWN, Decimal, InvalidOperation

ROOT = os.path.dirname(os.path.abspath(__file__))
KEYS_PATH = os.path.join(ROOT, "broker_keys.json")
STATE_PATH = os.path.join(ROOT, "broker_state.json")
LOG_PATH = os.path.join(ROOT, "broker_log.jsonl")
SYM_RE = re.compile(r"^[A-Z][A-Z0-9.]{0,9}$")
BASES = {"practice": "https://paper-api.alpaca.markets", "live": "https://api.alpaca.markets"}
TEST_BASE = os.environ.get("ALPACA_TEST_BASE")        # only for testing against a stand-in server

TEMPLATE = {
    "_read_me": [
        "Keys for your Alpaca brokerage account. This file stays on this computer; never share it.",
        "1. Sign up at https://alpaca.markets and open the dashboard.",
        "2. Practice keys: switch the dashboard to Paper Trading, then API Keys > Generate. Paste them below.",
        "3. Real-money keys (only after your live account is approved and funded): switch to Live, generate keys,",
        "   paste them into live_key_id and live_secret, and set allow_live to true.",
        "4. Save this file, then press Check connection in the Trade view.",
        "max_order_value is the largest single order the app will send, in dollars. max_orders_per_day limits",
        "real-money orders per day. Change them here; the app re-reads this file every time you press Check connection.",
        "data_feed picks the live price stream: \"iex\" (free plan, IEX exchange only, up to 30 stocks at once),",
        "\"sip\" (Alpaca's paid plan, every US exchange) or \"off\" (use only the CNBC prices)."],
    "practice_key_id": "", "practice_secret": "",
    "live_key_id": "", "live_secret": "",
    "allow_live": False,
    "max_order_value": 1000,
    "max_orders_per_day": 20,
    "data_feed": "iex",
}

_lock = threading.Lock()
_previews = {}          # preview id -> {"t", "order", "mode", "summary"}
_unresolved = {}        # preview id -> an order sent to Alpaca whose answer was lost: placed or not is still unknown
_restored = False


def ensure_template():
    if not os.path.exists(KEYS_PATH):
        with open(KEYS_PATH, "w", encoding="utf-8") as f:
            json.dump(TEMPLATE, f, indent=2)
        os.chmod(KEYS_PATH, 0o600)


def keys():
    try:
        with open(KEYS_PATH, encoding="utf-8") as f:
            k = json.load(f)
    except Exception:
        return {}
    return k if isinstance(k, dict) else {}


def state():
    try:
        with open(STATE_PATH, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {"mode": "practice"}


def save_state(st):
    with open(STATE_PATH, "w", encoding="utf-8") as f:
        json.dump(st, f)


def creds(mode):
    k = keys()
    kid, sec = (k.get(mode + "_key_id") or "").strip(), (k.get(mode + "_secret") or "").strip()
    return (kid, sec) if kid and sec else None


def mode_now():
    m = state().get("mode", "practice")
    if m == "live" and not (keys().get("allow_live") is True and creds("live")):
        m = "practice"                                 # live needs both the switch in the file and live keys
    return m


def limits():
    k = keys()
    v = k.get("max_order_value", 1000)
    n = k.get("max_orders_per_day", 20)
    return {"maxOrderValue": float(v) if isinstance(v, (int, float)) and v > 0 else 1000.0,
            "maxOrdersPerDay": int(n) if isinstance(n, (int, float)) and n > 0 else 20}


def log(event, **data):
    data.update(event=event, t=time.strftime("%Y-%m-%dT%H:%M:%S%z"), mode=data.get("mode") or mode_now())
    with _lock, open(LOG_PATH, "a", encoding="utf-8") as f:
        f.write(json.dumps(data, separators=(",", ":")) + "\n")


class BrokerError(Exception):
    def __init__(self, msg, status=400):
        super().__init__(msg)
        self.status = status


def call(method, path, body=None, mode=None, timeout=12):
    mode = mode or mode_now()
    c = creds(mode)
    if not c:
        raise BrokerError("No %s keys are set up in broker_keys.json." % ("real-money" if mode == "live" else "practice"), 409)
    url = (TEST_BASE or BASES[mode]) + path
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={
        "APCA-API-KEY-ID": c[0], "APCA-API-SECRET-KEY": c[1],
        "Content-Type": "application/json", "Accept": "application/json", "User-Agent": "Pulse"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read()).get("message") or str(e)
        except Exception:
            msg = str(e)
        if e.code in (401, 403) and "forbidden" in msg.lower() or e.code == 401:
            msg = "Alpaca did not accept the %s keys. Check them in broker_keys.json." % ("real-money" if mode == "live" else "practice")
        raise BrokerError(msg, e.code)
    except urllib.error.URLError as e:
        raise BrokerError("Could not reach Alpaca: %s" % e.reason, 502)
    except (OSError, http.client.HTTPException) as e:      # a timeout or dropped connection while waiting for the answer
        raise BrokerError("Alpaca did not answer in time (%s)." % (type(e).__name__), 504)


def f(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def slim_order(o):
    return {"id": o.get("id"), "symbol": o.get("symbol"), "side": o.get("side"), "type": o.get("type"),
            "orderClass": o.get("order_class") or "simple", "notional": f(o.get("notional")),
            "legs": [slim_order(leg) for leg in o.get("legs") or []],
            "qty": f(o.get("qty")), "filled": f(o.get("filled_qty")), "avgPrice": f(o.get("filled_avg_price")),
            "limit": f(o.get("limit_price")), "stop": f(o.get("stop_price")), "status": o.get("status"),
            "tif": o.get("time_in_force"), "ext": bool(o.get("extended_hours")),
            "created": o.get("created_at") or o.get("submitted_at"), "filledAt": o.get("filled_at"),
            "updated": o.get("updated_at"), "canceledAt": o.get("canceled_at"),
            "app": str(o.get("client_order_id") or "").startswith("ap-")}


def status():
    ensure_template()
    k, mode = keys(), mode_now()
    out = {"configured": bool(creds(mode)), "mode": mode, "fileOk": os.path.exists(KEYS_PATH) and bool(keys()), "practiceKeys": bool(creds("practice")),
           "liveKeys": bool(creds("live")), "allowLive": k.get("allow_live") is True, "limits": limits(),
           "keysFile": KEYS_PATH, "ordersToday": orders_today(), "unconfirmed": unconfirmed(mode)}
    if not out["configured"]:
        return out
    try:
        a = call("GET", "/v2/account")
        out["account"] = {"number": (a.get("account_number") or "")[-4:], "status": a.get("status"),
                          "equity": f(a.get("equity")), "lastEquity": f(a.get("last_equity")), "cash": f(a.get("cash")),
                          "buyingPower": f(a.get("buying_power")), "pdt": bool(a.get("pattern_day_trader")),
                          "dayTrades": a.get("daytrade_count"), "blocked": bool(a.get("trading_blocked") or a.get("account_blocked"))}
        c = call("GET", "/v2/clock")
        out["clock"] = {"open": bool(c.get("is_open")), "nextOpen": c.get("next_open"), "nextClose": c.get("next_close")}
    except BrokerError as e:
        out["error"] = str(e)
    return out


def portfolio():
    pos = call("GET", "/v2/positions") or []
    opn = call("GET", "/v2/orders?status=open&limit=100&direction=desc") or []
    done = call("GET", "/v2/orders?status=closed&limit=25&direction=desc") or []
    return {"mode": mode_now(),
            "positions": [{"symbol": p.get("symbol"), "qty": f(p.get("qty")), "available": f(p.get("qty_available")),
                           "avgPrice": f(p.get("avg_entry_price")), "price": f(p.get("current_price")),
                           "value": f(p.get("market_value")), "pl": f(p.get("unrealized_pl")),
                           "plPct": (f(p.get("unrealized_plpc")) or 0) * 100, "dayPl": f(p.get("unrealized_intraday_pl")),
                           "side": p.get("side")} for p in pos],
            "open": [slim_order(o) for o in opn], "recent": [slim_order(o) for o in done]}


def orders_today():
    day, n = time.strftime("%Y-%m-%d"), 0
    try:
        with open(LOG_PATH, encoding="utf-8") as fh:
            for line in fh:
                if '"event":"submitted"' in line and '"mode":"live"' in line and day in line:
                    n += 1
    except OSError:
        pass
    return n


MAX_PRICE_AGE = 15     # seconds: while the market is open, older price data can't be used for a market order
OLD_TRADE = 300        # seconds: warn when the stock hasn't traded for this long
MAX_QUOTE_AGE = 15     # seconds: an older bid and ask is left out of a market order's estimate
MAX_MOVE = 0.02        # a market order is stopped at Place if the price moved more than this since the review
UNSURE = (502, 503, 504)   # Alpaca may or may not have received an order sent when one of these came back


def read_price(q):
    """The price data an order is checked against. last_price(symbol) gives None, a tuple (price, bid, ask),
    or a dict with price, bid, ask, src, age (seconds since the source answered), tradeAge (seconds since the
    last trade), quoteAge (seconds since the bid and ask were set) and realTime (False for delayed data)."""
    if isinstance(q, dict):
        return {"price": q.get("price"), "bid": q.get("bid"), "ask": q.get("ask"), "src": q.get("src"), "age": q.get("age"),
                "tradeAge": q.get("tradeAge"), "quoteAge": q.get("quoteAge"), "realTime": q.get("realTime")}
    price, bid, ask = (tuple(q or ()) + (None, None, None))[:3]
    return {"price": price, "bid": bid, "ask": ask, "src": None, "age": None, "tradeAge": None, "quoteAge": None, "realTime": None}


def check_fresh(d, sym, typ, market_open, again=False):
    """While the market is open, refuse a market order on delayed or old price data (warn on other orders), and
    leave out a bid and ask that are too old. Changes d in place and returns the warnings."""
    warn, src = [], d["src"] or "the price source"
    if not market_open:
        return warn
    when = "When Pulse checked the price again before sending, the" if again else "The"
    if d["realTime"] is False:
        if typ == "market":
            raise BrokerError("%s price for %s from %s is delayed, not real time, so this market order was not %s. "
                              "Use a limit order, or try again when real-time prices are back." % (when, sym, src, "sent" if again else "prepared"), 409)
        warn.append("The price for %s from %s is delayed, not real time; the estimate below may be out of date." % (sym, src))
    if d["age"] is not None and d["age"] > MAX_PRICE_AGE:
        if typ == "market":
            raise BrokerError("%s latest price for %s is %d seconds old because %s is not answering, so this market order "
                              "was not %s. Try again in a moment, or use a limit order." % (when, sym, d["age"], src, "sent" if again else "prepared"), 409)
        warn.append("The latest price for %s is %d seconds old because %s is not answering; the estimate below may be out of date."
                    % (sym, d["age"], src))
    if d["bid"] and d["quoteAge"] is not None and d["quoteAge"] > MAX_QUOTE_AGE:
        warn.append("The bid and ask for %s are %d seconds old, so the estimate uses the last trade instead." % (sym, d["quoteAge"]))
        d["bid"] = d["ask"] = None
    if typ == "market" and d["tradeAge"] is not None and d["tradeAge"] > OLD_TRADE:
        warn.append("%s last traded %d minutes ago, so the price may have moved since." % (sym, d["tradeAge"] // 60))
    return warn


def px(v):
    """A price as Alpaca takes it: whole cents from $1 up, up to four decimals below $1."""
    return ("%.2f" % v) if v >= 1 else ("%.4f" % v)


def usd(v):
    return "$" + format(v, ",.2f") if v >= 1 else "$" + format(v, ".4f")


def shares_of(raw):
    """The share count typed in: whole, or a fraction with up to 9 decimal places (any more are dropped)."""
    try:
        d = Decimal(str(raw).strip()).quantize(Decimal("0.000000001"), rounding=ROUND_DOWN)
    except (InvalidOperation, ValueError, TypeError):
        return None
    return d if d.is_finite() and d > 0 else None


def preview(raw, last_price, tag=None):
    """Check an order and describe it, without sending it. `tag` (from the caller, such as a due recurring buy)
    is kept with the preview and handed back by place() once the order is placed. last_price(symbol) returns None, a tuple
    (price, bid, ask), or a dict with price, bid, ask, src (where the price came from), age (seconds since
    that source last answered) and tradeAge (seconds since the last trade).

    Besides plain orders this prepares: a buy for a dollar amount (Alpaca's notional order: market, good for
    today); fractional share quantities (good for today); a buy with a take-profit and/or stop-loss attached
    (bracket, or one-triggers-other with one of them); and, for shares already owned, a take-profit and
    stop-loss pair where filling one cancels the other (one-cancels-other)."""
    mode = mode_now()
    if not creds(mode):
        raise BrokerError("Set up your Alpaca keys first.", 409)
    waiting = settle_all(mode)
    if waiting:
        raise BrokerError("Pulse is still checking with Alpaca whether your earlier %s %s order went through. "
                          "Wait for that answer before preparing another order, so nothing is bought or sold twice."
                          % (waiting[0]["side"], waiting[0]["symbol"]), 409)
    sym = str(raw.get("symbol") or "").upper().strip()
    side, typ, tif = raw.get("side"), raw.get("type", "market"), raw.get("tif", "day")
    if not SYM_RE.match(sym):
        raise BrokerError("That is not a valid US stock ticker.")
    if side not in ("buy", "sell"):
        raise BrokerError("Choose Buy or Sell.")
    if typ not in ("market", "limit", "stop", "stop_limit", "oco"):
        raise BrokerError("Unknown order type.")
    if tif not in ("day", "gtc"):
        raise BrokerError("Time in force must be Day or Good till canceled.")
    ext = bool(raw.get("ext"))
    notional = bool(str(raw.get("amount") or "").strip())       # a dollar amount instead of a share count
    amount = f(raw.get("amount")) if notional else None
    tp, sl = f(raw.get("tp")), f(raw.get("sl"))
    tp, sl = (tp if tp and tp > 0 else None), (sl if sl and sl > 0 else None)
    if notional:
        if side != "buy":
            raise BrokerError("Dollar amounts are for buying. To sell, enter the number of shares; fractions such as 0.5 are fine.")
        if typ != "market" or tif != "day":
            raise BrokerError("A dollar-amount order must be a Market order that is good for today only (Alpaca's rule).")
        if ext:
            raise BrokerError("A dollar-amount order can't trade before the open or after the close.")
        if tp or sl:
            raise BrokerError("A take-profit or stop-loss needs a whole number of shares, not a dollar amount.")
        if not amount or amount < 1:
            raise BrokerError("Enter a dollar amount of at least $1.")
        amount = round(amount, 2)
        qty, frac = None, True
    else:
        qd = shares_of(raw.get("qty"))
        if qd is None or qd > 1_000_000:
            raise BrokerError("Enter the number of shares: more than 0, up to 1,000,000.")
        frac = qd != qd.to_integral_value()
        qty = float(qd) if frac else int(qd)
        if frac and tif != "day":
            raise BrokerError("Orders for part of a share must be good for today only (Alpaca's rule).")
        if frac and ext:
            raise BrokerError("Orders for part of a share can't trade before the open or after the close here.")
        if frac and (tp or sl or typ == "oco"):
            raise BrokerError("A take-profit or stop-loss needs a whole number of shares.")
    lim, stp = f(raw.get("limit")), f(raw.get("stop"))
    if typ in ("limit", "stop_limit") and not (lim and lim > 0):
        raise BrokerError("Enter a limit price.")
    if typ in ("stop", "stop_limit") and not (stp and stp > 0):
        raise BrokerError("Enter a stop price.")
    if ext and not (typ == "limit" and tif == "day"):
        raise BrokerError("Pre-market and after-hours orders must be Limit orders with Day time in force.")
    order_class = None
    if typ == "oco":
        if side != "sell":
            raise BrokerError("Take profit + stop loss as one order is for selling shares you own. To protect a new purchase, add them to a Buy order.")
        if not (tp and sl):
            raise BrokerError("Enter both a take-profit price and a stop-loss price.")
        order_class = "oco"
    elif tp or sl:
        if side != "buy":
            raise BrokerError("To set a take-profit and stop-loss on shares you own, choose the order type Take profit + stop loss.")
        if typ not in ("market", "limit"):
            raise BrokerError("A take-profit or stop-loss can be attached to a Market or Limit buy, not to a Stop order.")
        if ext:
            raise BrokerError("Orders with a take-profit or stop-loss can't trade before the open or after the close. Turn off extended hours.")
        order_class = "bracket" if tp and sl else "oto"

    d = read_price(last_price(sym))
    if not d["price"]:
        raise BrokerError("No current price is available for %s, so the order was not prepared." % sym)
    clock = call("GET", "/v2/clock", mode=mode)
    market_open = bool(clock.get("is_open"))
    pre_warn = check_fresh(d, sym, typ, market_open)
    price, bid, ask, age, src, trade_age = d["price"], d["bid"], d["ask"], d["age"], d["src"], d["tradeAge"]
    now_buy, now_sell = (ask or price), (bid or price)
    ref = {"market": now_buy if side == "buy" else now_sell, "limit": lim, "stop": stp, "stop_limit": lim, "oco": now_sell}[typ]
    # Alpaca checks the exits against the entry: for a limit buy its limit price, for a market buy the current price.
    if order_class in ("bracket", "oto"):
        base, what = (lim, "your limit price") if typ == "limit" else (now_buy, "the current price")
        if tp is not None and tp < base + 0.01:
            raise BrokerError("The take-profit price must be above %s (%s), or it would sell right away." % (usd(base), what))
        if sl is not None and sl > base - 0.01:
            raise BrokerError("The stop-loss price must be below %s (%s)." % (usd(base), what))
    if order_class == "oco":
        if tp <= now_sell:
            raise BrokerError("The take-profit price must be above the current price (%s). To sell now, use a Market or Limit order." % usd(now_sell))
        if sl >= now_sell:
            raise BrokerError("The stop-loss price must be below the current price (%s). To sell now, use a Market order." % usd(now_sell))
    if notional:
        value, est_shares = amount, amount / ref
    else:
        value, est_shares = round(ref * qty, 2), qty
    lm, warnings = limits(), pre_warn
    if value > lm["maxOrderValue"]:
        raise BrokerError("This order is about $%s, above your limit of $%s per order. Change max_order_value in broker_keys.json to allow larger orders."
                          % (format(value, ",.2f"), format(lm["maxOrderValue"], ",.2f")))
    if mode == "live" and orders_today() >= lm["maxOrdersPerDay"]:
        raise BrokerError("You have reached your limit of %d real-money orders today (max_orders_per_day)." % lm["maxOrdersPerDay"])
    if frac:
        try:
            asset = call("GET", "/v2/assets/%s" % urllib.parse.quote(sym), mode=mode) or {}
        except BrokerError as e:
            if e.status != 404:
                raise
            asset = {}
        if not asset.get("tradable", True) or not asset.get("fractionable"):
            raise BrokerError("Alpaca does not offer fractional shares of %s, so it can only be traded in whole shares." % sym)

    acct = call("GET", "/v2/account", mode=mode)
    if acct.get("trading_blocked") or acct.get("account_blocked"):
        raise BrokerError("Alpaca has blocked trading on this account. Check your Alpaca dashboard.")
    bp = f(acct.get("buying_power")) or 0
    held, held_total, avg = 0.0, 0.0, None
    try:
        p = call("GET", "/v2/positions/%s" % urllib.parse.quote(sym), mode=mode)
        held, held_total, avg = f(p.get("qty_available")) or 0, f(p.get("qty")) or 0, f(p.get("avg_entry_price"))
    except BrokerError:
        pass
    if side == "buy":
        if value > bp:
            raise BrokerError("Not enough buying power: this order is about $%s and you have $%s." % (format(value, ",.2f"), format(bp, ",.2f")))
    else:
        if qty > held + 1e-9:
            raise BrokerError("You can sell at most %s shares of %s (short selling is turned off in this app)." % (format(held, "g"), sym))

    if not market_open:
        warnings.append("The market is closed. " + ("This order will wait for the next session." if not ext else
                        "It can fill in pre-market or after-hours trading, when prices can move more and fewer shares trade."))
    if typ == "market":
        warnings.append("A market order fills at the best available price, which can differ from the estimate.")
    if notional:
        warnings.append("You get about %s shares; the exact number depends on the price it fills at." % format(est_shares, ",.4f"))
    if order_class in ("bracket", "oto"):
        warnings.append("Once the buy fills, Alpaca places %s.%s" % (
            "the take-profit and stop-loss orders for you; when one fills, the other is canceled" if order_class == "bracket" else
            ("the take-profit order for you" if tp else "the stop-loss order for you"),
            " They are good for today only too, so they end at today's close." if tif == "day" else
            " They stay open until one fills or you cancel (Alpaca cancels open orders after 90 days)."))
    if order_class == "oco":
        warnings.append("When one of the two fills, Alpaca cancels the other.%s" % (
            " Both are good for today only, so they end at today's close." if tif == "day" else
            " They stay open until one fills or you cancel (Alpaca cancels open orders after 90 days)."))
    if sl and order_class:
        entry = (lim if typ == "limit" else now_buy) if side == "buy" else now_sell
        if entry and (entry - sl) / entry < 0.005:
            warnings.append("The stop-loss is less than 0.5% from the price, so ordinary moves could set it off.")
        warnings.append("A stop-loss becomes a market order when the price reaches it, so in a fast drop it can sell below your stop price.")
    if mode == "live" and int(acct.get("daytrade_count") or 0) >= 3 and (f(acct.get("equity")) or 0) < 25000:
        warnings.append("You have made 3 or more day trades in 5 days. Another could flag the account as a pattern day trader.")

    order = {"symbol": sym, "side": side, "type": "limit" if typ == "oco" else typ, "time_in_force": tif}
    if notional:
        order["notional"] = "%.2f" % amount
    else:
        order["qty"] = format(Decimal(str(qty)).normalize(), "f") if frac else str(qty)
    if lim and typ in ("limit", "stop_limit"):
        order["limit_price"] = px(lim)
    if stp and typ in ("stop", "stop_limit"):
        order["stop_price"] = px(stp)
    if ext:
        order["extended_hours"] = True
    if order_class:
        order["order_class"] = order_class
        if tp:
            order["take_profit"] = {"limit_price": px(tp)}
        if sl:
            order["stop_loss"] = {"stop_price": px(sl)}
    # What happens at each exit, if everything fills at those prices: from the entry estimate for a new
    # purchase, from your average cost for shares you already own.
    basis = (ref if side == "buy" else avg)
    shares = est_shares or 0
    pid = uuid.uuid4().hex[:20]
    summary = {"id": pid, "mode": mode, "symbol": sym, "side": side, "type": typ, "qty": qty, "limit": lim, "stop": stp,
               "amount": amount, "estShares": round(est_shares, 6) if notional else None, "fractional": frac,
               "orderClass": order_class, "tp": tp, "sl": sl,
               "atTarget": round((tp - basis) * shares, 2) if tp and basis else None,
               "atStop": round((sl - basis) * shares, 2) if sl and basis else None,
               "tif": tif, "ext": ext, "price": price, "bid": bid, "ask": ask, "estimate": value,
               "priceSource": src, "priceAge": age, "tradeAge": trade_age, "quoteAge": d["quoteAge"], "realTime": d["realTime"],
               "buyingPower": bp, "warnings": warnings, "expiresIn": 60,
               # What the order changes, if it fills in full at the estimate. A sale's proceeds may take
               # a day to settle in a cash account, so they are not added to buying power here.
               "buyingPowerAfter": round(bp - value, 2) if side == "buy" else bp,
               "sharesNow": held_total, "sharesAfter": round(held_total + shares if side == "buy" else held_total - shares, 6),
               "avgCost": avg,
               "realizedEstimate": round((ref - avg) * qty, 2) if side == "sell" and avg and typ != "oco" else None,
               "pctOfEquity": round(value / (f(acct.get("equity")) or 1) * 100, 2) if f(acct.get("equity")) else None,
               "order": order, "plan": tag}
    with _lock:
        for k in [k for k, v in _previews.items() if time.time() - v["t"] > 120]:
            _previews.pop(k, None)
        _previews[pid] = {"t": time.time(), "order": order, "mode": mode, "summary": summary, "tag": tag,
                          "sym": sym, "side": side, "typ": typ, "ref": ref, "open": market_open}
    log("preview", mode=mode, preview=pid, order=order, estimate=value)
    return summary


def place(raw, on_placed=None, last_price=None):
    """Send a reviewed preview to Alpaca, once. on_placed(tag, order) runs after Alpaca accepts it, for a tagged preview.
    A market order is checked again first against last_price(symbol): fresh, real-time, and not moved far since the review.
    If the answer from Alpaca is lost (timeout, dropped connection, server error), the order is looked up by its
    client order id; until that settles the reply is {"pending": True, ...} and no other order can be prepared."""
    pid = str(raw.get("preview") or "")
    with _lock:
        p = _previews.pop(pid, None)                    # a preview can be placed once
    if not p:
        raise BrokerError("This preview is no longer valid. Prepare the order again.", 409)
    if time.time() - p["t"] > 60:
        raise BrokerError("The preview is more than 60 seconds old, so prices may have moved. Prepare the order again.", 409)
    if p["mode"] != mode_now():
        raise BrokerError("The account mode changed after this preview. Prepare the order again.", 409)
    if last_price and p.get("typ") == "market" and p.get("open"):
        recheck(p, last_price)
    order = dict(p["order"], client_order_id="ap-" + pid)  # Alpaca refuses a repeated id, so a double send cannot double-buy
    try:
        o = call("POST", "/v2/orders", order, mode=p["mode"])
    except BrokerError as e:
        if e.status not in UNSURE:
            log("rejected", mode=p["mode"], preview=pid, order=order, error=str(e))
            raise
        log("unknown", mode=p["mode"], preview=pid, order=order, error=str(e), **({"plan": p["tag"]} if p.get("tag") else {}))
        with _lock:
            _unresolved[pid] = {"t": time.time(), "mode": p["mode"], "order": order, "tag": p.get("tag"), "on_placed": on_placed}
        for wait in (1.0, 2.0):
            time.sleep(wait)
            r = settle(pid)
            if r is not None:
                if r["placed"]:
                    return r["order"]
                raise BrokerError("Alpaca did not answer in time, and when Pulse checked, the order was not there, so it "
                                  "was not placed. Nothing was bought or sold. Review it again to send it.", 502)
        return pending_reply(pid)
    return accepted(pid, p["mode"], order, o, p.get("tag"), on_placed)


def accepted(pid, mode, order, o, tag, on_placed):
    log("submitted", mode=mode, preview=pid, order=order, id=o.get("id"), status=o.get("status"), **({"plan": tag} if tag else {}))
    if on_placed and tag:
        try:
            on_placed(tag, o)
        except Exception:
            pass                    # the order is placed either way; the plan just won't show it as done
    return slim_order(o)


def recheck(p, last_price):
    """Check a market order's price data again right before it is sent."""
    d = read_price(last_price(p["sym"]))
    if not d["price"]:
        raise BrokerError("When Pulse checked the price again before sending, none was available for %s, so the order "
                          "was not sent. Review it again in a moment." % p["sym"], 409)
    check_fresh(d, p["sym"], "market", True, again=True)
    now = (d["ask"] or d["price"]) if p["side"] == "buy" else (d["bid"] or d["price"])
    ref = p.get("ref")
    if ref and now and abs(now / ref - 1) > MAX_MOVE:
        raise BrokerError("%s moved %.1f%% since you reviewed this order (%s then, %s now), so it was not sent. "
                          "Review it again at the new price." % (p["sym"], (now / ref - 1) * 100, usd(ref), usd(now)), 409)


def lookup(cid, mode):
    """The order Alpaca has under this client order id, or None if it has none."""
    try:
        return call("GET", "/v2/orders:by_client_order_id?client_order_id=" + urllib.parse.quote(cid), mode=mode, timeout=8)
    except BrokerError as e:
        if e.status == 404:
            return None
        raise


def restore():
    """After a restart, pick up orders from the last day whose outcome was never settled."""
    global _restored
    if _restored:
        return
    _restored = True
    try:
        rows = [json.loads(l) for l in open(LOG_PATH, encoding="utf-8") if '"unknown"' in l or '"submitted"' in l or '"not_placed"' in l]
    except (OSError, ValueError):
        return
    open_ = {}
    for r in rows:
        pid = r.get("preview")
        if r.get("event") == "unknown":
            open_[pid] = r
        else:
            open_.pop(pid, None)
    cutoff = time.time() - 86400
    for pid, r in open_.items():
        try:
            t = time.mktime(time.strptime(r["t"][:19], "%Y-%m-%dT%H:%M:%S"))
        except (KeyError, ValueError):
            continue
        if t > cutoff and pid and pid not in _unresolved:
            _unresolved[pid] = {"t": t, "mode": r.get("mode"), "order": r.get("order") or {}, "tag": r.get("plan"), "on_placed": None}


def settle(pid):
    """Ask Alpaca about an unconfirmed order. None while that can't be told; else {"placed": bool, "order": ...}."""
    u = _unresolved.get(pid)
    if not u:
        return None
    try:
        o = lookup("ap-" + pid, u["mode"])
    except BrokerError:
        return None
    with _lock:
        if _unresolved.pop(pid, None) is None:
            return None                                  # another request settled it first
    if o is None:
        log("not_placed", mode=u["mode"], preview=pid, order=u["order"])
        return {"placed": False}
    return {"placed": True, "order": accepted(pid, u["mode"], u["order"], o, u.get("tag"), u.get("on_placed"))}


def unconfirmed(mode):
    restore()
    return [{"preview": k, "symbol": v["order"].get("symbol"), "side": v["order"].get("side"), "t": int(v["t"] * 1000)}
            for k, v in list(_unresolved.items()) if v["mode"] == mode]


def settle_all(mode):
    """Try to settle every unconfirmed order in this mode; returns the ones still unknown."""
    for u in unconfirmed(mode):
        settle(u["preview"])
    return unconfirmed(mode)


def pending_reply(pid):
    u = _unresolved.get(pid) or {"order": {}}
    return {"pending": True, "preview": pid, "symbol": u["order"].get("symbol"), "side": u["order"].get("side"),
            "message": "Alpaca did not answer in time, so Pulse can't tell yet whether the order went through. It is checking "
                       "with Alpaca now. Don't place it again: another order can't be prepared until this is settled."}


def order_check(raw):
    """The page asks about an unconfirmed order: still unknown, placed (with the order), or not placed."""
    pid = str(raw.get("preview") or "")
    restore()
    if pid not in _unresolved:
        return {"pending": False, "known": False}
    r = settle(pid)
    if r is None:
        return pending_reply(pid)
    return {"pending": False, "known": True, "placed": r["placed"], "order": r.get("order")}


def cancel(raw):
    oid = str(raw.get("id") or "")
    if oid == "all":
        call("DELETE", "/v2/orders")
        log("cancel_all")
        return {"ok": True}
    if not re.match(r"^[0-9a-fA-F-]{8,64}$", oid):
        raise BrokerError("Unknown order.")
    call("DELETE", "/v2/orders/%s" % oid)
    log("cancel", id=oid)
    return {"ok": True}


KEY_ID_RE = re.compile(r"^[A-Z0-9]{16,40}$")
SECRET_RE = re.compile(r"^[A-Za-z0-9/+=]{24,100}$")


def keys_or_template():
    """The keys file's settings, or a fresh template if the file is missing or can no longer be read."""
    k = keys()
    base = dict(TEMPLATE)
    base.update({x: v for x, v in k.items() if x in TEMPLATE})
    base["_read_me"] = TEMPLATE["_read_me"]
    return base


def write_keys(k):
    tmp = KEYS_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(k, fh, indent=2)
    os.chmod(tmp, 0o600)
    os.replace(tmp, KEYS_PATH)


def save_keys(raw):
    """Keys typed into the app's own setup form. They are written to the keys file and never sent back."""
    which = raw.get("account")
    if which not in ("practice", "live"):
        raise BrokerError("Choose the practice or the real-money account.")
    kid = re.sub(r"\s+", "", str(raw.get("key_id") or ""))
    sec = re.sub(r"\s+", "", str(raw.get("secret") or ""))
    if not KEY_ID_RE.match(kid):
        raise BrokerError("That does not look like an Alpaca Key ID: it should be about 20 capital letters and digits%s." % (", starting with PK" if which == "practice" else ""))
    if not SECRET_RE.match(sec):
        raise BrokerError("That does not look like an Alpaca Secret Key: it should be about 40 letters and digits.")
    if kid == sec:
        raise BrokerError("The Key ID and the Secret Key are the same. Alpaca shows two different values; paste each into its own box.")
    k = keys_or_template()
    k[which + "_key_id"], k[which + "_secret"] = kid, sec
    if which == "live":
        k["allow_live"] = raw.get("allow_live") is True
    write_keys(k)
    log("keys_saved", account=which)
    out = status()
    if which == "live" and out.get("mode") == "practice" and k["allow_live"]:
        try:
            call("GET", "/v2/account", mode="live")
            out["liveCheck"] = "ok"
        except BrokerError as e:
            out["liveCheck"] = str(e)
    return out


def remove_keys(raw):
    which = raw.get("account")
    if which not in ("practice", "live"):
        raise BrokerError("Choose the practice or the real-money account.")
    k = keys_or_template()
    k[which + "_key_id"] = k[which + "_secret"] = ""
    if which == "live":
        k["allow_live"] = False
    write_keys(k)
    log("keys_removed", account=which)
    return status()


def set_mode(raw):
    m = raw.get("mode")
    if m not in ("practice", "live"):
        raise BrokerError("Unknown mode.")
    if m == "live":
        k = keys()
        if k.get("allow_live") is not True:
            raise BrokerError("Real-money trading is turned off. Set allow_live to true in broker_keys.json to turn it on.", 403)
        if not creds("live"):
            raise BrokerError("Add your real-money keys (live_key_id and live_secret) to broker_keys.json first.", 409)
        if str(raw.get("confirm") or "").strip().upper() != "REAL MONEY":
            raise BrokerError("Type REAL MONEY to switch.", 400)
    st = state()
    st["mode"] = m
    save_state(st)
    with _lock:
        _previews.clear()
    log("mode", mode=m)
    return status()


# ----------------------------------------------------------------- order history and portfolio figures

def logged_submissions(mode, days=90):
    """Order ids this app sent to Alpaca, from broker_log.jsonl: {id: time}."""
    out, cut = {}, time.time() - days * 86400
    try:
        with open(LOG_PATH, encoding="utf-8") as fh:
            for line in fh:
                if "submitted" not in line:
                    continue
                try:
                    e = json.loads(line)
                except ValueError:
                    continue
                if e.get("event") != "submitted" or e.get("mode") != mode or not e.get("id"):
                    continue
                try:
                    t = time.mktime(time.strptime(e["t"][:19], "%Y-%m-%dT%H:%M:%S"))
                except (KeyError, ValueError):
                    t = time.time()
                if t >= cut:
                    out[e["id"]] = e["t"]
    except OSError:
        pass
    return out


def orders(raw=None):
    """The broker's order history (Alpaca is the record), checked against the orders this app logged sending."""
    mode = mode_now()
    rows = [slim_order(o) for o in call("GET", "/v2/orders?status=all&limit=200&direction=desc") or []]
    have = {o["id"] for o in rows}
    sent = logged_submissions(mode)
    missing, extra = [], []
    for oid in [i for i in sent if i not in have][:10]:      # older than the first page: look each one up
        try:
            o = call("GET", "/v2/orders/%s" % urllib.parse.quote(oid))
            extra.append(slim_order(o))
        except BrokerError as e:
            if e.status == 404:
                missing.append({"id": oid, "sent": sent[oid]})
    rows += extra
    found = sum(1 for i in sent if i in have or any(o["id"] == i for o in extra))
    return {"mode": mode, "orders": rows,
            "reconcile": {"sentByApp": len(sent), "foundAtBroker": found, "missing": missing,
                          "unchecked": max(0, len(sent) - found - len(missing)),
                          "note": "Alpaca's records are authoritative. Pulse compares them with the orders it logged sending in the last 90 days."}}


_sum_cache = {}


_act = {}                      # (mode, key id, types) -> {"rows": [...], "token": id of the last row read}
_act_lock = threading.Lock()
ACT_PAGES = 100                # pages of 100 read per call; a longer history carries on at the next call


def activities(types):
    """Every account activity of these types, oldest first, and whether that is the complete history.
    Activities never change once recorded, so rows already read are kept and only newer ones are fetched.
    A very long history is read 10,000 rows per call; until it is all in, complete is False."""
    mode = mode_now()
    key = (mode, (creds(mode) or ("",))[0], types)
    with _act_lock:
        c = _act.get(key) or {"rows": [], "token": None}
        rows, token, complete = list(c["rows"]), c["token"], False
        for _ in range(ACT_PAGES):
            q = "/v2/account/activities?activity_types=%s&direction=asc&page_size=100" % types
            page = call("GET", q + ("&page_token=" + urllib.parse.quote(token) if token else "")) or []
            rows += page
            if page:
                token = page[-1].get("id")
            if len(page) < 100:
                complete = True
                break
        _act[key] = {"rows": rows, "token": token}
    return rows, complete


def history_start(fills, divs):
    """The date of the oldest fill or dividend Pulse has read (rows are oldest first), as YYYY-MM-DD."""
    days = [(fills[0].get("transaction_time") or "")[:10] if fills else "",
            (divs[0].get("date") or (divs[0].get("transaction_time") or "")[:10]) if divs else ""]
    days = [d for d in days if d]
    return min(days) if days else None


def summary(fresh=False):
    """Positions with cost basis, plus realized gains (first in, first out) and dividends from the activity history."""
    mode = mode_now()
    hit = _sum_cache.get(mode)
    if hit and not fresh and time.time() - hit[0] < 20:
        return hit[1]
    acct = call("GET", "/v2/account")
    pos = call("GET", "/v2/positions") or []
    fills, fills_all = activities("FILL")
    try:
        divs, divs_all = activities("DIV,DIVCGL,DIVCGS,DIVFT,DIVNRA,DIVROC,DIVTW,DIVTXEX")
    except BrokerError:
        divs, divs_all = activities("DIV")
    year = time.strftime("%Y")
    lots, real, real_ytd, closed, unmatched = {}, {}, {}, [], set()
    for a in fills:
        sym, side, q, p = a.get("symbol"), a.get("side"), f(a.get("qty")) or 0, f(a.get("price")) or 0
        t = a.get("transaction_time") or ""
        if side == "buy":
            lots.setdefault(sym, []).append([q, p])
            continue
        left, gain, basis = q, 0.0, 0.0
        book = lots.setdefault(sym, [])
        while left > 1e-9 and book:
            take = min(left, book[0][0])
            gain += (p - book[0][1]) * take
            basis += book[0][1] * take
            book[0][0] -= take
            left -= take
            if book[0][0] <= 1e-9:
                book.pop(0)
        if left > 1e-9:
            unmatched.add(sym)                     # sold shares that were bought before the history starts
        real[sym] = real.get(sym, 0) + gain
        if t.startswith(year):
            real_ytd[sym] = real_ytd.get(sym, 0) + gain
        closed.append({"symbol": sym, "qty": q - left, "price": p, "cost": basis, "gain": round(gain, 2), "t": t})
    div, div_ytd, income = {}, {}, []
    for a in divs:
        sym, amt = a.get("symbol"), f(a.get("net_amount")) or 0
        d = a.get("date") or (a.get("transaction_time") or "")[:10]
        div[sym] = div.get(sym, 0) + amt
        if d.startswith(year):
            div_ytd[sym] = div_ytd.get(sym, 0) + amt
        income.append({"symbol": sym, "amount": amt, "date": d, "type": a.get("activity_type")})
    equity = f(acct.get("equity")) or 0
    rows = []
    for p in pos:
        sym, val = p.get("symbol"), f(p.get("market_value")) or 0
        rows.append({"symbol": sym, "qty": f(p.get("qty")), "available": f(p.get("qty_available")),
                     "avgPrice": f(p.get("avg_entry_price")), "cost": f(p.get("cost_basis")), "price": f(p.get("current_price")),
                     "value": val, "weight": round(val / equity * 100, 2) if equity else None,
                     "pl": f(p.get("unrealized_pl")), "plPct": (f(p.get("unrealized_plpc")) or 0) * 100,
                     "dayPl": f(p.get("unrealized_intraday_pl")), "dayPct": (f(p.get("change_today")) or 0) * 100,
                     "realized": round(real.get(sym, 0), 2), "dividends": round(div.get(sym, 0), 2)})
    rows.sort(key=lambda r: -(r["value"] or 0))
    cost = sum(r["cost"] or 0 for r in rows)
    unreal = sum(r["pl"] or 0 for r in rows)
    out = {"mode": mode, "asOf": int(time.time() * 1000), "positions": rows,
           "totals": {"equity": equity, "lastEquity": f(acct.get("last_equity")), "cash": f(acct.get("cash")),
                      "buyingPower": f(acct.get("buying_power")), "invested": sum(r["value"] or 0 for r in rows), "cost": cost,
                      "unrealized": unreal, "unrealizedPct": unreal / cost * 100 if cost else None,
                      "realized": round(sum(real.values()), 2), "realizedYtd": round(sum(real_ytd.values()), 2),
                      "dividends": round(sum(div.values()), 2), "dividendsYtd": round(sum(div_ytd.values()), 2)},
           "realizedBySymbol": {k: round(v, 2) for k, v in real.items()},
           "closed": closed[-50:][::-1], "income": income[-50:][::-1],
           "fills": len(fills), "partial": sorted(unmatched),
           # what the realized gains and dividends are built from, so the page can say so
           "history": {"since": history_start(fills, divs), "complete": fills_all and divs_all,
                       "fills": len(fills), "dividends": len(divs)}}
    _sum_cache[mode] = (time.time(), out)
    return out


PERIODS = {"1D": ("1D", "5Min"), "1M": ("1M", "1D"), "3M": ("3M", "1D"), "1Y": ("1A", "1D"), "ALL": ("all", "1D")}


def performance(period):
    per, tf = PERIODS.get(period, PERIODS["1M"])
    h = call("GET", "/v2/account/portfolio/history?period=%s&timeframe=%s%s" % (per, tf, "&extended_hours=true" if per == "1D" else "")) or {}
    pts = [(t * 1000, e) for t, e in zip(h.get("timestamp") or [], h.get("equity") or []) if e is not None]
    while pts and not pts[0][1]:                    # days before the account was funded
        pts.pop(0)
    pl, plp = h.get("profit_loss") or [], h.get("profit_loss_pct") or []
    return {"period": period if period in PERIODS else "1M", "points": pts, "base": f(h.get("base_value")),
            "pl": f(pl[-1]) if pl else None, "plPct": (f(plp[-1]) or 0) * 100 if plp else None}
