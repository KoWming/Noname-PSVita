#!/usr/bin/env python3
"""
build_phase3_assets.py -- Builds FULL upstream Noname visual, dual-font, and audio
NNPK v1 archives directly from upstream/noname/apps/core:
  1. build/packs/ui_art.pak :
       - assets/font.ttf        (full-corpus subsetted shousha CJK TTF across all 26 packs/12 modes)
       - assets/font_xinwei.ttf (authentic upstream xinwei calligraphy display font)
       - assets/gz_translate.json (Guozhan Chinese name fallback table)
       - ALL 27 official table backgrounds (960x544)
       - ALL 22 official mode splashes (style1 & style2)
       - ALL 3 themes (simple, music, woodden), ALL 7 HP icon styles, ALL 5 cardback styles
       - ALL 2,725+ upstream character portraits (160x210, top-weighted face framing)
       - ALL 361+ upstream card illustrations (116x160 natural tall oblong simple/card.png)
  2. build/packs/audio.pak  :
       - ALL 15 official BGM tracks (14 MP3 + music_xiaying.webm -> MP3, 44.1 kHz 64 kbps stereo)
       - ALL 159 card voices (male + female)
       - ALL 60 battle/UI effects (53 MP3 + 7 WAV -> MP3) + win fanfare
       - ALL 7,803 skill voices + ALL 1,706 die voices + ALL 46 quick-chat voices (24 kHz 40 kbps mono MP3)
"""
from concurrent.futures import ThreadPoolExecutor
import json
import math
import os
import re
import shutil
import subprocess
import sys
import threading
import time

from PIL import Image, ImageEnhance, ImageOps
from fontTools.subset import Subsetter, Options
from fontTools.ttLib import TTFont

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
CORE_ROOT = os.path.join(REPO_ROOT, "upstream", "noname", "apps", "core")
sys.path.insert(0, SCRIPT_DIR)
import pack_noname_assets as packer


def collect_guozhan_translate_map() -> dict[str, str]:
    """Collect official Chinese names for every gz_* character referenced by mode/guozhan."""
    gz_ids: set[str] = set()
    gz_char_dir = os.path.join(CORE_ROOT, "mode", "guozhan", "src", "character")
    if os.path.isdir(gz_char_dir):
        for fn in os.listdir(gz_char_dir):
            if fn.endswith(".js"):
                with open(os.path.join(gz_char_dir, fn), "r", encoding="utf-8", errors="ignore") as f:
                    for cid in re.findall(r"^\s*(gz_[a-zA-Z0-9_]+)\s*:", f.read(), re.M):
                        gz_ids.add(cid)
    tr_all: dict[str, str] = {}
    search_files: list[str] = []
    for root_dir in (os.path.join(CORE_ROOT, "mode", "guozhan", "src", "translate"), os.path.join(CORE_ROOT, "character")):
        if not os.path.isdir(root_dir):
            continue
        for dp, _, fns in os.walk(root_dir):
            for fn in fns:
                if fn.endswith(".js") and ("translate" in fn or "mode/guozhan/src/translate" in dp):
                    search_files.append(os.path.join(dp, fn))
    for p in sorted(search_files):
        with open(p, "r", encoding="utf-8", errors="ignore") as f:
            txt = f.read()
        for k, v in re.findall(r'^\s*"?([a-zA-Z0-9_]+)"?\s*:\s*"([^"]+)"', txt, re.M):
            if k not in tr_all:
                tr_all[k] = v
    out: dict[str, str] = {}
    for cid in sorted(gz_ids):
        base = re.sub(r"^gz_", "", cid)
        base2 = re.sub(r"^(?:gz_|re_|old_|sp_|sb_|xin_|tw_|dc_|ol_|ws_|mb_|pk_|yj_)+", "", cid)
        name = tr_all.get(cid) or tr_all.get(base) or tr_all.get(base2)
        if name:
            out[cid] = name
            if base not in out:
                out[base] = name
    return out


def collect_noname_codepoints(extra_texts: list[str] | None = None) -> set[int]:
    """Collect ASCII + UI symbols + EVERY unique Unicode character across 100% of upstream Noname."""
    cps = set(range(0x20, 0x7F))
    for ch in "★☆·—–…•○×△□●◆◇♥♦♠♣「」『』【】《》（），。！？：；、￥%＋－←→↑↓🔊✓✕":
        cps.add(ord(ch))
    scan_paths = [
        os.path.join(CORE_ROOT, "noname"),
        os.path.join(CORE_ROOT, "card"),
        os.path.join(CORE_ROOT, "character"),
        os.path.join(CORE_ROOT, "mode"),
        os.path.join(CORE_ROOT, "extension"),
        os.path.join(CORE_ROOT, "game"),
        os.path.join(REPO_ROOT, "port", "js"),
    ]
    for p in scan_paths:
        if os.path.isfile(p):
            with open(p, "r", encoding="utf-8", errors="ignore") as f:
                for ch in f.read():
                    if ord(ch) >= 0x20:
                        cps.add(ord(ch))
        elif os.path.isdir(p):
            for dp, _, fns in os.walk(p):
                for fn in fns:
                    if not fn.endswith((".js", ".ts", ".json")):
                        continue
                    with open(os.path.join(dp, fn), "r", encoding="utf-8", errors="ignore") as f:
                        for ch in f.read():
                            if ord(ch) >= 0x20:
                                cps.add(ord(ch))
    if extra_texts:
        for s in extra_texts:
            for ch in s:
                if ord(ch) >= 0x20:
                    cps.add(ord(ch))
    # Include all Chinese dynamic skin & servant mascot names from DLC manifest so zero tofu glyphs ever appear!
    dyn_mf = os.path.join(REPO_ROOT, "port", "assets", "dynamic_manifest.json")
    if not os.path.isfile(dyn_mf):
        dyn_mf = os.path.join(REPO_ROOT, "build", "dlc_dynamic_stage", "assets", "dynamic_manifest.json")
    if os.path.isfile(dyn_mf):
        with open(dyn_mf, "r", encoding="utf-8", errors="ignore") as f:
            for ch in f.read():
                if ord(ch) >= 0x20:
                    cps.add(ord(ch))
    return cps


