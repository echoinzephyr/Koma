"""
Koma Official App Icon Generator (B + V1 Fusion — SD Card Photo Window × 45° Kinetic Slash Arrow)
Palette:
  - Graphite Black : #18191C
  - Warm White     : #F3F2ED
  - Titanium Silver: #B8C2CE
  - Electric Lime  : #D5ED65

Generates transparent-corner squircle PNG icons (16..512px) with optical hinting
for 16x16 and 24x24 Windows taskbar crispness, plus a 6-resolution Windows ICO.
"""

import math
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICONS_DIR = os.path.join(ROOT, "src-tauri", "icons")

BG_TOP = (26, 27, 31)        # subtle top sheen on #18191C
BG_BOT = (22, 23, 26)        # #18191C Graphite Black
WHITE = (243, 242, 237)      # #F3F2ED Warm White
SILVER = (184, 194, 206)     # #B8C2CE Titanium Silver
LIME = (213, 237, 101)       # #D5ED65 Electric Lime


def clamp(v: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return lo if v < lo else (hi if v > hi else v)


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def lerp_rgb(c1, c2, t: float):
    return (lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t))


def sd_rounded_box(px: float, py: float, cx: float, cy: float, hw: float, hh: float, r: float) -> float:
    dx = abs(px - cx) - (hw - r)
    dy = abs(py - cy) - (hh - r)
    return math.hypot(max(dx, 0.0), max(dy, 0.0)) + min(max(dx, dy), 0.0) - r


