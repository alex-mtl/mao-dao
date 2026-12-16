"""Who is who on TikTok, for all rooms: the numeric user id (never changes) -> the @unique_id the games key
everything by (hint credits, boosts, wins, the Telegram link, the setter's word).

Since 2026-11-01 TikTok sends chat messages without the @unique_id (only the nickname and the numeric id), while
gifts, likes and joins still carry it. So every event's viewer goes through resolve(): an id known for its numeric
id replaces whatever the event brought. A viewer seen only in the chat so far gets their nickname as a stand-in id;
when their real @id shows up (a like, a gift, a join) the stand-in is renamed to it - renames() hands the rooms
the old -> new pairs, so their data is merged into one viewer, never kept twice. A changed @handle is renamed the
same way. lookup() finds the current id by any id the viewer ever had (an old handle, a stand-in).

Kept in SQLite, DATA_DIR/identities.db (in this process, no server): viewer(uid, id = current id, real = from
TikTok's @id), alias(key = every id a viewer ever had, lower case, -> uid), rename(seq, old, new). Only the renames
are held in memory, the viewers are read by index - they are many and grow with every LIVE. The hubs' saver commits
(at most once a second). Before 2026-12-16 all of it was identities.json, read once into a new database and then
left as it was."""

import json
import os
import sqlite3
import threading

from . import config

RENAMES_KEPT = 20000
AMBIGUOUS = "?"                                  # alias of a nickname several viewers have


SCHEMA = """
create table if not exists viewer(uid text primary key, id text not null, real integer not null) without rowid;
create table if not exists alias(key text primary key, uid text not null) without rowid;
create table if not exists rename(seq integer primary key, old text not null, new text not null);
"""


