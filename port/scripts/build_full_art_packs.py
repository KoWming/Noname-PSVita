#!/usr/bin/env python3
"""
build_full_art_packs.py -- External Optional DLC Archive Builder for PS Vita Memory Card
(ux0:data/noname/packs/ or ux0:data/noname/packs_ext/).

Keeps the core VPK compact (~19 MiB) while letting players drop ANY additional upstream
character packs, full portrait/card art archives, or full skill/die voice packs directly
onto ux0:data/noname/packs/ — noname_main.c auto-discovers and mounts every *.pak at boot
and vita_preload.js automatically activates mounted `dlc_char_<pack>.pak` character packs!

Examples:
  # Build self-contained DLC packs (JS + portraits + optional voices) for extra & sp:
  python3 port/scripts/build_full_art_packs.py --packs extra,sp --with-audio

  # Build ALL 22 extra upstream character packs (beyond standard/shenhua/refresh/yijiang):
  python3 port/scripts/build_full_art_packs.py --packs all

  # Build full portrait + simple/card.png composited card art packs:
  python3 port/scripts/build_full_art_packs.py --full-art

  # Build complete skill + die voice archive:
  python3 port/scripts/build_full_art_packs.py --full-audio
"""
import argparse
import os
import re
import shutil
import subprocess
import sys

from PIL import Image

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
CORE_ROOT = os.path.join(REPO_ROOT, "upstream", "noname", "apps", "core")
TS_OUT = os.path.join(REPO_ROOT, "build", "core_ts_out")
BUILTIN_CHAR_PACKS = {"standard", "shenhua", "refresh", "yijiang"}

sys.path.insert(0, SCRIPT_DIR)
import pack_noname_assets as packer
from build_phase3_assets import save_resized_jpg, save_simple_card_jpg


def ensure_ts_transpiled() -> None:
    if os.path.isdir(TS_OUT):
        return
    bin_path = os.path.join(REPO_ROOT, "crates", "noname-ts-packer", "target", "release", "noname-ts-packer")
    if os.path.exists(bin_path):
        subprocess.run([bin_path, CORE_ROOT, TS_OUT], check=True)


def list_all_extra_char_packs() -> list[str]:
    char_root = os.path.join(CORE_ROOT, "character")
    out = []
    for name in sorted(os.listdir(char_root)):
        full = os.path.join(char_root, name)
        if os.path.isdir(full) and name not in BUILTIN_CHAR_PACKS:
            if os.path.exists(os.path.join(full, "index.js")) or os.path.exists(os.path.join(full, "index.ts")):
                out.append(name)
    return out


def extract_pack_char_and_skill_ids(pack_dir: str) -> tuple[set[str], set[str]]:
    chars: set[str] = set()
    skills: set[str] = set()
    for fn in ("character.js", "character.ts"):
        p = os.path.join(pack_dir, fn)
        if not os.path.exists(p):
            continue
        txt = open(p, "r", encoding="utf-8", errors="ignore").read()
        for cid in re.findall(r"^\s*([a-zA-Z0-9_]+)\s*:\s*(?:\{|new\s+Character\s*\()", txt, re.M):
            chars.add(cid)
            clean = re.sub(r"^(?:re_|old_|sp_|sb_|xin_|tw_|dc_|ol_|ws_|mb_|pk_|yj_|gz_|clan_|jsrg_|std_)+", "", cid)
            if clean:
                chars.add(clean)
        for img_id in re.findall(r'img\s*:\s*["\']image/character/([a-zA-Z0-9_]+)\.(?:jpg|png)["\']', txt):
            chars.add(img_id)
    for fn in ("skill.js", "skill.ts"):
        p = os.path.join(pack_dir, fn)
        if not os.path.exists(p):
            continue
        txt = open(p, "r", encoding="utf-8", errors="ignore").read()
        for sid in re.findall(r"^\t([a-zA-Z0-9_]+)\s*:\s*\{", txt, re.M):
            skills.add(sid)
    return chars, skills


