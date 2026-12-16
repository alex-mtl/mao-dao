import unittest
from types import SimpleNamespace as NS

from app.tiktok.client import team_level


def badge(scene, level):
    return NS(scene_type=NS(name=scene), privilege_log_extra=NS(level=level))


class TeamLevelTest(unittest.TestCase):
    def test_fans_badge_and_fans_club(self):
        self.assertEqual(team_level(NS()), 0)
        self.assertEqual(team_level(NS(badge_list=[badge("USER_GRADE", "30"), badge("FANS", "12")])), 12)
        self.assertEqual(team_level(NS(badge_list=[badge("FANS", "")], fans_club=NS(data=NS(level=7)))), 7)
        self.assertEqual(team_level(NS(badge_list=None, fans_club=None)), 0)


if __name__ == "__main__":
    unittest.main()
