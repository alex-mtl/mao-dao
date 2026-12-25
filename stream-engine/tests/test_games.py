"""Run inside the image (needs the built assets):
    docker run --rm -v "$PWD/tests:/app/tests" election-game python -m unittest discover -s tests -v
"""

import os
import tempfile
import time
import unittest

import numpy as np

from app import config
from app.games.base import Viewer
from app.games.battle.game import BattleGame
from app.games.guess import game as guess_mod
from app.games.guess.game import GuessGame
from app.storage import JsonStore

config.COUNTDOWN_SEC = 0


def v(name):
    return Viewer(name.lower(), name, "")


class GuessTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp()

    def make(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp(dir=self.tmp)))
        self.assertIsNone(g.error, g.error)
        g.tick(time.time())                       # IDLE -> COUNTDOWN
        g.tick(time.time() + 0.01)                # -> PLAYING
        self.assertEqual(g.phase, guess_mod.PLAYING)
        return g

    def rank_of(self, g, word):
        return int(g.rank[g.sem.index[word]])

    def test_semantic_ordering(self):
        g = self.make()
        g.secret = "ocean"
        g.rank, g.order = g.sem.ranking("ocean")
        self.assertEqual(self.rank_of(g, "ocean"), 1)
        near = max(self.rank_of(g, w) for w in ("sea", "water", "wave"))
        far = min(self.rank_of(g, w) for w in ("computer", "banana"))
        self.assertLess(near, far)

    def test_normalize(self):
        g = self.make()
        n = g.sem.normalize
        self.assertEqual(n("  Water! ")[0], "water")
        self.assertEqual(n("the ocean")[0], "ocean")
        self.assertEqual(n("oceans")[0], "ocean")              # plural -> lemma
        self.assertEqual(n("hello there friend"), (None, None))   # chat, not a guess
        self.assertEqual(n("<script>"), ("script", "script"))    # harmless, just a word
        self.assertEqual(n("qwzxv")[0], None)                   # unknown word
        self.assertEqual(n("abc123"), (None, None))

    def test_no_pause_but_no_duplicates(self):
        g = self.make()
        a = v("Alex")
        g.on_comment(a, "water")
        g.on_comment(a, "fire")                                 # right away: counts too (no pause)
        self.assertEqual(g.players["alex"].guesses, 4)          # leading now: "fire" comes with its 2 neighbours
        g.on_comment(a, "water")                                # the same word again -> ignored
        self.assertEqual(g.players["alex"].guesses, 4)
        g.on_comment(v("Mike"), "fire")                         # others not blocked
        self.assertEqual(g.players["mike"].guesses, 1)

    def test_exact_guess_wins_once(self):
        g = self.make()
        g.on_comment(v("Alex"), g.secret)
        self.assertEqual(g.phase, guess_mod.WINNER)
        self.assertEqual(g.winner["name"], "Alex")
        g.on_comment(v("Mike"), g.secret)                       # late exact: podium only
        self.assertEqual(g.winner["name"], "Alex")
        self.assertEqual([p["name"] for p in g.podium][:2], ["Alex", "Mike"])
        g.phase_until = g.ends_at + 100
        g.tick(g.ends_at + 1)                                   # timeout after win: no change
        self.assertEqual(g.phase, guess_mod.WINNER)
        self.assertEqual(g.winner["name"], "Alex")

    def test_timeout_has_no_winner(self):
        g = self.make()
        far, near = g.sem.words[int(g.order[3000])], g.sem.words[int(g.order[5])]
        g.on_comment(v("Alex"), far)
        g.on_comment(v("Mike"), near)
        g.tick(g.ends_at + 0.1)
        self.assertEqual(g.phase, guess_mod.WINNER)
        self.assertIsNone(g.winner)                             # nobody found it: nobody wins
        self.assertEqual([p["name"] for p in g.podium][:2], ["Mike", "Alex"])   # the closest still listed
        self.assertFalse(any(s["wins"] for s in g.stats.players.values()))     # the day's wins don't change
        self.assertEqual(g.snapshot()["secretWord"], g.secret.upper())         # a random word is revealed
        g.on_comment(v("Sarah"), g.secret)                      # after timeout: no new winner
        self.assertIsNone(g.winner)

    def test_guess_sent_before_round_is_ignored(self):
        g = self.make()
        g.on_comment(v("Alex"), "water", ts=g.started_at - 20)   # typed during the break, delivered late
        self.assertNotIn("alex", g.players)
        g.on_comment(v("Alex"), "water", ts=g.started_at + 1)    # typed in the round
        self.assertEqual(g.players["alex"].guesses, 1)

    def test_streak_and_leaderboard(self):
        g = self.make()
        for _ in range(2):
            g.on_comment(v("Alex"), g.secret)
            g.phase = guess_mod.FINISHED
            g.tick(time.time())
            g.tick(time.time() + 0.01)
        self.assertEqual(g.stats.players["alex"]["streak"], 2)
        self.assertEqual(g.stats.leaderboard()[0]["wins"], 2)
        self.assertTrue(any(e["type"] == "streak" for e in g.events))

    def test_secret_not_public_while_playing(self):
        g = self.make()
        self.assertIsNone(g.snapshot()["secretWord"])
        g.on_comment(v("Alex"), g.secret)
        self.assertEqual(g.snapshot()["secretWord"], g.secret.upper())

    def test_persistence_roundtrip(self):
        store = JsonStore(tempfile.mkdtemp(dir=self.tmp))
        g = GuessGame(store)
        g.tick(time.time()); g.tick(time.time() + 0.01)
        g.on_comment(v("Alex"), "water" if g.secret != "water" else "fire")   # not the secret itself
        g.save()
        g2 = GuessGame(store)
        self.assertEqual(g2.secret, g.secret)
        self.assertEqual(g2.players["alex"].guesses, 1)
        g2.on_activate()
        self.assertEqual(g2.phase, guess_mod.PLAYING)

    def test_hints(self):
        g = self.make()
        g.last_hint_t = 0
        h = g.give_hint("test")
        self.assertIsNotNone(h)
        self.assertNotEqual(h["word"].lower(), g.secret)


