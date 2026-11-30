"""User accounts for the public version of Pulse (PULSE_PUBLIC=1).

Sign-up requires an email, a password and a date of birth showing the person is 18 or older
(self-declared; a real ID check is a later step). Passwords are stored only as salted PBKDF2
hashes; sessions are random tokens of which only a hash is stored. Each user's watchlist,
settings, paper account and tutorial progress are kept in the database, so they follow the
person to any device. Standard library only (sqlite3, hashlib, smtplib).
"""
import datetime as dt
import hashlib
import hmac
import json
import os
import re
import secrets
import smtplib
import sqlite3
import threading
import time
from email.message import EmailMessage

ROOT = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get("PULSE_DB") or os.path.join(ROOT, "pulse.db")
ORIGIN = (os.environ.get("PULSE_ORIGIN") or "http://localhost:8780").rstrip("/")
OUTBOX = os.path.join(os.path.dirname(DB_PATH), "outbox")       # emails land here when no mail server is set up
SESSION_DAYS = 30
PBKDF2_ROUNDS = 600_000
EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}$")
MIN_AGE = 18
# Data the page keeps per user (the same names it uses in browser storage); anything else is ignored.
SYNC_KEYS = {"ap.paper", "ap.settings", "ap.guideDone", "ap.guideSeen", "ap.ov", "ap.range", "ap.mode", "ap.vol",
             "ap.rsiP", "ap.macdP", "ap.view", "ap.collapsed", "ap.sym", "ap.ext",
             "ap.iv", "ap.vp", "ap.draw", "ap.multi"}
MAX_VALUE = 300_000                 # bytes per stored value
MAX_TOTAL = 1_500_000               # bytes per user

_lock = threading.Lock()
_rl = threading.Lock()          # rate-limit records have their own lock, so they can be updated inside account work
_fails = {}                         # rate limiting: key -> [timestamps]


class AuthError(Exception):
    def __init__(self, msg, status=400):
        super().__init__(msg)
        self.status = status


def db():
    c = sqlite3.connect(DB_PATH, timeout=10)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA foreign_keys = ON")
    return c


def init():
    with _lock, db() as c:
        c.executescript("""
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, pw TEXT NOT NULL, dob TEXT NOT NULL,
            age_method TEXT NOT NULL DEFAULT 'self-declared', verified INTEGER NOT NULL DEFAULT 0,
            created TEXT NOT NULL, agreed_terms TEXT NOT NULL, last_login TEXT);
        CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            created REAL NOT NULL, expires REAL NOT NULL, agent TEXT);
        CREATE TABLE IF NOT EXISTS tokens (
            token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            kind TEXT NOT NULL, expires REAL NOT NULL, used INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS user_data (
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL,
            value TEXT NOT NULL, updated REAL NOT NULL, PRIMARY KEY (user_id, key));
        """)


def now_iso():
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def sha(t):
    return hashlib.sha256(t.encode()).hexdigest()


def hash_pw(pw):
    salt = secrets.token_hex(16)
    h = hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), PBKDF2_ROUNDS).hex()
    return "pbkdf2_sha256$%d$%s$%s" % (PBKDF2_ROUNDS, salt, h)


def check_pw(pw, stored):
    try:
        _, rounds, salt, h = stored.split("$")
        got = hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), int(rounds)).hex()
        return hmac.compare_digest(got, h)
    except Exception:
        return False


def limited(key, limit, window):
    """True when `key` has failed `limit` times within `window` seconds."""
    t = time.time()
    with _rl:
        hits = [x for x in _fails.get(key, []) if t - x < window]
        _fails[key] = hits
        return len(hits) >= limit


def note_fail(key):
    with _rl:
        _fails.setdefault(key, []).append(time.time())


def clean_email(e):
    e = (e or "").strip().lower()
    if not EMAIL_RE.match(e) or len(e) > 254:
        raise AuthError("Enter a valid email address.")
    return e


def check_password(pw, email=""):
    if not isinstance(pw, str) or len(pw) < 10:
        raise AuthError("Use a password of at least 10 characters.")
    if len(pw) > 200:
        raise AuthError("That password is too long.")
    if len(set(pw)) < 4 or pw.lower() in (email.lower(), email.split("@")[0].lower()):
        raise AuthError("That password is too easy to guess. Mix words, numbers and symbols.")
    return pw


def age_on(dob, today):
    return today.year - dob.year - ((today.month, today.day) < (dob.month, dob.day))


def check_dob(s):
    try:
        d = dt.date.fromisoformat(str(s))
    except ValueError:
        raise AuthError("Enter your date of birth.")
    today = dt.datetime.now(dt.timezone.utc).date()
    a = age_on(d, today)
    if d > today or a > 120:
        raise AuthError("Enter your real date of birth.")
    if a < MIN_AGE:
        raise AuthError("You must be 18 or older to use Pulse.", 403)
    return d.isoformat()


# ------------------------------------------------------------------ email

