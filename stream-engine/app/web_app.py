"""Guess the Word in a browser on the site (mao-dao.com/guessword): rooms that members create, 2026-12-09.

The same machinery as the Telegram Mini App (app/tg_app.py): a room of the engine whose players send words over
a websocket (/web/ws) and whose game treats a word as a chat line. What differs is who opens the room and how
players sign in. Laravel owns the list of rooms (guessword_games: name, open / closed, language, level, round
length); the engine makes a room "web_<code>" when its first player comes. Its rounds run whether anyone is
there or not, and the first round in which nobody writes a single word closes the game for good (close_game).

Sign-in: the page asks Laravel for a ticket and sends it as the first frame:  {"ticket": "<payload>.<signature>"}
The payload is base64url(JSON {id, name, avatar, exp, room, title, lang, level, round_min}), the signature is
HMAC-SHA256(INTERNAL_SECRET, payload) in hex (App\\Games\\Guessword\\Services\\WebTicket). id is "u<account id>" for a
member and "wg<random>" for a guest. Everything after the first frame is the Mini App's protocol.
"""

import asyncio
import base64
import hashlib
import hmac
import json
import re
import time
import urllib.request

from . import config
from .games.base import Viewer
from .games.guess import game as gmod

ID_RE = re.compile(r"^(u\d{1,12}|wg[0-9a-z]{4,16})$")
CODE_RE = re.compile(r"^[a-z0-9]{8}$")
PREFIX = "web_"
LANGS = ("en", "ru", "fr", "es")
ROUND_MINS = (10, 20, 30)
SWEEP_SEC = 2                  # shorter than the break after a round (10 s)
CLOSE_RETRY_SEC = 30
CLOSED_CODE = 4410             # the websocket's close code of a closed game


