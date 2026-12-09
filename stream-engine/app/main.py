"""Entry point: python -m app

One process serves every room (streamer) of the platform. The platform creates, starts and stops
rooms through /internal/*; rooms that were running start again after a restart of the process.
DEV_ROOMS=N creates N simulated rooms with fixed tokens for local testing (dev1 / view1, dev2 / view2...)."""

import asyncio
import os
import signal
import sys

import uvicorn

from . import config
from .rooms import RoomManager
from .server import create_app


async def run():
    manager = RoomManager(config.DATA_DIR)
    for i in range(1, config.DEV_ROOMS + 1):
        rid = f"dev{i}"
        if rid not in manager.rooms:
            manager.upsert(rid, {"simulate": True, "control_token": f"dev{i}", "overlay_token": f"view{i}",
                                 "tg_key": config.TG_GAME_KEY})       # lets the ranker Lambdas answer
        manager.rooms[rid].start()
        print(f"[dev] room {rid}: menu http://localhost:{config.PORT}{config.BASE_PATH}/r/dev{i}/ "
              f"overlay http://localhost:{config.PORT}{config.BASE_PATH}/r/view{i}/guess/")
    manager.restore()
    tasks = []
    if config.TG_APP_ROOM:                         # the Telegram Mini App: its common room, always there and running,
        from .tg_bot import TgBot, new_tg_room     # and the groups' rooms (app/tg_bot.py)
        rid = config.TG_APP_ROOM
        if rid not in manager.rooms:
            new_tg_room(manager, rid)
        if not manager.rooms[rid].running:
            await manager.start(rid)
        manager.tg_bot = TgBot(manager)
        loop = asyncio.get_running_loop()
        tasks += [loop.create_task(manager.tg_bot.setup()), loop.create_task(manager.tg_bot.reaper())]
        print(f"[tg-app] room {rid}: page http://localhost:{config.PORT}{config.BASE_PATH}/tg/")
    if config.WEB_APP_ROOM:                        # the site's browser game: one permanent room (app/web_app.py)
        from .tg_bot import new_tg_room
        if config.WEB_APP_ROOM not in manager.rooms:
            new_tg_room(manager, config.WEB_APP_ROOM)
        if not manager.rooms[config.WEB_APP_ROOM].running:
            await manager.start(config.WEB_APP_ROOM)
        print(f"[web-app] room {config.WEB_APP_ROOM}")
    bonuses = asyncio.get_running_loop().create_task(manager.bonus_sync())   # noqa: F841 (kept alive)
    server = uvicorn.Server(uvicorn.Config(create_app(manager), host=config.HOST, port=config.PORT,
                                           log_level="warning", ws_ping_interval=20))
    print(f"[engine] {len(manager.rooms)} rooms, listening on {config.HOST}:{config.PORT}")
    # uvicorn catches SIGTERM / Ctrl+C and, when serve() returns, raises the signal again with the
    # handler that was there before it: with the default one the process dies before the final save
    # below (a restart lost the last second - a round that had just started). A no-op handler here
    # lets the shutdown go on to stop_all().
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, lambda *_: None)
    try:
        await server.serve()                       # returns on SIGTERM / Ctrl+C
    finally:
        # stop taking events, final save, remember which rooms ran (they start again after a restart)
        await manager.stop_all()
        print("stopped, state saved.")
        sys.stdout.flush()
        os._exit(0)                                # right away: the TikTok clients can keep the loop alive


def main():
    from .logfile import install
    install(config.DATA_DIR)                     # the log also goes to data/logs/YYYY-MM-DD.log
    asyncio.run(run())
    sys.stdout.flush()
    os._exit(0)


if __name__ == "__main__":
    main()
