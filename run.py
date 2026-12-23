#!/usr/bin/env python3
"""Запуск CRM. Стежить за сервером, перемикає версії після оновлення і повертає
попередню, якщо нова не запустилася. Цей файл оновленнями не змінюється."""
import os
import subprocess
import sys
import time
import urllib.request
import webbrowser

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
os.environ["STO_ROOT"] = ROOT
import updater  # noqa: E402

DEMO = "--demo" in sys.argv
PORT = int(os.environ.get("STO_PORT", "8091" if DEMO else "8090"))
os.environ["STO_PORT"] = str(PORT)
os.environ.setdefault("STO_DATA", os.path.join(ROOT, "data-demo" if DEMO else "data"))
URL = "http://localhost:%d" % PORT
PORT_BUSY = 3


def running():
    try:
        with urllib.request.urlopen("http://127.0.0.1:%d/api/state?limit=1" % PORT, timeout=3) as r:
            return r.status == 200
    except OSError:
        return False


def healthy(proc, timeout=30):
    end = time.time() + timeout
    while time.time() < end and proc.poll() is None:
        if running() and proc.poll() is None:
            return True
        time.sleep(0.3)
    return False


def main():
    opened = "--no-browser" in sys.argv
    if running():
        print("CRM уже запущена: " + URL)
        if not opened:
            webbrowser.open(URL)
        return 0
    while True:
        s = updater.load_state()
        folder = os.path.join(ROOT, "versions", s["current"]) if s["current"] else ROOT
        args = [sys.executable, os.path.join(folder, "server.py")] + (["--demo"] if DEMO else [])
        proc = subprocess.Popen(args, cwd=ROOT)
        try:
            ok = healthy(proc)
            if proc.poll() == PORT_BUSY:         # порт зайняла інша програма
                return PORT_BUSY
            if not ok and s["current"] and not s["confirmed"]:
                if proc.poll() is None:
                    proc.kill()
                proc.wait()
                print("Версія %s не запустилася, повертаю попередню." % s["current"])
                s.update(bad=(s["bad"] + [s["current"]])[-20:], current=s["previous"], previous="", confirmed=True)
                updater.save_state(s)
                continue
            if ok and not s["confirmed"]:
                s["confirmed"] = True
                updater.save_state(s)
            if ok and not opened:
                webbrowser.open(URL)
                opened = True
            code = proc.wait()
        except KeyboardInterrupt:
            proc.wait()
            return 0
        if code != updater.RESTART:
            return code


if __name__ == "__main__":
    sys.exit(main())
