"""Event journal of every game, for future commands (statistics, history...); nothing reads it yet.

One small item per event, pk EVLOG#<game>#<YYYY-MM-DD>#<time in ns>#<random>. Not a list per day: DynamoDB
charges an append by the size of the whole item, and a 30 KB day cost 30 write units an event - the table
ran out of capacity and the game's polls timed out (2026-12-23). Older days are still lists, field "events"."""

import os
import time

from . import store


def add(prefix, data):
    """a new small item under prefix; its key sorts by time"""
    store.put(f"{prefix}#{time.time_ns()}#{os.urandom(3).hex()}", data)


def log(game, kind, **data):
    try:
        day = time.strftime("%Y-%m-%d", time.gmtime())
        add(f"EVLOG#{game}#{day}", dict(data, type=kind, t=int(time.time())))
    except Exception as e:                              # the journal never breaks the bot
        print(f"event log error: {type(e).__name__}")
