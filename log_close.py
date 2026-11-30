#!/usr/bin/env python3
"""Log today's closing outlook read for every watchlist stock (run after 4 PM ET).

    python3 log_close.py

The running app does this by itself every ten minutes; this script is for days
when the app is not open. It never logs a stock twice for the same day.
"""
import server

server.log_close(verbose=True)
