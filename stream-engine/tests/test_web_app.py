"""The site's browser game (app/web_app.py): the ticket Laravel signs, the viewer and the room made from it."""

import asyncio
import base64
import hashlib
import hmac
import json
import time
import unittest

from app import web_app
from app.web_app import check_ticket, reap_once, room_options, viewer_of, web_rooms

SECRET = "s3cret"


def ticket(data, secret=SECRET):
    payload = base64.urlsafe_b64encode(json.dumps(data, ensure_ascii=False).encode()).decode().rstrip("=")
    return payload + "." + hmac.new(secret.encode(), payload.encode(), hashlib.sha256).hexdigest()


def good(**kw):
    return dict({"id": "u7", "name": "Анна", "avatar": "", "room": "abcd1234", "exp": time.time() + 60}, **kw)


class TicketTest(unittest.TestCase):
    def test_good(self):
        d = check_ticket(ticket(good()), SECRET)
        self.assertEqual((d["id"], d["room"]), ("u7", "abcd1234"))
        v = viewer_of(d)
        self.assertEqual((v.id, v.name, v.avatar), ("u7", "Анна", ""))

    def test_guest_and_avatar(self):
        d = check_ticket(ticket(good(id="wgab12cd", name="Guest 42", avatar="https://x/a.jpg")), SECRET)
        self.assertEqual(viewer_of(d).avatar, "https://x/a.jpg")

    def test_wrong_secret_expired_bad_id_or_room(self):
        self.assertIsNone(check_ticket(ticket(good(), "other"), SECRET))
        self.assertIsNone(check_ticket(ticket(good(exp=time.time() - 1)), SECRET))
        self.assertIsNone(check_ticket(ticket(good(id="tg7")), SECRET))               # not another network's id
        self.assertIsNone(check_ticket(ticket(good(id="u7; DROP")), SECRET))
        for room in ("", "ABCD1234", "abc", "../../x", "abcd12345"):                  # a room is 8 of [a-z0-9]
            self.assertIsNone(check_ticket(ticket(good(room=room)), SECRET))

    def test_tampered_or_garbage(self):
        t = ticket(good())
        self.assertIsNone(check_ticket("x" + t, SECRET))
        for bad in ("", None, "abc", "a.b", "a.b.c"):
            self.assertIsNone(check_ticket(bad, SECRET))
        self.assertIsNone(check_ticket(t, ""))                                          # no secret = off


class RoomOptionsTest(unittest.TestCase):
    def test_clamped(self):
        self.assertEqual(room_options({"lang": "fr", "level": 1, "round_min": 30}), {"lang": "fr", "level": 1, "round_min": 30})
        self.assertEqual(room_options({}), {"lang": "ru", "level": 2, "round_min": 10})
        self.assertEqual(room_options({"lang": "xx", "level": 9, "round_min": 7}), {"lang": "ru", "level": 2, "round_min": 10})
        self.assertEqual(room_options({"lang": "en", "level": 3})["level"], 2)          # hard = Russian only
        self.assertEqual(room_options({"lang": "ru", "level": 3})["level"], 3)


class _Room:
    def __init__(self, cfg, running=True, app=None):
        self.cfg, self.running, self.tg_app, self.hub = cfg, running, app, object()


class _App:
    def __init__(self, players, empty_since=None):
        self.players, self.empty_since, self.hub = players, empty_since, object()
        self.game = type("G", (), {"phase": "playing", "round_id": 4})()

    def idle_check(self, now=None):
        self.checked = now


class _Manager:
    def __init__(self, rooms):
        self.rooms, self.stopped = rooms, []

    async def stop(self, rid):
        self.stopped.append(rid)


class LobbyAndReaperTest(unittest.TestCase):
    def test_web_rooms_lists_only_site_rooms(self):
        m = _Manager({"web_abcd1234": _Room({"web_code": "abcd1234"}, app=_App({1, 2})),
                      "gw1": _Room({}), "tgapp": _Room({"tg_code": "x"})})
        self.assertEqual(web_rooms(m), {"abcd1234": {"online": 2, "running": True, "phase": "playing", "round": 4}})

    def test_idle_room_is_unloaded_busy_one_stays(self):
        now = time.time()
        idle = _Room({"web_code": "aaaaaaaa"}, app=_App(set(), empty_since=now - 10_000))
        busy = _Room({"web_code": "bbbbbbbb"}, app=_App({1}, empty_since=None))
        fresh = _Room({"web_code": "cccccccc"}, app=_App(set(), empty_since=now - 5))
        other = _Room({"tg_code": "x"}, app=_App(set(), empty_since=now - 10_000))
        m = _Manager({"web_aaaaaaaa": idle, "web_bbbbbbbb": busy, "web_cccccccc": fresh, "tgg_x": other})
        asyncio.run(reap_once(m, now))
        self.assertEqual(m.stopped, ["web_aaaaaaaa"])
        self.assertIsNone(idle.tg_app)


if __name__ == "__main__":
    unittest.main()
