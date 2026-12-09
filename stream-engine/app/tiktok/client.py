"""TikTok LIVE connection. No game logic here: it turns TikTok events into
Viewer + text/gift/join/follow calls on the hub, and keeps the connection alive."""

import asyncio
import re
import time
from collections import deque

from .. import config
from ..games.base import Viewer
from ..identities import identities
from ..room_prefs import catalog
from . import battles as battle_events


_seen_scenes = set()      # badge scene names already logged (to learn which one is the team badge)


def viewer_of(user):
    real = getattr(user, "unique_id", None) or getattr(user, "display_id", None)
    uid = str(real or getattr(user, "nickname", None) or "anon")
    name = (getattr(user, "nickname", None) or uid)[:40]
    avatar = ""
    try:
        urls = user.avatar_thumb.url_list or []
        avatar = next((u for u in urls if u.startswith("https://")), "")
    except Exception:
        pass
    follows = -1
    try:
        fi = getattr(user, "follow_info", None)
        if fi is not None:
            follows = int(getattr(fi, "follow_status", 0) or 0)
    except Exception:
        pass
    fan = 0
    try:
        fan = int(getattr(user, "member_level", None) or 0)   # the team (fan club) badge's level
    except Exception:
        pass
    if not fan:                                            # member_level stays 0: read the team badge (scene FANS)
        try:
            infos = user._get_all_badge_info()
            for scene, lvl in infos:
                if "FAN" in scene and str(lvl).isdigit():
                    fan = max(fan, int(lvl))
            if infos and not _seen_scenes.issuperset(s for s, _ in infos):
                _seen_scenes.update(s for s, _ in infos)
                print(f"[badges] scenes seen: {sorted(_seen_scenes)} (e.g. {infos})")
        except Exception:
            pass
    num = ""
    try:
        num = str(int(getattr(user, "id", 0) or 0) or "")             # the numeric user id: stable
    except Exception:
        pass
    return Viewer(uid, name, avatar, follows, fan, num, str(getattr(user, "nickname", None) or ""), big_avatar(user),
                  guessed=not real)


def big_avatar(user):
    """the largest avatar TikTok sent, a JPEG one first (the bot shows it as a Telegram photo; the thumb is 72 px
    and webp), "" if none"""
    for field in ("avatar_large", "avatar_medium", "avatar_thumb"):
        try:
            urls = [u for u in (getattr(user, field).url_list or []) if u.startswith("https://")]
        except Exception:
            continue
        if urls:
            return next((u for u in urls if re.search(r"\.jpe?g(\?|$)", u)), urls[0])
    return ""


def emote_image(emote):
    img = getattr(emote, "image", None)
    return next(iter(getattr(img, "m_urls", None) or getattr(img, "url_list", None) or []), "")


def sent_at(event):
    """When the viewer sent it (TikTok create_time, seconds) or None."""
    ct = getattr(getattr(event, "common", None), "create_time", 0) or 0
    if ct > 1e12:
        ct /= 1000
    return ct or None


def key_refused(error):
    """True when the Euler Sign API refused the key itself (401/403 "The provided API Key is invalid.")"""
    status = getattr(getattr(error, "response", None), "status_code", None)
    return type(error).__name__ == "SignAPIError" and status in (401, 403)


