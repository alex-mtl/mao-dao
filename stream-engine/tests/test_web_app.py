"""The site's browser game (app/web_app.py): the ticket Laravel signs, the viewer and the room made from it."""

import asyncio
import base64
import hashlib
import hmac
import json
import time
import unittest
from types import SimpleNamespace
from unittest import mock

from app import web_app
from app.web_app import check_ticket, room_options, viewer_of, web_rooms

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


class LobbyTest(unittest.TestCase):
    def test_web_rooms_lists_only_site_rooms(self):
        m = _Manager({"web_abcd1234": _Room({"web_code": "abcd1234"}, app=_App({1, 2})),
                      "gw1": _Room({}), "tgapp": _Room({"tg_code": "x"})})
        self.assertEqual(web_rooms(m), {"abcd1234": {"online": 2, "running": True, "phase": "playing", "round": 4}})


class _Socket:
    def __init__(self):
        self.sent, self.code = [], None

    async def send_text(self, text):
        self.sent.append(json.loads(text))

    async def close(self, code=None):
        self.code = code


def _game(phase="playing", guesses=0, frozen=None):
    players = {"u1": SimpleNamespace(guesses=guesses)} if guesses else {}
    return SimpleNamespace(phase=phase, round_id=4, frozen=frozen, players=players)


class _Closing(_Manager):
    def __init__(self, rooms):
        super().__init__(rooms)
        self.started, self.deleted = [], []

    async def start(self, rid):
        self.started.append(rid)

    async def delete(self, rid):
        self.deleted.append(rid)
        del self.rooms[rid]


def _room(game, players=(), cfg=None, running=True):
    app = SimpleNamespace(game=game, players={ws: None for ws in players}, woke=False)
    app.wake = lambda now=None: setattr(app, "woke", True)
    return _Room(cfg if cfg is not None else {"web_code": "aaaaaaaa"}, running=running, app=app)


class SweepTest(unittest.TestCase):
    def sweep(self, room, told=True):
        m = _Closing({"web_aaaaaaaa": room})
        with mock.patch.object(web_app, "tell_platform", return_value=told) as tell:
            asyncio.run(web_app.sweep_once(m, 1000))
        return m, tell

    def test_round_without_a_word_closes_the_game(self):
        ws = _Socket()
        m, tell = self.sweep(_room(_game("winner"), players=[ws]))
        self.assertEqual(m.deleted, ["web_aaaaaaaa"])
        tell.assert_called_once_with("aaaaaaaa")
        self.assertEqual((ws.sent, ws.code), ([{"type": "reject", "reason": "closed"}], 4410))

    def test_a_word_or_a_running_round_keeps_the_game(self):
        for game in (_game("winner", guesses=1), _game("playing")):
            m, tell = self.sweep(_room(game))
            self.assertEqual((m.deleted, m.stopped), ([], []))
            tell.assert_not_called()

    def test_platform_down_the_room_waits_closed(self):
        room = _room(_game("finished"))
        m, _ = self.sweep(room, told=False)
        self.assertEqual((m.stopped, m.deleted), (["web_aaaaaaaa"], []))
        self.assertTrue(room.cfg["web_closed"])

    def test_stopped_room_is_started_idle_pause_lifted(self):
        m, _ = self.sweep(_room(_game(), running=False))
        self.assertEqual(m.started, ["web_aaaaaaaa"])
        room = _room(_game(frozen={"idle": True}))
        self.sweep(room)
        self.assertTrue(room.tg_app.woke)

    def test_other_rooms_are_left_alone(self):
        m, _ = self.sweep(_room(_game("winner"), cfg={"tg_code": "x"}))
        self.assertEqual(m.deleted, [])


if __name__ == "__main__":
    unittest.main()
