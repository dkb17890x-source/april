#!/usr/bin/env python3
"""Generate April's app icons (pure stdlib: zlib + struct).

Draws a cyan plasma orb on deep space, matching the in-app voice orb.
Run from the repo root:  python3 tools/make_icons.py
"""
import math
import os
import struct
import zlib

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "icons")


def clamp(v, lo=0.0, hi=1.0):
    return lo if v < lo else hi if v > hi else v


def mix(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def smoothstep(edge0, edge1, x):
    t = clamp((x - edge0) / (edge1 - edge0))
    return t * t * (3 - 2 * t)


def glow(d, radius, width):
    """Ring glow profile: peak at `radius`, gaussian-ish falloff of `width`."""
    return math.exp(-((d - radius) ** 2) / (2.0 * width * width))


def sample(x, y, size):
    """Return linear RGB for a point in a [-1, 1] square."""
    r = math.hypot(x, y)

    bg_in = (0.035, 0.075, 0.115)
    bg_out = (0.012, 0.016, 0.028)
    col = mix(bg_in, bg_out, smoothstep(0.0, 0.95, r))

    # soft blue atmosphere behind the orb
    atmo = glow(r, 0.0, 0.62) * 0.30
    col = tuple(c + (0.02, 0.16, 0.22)[i] * atmo for i, c in enumerate(col))

    cyan = (0.30, 0.94, 1.00)
    teal = (0.10, 0.78, 0.80)

    # outer halo ring
    halo = glow(r, 0.72, 0.085) * 0.55
    col = tuple(c + cyan[i] * halo for i, c in enumerate(col))

    # main ring
    ring = glow(r, 0.52, 0.028) * 1.15
    col = tuple(c + mix(cyan, teal, 0.45)[i] * ring for i, c in enumerate(col))

    # inner arc, brighter on the right
    ang = math.atan2(y, x)
    sweep = 0.55 + 0.45 * math.cos(ang - 0.5)
    inner = glow(r, 0.36, 0.016) * 0.85 * sweep
    col = tuple(c + cyan[i] * inner for i, c in enumerate(col))

    # core
    core = glow(r, 0.0, 0.115) * 1.25
    col = tuple(c + (0.85, 1.0, 1.0)[i] * core for i, c in enumerate(col))

    # crisp centre
    centre = 1.0 - smoothstep(0.075, 0.105, r)
    col = tuple(c + (1.0 - c) * centre * 0.95 for c, i in zip(col, range(3)))

    # vignette
    vig = 1.0 - 0.35 * smoothstep(0.75, 1.05, r)
    return tuple(c * vig for c in col)


def render(size, supersample=3, maskable=False):
    big = size * supersample
    rows = []
    # For maskable icons the art must survive a circular crop: shrink the orb.
    scale = 0.78 if maskable else 1.0

    for py in range(big):
        row = bytearray()
        for px in range(big):
            x = (px + 0.5) / big * 2.0 - 1.0
            y = (py + 0.5) / big * 2.0 - 1.0
            r, g, b = sample(x / scale, y / scale, big)
            row += bytes((
                int(clamp(r) * 255 + 0.5),
                int(clamp(g) * 255 + 0.5),
                int(clamp(b) * 255 + 0.5),
                255,
            ))
        rows.append(bytes(row))

    # box downsample
    out = bytearray()
    n = supersample * supersample
    for y in range(size):
        block = [rows[y * supersample + dy] for dy in range(supersample)]
        for x in range(size):
            ar = ag = ab = aa = 0
            for row in block:
                base = x * supersample * 4
                for dx in range(supersample):
                    off = base + dx * 4
                    ar += row[off]
                    ag += row[off + 1]
                    ab += row[off + 2]
                    aa += row[off + 3]
            out += bytes((ar // n, ag // n, ab // n, aa // n))
    return bytes(out)


def write_png(path, size, rgba):
    raw = bytearray()
    stride = size * 4
    for y in range(size):
        raw.append(0)
        raw += rgba[y * stride:(y + 1) * stride]

    def chunk(tag, data):
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(raw), 9))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as fh:
        fh.write(png)
    return len(png)


def main():
    os.makedirs(OUT, exist_ok=True)
    jobs = [
        ("icon-192.png", 192, False, 3),
        ("icon-512.png", 512, False, 2),
        ("icon-maskable-512.png", 512, True, 2),
        ("apple-touch-icon.png", 180, False, 3),
        ("icon-32.png", 32, False, 4),
    ]
    for name, size, maskable, ss in jobs:
        data = render(size, supersample=ss, maskable=maskable)
        written = write_png(os.path.join(OUT, name), size, data)
        print(f"{name:26} {size}x{size}  {written/1024:.1f} KB")


if __name__ == "__main__":
    main()
