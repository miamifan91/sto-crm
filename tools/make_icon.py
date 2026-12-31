#!/usr/bin/env python3
"""crm.ico і supply.ico з тими самими малюнками, що й static/favicon.svg та static/supply.svg."""
import math
import os
import struct
import zlib

CAR = [(5, 14), (5, 12), (6.8, 7.8), (7.4, 7.15), (8.2, 7), (15.8, 7), (16.6, 7.15), (17.2, 7.8), (19, 12), (19, 17),
       (16.5, 17), (16.5, 15.5), (7.5, 15.5), (7.5, 17), (5, 17), (5, 14)]
BOX = [(5.5, 9.5), (7.5, 6), (16.5, 6), (18.5, 9.5), (18.5, 18), (5.5, 18), (5.5, 9.5)]
ICONS = {"crm.ico": ((0x4D, 0x7C, 0xFE), list(zip(CAR, CAR[1:])) + [((5.5, 12), (18.5, 12))]),
         "supply.ico": ((0xE0, 0x7A, 0x2F), list(zip(BOX, BOX[1:])) + [((5.5, 9.5), (18.5, 9.5)), ((12, 6), (12, 13))])}


def dist(x, y, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    t = max(0, min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)))
    return math.hypot(x - a[0] - t * dx, y - a[1] - t * dy)


def cover(d, k):                                    # згладжений край
    return max(0, min(1, 0.5 - d * k))


def png(n, color, lines):
    k, raw = n / 24, b""
    for j in range(n):
        raw += b"\0"
        for i in range(n):
            x, y = (i + .5) / k, (j + .5) / k
            qx, qy = max(abs(x - 12) - 6, 0), max(abs(y - 12) - 6, 0)
            a = cover(math.hypot(qx, qy) - 6, k)
            c = cover(min(dist(x, y, *s) for s in lines) - .8, k)
            raw += bytes(round(v + (255 - v) * c) for v in color) + bytes([round(a * 255)])
    part = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))  # noqa: E731
    return b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 6, 0, 0, 0)) \
        + part(b"IDAT", zlib.compress(raw, 9)) + part(b"IEND", b"")


sizes = [16, 24, 32, 48, 64, 256]
for name, (color, lines) in ICONS.items():
    images = [png(n, color, lines) for n in sizes]
    pos, head = 6 + 16 * len(sizes), struct.pack("<HHH", 0, 1, len(sizes))
    for n, d in zip(sizes, images):
        head += struct.pack("<BBBBHHII", n % 256, n % 256, 0, 0, 1, 32, len(d), pos)
        pos += len(d)
    with open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), name), "wb") as f:
        f.write(head + b"".join(images))
