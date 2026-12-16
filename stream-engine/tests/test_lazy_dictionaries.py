import os
import tempfile
import unittest
from unittest import mock

from app.games.guess.game import LazyIndexes


class LazyDictionariesTest(unittest.TestCase):
    def test_a_dictionary_is_loaded_only_when_asked_for(self):
        with tempfile.TemporaryDirectory() as d:
            for key in ("ru", "ru-hard"):
                os.mkdir(os.path.join(d, key))
                open(os.path.join(d, key, "vocab.txt"), "w").close()
            with mock.patch("app.games.guess.semantic.SemanticIndex") as index:
                sems = LazyIndexes(d)
                self.assertEqual((list(sems), len(sems), "ru-hard" in sems), (["ru", "ru-hard"], 2, True))
                index.assert_not_called()
                self.assertIs(sems["ru"], sems.get("ru"))
                index.assert_called_once_with(os.path.join(d, "ru"), "ru")
                self.assertIsNone(sems.get("fr"))


if __name__ == "__main__":
    unittest.main()