def send_mail(to, subject, text):
    """Send through the SMTP server in the environment; without one, save the message to the outbox folder."""
    msg = EmailMessage()
    msg["From"] = os.environ.get("MAIL_FROM") or "Pulse <no-reply@localhost>"
    msg["To"], msg["Subject"] = to, subject
    msg.set_content(text, cte="7bit")          # plain text, so links are never re-encoded
    host = os.environ.get("SMTP_HOST")
    if host:
        with smtplib.SMTP(host, int(os.environ.get("SMTP_PORT") or 587), timeout=20) as s:
            s.starttls()
            if os.environ.get("SMTP_USER"):
                s.login(os.environ["SMTP_USER"], os.environ.get("SMTP_PASS", ""))
            s.send_message(msg)
        return
    os.makedirs(OUTBOX, exist_ok=True)
    name = "%s-%s.eml" % (time.strftime("%Y%m%d-%H%M%S"), secrets.token_hex(3))
    with open(os.path.join(OUTBOX, name), "w", encoding="utf-8") as f:
        f.write(msg.as_string())


def new_token(c, uid, kind, hours):
    t = secrets.token_urlsafe(32)
    c.execute("INSERT INTO tokens (token_hash, user_id, kind, expires) VALUES (?,?,?,?)", (sha(t), uid, kind, time.time() + hours * 3600))
    return t


def send_verify(c, uid, email):
    t = new_token(c, uid, "verify", 72)
    send_mail(email, "Confirm your email for Pulse",
              "Welcome to Pulse.\n\nConfirm your email address by opening this link within 3 days:\n%s/verify?token=%s\n\n"
              "If you did not sign up, ignore this message." % (ORIGIN, t))


# ------------------------------------------------------------------ accounts and sessions

def public_user(r):
    return {"id": r["id"], "email": r["email"], "verified": bool(r["verified"]), "created": r["created"],
            "ageMethod": r["age_method"]}


def start_session(c, uid, agent):
    t = secrets.token_urlsafe(32)
    c.execute("INSERT INTO sessions VALUES (?,?,?,?,?)", (sha(t), uid, time.time(), time.time() + SESSION_DAYS * 86400, (agent or "")[:200]))
    c.execute("UPDATE users SET last_login = ? WHERE id = ?", (now_iso(), uid))
    return t


def signup(raw, ip, agent):
    if limited("signup:" + ip, 5, 3600):
        raise AuthError("Too many sign-ups from this network. Try again in an hour.", 429)
    email = clean_email(raw.get("email"))
    pw = check_password(raw.get("password"), email)
    dob = check_dob(raw.get("dob"))
    if raw.get("agree") is not True:
        raise AuthError("Please confirm you are 18 or older and agree to the Terms and Privacy Policy.")
    with _lock, db() as c:
        if c.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone():
            raise AuthError("An account with that email already exists. Log in, or reset your password.", 409)
        cur = c.execute("INSERT INTO users (email, pw, dob, created, agreed_terms) VALUES (?,?,?,?,?)",
                        (email, hash_pw(pw), dob, now_iso(), now_iso()))
        uid = cur.lastrowid
        token = start_session(c, uid, agent)
        try:
            send_verify(c, uid, email)
        except Exception:
            pass
        user = public_user(c.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone())
    note_fail("signup:" + ip)                         # counts sign-ups per network, successful or not
    return token, user


def login(raw, ip, agent):
    email = (raw.get("email") or "").strip().lower()
    if limited("login-ip:" + ip, 20, 900) or limited("login:" + email, 6, 900):
        raise AuthError("Too many attempts. Wait 15 minutes and try again, or reset your password.", 429)
    with _lock, db() as c:
        r = c.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
        if not r or not check_pw(str(raw.get("password") or ""), r["pw"]):
            note_fail("login-ip:" + ip)
            note_fail("login:" + email)
            raise AuthError("That email and password do not match.", 401)
        token = start_session(c, r["id"], agent)
        return token, public_user(r)


def user_for(token):
    if not token:
        return None
    with db() as c:
        r = c.execute("SELECT u.*, s.expires FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?", (sha(token),)).fetchone()
        if not r:
            return None
        if r["expires"] < time.time():
            c.execute("DELETE FROM sessions WHERE token_hash = ?", (sha(token),))
            return None
        if r["expires"] - time.time() < (SESSION_DAYS - 1) * 86400:     # keep active people signed in
            c.execute("UPDATE sessions SET expires = ? WHERE token_hash = ?", (time.time() + SESSION_DAYS * 86400, sha(token)))
        return public_user(r)


def logout(token, everywhere=False, uid=None):
    with _lock, db() as c:
        if everywhere and uid:
            c.execute("DELETE FROM sessions WHERE user_id = ?", (uid,))
        else:
            c.execute("DELETE FROM sessions WHERE token_hash = ?", (sha(token or ""),))
    return {"ok": True}