def build_subset_ttf(src_woff2: str, out_ttf: str, cps: set[int]) -> None:
    os.makedirs(os.path.dirname(out_ttf), exist_ok=True)
    font = TTFont(src_woff2)
    font.flavor = None
    opts = Options()
    opts.layout_features = ["*"]
    opts.name_IDs = ["*"]
    opts.notdef_outline = True
    subsetter = Subsetter(options=opts)
    subsetter.populate(unicodes=cps)
    subsetter.subset(font)
    font.save(out_ttf)
    sz = os.path.getsize(out_ttf)
    print(f"font: built {os.path.basename(out_ttf)} ({len(font.getGlyphOrder())} glyphs, {sz:,} bytes)")


def save_resized_jpg(src: str, dst: str, size: tuple[int, int], quality: int = 88, crop_top: bool = False, subsampling: int = 2) -> bool:
    try:
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        with Image.open(src) as im:
            im = im.convert("RGB")
            tw, th = size
            sw, sh = im.size
            scale = max(tw / sw, th / sh)
            nw, nh = max(tw, int(round(sw * scale))), max(th, int(round(sh * scale)))
            im = im.resize((nw, nh), Image.Resampling.LANCZOS)
            left = (nw - tw) // 2
            top = 0 if crop_top else (nh - th) // 2
            im = im.crop((left, top, left + tw, top + th))
            im.save(dst, format="JPEG", quality=quality, subsampling=subsampling, optimize=True)
        return True
    except Exception:
        return False


def save_simple_card_jpg(src: str, simple_bg: Image.Image, dst: str, size: tuple[int, int] = (116, 160), quality: int = 84) -> bool:
    """Alpha-composite an official Noname card illustration onto tall oblong theme/simple/card.png (116x160)."""
    try:
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        tw, th = size
        base = simple_bg.resize((tw, th), Image.Resampling.LANCZOS).convert("RGBA")
        with Image.open(src) as raw:
            im = raw.convert("RGBA")
            sw, sh = im.size
            alpha = im.getchannel("A")
            lo, _hi = alpha.getextrema()
            if lo < 245:
                scale = min((tw - 4) / sw, (th - 28) / sh)
                nw, nh = max(1, int(round(sw * scale))), max(1, int(round(sh * scale)))
                im = im.resize((nw, nh), Image.Resampling.LANCZOS)
                ox = (tw - nw) // 2
                oy = max(20, th - nh - 8)
                base.alpha_composite(im, (ox, oy))
            else:
                scale = max((tw - 6) / sw, (th - 6) / sh)
                nw, nh = max(tw - 6, int(round(sw * scale))), max(th - 6, int(round(sh * scale)))
                im = im.resize((nw, nh), Image.Resampling.LANCZOS)
                left = (nw - (tw - 6)) // 2
                top = (nh - (th - 6)) // 2
                im = im.crop((left, top, left + tw - 6, top + th - 6))
                base.paste(im.convert("RGB"), (3, 3))
        base.convert("RGB").save(dst, format="JPEG", quality=quality, optimize=True)
        return True
    except Exception:
        return False


def save_grayscale_rgba_png(src: str, dst: str) -> None:
    """Save RGBA PNG with RGB converted to grayscale matching CSS `.hp > .lost { filter: grayscale(1); }`."""
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    with Image.open(src) as raw:
        im = raw.convert("RGBA")
        alpha = im.getchannel("A")
        gray = ImageOps.grayscale(im.convert("RGB"))
        gray = ImageEnhance.Brightness(gray).enhance(0.82)
        out = Image.merge("RGBA", (gray, gray, gray, alpha))
        out.save(dst, format="PNG", optimize=True)


def save_quantized_rgba_png(src: str, dst: str, colors: int = 256) -> bool:
    """Save RGBA sprite/sheet as compact indexed RGBA PNG preserving full alpha (fast load, tiny VPK)."""
    try:
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        with Image.open(src) as raw:
            im = raw.convert("RGBA")
            q = im.quantize(colors=colors, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.FLOYDSTEINBERG)
            q.save(dst, format="PNG", optimize=True)
        return True
    except Exception:
        return False


