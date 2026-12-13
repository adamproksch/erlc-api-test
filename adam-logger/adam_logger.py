# Drop-in logger for Python bots (discord.py etc). No extra installs needed.
# Usage — at the top of your main file:
#   from adam_logger import start_logger
#   start_logger("msrp-bot")   # reads LOG_KEY env var; does nothing if LOG_KEY is not set
# Captures everything sent through `logging` (discord.py uses it), print() errors, crashes, plus a 60s heartbeat.

import json, logging, sys, threading, time, traceback, urllib.request

_queue, _lock = [], threading.Lock()
_cfg = {}

def _send(logs):
    try:
        req = urllib.request.Request(
            _cfg["url"].rstrip("/") + "/ingest",
            data=json.dumps({"app": _cfg["app"], "kind": _cfg.get("kind", "bot"), "logs": logs}).encode(),
            headers={"Content-Type": "application/json", "x-log-key": _cfg["key"], "User-Agent": "adam-logger/1.0 (+https://api.adamproksch.com)"},
            method="POST",
        )
        urllib.request.urlopen(req, timeout=5)
    except Exception:
        pass  # never crash the bot over logging

def _flush():
    global _queue
    with _lock:
        batch, _queue = _queue, []
    if batch:
        _send(batch)

def _push(level, message, stack=None, source=None):
    with _lock:
        _queue.append({"level": level, "message": str(message)[:5000], "stack": stack, "source": source, "ts": int(time.time() * 1000)})

class _Handler(logging.Handler):
    MAP = {"DEBUG": "debug", "INFO": "info", "WARNING": "warn", "ERROR": "error", "CRITICAL": "fatal"}
    def emit(self, record):
        stack = "".join(traceback.format_exception(*record.exc_info)) if record.exc_info else None
        _push(self.MAP.get(record.levelname, "info"), record.getMessage(), stack, record.name)

def _loop(interval, fn):
    while True:
        time.sleep(interval)
        fn()

def start_logger(app=None, url=None, key=None, kind="bot", level=logging.INFO, heartbeat=60, flush_every=3):
    import os
    url = url or os.getenv("LOG_URL", "https://api.adamproksch.com"); key = key or os.getenv("LOG_KEY"); app = app or os.getenv("LOG_APP")
    if not (url and key and app):
        return logging.getLogger(app or "app")
    if _cfg.get("started"): return logging.getLogger(app)
    _cfg.update(url=url, key=key, app=app, kind=kind, started=True)

    root = logging.getLogger()
    handler = _Handler(level)
    root.addHandler(handler)
    # keep the app's own logging.basicConfig() working (it no-ops if root already has a handler)
    _orig_basic = logging.basicConfig
    def _basic(**kw):
        root.removeHandler(handler); _orig_basic(**kw); root.addHandler(handler)
    logging.basicConfig = _basic

    def _crash(exc_type, exc, tb):
        _push("fatal", f"{exc_type.__name__}: {exc}", "".join(traceback.format_exception(exc_type, exc, tb)), "crash")
        _flush()
        sys.__excepthook__(exc_type, exc, tb)
    sys.excepthook = _crash
    threading.excepthook = lambda a: _crash(a.exc_type, a.exc_value, a.exc_traceback)

    _send([])  # first heartbeat
    threading.Thread(target=_loop, args=(flush_every, _flush), daemon=True).start()
    threading.Thread(target=_loop, args=(heartbeat, lambda: _send([])), daemon=True).start()
    return logging.getLogger(app)

# Tip for discord.py: errors inside commands/events are logged via `logging`, so they're captured automatically.
# For slash command errors, add: logging.getLogger(app).exception("Command failed") in your error handler.
