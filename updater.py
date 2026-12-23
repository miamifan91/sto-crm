"""Оновлення CRM з відкритого репозиторію GitHub.

Нова версія лягає поруч, у versions/<номер>, стара лишається на місці. Перемикає їх run.py:
якщо нова не запустилася, він сам повертає попередню. Папку data оновлення не чіпає.
"""
import io
import json
import os
import re
import shutil
import threading
import time
import urllib.request
import zipfile

REPO = "miamifan91/sto-crm"
INFO_URL = os.environ.get("STO_UPDATE_INFO", "https://raw.githubusercontent.com/%s/main/version.json" % REPO)
ZIP_URL = os.environ.get("STO_UPDATE_ZIP", "https://codeload.github.com/%s/zip/refs/tags/v{version}" % REPO)
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.environ.get("STO_ROOT", "")            # задає run.py; без нього оновлення вимкнені
VERSIONS = os.path.join(ROOT, "versions")
STATE = os.path.join(VERSIONS, "state.json")
RESTART = 42                                     # код виходу «перезапусти мене»
CHECK_EVERY = 1800
MAX_SIZE = 50 * 1024 * 1024
NEEDED = ("server.py", "calc.py", "updater.py", "version.json", "static/index.html", "static/app.js")

_lock = threading.Lock()
_cache = {"at": 0, "info": None, "error": ""}


def parse(v):
    if not re.fullmatch(r"\d{1,4}(\.\d{1,4}){2}", str(v)):
        raise ValueError("Невірний номер версії")
    return tuple(int(x) for x in v.split("."))


def read_info(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


VERSION = read_info(os.path.join(HERE, "version.json"))["version"]


def load_state():
    try:
        return read_info(STATE)
    except (OSError, ValueError):
        return {"current": "", "previous": "", "confirmed": True, "bad": []}


def save_state(s):
    os.makedirs(VERSIONS, exist_ok=True)
    with open(STATE + ".tmp", "w", encoding="utf-8") as f:
        json.dump(s, f)
        f.flush()
        os.fsync(f.fileno())
    os.replace(STATE + ".tmp", STATE)


def enabled():
    # у папці розробника (.git) оновлення затерло б робочий код
    return bool(ROOT) and not os.path.exists(os.path.join(ROOT, ".git"))


def fetch(url, limit):
    req = urllib.request.Request(url, headers={"User-Agent": "sto-crm-updater", "Cache-Control": "no-cache"})
    with urllib.request.urlopen(req, timeout=20) as r:
        data = r.read(limit + 1)
    if len(data) > limit:
        raise ValueError("Файл оновлення завеликий")
    return data


def check(force=False):
    """Чи є новіша версія. Без інтернету CRM працює як завжди."""
    res = {"version": VERSION, "enabled": enabled(), "available": None, "notes": [], "error": "",
           "failed": load_state()["bad"][-1:] if ROOT else []}
    if not res["enabled"]:
        return res
    with _lock:
        if force or time.time() - _cache["at"] > CHECK_EVERY:
            _cache["at"] = time.time()
            try:
                info = json.loads(fetch(INFO_URL, 100000).decode("utf-8"))
                parse(info["version"])
                _cache.update(info=info, error="")
            except Exception as e:  # noqa
                _cache.update(info=None, error="Не вдалося перевірити оновлення: %s" % e)
        info, res["error"] = _cache["info"], _cache["error"]
    if info and parse(info["version"]) > parse(VERSION) and info["version"] not in load_state()["bad"]:
        res["available"] = info["version"]
        res["notes"] = [str(n) for n in info.get("notes") or []]
    return res


def install(before):
    """Завантажити, перевірити і поставити нову версію поруч. before() робить копію бази."""
    new = check(force=True)
    v = new["available"]
    if not v:
        raise ValueError(new["error"] or "Нової версії немає")
    try:
        z = zipfile.ZipFile(io.BytesIO(fetch(ZIP_URL.format(version=v), MAX_SIZE)))
    except (OSError, zipfile.BadZipFile) as e:
        raise ValueError("Не вдалося завантажити оновлення: %s" % e)
    tmp, dst = os.path.join(VERSIONS, "tmp"), os.path.join(VERSIONS, v)
    with _lock:
        shutil.rmtree(tmp, ignore_errors=True)
        total = 0
        for i in z.infolist():
            name = i.filename.partition("/")[2]          # архів GitHub має одну верхню папку
            if not name or i.is_dir():
                continue
            path = os.path.abspath(os.path.join(tmp, name))
            total += i.file_size
            if not path.startswith(os.path.abspath(tmp) + os.sep) or total > MAX_SIZE:
                raise ValueError("Пошкоджений архів оновлення")
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "wb") as f:
                f.write(z.read(i))
        if any(not os.path.isfile(os.path.join(tmp, n)) for n in NEEDED) \
                or read_info(os.path.join(tmp, "version.json"))["version"] != v:
            raise ValueError("Архів оновлення неповний, спробуйте пізніше")
        before()
        shutil.rmtree(dst, ignore_errors=True)
        os.replace(tmp, dst)
        s = load_state()
        # попередня - та, що працює зараз ("" - версія з основної папки)
        s.update(previous=VERSION if os.path.dirname(HERE) == os.path.abspath(VERSIONS) else "",
                 current=v, confirmed=False)
        save_state(s)
    return {"ok": True, "version": v}
