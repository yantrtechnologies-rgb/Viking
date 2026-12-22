"""Draws the Viking app icons (PNG) from the favicon's shapes, with no image library.

Run: python scripts/make-app-icons.py  ->  apps/web/public/icons/viking-{192,512}.png
The icon is full-bleed (no rounded corners) so phones can mask it into their own shape.
"""
import struct
import zlib
from pathlib import Path

INK = (0x1C, 0x25, 0x33)
PAPER = (0xF5, 0xF6, 0xF4)
MARIGOLD = (0xE3, 0xA2, 0x1A)

# The favicon's "V" (32-unit grid), drawn inside the central safe zone of a maskable icon.
V = [(7, 9), (11.2, 9), (16, 20.6), (20.8, 9), (25, 9), (17.7, 24), (14.3, 24)]
BAR = (7, 25, 25, 27)


def inside(px, py, poly):
    hit = False
    j = len(poly) - 1
    for i, (xi, yi) in enumerate(poly):
        xj, yj = poly[j]
        if (yi > py) != (yj > py) and px < (xj - xi) * (py - yi) / (yj - yi) + xi:
            hit = not hit
        j = i
    return hit


def colour(u, v):
    # Scale the 32-grid drawing to 70% of the icon, centred (maskable safe zone is 80%).
    x = (u - 0.15) / 0.7 * 32
    y = (v - 0.15) / 0.7 * 32
    if inside(x, y, V):
        return PAPER
    if BAR[0] <= x <= BAR[2] and BAR[1] <= y <= BAR[3]:
        return MARIGOLD
    return INK


def png(size, path):
    ss = 3  # supersampling for smooth edges
    rows = []
    for py in range(size):
        row = bytearray([0])
        for px in range(size):
            acc = [0, 0, 0]
            for sy in range(ss):
                for sx in range(ss):
                    c = colour((px + (sx + 0.5) / ss) / size, (py + (sy + 0.5) / ss) / size)
                    acc = [a + b for a, b in zip(acc, c)]
            row.extend(round(a / (ss * ss)) for a in acc)
        rows.append(bytes(row))
    raw = b''.join(rows)

    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF)

    data = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


root = Path(__file__).resolve().parent.parent / 'apps' / 'web' / 'public' / 'icons'
for s in (192, 512):
    png(s, root / f'viking-{s}.png')
print('icons written to', root)
