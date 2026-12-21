#!/usr/bin/env python3
"""
build_core_pak.py -- Transpiles upstream/noname/apps/core TypeScript files via
crates/noname-ts-packer (oxc) and packs the real Noname rules core + Standard
Identity / Card / Character packs into a single NNPK v1 archive (core_code.pak).
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
sys.path.insert(0, SCRIPT_DIR)
import pack_noname_assets as packer


DEFAULT_INCLUDES = [
    "noname.js",
    "noname",
    "game",
    "card",
    "character",
    "mode",
    "extension",
]

SKIP_EXTS = (
    ".ts", ".d.ts", ".vue", ".css", ".md", ".txt",
    ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp",
    ".mp3", ".ogg", ".wav", ".m4a",
    ".ttf", ".otf", ".woff", ".woff2",
)
SKIP_NAMES = (".DS_Store", "Thumbs.db", ".gitkeep", "LICENSE", "asset.json")


def stage_core(src_core: str, ts_out: str, stage_dir: str, includes: list[str]) -> None:
    if os.path.exists(stage_dir):
        shutil.rmtree(stage_dir)
    os.makedirs(stage_dir, exist_ok=True)

    for rel in includes:
        src = os.path.join(src_core, rel)
        if not os.path.exists(src):
            continue
        dst = os.path.join(stage_dir, rel)
        if os.path.isfile(src):
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copy2(src, dst)
        else:
            for root, _, files in os.walk(src):
                for fn in files:
                    low = fn.lower()
                    if low.endswith(SKIP_EXTS) or fn in SKIP_NAMES or fn.startswith("._"):
                        continue
                    full = os.path.join(root, fn)
                    r = os.path.relpath(full, src_core)
                    d = os.path.join(stage_dir, r)
                    os.makedirs(os.path.dirname(d), exist_ok=True)
                    shutil.copy2(full, d)

    # Overlay ALL transpiled TypeScript -> ES2022 JS outputs across every module
    for root, _, files in os.walk(ts_out):
        for fn in files:
            if not fn.endswith(".js"):
                continue
            full = os.path.join(root, fn)
            r = os.path.relpath(full, ts_out)
            top = r.split(os.sep)[0]
            if top not in ("noname", "card", "character", "mode", "extension", "game"):
                continue
            d = os.path.join(stage_dir, r)
            os.makedirs(os.path.dirname(d), exist_ok=True)
            shutil.copy2(full, d)

    # Expand Vite's `import.meta.glob(["./*.js", "!./index.js"], { eager: true })` in
    # `character/offline/skill/index.js` into standard static ES2022 imports for QuickJS-ng!
    off_skill_dir = os.path.join(stage_dir, "character", "offline", "skill")
    off_skill_idx = os.path.join(off_skill_dir, "index.js")
    if os.path.isdir(off_skill_dir) and os.path.exists(off_skill_idx):
        with open(off_skill_idx, "r", encoding="utf-8") as f:
            txt = f.read()
        if "import.meta.glob" in txt:
            sibs = sorted(fn for fn in os.listdir(off_skill_dir) if fn.endswith(".js") and fn != "index.js")
            lines = [f'import _m{i} from "./{fn}";' for i, fn in enumerate(sibs)]
            mods = ", ".join(f"_m{i}" for i in range(len(sibs)))
            lines.append(f"const skills = Object.assign({{}}, {mods});")
            lines.append("export default skills;")
            with open(off_skill_idx, "w", encoding="utf-8") as f:
                f.write("\n".join(lines) + "\n")
            print(f"build_core_pak: expanded import.meta.glob in character/offline/skill/index.js ({len(sibs)} modules)")

    # Patch mode/single.js so Single 1v1 (`normal` / `changban` / `dianjiang` / `wuxianhuoli`) strictly respects
    # BOTH the user's enabled character packs (`lib.config.characters`) AND enabled card packs (`lib.config.cards`),
    # instead of forcing the tiny 37-hero roster or 52-card fixed `singlePile` (which omits 青龙偃月刀/雌雄双股剑/
    # 五谷丰登/闪电/木牛流马/酒/火攻/朱雀羽扇/古锭刀/藤甲/白银狮子)!
    single_js = os.path.join(stage_dir, "mode", "single.js")
    if os.path.isfile(single_js):
        with open(single_js, "r", encoding="utf-8") as f:
            stxt = f.read()
        old_reinit = """\t\tfor (var i in lib.characterSingle) {
\t\t\tlib.character[i] = lib.characterSingle[i];
\t\t}
\t\tfor (var j in lib.singleTranslate) {
\t\t\tlib.translate[j] = lib.singleTranslate[j];
\t\t}"""
        new_reinit = """\t\tfor (var j in lib.singleTranslate) {
\t\t\tif (lib.character[j] || j.endsWith("_info") || j.endsWith("_append")) lib.translate[j] = lib.singleTranslate[j];
\t\t}"""
        old_normal = """\t\t\t\t\t_status.characterlist = [];