def build_char_dlc_pack(pack: str, out_dir: str, with_audio: bool = False) -> str | None:
    src_pack = os.path.join(CORE_ROOT, "character", pack)
    if not os.path.isdir(src_pack):
        print(f"warn: character pack '{pack}' not found under {src_pack}", file=sys.stderr)
        return None
    ensure_ts_transpiled()

    stage = os.path.join(REPO_ROOT, "build", f"dlc_stage_{pack}")
    if os.path.exists(stage):
        shutil.rmtree(stage)
    os.makedirs(stage, exist_ok=True)

    # 1. Stage character pack JS + transpiled TS outputs
    dst_char_dir = os.path.join(stage, "character", pack)
    os.makedirs(dst_char_dir, exist_ok=True)
    for dp, _, fns in os.walk(src_pack):
        for fn in fns:
            if fn.endswith((".ts", ".d.ts", ".vue")) or fn in (".DS_Store", "Thumbs.db") or fn.startswith("._"):
                continue
            full = os.path.join(dp, fn)
            rel = os.path.relpath(full, src_pack)
            dst = os.path.join(dst_char_dir, rel)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copy2(full, dst)

    ts_pack = os.path.join(TS_OUT, "character", pack)
    if os.path.isdir(ts_pack):
        for dp, _, fns in os.walk(ts_pack):
            for fn in fns:
                if not fn.endswith(".js"):
                    continue
                full = os.path.join(dp, fn)
                rel = os.path.relpath(full, ts_pack)
                dst = os.path.join(dst_char_dir, rel)
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                shutil.copy2(full, dst)

    # 2. Pack 160x210 top-cropped portraits for every character in this pack
    chars, skills = extract_pack_char_and_skill_ids(src_pack)
    img_cnt = 0
    for cid in sorted(chars):
        for ext in (".jpg", ".png", ".webp"):
            src_img = os.path.join(CORE_ROOT, "image", "character", cid + ext)
            if os.path.exists(src_img):
                try:
                    save_resized_jpg(
                        src_img,
                        os.path.join(stage, "image", "character", cid + ".jpg"),
                        (160, 210),
                        quality=84,
                        crop_top=True,
                    )
                    img_cnt += 1
                except Exception as exc:
                    print(f"warn: skipped portrait {cid}: {exc}", file=sys.stderr)
                break

    # 3. Optional skill & die audio tracks for this pack
    aud_cnt = 0
    if with_audio:
        for cid in sorted(chars):
            src_die = os.path.join(CORE_ROOT, "audio", "die", cid + ".mp3")
            if os.path.exists(src_die):
                dst_die = os.path.join(stage, "audio", "die", cid + ".mp3")
                os.makedirs(os.path.dirname(dst_die), exist_ok=True)
                shutil.copy2(src_die, dst_die)
                aud_cnt += 1
        for sid in sorted(skills):
            for suf in ("1.mp3", "2.mp3", ".mp3"):
                src_sk = os.path.join(CORE_ROOT, "audio", "skill", sid + suf)
                if os.path.exists(src_sk):
                    dst_sk = os.path.join(stage, "audio", "skill", sid + suf)
                    os.makedirs(os.path.dirname(dst_sk), exist_ok=True)
                    shutil.copy2(src_sk, dst_sk)
                    aud_cnt += 1

    out_pak = os.path.join(out_dir, f"dlc_char_{pack}.pak")
    n = packer.pack_dir(stage, ["."], out_pak)
    sz = os.path.getsize(out_pak)
    print(f"dlc_char_{pack}.pak: packed {n} entries ({img_cnt} portraits, {aud_cnt} audio, {sz:,} bytes) -> {out_pak}")
    shutil.rmtree(stage, ignore_errors=True)
    return out_pak