class RussianTest(unittest.TestCase):
    def test_russian_round(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        self.assertIn("ru", g.sems)
        g.set_lang("ru")
        g.tick(time.time()); g.tick(time.time() + 0.01)
        self.assertEqual(g.round_lang, "ru")
        self.assertRegex(g.secret, r"^[а-я]+$")
        n = g.sem.normalize
        self.assertEqual(n("Кошки!")[0], "кошка")             # inflected form -> lemma
        self.assertEqual(n("ёлка")[0], n("елка")[0])           # ё == е
        self.assertEqual(n("cat"), (None, None))                # latin in RU mode: not a guess
        rank = lambda w: int(g.rank[g.sem.index[w]])
        r, _ = g.sem.ranking("собака")
        idx = g.sem.index
        self.assertLess(r[idx["щенок"]], r[idx["налог"]])
        g.on_comment(Viewer("ivan", "Иван", "", 1), g.secret)  # exact Russian guess wins
        self.assertEqual(g.winner["name"], "Иван")

    def test_levels(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        for k in ("en", "ru", "en-easy", "ru-easy"):
            self.assertIn(k, g.sems)
        self.assertEqual(g.get_options()["level"], 2)              # normal by default
        g.set_lang("ru")
        g.tick(time.time()); g.tick(time.time() + 0.01)
        normal = g.sem
        self.assertEqual(normal.level, "normal")
        n = normal.normalize
        for w in ("стамеска", "плоскогубцы", "бурундук", "кит", "роза", "еж", "юг"):
            self.assertIn(w, normal.index)                         # rare / short / name-like nouns
        self.assertEqual(n("бобр")[0], "бобер")
        self.assertEqual(n("ежики")[0], "ежик")
        for w in ("быстро", "красивый", "бежать", "го", "ми"):
            self.assertNotIn(w, normal.index)                      # not nouns / junk
        self.assertIn(g.secret, normal.groups["normal"])           # level 2: a word of the normal group
        g.set_option("level", 1)                                   # from the next round
        self.assertIs(g.sem, normal)
        g.on_comment(Viewer("ivan", "Иван", "", 1), g.secret)
        for _ in range(10):                                        # winner -> break -> next round
            if g.phase == guess_mod.COUNTDOWN:
                break
            g.tick(max(time.time(), g.phase_until) + 0.1)
        self.assertIs(g.sem, normal)                               # Russian: one dictionary, the level picks a group
        self.assertIn(g.secret, normal.groups["simple"])
        self.assertEqual(g.tier, "easy")
        self.assertEqual(g.snapshot()["languages"], ["en", "es", "fr", "ru"])
        g.set_option("level", 3)
        g.tick(max(time.time(), g.phase_until) + 0.1)              # countdown -> playing
        g.on_comment(Viewer("ivan", "Иван", "", 1), g.secret)
        for _ in range(10):
            if g.phase == guess_mod.COUNTDOWN:
                break
            g.tick(max(time.time(), g.phase_until) + 0.1)
        self.assertIs(g.sem, normal)
        self.assertIn(g.secret, normal.groups["hard"])
        self.assertEqual(g.snapshot()["difficulty"]["group"], "hard")
        self.assertEqual(g.dict_key("ru", 3), "ru")
        self.assertEqual(g.dict_key("en", 3), "en")                # no hard dictionary: the normal one
        self.assertEqual(g.dict_key("en", 1), "en-easy")

    def test_english_wide_dictionary(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.set_lang("en")
        sem = g.sems["en"]
        for w in ("eat", "beautiful", "running"):
            self.assertEqual(sem.normalize(w)[0], w)               # any part of speech can be guessed
            self.assertEqual(g.check_custom({"word": w}), (False, None))   # but only a noun can be set
        self.assertEqual(g.check_custom({"word": "cats"}), (True, "cat"))

    def test_difficulty_groups(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        sem = g.sems["ru"]
        self.assertEqual({k: len(v) for k, v in sem.groups.items()}, {"simple": 1917, "normal": 1871, "hard": 1958})
        t1, t2 = sem.ticks
        for group, lo, hi in (("simple", 0, t1), ("normal", t1, t2), ("hard", t2, 1)):
            for w in sem.groups[group][:200]:
                d = sem.difficulty(w)
                self.assertEqual(d["group"], group)
                self.assertTrue(lo <= d["pos"] <= hi, (w, d))
        self.assertLess(sem.difficulty("время")["pos"], 0.01)       # the most frequent nouns sit on the left
        self.assertEqual(g.word_difficulty("стамеска", "ru")["group"], "hard")   # a viewer's word outside the pool too
        self.assertIsNone(g.sems["en"].difficulty("cat"))           # no groups: no scale
        # a level's group played through: only its words start anew, the other groups stay used
        g.set_lang("ru")
        used = g.used.setdefault("ru", set())
        used.update(sem.groups["simple"])
        used.add(sem.groups["hard"][0])
        word, tier = g._pick_secret(sem, "ru", 1)
        self.assertIn(word, sem.groups["simple"])
        self.assertEqual(tier, "easy")
        self.assertNotIn(word, used)
        self.assertIn(sem.groups["hard"][0], used)
        self.assertEqual(g._fresh_words(sem, "ru", 1), len(sem.groups["simple"]))

    def test_switch_language_starts_new_round(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.tick(time.time()); g.tick(time.time() + 0.01)
        en_secret = g.secret
        g.set_lang("ru")
        g.tick(time.time())
        self.assertEqual(g.phase, guess_mod.COUNTDOWN)
        self.assertNotEqual(g.secret, en_secret)
        self.assertEqual(g.round_lang, "ru")


class RomanceTest(unittest.TestCase):
    def test_french(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        self.assertIn("fr", g.sems)
        g.set_lang("fr")
        g.tick(time.time()); g.tick(time.time() + 0.01)
        n = g.sem.normalize
        self.assertEqual(n("Chiens")[0], "chien")             # plural -> lemma
        self.assertEqual(n("le chat")[0], "chat")             # article dropped
        self.assertEqual(n("l’arbre")[0], "arbre")       # elision, typographic apostrophe
        self.assertEqual(n("ecureuil")[0], "écureuil")        # typed without accents
        for w in ("rapidement", "manger", "courir"):
            self.assertNotIn(w, g.sem.index)                  # not nouns
        r, _ = g.sem.ranking("chien")
        idx = g.sem.index
        self.assertLess(r[idx["chiot"]], r[idx["volcan"]])
        g.on_comment(Viewer("zoe", "Zoé", "", 1), g.secret)
        self.assertEqual(g.winner["name"], "Zoé")

    def test_spanish(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        self.assertIn("es", g.sems)
        g.set_lang("es")
        g.tick(time.time()); g.tick(time.time() + 0.01)
        n = g.sem.normalize
        self.assertEqual(n("los perros")[0], "perro")
        self.assertEqual(n("Árbol")[0], "árbol")
        self.assertEqual(n("arbol")[0], "árbol")               # without accents
        for w in ("rápidamente", "comer", "haber"):
            self.assertNotIn(w, g.sem.index)
        r, _ = g.sem.ranking("perro")
        idx = g.sem.index
        self.assertLess(r[idx["cachorro"]], r[idx["factura"]])
        self.assertEqual(g.snapshot()["languages"], ["en", "es", "fr", "ru"])


class GiftHintTest(unittest.TestCase):
    def test_gift_hint_counts_as_gifter_guess(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.tick(time.time()); g.tick(time.time() + 0.01)
        mike = Viewer("mike", "Mike", "", 1)
        g.on_gift(mike, "Rose", 1)
        h = g.hints[-1]
        self.assertEqual(h["type"], "semantic")
        p = g.players["mike"]
        self.assertIn(h["word"].lower(), p.words)
        self.assertEqual(p.best, int(g.rank[g.sem.index[h["word"].lower()]]))
        self.assertEqual(g.snapshot()["topHunters"][0]["name"], "Mike")
        g.on_gift(Viewer("sara", "Sara", "", 1), "Rose", 1)    # no cooldown between gifters
        self.assertEqual(len(g.hints), 2)

    def test_any_gift_gives_hint(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.tick(time.time()); g.tick(time.time() + 0.01)
        g.on_gift(Viewer("eva", "Eva", "", 1), "Mirwas Beat", 1)
        self.assertEqual(len(g.hints), 1)
        self.assertEqual(g.hints[-1]["by"], "Eva")

    def test_hint_credit(self):
        store = JsonStore(tempfile.mkdtemp())
        g = GuessGame(store)
        g.tick(time.time()); g.tick(time.time() + 0.01)
        eva = Viewer("evgenija0101", "Eva", "", 1)
        g.on_comment(Viewer("bob", "Bob", "", 1), "ПодсКАЗКА")           # no credits: an ordinary guess
        self.assertEqual(len(g.hints), 0)
        self.assertEqual(g.add_credits("@Evgenija0101", 1), 1)
        g.on_comment(eva, "ПоДсКаЗкА!")
        self.assertEqual(len(g.hints), 1)
        self.assertEqual(g.hints[-1]["by"], "Eva")
        self.assertIn(g.hints[-1]["word"].lower(), g.players["evgenija0101"].words)
        self.assertEqual(g.credits.get("evgenija0101", 0), 0)             # spent
        self.assertEqual(GuessGame(store).credits, {})                     # saved
        g.on_comment(eva, "подсказка")                                     # no credits left: a guess
        self.assertEqual(len(g.hints), 1)

    def test_club_emote_bound_to_hint_spends_a_credit(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.tick(time.time()); g.tick(time.time() + 0.01)
        eva = Viewer("eva", "Eva", "", 1)
        g.on_emote_action(eva, "hint")                     # no credits: nothing
        self.assertEqual(len(g.hints), 0)
        g.add_credits("eva", 2)
        g.on_emote_action(eva, "hint")
        self.assertEqual(len(g.hints), 1)
        self.assertEqual(g.credits["eva"], 1)

    def test_credit_spent_by_mixed_case_id(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.tick(time.time()); g.tick(time.time() + 0.01)
        hora = Viewer("Horadrim1108", "Horadrim1108", "", 1)     # TikTok sends the id with a capital
        g.add_credits("horadrim1108", 3)
        g.on_comment(hora, "Подсказка")
        self.assertEqual(len(g.hints), 1)
        self.assertEqual(g.credits["horadrim1108"], 2)

    def test_combo_parts_thanked_once(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.tick(time.time()); g.tick(time.time() + 0.01)
        eva = Viewer("eva", "Eva", "", 1)
        g.on_gift(eva, "Rose", 1)                          # the combo's first event: hint at once
        g.on_gift(eva, "Rose", 2, repeat=True)             # the combo goes on: 2 more, on the account
        self.assertEqual(len(g.hints), 1)
        self.assertEqual(g.credits["eva"], 2)
        self.assertEqual(len([e for e in g.events if e["type"] == "gift"]), 1)

    def test_gift_combo_goes_on_account_with_cooldown(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.tick(time.time()); g.tick(time.time() + 0.01)
        g.set_option("hint_cd", 20)
        eva = Viewer("eva", "Eva", "", 1)
        g.on_gift(eva, "Rose", 5)                          # x5: one hint now, 4 on the account
        self.assertEqual(len(g.hints), 1)
        self.assertEqual(g.credits["eva"], 4)
        g.on_gift(eva, "Rose", 1)                          # within 20 s: on the account
        self.assertEqual(len(g.hints), 1)
        self.assertEqual(g.credits["eva"], 5)
        g.on_comment(eva, "подсказка")                     # too soon: nothing spent
        self.assertEqual(len(g.hints), 1)
        self.assertEqual(g.credits["eva"], 5)
        g.hint_t["eva"] -= 21                              # 21 s later
        g.on_comment(eva, "Подсказка")
        self.assertEqual(len(g.hints), 2)
        self.assertEqual(g.credits["eva"], 4)
        g.on_comment(eva, "подсказка")                     # again too soon
        self.assertEqual(len(g.hints), 2)
        self.assertEqual(g.get_options()["hint_cd"], 20)

    def test_hint_cooldown_zero_is_no_limit(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.tick(time.time()); g.tick(time.time() + 0.01)
        g.set_option("hint_cd", 0)
        self.assertEqual(g.get_options()["hint_cd"], 0)
        eva = Viewer("eva", "Eva", "", 1)
        g.on_gift(eva, "Rose", 3)                          # one hint now, 2 on the account
        g.on_comment(eva, "подсказка")                     # no pause: spent at once
        g.on_comment(eva, "подсказка")
        self.assertEqual(len(g.hints), 3)
        self.assertNotIn("eva", g.credits)

    def test_gift_hint_beats_best_guess(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.tick(time.time()); g.tick(time.time() + 0.01)
        close = g.sem.words[int(g.order[29])]                 # someone already guessed the #30 word
        g.on_comment(Viewer("ann", "Ann", "", 1), close)
        best = min(x["rank"] for x in g.guesses.values())
        for i in range(3):
            g.on_gift(Viewer(f"v{i}", f"V{i}", "", 1), "Rose", 1)
            h = g.hints[-1]
            self.assertEqual(h["type"], "semantic")
            r = int(g.rank[g.sem.index[h["word"].lower()]])
            self.assertLess(r, best)                           # every paid hint is closer
            best = min(best, r)

    def test_gift_hint_after_second_best_wins(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.tick(time.time()); g.tick(time.time() + 0.01)
        g.on_comment(Viewer("ann", "Ann", "", 1), g.sem.words[int(g.order[1])])   # the #2 word
        g.on_gift(Viewer("bob", "Bob", "", 1), "Rose", 1)
        self.assertEqual(g.hints[-1]["word"].lower(), g.secret)                  # only the secret is closer
        self.assertEqual(g.phase, guess_mod.WINNER)
        self.assertEqual(g.exact_order[0], "bob")                                # the gifter wins


class FollowTest(GuessTest):
    def nf(self, name):
        return Viewer(name.lower(), name, "", 0)            # not following

    def test_non_follower_removed_after_grace(self):
        config.FOLLOW_REQUIRED, config.FOLLOW_GRACE_SEC = True, 30
        g = self.make()
        g.on_comment(self.nf("Logan"), "water")
        p = g.players["logan"]
        self.assertTrue(p.pending_until)
        self.assertEqual(g.snapshot()["topHunters"][0]["name"], "Logan")   # shown meanwhile
        self.assertTrue(g.snapshot()["bestGuesses"][0]["pendingUntil"])     # countdown in the row
        g.tick(p.pending_until + 0.1)
        self.assertTrue(p.dq)
        self.assertEqual(g.snapshot()["topHunters"], [])                    # removed
        self.assertEqual(g.snapshot()["bestGuesses"], [])                   # their words hidden too
        g.on_follow(self.nf("Logan"))                                       # follows later -> back
        self.assertFalse(p.dq)
        self.assertEqual(g.snapshot()["topHunters"][0]["name"], "Logan")

    def test_non_follower_must_follow_to_win(self):
        config.FOLLOW_REQUIRED, config.FOLLOW_GRACE_SEC = True, 30
        g = self.make()
        g.on_comment(self.nf("Logan"), g.secret)
        self.assertEqual(g.phase, guess_mod.PLAYING)                       # not a win yet
        g.on_follow(self.nf("Logan"))
        self.assertEqual(g.phase, guess_mod.WINNER)
        self.assertEqual(g.winner["name"], "Logan")

    def test_host_and_followers_not_checked(self):
        config.FOLLOW_REQUIRED = True
        g = self.make()
        g.on_comment(Viewer("alex", "Alex", "", 1), "water")
        g.on_comment(Viewer(config.TIKTOK_USERNAME.lower(), "Host", "", 0), "fire")
        self.assertFalse(any(p.pending_until for p in g.players.values()))


class NonStopTest(unittest.TestCase):
    def test_no_break_goes_straight_to_next_round(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.set_option("break", False)
        g.tick(time.time()); g.tick(time.time() + 0.01)
        first = g.round_id
        g.on_comment(v("Alex"), g.secret)
        self.assertEqual(g.phase, guess_mod.WINNER)
        g.tick(g.phase_until + 0.1)                          # winner card over -> no reveal
        self.assertEqual(g.phase, guess_mod.FINISHED)
        g.tick(time.time())
        self.assertEqual(g.phase, guess_mod.COUNTDOWN)
        self.assertEqual(g.round_id, first + 1)

    def test_pause_and_round_length_options(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.set_option("pause", 30)
        g.set_option("round_min", 20)
        g.set_option("follow", 0)
        g.set_option("grace", 60)
        opts = g.get_options()
        screen = {k: opts.pop(k) for k in GuessGame.SCREEN}                    # the "on screen" settings: own test
        self.assertEqual(opts, {"pause": 30, "round_min": 20, "follow": 0, "grace": 60, "fan_min": 1, "level": 2,
                                "hint_cd": 20, "chroma": 0, "chroma_top": 33,
                                "frame": 16, "chat_zone": 20, "row_anim": 0.2})
        self.assertEqual(screen["top_stream"], "always")
        self.assertFalse(g.follow_required)
        g.tick(time.time()); g.tick(time.time() + 0.01)
        self.assertAlmostEqual(g.ends_at - g.started_at, 20 * 60, delta=1)   # 20-minute round
        g.on_comment(v("Alex"), g.secret)
        g.tick(g.phase_until + 0.1)
        self.assertEqual(g.phase, guess_mod.REVEAL)
        self.assertAlmostEqual(g.phase_until - g.finished_at, 30, delta=1)   # whole break = 30 s

    def test_switch_off_during_break(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.tick(time.time()); g.tick(time.time() + 0.01)
        g.on_comment(v("Alex"), g.secret)
        g.tick(g.phase_until + 0.1)
        self.assertEqual(g.phase, guess_mod.REVEAL)          # break on by default
        g.set_option("break", False)
        self.assertEqual(g.phase, guess_mod.FINISHED)


class BalloonsTest(unittest.TestCase):
    def test_likes_inflate_and_launch(self):
        from app.reactions.balloons import LikeBalloons
        config.LIKES_PER_BALLOON = 100
        bl = LikeBalloons(JsonStore(tempfile.mkdtemp()))
        mao = Viewer("mao", "Mao", "")
        self.assertEqual(bl.on_like(mao, 60), [])
        self.assertEqual(bl.snapshot()["inflating"][0]["fill"], 0.6)
        launches = bl.on_like(mao, 45)                       # crosses 100 -> lift off, 5 left
        self.assertEqual(len(launches), 1)
        self.assertEqual(launches[0]["id"], "mao")
        self.assertEqual(bl.snapshot()["inflating"][0]["progress"], 5)
        self.assertEqual(len(bl.on_like(mao, 250)), 2)       # big batch -> two more balloons

    def test_balloons_switched_off(self):
        from app.reactions.balloons import LikeBalloons
        from app.settings import GlobalSettings
        s = GlobalSettings()
        self.assertTrue(s.set("balloon_likes", 0))
        bl = LikeBalloons(JsonStore(tempfile.mkdtemp()), s)
        mao = Viewer("mao", "Mao", "")
        self.assertEqual(bl.on_like(mao, 5000), [])                 # no balloon, nothing inflates
        self.assertEqual(bl.snapshot()["inflating"], [])
        self.assertEqual(bl.total_of("mao"), 5000)                   # likes still count (planes)

    def test_round_log_names_the_player(self):
        from app.games.guess.game import GuessGame
        g = GuessGame.__new__(GuessGame)
        g.log, g.events, g.seq, g.dirty = [], [], 0, False
        g.SAVE_NOW_EVENTS = ()
        g.emit("gift", name="Mao", uid="mao.montreal", avatar="", gift="Rose", count=1)
        self.assertEqual(g.log[-1]["uid"], "mao.montreal")

    def test_like_thresholds_take_any_whole_number(self):
        from app.settings import GlobalSettings
        s = GlobalSettings()
        for v in (50, 250000, 1000000, 777, 0):              # a step, an old step, a typed-in value, off
            self.assertTrue(s.set("bomber", v), v)
            self.assertEqual(s.values()["bomber"], v)
        for v in (5, 20_000_000, 12.5, "100", True, None):   # too small / too big / not a whole number
            self.assertFalse(s.set("bomber", v), v)
        self.assertEqual(s.values()["bomber"], 0)
        self.assertFalse(s.set("voice_rate", 3))             # other settings keep their fixed choices

    def test_hub_sends_balloons_on_any_game(self):
        from app.hub import Hub
        config.LIKES_PER_BALLOON = 100
        hub = Hub(JsonStore(tempfile.mkdtemp()))
        hub.set_active("guess")
        hub.like(Viewer("mao", "Mao", ""), 100)
        self.assertTrue(any(e["type"] == "balloon" for e in hub.feed))
        self.assertIn("balloons", hub.message("guess"))


class ChromaTest(unittest.TestCase):
    def test_chroma_option(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        self.assertEqual(g.snapshot()["chroma"], 0)
        g.set_option("chroma", 1)
        self.assertEqual(g.snapshot()["chroma"], 33)
        g.set_option("chroma_top", 40)
        self.assertEqual(g.snapshot()["chroma"], 40)
        g.set_option("chroma_top", 77)                      # not a choice: ignored
        self.assertEqual(g.get_options()["chroma_top"], 40)
        g.set_option("frame", 19.5)
        self.assertEqual(g.snapshot()["frame"], 19.5)
        g.set_option("frame", 17)                           # not a choice: ignored
        self.assertEqual(g.get_options()["frame"], 19.5)


class TTLauncherTest(unittest.TestCase):
    def test_bat(self):
        from app.server import tt_bat
        b = tt_bat("https://mao-dao.com/guessword/engine/r/tok/guess/?tt=1")     # the room's Studio page
        self.assertIn("set URL=https://mao-dao.com/guessword/engine/r/tok/guess/?tt=1", b)
        self.assertIn("--autoplay-policy=no-user-gesture-required", b)
        self.assertIn(r"\Google\Chrome\Application\chrome.exe", b)
        self.assertIn("\r\n", b)                                        # Windows line ends


class ChampionsTest(unittest.TestCase):
    def test_places_and_ties(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        st = g.stats
        for pid, w in (("a", 5), ("b", 3), ("c", 3), ("d", 3), ("e", 2), ("f", 1)):
            s = st.get(pid, pid.upper(), "")
            s["wins"] = w
        ch = st.champions()
        self.assertEqual([c["wins"] for c in ch], [5, 3, 2])          # 1st, 2nd (tie of 3), 3rd
        self.assertEqual([c["n"] for c in ch], [1, 3, 1])
        self.assertEqual(ch[0]["players"][0]["name"], "A")
        self.assertIn("champions", g.snapshot())


class LikersTest(unittest.TestCase):
    def test_planes_and_balloon_places(self):
        from app.reactions.balloons import LikeBalloons
        saved = config.PLANE_AUTO_LIKES, config.LIKES_PER_BALLOON
        try:
            config.PLANE_AUTO_LIKES, config.LIKES_PER_BALLOON = 1000, 100
            lb = LikeBalloons(JsonStore(tempfile.mkdtemp()))
            for pid, likes in (("ded", 12500), ("a", 4200), ("b", 4900), ("m", 2100), ("x", 1500),
                               ("lena", 760), ("z", 120)):
                lb.on_like(Viewer(pid, pid.upper(), ""), likes)
            l = lb.likers()
            self.assertEqual([g["count"] for g in l["planes"]], [12, 4, 2])     # 4 planes: a and b tie
            self.assertEqual(l["planes"][1]["n"], 2)
            self.assertEqual(l["balloon"]["count"], 7)                          # 760 likes, no plane yet
            self.assertEqual(l["balloon"]["players"][0]["name"], "LENA")
            self.assertIn("likers", lb.snapshot())
        finally:
            config.PLANE_AUTO_LIKES, config.LIKES_PER_BALLOON = saved


class ChampionWordsTest(unittest.TestCase):
    def test_anyone_sends_three_words_until_the_round_has_three_champions(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.tick(time.time()); g.tick(time.time() + 0.01)
        words = [w for w in ("water", "fire", "house", "tree", "stone", "river") if w != g.secret]
        g.on_comment(Viewer("ann", "Ann", "", 1), words[0] + " " + words[1])   # empty round: anyone
        self.assertEqual(g.players["ann"].guesses, 4)          # a champion after the 1st word: the 2nd + neighbours
        g.on_comment(Viewer("bob", "Bob", "", 1), words[2])
        g.on_comment(Viewer("cat", "Cat", "", 1), words[3])                    # three champions now
        g.on_comment(Viewer("dan", "Dan", "", 1), words[4] + " " + words[5])   # not one of them: ignored
        self.assertNotIn("dan", g.players)

    def test_champions_send_up_to_three_words(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.tick(time.time()); g.tick(time.time() + 0.01)
        for pid, w in (("ann", 3), ("bob", 2), ("cat", 2), ("dan", 1), ("eve", 0)):
            g.stats.get(pid, pid.title(), "")["wins"] = w
        words = [w for w in ("water", "fire", "house", "tree") if w != g.secret]
        g.on_comment(Viewer("cat", "Cat", "", 1), " ".join(words[:3]))         # 2nd place (tie): 3 words
        self.assertEqual(g.players["cat"].guesses, 9)                       # each with its 2 neighbours
        multi = [e for e in g.events if e["type"] == "multi_guess"]          # one row for all of them
        shown = [w["word"] for w in multi[-1]["words"]]
        self.assertEqual(len(shown), 9)
        self.assertTrue({w.upper() for w in words[:3]} <= set(shown))
        self.assertEqual(multi[-1]["name"], "Cat")
        self.assertFalse(any(e["type"] == "guess" and e["name"] == "Cat" for e in g.events))
        g.on_comment(Viewer("dan", "Dan", "", 1), "the " + words[3] + " " + words[0])   # 3rd place: article dropped
        self.assertEqual(g.players["dan"].guesses, 4)                       # a new word + 2 neighbours, one already named
        g.on_comment(Viewer("fay", "Fay", "", 1), "stone")                       # 3 round champions now
        g.on_comment(Viewer("eve", "Eve", "", 1), words[0] + " " + words[1])    # not a champion: ignored
        self.assertNotIn("eve", g.players)
        g.on_comment(Viewer("ann", "Ann", "", 1), " ".join(words))              # 4 words: not a guess
        self.assertNotIn("ann", g.players)

    def test_round_champions_send_up_to_three_words(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.tick(time.time()); g.tick(time.time() + 0.01)
        r = lambda k: g.sem.words[int(g.order[k])]                  # the k+1-th closest word
        first, copycat, other = Viewer("first", "First", "", 1), Viewer("copy", "Copy", "", 1), Viewer("o", "O", "", 1)
        g.on_comment(first, r(10))
        g.on_comment(copycat, r(10))                                 # same word, later: no advantage
        g.on_comment(other, r(500))
        self.assertIn("first", g._round_champion_ids())
        self.assertNotIn("copy", g._round_champion_ids())
        g.players["first"].last_t = 0
        g.on_comment(first, r(20) + " " + r(30))                     # round champion: both words count
        self.assertEqual(g.players["first"].guesses, 7)              # ... each with its 2 neighbours
        # "first" now holds the table's top 3: the next author down the table is a champion too
        self.assertEqual(g._round_champion_ids(), {"first", "o"})
        g.on_comment(Viewer("p", "P", "", 1), r(600))                # a third author: all 3 places taken
        g.players["copy"].last_t = 0
        g.on_comment(copycat, r(40) + " " + r(50))                   # not a champion: ignored
        self.assertEqual(g.players["copy"].guesses, 1)

    def test_overlay_boosts(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.tick(time.time()); g.tick(time.time() + 0.01)
        r = lambda k: g.sem.words[int(g.order[k])]
        for pid, k in (("a", 10), ("b", 20), ("c", 30), ("d", 40)):
            g.on_comment(Viewer(pid, pid.upper(), "", 1), r(k))
        g.manual_action(Viewer("gift", "Gifter", "", 1), "multi")   # the round's gift, no guess yet
        g.manual_action(Viewer("b", "B", "", 1), "multi")           # a round champion with the gift: the dot wins
        g.boost_ids.add("c")                                        # the stream's boost: not shown
        g.stats.get("a", "A", "")["wins"] = 1                       # a stream champion: not shown
        self.assertEqual([(b["id"], b["round"]) for b in g.snapshot()["boosts"]], [("b", True), ("gift", True)])
        self.assertEqual(g.snapshot()["boosts"][1]["name"], "Gifter")
        g.boost_ids.discard("c"); g.stats.get("a", "A", "")["wins"] = 0
        self.assertEqual([(b["id"], b["round"]) for b in g.snapshot()["boosts"]],
                         [("b", True), ("gift", True), ("a", False), ("c", False)])


class MyHintsTest(unittest.TestCase):
    def test_my_hints_command(self):
        store = JsonStore(tempfile.mkdtemp())
        g = GuessGame(store)
        g.tick(time.time()); g.tick(time.time() + 0.01)
        events = []
        g.emit = lambda _type, **kw: events.append((_type, kw))
        g.add_credits("kenny", 3)
        g.on_comment(Viewer("kenny", "Kenny", "", 1), "Мои ПОДСКАЗКИ!")
        self.assertEqual(events[-1], ("credits_info", {"name": "Kenny", "avatar": "", "n": 3}))
        g.add_credits("kenny", -3)                                       # spent them all: still answered
        g.on_comment(Viewer("kenny", "Kenny", "", 1), "мои подскази")
        self.assertEqual(events[-1][1]["n"], 0)
        n = len(events)
        g.on_comment(Viewer("nobody", "Nobody", "", 1), "мои подсказки")   # never had any: silence
        self.assertEqual(len(events), n)
        self.assertNotIn("nobody", g.players)                            # and not a guess
        self.assertIn("kenny", GuessGame(store).credits_ever)            # remembered
        g.on_gift(Viewer("nina", "Nina", "", 1), "Rose", 1)              # a gift (hint at once, 0 left)
        g.on_comment(Viewer("nina", "Nina", "", 1), "мои подсказки")
        self.assertEqual(events[-1][0], "credits_info")
        self.assertEqual(events[-1][1]["n"], 0)


class JournalTest(unittest.TestCase):
    def test_gift_journal_and_daily_log(self):
        import io, json as _json
        from app.hub import Hub
        from app.logfile import DailyTee
        d = tempfile.mkdtemp()
        saved = config.DATA_DIR
        try:
            config.DATA_DIR = d
            hub = Hub(JsonStore(d))
            hub.gift(Viewer("nina", "Nina", ""), "Rose", 3)
            rows = [_json.loads(x) for x in open(os.path.join(d, "gifts.jsonl"), encoding="utf-8")]
            self.assertEqual((rows[-1]["id"], rows[-1]["gift"], rows[-1]["count"]), ("nina", "Rose", 3))
            tee = DailyTee(io.StringIO(), os.path.join(d, "logs"))
            tee.write("[gift] hello\n")
            logs = os.listdir(os.path.join(d, "logs"))
            self.assertEqual(len(logs), 1)
            self.assertIn("[gift] hello", open(os.path.join(d, "logs", logs[0]), encoding="utf-8").read())
        finally:
            config.DATA_DIR = saved


class EmoteTest(unittest.TestCase):
    def test_emotes_are_remembered_and_a_bound_one_alone_acts(self):
        from app.hub import Hub
        d = tempfile.mkdtemp()
        hub = Hub(JsonStore(d))
        calls = []
        hub.games[hub.active].on_emote_action = lambda viewer, action, ts=None: calls.append((viewer.id, action))
        mia = Viewer("mia", "Mia", "", 1)
        hub.emote(mia, [("777", "https://x/balloon.png")])            # not bound yet: only remembered
        self.assertEqual(calls, [])
        self.assertEqual([e["id"] for e in hub.emotes_seen.list()], ["777"])
        hub.set_options("emotes", {"777": "hint", "888": "nonsense"})
        self.assertEqual(hub.options()["emotes"], {"777": "hint"})
        hub.emote(mia, [("777", "")])
        self.assertEqual(calls, [("mia", "hint")])
        hub.emote(mia, [("777", ""), ("777", "")])                    # two emotes in one message: not a command
        self.assertEqual(len(calls), 1)
        self.assertEqual(Hub(JsonStore(d)).emotes_seen.list()[0]["image"], "https://x/balloon.png")   # kept
        hub.set_options("emotes", {"777": ""})                        # unbound
        self.assertEqual(hub.emote_rules.values(), {})


class ShutdownTest(unittest.TestCase):
    def test_closed_hub_ignores_events(self):
        from app.hub import Hub
        hub = Hub(JsonStore(tempfile.mkdtemp()))
        hub.set_active("guess")
        g = hub.games["guess"]
        g.tick(time.time()); g.tick(time.time() + 0.01)
        hub.closed = True
        hub.comment(Viewer("late", "Late", "", 1), g.secret)        # arrives while the process stops
        hub.gift(Viewer("late", "Late", "", 1), "Rose", 1)
        hub.like(Viewer("late", "Late", ""), 500)
        self.assertEqual(g.phase, guess_mod.PLAYING)
        self.assertNotIn("late", g.players)
        self.assertEqual(g.hints, [])


class MaoCallTest(unittest.TestCase):
    def test_leaders_call_the_host(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.tick(time.time()); g.tick(time.time() + 0.01)
        events = []
        g.emit = lambda _type, **kw: events.append((_type, kw))
        g.stats.get("champ", "Champ", "")["wins"] = 2                       # leader of the day
        g.on_comment(Viewer("nobody", "Nobody", "", 1), "мао внимание")     # not a leader: nothing
        self.assertEqual(events, [])
        self.assertNotIn("nobody", g.players)                               # and not a guess
        g.on_comment(Viewer("lvl5", "Lvl5", "", 1, fan=5), "мао внимание")  # team level 5: not above 5
        self.assertEqual(events, [])
        g.on_comment(Viewer("lvl6", "Lvl6", "", 1, fan=6), "мао внимание")  # team level 6: allowed
        self.assertEqual(events[-1][0], "mao_call")
        events.clear(); g.mao_call_t -= 31
        g.on_comment(Viewer("champ", "Champ", "", 1), "Мао, ВНИМАНИЕ!")
        self.assertEqual(events[-1], ("mao_call", {"name": "Champ", "uid": "champ", "avatar": ""}))
        g.on_comment(Viewer("champ", "Champ", "", 1), "мао внимание")       # within 30 s: ignored
        self.assertEqual(len(events), 1)
        g.mao_call_t -= 31
        w = g.sem.words[int(g.order[5])]
        g.on_comment(Viewer("r", "Round", "", 1), w)                        # leader of the round
        events.clear()
        g.on_comment(Viewer("r", "Round", "", 1), "мао внимание")
        self.assertEqual(events[-1][0], "mao_call")


class GiftReceiverTest(unittest.TestCase):
    def test_gift_to_someone_else_gives_no_hint(self):
        from app.hub import Hub
        hub = Hub(JsonStore(tempfile.mkdtemp()))
        hub.set_active("guess")
        g = hub.games["guess"]
        g.tick(time.time()); g.tick(time.time() + 0.01)
        alex = Viewer("alex_mg", "Alex", "", 1)
        hub.gift(alex, "You're awesome", 5, to="someguest")           # to a guest on the stream
        self.assertEqual(len(g.hints), 0)
        hub.gift(alex, "Rose", 1, to=config.TIKTOK_USERNAME.upper())  # to the host
        self.assertEqual(len(g.hints), 1)
        hub.gift(Viewer("bob", "Bob", "", 1), "Rose", 1)               # receiver unknown: the host
        self.assertEqual(len(g.hints), 2)


class NoLikesCommandTest(unittest.TestCase):
    def test_likes_command_is_gone(self):
        from app.hub import Hub
        hub = Hub(JsonStore(tempfile.mkdtemp()))
        mika = Viewer("mika", "Mikaniri", "")
        hub.like(mika, 50)
        hub.comment(mika, "!лайки!")
        hub.comment(mika, "!likes!")
        self.assertEqual([e for e in hub.feed if e["type"] in ("plane", "plane_denied")], [])


class AutoPlaneTest(unittest.TestCase):
    def test_plane_flies_by_itself_every_1000_likes(self):
        from app.hub import Hub
        config.PLANE_AUTO_LIKES = 1000
        hub = Hub(JsonStore(tempfile.mkdtemp()))
        d = Viewer("ded", "DED", "")
        planes = lambda: [e for e in hub.feed if e["type"] == "plane"]
        hub.like(d, 990)
        self.assertEqual(planes(), [])
        hub.like(d, 15)                                          # 1005 -> auto plane
        self.assertEqual(len(planes()), 1)
        self.assertEqual(planes()[-1]["total"], 1005)
        hub.like(d, 500)
        self.assertEqual(len(planes()), 1)                       # next one only at 2000
        hub.like(d, 600)
        self.assertEqual(len(planes()), 2)


class SnowballTest(unittest.TestCase):
    def test_snowball_by_likes_and_by_gift(self):
        from app.hub import Hub
        saved = config.SNOWBALL_LIKES
        try:
            config.SNOWBALL_LIKES = 500
            hub = Hub(JsonStore(tempfile.mkdtemp()))
            d = Viewer("ded", "DED", "https://x/ava.png")
            balls = lambda: [e for e in hub.feed if e["type"] == "snowball"]
            hub.like(d, 490)
            self.assertEqual(balls(), [])
            hub.like(d, 15)                                      # 505 -> a small snowball
            hub.like(d, 400)                                     # 905: the next one only at 1000
            self.assertEqual([(b["name"], b["avatar"], b["big"]) for b in balls()], [("DED", "https://x/ava.png", False)])
            self.assertTrue(balls()[0]["seed"])                  # the same flight on the preview and the overlay
            hub.gift_rules.set({"snowball": "any"})
            hub.gift(d, "Rose", 2)                               # a gift bound to it: big ones, one per gift
            self.assertEqual([b["big"] for b in balls()], [False, True, True])
            self.assertTrue(hub.manual_action("snowball", "ded"))
            self.assertEqual(len(balls()), 4)
        finally:
            config.SNOWBALL_LIKES = saved


class CakeTest(unittest.TestCase):
    def test_cake_by_gift_and_by_hand(self):
        from app.hub import Hub
        hub = Hub(JsonStore(tempfile.mkdtemp()))
        d = Viewer("ded", "DED", "https://x/ava.png")
        cakes = lambda: [e for e in hub.feed if e["type"] == "cake"]
        hub.gift(d, "Rose", 1)
        hub.cakes.tick(time.time())
        self.assertEqual(cakes(), [])                            # not bound: no cake
        hub.gift_rules.set({"cake": "gift:Rose"})
        hub.gift(d, "Rose", 5)                                   # a combo: one cake show, not five
        hub.cakes.tick(time.time())                              # the server's show starts on its clock
        self.assertEqual([(c["name"], c["avatar"]) for c in cakes()], [("DED", "https://x/ava.png")])
        self.assertTrue(cakes()[0]["seed"])                      # the same show on the preview and the overlay
        self.assertTrue(cakes()[0]["server"])
        self.assertTrue(hub.manual_action("cake", "ded"))
        hub.cakes.tick(time.time())
        self.assertEqual(len(cakes()), 1)                        # one show at a time: the second one waits
        self.assertEqual(len(hub.cakes.queue), 1)
        self.assertEqual([p["action"] for p in hub.gift_promos()][:2], ["hint", "cake"])

    def test_cake_by_likes(self):
        from app.hub import Hub
        saved = config.CAKE_LIKES
        try:
            config.CAKE_LIKES = 5000
            hub = Hub(JsonStore(tempfile.mkdtemp()))
            d = Viewer("ded", "DED", "https://x/ava.png")
            cakes = lambda: [e for e in hub.feed if e["type"] == "cake"]
            hub.like(d, 4990)
            self.assertEqual(cakes(), [])
            hub.like(d, 20)                                      # 5010 -> the cake, with a seed
            hub.like(d, 4000)                                    # 9010: the next one only at 10000
            hub.cakes.tick(time.time())
            self.assertEqual([(c["name"], c["total"]) for c in cakes()], [("DED", 5010)])
            self.assertTrue(cakes()[0]["seed"])
            hub.global_settings.set("cake", 0)                   # off on the likes tab
            hub.like(d, 2000)
            self.assertEqual(len(hub.cakes.queue), 0)
        finally:
            config.CAKE_LIKES = saved


class GlobalSettingsTest(unittest.TestCase):
    def test_set_and_validate(self):
        from app.settings import GlobalSettings
        gs, other = GlobalSettings(), GlobalSettings()          # e.g. two rooms on the platform
        default = config.PLANE_AUTO_LIKES
        self.assertTrue(gs.set("plane_auto", 2000))
        self.assertEqual(gs.get("PLANE_AUTO_LIKES"), 2000)
        self.assertTrue(gs.set("plane_auto", 1234))              # like thresholds: any whole number
        self.assertFalse(gs.set("plane_auto", 5))                # below LIKES_RANGE
        self.assertEqual(gs.get("PLANE_AUTO_LIKES"), 1234)
        self.assertTrue(gs.set("greet", 0))
        self.assertEqual(gs.values()["greet"], 0)
        self.assertTrue(gs.set("voice_rate", 1.25))
        self.assertEqual(gs.get("VOICE_RATE"), 1.25)
        self.assertEqual((other.get("PLANE_AUTO_LIKES"), config.PLANE_AUTO_LIKES), (default, default))  # isolated

    def test_new_auto_show_off_for_an_old_room(self):
        from app.hub import Hub
        saved = config.CAKE_LIKES
        try:
            config.CAKE_LIKES = 5000
            old = JsonStore(tempfile.mkdtemp())                  # set up before the cake existed: no "cake" saved
            old.save(Hub.SESSION, {"options": {"global": {"balloon_likes": 100, "plane_auto": 1000}}})
            hub = Hub(old)
            self.assertEqual(hub.global_settings.values()["cake"], 0)
            self.assertEqual(hub.global_settings.values()["plane_auto"], 1000)
            self.assertEqual(Hub(JsonStore(tempfile.mkdtemp())).global_settings.values()["cake"], 5000)  # a new room
        finally:
            config.CAKE_LIKES = saved


class BomberTest(unittest.TestCase):
    def test_bomber_every_10000_likes(self):
        from app.reactions.balloons import LikeBalloons
        saved = config.PLANE_BOMBER_LIKES, config.PLANE_AUTO_LIKES
        try:
            config.PLANE_BOMBER_LIKES, config.PLANE_AUTO_LIKES = 10000, 1000
            lb = LikeBalloons(JsonStore(tempfile.mkdtemp()))
            m = Viewer("mik", "Mik", "", 1)
            planes = []
            for _ in range(250):                        # 250 x 100 likes = 25 000
                before = lb.total_of(m.id)
                lb.on_like(m, 100)
                p = lb.auto_plane(m, before)
                if p:
                    planes.append(p)
            self.assertEqual(len(planes), 25)
            self.assertEqual([i + 1 for i, p in enumerate(planes) if p["bomber"]], [10, 20])   # 10 000, 20 000
        finally:
            config.PLANE_BOMBER_LIKES, config.PLANE_AUTO_LIKES = saved

    def test_butterflies_on_their_own_steps(self):
        from app.reactions.balloons import LikeBalloons
        from app.settings import GlobalSettings

        def flights(plane, bombs):
            s = GlobalSettings()
            s.set("plane_auto", plane)
            s.set("bomber", bombs)
            lb = LikeBalloons(JsonStore(tempfile.mkdtemp()), s)
            m, out = Viewer("mik", "Mik", "", 1), []
            for _ in range(120):                        # 120 x 100 likes = 12 000
                before = lb.total_of(m.id)
                lb.on_like(m, 100)
                p = lb.auto_plane(m, before)
                if p:
                    out.append((p["total"], p["bomber"]))
            return out

        # planes off, butterflies every 1000: they fly on their own
        self.assertEqual(flights(0, 1000), [(n * 1000, True) for n in range(1, 13)])
        # plane every 5000, butterflies every 1000 (not a multiple): every 1000 a flight, all with butterflies
        self.assertEqual(len(flights(5000, 1000)), 12)
        # plane every 1000, butterflies every 5000: 12 planes, butterflies on the 5th and 10th
        f = flights(1000, 5000)
        self.assertEqual([t for t, b in f if b], [5000, 10000])
        self.assertEqual(len(f), 12)
        self.assertEqual(flights(0, 0), [])


class BattleKeysTest(unittest.TestCase):
    def test_team_keys_per_language(self):
        from app.games.battle.game import parse_color
        self.assertEqual(parse_color("Y", "en"), "yellow")
        self.assertIsNone(parse_color("I want a win", "en"))        # "a" is not a key in English
        self.assertEqual(parse_color("a", "es"), "yellow")
        self.assertEqual(parse_color("J !", "fr"), "yellow")
        self.assertEqual(parse_color("ж", "ru"), "yellow")
        self.assertIsNone(parse_color("ж", "en"))
        self.assertEqual(parse_color("vamos rojo", "en"), "red")    # colour words: any language
        self.assertEqual(parse_color("allez les jaunes", "es"), "yellow")


class BattleTest(unittest.TestCase):
    def test_cooldowns_and_join(self):
        b = BattleGame(JsonStore(tempfile.mkdtemp()))
        self.assertTrue(b.tap("a", "red", "A", now=100))
        self.assertFalse(b.tap("a", "red", "A", now=102))      # same team within 5 s
        self.assertTrue(b.tap("a", "yellow", "A", now=103))    # other team ok
        self.assertEqual(b.join("z", "Z"), ("a", "yellow"))     # joiner credited to last commenter


class TelegramLinkTest(unittest.TestCase):
    def test_commands_and_key(self):
        import asyncio
        from app.hub import Hub
        from app.telegram_link import TelegramLink
        hub = Hub(JsonStore(tempfile.mkdtemp()))
        hub.set_active("guess")
        link = hub.tg = TelegramLink(hub, "http://bot", "k")
        calls = []

        async def api(path, **body):
            calls.append((path, body))
            return {"ok": True, "linked": path != "/game/switch", "first": True}   # not linked yet
        link.api = api
        link.word, link.bot = "маринад", "test_bot"
        v = Viewer("Vorobey", "воробей")

        async def go():
            hub.comment(v, "Настроить связь!")
            hub.comment(v, "мой ключ-тг-AbC_12-z")
            await asyncio.sleep(0.05)
        asyncio.run(go())
        types = [e["type"] for e in hub.game.events]
        self.assertIn("tg_info", types)
        self.assertIn("tg_linked", types)
        self.assertEqual(calls, [("/game/switch", {"tiktok_id": "Vorobey"}), ("/game/key", {"key": "ключ-тг-AbC_12-z", "tiktok_id": "Vorobey", "tiktok_name": "воробей"})])
        info = [e for e in hub.game.events if e["type"] == "tg_info"][0]
        self.assertEqual((info["bot"], info["word"]), ("test_bot", "МАРИНАД"))
        self.assertFalse(link.on_comment(v, "огурец"))                 # an ordinary guess goes to the game


class LinkedAvatarsTest(unittest.TestCase):
    def test_big_jpeg_avatar_goes_to_the_bot_when_the_picture_changes(self):
        from types import SimpleNamespace as NS
        from app.tiktok.client import big_avatar
        from app import telegram_link as tl
        img = lambda *u: NS(url_list=list(u))
        user = NS(avatar_thumb=img("https://p16/t/aa~s:72:72.webp?x=1"),
                  avatar_large=img("https://p16/l/aa~s:720:720.webp?x=1", "https://p16/l/aa~s:720:720.jpeg?x=1"))
        self.assertEqual(big_avatar(user), "https://p16/l/aa~s:720:720.jpeg?x=1")
        self.assertEqual(big_avatar(NS(avatar_thumb=img("https://p16/t/aa~s:72:72.webp"))), "https://p16/t/aa~s:72:72.webp")
        self.assertEqual(big_avatar(NS()), "")
        link = tl.TelegramLink(NS(recent={"Vorobey": {"avatar": "https://t", "big": "https://p16/l/aa~s.jpeg?x=1"},
                                          "sova": {"avatar": "https://s"}}), "https://bot", "k")
        self.assertEqual(link._avatars(), {})                            # no linked viewers known yet
        link.links = {"vorobey": {}, "sova": {}, "nobody": {}}
        got = link._avatars()
        self.assertEqual(got, {"vorobey": "https://p16/l/aa~s.jpeg?x=1", "sova": "https://s"})
        link.sent_avatars.update({k: (tl.picture(u), time.time()) for k, u in got.items()})
        link.hub.recent["Vorobey"]["big"] = "https://p77/l2/aa~s.jpeg?x=2"   # the same picture, a new link
        self.assertEqual(link._avatars(), {})
        link.hub.recent["Vorobey"]["big"] = "https://p16/l/bb~s.jpeg?x=3"    # a new picture: at once
        self.assertEqual(link._avatars(), {"vorobey": "https://p16/l/bb~s.jpeg?x=3"})


class CustomWordTest(unittest.TestCase):
    def test_viewer_picked_word(self):
        import json as _json
        store = JsonStore(tempfile.mkdtemp())
        g = GuessGame(store)
        g.set_lang("ru")
        ok, word, rnd = g.queue_custom({"id": "a1", "word": "Огурцы", "name": "воробей", "tiktok_id": "Vorobey"})
        self.assertEqual((ok, word, rnd), (True, "огурец", g.round_id + 1))
        self.assertEqual(g.queue_custom({"id": "a2", "word": "кошка", "name": "сова", "tiktok_id": "sova"})[2],
                         g.round_id + 2)
        g.cancel_custom("a2")
        ok, word, rnd = g.queue_custom({"id": "a3", "word": "абырвалг", "name": "сова", "tiktok_id": "sova"})
        self.assertFalse(ok)
        self.assertEqual(g.check_custom({"id": "a4", "word": "Кошки"}), (True, "кошка"))   # checked, not queued
        self.assertEqual([c["id"] for c in g.custom], ["a1"])
        with open(store.path(g.MISSING), encoding="utf-8") as f:
            self.assertEqual(_json.loads(f.readline())["word"], "абырвалг")
        g.tick(time.time()); g.tick(time.time() + 0.01)
        self.assertEqual(g.secret, "огурец")
        self.assertEqual(g.played_custom, ["a1"])
        self.assertEqual(g.custom, [])
        types = [e["type"] for e in g.events]
        self.assertIn("custom_word", types)
        g.on_comment(Viewer("vorobey", "воробей", "", 1), "огурец")      # the picker can't guess it
        self.assertIsNone(g.winner)
        g.ends_at = time.time() + 999
        g.setter_t -= guess_mod.SETTER_TICKER_SEC + 1
        g.tick(time.time())
        self.assertEqual(g.events[-1]["type"], "custom_ticker")
        g.on_comment(Viewer("ivan", "Иван", "", 1), "огурец")
        self.assertEqual(g.winner["name"], "Иван")
        self.assertEqual((g.credits.get("vorobey"), g.unguessed_custom), (None, []))   # found: nothing earned
        self.assertEqual(g.history[-1]["setter"], "воробей")
        g.tick(time.time() + 10**6); g.tick(time.time() + 2 * 10**6); g.tick(time.time() + 3 * 10**6)
        self.assertIsNone(g.setter)                                       # the next round is a normal one

    def test_setter_hints_from_the_bot(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.set_lang("ru")
        g.viewers = {"Vorobey": {"name": "воробей", "avatar": "https://a/v.jpg"}}
        g.queue_custom({"id": "h1", "word": "огурец", "name": "воробей", "tiktok_id": "vorobey"})
        self.assertIsNone(g.setter_status())
        g.tick(time.time()); g.tick(time.time() + 0.01)
        self.assertEqual(g.setter_status(), {"id": "h1", "hints": 0, "tiktok_id": "vorobey", "word": "огурец",
                                             "round": g.round_id, "shown": [], "rejected": []})
        self.assertIsNone(g.snapshot()["setterHints"])
        g.add_setter_hints("other", ["салат"])                            # another round's id: ignored
        g.add_setter_hints("h1", ["салат"])
        g.add_setter_hints("h1", ["салат", "абырвалг", "огурец", "о…"], ["о…"])   # not in the dictionary, the word
        g.add_setter_hints("h1", ["салат", "абырвалг", "о…", "грядка", "лишний"])  # itself: no; "free": no check
        self.assertEqual(g.snapshot()["setterHints"],
                         {"name": "воробей", "avatar": "https://a/v.jpg", "words": ["салат", "о…", "грядка"]})
        self.assertEqual([e["word"] for e in g.events if e["type"] == "setter_hint"], ["салат", "о…", "грядка"])
        st = g.setter_status()
        self.assertEqual((st["hints"], st["shown"], st["rejected"]), (3, ["салат", "о…", "грядка"], ["абырвалг", "огурец"]))
        g.save()
        g2 = GuessGame(g.store)
        g2.set_lang("ru")
        g2.load()
        self.assertEqual(g2.setter_hints, ["салат", "о…", "грядка"])
        g2.setter.pop("avatar")                                           # a round saved before avatars were kept
        g2.viewers = g.viewers
        self.assertEqual(g2.snapshot()["setterHints"]["avatar"], "https://a/v.jpg")
        g.tick(g.ends_at + 0.1)                                           # the round is over: gone
        self.assertIsNone(g.setter_status())
        self.assertIsNone(g.snapshot()["setterHints"])
        g.add_setter_hints("h1", ["поздно"])
        self.assertNotIn("поздно", g.setter_hints)

    def test_viewer_word_nobody_found_stays_secret(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.set_lang("ru")
        g.queue_custom({"id": "b1", "word": "огурец", "name": "воробей", "tiktok_id": "vorobey"})
        g.names = {"vorobey": "Соловей"}                                  # renamed since: the toast uses the new name
        g.tick(time.time()); g.tick(time.time() + 0.01)
        self.assertEqual([e for e in g.events if e["type"] == "custom_word"][-1]["name"], "Соловей")
        g.tick(g.ends_at + 0.1)                                           # timeout
        self.assertIsNone(g.winner)
        self.assertEqual(g.credits.get("vorobey"), 1)                     # the picker earns a hint
        self.assertEqual(g.unguessed_custom, [{"id": "b1", "tiktok_id": "vorobey", "word": "огурец", "lang": "ru"}])
        self.assertIsNone([e for e in g.events if e["type"] == "winner"][-1]["word"])
        self.assertIsNone(g.snapshot()["secretWord"])
        self.assertIsNone(g.snapshot()["lastRound"]["word"])
        self.assertEqual(g.history[-1]["word"], "огурец")                 # kept in the log on disk
        g.tick(g.phase_until + 0.1)                                       # -> reveal
        self.assertIsNone(g.events[-1]["word"])


class RankerPrefetchTest(unittest.TestCase):
    def finish(self, g):
        g.tick(g.ends_at + 0.1)                                    # timeout -> WINNER, next word picked
        self.assertEqual(g.phase, guess_mod.WINNER)

    def test_prefetched_table_is_used(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.set_lang("ru")
        self.assertEqual(g.planned_next()[0], "ru")                 # the first round is planned too
        g.tick(time.time()); g.tick(time.time() + 0.01)
        self.assertEqual(g.rank_source, "local")
        self.finish(g)
        key, word, vh = g.planned_next()
        self.assertEqual((key, vh), ("ru", g.sems["ru"].vocab_hash))
        rank, _ = g.sems["ru"].ranking(word)
        g.put_ranking(key, word, rank.astype("<u2"))               # what the Lambda would return
        g.phase = guess_mod.FINISHED
        g.tick(time.time())
        self.assertEqual((g.secret, g.rank_source), (word, "lambda"))
        self.assertTrue(np.array_equal(g.rank, rank))
        self.assertEqual(int(g.rank[g.sem.index[word]]), 1)
        self.assertEqual(g.ranks, {})

    def test_viewer_word_first_and_local_fallback(self):
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.set_lang("ru")
        g.tick(time.time()); g.tick(time.time() + 0.01)
        self.finish(g)
        g.queue_custom({"id": "c1", "word": "огурец", "name": "воробей", "tiktok_id": "vorobey"})
        self.assertEqual(g.planned_next()[:2], ("ru", "огурец"))
        g.phase = guess_mod.FINISHED
        g.tick(time.time())                                        # no table arrived: computed locally
        self.assertEqual((g.secret, g.rank_source), ("огурец", "local"))

    def test_client_decodes_and_checks_vocab(self):
        import asyncio, base64, gzip
        from app.ranker_client import RankerClient
        rank = np.arange(1, 6, dtype="<u2")
        packed = base64.b64encode(gzip.compress(rank.tobytes())).decode()

        class Resp:
            status_code = 200
            def __init__(self, vocab): self.vocab = vocab
            def json(self): return {"vocab": self.vocab, "rank": packed}

        class Client:
            vocab = "abc"
            def __init__(self, **kw): pass
            async def __aenter__(self): return self
            async def __aexit__(self, *a): pass
            async def post(self, url, json, headers): return Resp(Client.vocab)
        import httpx
        real, httpx.AsyncClient = httpx.AsyncClient, Client
        try:
            c = RankerClient(None, {"ru": "http://x"}, "k")
            self.assertTrue(np.array_equal(asyncio.run(c.fetch("ru-easy", "w", "abc")), rank))
            Client.vocab = "other"                                 # another dictionary version: not used
            self.assertIsNone(asyncio.run(c.fetch("ru", "w", "abc")))
            self.assertIsNone(asyncio.run(c.fetch("fr", "w", "abc")))   # no Lambda for that language
        finally:
            httpx.AsyncClient = real


class NoEmbeddingsTest(unittest.TestCase):
    """The game image has no embeddings: rounds wait for the ranker's table."""
    def setUp(self):
        import shutil
        self.full = GuessGame(JsonStore(tempfile.mkdtemp()))         # the ranker's view (with embeddings)
        self.dir = tempfile.mkdtemp()
        for d in ("ru", "ru-easy"):
            os.makedirs(os.path.join(self.dir, d))
            for f in ("vocab.txt", "meta.json", "secret_nouns.txt"):
                shutil.copy(os.path.join(config.ASSETS_DIR, d, f), os.path.join(self.dir, d, f))
        self.real, config.ASSETS_DIR = config.ASSETS_DIR, self.dir

    def tearDown(self):
        config.ASSETS_DIR = self.real

    def lambda_table(self, g):
        key, word, vh = g.planned_next()
        self.assertEqual(vh, self.full.sems[key].vocab_hash)
        g.put_ranking(key, word, self.full.sems[key].ranking(word)[0].astype("<u2"))
        return word

    def test_waits_for_the_table_and_restores(self):
        store = JsonStore(tempfile.mkdtemp())
        g = GuessGame(store)
        g.set_lang("ru")
        self.assertIsNone(g.sem.emb)
        g.tick(time.time())
        self.assertEqual(g.phase, guess_mod.IDLE)                   # no table yet: the round waits
        word = self.lambda_table(g)
        g.tick(time.time()); g.tick(time.time() + 0.01)
        self.assertEqual((g.phase, g.secret, g.rank_source), (guess_mod.PLAYING, word, "lambda"))
        g.on_comment(Viewer("a", "A", "", 1), g.sem.words[int(g.order[7])])
        self.assertEqual(g.players["a"].best, 8)
        left = g.ends_at - time.time()
        g.save()
        g2 = GuessGame(store)                                       # restart mid-round
        g2.on_activate()
        self.assertTrue(g2.restore_wait)
        g2.on_comment(Viewer("b", "B", "", 1), g.sem.words[3])        # no table: not counted yet
        self.assertNotIn("b", g2.players)
        g2.tick(time.time() + 50)                                   # timers stopped while waiting
        self.assertEqual(g2.phase, guess_mod.PLAYING)
        self.assertEqual(self.lambda_table(g2), word)
        self.assertFalse(g2.restore_wait)
        self.assertAlmostEqual(g2.ends_at - time.time(), left, delta=2)   # the round goes on where it stopped
        g2.on_comment(Viewer("c", "C", "", 1), word)
        self.assertEqual(g2.winner["name"], "C")

    def test_active_game_never_stays_paused(self):
        store = JsonStore(tempfile.mkdtemp())
        g = GuessGame(store)
        g.set_lang("ru")
        g.tick(time.time())
        self.lambda_table(g)
        g.tick(time.time()); g.tick(time.time() + 0.01)
        g.save()
        g2 = GuessGame(store)                                       # restored round, its table never comes
        g2.on_activate()
        now = time.time()
        g2.tick(now)
        g2.tick(now + guess_mod.STUCK_PAUSE_SEC - 1)
        self.assertTrue(g2.snapshot()["paused"])                    # waiting a while is fine
        g2.tick(now + guess_mod.STUCK_PAUSE_SEC + 1)
        self.assertFalse(g2.snapshot()["paused"])                   # then the safety net drops the round
        self.assertFalse(g2.restore_wait)
        self.assertEqual(g2.phase, guess_mod.IDLE)
        self.lambda_table(g2)
        g2.tick(time.time()); g2.tick(time.time() + 0.01)
        self.assertIn(g2.phase, (guess_mod.COUNTDOWN, guess_mod.PLAYING))

    def test_new_live_drops_a_restored_round_waiting_for_its_table(self):
        store = JsonStore(tempfile.mkdtemp())
        g = GuessGame(store)
        g.set_lang("ru")
        g.tick(time.time())
        self.lambda_table(g)
        g.tick(time.time()); g.tick(time.time() + 0.01)
        g.save()
        g2 = GuessGame(store)                                       # the room starts again ...
        g2.on_activate()
        self.assertTrue(g2.restore_wait)
        g2.new_session()                                            # ... on a new LIVE: everything reset
        self.assertFalse(g2.restore_wait)
        self.assertFalse(g2.snapshot()["paused"])                   # not stuck waiting for the old round
        g2.tick(time.time())
        self.lambda_table(g2)
        g2.tick(time.time()); g2.tick(time.time() + 0.01)
        self.assertIn(g2.phase, (guess_mod.COUNTDOWN, guess_mod.PLAYING))


class TelegramPollTest(unittest.TestCase):
    def test_poll_sends_credit_changes_and_unguessed_words(self):
        import asyncio
        from app.hub import Hub
        from app.telegram_link import TelegramLink
        hub = Hub(JsonStore(tempfile.mkdtemp()))
        link = TelegramLink(hub, "http://bot", "k")
        bodies = []

        async def api(path, **body):
            bodies.append(body)
            return {"words": [], "cancel": []}
        link.api = api
        g = hub.games["guess"]
        g.add_credits("vorobey", 2)
        g.unguessed_custom.append({"id": "x", "tiktok_id": "vorobey", "word": "огурец", "lang": "ru"})
        asyncio.run(link.poll())
        self.assertEqual(bodies[-1]["credits"], {"vorobey": 2})
        self.assertEqual(bodies[-1]["unguessed"][0]["word"], "огурец")
        self.assertEqual(bodies[-1]["queue_ids"], [])                      # the game's real queue
        asyncio.run(link.poll())
        self.assertEqual((bodies[-1]["credits"], bodies[-1]["unguessed"]), ({}, []))   # only changes
        hub.comment(Viewer("C.Talin", "ДОН", ""), "привет")                # the nickname as of now
        asyncio.run(link.poll())
        self.assertEqual(bodies[-1]["names"], {"c.talin": "ДОН"})
        asyncio.run(link.poll())
        self.assertEqual(bodies[-1]["names"], {})                          # only new / changed ones
        g.add_credits("vorobey", -2)                                       # spent: the bot hears 0
        asyncio.run(link.poll())
        self.assertEqual(bodies[-1]["credits"], {"vorobey": 0})


class IdentitiesTest(unittest.TestCase):
    """TikTok's chat lost the @id (2026-11-01): one viewer must stay one viewer, found by any of their ids."""

    def setUp(self):
        from app import identities as ids_mod
        self.ids_mod = ids_mod
        self.saved = ids_mod.IDENTITIES
        self.d = tempfile.mkdtemp()
        ids_mod.IDENTITIES = ids_mod.Identities(os.path.join(self.d, "identities.json"))
        self.ids = ids_mod.IDENTITIES

    def tearDown(self):
        self.ids_mod.IDENTITIES = self.saved

    def chat(self, nick, uid):
        return Viewer(nick, nick, "", 1, uid=uid, guessed=True)

    def test_chat_gets_the_known_id(self):
        self.ids.resolve(Viewer("krestik63119", "Krestik", uid="683"))       # a gift / like: the real @id
        v = self.ids.resolve(self.chat("Krestik", "683"))
        self.assertEqual(v.id, "krestik63119")
        self.assertEqual(self.ids.lookup("@KRESTIK63119"), "krestik63119")
        self.assertEqual(self.ids.renames, [])

    def test_stand_in_is_renamed_when_the_real_id_comes(self):
        self.assertEqual(self.ids.resolve(self.chat("Krestik", "683")).id, "Krestik")
        self.assertEqual(self.ids.resolve(Viewer("krestik63119", "Krestik", uid="683")).id, "krestik63119")
        self.assertEqual(self.ids.renames, [(1, "Krestik", "krestik63119")])
        self.assertEqual(self.ids.lookup("krestik"), "krestik63119")        # the old id still finds them
        self.assertEqual(self.ids.resolve(self.chat("Krestik", "683")).id, "krestik63119")

    def test_nicknames_never_collide(self):
        self.ids.resolve(Viewer("ares", "Ares", uid="1"))                    # someone's real @id is "ares"
        self.assertEqual(self.ids.resolve(self.chat("ares", "2")).id, "ares~2")
        self.ids.resolve(self.chat("Masha", "3"))                            # a stand-in "Masha"...
        self.ids.resolve(Viewer("masha", "Masha K", uid="4"))                # ... is somebody else's real @id
        self.assertEqual(self.ids.resolve(self.chat("Masha", "3")).id, "Masha~3")
        self.assertEqual(self.ids.lookup("masha"), "masha")
        self.ids.resolve(self.chat("Kot", "5"))
        self.ids.resolve(self.chat("Kot", "6"))                              # one nickname, two viewers
        self.assertEqual(self.ids.lookup("Kot"), "Kot")                       # found nobody: nothing goes astray
        self.assertEqual(self.ids.resolve(self.chat("Kot", "6")).id, "Kot~6")

    def test_setter_with_an_old_handle_cannot_guess(self):
        self.ids.resolve(Viewer("user49", "Lis", uid="7"))
        self.ids.resolve(Viewer("lisenok", "Lis", uid="7"))                  # changed the @handle
        g = GuessGame(JsonStore(tempfile.mkdtemp()))
        g.set_lang("ru")
        g.queue_custom({"id": "r1", "word": "огурец", "name": "Lis", "tiktok_id": "user49"})   # the bot's old link
        sem = g.sem_for("ru", 2)
        rank = np.arange(1, sem.size + 1, dtype="<u2")                     # the ranker's table, stubbed
        rank[[0, sem.index["огурец"]]] = rank[[sem.index["огурец"], 0]]
        g.put_ranking(g.planned_next()[0], "огурец", rank)
        g.tick(time.time()); g.tick(time.time() + 0.01)
        g.on_comment(Viewer("lisenok", "Lis", uid="7"), "огурец")
        self.assertEqual((g.phase, g.players), (guess_mod.PLAYING, {}))
        self.assertEqual(g.setter_status()["tiktok_id"], "lisenok")
        from app.telegram_link import TelegramLink
        link = TelegramLink(None, "http://bot", "key")
        link.links = {"user49": {}, "other": {}}                             # what the bot keeps
        self.assertEqual(link._moved(), {"user49": "lisenok"})

    def test_saved_and_loaded(self):
        self.ids.resolve(self.chat("Krestik", "683"))
        self.ids.resolve(Viewer("krestik63119", "Krestik", uid="683"))
        self.ids.flush()
        again = self.ids_mod.Identities(os.path.join(self.d, "identities.json"))
        self.assertEqual(again.lookup("Krestik"), "krestik63119")
        self.assertEqual(again.renames_since(0), [(1, "Krestik", "krestik63119")])

    def test_hub_merges_the_room_data(self):
        from app.hub import Hub
        store = JsonStore(tempfile.mkdtemp())
        hub = Hub(store)
        g = hub.games["guess"]
        hub.gift(Viewer("krestik63119", "Krestik", "", 1, uid="683"), "Rose", 3)   # credits on the real @id
        hub.comment(self.chat("Krestik", "683"), "мои подсказки")
        self.assertIn("krestik63119", hub.recent)
        self.assertNotIn("Krestik", hub.recent)
        # a chat-only viewer: hints and stats under the stand-in until their real @id shows up
        hub.comment(self.chat("Masha", "77"), "привет")
        g.add_credits("Masha", 2)
        g.boost_ids.add("Masha")
        g.stats.get("Masha", "Masha")["wins"] = 2
        g.stats.get("mashavrai4444", "Masha")["wins"] = 1
        hub.like(Viewer("mashavrai4444", "Masha", "", uid="77"), 5)
        self.assertEqual(g.credits.get("mashavrai4444"), 2)
        self.assertNotIn("masha", g.credits)
        self.assertIn("mashavrai4444", g.boost_ids)
        self.assertNotIn("Masha", g.stats.players)
        self.assertEqual(g.stats.players["mashavrai4444"]["wins"], 3)
        self.assertEqual(g.add_credits("@Masha", 1), 3)                     # the bot / artisan by the old id
        hub.save_session()
        self.assertEqual(Hub(store).ids_seq, 1)                            # applied once, not again

    def test_backfill_from_live_logs(self):
        import json as _json
        lives = os.path.join(self.d, "rooms", "gw1", "lives")
        os.makedirs(lives)
        rows = [{"t": "2026-10-30T10:00:00.000-05:00", "type": "viewer", "user": {"uid": "683", "id": "krestik63119"}},
                {"t": "2026-11-02T06:50:36.000-05:00", "type": "viewer", "user": {"uid": "77", "id": "Masha"}},
                {"t": "2026-11-02T06:51:00.000-05:00", "type": "balloon", "user": {"uid": "77", "id": "mashavrai4444"}},
                {"t": "2026-11-02T06:52:00.000-05:00", "type": "viewer", "user": {"uid": "683", "id": "Krestik"}}]
        with open(os.path.join(lives, "a.jsonl"), "w", encoding="utf-8") as f:
            f.write("\n".join(_json.dumps(r) for r in rows))
        ids = self.ids_mod.Identities(os.path.join(self.d, "fresh.json"))
        self.assertEqual(ids.lookup("Krestik"), "krestik63119")
        self.assertEqual(ids.lookup("Masha"), "mashavrai4444")
        self.assertEqual({r[1:] for r in ids.renames}, {("Masha", "mashavrai4444"), ("Krestik", "krestik63119")})


if __name__ == "__main__":
    unittest.main()
