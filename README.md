# 无名杀 PS Vita 移植版（Noname PS Vita）

[![Platform](https://img.shields.io/badge/Platform-PS%20Vita%20(960%C3%97544)-0070cc?logo=playstation)](port/CMakeLists.txt)
[![Upstream Noname](https://img.shields.io/badge/Upstream-libnoname%2Fnoname%20v1.11.7-c89b3c)](https://github.com/libnoname/noname)
[![UI Runtime](https://img.shields.io/badge/UI%20Engine-pocket--nexus%2Fpocketjs-e05d44)](https://github.com/pocket-nexus/pocketjs)
[![License](https://img.shields.io/badge/License-GPL--3.0-green)](#开源协议与声明)

将开源三国杀引擎 **[libnoname/noname](https://github.com/libnoname/noname)**（`v1.11.7`）完整移植至 **PlayStation Vita**（原生横屏 `960×544`、扩展内存模式 `ATTRIBUTE2=12`、目标 60 FPS），结合 **[pocket-nexus/pocketjs](https://github.com/pocket-nexus/pocketjs)** 原生 UI 运行时、**Cortex-A9 NEON 硬化 C11 / QuickJS-ng 宿主** 与预置字节码/动皮资源，实现 **单包自包含 VPK、安装即玩**。

> [!IMPORTANT]
> ### 上游项目仓库与 AI 辅助移植声明
> - **上游游戏核心仓库**：本项目的全部三国杀规则引擎、武将技能、卡牌逻辑、游戏模式与原版基础素材均源自 **[https://github.com/libnoname/noname](https://github.com/libnoname/noname)**（固定基线提交 `2c60f1653b22a93af466afc7449d236666eb9078`，GPL-3.0）。
> - **上游原生 UI 引擎仓库**：原生布局、动画与批处理渲染管线基于 **[https://github.com/pocket-nexus/pocketjs](https://github.com/pocket-nexus/pocketjs)**（`pocketjs-core`，固定基线提交 `046a899954af43b4e2f81e86e5edea4e037bca1f` + [port/patches/pocketjs-vita.patch](port/patches/pocketjs-vita.patch)）。
> - **高清皮肤/动皮/特效素材参考仓库**：内置高清静态皮肤、实时 60 FPS 动皮/灵宠及补充音效特效参考自 **[https://github.com/lieren2023/noname-for-dummies](https://github.com/lieren2023/noname-for-dummies)**。
> - **嵌入式 JS 引擎**：基于 **[https://github.com/quickjs-ng/quickjs](https://github.com/quickjs-ng/quickjs)**（已附加循环 ESM 字节码与 O(1) 堆/GC 统计补丁）。
> - **AI 辅助移植说明**：**本项目的 PS Vita 移植架构设计、C11/Rust 宿主运行时、QuickJS-ng / PocketJS 桥接、十周年 × 手杀原生横屏 UI 还原、战斗热路径性能优化、资源预烘焙管线及自动化构建测试工作流均由 AI 辅助开发与验证完成。** 实机游玩过程中如遇冷门扩展或边界技能异常，欢迎提交 Issue 并附带运行日志以便持续完善。

---

## 实机运行 UI 截图

以下均为当前版本在原生 `960×544` 分辨率下的真实运行时画面（采用十周年 × 手杀无损水墨牌面、`960×544` 点对点桌布、无缝羽化桌宠、高清战斗 VFX、240×318 武将立绘、内置 1,722 张高清皮肤 / 87 套实时 60 FPS 动皮与 4 页共享中文字体货架图集）：

| 模式封面主界面（十周年 × 手杀全高竖幅） | 8 人身份局实战（雕龙桌布 + 南蛮/杀特效 + 技能对白 + 无缝桌宠） |
| :---: | :---: |
| ![模式封面主界面](docs/screenshots/01_main_menu.png) | ![8人身份局实战](docs/screenshots/02_battle_identity.png) |
| **居中选将弹窗（自由选将 / 身份与座次点选 / 即时详情）** | **武将详情资料卡（1,722 高清皮肤 + 87 套实时动皮 + 语音试听）** |
| ![选将弹窗](docs/screenshots/09_choose_character.png) | ![武将详情与皮肤](docs/screenshots/10_hero_detail_skins.png) |
| **炉石模式（双边随从战场 + 10 宝石水晶 + 双怒气条）** | **战棋模式（8×5 战术棋盘 + 焦点单位信息面板）** |
| ![炉石模式](docs/screenshots/03_stone_battlefield.png) | ![战棋模式](docs/screenshots/04_chess_tactical.png) |
| **塔防模式（9×11 古道防线 + 布防招募弹窗）** | **乱斗模式（12 官方场景双栏分页大厅）** |
| ![塔防模式](docs/screenshots/05_tafang_defense.png) | ![乱斗大厅](docs/screenshots/06_brawl_lobby.png) |
| **联机大厅（原生 SceNet WebSocket + SceImeDialog 键盘）** | **暗金 6 标签菜单（★ 实时动皮 84 将图鉴 / 音效 / 扩展热启停）** |
| ![联机大厅](docs/screenshots/07_connect_lobby.png) | ![设置与实时动皮菜单](docs/screenshots/08_menu_extensions.png) |

---

## 核心特性与技术架构

本项目采用 **Scheme A 融合架构**：100% 保留上游 `libnoname/noname` 规则与技能逻辑，绕开浏览器 DOM 渲染瓶颈，直接投射到 Rust `pocketjs-core` + PS Vita `vita2d`/GXM 硬件管线：

### 1. 完整上游内容与自包含单 VPK（`~401 MiB`）
- **11 种官方游戏模式全覆盖**：身份（标准/明忠/应变）、国战双将（50/50 居中分屏、`.5` 半血、暗置/珠联璧合/阴阳鱼/鏖战提示）、对决（2v2/3v3 队友手牌一览/守卫剑阁）、斗地主（经典/欢乐/兵临 + 炸弹加倍）、单挑（新 1v1/长坂坡，完整遵循武将包配置）、挑战 Boss（单控切席位/伤害统计）、战棋（8×5 棋盘）、塔防（9×11 古道防线）、炉石（双边 8 随从 + 10 宝石水晶 + 双怒气）、乱斗（12 特色场景大厅 + 灵力条）、联机大厅（原生 `SceNet` RFC 6455 WebSocket + `SceImeDialog` 系统虚拟键盘 + 房主配置/准备/开始/踢人）。
- **全量高清素材、皮肤、动皮与语音内置**：
  - 全部 **26 个武将扩展包**（3,016 张 `240×318` 高清立绘 + **1,722 张内置高清静态皮肤**）与 **10 个卡牌包**（288 张无损 32-bit 十周年水墨牌 + 卡牌详情资料弹窗）。
  - 直接内置 `packs_ext/dlc_dynamic_skins.pak`（**87 套实时 60 FPS 动皮：72 款武将动皮覆盖 84 位武将 + 15 只动态灵宠桌宠**），支持在武将详情浮窗（`△`）内按 `□` 即时切换动皮/静皮/原画并持久化。
  - **27 张 `960×544` 桌布**、**11 张高清模式封面**、**66 套高清战斗 VFX**（含透视战火开局漫天箭雨/火球、高清重制万箭齐发、铁索连环传导链、全武器/锦囊/限定特效）+ **3 套无缝羽化动态桌宠**（甄姬/貂蝉/小杀）。
  - **9,941 条全量音频**（15 首 BGM + 66 条全局/牌效音 + 全武将技能/阵亡语音），设置菜单支持 **背景音效与游戏音效独立开关与音量调节**。

### 2. PS Vita 全栈性能与稳定性工程（零画质损失）
- **ARMv7 Cortex-A9 + NEON 全栈编译**：QuickJS-ng、C11 宿主与 Rust `pocketjs-core` 统一启用 `-mcpu=cortex-a9 -mfpu=neon`。
- **引擎与渲染开销压至 `< 1 ms`**：
  - 全量核心 UI 节点启用 `LAYOUT_FORMULA`（跳过冗余 Taffy 求解，实测 `taffy = 0.00 ms`），`pocketjs-core` 升级单趟扁平命令缓冲区、隐藏节点提前裁剪及 9-slice 圆角边框纹理（单帧 `prep + flush ≈ 0.81 ms`）。
  - **4 页 `1024×1024` 共享中文字体货架图集**（正文 `shousha` + 书法体 `xinwei`，8 邻域描边锐化），换页优先选择未占/闲置页，稳态命中率 **99.7%**，彻底消除快速翻页 `gpuW` 同步阻塞。
- **战斗 JS 热路径深度加速**：
  - 内置 11 项 100% 规则等价的 QuickJS 热路径加速器（`get.info`、`Player#hasSkill`、`Player#hasSkillTag`、`game.checkMod`、`Player#getCards`/`countCards`/`getVCards`、`game.expandSkills`/`filterSkills`、`GameEvent#trigger`），实测 8 人自动激战稳态 `js+ai` 提速 **3.1×**，单帧峰值下降 **8.8×**。
  - 主循环采用 **逐微任务时间片切片** 与 `NNP_JS_EVENT` / `NNP_AI_SLICE` / `auto_gc` 细粒度监控，避免重型 AI 续体堆积。
- **多核零阻塞 I/O 与秒开预热**：
  - VPK 直接内置可移植预热字节码包 `app0:/bc/qbc_bundle_v2.bin`（60 个核心模块单次顺序读预热），全新安装首次启动亦可快速进场，模式热切换仅需 `~0.26 秒`。
  - Core 1 专用后台线程负责非阻塞纹理预解码（`.gxt` 零拷贝 BC3 / PNG）、异步存档写盘（防抖 + 脏内容比对）与异步 DNS；Core 2 专用线程负责 MP3/OGG 流式解码混音；GXM `--wrap` 硬化保障 LiveArea 休眠无缝恢复。

---

## 安装与运行说明

### 1. 安装（推荐直接下载 GitHub Release）
1. 前往本仓库的 **[Releases](../../releases)** 页面，下载最新版本自包含安装包 `Noname-PSVita-vX.Y.Z.vpk`（单包内置全部代码、原画、动皮、字体与语音，无需额外下载数据包）。
2. 将 `.vpk` 拷贝至 PS Vita（`ux0:`），确保预留至少 `1 GB` 可用空间后使用 **VitaShell** 安装；或在 PC 端直接拖入 **Vita3K** 模拟器运行。
   - **PS Vita 1000 极速免解压安装法（强烈推荐给空间紧张或老旧 SD2Vita）**：本包已将大型 `.pak` 设为 `ZIP_STORED` 免 CPU 解压并严格控制 LiveArea PNG 体积；若直接安装 `.vpk` 仍受限，可在电脑端用 7-Zip/WinRAR 将 `.vpk` 解压为文件夹拷入 `ux0:`，再在 VitaShell 中选中该文件夹按 **`△` → `More` → `Install folder`**，约 3 秒即可免解压完成安装。
3. **动态皮肤与自定义扩展**：
   - 87 套实时 60 FPS 动皮与 15 只灵宠已内置在 VPK 中，开箱即用：可在 **菜单 → `武将` → `★ 实时动皮`** 浏览，在 **菜单 → `选项` → `★ 动皮`** 开启自动动皮或切换桌宠。
   - 如需加载额外自定义 `.pak` 扩展包，可放入 `ux0:data/noname/packs/` 自动热挂载。

### 2. PS Vita 物理按键与触控操作指南

全界面同时支持 **前屏直接触控** 与 **PS Vita 物理按键** 双模操作：

| 按键 / 触控 | 对局内功能 | 弹窗 / 菜单 / 详情内功能 |
| :--- | :--- | :--- |
| **前屏触控** | 点牌/目标/装备、长按手牌看说明、左右滑动翻页手牌、点 `?` 猜身份、点武将看详情、点 `+` 展开顶栏、点牌堆开记牌器、点左上快捷条触发不无懈/队友手牌 | 翻页、选将、移牌、切换标签、点击联机地址呼出系统键盘 |
| **十字键 `←` / `→` 或左摇杆** | 切换手牌（多手牌自动滑动） | 切换选项 / 详情内切换场上武将 |
| **十字键 `↑` / `↓`** | 选择可选目标席位 / 战棋与塔防棋盘移动游标 | 菜单上下移动 / 观星切换牌堆顶底区 |
| **`×` (Cross)** | 选中手牌 / 确认出牌或发动技能 | 确认选项 / 详情内试听技能语音 / 观星移牌 / 终局再来一局 |
| **`○` (Circle)** | 取消选择 / 跳过响应 | 关闭当前浮窗（含队友手牌、记牌器、菜单）或提交观星 |
| **`□` (Square)** | 一键开关 **智能托管 AI** | 详情浮窗内 **即时切换武将皮肤/动皮** / 主界面直达武将包设置 |
| **`△` (Triangle)** | 打开/关闭 **武将详情与技能资料浮窗** | 关闭详情浮窗 |
| **`L` / `R` 肩键** | 循环并触发主动技能按钮 | 选将/乱斗翻页、菜单切换 6 大标签页、观星同区调序 |
| **`START`** | 打开/关闭 **6 标签游戏菜单**（开始/选项/武将/卡牌/扩展/其它） | 关闭菜单 |
| **`SELECT`** | 打开/关闭 **可触摸滚动战报抽屉** | 关闭战报抽屉 |
| **`L + R + SELECT`** | 开关 **实时性能监控 HUD**（FPS / JS / Taffy / DrawCall / LRU / VRAM） | — |

---

## 项目目录结构

```text
.
├── .github/
│   └── workflows/
│       ├── ci.yml                     # PR / 提交自动化桌面端编译与 ASan/UBSan 回归检查
│       └── release-vpk.yml            # VERSION 更新 / Tag 推送自动构建并发布含版本号 VPK
├── crates/
│   ├── noname-pocket-core/            # Scheme A PocketJS Rust 静态库桥接 (ARMv7 Cortex-A9 + NEON)
│   └── noname-ts-packer/              # 基于 oxc 的离线 TS -> ES2022 转译与 AST 压缩器
├── docs/
│   └── screenshots/                   # 10 张真实 960×544 运行时 UI 截图
├── port/
│   ├── CMakeLists.txt                 # Desktop 与 PS Vita (ATTRIBUTE2=12) 双端 CMake 构建配置
│   ├── app/
│   │   └── noname_main.c              # C11 宿主主循环、QuickJS-ng 字节码预热、Core 1 异步纹理/写盘
│   ├── assets/
│   │   ├── shousha/                   # 十周年 × 手杀无损 UI 图集、水墨牌面、Spine VFX/桌宠与增量音效
│   │   ├── skins_hd/                  # 1,722 张内置 240×318 高清静态武将皮肤与 skin_manifest.json
│   │   ├── packs_ext/                 # 预烘焙 87 套 60 FPS 实时动皮与动态灵宠包（dlc_dynamic_skins.pak）
│   │   └── dynamic_manifest.json      # 实时动皮清单（供双字体子集化收录完整中文字形）
│   ├── desktop/                       # 桌面端无头测试与截图宿主入口
│   ├── js/
│   │   ├── noname_dom_bridge.js       # 虚拟 DOM Facade + PocketJS HostOps 批处理编码器
│   │   ├── prelude.js                 # Web / Browser API 兼容层（crypto / IndexedDB / WebSocket 等）
│   │   ├── vita_preload.js            # VitaFileSystemAdapter、横屏默认配置与 11 项战斗热路径加速器
│   │   ├── vita_noname_ui.js          # 960×544 全模式原生 UI 投射、动皮与手柄/触控交互层
│   │   ├── landscape_ui.js            # 无资源包兜底演示界面
│   │   ├── brand_header.png           # 标题印章素材
│   │   ├── ico_peek_eye.png           # 高清队友手牌查看图标
│   │   └── npm/                       # 轻量离线 npm 模块垫片
│   ├── patches/
│   │   └── pocketjs-vita.patch        # 上游 pocketjs-core 补丁（9-slice 圆角/隐藏裁剪/LAYOUT_FORMULA）
│   ├── platform/                      # PS Vita (SceCtrl/SceTouch/SceImeDialog) 与桌面平台适配
│   ├── runtime/                       # vita2d/GXM 渲染、4 页字体货架图集、NNPK VFS、音频、异步 WS
│   ├── sce_sys/                       # PS Vita LiveArea 图标、启动图、背景与 template.xml
│   ├── scripts/
│   │   ├── fetch_upstream.sh          # 拉取固定基线上游仓库并自动应用 pocketjs-vita.patch
│   │   ├── build_core_pak.py          # 构建 core_code.pak
│   │   ├── build_phase3_assets.py     # 构建 ui_art.pak（含双字体与羽化桌宠）与 audio.pak
│   │   ├── bake_ui_art_gxt.py         # PowerVR SGX Swizzled BC3 (.gxt) 离线预烘焙工具
│   │   ├── nn_gxt_bake.c              # 高速 C11 BC3 压缩与 Morton Swizzle 核心库
│   │   ├── build_full_art_packs.py    # 外置高清/扩展资源包打包工具
│   │   ├── gen_livearea.py            # LiveArea 资源生成脚本
│   │   └── pack_noname_assets.py      # NNPK v1 归档封装库
│   ├── tests/                         # C11 ASan/UBSan（GXM 恢复/WebSocket）与 JS 全模式回归测试
│   ├── third_party/                   # QuickJS-ng（含循环 ESM 字节码与 O(1) GC 统计）、stb、minimp3
│   └── vita/                          # PS Vita 扩展内存栈/堆符号定义
├── VERSION                            # 当前发布版本号（更新提交至 main/master 或推 v* Tag 触发自动发布）
├── .gitignore
└── README.md
```

---

## 从源码自行构建

### 环境依赖
- **VitaSDK**（已配置 `$VITASDK`，含 `arm-vita-eabi-gcc`、`vita-mksfoex`、`vita-pack-vpk`）
- **Rust Nightly**（已安装 `armv7a-none-eabihf` 目标）
- **CMake 3.16+**、**GCC / Clang**、**ffmpeg**
- **Python 3.10+**（`pip install pillow fonttools brotli lz4`）

### 一键完整构建流程
```bash
# 1. 拉取固定基线上游仓库并自动打上 PS Vita 优化补丁
bash port/scripts/fetch_upstream.sh

# 2. 编译离线 TS 转译器、构建资源包并预烘焙 PowerVR BC3 (.gxt)
cargo build --release --manifest-path crates/noname-ts-packer/Cargo.toml
python3 port/scripts/build_core_pak.py
python3 port/scripts/build_phase3_assets.py
python3 port/scripts/bake_ui_art_gxt.py

# 3. 编译 Rust pocketjs-core 静态库（Host + ARMv7-A Cortex-A9 NEON）
(cd crates/noname-pocket-core && cargo build --release && cargo build --release --target armv7a-none-eabihf)

# 4. 编译桌面端并预生成可移植 QuickJS 字节码包（build/bc/qbc_bundle_v2.bin）
cmake -S port -B port/build-desktop -DNN_DESKTOP=ON
cmake --build port/build-desktop -j"$(nproc)"
./port/build-desktop/noname_vita --app-root port --data-root build --frames 45 --sim-ms 16.67
rm -rf build/saves

# 5. 交叉编译并打包自包含扩展内存 PS Vita VPK（文件名自动包含版本号）
source /etc/profile.d/zz-vitasdk.sh
VER="$(tr -d '[:space:]' < VERSION)"
cmake -S port -B port/build-vita \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_TOOLCHAIN_FILE="$VITASDK/share/vita.toolchain.cmake" \
  -DNN_VPK_NAME="Noname-PSVita-v${VER}.vpk"
cmake --build port/build-vita --target noname_vita.vpk-vpk -j"$(nproc)"
```

### GitHub Actions 自动构建与发布
本仓库已配置自动化工作流 [`.github/workflows/release-vpk.yml`](.github/workflows/release-vpk.yml) 与持续集成检查 [`.github/workflows/ci.yml`](.github/workflows/ci.yml)：
- **方式一（推荐）**：修改根目录 [`VERSION`](VERSION) 文件版本号并提交推送至 `main` / `master` 分支；
- **方式二**：推送 `v*` 格式标签（如 `git tag v1.0.0 && git push origin v1.0.0`）；
- **方式三**：在 GitHub Actions 页面手动运行 `workflow_dispatch`（可指定自定义版本号及是否发布 Release）。

触发后工作流将自动拉取上游固定基线、应用 PS Vita 补丁、构建资源包与 `.gxt` 预烘焙、运行桌面端 C11 ASan/UBSan 与全模式回归测试、预生成 `bc/qbc_bundle_v2.bin`、交叉编译并校验 `param.sfo`（`TITLE_ID=NONA00001`、`ATTRIBUTE2=12`），最终自动发布携带版本号的 **`Noname-PSVita-v<版本号>.vpk`** 及 **`.sha256`** 校验文件至 GitHub Releases。

---

## 开源协议与声明

- 上游无名杀内核（[libnoname/noname](https://github.com/libnoname/noname)）遵循 **GPL-3.0** 开源协议，本移植项目同样以 **GPL-3.0** 开源协议发布，仅用于技术研究与学习交流，严禁用于任何商业用途。
- [pocket-nexus/pocketjs](https://github.com/pocket-nexus/pocketjs)、[lieren2023/noname-for-dummies](https://github.com/lieren2023/noname-for-dummies)、[QuickJS-ng](https://github.com/quickjs-ng/quickjs)、`stb`、`minimp3` 均遵循各自上游开源许可协议。
