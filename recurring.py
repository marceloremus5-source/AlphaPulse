"""Recurring buys: plans that remind you to buy a stock on a schedule. Used by server.py.

Pulse never places these orders by itself. On each scheduled trading day, from the 9:30 AM ET open, a plan's
buy is due: Pulse sends a reminder (through the same channels as alerts) and the Trade view fills in the order.
The order goes through the same review as any other and is placed only when you press Place. A due buy stays due
until you place or skip it, or until the plan's next date arrives. Plans live in recurring.json on this computer.
"""
import datetime as dt
import json
import os
import re
import threading
import time
import uuid
from decimal import ROUND_DOWN, Decimal, InvalidOperation

ROOT = os.path.dirname(os.path.abspath(__file__))
PATH = os.path.join(ROOT, "recurring.json")
SYM_RE = re.compile(r"^[A-Z][A-Z0-9.]{0,9}$")
EVERY = ("day", "week", "2weeks", "month")
DAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday")
MAX_PLANS = 20
OPEN = 9 * 60 + 30              # a buy comes due at the 9:30 AM ET open of its day
KEEP = 60                       # placed or skipped dates remembered per plan
_lock = threading.Lock()


class PlanError(Exception):
    def __init__(self, msg, status=400):
        super().__init__(msg)
        self.status = status


def load():
    try:
        with open(PATH, encoding="utf-8") as f:
            plans = json.load(f).get("plans")
    except Exception:
        return []
    return [p for p in plans if isinstance(p, dict) and p.get("id")] if isinstance(plans, list) else []


def save(plans):
    tmp = PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump({"plans": plans}, f, indent=1)
    os.replace(tmp, PATH)


def _day(s):
    return dt.date.fromisoformat(s)