def build_full_art_category(kind: str, out_dir: str) -> int:
    stage = os.path.join(REPO_ROOT, "build", f"full_{kind}_stage")
    if os.path.exists(stage):
        shutil.rmtree(stage)
    os.makedirs(stage, exist_ok=True)
    count = 0
    seen = set()
    if kind == "char":
        src_dir = os.path.join(CORE_ROOT, "image", "character")
        for fn in sorted(os.listdir(src_dir)):
            stem, ext = os.path.splitext(fn)
            if ext.lower() not in (".jpg", ".jpeg", ".png", ".webp") or stem in seen:
                continue
            seen.add(stem)
            try:
                save_resized_jpg(
                    os.path.join(src_dir, fn),
                    os.path.join(stage, "image", "character", stem + ".jpg"),
                    (160, 210),
                    quality=82,
                    crop_top=True,
                )
                count += 1
            except Exception as exc:
                print(f"warn: skipped {fn}: {exc}", file=sys.stderr)
        out_pak = os.path.join(out_dir, "img_char.pak")
    else:
        src_dir = os.path.join(CORE_ROOT, "image", "card")
        simple_bg = Image.open(os.path.join(CORE_ROOT, "theme", "simple", "card.png")).convert("RGBA")
        for fn in sorted(os.listdir(src_dir)):
            stem, ext = os.path.splitext(fn)
            if ext.lower() not in (".jpg", ".jpeg", ".png", ".webp") or stem in seen:
                continue
            seen.add(stem)
            try:
                save_simple_card_jpg(
                    os.path.join(src_dir, fn),
                    simple_bg,
                    os.path.join(stage, "image", "card", stem + ".jpg"),
                    (116, 160),
                    quality=84,
                )
                count += 1
            except Exception as exc:
                print(f"warn: skipped {fn}: {exc}", file=sys.stderr)
        out_pak = os.path.join(out_dir, "img_card.pak")

    n = packer.pack_dir(stage, ["."], out_pak)
    sz = os.path.getsize(out_pak)
    print(f"{os.path.basename(out_pak)}: packed {n} entries ({count} images, {sz:,} bytes) -> {out_pak}")
    shutil.rmtree(stage, ignore_errors=True)
    return count


def build_full_audio_pak(out_dir: str) -> int:
    stage = os.path.join(REPO_ROOT, "build", "full_audio_stage")
    if os.path.exists(stage):
        shutil.rmtree(stage)
    os.makedirs(stage, exist_ok=True)
    count = 0
    for sub in ("skill", "die", "card", "effect"):
        src_sub = os.path.join(CORE_ROOT, "audio", sub)
        if not os.path.isdir(src_sub):
            continue
        for dp, _, fns in os.walk(src_sub):
            for fn in sorted(fns):
                if not fn.endswith(".mp3"):
                    continue
                src = os.path.join(dp, fn)
                rel = os.path.relpath(src, CORE_ROOT)
                dst = os.path.join(stage, rel)
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                shutil.copy2(src, dst)
                count += 1
    out_pak = os.path.join(out_dir, "dlc_audio_voices.pak")
    n = packer.pack_dir(stage, ["."], out_pak)
    sz = os.path.getsize(out_pak)
    print(f"dlc_audio_voices.pak: packed {n} entries ({count} MP3 tracks, {sz:,} bytes) -> {out_pak}")
    shutil.rmtree(stage, ignore_errors=True)
    return count


def main() -> int:
    ap = argparse.ArgumentParser(description="Build optional external PS Vita Noname DLC .pak archives")
    ap.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "build", "packs_ext"))
    ap.add_argument("--packs", default="", help="Comma-separated character packs (e.g. extra,sp,mobile) or 'all'")
    ap.add_argument("--with-audio", action="store_true", help="Include skill & die MP3 voices in --packs DLCs")
    ap.add_argument("--full-art", action="store_true", help="Build full img_char.pak + img_card.pak archives")
    ap.add_argument("--full-audio", action="store_true", help="Build complete dlc_audio_voices.pak voice archive")
    ap.add_argument("--list", action="store_true", help="List all available extra upstream character packs")
    args = ap.parse_args()

    if args.list:
        avail = list_all_extra_char_packs()
        print(f"Available extra character packs ({len(avail)}): {', '.join(avail)}")
        return 0

    os.makedirs(args.out_dir, exist_ok=True)
    did_any = False

    if args.packs:
        did_any = True
        targets = list_all_extra_char_packs() if args.packs.strip() == "all" else [x.strip() for x in args.packs.split(",") if x.strip()]
        for p in targets:
            build_char_dlc_pack(p, args.out_dir, with_audio=args.with_audio)

    if args.full_art:
        did_any = True
        build_full_art_category("char", args.out_dir)
        build_full_art_category("card", args.out_dir)

    if args.full_audio:
        did_any = True
        build_full_audio_pak(args.out_dir)

    if not did_any:
        ap.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