class Identities:
    def __init__(self, path=None):
        """path: the old JSON file; the database is beside it, the same name with .db"""
        path = path or os.path.join(config.DATA_DIR, "identities.json")
        self.path = os.path.splitext(path)[0] + ".db"
        os.makedirs(os.path.dirname(self.path) or ".", exist_ok=True)
        self.lock = threading.RLock()                # the platform's calls come from worker threads
        fresh = not os.path.exists(self.path)
        if fresh and os.path.exists(path):
            self._import(path)
            fresh = False
        self.db = self._open(self.path)
        self.renames = [tuple(r) for r in self.db.execute("select seq, old, new from rename order by seq")]
        self.seq = self.renames[-1][0] if self.renames else 0
        if fresh:
            self.backfill(os.path.join(os.path.dirname(self.path), "rooms"))
            self.flush()

    @staticmethod
    def _open(path):
        db = sqlite3.connect(path, check_same_thread=False)
        db.execute("pragma journal_mode=wal")
        db.execute("pragma synchronous=normal")
        db.executescript(SCHEMA)
        db.commit()
        return db

    def _import(self, path):
        """once: the JSON registry into a new database, which appears only when it holds everything"""
        with open(path, encoding="utf-8") as f:      # unreadable: fail loudly, never start over empty
            d = json.load(f)
        tmp = self.path + ".new"
        for leftover in (tmp, tmp + "-wal", tmp + "-shm"):
            if os.path.exists(leftover):
                os.remove(leftover)
        db = self._open(tmp)
        db.executemany("insert into viewer values(?, ?, ?)",
                       ((uid, v["id"], int(v["real"])) for uid, v in d.get("uids", {}).items()))
        db.executemany("insert into alias values(?, ?)", d.get("alias", {}).items())
        db.executemany("insert into rename values(?, ?, ?)", d.get("renames", []))
        db.commit()
        db.execute("pragma journal_mode=delete")     # everything into the one file before it is moved
        db.close()
        os.replace(tmp, self.path)
        print(f"[ids] imported {len(d.get('uids', {}))} viewers, {len(d.get('alias', {}))} ids from JSON")

    def _viewer(self, uid):
        """(current id, real) of a numeric id, or None"""
        r = self.db.execute("select id, real from viewer where uid = ?", (uid,)).fetchone()
        return (r[0], bool(r[1])) if r else None

    def _owner(self, vid):
        """the numeric id an id (any the viewer ever had) belongs to, or None"""
        r = self.db.execute("select uid from alias where key = ?", (vid.lower(),)).fetchone()
        return r[0] if r else None

    def _put(self, uid, vid, real):
        self.db.execute("insert or replace into viewer values(?, ?, ?)", (uid, vid, int(real)))

    REAL_KINDS = {"gift", "balloon", "plane", "snowball", "cake"}   # their viewer came from a like or a gift

    def backfill(self, rooms_dir):
        """once: who is who from every room's LIVE logs (rooms/*/lives/*.jsonl: {"uid", "id", "name"} of each viewer),
        in time order. An id is the real @id when it came with a like / gift or differs from the nickname (the chat's
        stand-in is the nickname itself; TikTok dropped the @id from some chat messages even before 2026-11-01).
        Every stand-in the rooms may keep data under becomes a rename to the viewer's id, so the rooms merge it."""
        import glob
        from datetime import datetime
        from types import SimpleNamespace
        seen = []
        for path in glob.glob(os.path.join(rooms_dir, "*", "lives", "*.jsonl")):
            try:
                with open(path, encoding="utf-8") as f:
                    for line in f:
                        try:
                            r = json.loads(line)
                            t = datetime.fromisoformat(r["t"])
                        except (ValueError, KeyError, TypeError):
                            continue
                        u = r.get("user")              # the event's own viewer (a winner's uid is looked up by id)
                        if isinstance(u, dict) and u.get("uid") and u.get("id"):
                            real = (r.get("type") in self.REAL_KINDS and not r.get("manual")) \
                                or str(u["id"]) != str(u.get("name") or u["id"])
                            seen.append((t, str(u["uid"]), str(u["id"]), real))
            except OSError:
                continue
        seen.sort(key=lambda x: x[0])
        stand_ins = {}                                   # nickname used as an id -> the numeric ids that used it
        for _, uid, vid, real in seen:
            self.resolve(SimpleNamespace(uid=uid, id=vid, guessed=not real))
            if not real:
                stand_ins.setdefault(vid.lower(), set()).add(uid)
        renamed = {r[1] for r in self.renames}
        for vid, uid, _real in {(vid, uid, real) for _, uid, vid, real in seen if not real}:
            now = self._viewer(uid)[0]
            # one viewer only ever had this nickname (two Mashas: whose data is it? left as it is)
            if now != vid and vid not in renamed and stand_ins[vid.lower()] == {uid} and \
                    self._owner(vid) in (None, uid):
                renamed.add(vid)
                self._rename(vid, now)
        count = self.db.execute("select count(*) from viewer").fetchone()[0]
        print(f"[ids] backfill: {count} viewers, {len(self.renames)} renames from {len(seen)} records")

    def resolve(self, v):
        """the viewer's current id into v.id (v.guessed: the event had no @id, v.id is the nickname)"""
        uid = str(getattr(v, "uid", "") or "")
        if not uid or not v.id:
            if v.id:
                v.id = self.lookup(v.id)
            return v
        with self.lock:
            known = self._viewer(uid)
            guessed = getattr(v, "guessed", False)
            if known is None:
                vid = v.id if not guessed else self._stand_in(v.id, uid)
                if not guessed:
                    self._evict(vid, uid)
                self._put(uid, vid, not guessed)
                self._alias(vid, uid)
            elif not guessed and known[0] != v.id:        # the real @id: first time (a stand-in so far) or a new handle
                self._rename(known[0], v.id)
                self._evict(v.id, uid)
                self._put(uid, v.id, True)
                self._alias(v.id, uid)
            elif not guessed and not known[1]:
                self._put(uid, known[0], True)
            if guessed:                                   # the nickname finds them too - while nobody else has it
                owner = self._owner(v.id)
                if owner is None:
                    self._alias(v.id, uid)
                elif owner not in (uid, AMBIGUOUS) \
                        and (self._viewer(owner) or ("",))[0].lower() != v.id.lower():
                    self._alias(v.id, AMBIGUOUS)          # two viewers, one nickname: it finds nobody
            v.id = self._viewer(uid)[0]
        return v

    def _evict(self, vid, uid):
        """vid is uid's real @id now: another viewer who had it as a stand-in (their nickname) gets a new one"""
        other = self._owner(vid)
        o = self._viewer(other) if other and other != uid else None
        if o and o[0].lower() == vid.lower() and not o[1]:
            new = f"{o[0]}~{other[-6:]}"
            self._put(other, new, False)
            self._alias(new, other)

    def lookup(self, vid):
        """the current id of a viewer by any id they ever had; unknown ids come back as they are"""
        with self.lock:
            uid = self._owner(str(vid or "").strip().lstrip("@"))
            known = self._viewer(uid) if uid else None
        return known[0] if known else vid

    def renames_since(self, seq):
        return [r for r in self.renames if r[0] > seq]

    def _stand_in(self, nick, uid):
        """the nickname as the id until the real @id comes - unless it is someone else's id (theirs or a stand-in)"""
        owner = self._owner(nick)
        return nick if owner in (None, uid) else f"{nick}~{uid[-6:]}"

    def _alias(self, vid, uid):
        if self._owner(vid) != uid:
            self.db.execute("insert or replace into alias values(?, ?)", (vid.lower(), uid))

    def _rename(self, old, new):
        self.seq += 1
        self.renames.append((self.seq, old, new))
        del self.renames[:-RENAMES_KEPT]
        self.db.execute("insert into rename values(?, ?, ?)", (self.seq, old, new))
        self.db.execute("delete from rename where seq <= ?", (self.seq - RENAMES_KEPT,))
        print(f"[ids] {old} -> {new}")

    def flush(self):
        with self.lock:
            if self.db.in_transaction:
                self.db.commit()


IDENTITIES = None


def identities():
    """One registry for the whole process (all rooms)."""
    global IDENTITIES
    if IDENTITIES is None:
        IDENTITIES = Identities()
    return IDENTITIES
