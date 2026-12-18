#!/usr/bin/env python3
"""
pack_noname_assets.py -- Packs Noname assets into NNPK v1 indexed .pak archives
for fast zero-fragmentation loading on PS Vita ux0: via nn_vfs.c.
"""
import argparse
import os
import struct
import sys

MAGIC = b"NNPK"
VERSION = 1


def fnv1a_64(data: bytes) -> int:
    h = 14695981039346656037
    for b in data:
        h ^= b
        h = (h * 1099511628211) & 0xFFFFFFFFFFFFFFFF
    return h


def pack_dir(src_root: str, subdirs: list[str], out_pak: str) -> int:
    items = []
    for sub in subdirs:
        base = os.path.join(src_root, sub)
        if not os.path.exists(base):
            continue
        if os.path.isfile(base):
            rel = sub.replace("\\", "/")
            items.append((rel, base))
        else:
            for root, _, files in os.walk(base):
                for fn in files:
                    if fn in (".DS_Store", "Thumbs.db") or fn.startswith("._"):
                        continue
                    full = os.path.join(root, fn)
                    rel = os.path.relpath(full, src_root).replace("\\", "/")
                    items.append((rel, full))

    # Sort by path_hash64 (required for binary search in nn_vfs.c)
    records = []
    for rel, full in items:
        rel_b = rel.encode("utf-8")
        records.append((fnv1a_64(rel_b), rel_b, full))
    records.sort(key=lambda r: (r[0], r[1]))

    os.makedirs(os.path.dirname(os.path.abspath(out_pak)), exist_ok=True)
    with open(out_pak, "wb") as f:
        # Reserve 24-byte header
        f.write(b"\x00" * 24)
        entries = []
        strings = bytearray()
        for h64, rel_b, full in records:
            # 16-byte align each payload
            pos = f.tell()
            pad = (-pos) & 15
            if pad:
                f.write(b"\x00" * pad)
            data_off = f.tell()
            with open(full, "rb") as rf:
                blob = rf.read()
            f.write(blob)
            path_off = len(strings)
            strings.extend(rel_b)
            entries.append((h64, data_off, len(blob), path_off, len(rel_b), 0))

        table_off = f.tell()
        for h64, doff, dsz, poff, plen, flags in entries:
            f.write(struct.pack("<QQIIII", h64, doff, dsz, poff, plen, flags))
        f.write(strings)

        f.seek(0)
        f.write(struct.pack("<4sIIIQ", MAGIC, VERSION, len(entries), 0, table_off))

    return len(entries)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True, help="Noname apps/core directory")
    ap.add_argument("--out", required=True, help="Output .pak path")
    ap.add_argument("subdirs", nargs="+", help="Relative files or subdirectories to include")
    args = ap.parse_args()
    n = pack_dir(args.src, args.subdirs, args.out)
    sz = os.path.getsize(args.out)
    print(f"packed {n} entries ({sz:,} bytes) -> {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
