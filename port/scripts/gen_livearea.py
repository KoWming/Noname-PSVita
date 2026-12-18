#!/usr/bin/env python3
"""
gen_livearea.py -- Generates Vita-compliant 8-bit indexed palette PNG LiveArea
graphics (color type 3, no alpha on opaque assets) & template.xml for Noname
PS Vita VPK (Title ID: NONA00001) using only Python stdlib (zlib + struct).
"""
import os
import struct
import zlib


def write_indexed_png(path: str, w: int, h: int, pixel_fn) -> None:
    """Write an 8-bit indexed palette PNG (color type 3, <= 256 colors, opaque)."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    palette = []
    color_to_idx = {}
    indices = bytearray()

    for y in range(h):
        indices.append(0)  # Filter type 0 (None)
        for x in range(w):
            r, g, b = pixel_fn(x, y, w, h)
            # Quantize softly to <= 256 unique palette entries (4-bit/channel step if needed)
            rgb = (r & 0xF8, g & 0xF8, b & 0xF8)
            idx = color_to_idx.get(rgb)
            if idx is None:
                if len(palette) < 256:
                    idx = len(palette)
                    palette.append(rgb)
                    color_to_idx[rgb] = idx
                else:
                    # Nearest color fallback
                    best_i = 0
                    best_d = 1 << 30
                    for pi, (pr, pg, pb) in enumerate(palette):
                        d = (pr - rgb[0]) ** 2 + (pg - rgb[1]) ** 2 + (pb - rgb[2]) ** 2
                        if d < best_d:
                            best_d = d
                            best_i = pi
                    idx = best_i
            indices.append(idx)

    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    # Color type 3 = indexed-color (palette), bit depth = 8; Vita requires exactly 256 PLTE entries
    while len(palette) < 256:
        palette.append((0, 0, 0))
    ihdr = struct.pack(">IIBBBBB", w, h, 8, 3, 0, 0, 0)
    plte = bytearray()
    for r, g, b in palette:
        plte.extend((r, g, b))

    png = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"PLTE", bytes(plte))
        + chunk(b"IDAT", zlib.compress(bytes(indices), 9))
        + chunk(b"IEND", b"")
    )
    with open(path, "wb") as f:
        f.write(png)


def wood_grad(x: int, y: int, w: int, h: int):
    t = y / max(1, h - 1)
    r = int(78 * (1 - t) + 28 * t)
    g = int(42 * (1 - t) + 18 * t)
    b = int(26 * (1 - t) + 12 * t)
    border = x < 4 or y < 4 or x >= w - 4 or y >= h - 4
    if border:
        return (216, 176, 96)
    return (r, g, b)


def icon_px(x: int, y: int, w: int, h: int):
    dx = x - w * 0.5
    dy = y - h * 0.5
    dist = (dx * dx + dy * dy) ** 0.5
    if dist < 56:
        if dist > 48:
            return (224, 184, 104)
        t = y / max(1, h - 1)
        return (int(160 * (1 - t) + 72 * t), int(40 * (1 - t) + 16 * t), int(32 * (1 - t) + 16 * t))
    return (32, 24, 16)


def startup_px(x: int, y: int, w: int, h: int):
    if x < 3 or y < 3 or x >= w - 3 or y >= h - 3:
        return (232, 200, 112)
    t = y / max(1, h - 1)
    return (int(144 * (1 - t) + 80 * t), int(40 * (1 - t) + 24 * t), int(24 * (1 - t) + 16 * t))


def main() -> None:
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "sce_sys")
    old_bg = os.path.join(root, "livearea", "contents", "bg.png")
    if os.path.exists(old_bg):
        os.remove(old_bg)
    write_indexed_png(os.path.join(root, "icon0.png"), 128, 128, icon_px)
    write_indexed_png(os.path.join(root, "pic0.png"), 960, 544, wood_grad)
    write_indexed_png(os.path.join(root, "livearea", "contents", "bg0.png"), 840, 500, wood_grad)
    write_indexed_png(os.path.join(root, "livearea", "contents", "startup.png"), 280, 158, startup_px)
    xml_path = os.path.join(root, "livearea", "contents", "template.xml")
    with open(xml_path, "w", encoding="utf-8") as f:
        f.write(
            '<?xml version="1.0" encoding="utf-8"?>\n'
            '<livearea style="a1" format-ver="01.00" content-rev="1">\n'
            '  <livearea-background>\n'
            '    <image>bg0.png</image>\n'
            '  </livearea-background>\n'
            '  <gate>\n'
            '    <startup-image>startup.png</startup-image>\n'
            '  </gate>\n'
            '</livearea>\n'
        )
    print("Generated Vita 8-bit indexed LiveArea assets in", root)


if __name__ == "__main__":
    main()
