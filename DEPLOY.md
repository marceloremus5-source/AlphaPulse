# Putting the Pulse website online

Pulse runs in two modes from the same files:

- **Personal app** (what runs on your Mac at http://localhost:8765): one user, Mac and phone alerts, the brokerage section.
- **Website** (`PULSE_PUBLIC=1`): anyone can sign up (18+), each person has their own watchlist, settings, paper account and tutorial progress. The brokerage section, Mac/phone alerts and the shared snapshot are switched off.

## Try the website on this Mac first

In Terminal, from this folder:

```
PULSE_PUBLIC=1 PORT=8780 PULSE_ORIGIN=http://localhost:8780 python3 server.py
```

Then open http://localhost:8780 in Safari. Accounts are stored in `pulse.db` in this folder. Account emails (confirm address, password reset) are saved as files in `outbox/` until you set up an email service.

## Before you launch to the public

1. **Legal pages.** `legal.html` holds draft Terms, Privacy Policy and an investment disclaimer. Fill in the bracketed details and have a lawyer review them.
2. **Market data licence.** Pulse reads free public feeds (CNBC, Nasdaq, Google News and others). Their terms generally do not allow redistribution to the public. Before opening Pulse to other people, switch to a licensed data provider (for example Alpaca Market Data, Polygon.io or Intrinio). This is phase 2.
3. **Email.** Sign up with an email service (for example Postmark, Mailgun, Amazon SES or Resend) and set the SMTP settings below, so reset and confirmation emails are actually sent.

## Hosting (about 15 minutes once you have accounts)

Any host that runs a Docker container with a persistent disk works. Example with **Render**:

1. Put this folder in a private GitHub repository (the `.dockerignore` keeps your personal files, including `broker_keys.json`, out of the build; double-check before pushing that `broker_keys.json` is not committed: add it to `.gitignore`).
2. On render.com: New → Web Service → connect the repository → it detects the Dockerfile.
3. Add a **persistent disk** mounted at `/data` (1 GB is plenty to start). Without it, accounts are lost on every deploy.
4. Set environment variables:

| Variable | Value |
| --- | --- |
| `PULSE_ORIGIN` | your site's address, e.g. `https://pulse-app.com` (must match exactly, with https) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | from your email service |
| `MAIL_FROM` | e.g. `Pulse <no-reply@pulse-app.com>` |

5. Add your domain in Render's settings and point your domain's DNS at it. Render provides the HTTPS certificate. When `PULSE_ORIGIN` starts with `https://`, Pulse marks its sign-in cookie Secure and turns on HSTS.

Fly.io, Railway and DigitalOcean App Platform work the same way: Docker image, a volume at `/data`, the same variables.

## What is built in

- Sign-up with email, password (at least 10 characters) and date of birth; under-18s are refused. Age is self-declared; a real ID check (Stripe Identity, Persona) can be added later.
- Passwords stored as salted PBKDF2-SHA256 hashes (600,000 rounds). Sessions are random tokens; only their hashes are stored. Cookies are HttpOnly and SameSite=Lax.
- Every POST must come from the site's own origin. Pages cannot be framed by other sites.
- Limits on sign-ups per network, login attempts per email and per network, and reset requests.
- Email confirmation link, password reset (one-hour link, signs out other devices), change password, sign out everywhere, download my data, delete account.