def check_ticket(ticket, secret=None, now=None):
    """a ticket -> the payload dict, or None when the signature, the shape or the age is wrong"""
    secret = secret if secret is not None else config.INTERNAL_SECRET
    if not ticket or not secret or not isinstance(ticket, str) or ticket.count(".") != 1:
        return None
    payload, _, sig = ticket.partition(".")
    want = hmac.new(secret.encode(), payload.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(want, sig):
        return None
    try:
        data = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    except (ValueError, TypeError):
        return None
    if not isinstance(data, dict) or not ID_RE.match(str(data.get("id", ""))):
        return None
    if not CODE_RE.match(str(data.get("room", ""))):
        return None
    try:
        if float(data.get("exp", 0)) < (now or time.time()):
            return None
    except (ValueError, TypeError):
        return None
    return data


def viewer_of(data):
    """ticket payload -> the game's Viewer (ids "u<id>" / "wg<..>": never the same as a TikTok @id or "tg<id>")"""
    name = str(data.get("name") or "").strip()[:24] or "игрок"
    avatar = str(data.get("avatar") or "")
    return Viewer(str(data["id"]), name, avatar if avatar.startswith(("https://", "http://")) else "")


def room_options(data):
    """the room's settings from a ticket, clamped to what the game accepts"""
    lang = data.get("lang") if data.get("lang") in LANGS else "ru"
    try:
        level = int(data.get("level") or 2)
    except (ValueError, TypeError):
        level = 2
    level = level if level in (1, 2, 3) else 2
    if level == 3 and lang != "ru":
        level = 2                                          # the hard dictionary exists in Russian only
    try:
        round_min = int(data.get("round_min") or 10)
    except (ValueError, TypeError):
        round_min = 10
    return {"lang": lang, "level": level, "round_min": round_min if round_min in ROUND_MINS else 10}


def new_web_room(manager, code, data):
    """a room of the site's game: its own language, level and round length, short breaks, everyone may play"""
    opts = room_options(data)
    room = manager.upsert(PREFIX + code, {"tg_app": True, "lang": opts["lang"]})
    room.cfg["web_code"] = code
    room.cfg["web_title"] = str(data.get("title") or "")[:60]
    hub = room.ensure_hub()
    hub.set_active("guess")
    hub.set_options("guess", {"pause": 10, "round_min": opts["round_min"], "follow": 0, "level": opts["level"]})
    hub.save_session()
    manager.save()
    if not room.running:
        room.hub = None                                    # on disk; loaded when the first player comes
    print(f"[web-app] new room {room.id}: {room.cfg['web_title']!r} {opts}")
    return room


def web_rooms(manager):
    """code -> what the lobby shows: players now, the phase and the round"""
    out = {}
    for room in manager.rooms.values():
        code = room.cfg.get("web_code")
        if not code:
            continue
        app = room.tg_app if room.running else None
        g = app.game if app and app.hub else None
        out[code] = {"online": len(app.players) if app else 0, "running": bool(room.running),
                     "phase": g.phase if g else None, "round": g.round_id if g else None}
    return out


async def gate(manager, ws):
    """the page's first frame -> its room's session (a refused page gets {"type":"reject"} and a close code)"""

    async def refuse(reason, code):
        try:
            await ws.send_text(json.dumps({"type": "reject", "reason": reason}))
            await ws.close(code=code)
        except Exception:
            pass

    if not config.WEB_APP:
        return await refuse("no_room", 4404)
    try:
        first = json.loads(await asyncio.wait_for(ws.receive_text(), 15))
    except Exception:
        await ws.close(code=4400)
        return
    data = check_ticket(first.get("ticket") if isinstance(first, dict) else None)
    if not data:
        return await refuse("auth", 4401)
    rid = PREFIX + data["room"]
    room = manager.rooms.get(rid)
    if room is not None and room.cfg.get("web_closed"):
        return await refuse("closed", CLOSED_CODE)
    if room is None:
        if sum(1 for r in manager.rooms.values() if r.cfg.get("web_code")) >= config.WEB_APP_MAX_ROOMS:
            return await refuse("no_room", 4404)
        room = new_web_room(manager, data["room"], data)
    if not room.running:
        await manager.start(rid)
        print(f"[web-app] room {rid} up ({room.cfg.get('web_title')!r})")
    room.tg_app.title = room.cfg.get("web_title") or ""
    await room.tg_app.session(ws, None, False, viewer=viewer_of(data))


def empty_round(g):
    """the round is over and nobody wrote a single word in it"""
    return g.phase in (gmod.WINNER, gmod.REVEAL, gmod.FINISHED) and not any(p.guesses for p in g.players.values())


def tell_platform(code):
    """Laravel drops the game from its list -> done or not. Without PLATFORM_URL there is no one to tell."""
    if not config.PLATFORM_URL:
        return True
    url = f"{config.PLATFORM_URL}/internal/guessword/games/{code}/close"
    req = urllib.request.Request(url, data=b"", method="POST",
                                 headers={"X-Internal-Secret": config.INTERNAL_SECRET, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status == 200
    except Exception as e:
        print(f"[web-app] close {code}: {type(e).__name__}: {e}")
        return False


async def close_game(manager, rid, now):
    """the game is over for good: players are told, the room stops, Laravel deletes it, the engine forgets it
    (its data folder stays, like any room's). Laravel not answering -> asked again in CLOSE_RETRY_SEC."""
    room = manager.rooms[rid]
    if not room.cfg.get("web_closed"):
        room.cfg["web_closed"] = True
        for ws in list(room.tg_app.players) if room.tg_app else []:
            try:
                await ws.send_text(json.dumps({"type": "reject", "reason": "closed"}))
                await ws.close(code=CLOSED_CODE)
            except Exception:
                pass
        await manager.stop(rid)                            # also saves the web_closed mark
        room.hub = room.tg_app = None
        print(f"[web-app] room {rid} closed: a round without a single word")
    if await asyncio.to_thread(tell_platform, room.cfg["web_code"]):
        await manager.delete(rid)
    else:
        room.close_retry = now + CLOSE_RETRY_SEC


async def sweep_once(manager, now=None):
    """every site game: closed when its round ended without a word; its rounds run with nobody in it too"""
    now = now or time.time()
    for rid, room in list(manager.rooms.items()):
        if not room.cfg.get("web_code"):
            continue
        try:
            if room.cfg.get("web_closed"):
                if now >= getattr(room, "close_retry", 0):
                    await close_game(manager, rid, now)
            elif not room.running:
                await manager.start(rid)
            elif room.tg_app:
                g = room.tg_app.game
                if g.frozen is not None and g.frozen.get("idle"):
                    room.tg_app.wake(now)                  # paused when nobody was there (before 2026-12-10)
                elif empty_round(g):
                    await close_game(manager, rid, now)
        except Exception as e:
            print(f"[web-app] sweep {rid}: {type(e).__name__}: {e}")


async def sweeper(manager):
    while True:
        await asyncio.sleep(SWEEP_SEC)
        await sweep_once(manager)