\t\t\t\t\tfor (var i in characterSingle) {
\t\t\t\t\t\tif (!jin && characterSingle[i].group === "jin") {
\t\t\t\t\t\t\tcontinue;
\t\t\t\t\t\t}
\t\t\t\t\t\tlib.character[i] = characterSingle[i];
\t\t\t\t\t\t_status.characterlist.push(i);
\t\t\t\t\t}"""
        new_normal = """\t\t\t\t\t_status.characterlist = [];
\t\t\t\t\tvar _cfgChars = Array.isArray(lib.config.characters) ? lib.config.characters : [];
\t\t\t\t\tvar _seenS = Object.create(null);
\t\t\t\t\tfor (var _pi = 0; _pi < _cfgChars.length; _pi++) {
\t\t\t\t\t\tvar _pkObj = lib.characterPack && lib.characterPack[_cfgChars[_pi]];
\t\t\t\t\t\tif (!_pkObj) continue;
\t\t\t\t\t\tfor (var _ci in _pkObj) {
\t\t\t\t\t\t\tif (!_seenS[_ci] && lib.character[_ci] && !lib.filter.characterDisabled(_ci) && !lib.filter.characterDisabled2(_ci)) {
\t\t\t\t\t\t\t\t_seenS[_ci] = 1;
\t\t\t\t\t\t\t\t_status.characterlist.push(_ci);
\t\t\t\t\t\t\t}
\t\t\t\t\t\t}
\t\t\t\t\t}
\t\t\t\t\tif (_status.characterlist.length < 12) {
\t\t\t\t\t\tfor (var _ci2 in lib.character) {
\t\t\t\t\t\t\tif (!_seenS[_ci2] && !lib.filter.characterDisabled(_ci2) && !lib.filter.characterDisabled2(_ci2)) {
\t\t\t\t\t\t\t\t_seenS[_ci2] = 1;
\t\t\t\t\t\t\t\t_status.characterlist.push(_ci2);
\t\t\t\t\t\t\t}
\t\t\t\t\t\t}
\t\t\t\t\t}
\t\t\t\t\tif (_status.characterlist.length < 12) {
\t\t\t\t\t\tvar _fbTr = {caocao:"曹操",simayi:"司马懿",xiahoudun:"夏侯惇",zhangliao:"张辽",xuzhu:"许褚",guojia:"郭嘉",zhenji:"甄姬",xiahouyuan:"夏侯渊",caoren:"曹仁",xuhuang:"徐晃",dianwei:"典韦",niujin:"牛金",liubei:"刘备",guanyu:"关羽",zhangfei:"张飞",zhugeliang:"诸葛亮",zhaoyun:"赵云",machao:"马超",huangyueying:"黄月英",huangzhong:"黄忠",weiyan:"魏延",menghuo:"孟获",zhurong:"祝融",jiangwei:"姜维",sunquan:"孙权",ganning:"甘宁",lvmeng:"吕蒙",huanggai:"黄盖",zhouyu:"周瑜",daqiao:"大乔",luxun:"陆逊",sunshangxiang:"孙尚香",xiaoqiao:"小乔",zhoutai:"周泰",sunjian:"孙坚",huatuo:"华佗",lvbu:"吕布",diaochan:"貂蝉",pangde:"庞德",hejin:"何进",yanliangwenchou:"颜良文丑"};
\t\t\t\t\t\tfor (var _fk in _fbTr) if (!lib.translate[_fk]) lib.translate[_fk] = _fbTr[_fk];
\t\t\t\t\t\tfor (var i in characterSingle) {
\t\t\t\t\t\t\tif (!jin && characterSingle[i].group === "jin") continue;
\t\t\t\t\t\t\tif (!_seenS[i]) {
\t\t\t\t\t\t\t\t_seenS[i] = 1;
\t\t\t\t\t\t\t\tlib.character[i] = characterSingle[i];
\t\t\t\t\t\t\t\t_status.characterlist.push(i);
\t\t\t\t\t\t\t}
\t\t\t\t\t\t}
\t\t\t\t\t}"""
        old_cb = """\t\t\t_status.characterlist = [];
