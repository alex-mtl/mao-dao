import json
import unittest

from app.games.quiz.bank import shared


class SharedAnswersTest(unittest.TestCase):
    def test_the_same_answer_is_one_string(self):
        raw = json.dumps([{"id": 1, "correct": "Kyiv city", "wrong": ["Lviv city"]},
                          {"id": 2, "correct": "Lviv city", "wrong": ["Kyiv city"]}])
        a, b = json.loads(raw, object_hook=shared)
        self.assertIs(a["correct"], b["wrong"][0])
        self.assertEqual(b, {"id": 2, "correct": "Lviv city", "wrong": ["Kyiv city"]})


if __name__ == "__main__":
    unittest.main()
