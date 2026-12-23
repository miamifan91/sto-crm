#!/usr/bin/env python3
"""Випуск нової версії: python tools/release.py 1.0.1 "Що змінилося" "Ще зміна"
Робить коміт, тег v1.0.1 і відправляє їх на GitHub. Після цього CRM пропонує оновлення."""
import json
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import updater  # noqa: E402


def git(*a):
    return subprocess.run(("git",) + a, cwd=ROOT, check=True, capture_output=True, text=True, encoding="utf-8").stdout.strip()


version, notes = sys.argv[1], sys.argv[2:]
if not notes:
    sys.exit("Опишіть зміни: їх побачать користувачі")
if updater.parse(version) <= updater.parse(updater.VERSION) and git("tag"):
    sys.exit("Номер має бути більшим за %s" % updater.VERSION)
if git("status", "--porcelain"):
    sys.exit("Спочатку збережіть зміни в git")
with open(os.path.join(ROOT, "version.json"), "w", encoding="utf-8", newline="\n") as f:
    json.dump({"version": version, "notes": notes}, f, ensure_ascii=False, indent=2)
    f.write("\n")
if git("status", "--porcelain"):
    git("commit", "-qam", "Версія " + version)
git("tag", "v" + version)
git("push", "--atomic", "origin", "main", "v" + version)
print("Випущено", version)
