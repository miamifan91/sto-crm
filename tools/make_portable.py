#!/usr/bin/env python3
"""Папка для СТО, яка працює без встановлення Python.

  python tools/make_portable.py python-3.13.7-embed-amd64.zip v1.0.1

Архів - «Windows embeddable package» з python.org. Результат: dist/sto-crm-<версія>.zip"""
import io
import os
import subprocess
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKIP = ("tools/", ".git")

py_zip, ref = sys.argv[1], sys.argv[2]
src = subprocess.run(["git", "archive", "--format=zip", ref], cwd=ROOT, check=True, capture_output=True).stdout
os.makedirs(os.path.join(ROOT, "dist"), exist_ok=True)
out = os.path.join(ROOT, "dist", "sto-crm-%s.zip" % ref.lstrip("v"))
with zipfile.ZipFile(out + ".tmp", "w", zipfile.ZIP_DEFLATED) as z:
    for data, prefix in ((io.BytesIO(src), "sto-crm/"), (py_zip, "sto-crm/python/")):
        with zipfile.ZipFile(data) as f:
            for i in f.infolist():
                if not i.is_dir() and not i.filename.startswith(SKIP):
                    z.writestr(prefix + i.filename, f.read(i))
os.replace(out + ".tmp", out)
print(out, os.path.getsize(out) // 1024, "KB")
