"""Guess the Word in a browser on the site (mao-dao.com/guessword): rooms that members create, 2026-12-09.

The same machinery as the Telegram Mini App (app/tg_app.py): a room of the engine whose players send words over
a websocket (/web/ws) and whose game treats a word as a chat line. What differs is who opens the room and how
players sign in. Laravel owns the list of rooms (guessword_games: name, open / closed, language, level, round
length); the engine makes a room "web_<code>" when its first player comes and drops it from memory when nobody has
been in it for TG_APP_UNLOAD_SEC (its state stays on disk).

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

from . import config
from .games.base import Viewer

ID_RE = re.compile(r"^(u\d{1,12}|wg[0-9a-z]{4,16})$")
CODE_RE = re.compile(r"^[a-z0-9]{8}$")
PREFIX = "web_"
LANGS = ("en", "ru", "fr", "es")
ROUND_MINS = (10, 20, 30)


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
    if room is None:
        if sum(1 for r in manager.rooms.values() if r.cfg.get("web_code")) >= config.WEB_APP_MAX_ROOMS:
            return await refuse("no_room", 4404)
        room = new_web_room(manager, data["room"], data)
    if not room.running:
        await manager.start(rid)
        print(f"[web-app] room {rid} up ({room.cfg.get('web_title')!r})")
    room.tg_app.title = room.cfg.get("web_title") or ""
    await room.tg_app.session(ws, None, False, viewer=viewer_of(data))


async def reap_once(manager, now=None):
    """rooms nobody has been in for TG_APP_UNLOAD_SEC: paused first, then stopped and dropped from memory"""
    now = now or time.time()
    for rid, room in list(manager.rooms.items()):
        app = room.tg_app
        if not (room.cfg.get("web_code") and room.running and app) or app.players:
            continue
        if app.empty_since and now - app.empty_since >= config.TG_APP_UNLOAD_SEC:
            try:
                app.idle_check(max(now, app.empty_since + config.TG_APP_IDLE_SEC))
                await manager.stop(rid)
                room.hub = room.tg_app = None
                print(f"[web-app] room {rid} unloaded: nobody for {now - app.empty_since:.0f}s")
            except Exception as e:
                print(f"[web-app] unload {rid}: {type(e).__name__}: {e}")


async def reaper(manager):
    while True:
        await asyncio.sleep(30)
        await reap_once(manager)
