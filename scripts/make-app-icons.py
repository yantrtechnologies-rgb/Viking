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


def splash(width, height, path):
    """A launch screen: the icon's drawing in the middle of the ink background."""
    side = round(min(width, height) * 0.42)
    left, top = (width - side) // 2, (height - side) // 2
    ss = 3
    blank = bytes(INK) * width
    rows = []
    for py in range(height):
        if py < top or py >= top + side:
            rows.append(b'\x00' + blank)
            continue
        row = bytearray(b'\x00' + blank)
        for px in range(left, left + side):
            acc = [0, 0, 0]
            for sy in range(ss):
                for sx in range(ss):
                    c = colour((px - left + (sx + 0.5) / ss) / side, (py - top + (sy + 0.5) / ss) / side)
                    acc = [a + b for a, b in zip(acc, c)]
            row[1 + px * 3:4 + px * 3] = bytes(round(a / (ss * ss)) for a in acc)
        rows.append(bytes(row))
    raw = b''.join(rows)

    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF)

    data = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


repo = Path(__file__).resolve().parent.parent
root = repo / 'apps' / 'web' / 'public' / 'icons'
for s in (192, 512):
    png(s, root / f'viking-{s}.png')
print('icons written to', root)

# The store apps (mobile/): launcher icons and launch screens, when those projects exist.
android = repo / 'mobile' / 'android' / 'app' / 'src' / 'main' / 'res'
if android.exists():
    for density, legacy, foreground in (('mdpi', 48, 108), ('hdpi', 72, 162), ('xhdpi', 96, 216), ('xxhdpi', 144, 324), ('xxxhdpi', 192, 432)):
        png(legacy, android / f'mipmap-{density}' / 'ic_launcher.png')
        png(legacy, android / f'mipmap-{density}' / 'ic_launcher_round.png')
        # Adaptive icon: the drawing already keeps to the middle, so the phone can mask it to any shape.
        png(foreground, android / f'mipmap-{density}' / 'ic_launcher_foreground.png')
    for folder, w, h in (('drawable', 480, 320), ('drawable-land-mdpi', 480, 320), ('drawable-land-hdpi', 800, 480), ('drawable-land-xhdpi', 1280, 720),
                         ('drawable-land-xxhdpi', 1600, 960), ('drawable-land-xxxhdpi', 1920, 1280), ('drawable-port-mdpi', 320, 480),
                         ('drawable-port-hdpi', 480, 800), ('drawable-port-xhdpi', 720, 1280), ('drawable-port-xxhdpi', 960, 1600), ('drawable-port-xxxhdpi', 1280, 1920)):
        splash(w, h, android / folder / 'splash.png')
    print('android icons and launch screens written to', android)
ios = repo / 'mobile' / 'ios' / 'App' / 'App' / 'Assets.xcassets'
if ios.exists():
    png(1024, ios / 'AppIcon.appiconset' / 'AppIcon-512@2x.png')
    for name in ('splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png'):
        splash(2732, 2732, ios / 'Splash.imageset' / name)
    print('ios icon and launch screen written to', ios)
# The 1024 px icon the app stores ask for when listing the app.
png(1024, repo / 'mobile' / 'store' / 'icon-1024.png')
