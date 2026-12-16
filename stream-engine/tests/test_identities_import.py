import json
import os
import tempfile
import unittest

from app.games.base import Viewer
from app.identities import Identities


class ImportTest(unittest.TestCase):
    def test_the_json_registry_moves_into_sqlite_once_and_stays_on_disk(self):
        d = tempfile.mkdtemp()
        path = os.path.join(d, "identities.json")
        old = {"uids": {"683": {"id": "krestik63119", "real": True}, "77": {"id": "Маша", "real": False}},
               "alias": {"krestik63119": "683", "krestik": "683", "маша": "77"},
               "renames": [[5, "Krestik", "krestik63119"]], "seq": 5}
        with open(path, "w", encoding="utf-8") as f:
            json.dump(old, f, ensure_ascii=False)
        ids = Identities(path)
        self.assertEqual(ids.lookup("@Krestik"), "krestik63119")
        self.assertEqual(ids.lookup("МАША"), "Маша")
        self.assertEqual((ids.seq, ids.renames), (5, [(5, "Krestik", "krestik63119")]))
        ids.resolve(Viewer("masha1", "Маша", uid="77"))
        ids.flush()
        again = Identities(path)                       # the database wins: the JSON is not read again
        self.assertEqual(again.lookup("маша"), "masha1")
        self.assertEqual(again.seq, 6)
        with open(path, encoding="utf-8") as f:
            self.assertEqual(json.load(f), old)


if __name__ == "__main__":
    unittest.main()