\t\t\tfor (var i = 0; i < lib.changbanCharacter.length; i++) {
\t\t\t\tvar name = lib.changbanCharacter[i];
\t\t\t\tif (lib.character[name] && !lib.filter.characterDisabled(name)) {
\t\t\t\t\t_status.characterlist.push(name);
\t\t\t\t}
\t\t\t}"""
        new_cb = """\t\t\t_status.characterlist = [];
\t\t\tvar _cbCfg = Array.isArray(lib.config.characters) ? lib.config.characters : [];
\t\t\tvar _cbSeen = Object.create(null);
\t\t\tfor (var _cpi = 0; _cpi < _cbCfg.length; _cpi++) {
\t\t\t\tvar _cpk = lib.characterPack && lib.characterPack[_cbCfg[_cpi]];
\t\t\t\tif (!_cpk) continue;
\t\t\t\tfor (var _cci in _cpk) {
\t\t\t\t\tif (!_cbSeen[_cci] && lib.character[_cci] && !lib.filter.characterDisabled(_cci) && !lib.filter.characterDisabled2(_cci)) {
\t\t\t\t\t\t_cbSeen[_cci] = 1;
\t\t\t\t\t\t_status.characterlist.push(_cci);
\t\t\t\t\t}
\t\t\t\t}
\t\t\t}
\t\t\tif (_status.characterlist.length < 12) {
\t\t\t\tfor (var i = 0; i < lib.changbanCharacter.length; i++) {
\t\t\t\t\tvar name = lib.changbanCharacter[i];
\t\t\t\t\tif (!_cbSeen[name] && lib.character[name] && !lib.filter.characterDisabled(name)) {
\t\t\t\t\t\t_cbSeen[name] = 1;
\t\t\t\t\t\t_status.characterlist.push(name);
\t\t\t\t\t}
\t\t\t\t}
\t\t\t}"""
        old_dj = """\t\t\t\tfor (var i in lib.character) {
\t\t\t\t\tif (lib.filter.characterDisabled2(i, "ignoreForibidden")) {
\t\t\t\t\t\tcontinue;
\t\t\t\t\t}
\t\t\t\t\tlist.push(i);
\t\t\t\t}"""
        new_dj = """\t\t\t\tfor (var i in lib.character) {
\t\t\t\t\tif (lib.filter.characterDisabled(i) || lib.filter.characterDisabled2(i, "ignoreForibidden")) {
\t\t\t\t\t\tcontinue;
\t\t\t\t\t}
\t\t\t\t\tlist.push(i);
\t\t\t\t}"""
        old_normal_pile = """\t\tif (_status.mode == "normal") {
\t\t\tlib.card.list = lib.singlePile.slice(0);
\t\t\tgame.fixedPile = true;"""
        new_normal_pile = """\t\tif (_status.mode == "normal") {
\t\t\tif (!Array.isArray(lib.card.list) || lib.card.list.length < 20) {
\t\t\t\tlib.card.list = lib.singlePile.slice(0);
\t\t\t}"""
        old_cb_strip = """\t\t\tfor (var i = 0; i < lib.card.list.length; i++) {
\t\t\t\tvar card = lib.card.list[i];
\t\t\t\tif (card[2] == "muniu" || card[2] == "shandian" || (card[2] == "tengjia" && card[0] == "club") || (card[2] == "wuxie" && card[0] == "diamond" && card[1] == 12)) {
\t\t\t\t\tlib.card.list.splice(i--, 1);
\t\t\t\t}
\t\t\t}"""
        new_cb_strip = """\t\t\t// Honor full enabled card packs in changban (keeps muniu/shandian/tengjia/wuxie)"""
        old_wx_pile = """\t\t\tlib.card.list = lib.singlePile_wuxianhuoli.slice(0);
\t\t\tgame.fixedPile = true;"""
        new_wx_pile = """\t\t\tif (!Array.isArray(lib.card.list) || lib.card.list.length < 20) {
\t\t\t\tlib.card.list = lib.singlePile_wuxianhuoli.slice(0);
\t\t\t}"""
        assert old_reinit in stxt, "single.js onreinit anchor missing"
        assert old_normal in stxt, "single.js normal anchor missing"
        assert old_cb in stxt, "single.js changban anchor missing"
        assert old_dj in stxt, "single.js dianjiang anchor missing"
        assert old_normal_pile in stxt, "single.js normal card pile anchor missing"
        assert old_cb_strip in stxt, "single.js changban card strip anchor missing"
        assert old_wx_pile in stxt, "single.js wuxianhuoli card pile anchor missing"
        stxt = (
            stxt.replace(old_reinit, new_reinit, 1)
            .replace(old_normal, new_normal, 1)
            .replace(old_cb, new_cb, 1)
            .replace(old_dj, new_dj, 1)
            .replace(old_normal_pile, new_normal_pile, 1)
            .replace(old_cb_strip, new_cb_strip, 1)
            .replace(old_wx_pile, new_wx_pile, 1)
        )
        with open(single_js, "w", encoding="utf-8") as f:
            f.write(stxt)
        print("build_core_pak: patched mode/single.js (1v1/changban/dianjiang/wuxianhuoli now strictly honor enabled character & card packs)")

    # Build complete canonical Chinese fallback dictionary (`assets/all_translate.json`) across ALL 26 character packs,
    # 10 card packs, and 11 modes so NO hero (e.g. niujin/zhangqiying/zhurong/menghuo/lingcao/beimihu/caiyang) or card
    # EVER renders as raw Pinyin even when sibling packs are disabled or loaded asynchronously!
    build_all_translate_json(src_core, stage_dir)


def build_all_translate_json(src_core: str, stage_dir: str) -> None:
    pat_tr = re.compile(r'^\s*["\']?([a-zA-Z0-9_]+)["\']?\s*:\s*["\']([^"\'\\]{1,28})["\']', re.M)
    tr_map: dict[str, str] = {}

    def scan_file(path: str) -> None:
        if not os.path.isfile(path):
            return
        with open(path, "r", encoding="utf-8", errors="ignore") as f:
            txt = f.read()
        for k, v in pat_tr.findall(txt):
            if k.endswith(("_info", "_append", "_bg", "_prefix", "_ab", "_die", "_skill")):
                continue
            if not any("\u4e00" <= ch <= "\u9fff" for ch in v):
                continue
            if k not in tr_map:
                tr_map[k] = v

    # Strict canonical priority: core packs first, `old`/`diy` LAST so canonical names (黄忠/甄姬/牛金) always win!
    char_root = os.path.join(src_core, "character")
    priority_packs = [
        "standard", "shenhua", "yijiang", "refresh", "sp", "extra",
        "mobile", "onlyOL", "sb", "tw", "clan", "huicui", "shiji",
        "xianding", "sp2", "jsrg", "newjiang", "bingshi", "sxrm",
        "collab", "yingbian", "offline", "sixiang", "key", "diy", "old",
    ]
    seen_packs = set()
    for pk in priority_packs:
        seen_packs.add(pk)
        scan_file(os.path.join(char_root, pk, "translate.js"))
    if os.path.isdir(char_root):
        for pk in sorted(os.listdir(char_root)):
            if pk not in seen_packs:
                scan_file(os.path.join(char_root, pk, "translate.js"))

    # All 10 card packs
    card_root = os.path.join(src_core, "card")
    if os.path.isdir(card_root):
        for fn in sorted(os.listdir(card_root)):
            if fn.endswith(".js"):
                scan_file(os.path.join(card_root, fn))

    # Mode translate files (Guozhan src/translate + all mode/*.js)
    gz_tr_dir = os.path.join(src_core, "mode", "guozhan", "src", "translate")
    if os.path.isdir(gz_tr_dir):
        for dp, _, fns in os.walk(gz_tr_dir):
            for fn in sorted(fns):
                if fn.endswith(".js"):
                    scan_file(os.path.join(dp, fn))
    mode_root = os.path.join(src_core, "mode")
    if os.path.isdir(mode_root):
        for fn in sorted(os.listdir(mode_root)):
            if fn.endswith(".js"):
                scan_file(os.path.join(mode_root, fn))

    # Explicit getter-based upstream names (e.g., sixiang `get std_nanhualaoxian()`)
    tr_map.setdefault("std_nanhualaoxian", "标南华老仙")

    # Populate every `gz_*` character in mode/guozhan/src/character so Guozhan never shows raw IDs
    gz_char_dir = os.path.join(src_core, "mode", "guozhan", "src", "character")
    if os.path.isdir(gz_char_dir):
        for fn in sorted(os.listdir(gz_char_dir)):
            if not fn.endswith(".js"):
                continue
            txt = open(os.path.join(gz_char_dir, fn), encoding="utf-8", errors="ignore").read()
            for cid in re.findall(r"^\s*(gz_[a-zA-Z0-9_]+)\s*:", txt, re.M):
                if cid in tr_map:
                    continue
                b1 = re.sub(r"^gz_", "", cid)
                b2 = re.sub(r"^(?:gz_|re_|old_|sp_|sb_|xin_|tw_|dc_|ol_|ws_|mb_|pk_|yj_)+", "", cid)
                nm = tr_map.get(b1) or tr_map.get(b2)
                if nm:
                    tr_map[cid] = nm

    out_path = os.path.join(stage_dir, "assets", "all_translate.json")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(tr_map, f, ensure_ascii=False, separators=(",", ":"))
    print(f"build_core_pak: wrote {len(tr_map)} canonical Chinese fallback names -> assets/all_translate.json ({os.path.getsize(out_path)//1024} KiB)")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default=os.path.join(REPO_ROOT, "upstream", "noname", "apps", "core"))
    ap.add_argument("--out", default=os.path.join(REPO_ROOT, "build", "packs", "core_code.pak"))
    ap.add_argument("--skip-transpile", action="store_true")
    args = ap.parse_args()

    ts_out = os.path.join(REPO_ROOT, "build", "core_ts_out")
    stage_dir = os.path.join(REPO_ROOT, "build", "core_stage")

    bin_path = os.path.join(REPO_ROOT, "crates", "noname-ts-packer", "target", "release", "noname-ts-packer")
    if not args.skip_transpile:
        if not os.path.exists(bin_path):
            print(f"error: missing {bin_path}; build crates/noname-ts-packer first", file=sys.stderr)
            return 1
        subprocess.run([bin_path, args.src, ts_out], check=True)

    stage_core(args.src, ts_out, stage_dir, DEFAULT_INCLUDES)
    if os.path.exists(bin_path):
        subprocess.run([bin_path, "--minify-dir", stage_dir], check=True)
    n = packer.pack_dir(stage_dir, ["."], args.out)
    sz = os.path.getsize(args.out)
    print(f"build_core_pak: packed {n} entries ({sz:,} bytes) -> {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