def _nominal(plan, lo, hi):
    """The plan's calendar dates from about lo to hi, before any is moved off a market holiday."""
    start = _day(plan["start"])
    if plan["every"] == "month":
        out, y, m = [], lo.year, lo.month
        while (y, m) <= (hi.year, hi.month):
            d = dt.date(y, m, plan["monthday"])
            if d >= start:
                out.append(d)
            y, m = (y + 1, 1) if m == 12 else (y, m + 1)
        return out
    step = 7 if plan["every"] == "week" else 14
    d = start + dt.timedelta(days=(plan["weekday"] - start.weekday()) % 7)      # the first one on or after the start
    if d < lo:
        d += dt.timedelta(days=(lo - d).days // step * step)
    out = []
    while d <= hi:
        out.append(d)
        d += dt.timedelta(days=step)
    return out


def dates(plan, lo, hi, trading_day):
    """The plan's trading days from lo to hi. A date that falls on a market holiday moves to the next trading day."""
    if plan["every"] == "day":
        out, d = [], max(lo, _day(plan["start"]))
        while d <= hi:
            if trading_day(d):
                out.append(d)
            d += dt.timedelta(days=1)
        return out
    out = []
    for d in _nominal(plan, lo - dt.timedelta(days=10), hi):
        while not trading_day(d):
            d += dt.timedelta(days=1)
        if lo <= d <= hi and (not out or d > out[-1]):
            out.append(d)
    return out


def _from(plan):
    """Dates before this are never due: the start, or the day the plan was last resumed."""
    return max(_day(plan["start"]), _day(plan.get("from") or plan["start"]))


def _opened(now):
    return now.hour * 60 + now.minute >= OPEN


def due_date(plan, now, trading_day):
    """The date whose buy is due now, if any: the latest scheduled date up to today (today's only from the open)
    that has not been placed or skipped. `now` is the time in New York."""
    if plan.get("paused"):
        return None
    today = now.date()
    past = [d for d in dates(plan, max(_from(plan), today - dt.timedelta(days=45)), today, trading_day)
            if d < today or _opened(now)]
    if not past or past[-1].isoformat() in plan.get("done", {}):
        return None
    return past[-1]


def next_date(plan, now, trading_day):
    """The next date a buy comes due (today, if it is before the open)."""
    if plan.get("paused"):
        return None
    today = now.date()
    for d in dates(plan, max(_from(plan), today), today + dt.timedelta(days=70), trading_day):
        if d > today or (not _opened(now) and d.isoformat() not in plan.get("done", {})):
            return d
    return None


def _ordinal(n):
    return "%d%s" % (n, "th" if 10 <= n % 100 <= 20 else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th"))


def schedule_text(plan):
    e = plan["every"]
    if e == "day":
        return "Every trading day"
    if e == "week":
        return "Every " + DAYS[plan["weekday"]]
    if e == "2weeks":
        return "Every other " + DAYS[plan["weekday"]]
    return "Every month on the " + _ordinal(plan["monthday"])


def amount_text(plan):
    if plan["by"] == "dollars":
        return "$%s of %s" % (format(plan["amount"], ",.2f"), plan["sym"])
    q = plan["qty"]
    return "%s share%s of %s" % (format(Decimal(str(q)).normalize(), "f"), "" if q == 1 else "s", plan["sym"])


def _find(plans, pid):
    return next((p for p in plans if p.get("id") == pid), None)


def _trim(plan):
    done = plan.get("done", {})
    if len(done) > KEEP:
        plan["done"] = dict(sorted(done.items())[-KEEP:])


def _stamp():
    return time.strftime("%Y-%m-%dT%H:%M:%S%z")


def view(mode, now, trading_day):
    with _lock:
        plans = load()
    out = []
    for p in plans:
        due, nxt = due_date(p, now, trading_day), next_date(p, now, trading_day)
        hist = sorted(p.get("done", {}).items(), reverse=True)[:6]
        out.append({k: p.get(k) for k in ("id", "sym", "by", "amount", "qty", "every", "weekday", "monthday", "start", "paused")} |
                   {"mode": p.get("mode", "practice"), "schedule": schedule_text(p), "what": amount_text(p),
                    "due": due.isoformat() if due else None, "next": nxt.isoformat() if nxt else None,
                    "history": [dict(e, date=d) for d, e in hist]})
    return {"plans": out, "mode": mode, "max": MAX_PLANS, "today": now.date().isoformat()}


def _int(v, lo, hi, msg):
    try:
        n = int(v)
    except (TypeError, ValueError):
        raise PlanError(msg)
    if not lo <= n <= hi:
        raise PlanError(msg)
    return n


def act(raw, mode, max_value, now, trading_day):
    """Add, pause, resume, delete or skip. Returns the updated list."""
    a, today = raw.get("action"), now.date()
    with _lock:
        plans = load()
        if a == "add":
            if len(plans) >= MAX_PLANS:
                raise PlanError("You can keep up to %d recurring buys. Delete one to add another." % MAX_PLANS)
            sym = str(raw.get("symbol") or "").upper().strip()
            if not SYM_RE.match(sym):
                raise PlanError("That is not a valid US stock ticker.")
            plan = {"id": uuid.uuid4().hex[:12], "sym": sym, "by": raw.get("by"), "every": raw.get("every"),
                    "mode": mode, "created": _stamp(), "paused": False, "done": {}}
            if plan["by"] == "dollars":
                try:
                    amount = float(raw.get("amount"))
                except (TypeError, ValueError):
                    amount = 0
                if not amount >= 1:
                    raise PlanError("Enter a dollar amount of at least $1.")
                plan["amount"] = round(amount, 2)
                if plan["amount"] > max_value:
                    raise PlanError("$%s is above your limit of $%s per order (max_order_value in the keys file)."
                                    % (format(plan["amount"], ",.2f"), format(max_value, ",.2f")))
            elif plan["by"] == "shares":
                try:
                    q = Decimal(str(raw.get("qty")).strip()).quantize(Decimal("0.000000001"), rounding=ROUND_DOWN)
                except (InvalidOperation, ValueError, TypeError):
                    q = Decimal(0)
                if not (q.is_finite() and 0 < q <= 1_000_000):
                    raise PlanError("Enter the number of shares, more than 0.")
                plan["qty"] = int(q) if q == q.to_integral_value() else float(q)
            else:
                raise PlanError("Choose whether to buy a dollar amount or a number of shares.")
            if plan["every"] not in EVERY:
                raise PlanError("Choose how often to buy.")
            if plan["every"] in ("week", "2weeks"):
                plan["weekday"] = _int(raw.get("weekday"), 0, 4, "Choose a weekday, Monday to Friday.")
            if plan["every"] == "month":
                plan["monthday"] = _int(raw.get("monthday"), 1, 28, "Choose a day of the month from 1 to 28.")
            try:
                start = _day(str(raw.get("start") or today.isoformat()))
            except ValueError:
                raise PlanError("Enter a start date.")
            if start < today or start > today + dt.timedelta(days=366):
                raise PlanError("The start date must be today or within the next year.")
            plan["start"] = start.isoformat()
            plans.append(plan)
        elif a in ("pause", "resume", "delete", "skip"):
            p = _find(plans, raw.get("id"))
            if not p:
                raise PlanError("That recurring buy no longer exists.", 404)
            if a == "pause":
                p["paused"] = True
            elif a == "resume":
                p["paused"], p["from"] = False, today.isoformat()      # dates missed while paused do not come due
            elif a == "delete":
                plans.remove(p)
            else:
                d = due_date(p, now, trading_day)
                if not d or d.isoformat() != raw.get("date"):
                    raise PlanError("That buy is not due now.", 409)
                p.setdefault("done", {})[d.isoformat()] = {"status": "skipped", "t": _stamp()}
                _trim(p)
        else:
            raise PlanError("Unknown action.")
        save(plans)
    return view(mode, now, trading_day)


def check_due(ref, raw, mode, now, trading_day):
    """For an order review started from a due buy ("plan id:date"): the link to record when it is placed, or None
    when the order is no longer the plan's (a different stock, or a sale). Refuses a buy that is not due now, or one
    set up for the other account (practice or real money)."""
    m = re.match(r"^([0-9a-f]{12}):(\d{4}-\d\d-\d\d)$", str(ref or ""))
    if not m:
        raise PlanError("Unknown recurring buy.")
    with _lock:
        p = _find(load(), m.group(1))
    if not p:
        raise PlanError("That recurring buy no longer exists.", 404)
    if p.get("mode", "practice") != mode:
        raise PlanError("This recurring buy is set up for your %s account. Switch to it to place this order."
                        % ("real-money" if p.get("mode") == "live" else "practice"), 409)
    d = due_date(p, now, trading_day)
    if not d or d.isoformat() != m.group(2):
        raise PlanError("This recurring buy is not due now. Its list has been refreshed.", 409)
    if raw.get("side") != "buy" or str(raw.get("symbol") or "").upper().strip() != p["sym"]:
        return None
    return {"plan": p["id"], "date": d.isoformat(), "what": amount_text(p)}


def mark_placed(tag, order):
    with _lock:
        plans = load()
        p = _find(plans, (tag or {}).get("plan"))
        if not p:
            return
        p.setdefault("done", {})[tag["date"]] = {"status": "placed", "order": (order or {}).get("id"), "t": _stamp()}
        _trim(p)
        save(plans)


def reminders(now, trading_day):
    """Buys that have come due and have not been announced yet, as (plan, date); each is announced once."""
    out = []
    with _lock:
        plans = load()
        for p in plans:
            d = due_date(p, now, trading_day)
            if d and p.get("told") != d.isoformat():
                p["told"] = d.isoformat()
                out.append((dict(p), d))
        if out:
            save(plans)
    return out