class TikTokConnector:
    def __init__(self, hub, username, sign_api_key=None):
        self.hub = hub
        self.username = username
        self.sign_api_key = sign_api_key          # the room's own Euler key (None: anonymous signing)
        self.stopping = False                     # set by the room's stop: never reconnect after it
        self.offline_since = time.time()          # no LIVE since (None while connected)
        self.on_give_up = None                    # called when there's no LIVE for LIVE_WAIT_SEC
        self.on_key = None                        # on_key(False): Euler refused the key; on_key(True): connected with it
        self.seen = deque(maxlen=5000)            # msg ids: drop duplicates
        self.seen_set = set()
        # Chat history TikTok replays on (re)connect: anything sent before the app started is
        # old; after a reconnect, messages sent during the gap are kept (already-seen ones are
        # dropped by msg id), so nothing typed during a short disconnect is lost.
        self.cutoff = time.time() - 3

    def _fresh(self, event):
        """False for chat history from before the app started and for duplicate messages."""
        common = getattr(event, "common", None)
        ct = getattr(common, "create_time", 0) or 0
        if ct > 1e12:
            ct /= 1000
        if ct and ct < self.cutoff:
            if config.LOG_CHAT:
                print(f"[chat] skipped old message ({type(event).__name__})")
            return False
        mid = getattr(common, "msg_id", 0)
        if mid:
            if mid in self.seen_set:
                if config.LOG_CHAT:
                    print(f"[chat] skipped duplicate ({type(event).__name__})")
                return False
            if len(self.seen) == self.seen.maxlen:
                self.seen_set.discard(self.seen[0])
            self.seen.append(mid)
            self.seen_set.add(mid)
        return True

    async def run_forever(self):
        from TikTokLive.client.errors import UserOfflineError
        while not self.stopping:
            was_live = False
            try:
                await self._run_once()
                print("[tiktok] disconnected")
                was_live = True
                self.offline_since = time.time()      # the LIVE ended (or dropped): waiting again
            except UserOfflineError:
                print(f"[tiktok] @{self.username} is not live yet, retry in {config.RECONNECT_SEC:.0f}s")
                self.hub.live_ended()
            except Exception as e:
                if self.stopping:                     # TikTokLive turns the cancel into its own error
                    break
                print(f"[tiktok] error: {type(e).__name__}: {e}")
                if self.sign_api_key and key_refused(e) and self.on_key:
                    self.on_key(False)                # the streamer's panel asks for a new key
                was_live = self.hub.tiktok_status == "connected"
            self.hub.tiktok_status = "offline"
            if self.offline_since and time.time() - self.offline_since >= config.LIVE_WAIT_SEC:
                print(f"[tiktok] no LIVE of @{self.username} for {config.LIVE_WAIT_SEC / 60:.0f} min: the room stops")
                if self.on_give_up:
                    self.on_give_up()
                break
            await asyncio.sleep(2 if was_live else config.RECONNECT_SEC)   # dropped mid-stream: come back fast

    async def _run_once(self):
        from TikTokLive import TikTokLiveClient
        from TikTokLive.events import (CommentEvent, ConnectEvent, EmoteChatEvent, FollowEvent, GiftEvent,
                                       JoinEvent, LikeEvent)

        kwargs = {"web_kwargs": {"signer_kwargs": {"sign_api_key": self.sign_api_key}}} if self.sign_api_key else {}
        client = TikTokLiveClient(unique_id=self.username, **kwargs)
        hub = self.hub

        def safe(fn):
            async def handler(event):
                try:
                    if self._fresh(event):
                        fn(event)
                except Exception as e:            # never kill the listener on a bad event
                    print(f"[tiktok] handler error ({fn.__name__}): {type(e).__name__}: {e}")
            return handler

        @client.on(ConnectEvent)
        async def on_connect(event):
            hub.tiktok_status = "connected"
            self.offline_since = None
            print(f"[tiktok] connected to @{self.username} LIVE")
            if self.sign_api_key and self.on_key:
                self.on_key(True)
            try:                                          # the host's numeric id: their chat (no @id) is the host's
                owner = (getattr(client, "room_info", None) or {}).get("owner") or {}
                oid = str(owner.get("id_str") or owner.get("id") or "")
                hub.set_host_uid(oid)                     # which side of a battle is the host's
                if oid:
                    identities().resolve(Viewer(self.username, self.username, uid=oid))
            except Exception as e:
                print(f"[tiktok] host id unknown: {type(e).__name__}")
            hub.new_live(str(getattr(client, "room_id", None) or ""))
            if catalog().needs_refresh():                 # every gift's price and image, once a day (all rooms)
                asyncio.get_running_loop().create_task(refresh_gifts())

        async def refresh_gifts():
            try:
                catalog().refresh_from_tiktok((await client.web.fetch_gift_list()).get("gifts"))
            except Exception as e:
                print(f"[gifts] TikTok gift list failed: {type(e).__name__}")

        def comment(event):
            v, text = viewer_of(event.user), (getattr(event, "comment", "") or "")[:200]
            ts = sent_at(event)
            emotes = [e.emote for e in getattr(event, "emotes", None) or [] if getattr(e, "emote", None)]
            if emotes and not re.sub(r"\[[^\]]*\]", "", text).strip():     # club emotes only, no words
                emote_chat(v, emotes, ts)
                return
            if config.LOG_CHAT:
                lag = f" +{time.time() - ts:.0f}s" if ts else ""
                print(f"[chat] {v.name} (@{v.id}) follow={v.follows} fan={v.fan}{lag}: {text!r}")
            hub.comment(v, text, ts)

        def emote_chat(v, emotes, ts):
            found = [(str(e.emote_id), emote_image(e)) for e in emotes if getattr(e, "emote_id", "")]
            if found:
                print(f"[emote] {v.name} (@{v.id}): {' '.join(i for i, _ in found)}")
                hub.emote(v, found, ts)

        def emote(event):
            emote_chat(viewer_of(event.user), list(getattr(event, "emote_list", None) or []), sent_at(event))

        def join(event):
            hub.join(viewer_of(event.user))

        streaks = {}                              # (user, gift) -> combo in progress: how many already counted

        def gift(event):
            v = viewer_of(event.user)
            name = getattr(event.gift, "name", "") or "Gift"
            coins = int(getattr(event.gift, "diamond_count", 0) or 0)       # price in coins (TikTok: "diamonds")
            img = getattr(event.gift, "image", None)
            image = next(iter(getattr(img, "m_urls", None) or getattr(img, "url_list", None) or []), "")
            count = int(getattr(event, "repeat_count", 1) or 1)
            streaking = bool(event.streaking)
            # the receiver: the host, or someone else on the stream (a guest / co-host in a multi-guest live)
            to_user = getattr(event, "to_user", None)
            to = str(getattr(to_user, "unique_id", "") or "") if to_user else ""
            if to:                                        # the receiver's numeric id -> @id (the host's chat has no @id)
                identities().resolve(viewer_of(to_user))
            if config.LOG_CHAT:
                print(f"[gift] event {v.name}: {name} x{count} ({coins} coins) streaking={streaking} to=@{to or '-'}")
            # act on the first event at once (TikTok sends the combo's end 3-5 s later); later events of the
            # same combo bring only the new gifts (repeat_count grows), marked as repeats: no second "thanks"
            key = (v.id, name)
            st = streaks.get(key)
            if st and st.get("timer"):
                st["timer"].cancel()
            first = st is None or count < st["sent"]          # a new combo (the old one's end never came)
            if first:
                st = streaks[key] = {"sent": 0}
            part = count - st["sent"]
            if part > 0:
                st["sent"] = count
                print(f"[gift] {v.name}: {name} x{part}" + (" (combo)" if not first else "") + (f" -> @{to}" if to else ""))
                hub.gift(v, name, part, to=to, repeat=not first, coins=coins, image=image)
            if streaking:                         # forget the combo if its end never arrives
                st["timer"] = asyncio.get_running_loop().call_later(10, streaks.pop, key, None)
            else:
                streaks.pop(key, None)

        def follow(event):
            hub.follow(viewer_of(event.user))

        def like(event):
            v, n = viewer_of(event.user), max(1, int(getattr(event, "count", 1) or 1))
            if config.LOG_CHAT:
                print(f"[like] {v.name} (@{v.id}) +{n}")
            hub.like(v, n)

        client.on(CommentEvent)(safe(comment))
        client.on(EmoteChatEvent)(safe(emote))
        client.on(JoinEvent)(safe(join))
        client.on(GiftEvent)(safe(gift))
        client.on(FollowEvent)(safe(follow))
        client.on(LikeEvent)(safe(like))

        # Listen mode: subscriptions, shares and the battles. The event classes differ between TikTokLive versions,
        # so each is looked up by name and skipped when this version lacks it.
        from TikTokLive import events as tl_events

        def subscribe(event):
            user = getattr(event, "user", None)
            if user is not None:
                hub.subscribe(viewer_of(user), int(getattr(event, "sub_month", 0) or 0))

        def share(event):
            user = getattr(event, "user", None)
            if user is not None:
                hub.share(viewer_of(user))

        def battle(event):
            hub.battle(battle_events.battle_info(event))

        def armies(event):
            hub.battle(battle_events.armies_info(event))

        for name, fn in (("SubNotifyEvent", subscribe), ("SubscribeEvent", subscribe), ("ShareEvent", share),
                         ("LinkMicBattleEvent", battle), ("LinkMicArmiesEvent", armies)):
            cls = getattr(tl_events, name, None)
            if cls is not None:
                client.on(cls)(safe(fn))

        # TikTok often blocks the profile-HTML lookup the library uses by default
        # ("you might be blocked") and then reports the user offline; the API lookup works.
        rid = None
        try:
            rid = await client.web.fetch_room_id_from_api(self.username)
        except Exception as e:
            print(f"[tiktok] room id via API failed ({type(e).__name__}), trying HTML")
        print(f"[tiktok] connecting to @{self.username} (room {rid or '?'}) ...")
        # Watchdog: TikTok's socket can stall without closing (no error, no "disconnected"). Every frame counts as a
        # sign of life (WebsocketResponseEvent: also viewer counts, pings); SILENCE_SEC without any = reconnect.
        self.last_rx = time.time()

        async def beat(event):
            self.last_rx = time.time()

        client.on(tl_events.WebsocketResponseEvent)(beat)
        task = asyncio.ensure_future(client.connect(room_id=rid))
        try:
            while not task.done():
                await asyncio.wait({task}, timeout=10)
                if not task.done() and config.SILENCE_SEC and time.time() - self.last_rx > config.SILENCE_SEC:
                    print(f"[tiktok] silent for {time.time() - self.last_rx:.0f}s: reconnecting")
                    try:
                        await client.disconnect()
                    except Exception:
                        pass
                    try:
                        await asyncio.wait_for(asyncio.shield(task), 10)
                    except BaseException:
                        task.cancel()
                    return                            # run_forever opens a new connection
            task.result()                             # the connection's own error, if any
        except asyncio.CancelledError:                # the room was stopped: close the connection
            task.cancel()
            try:
                await client.disconnect()
            except Exception:
                pass
            raise
