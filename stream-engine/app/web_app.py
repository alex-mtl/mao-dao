"""Guess the Word played in a browser on the site (mao-dao.com/guessword), 2026-12-09.

The same machinery as the Telegram Mini App (app/tg_app.py): one room of the engine (WEB_APP_ROOM) whose
players send words over a websocket (/web/ws) and whose game treats a word as a chat line. Only the sign-in
differs: the page asks Laravel for a ticket (signed with INTERNAL_SECRET) and sends it as the first frame:
  client -> {"ticket": "<payload>.<signature>"}
The payload is base64url(JSON {id, name, avatar, exp}); id is "u<account id>" for a member and "wg<random>" for
a guest; the signature is HMAC-SHA256(INTERNAL_SECRET, payload) in hex. App\Games\Guessword\Services\WebTicket
makes it. Everything after the first frame is the Mini App's protocol (hello / state / mine / guess / reject).
"""

import base64
import hashlib
import hmac
import json
import re
import time

from . import config
from .games.base import Viewer

ID_RE = re.compile(r"^(u\d{1,12}|wg[0-9a-z]{4,16})$")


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
    return Viewer(str(data["id"]), name, avatar if avatar.startswith("https://") or avatar.startswith("http://") else "")


async def gate(manager, ws):
    """the page's first frame -> the web room's session (a refused page gets {"type":"reject"} and a close code)"""
    import asyncio

    async def refuse(reason, code):
        try:
            await ws.send_text(json.dumps({"type": "reject", "reason": reason}))
            await ws.close(code=code)
        except Exception:
            pass

    try:
        first = json.loads(await asyncio.wait_for(ws.receive_text(), 15))
    except Exception:
        await ws.close(code=4400)
        return
    data = check_ticket(first.get("ticket") if isinstance(first, dict) else None)
    if not data:
        return await refuse("auth", 4401)
    room = manager.rooms.get(config.WEB_APP_ROOM) if config.WEB_APP_ROOM else None
    if room is None:
        return await refuse("no_room", 4404)
    if not room.running:
        await manager.start(room.id)
        print(f"[web-app] room {room.id} up")
    viewer = viewer_of(data)
    await room.tg_app.session(ws, None, False, viewer=viewer)
