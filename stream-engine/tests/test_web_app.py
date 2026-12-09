"""The site's browser game (app/web_app.py): the ticket Laravel signs and the viewer made from it."""

import base64
import hashlib
import hmac
import json
import time
import unittest

from app.web_app import check_ticket, viewer_of

SECRET = "s3cret"


def ticket(data, secret=SECRET):
    payload = base64.urlsafe_b64encode(json.dumps(data, ensure_ascii=False).encode()).decode().rstrip("=")
    return payload + "." + hmac.new(secret.encode(), payload.encode(), hashlib.sha256).hexdigest()


class TicketTest(unittest.TestCase):
    def test_good(self):
        d = check_ticket(ticket({"id": "u7", "name": "Анна", "avatar": "", "exp": time.time() + 60}), SECRET)
        self.assertEqual(d["id"], "u7")
        v = viewer_of(d)
        self.assertEqual((v.id, v.name, v.avatar), ("u7", "Анна", ""))

    def test_guest_and_avatar(self):
        d = check_ticket(ticket({"id": "wgab12cd", "name": "Гость 42", "avatar": "https://x/a.jpg",
                                 "exp": time.time() + 60}), SECRET)
        self.assertEqual(viewer_of(d).avatar, "https://x/a.jpg")

    def test_wrong_secret_expired_or_bad_id(self):
        good = {"id": "u7", "name": "A", "exp": time.time() + 60}
        self.assertIsNone(check_ticket(ticket(good, "other"), SECRET))
        self.assertIsNone(check_ticket(ticket(dict(good, exp=time.time() - 1)), SECRET))
        self.assertIsNone(check_ticket(ticket(dict(good, id="tg7")), SECRET))      # not another network's id
        self.assertIsNone(check_ticket(ticket(dict(good, id="u7; DROP")), SECRET))

    def test_tampered_or_garbage(self):
        t = ticket({"id": "u7", "name": "A", "exp": time.time() + 60})
        self.assertIsNone(check_ticket("x" + t, SECRET))
        for bad in ("", None, "abc", "a.b", "a.b.c"):
            self.assertIsNone(check_ticket(bad, SECRET))
        self.assertIsNone(check_ticket(t, ""))                                       # no secret = off


if __name__ == "__main__":
    unittest.main()
