#!/usr/bin/env python3
"""
optimize_vpk_zip.py -- Repacks a vita-pack-vpk output into a PS Vita 1000 / VitaShell-friendly
standard ZIP 2.0 archive (no ZIP64, no data descriptors):
  - Stores already-compressed massive archives (`packs/audio.pak`, `packs/ui_art.pak`,
    `packs_ext/dlc_dynamic_skins.pak`) and `.png` assets with `ZIP_STORED` (method 0) so
    VitaShell's single-threaded 333 MHz ARM extractor performs a direct sequential copy instead
    of grinding through 421+ MiB of redundant zlib inflation (3x-5x faster install, prevents
    PS Vita 1000 VitaShell/SD2Vita I/O crashes & reboots near 95%!).
  - Keeps compressible files (`eboot.bin`, `param.sfo`, `js/*`, `packs/core_code.pak`,
    `bc/qbc_bundle_v2.bin`) `ZIP_DEFLATED` (method 8, level 6).
  - Enforces strict Vita LiveArea `sce_sys/` PNG8 dimensions & byte budgets before finishing.
"""
import os
import struct
import sys
import zipfile

STORE_NAMES = {
    "packs/audio.pak",
    "packs/ui_art.pak",
    "packs_ext/dlc_dynamic_skins.pak",
}

LIVEAREA_LIMITS = {
    "sce_sys/icon0.png": (128, 128, 32 * 1024),
    "sce_sys/livearea/contents/startup.png": (280, 158, 32 * 1024),
    "sce_sys/livearea/contents/bg0.png": (840, 500, 240 * 1024),
    "sce_sys/pic0.png": (960, 544, 250 * 1024),
}


def validate_livearea_png(name: str, data: bytes) -> None:
    if name not in LIVEAREA_LIMITS:
        return
    exp_w, exp_h, max_bytes = LIVEAREA_LIMITS[name]
    if len(data) < 26 or data[:8] != b"\x89PNG\r\n\x1a\n":
        raise RuntimeError(f"{name}: invalid PNG header")
    w, h, bit_depth, color_type = struct.unpack(">IIBB", data[16:26])
    if (w, h) != (exp_w, exp_h):
        raise RuntimeError(f"{name}: expected {exp_w}x{exp_h}, got {w}x{h}")
    if bit_depth != 8 or color_type != 3:
        raise RuntimeError(f"{name}: must be 8-bit indexed PNG8 (got depth={bit_depth}, type={color_type})")
    if len(data) > max_bytes:
        raise RuntimeError(f"{name}: {len(data)} bytes exceeds PS Vita LiveArea safe limit {max_bytes}")


def main() -> int:
    if len(sys.argv) != 2:
        print(f"Usage: {sys.argv[0]} <path/to/output.vpk>", file=sys.stderr)
        return 2
    vpk_path = sys.argv[1]
    tmp_path = vpk_path + ".opt.tmp"

    entries = []
    with zipfile.ZipFile(vpk_path, "r") as zin:
        for info in zin.infolist():
            if info.is_dir():
                continue
            data = zin.read(info.filename)
            validate_livearea_png(info.filename, data)
            entries.append((info.filename, info.date_time, data))

    # Deterministic order: sce_sys/param.sfo -> eboot.bin -> sce_sys/* -> js/* -> small packs -> huge STORED packs last
    def sort_key(item):
        nm = item[0]
        if nm == "sce_sys/param.sfo":
            return (0, nm)
        if nm == "eboot.bin":
            return (1, nm)
        if nm.startswith("sce_sys/"):
            return (2, nm)
        if nm.startswith("js/"):
            return (3, nm)
        if nm in ("packs/core_code.pak", "bc/qbc_bundle_v2.bin"):
            return (4, nm)
        if nm in STORE_NAMES:
            return (6, nm)
        return (5, nm)

    entries.sort(key=sort_key)

    stored_mb = 0.0
    deflated_mb = 0.0
    with zipfile.ZipFile(tmp_path, "w", allowZip64=False) as zout:
        for nm, dt, data in entries:
            use_store = (nm in STORE_NAMES) or nm.lower().endswith(".png")
            zi = zipfile.ZipInfo(filename=nm, date_time=dt)
            zi.create_system = 3  # Unix
            zi.external_attr = 0o100644 << 16
            if use_store:
                zi.compress_type = zipfile.ZIP_STORED
                zout.writestr(zi, data, compress_type=zipfile.ZIP_STORED)
                stored_mb += len(data) / 1048576.0
            else:
                zi.compress_type = zipfile.ZIP_DEFLATED
                zout.writestr(zi, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)
                deflated_mb += len(data) / 1048576.0

    os.replace(tmp_path, vpk_path)
    final_mb = os.path.getsize(vpk_path) / 1048576.0
    print(
        f"optimize_vpk_zip: {os.path.basename(vpk_path)} = {final_mb:.2f} MiB "
        f"({len(entries)} entries, ZIP_STORED={stored_mb:.1f} MiB, ZIP_DEFLATED_src={deflated_mb:.1f} MiB)"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