def forgot(raw, ip):
    """Always answers the same way, so it cannot be used to find out who has an account."""
    if limited("forgot:" + ip, 5, 3600):
        raise AuthError("Too many requests. Try again in an hour.", 429)
    note_fail("forgot:" + ip)
    email = (raw.get("email") or "").strip().lower()
    with _lock, db() as c:
        r = c.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
        if r:
            t = new_token(c, r["id"], "reset", 1)
            try:
                send_mail(email, "Reset your Pulse password",
                          "Someone asked to reset the password for this Pulse account.\n\nTo choose a new password, open this link within 1 hour:\n"
                          "%s/?reset=%s\n\nIf it was not you, ignore this message; your password has not changed." % (ORIGIN, t))
            except Exception:
                pass
    return {"ok": True, "message": "If an account uses that email, a reset link is on its way. It works for one hour."}


def use_token(c, token, kind):
    r = c.execute("SELECT * FROM tokens WHERE token_hash = ? AND kind = ?", (sha(token or ""), kind)).fetchone()
    if not r or r["used"] or r["expires"] < time.time():
        return None
    c.execute("UPDATE tokens SET used = 1 WHERE token_hash = ?", (r["token_hash"],))
    return r["user_id"]


def reset(raw, agent):
    with _lock, db() as c:
        uid = use_token(c, str(raw.get("token") or ""), "reset")
        if not uid:
            raise AuthError("This reset link has expired or was already used. Ask for a new one.", 410)
        email = c.execute("SELECT email FROM users WHERE id = ?", (uid,)).fetchone()["email"]
        pw = check_password(raw.get("password"), email)
        c.execute("UPDATE users SET pw = ? WHERE id = ?", (hash_pw(pw), uid))
        c.execute("DELETE FROM sessions WHERE user_id = ?", (uid,))          # sign out every old session
        token = start_session(c, uid, agent)
        return token, public_user(c.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone())


def verify(token):
    with _lock, db() as c:
        uid = use_token(c, token, "verify")
        if uid:
            c.execute("UPDATE users SET verified = 1 WHERE id = ?", (uid,))
        return bool(uid)


def resend_verify(user):
    with _lock, db() as c:
        send_verify(c, user["id"], user["email"])
    return {"ok": True}


def change_password(user, raw, token):
    with _lock, db() as c:
        r = c.execute("SELECT pw FROM users WHERE id = ?", (user["id"],)).fetchone()
        if not check_pw(str(raw.get("current") or ""), r["pw"]):
            raise AuthError("Your current password is not right.", 401)
        pw = check_password(raw.get("password"), user["email"])
        c.execute("UPDATE users SET pw = ? WHERE id = ?", (hash_pw(pw), user["id"]))
        c.execute("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?", (user["id"], sha(token)))
    return {"ok": True}


def delete_account(user, raw):
    with _lock, db() as c:
        r = c.execute("SELECT pw FROM users WHERE id = ?", (user["id"],)).fetchone()
        if not check_pw(str(raw.get("password") or ""), r["pw"]):
            raise AuthError("Your password is not right.", 401)
        if str(raw.get("confirm") or "").strip().upper() != "DELETE":
            raise AuthError("Type DELETE to confirm.")
        c.execute("DELETE FROM users WHERE id = ?", (user["id"],))           # sessions, tokens and data go with it
    return {"ok": True}


# ------------------------------------------------------------------ per-user data

def get_data(uid):
    with db() as c:
        return {r["key"]: r["value"] for r in c.execute("SELECT key, value FROM user_data WHERE user_id = ?", (uid,))}


def put_data(uid, raw):
    """raw maps keys to JSON text (as the page stores them), or to None to remove a key."""
    if not isinstance(raw, dict):
        raise AuthError("Bad data.")
    with _lock, db() as c:
        for k, v in raw.items():
            if k not in SYNC_KEYS and k != "state":
                continue
            if v is None:
                c.execute("DELETE FROM user_data WHERE user_id = ? AND key = ?", (uid, k))
                continue
            if not isinstance(v, str) or len(v) > MAX_VALUE:
                raise AuthError("That data is too large to save.", 413)
            json.loads(v)                                              # must be valid JSON
            c.execute("INSERT INTO user_data VALUES (?,?,?,?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated = excluded.updated",
                      (uid, k, v, time.time()))
        total = c.execute("SELECT COALESCE(SUM(LENGTH(value)), 0) FROM user_data WHERE user_id = ?", (uid,)).fetchone()[0]
        if total > MAX_TOTAL:
            raise AuthError("Your saved data has reached its size limit.", 413)
    return {"ok": True}


def get_state(uid):
    with db() as c:
        r = c.execute("SELECT value FROM user_data WHERE user_id = ? AND key = 'state'", (uid,)).fetchone()
    return json.loads(r["value"]) if r else {}


def put_state(uid, state):
    put_data(uid, {"state": json.dumps(state, separators=(",", ":"))})


def export(uid):
    with db() as c:
        u = c.execute("SELECT email, dob, age_method, verified, created, agreed_terms, last_login FROM users WHERE id = ?", (uid,)).fetchone()
        data = {r["key"]: json.loads(r["value"]) for r in c.execute("SELECT key, value FROM user_data WHERE user_id = ?", (uid,))}
    return {"app": "Pulse", "kind": "account-export", "exported": now_iso(), "account": dict(u), "data": data}