def build_ui_art_pak(out_pak: str) -> None:
    stage = os.path.join(REPO_ROOT, "build", "art_stage")
    if os.path.exists(stage):
        shutil.rmtree(stage)
    os.makedirs(stage, exist_ok=True)

    # 1. Guozhan Chinese translation fallback table + Dual Upstream Fonts (shousha + xinwei)
    gz_tr = collect_guozhan_translate_map()
    gz_tr_path = os.path.join(stage, "assets", "gz_translate.json")
    os.makedirs(os.path.dirname(gz_tr_path), exist_ok=True)
    with open(gz_tr_path, "w", encoding="utf-8") as f:
        json.dump(gz_tr, f, ensure_ascii=False, separators=(",", ":"))
    print(f"translate: wrote {len(gz_tr)} Guozhan fallback names to assets/gz_translate.json")

    cps = collect_noname_codepoints(list(gz_tr.values()))
    build_subset_ttf(
        os.path.join(CORE_ROOT, "font", "shousha.woff2"),
        os.path.join(stage, "assets", "font.ttf"),
        cps,
    )
    xinwei_src = os.path.join(CORE_ROOT, "font", "xinwei.woff2")
    if os.path.exists(xinwei_src):
        build_subset_ttf(
            xinwei_src,
            os.path.join(stage, "assets", "font_xinwei.ttf"),
            cps,
        )

    # 2. ALL 27 Official Noname Table Backgrounds (960x544 native PS Vita resolution)
    bg_dir = os.path.join(CORE_ROOT, "image", "background")
    bg_jobs = []
    if os.path.isdir(bg_dir):
        for fn in sorted(os.listdir(bg_dir)):
            if fn.lower().endswith((".jpg", ".jpeg", ".png")):
                stem = os.path.splitext(fn)[0]
                bg_jobs.append((
                    os.path.join(bg_dir, fn),
                    os.path.join(stage, "image", "background", stem + ".jpg"),
                ))

    # 3. ALL Official Mode Splashes (style1/style2 thumbs + HD 140x464 style1_tall vertical covers from upstream 175x464!)
    splash_jobs = []
    splash_tall_jobs = []
    for style_dir in ("style1", "style2"):
        sdir = os.path.join(CORE_ROOT, "image", "splash", style_dir)
        if os.path.isdir(sdir):
            for fn in sorted(os.listdir(sdir)):
                if fn.lower().endswith((".jpg", ".jpeg", ".png")):
                    stem = os.path.splitext(fn)[0]
                    src_sp = os.path.join(sdir, fn)
                    splash_jobs.append((
                        src_sp,
                        os.path.join(stage, "image", "splash", style_dir, stem + ".jpg"),
                    ))
                    if style_dir == "style1":
                        splash_tall_jobs.append((
                            src_sp,
                            os.path.join(stage, "image", "splash", "style1_tall", stem + ".jpg"),
                        ))

    # 4. ALL 3 Upstream Themes + ALL 7 HP Styles + ALL 5 Cardback Styles + Player Borders
    theme_textures = [
        ("theme/simple/card.png", (145, 200)),
        ("theme/simple/card2.png", (192, 128)),
        ("theme/simple/unknown.png", (240, 318)),
        ("theme/simple/wood.png", None),
        ("theme/simple/wood3.png", None),
        ("theme/simple/grid.png", None),
        ("theme/music/wood.png", None),
        ("theme/music/wood3.png", None),
        ("theme/music/grid.png", None),
        ("theme/woodden/wood.png", None),
        ("theme/woodden/wood2.png", None),
        ("theme/woodden/grid.png", None),
        ("image/card/handcard.png", None),
        ("theme/style/hp/image/shield.png", None),
        ("theme/style/hp/image/hidden_hp.png", None),
        ("theme/style/card/image/ol.png", (145, 200)),
        ("theme/style/card/image/new.png", (145, 200)),
    ]
    for cb in ("liusha", "official", "feicheng", "ol", "new"):
        theme_textures.append((f"theme/style/cardback/image/{cb}.png", (145, 200)))
        theme_textures.append((f"theme/style/cardback/image/{cb}2.png", (145, 200)))
    for hp_style in ("glass", "official", "xinglass", "round", "xinround", "ol", "emotion"):
        for lvl in (1, 2, 3):
            theme_textures.append((f"theme/style/hp/image/{hp_style}{lvl}.png", None))

    for rel_tex, resize_to in theme_textures:
        src = os.path.join(CORE_ROOT, rel_tex)
        dst = os.path.join(stage, rel_tex)
        if os.path.exists(src):
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            with Image.open(src) as im:
                im = im.convert("RGBA")
                if resize_to:
                    im = im.resize(resize_to, Image.Resampling.LANCZOS)
                im.save(dst, format="PNG", optimize=True)

    # Woodden theme textured backgrounds (JPEG)
    for rel_jpg, sz in [
        ("theme/woodden/wood.jpg", (256, 256)),
        ("theme/woodden/wood2.jpg", (256, 256)),
    ]:
        src = os.path.join(CORE_ROOT, rel_jpg)
        if os.path.exists(src):
            save_resized_jpg(src, os.path.join(stage, rel_jpg), sz, quality=84)

    # Grayscale lost HP icons (*4.png) matching CSS `.hp > .lost { filter: grayscale(1); }`
    for hp_style in ("glass", "official", "xinglass", "round", "xinround", "ol", "emotion"):
        src4 = os.path.join(CORE_ROOT, "theme", "style", "hp", "image", f"{hp_style}4.png")
        if os.path.exists(src4):
            save_grayscale_rgba_png(src4, os.path.join(stage, "theme", "style", "hp", "image", f"{hp_style}4.png"))

    # Glowing calligraphy faction seals (RGBA PNGs for .button.character.newstyle > .identity)
    for grp in ("wei", "shu", "wu", "qun", "jin", "shen", "key", "ye", "unknown"):
        gsrc = os.path.join(CORE_ROOT, "image", "card", f"group_{grp}.png")
        gdst = os.path.join(stage, "image", "card", f"group_{grp}.png")
        if os.path.exists(gsrc):
            os.makedirs(os.path.dirname(gdst), exist_ok=True)
            with Image.open(gsrc) as im:
                im.convert("RGBA").save(gdst, format="PNG", optimize=True)

    # 5. ALL 2,725+ Upstream Character Portraits (160x210, top-weighted face framing, parallelized)
    char_dir = os.path.join(CORE_ROOT, "image", "character")
    char_jobs = []
    seen_chars: set[str] = set()
    if os.path.isdir(char_dir):
        for fn in sorted(os.listdir(char_dir)):
            low = fn.lower()
            if not low.endswith((".jpg", ".jpeg", ".png")):
                continue
            stem = os.path.splitext(fn)[0]
            if stem in seen_chars:
                continue
            seen_chars.add(stem)
            char_jobs.append((
                os.path.join(char_dir, fn),
                os.path.join(stage, "image", "character", stem + ".jpg"),
            ))

    # 6. ALL 361+ Upstream Card Illustrations (116x160 tall oblong simple/card.png, parallelized)
    card_dir = os.path.join(CORE_ROOT, "image", "card")
    card_jobs = []
    seen_cards: set[str] = set()
    if os.path.isdir(card_dir):
        for fn in sorted(os.listdir(card_dir)):
            low = fn.lower()
            if not low.endswith((".png", ".jpg", ".jpeg")):
                continue
            stem = os.path.splitext(fn)[0]
            if stem == "handcard" or stem in seen_cards:
                continue
            seen_cards.add(stem)
            card_jobs.append((
                os.path.join(card_dir, fn),
                os.path.join(stage, "image", "card", stem + ".jpg"),
            ))

    # 6b. ALL 475 official mode-specific assets (`image/mode/{boss,stone,versus,chess,tafang,identity}/...`)
    # plus splash/style1.jpg & style2.jpg so Boss/Stone/Versus/Chess/Tafang modes never show blank placeholders!
    mode_char_jobs: list[tuple[str, str]] = []
    mode_card_jobs: list[tuple[str, str]] = []
    mode_rgba_jobs: list[tuple[str, str]] = []
    mode_img_root = os.path.join(CORE_ROOT, "image", "mode")
    if os.path.isdir(mode_img_root):
        for root_d, _dirs, files in os.walk(mode_img_root):
            for fn in sorted(files):
                low = fn.lower()
                if not low.endswith((".jpg", ".jpeg", ".png")):
                    continue
                src = os.path.join(root_d, fn)
                rel = os.path.relpath(src, CORE_ROOT).replace("\\", "/")
                parts = rel.split("/")
                stem = os.path.splitext(fn)[0]
                if len(parts) >= 5 and parts[3] == "character":
                    dst = os.path.join(stage, "image", "mode", parts[2], "character", stem + ".jpg")
                    mode_char_jobs.append((src, dst))
                elif len(parts) >= 5 and parts[3] == "card":
                    dst = os.path.join(stage, "image", "mode", parts[2], "card", stem + ".jpg")
                    mode_card_jobs.append((src, dst))
                else:
                    dst = os.path.join(stage, rel)
                    mode_rgba_jobs.append((src, dst))
    for sp_extra in ("style1.jpg", "style2.jpg"):
        s_src = os.path.join(CORE_ROOT, "image", "splash", sp_extra)
        if os.path.exists(s_src):
            splash_jobs.append((s_src, os.path.join(stage, "image", "splash", sp_extra)))

    workers = max(4, min(16, (os.cpu_count() or 4)))
    with ThreadPoolExecutor(max_workers=workers) as ex:
        # Plan 1 HD Spec:
        #  - 27 wallpapers: 1:1 native 960x544 JPEG q92 (4:4:4 subsampling=0) straight from upstream 1334x750/1600x900
        #  - 11 mode vertical covers: 140x464 JPEG q92 (4:4:4) straight from upstream 175x464 style1
        #  - 2,725+ character portraits: crisp 240x318 JPEG q88 (2.25x pixels vs 160x210)
        bg_ok = sum(ex.map(lambda j: save_resized_jpg(j[0], j[1], (960, 544), quality=92, crop_top=False, subsampling=0), bg_jobs))
        sp_ok = sum(ex.map(lambda j: save_resized_jpg(j[0], j[1], (320, 200), quality=90, crop_top=True), splash_jobs))
        sp_ok += sum(ex.map(lambda j: save_resized_jpg(j[0], j[1], (140, 464), quality=92, crop_top=True, subsampling=0), splash_tall_jobs))
        char_ok = sum(ex.map(lambda j: save_resized_jpg(j[0], j[1], (240, 318), quality=88, crop_top=True), char_jobs))
        mode_char_ok = sum(ex.map(lambda j: save_resized_jpg(j[0], j[1], (240, 318), quality=88, crop_top=True), mode_char_jobs))

    simple_card_bg = Image.open(os.path.join(CORE_ROOT, "theme", "simple", "card.png")).convert("RGBA")
    with ThreadPoolExecutor(max_workers=workers) as ex:
        card_ok = sum(ex.map(lambda j: save_simple_card_jpg(j[0], simple_card_bg, j[1], (145, 200), quality=90), card_jobs))
        mode_card_ok = sum(ex.map(lambda j: save_simple_card_jpg(j[0], simple_card_bg, j[1], (145, 200), quality=90), mode_card_jobs))
    simple_card_bg.close()

    mode_rgba_ok = 0
    for m_src, m_dst in mode_rgba_jobs:
        try:
            os.makedirs(os.path.dirname(m_dst), exist_ok=True)
            if m_dst.lower().endswith(".png"):
                with Image.open(m_src) as im:
                    im.convert("RGBA").save(m_dst, format="PNG", optimize=True)
            else:
                save_resized_jpg(m_src, m_dst, (240, 318), quality=88, crop_top=True)
            mode_rgba_ok += 1
        except Exception:
            pass
    char_ok += mode_char_ok
    card_ok += mode_card_ok + mode_rgba_ok

    # 7. Ten-Year Anniversary / Shousha UI Overhaul Assets (lossless ui_atlas + 288 full 32-bit RGBA ink-wash cards + full-res lossless Spine VFX + lossless decimated mascots)
    tracked_shousha = os.path.join(REPO_ROOT, "port", "assets", "shousha")
    legacy_shousha = os.path.join(REPO_ROOT, "build", "shousha_assets", "Noname-vita")
    ty_cards_ok = 0
    vfx_ok = 0
    if os.path.isdir(tracked_shousha):
        atlas_src = os.path.join(tracked_shousha, "ui_atlas.png")
        sh_card_dir = os.path.join(tracked_shousha, "card")
        sh_vfx_dir = os.path.join(tracked_shousha, "vfx")
        has_shousha = True
    elif os.path.isdir(legacy_shousha):
        atlas_src = os.path.join(legacy_shousha, "port", "assets", "ui_atlas.png")
        sh_card_dir = os.path.join(legacy_shousha, "data", "NonameVita", "assets", "card")
        sh_vfx_dir = os.path.join(legacy_shousha, "data", "NonameVita", "assets", "vfx")
        has_shousha = True
    else:
        has_shousha = False

    if has_shousha:
        if os.path.exists(atlas_src):
            dst_atlas = os.path.join(stage, "assets", "ui_atlas.png")
            os.makedirs(os.path.dirname(dst_atlas), exist_ok=True)
            shutil.copy2(atlas_src, dst_atlas)

        # 288 Authentic Ten-Year Ink-Wash Card Faces (lossless full 32-bit RGBA PNG — NO 256-color quantization!)
        ty_jobs = []
        if os.path.isdir(sh_card_dir):
            for fn in sorted(os.listdir(sh_card_dir)):
                if fn.lower().endswith(".png") and fn.isascii():
                    ty_jobs.append((
                        os.path.join(sh_card_dir, fn),
                        os.path.join(stage, "image", "card_ty", fn),
                    ))

        # All 3 Animated Mascots (half-frame decimated, lossless 32-bit RGBA) + ALL 57 Full-Res Lossless Spine Battle VFX
        # (including fx_zhanhuo match intro, fx_xianding limited skill, all weapons/armors & trick cards!)
        vfx_jobs = []
        if os.path.isdir(sh_vfx_dir):
            for fn in sorted(os.listdir(sh_vfx_dir)):
                if not fn.lower().endswith(".png"):
                    continue
                if fn.startswith("bg_") or fn.startswith("fx_"):
                    vfx_jobs.append((os.path.join(sh_vfx_dir, fn), os.path.join(stage, "assets", "vfx", fn)))

        def _copy_lossless_card(job):
            src, dst = job
            try:
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                with Image.open(src) as raw:
                    raw.convert("RGBA").save(dst, format="PNG", compress_level=9)
                return 1
            except Exception:
                return 0

        with ThreadPoolExecutor(max_workers=workers) as ex:
            ty_cards_ok = sum(ex.map(_copy_lossless_card, ty_jobs))
            # Full-frame (12x9 / 12x8 / 8x5 matching vita_noname_ui.js MASCOT_PRESETS 1-to-1!) at native 1.0x
            # per-frame pixel resolution + alpha-safe unsharp mask + smooth cosine edge feathering (lossless RGBA PNG!)
            from PIL import ImageFilter
            # (src_cols, src_frames, dst_cols, dst_frames, fl, fr, ft)
            MASCOT_GRID = {
                "bg_zhenji.png":   (12, 108, 12, 108, 28, 18, 14),
                "bg_diaochan.png": (12,  96, 12,  96, 28, 18, 14),
                "bg_xiaosha.png":  ( 8,  40,  8,  40, 18, 14, 12),
            }

            def _decimate_and_feather_mascot(im: Image.Image, scols: int, sframes: int,
                                             dcols: int, dframes: int, fl: int, fr: int, ft: int) -> Image.Image:
                srows = (sframes + scols - 1) // scols
                drows = (dframes + dcols - 1) // dcols
                cw = im.width // scols
                ch = im.height // srows
                # 4px BC3-block-aligned transparent gutter + adaptive smoothstep left/bottom mist feathering
                # (eliminates any hard vertical seam on Zhenji/Diaochan/Xiaosha left boundary while keeping head/body crisp!)
                gutter = 4
                fl_hi = max(16, min(fl, 22))
                fl_lo = max(fl, 38)
                fb_lo = 26

                def _ss(t: float) -> float:
                    if t <= 0.0:
                        return 0.0
                    if t >= 1.0:
                        return 1.0
                    return t * t * (3.0 - 2.0 * t)

                mask_tbl = [1.0] * (cw * ch)
                for y in range(ch):
                    yr = y / float(max(1, ch - 1))
                    # Smoothly widen left feather from upper body (yr <= 0.55) to lower mist/skirt (yr >= 0.72)
                    lo_blend = _ss((yr - 0.52) / 0.24)
                    cur_fl = fl_hi + (fl_lo - fl_hi) * lo_blend
                    wy = 1.0
                    if y < gutter:
                        wy = 0.0
                    elif y - gutter < ft:
                        wy *= _ss((y - gutter) / float(max(1, ft)))
                    if ch - 1 - y < gutter:
                        wy = 0.0
                    elif (ch - 1 - gutter - y) < fb_lo:
                        wy *= _ss((ch - 1 - gutter - y) / float(max(1, fb_lo)))
                    row_off = y * cw
                    for x in range(cw):
                        if x < gutter or x >= cw - gutter:
                            mask_tbl[row_off + x] = 0.0
                            continue
                        wx = 1.0
                        if (x - gutter) < cur_fl:
                            wx *= _ss((x - gutter) / max(1.0, cur_fl))
                        if (cw - 1 - gutter - x) < fr:
                            wx *= _ss((cw - 1 - gutter - x) / float(max(1, fr)))
                        mask_tbl[row_off + x] = wx * wy

                out = Image.new("RGBA", (cw * dcols, ch * drows), (0, 0, 0, 0))
                for ni in range(dframes):
                    oi = min(sframes - 1, (ni * sframes) // dframes)
                    oc, orow = oi % scols, oi // scols
                    nc, nrow = ni % dcols, ni // dcols
                    cell = im.crop((oc * cw, orow * ch, (oc + 1) * cw, (orow + 1) * ch))
                    cr, cg, cb, ca = cell.split()
                    rgb_orig = Image.merge("RGB", (cr, cg, cb))
                    rgb_sharp = rgb_orig.filter(ImageFilter.UnsharpMask(radius=0.9, percent=115, threshold=3))
                    sharp_mask = ca.point(lambda a: 255 if a >= 180 else (0 if a <= 80 else int((a - 80) * 2.55)))
                    rgb_blend = Image.composite(rgb_sharp, rgb_orig, sharp_mask)
                    br, bg_, bb = rgb_blend.split()
                    a_band = list(ca.getdata())
                    new_a = bytes(int(a * m + 0.5) for a, m in zip(a_band, mask_tbl))
                    cell_out = Image.merge("RGBA", (br, bg_, bb, Image.frombytes("L", (cw, ch), new_a)))
                    out.paste(cell_out, (nc * cw, nrow * ch))
                return out

            def _copy_vfx(job):
                src, dst = job
                try:
                    os.makedirs(os.path.dirname(dst), exist_ok=True)
                    bn = os.path.basename(src)
                    if bn in MASCOT_GRID:
                        sc, sf, dc, df, fl, fr, ft = MASCOT_GRID[bn]
                        with Image.open(src) as im:
                            out = _decimate_and_feather_mascot(im.convert("RGBA"), sc, sf, dc, df, fl, fr, ft)
                            out.save(dst, format="PNG", compress_level=9)
                    else:
                        # 100% original resolution lossless 32-bit RGBA PNG for all 31 battle VFX!
                        shutil.copy2(src, dst)
                    return 1
                except Exception:
                    return 0
            vfx_ok = sum(ex.map(_copy_vfx, vfx_jobs))

    # 8. Built-in 1,722 HD Static Alternate Skins (`240x318` q88 JPEG from noname-for-dummies) + `assets/skin_manifest.json`
    skins_hd_dir = os.path.join(REPO_ROOT, "port", "assets", "skins_hd")
    if not os.path.isdir(skins_hd_dir):
        skins_hd_dir = os.path.join(REPO_ROOT, "build", "skins_hd")
    skins_ok = 0
    if os.path.isdir(skins_hd_dir):
        mf_src = os.path.join(skins_hd_dir, "skin_manifest.json")
        if os.path.isfile(mf_src):
            shutil.copy2(mf_src, os.path.join(stage, "assets", "skin_manifest.json"))
        skin_jobs = []
        for dp, _, fns in os.walk(skins_hd_dir):
            rel_dp = os.path.relpath(dp, skins_hd_dir)
            if rel_dp == ".":
                continue
            for fn in sorted(fns):
                if fn.lower().endswith(".jpg"):
                    skin_jobs.append((
                        os.path.join(dp, fn),
                        os.path.join(stage, "image", "skin", rel_dp, fn),
                    ))
        def _copy_skin(job):
            s, d = job
            os.makedirs(os.path.dirname(d), exist_ok=True)
            shutil.copy2(s, d)
            return 1
        with ThreadPoolExecutor(max_workers=workers) as ex:
            skins_ok = sum(ex.map(_copy_skin, skin_jobs))

    n = packer.pack_dir(stage, ["."], out_pak)
    sz = os.path.getsize(out_pak)
    print(
        f"ui_art.pak: packed {n} entries ({char_ok} portraits, {skins_ok} HD skins, {card_ok} upstream cards, {ty_cards_ok} Ten-Year cards, "
        f"{vfx_ok} Spine VFX/mascots, {bg_ok} bgs, {sp_ok} splashes, ui_atlas + shousha/xinwei TTF) = {sz:,} bytes -> {out_pak}"
    )


def _is_valid_mp3_file(path: str) -> bool:
    """Verify file is genuinely MPEG Layer III (rejects Ogg/ADTS AAC/M4A misnamed as .mp3)."""
    try:
        with open(path, "rb") as f:
            head = f.read(4096)
        if len(head) < 16:
            return False
        if head.startswith((b"OggS", b"RIFF", b"fLaC")) or head[4:8] == b"ftyp":
            return False
        off = 0
        if head[:3] == b"ID3" and len(head) >= 10:
            id3_sz = (
                ((head[6] & 0x7F) << 21)
                | ((head[7] & 0x7F) << 14)
                | ((head[8] & 0x7F) << 7)
                | (head[9] & 0x7F)
            )
            off = 10 + id3_sz
            if off + 4 > len(head):
                with open(path, "rb") as f:
                    f.seek(off)
                    head = f.read(4096)
                off = 0
        # Scan up to 2048 bytes past ID3 for a genuine MPEG Layer III sync (layer bits == 01, NOT ADTS AAC 00)
        end = min(len(head) - 3, off + 2048)
        for i in range(off, max(off, end)):
            b0 = head[i]
            b1 = head[i + 1]
            if b0 == 0xFF and (b1 & 0xE0) == 0xE0:
                version = (b1 >> 3) & 3
                layer = (b1 >> 1) & 3
                if version != 1 and layer == 1:  # Layer III (MP3)
                    return True
        return False
    except OSError:
        return False


def _is_cached(src: str, dst: str) -> bool:
    try:
        st_s = os.stat(src)
        st_d = os.stat(dst)
        if st_d.st_size <= 0 or st_d.st_mtime < st_s.st_mtime:
            return False
        return _is_valid_mp3_file(dst)
    except OSError:
        return False


def _transcode_mp3(
    src: str, dst: str, bitrate: str = "64k", channels: str = "2", sample_rate: str = "44100"
) -> bool:
    if _is_cached(src, dst):
        return True
    tmp = dst + ".tmp.mp3"
    try:
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        subprocess.run(
            [
                "ffmpeg", "-y", "-loglevel", "error", "-i", src,
                "-vn", "-ar", sample_rate, "-ac", channels,
                "-c:a", "libmp3lame", "-b:a", bitrate, "-compression_level", "7",
                tmp,
            ],
            check=True,
        )
        if os.path.exists(tmp) and os.path.getsize(tmp) > 0:
            os.replace(tmp, dst)
            return True
    except Exception:
        pass
    try:
        if os.path.exists(tmp):
            os.remove(tmp)
    except OSError:
        pass
    return False


def _copy_if_stale(src: str, dst: str) -> bool:
    if _is_cached(src, dst):
        return True
    try:
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(src, dst)
        return True
    except Exception:
        return False


def build_audio_pak(out_pak: str) -> None:
    stage = os.path.join(REPO_ROOT, "build", "audio_stage")
    os.makedirs(stage, exist_ok=True)
    expected_rel: set[str] = set()
    workers = max(2, min(8, (os.cpu_count() or 4)))

    # 1. Transcode ALL 15 upstream BGM tracks (14 MP3 + music_xiaying.webm -> MP3) to 44.1 kHz 64 kbps stereo
    bgm_dir = os.path.join(CORE_ROOT, "audio", "background")
    bgm_jobs: list[tuple[str, str]] = []
    if os.path.isdir(bgm_dir):
        for fn in sorted(os.listdir(bgm_dir)):
            low = fn.lower()
            if low.endswith(".mp3"):
                rel = os.path.join("audio", "background", fn)
            elif low.endswith(".webm"):
                rel = os.path.join("audio", "background", os.path.splitext(fn)[0] + ".mp3")
            else:
                continue
            expected_rel.add(rel.replace("\\", "/"))
            bgm_jobs.append((os.path.join(bgm_dir, fn), os.path.join(stage, rel)))

    with ThreadPoolExecutor(max_workers=workers) as ex:
        bgm_ok = sum(ex.map(lambda j: 1 if _transcode_mp3(j[0], j[1], "64k", "2", "44100") else 0, bgm_jobs))

    # 2. Pack ALL 60 battle & UI SFX (53 MP3 verbatim + 7 WAV -> MP3) + win fanfare
    sfx_cnt = 0
    wav_jobs: list[tuple[str, str]] = []
    for sub in ("effect", "win"):
        sdir = os.path.join(CORE_ROOT, "audio", sub)
        if not os.path.isdir(sdir):
            continue
        for fn in sorted(os.listdir(sdir)):
            low = fn.lower()
            src = os.path.join(sdir, fn)
            if low.endswith(".mp3"):
                rel = os.path.join("audio", sub, fn)
                expected_rel.add(rel.replace("\\", "/"))
                if _copy_if_stale(src, os.path.join(stage, rel)):
                    sfx_cnt += 1
            elif low.endswith(".wav"):
                rel = os.path.join("audio", sub, os.path.splitext(fn)[0] + ".mp3")
                expected_rel.add(rel.replace("\\", "/"))
                wav_jobs.append((src, os.path.join(stage, rel)))

    if wav_jobs:
        with ThreadPoolExecutor(max_workers=workers) as ex:
            sfx_cnt += sum(ex.map(lambda j: 1 if _transcode_mp3(j[0], j[1], "48k", "1", "24000") else 0, wav_jobs))

    # 2b. Overlay Shousha battle SFX (game_start.mp3, kill_effect_sound.mp3, old_link.mp3, old_damage*.mp3)
    sh_sfx_dir = os.path.join(REPO_ROOT, "port", "assets", "shousha", "audio", "effect")
    if os.path.isdir(sh_sfx_dir):
        for fn in sorted(os.listdir(sh_sfx_dir)):
            if not fn.lower().endswith(".mp3"):
                continue
            rel = os.path.join("audio", "effect", fn).replace("\\", "/")
            expected_rel.add(rel)
            if _copy_if_stale(os.path.join(sh_sfx_dir, fn), os.path.join(stage, rel)):
                sfx_cnt += 1

    # 3. Pack ALL upstream + Shousha delta card voices (default.mp3 + male + female, incl. shuiyanqijun/fudichouxin/etc.)
    card_v_cnt = 0
    for base_dir, croot in (
        (CORE_ROOT, os.path.join(CORE_ROOT, "audio", "card")),
        (os.path.join(REPO_ROOT, "port", "assets", "shousha"), os.path.join(REPO_ROOT, "port", "assets", "shousha", "audio", "card")),
    ):
        if not os.path.isdir(croot):
            continue
        for root_d, _dirs, files in os.walk(croot):
            for fn in sorted(files):
                if not fn.lower().endswith(".mp3"):
                    continue
                src = os.path.join(root_d, fn)
                rel = os.path.relpath(src, base_dir).replace("\\", "/")
                if rel in expected_rel:
                    continue
                expected_rel.add(rel)
                if _copy_if_stale(src, os.path.join(stage, rel)):
                    card_v_cnt += 1

    # 4. Pack 100% of ALL upstream + noname-for-dummies delta general skill voices, die voices, and quick-chat voices
    # Transcode >18 KB files to crisp 24 kHz 40 kbps mono MP3 (full 12 kHz speech bandwidth, 3x smaller, half Vita RAM)
    voice_jobs: list[tuple[str, str, str]] = []
    sh_audio_base = os.path.join(REPO_ROOT, "port", "assets", "shousha")
    for sub in ("skill", "die", "voice"):
        for base_dir, vroot in (
            (CORE_ROOT, os.path.join(CORE_ROOT, "audio", sub)),
            (sh_audio_base, os.path.join(sh_audio_base, "audio", sub)),
        ):
            if not os.path.isdir(vroot):
                continue
            for root_d, _dirs, files in os.walk(vroot):
                for fn in sorted(files):
                    if not fn.lower().endswith(".mp3"):
                        continue
                    src = os.path.join(root_d, fn)
                    rel = os.path.relpath(src, base_dir).replace("\\", "/")
                    if rel in expected_rel:
                        continue
                    expected_rel.add(rel)
                    voice_jobs.append((sub, src, os.path.join(stage, rel)))

    total_v = len(voice_jobs)
    done_v = 0
    t0 = time.time()
    lock = threading.Lock()
    counts = {"skill": 0, "die": 0, "voice": 0}

    def _proc_voice(job: tuple[str, str, str]) -> None:
        nonlocal done_v
        sub, src, dst = job
        ok = False
        if _is_cached(src, dst):
            ok = True
        elif os.path.getsize(src) <= 18 * 1024 and _is_valid_mp3_file(src):
            ok = _copy_if_stale(src, dst)
        else:
            ok = _transcode_mp3(src, dst, "40k", "1", "24000")
            if not ok:
                ok = _copy_if_stale(src, dst)
        with lock:
            if ok:
                counts[sub] += 1
            done_v += 1
            if done_v % 1000 == 0 or done_v == total_v:
                dt = max(0.01, time.time() - t0)
                rate = done_v / dt
                eta = (total_v - done_v) / max(0.1, rate)
                print(
                    f"[audio] {done_v}/{total_v} ({done_v * 100.0 / max(1, total_v):.1f}%) "
                    f"{rate:.1f}/s elapsed={dt:.1f}s eta={eta:.0f}s",
                    flush=True,
                )

    print(f"[audio] Transcoding/staging {total_v} upstream voice lines ({workers} workers)...", flush=True)
    with ThreadPoolExecutor(max_workers=workers) as ex:
        list(ex.map(_proc_voice, voice_jobs))

    # Prune any stale files in stage not part of expected_rel
    for root_d, _dirs, files in os.walk(stage):
        for fn in files:
            full = os.path.join(root_d, fn)
            rel = os.path.relpath(full, stage).replace("\\", "/")
            if rel not in expected_rel:
                try:
                    os.remove(full)
                except OSError:
                    pass

    n = packer.pack_dir(stage, ["."], out_pak)
    sz = os.path.getsize(out_pak)
    print(
        f"audio.pak: packed {n} audio tracks ({bgm_ok} BGMs, {sfx_cnt} SFX, "
        f"{card_v_cnt} card voices, {counts['skill']} skill voices, {counts['die']} die voices, "
        f"{counts['voice']} quick voices, {sz:,} bytes / {sz / 1048576:.1f} MiB) -> {out_pak}",
        flush=True,
    )


def main() -> int:
    os.makedirs(os.path.join(REPO_ROOT, "build", "packs"), exist_ok=True)
    if "--audio-only" not in sys.argv:
        build_ui_art_pak(os.path.join(REPO_ROOT, "build", "packs", "ui_art.pak"))
    if "--art-only" not in sys.argv:
        build_audio_pak(os.path.join(REPO_ROOT, "build", "packs", "audio.pak"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