def in_poly(px: float, py: float, pts) -> bool:
    inside = False
    n = len(pts)
    j = n - 1
    for i in range(n):
        xi, yi = pts[i]
        xj, yj = pts[j]
        if ((yi > py) != (yj > py)) and (px < (xj - xi) * (py - yi) / (yj - yi + 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def sample_icon(u: float, v: float, small_hint: bool = False):
    # Pure Graphite Black #18191C squircle with clean transparent corners
    d_plate = sd_rounded_box(u, v, 0.5, 0.5, 0.468, 0.468, 0.218)
    if d_plate > 0.0:
        return (0.0, 0.0, 0.0, 0.0)

    bg = lerp_rgb(BG_TOP, BG_BOT, clamp((v - 0.05) / 0.90))
    col = bg

    # 1. Chamfered SD Card silhouette (from B):
    #    left=0.185, right=0.695, top=0.190, bottom=0.810, r=0.060
    #    45-degree top-right chamfer: (u - v) <= 0.300
    d_card = sd_rounded_box(u, v, 0.440, 0.500, 0.255, 0.310, 0.060)
    in_card = (d_card <= 0.0) and ((u - v) <= 0.300)

    # Rotated 45-degree coordinates centered on the kinetic arrow axis cleanly in the upper-right chamfer zone
    # p = along up-right (+), q = perpendicular down-right (+)
    ax0, ay0 = 0.690, 0.295
    p = (u - ax0) * 0.70710678 - (v - ay0) * 0.70710678
    q = (u - ax0) * 0.70710678 + (v - ay0) * 0.70710678

    # Precision 45-degree negative-space notch carved strictly into the top-right chamfer
    # Leaves a generous solid Warm White bridge above the photo window!
    notch_p_min = -0.148 if not small_hint else -0.160
    notch_q_half = 0.070 if not small_hint else 0.082
    in_notch = (p >= notch_p_min) and (abs(q) <= notch_q_half)

    if in_card and not in_notch:
        col = WHITE

        # 2. Negative-space rounded photo window inside lower body of the card (from B)
        d_win = sd_rounded_box(u, v, 0.440, 0.625, 0.195, 0.132, 0.036)
        if d_win <= 0.0:
            col = bg
            if not small_hint:
                m_left = [(0.278, 0.730), (0.398, 0.558), (0.505, 0.730)]
                m_right = [(0.435, 0.730), (0.512, 0.616), (0.598, 0.730)]
                sun_cx, sun_cy, sun_r = 0.555, 0.554, 0.028
            else:
                m_left = [(0.270, 0.734), (0.395, 0.548), (0.515, 0.734)]
                m_right = [(0.440, 0.734), (0.520, 0.606), (0.606, 0.734)]
                sun_cx, sun_cy, sun_r = 0.558, 0.552, 0.034

            if in_poly(u, v, m_left) or in_poly(u, v, m_right):
                col = SILVER
            elif math.hypot(u - sun_cx, v - sun_cy) <= sun_r:
                col = WHITE

    # 3. V1's Razor-Sharp 45-degree Tapered Kinetic Electric Lime (#D5ED65) Launch Arrow!
    tail_p = -0.122 if not small_hint else -0.135
    head_base = 0.058 if not small_hint else 0.044
    head_apex = 0.238 if not small_hint else 0.252
    head_hw = 0.122 if not small_hint else 0.142
    shaft_hw_top = 0.038 if not small_hint else 0.048

    in_arrow = False
    if tail_p <= p <= head_base + 0.025:
        t = clamp((p - tail_p) / (head_base + 0.025 - tail_p))
        if abs(q) <= shaft_hw_top * t:
            in_arrow = True
    if head_base <= p <= head_apex:
        t = (head_apex - p) / (head_apex - head_base)
        if abs(q) <= head_hw * t:
            in_arrow = True

    if in_arrow:
        col = LIME

    return (col[0], col[1], col[2], 255.0)


def render_rgba(size: int, aa: int, small_hint: bool = False) -> bytearray:
    buf = bytearray(size * size * 4)
    inv_aa = 1.0 / (aa * aa)
    for y in range(size):
        for x in range(size):
            r = g = b = a = 0.0
            for sy in range(aa):
                v = (y + (sy + 0.5) / aa) / size
                for sx in range(aa):
                    u = (x + (sx + 0.5) / aa) / size
                    sr, sg, sb, sa = sample_icon(u, v, small_hint=small_hint)
                    f = sa / 255.0
                    r += sr * f
                    g += sg * f
                    b += sb * f
                    a += sa
            a *= inv_aa
            idx = (y * size + x) * 4
            if a > 0.5:
                af = a / 255.0
                buf[idx] = int(clamp((r * inv_aa) / af, 0, 255))
                buf[idx + 1] = int(clamp((g * inv_aa) / af, 0, 255))
                buf[idx + 2] = int(clamp((b * inv_aa) / af, 0, 255))
                buf[idx + 3] = int(clamp(a, 0, 255))
            else:
                buf[idx : idx + 4] = b"\x00\x00\x00\x00"
    return buf


def encode_png(w: int, h: int, rgba: bytearray) -> bytes:
    raw = bytearray()
    stride = w * 4
    for y in range(h):
        raw.append(0)
        raw.extend(rgba[y * stride : (y + 1) * stride])

    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )


def build_ico(entries):
    count = len(entries)
    header = struct.pack("<HHH", 0, 1, count)
    dir_entries = bytearray()
    payload = bytearray()
    offset = 6 + count * 16

    for size, png_bytes in entries:
        dim = 0 if size >= 256 else size
        dir_entries.extend(
            struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(png_bytes), offset)
        )
        payload.extend(png_bytes)
        offset += len(png_bytes)

    return header + bytes(dir_entries) + bytes(payload)


def main():
    os.makedirs(ICONS_DIR, exist_ok=True)
    specs = [
        ("16x16.png", 16, 8, True),
        ("24x24.png", 24, 8, True),
        ("32x32.png", 32, 6, False),
        ("48x48.png", 48, 6, False),
        ("128x128.png", 128, 4, False),
        ("128x128@2x.png", 256, 3, False),
        ("icon.png", 512, 2, False),
    ]

    ico_entries = []
    for filename, size, aa, hint in specs:
        rgba = render_rgba(size, aa, small_hint=hint)
        png_bytes = encode_png(size, size, rgba)
        out_path = os.path.join(ICONS_DIR, filename)
        with open(out_path, "wb") as f:
            f.write(png_bytes)
        print(f"Generated {filename:16s} ({size}x{size}, {len(png_bytes):6d} bytes)")
        if size in (16, 24, 32, 48, 128, 256):
            ico_entries.append((size, png_bytes))

    ico_bytes = build_ico(ico_entries)
    ico_path = os.path.join(ICONS_DIR, "icon.ico")
    with open(ico_path, "wb") as f:
        f.write(ico_bytes)
    print(f"Generated icon.ico         ({len(ico_entries)} frames: {[s for s, _ in ico_entries]}, {len(ico_bytes)} bytes)")


if __name__ == "__main__":
    main()
