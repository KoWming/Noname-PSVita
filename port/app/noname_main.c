/*
 * noname_main.c -- Scheme A host entry for Noname PS Vita (PocketJS + QuickJS-ng + vita2d/GXM).
 *
 * Architecture:
 *  - QuickJS-ng VM with Vita extended memory GC floor (128 MiB, ATTRIBUTE2=12)
 *  - On-device per-pack FNV-1a bytecode cache (ux0:data/noname/bc/<pack>.qbc)
 *  - Real pocketjs-core Rust staticlib (960x544 Taffy layout + 60 FPS animations + DrawList)
 *  - Zero-copy shared Int32Array buffers for input, batched HostOps, and FX overlays
 *  - Pre-scene text/resource upload (strictly BEFORE nnr_begin_frame) + LiveArea pause/resume
 */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "quickjs.h"
#include "nn_font.h"
#include "nn_node.h"
#include "nn_pocket_core.h"
#include "nn_profile.h"
#include "nn_runtime.h"
#include "nn_ui_atlas_data.h"
#include "nn_stick.h"
#include "nn_ws.h"

#if defined(__ARM_NEON) || defined(__ARM_NEON__)
#define STBI_NEON
#endif
#define STB_IMAGE_IMPLEMENTATION
#include "stb_image.h"

#ifdef __vita__
#include <psp2/kernel/processmgr.h>
#include <psp2/kernel/threadmgr.h>
#else
#include <pthread.h>
#endif

#define NN_BATCH_WORDS 32768u
#define NN_FX_WORDS    4096u
#define NN_FX_STRIDE   12u
#define NN_VITA_GC_MIN      (112u * 1024u * 1024u)
#define NN_VITA_GC_MAX      (152u * 1024u * 1024u)
#define NN_VITA_GC_HINT_MIN (116u * 1024u * 1024u)
#define NN_BC_RAM_MIN   8192u  /* In-RAM + single-bundle bytecode cache (>=8 KiB, 0 per-file disk I/O!) */
#define NN_BC_MIN_SRC   49152u
#define NN_BC_MIN_CORE  32768u
#define NN_BC_RAM_CAP   1024u
#define NN_BC_RAM_BUDGET (28u * 1024u * 1024u) /* 28 MiB persistent RAM bytecode cache out of 365 MiB */

#define NN_BC_MAGIC         0x43424E4Eu /* "NNBC" */
#define NN_BC_BUNDLE_MAGIC  0x42424E4Eu /* "NNBB" single-file sequential bytecode bundle */
#define NN_BC_VERSION       2u

#define NNTX_MAGIC    0x58544E4Eu /* "NNTX" pre-baked GXM swizzled BC3 texture */
#define NNTX_FMT_BC3  1u
typedef struct {
	uint32_t magic;
	uint16_t orig_w;
	uint16_t orig_h;
	uint16_t pot_w;
	uint16_t pot_h;
	uint32_t fmt;
	uint32_t data_bytes;
	uint32_t reserved;
} nntx_hdr_t;

static nn_platform_t g_plat;
static nnpk_ui_t *g_pk = NULL;
static JSRuntime *g_rt = NULL;
static JSContext *g_ctx = NULL;
static JSValue g_frame_fn;
static int g_frame_fn_ready = 0;

static int32_t g_input_buf[20];
static int32_t *g_batch_buf = NULL;
static int32_t *g_fx_buf = NULL;
static uint32_t g_fx_count = 0;

static nn_stick_state_t g_lstick = { 0 }, g_rstick = { 0 };
static uint32_t g_ls_held = 0, g_rs_held = 0;
static int g_ptr_down = 0;
static int g_ptr_x = 0, g_ptr_y = 0;
static int g_dbg_overlay = 0;
static int g_reload_req = 0;
static int g_reload_count = 0;
static int g_is_test_mode = 0;
static double g_sim_ms_step = 0.0;
static double g_sim_ms_now = 0.0;

#ifdef __vita__
static char g_app_root[256]  = "app0:";
static char g_data_root[256] = "ux0:data/noname";
#else
static char g_app_root[256]  = "port";
static char g_data_root[256] = "data";
#endif

/* Map PocketJS texture handle -> renderer texture id + optional UV sub-rect (for ui_atlas & spritesheets). */
#define NN_EXT_TEX_MAP    2048
#define NN_TEX_DIRECT_CAP 4096
#define NN_IMG_LRU_CAP    384
#define NN_IMG_LRU_HASH   1024

typedef struct {
	int32_t pk_id;
	int nnr_id;
	int w;
	int h;
	float u0, v0, u1, v1;
	float u0_b, v0_b, u1_b, v1_b; /* Optional 60 FPS sub-frame optical crossfade target UV (same GPU texture!) */
	float base_u1, base_v1; /* Logical UV span inside POT-padded GXM BC3 texture (1.0 for normal RGBA) */
	int owns_nnr;
	int16_t lru_slot; /* >= 0 if backed by g_img_lru[lru_slot], -1 otherwise */
	uint8_t blend_alpha; /* 0 = single frame, 4..255 = crossfade alpha of next frame */
	/* Optional aspect-preserving 3-slice / 9-slice insets in source pixels:
	 *  slice_mode 0: plain single quad
	 *  slice_mode 1: horizontal 3-slice (end caps scaled by dh/sh; only flat middle stretches)
	 *  slice_mode 2: 9-slice with 1:1 native-pixel corners (glass_dialog, menu_glass)
	 *  slice_mode 3: 9-slice with proportional-fit corners min(1, dw/sw, dh/sh) (btn_bg)
	 */
	uint8_t slice_mode;
	uint16_t slice_l, slice_r, slice_t, slice_b;
} nn_tex_entry_t;

typedef struct {
	int used;
	int pinned;
	char path[256];
	uint64_t hash;
	int radius;
	int w;
	int h;
	float base_u1, base_v1;
	int linear;
	int32_t pk_id;
	int nnr_id;
	uint32_t last_use;
} nn_img_lru_t;

static nn_tex_entry_t g_tex_map[NN_EXT_TEX_MAP];
static int g_tex_map_n = 0;
static int16_t g_tex_by_pk[NN_TEX_DIRECT_CAP]; /* O(1) direct pk_id -> g_tex_map index, -1 = none */
static nn_img_lru_t g_img_lru[NN_IMG_LRU_CAP];
static int16_t g_img_lru_hash[NN_IMG_LRU_HASH]; /* -1 = empty, -2 = tombstone, >=0 = g_img_lru index */
static int g_img_lru_tombstones = 0;
static uint32_t g_img_lru_clock = 0;
static uint32_t g_img_lru_evictions = 0;

/* Permanently pinned Shousha / Ten-Year 2048x1344 UI sprite atlas (147 sprites in 1 GPU texture). */
static int g_ui_atlas_nnr = 0;
static int g_ui_atlas_w = 0;
static int g_ui_atlas_h = 0;
static int32_t g_ui_atlas_pk[NN_UI_ATLAS_COUNT];

/* Seamless zero-jitter live animated boot splash state (loads exact sce_sys/pic0.png 1:1!) */
static int    g_boot_splash_enabled = 0;
static int    g_boot_overlay_active = 0;
static int    g_boot_bg_nnr = 0;
static int    g_boot_bg_is_pic0 = 0;
static int    g_boot_mods_loaded = 0;
static float  g_boot_last_prog = 0.0f;
static double g_boot_last_draw_ms = 0.0;
static double g_boot_start_ms = 0.0;
static double g_boot_ready_ms = 0.0;
static char   g_boot_stage[128] = "正在加载资源...";

static void boot_splash_step(float prog, const char *stage_text, int force);

static void init_tex_tables(void)
{
	g_tex_map_n = 0;
	for (int i = 0; i < NN_TEX_DIRECT_CAP; i++) g_tex_by_pk[i] = -1;
	memset(g_img_lru, 0, sizeof g_img_lru);
	for (int i = 0; i < NN_IMG_LRU_HASH; i++) g_img_lru_hash[i] = -1;
	g_img_lru_tombstones = 0;
	g_img_lru_clock = 0;
	g_img_lru_evictions = 0;
}

static inline void touch_lru_slot(int16_t slot)
{
	if (slot >= 0 && slot < NN_IMG_LRU_CAP && g_img_lru[slot].used) {
		g_img_lru[slot].last_use = ++g_img_lru_clock;
	}
}

static nn_tex_entry_t *find_tex_entry(int32_t pk_tex)
{
	if (pk_tex >= 0) {
		/* Mask out high generation bits (`TEX_SLOT_BITS=20`) so lookup stays O(1) after texture evictions! */
		uint32_t b = (uint32_t)pk_tex & (NN_TEX_DIRECT_CAP - 1u);
		int16_t idx = g_tex_by_pk[b];
		if (idx >= 0 && idx < g_tex_map_n && g_tex_map[idx].pk_id == pk_tex && g_tex_map[idx].nnr_id > 0)
			return &g_tex_map[idx];
	}
	for (int i = 0; i < g_tex_map_n; i++)
		if (g_tex_map[i].pk_id == pk_tex && g_tex_map[i].nnr_id > 0) return &g_tex_map[i];
	return NULL;
}

static int lookup_nnr_tex(int32_t pk_tex)
{
	nn_tex_entry_t *e = find_tex_entry(pk_tex);
	if (e) { touch_lru_slot(e->lru_slot); return e->nnr_id; }
	return 0;
}

static nn_tex_entry_t *register_tex_map_ex(int32_t pk_id, int nnr_id, int w, int h,
                                           float u0, float v0, float u1, float v1,
                                           int owns_nnr, int16_t lru_slot)
{
	int slot = -1;
	for (int i = 0; i < g_tex_map_n; i++) {
		if (g_tex_map[i].nnr_id <= 0) { slot = i; break; }
	}
	if (slot < 0) {
		if (g_tex_map_n >= NN_EXT_TEX_MAP) return NULL;
		slot = g_tex_map_n++;
	}
	nn_tex_entry_t *e = &g_tex_map[slot];
	e->pk_id = pk_id;
	e->nnr_id = nnr_id;
	e->w = w;
	e->h = h;
	e->u0 = u0;
	e->v0 = v0;
	e->u1 = u1;
	e->v1 = v1;
	e->u0_b = e->v0_b = e->u1_b = e->v1_b = 0.0f;
	e->blend_alpha = 0;
	e->base_u1 = (u1 > 0.0f && u0 == 0.0f) ? u1 : 1.0f;
	e->base_v1 = (v1 > 0.0f && v0 == 0.0f) ? v1 : 1.0f;
	e->owns_nnr = owns_nnr;
	e->lru_slot = lru_slot;
	e->slice_mode = 0;
	e->slice_l = e->slice_r = e->slice_t = e->slice_b = 0;
	if (pk_id >= 0) g_tex_by_pk[(uint32_t)pk_id & (NN_TEX_DIRECT_CAP - 1u)] = (int16_t)slot;
	return e;
}

static int register_tex_map(int32_t pk_id, int nnr_id, int w, int h,
                            float u0, float v0, float u1, float v1, int owns_nnr)
{
	return register_tex_map_ex(pk_id, nnr_id, w, h, u0, v0, u1, v1, owns_nnr, -1) ? 0 : -1;
}

static void invalidate_tex_by_nnr(int old_nnr_id)
{
	if (old_nnr_id <= 0) return;
	for (int i = 0; i < g_tex_map_n; i++) {
		if (g_tex_map[i].nnr_id == old_nnr_id) {
			int32_t pid = g_tex_map[i].pk_id;
			if (pid >= 0) {
				uint32_t b = (uint32_t)pid & (NN_TEX_DIRECT_CAP - 1u);
				if (g_tex_by_pk[b] == i) g_tex_by_pk[b] = -1;
			}
			if (g_pk && pid >= 0) nnpk_free_texture(g_pk, pid);
			g_tex_map[i].pk_id = -1;
			g_tex_map[i].nnr_id = 0;
			g_tex_map[i].owns_nnr = 0;
			g_tex_map[i].lru_slot = -1;
		}
	}
}

typedef struct {
	const char *key;
	uint8_t mode;
	uint16_t l, r, t, b;
} nn_atlas_slice_rule_t;

static const nn_atlas_slice_rule_t NN_ATLAS_SLICE_RULES[] = {
	/* Horizontal 3-slice ornate buttons & pills (preserve left/right end-cap shape, stretch middle only) */
	{ "ui/btn_confirm.png",          1u, 38u, 38u,  0u,  0u },
	{ "ui/btn_primary.png",          1u, 52u, 52u,  0u,  0u },
	{ "ui/btn_primary_disabled.png", 1u, 52u, 52u,  0u,  0u },
	{ "ui/btn_side.png",             1u, 52u, 52u,  0u,  0u },
	{ "ui/tdnode_bg.png",            1u,  6u,  6u,  0u,  0u },
	{ "ui/tdnode_blue.png",          1u,  6u,  6u,  0u,  0u },
	{ "ui/skill_btn.png",            1u, 28u, 28u,  0u,  0u },
	{ "ui/skill_btn_active.png",     1u, 28u, 28u,  0u,  0u },
	{ "ui/skill_btn_disabled.png",   1u, 28u, 28u,  0u,  0u },
	{ "ui/menu_btn.png",             1u,  8u,  8u,  0u,  0u },
	{ "ui/menu_btn_active.png",      1u,  8u,  8u,  0u,  0u },
	{ "ui/tag_crimson.png",          1u,  5u,  5u,  0u,  0u },
	{ "ui/button.png",               1u, 12u, 12u,  0u,  0u },
	{ "ui/button_disable.png",       1u, 12u, 12u,  0u,  0u },
	{ "ui/prompt_bar.png",           1u, 53u, 53u,  0u,  0u },
	/* 9-slice frames & stone buttons (preserve all 4 corners un-distorted) */
	{ "ui/glass_dialog.png",         2u, 18u, 18u, 18u, 18u },
	{ "ui/menu_glass.png",           2u, 18u, 18u, 18u, 18u },
	{ "ui/card_select.png",          2u,  8u,  7u,  8u,  7u },
	{ "ui/chat_bubble.png",          2u,  6u,  6u, 14u,  6u },
	{ "ui/btn_bg.png",               3u, 19u, 19u, 20u, 20u },
	/* 9-slice fiery glow frames (player.css border-image-slice: 42 46 32 46, crisp 0.38x rim on tall strips & seats) */
	{ "ui/glow_orange.png",          4u, 46u, 46u, 42u, 32u },
	{ "ui/glow_blue.png",            4u, 46u, 46u, 42u, 32u },
	{ "ui/glow_red.png",             4u, 46u, 46u, 42u, 32u },
};

static void apply_atlas_slice_rule(nn_tex_entry_t *e, const char *key)
{
	if (!e || !key) return;
	for (size_t i = 0; i < sizeof(NN_ATLAS_SLICE_RULES) / sizeof(NN_ATLAS_SLICE_RULES[0]); i++) {
		if (strcmp(NN_ATLAS_SLICE_RULES[i].key, key) == 0) {
			e->slice_mode = NN_ATLAS_SLICE_RULES[i].mode;
			e->slice_l = NN_ATLAS_SLICE_RULES[i].l;
			e->slice_r = NN_ATLAS_SLICE_RULES[i].r;
			e->slice_t = NN_ATLAS_SLICE_RULES[i].t;
			e->slice_b = NN_ATLAS_SLICE_RULES[i].b;
			return;
		}
	}
}

/* --------------------------------------------------------------------------
 * PocketJS DrawList -> nnr_* callbacks
 * -------------------------------------------------------------------------- */
static void cb_prepare_text(void *ud, const char *utf8, size_t len, uint8_t slot, float lh)
{
	(void)ud;
	nn_font_prepare_run(utf8, len, slot, lh);
}

static void cb_set_clip(void *ud, int enabled, int x, int y, int w, int h)
{
	(void)ud;
	nnr_set_clip(enabled, (float)x, (float)y, (float)w, (float)h);
}

static void cb_rect(void *ud, int x, int y, int w, int h, uint32_t argb)
{
	(void)ud;
	nnr_rect((float)x, (float)y, (float)w, (float)h, argb);
}

static void cb_grad_rect(void *ud, int x, int y, int w, int h,
                         uint32_t c_tl, uint32_t c_tr, uint32_t c_bl, uint32_t c_br)
{
	(void)ud;
	nnr_gradient_rect((float)x, (float)y, (float)w, (float)h, c_tl, c_tr, c_bl, c_br);
}

static void draw_sliced_tex(const nn_tex_entry_t *e, float fx, float fy, float dw, float dh, uint32_t argb)
{
	float sw = (float)e->w, sh = (float)e->h;
	float du = e->u1 - e->u0, dv = e->v1 - e->v0;
	float sl = (float)e->slice_l, sr = (float)e->slice_r;
	float uL = e->u0 + (sl / sw) * du;
	float uR = e->u1 - (sr / sw) * du;
	float padU = (sw - sl - sr >= 4.0f) ? (0.5f / sw) * du : 0.0f;
	float uM0 = uL + padU, uM1 = uR - padU;

	if (e->slice_mode == 1u) {
		float sy = dh / sh;
		float dl = sl * sy, dr = sr * sy;
		if (dl + dr >= dw - 1.0f) {
			float sc = dw / (dl + dr > 0.001f ? dl + dr : 1.0f);
			float xMid = floorf(fx + dl * sc + 0.5f);
			if (xMid > fx) nnr_quad(e->nnr_id, fx, fy, xMid - fx, dh, e->u0, e->v0, uL, e->v1, argb);
			if (fx + dw > xMid) nnr_quad(e->nnr_id, xMid, fy, fx + dw - xMid, dh, uR, e->v0, e->u1, e->v1, argb);
			return;
		}
		float xL = floorf(fx + dl + 0.5f);
		float xR = floorf(fx + dw - dr + 0.5f);
		if (xL < fx + 1.0f) xL = fx + 1.0f;
		if (xR > fx + dw - 1.0f) xR = fx + dw - 1.0f;
		if (xL > xR) xL = xR;
		if (xL > fx) nnr_quad(e->nnr_id, fx, fy, xL - fx, dh, e->u0, e->v0, uL, e->v1, argb);
		if (xR > xL) nnr_quad(e->nnr_id, xL, fy, xR - xL, dh, uM0, e->v0, uM1, e->v1, argb);
		if (fx + dw > xR) nnr_quad(e->nnr_id, xR, fy, fx + dw - xR, dh, uR, e->v0, e->u1, e->v1, argb);
		return;
	}

	/* 9-slice (mode 2 = 1:1 native pixel corners; mode 3 = proportional-fit; mode 4 = 0.38x glow border) */
	float st = (float)e->slice_t, sb = (float)e->slice_b;
	float sc;
	if (e->slice_mode == 4u) {
		float sxl = dw / (sl + sr + 2.0f);
		float syl = dh / (st + sb + 2.0f);
		sc = fminf(0.38f, fminf(sxl, syl));
	} else if (e->slice_mode == 2u) {
		float sxl = dw / (sl + sr + 2.0f);
		float syl = dh / (st + sb + 2.0f);
		sc = fminf(1.0f, fminf(sxl, syl));
	} else {
		sc = fminf(1.0f, fminf(dw / sw, dh / sh));
	}
	float dl = sl * sc, dr = sr * sc, dt = st * sc, db = sb * sc;
	if (dl + dr > dw) { float f = dw / (dl + dr); dl *= f; dr *= f; }
	if (dt + db > dh) { float f = dh / (dt + db); dt *= f; db *= f; }
	float xL = floorf(fx + dl + 0.5f), xR = floorf(fx + dw - dr + 0.5f);
	float yT = floorf(fy + dt + 0.5f), yB = floorf(fy + dh - db + 0.5f);
	if (xL < fx) xL = fx;
	if (xR > fx + dw) xR = fx + dw;
	if (xL > xR) xL = xR = floorf(fx + dw * 0.5f + 0.5f);
	if (yT < fy) yT = fy;
	if (yB > fy + dh) yB = fy + dh;
	if (yT > yB) yT = yB = floorf(fy + dh * 0.5f + 0.5f);

	float vT = e->v0 + (st / sh) * dv;
	float vB = e->v1 - (sb / sh) * dv;
	float padV = (sh - st - sb >= 4.0f) ? (0.5f / sh) * dv : 0.0f;
	float vM0 = vT + padV, vM1 = vB - padV;

	float xs[4] = { fx, xL, xR, fx + dw };
	float ys[4] = { fy, yT, yB, fy + dh };
	float us0[3] = { e->u0, uM0, uR };
	float us1[3] = { uL,    uM1, e->u1 };
	float vs0[3] = { e->v0, vM0, vB };
	float vs1[3] = { vT,    vM1, e->v1 };
	for (int r = 0; r < 3; r++) {
		float segH = ys[r + 1] - ys[r];
		if (segH <= 0.0f) continue;
		for (int c = 0; c < 3; c++) {
			float segW = xs[c + 1] - xs[c];
			if (segW <= 0.0f) continue;
			nnr_quad(e->nnr_id, xs[c], ys[r], segW, segH, us0[c], vs0[r], us1[c], vs1[r], argb);
		}
	}
}

static void cb_tex_quad(void *ud, int tex, int x, int y, int w, int h,
                        float u0, float v0, float u1, float v1, uint32_t argb)
{
	(void)ud;
	nn_tex_entry_t *e = find_tex_entry(tex);
	if (e) {
		touch_lru_slot(e->lru_slot);
		if (e->slice_mode != 0u && w > 2 && h > 2 && e->w > 0 && e->h > 0 &&
		    u0 <= 0.0001f && v0 <= 0.0001f && u1 >= 0.9999f && v1 >= 0.9999f) {
			draw_sliced_tex(e, (float)x, (float)y, (float)w, (float)h, argb);
			return;
		}
		float su0 = e->u0 + u0 * (e->u1 - e->u0);
		float sv0 = e->v0 + v0 * (e->v1 - e->v0);
		float su1 = e->u0 + u1 * (e->u1 - e->u0);
		float sv1 = e->v0 + v1 * (e->v1 - e->v0);
		nnr_quad(e->nnr_id, (float)x, (float)y, (float)w, (float)h, su0, sv0, su1, sv1, argb);
		if (e->blend_alpha >= 4u) {
			uint32_t ba = (((argb >> 24) & 0xffu) * (uint32_t)e->blend_alpha) / 255u;
			if (ba >= 4u) {
				float bu0 = e->u0_b + u0 * (e->u1_b - e->u0_b);
				float bv0 = e->v0_b + v0 * (e->v1_b - e->v0_b);
				float bu1 = e->u0_b + u1 * (e->u1_b - e->u0_b);
				float bv1 = e->v0_b + v1 * (e->v1_b - e->v0_b);
				nnr_quad(e->nnr_id, (float)x, (float)y, (float)w, (float)h,
				         bu0, bv0, bu1, bv1, (ba << 24) | (argb & 0x00ffffffu));
			}
		}
	}
	/* Skip drawing if PocketJS texture handle was evicted/invalidated (avoid raw pk_id aliasing nnr_id). */
}

static void cb_tri(void *ud, int x0, int y0, int x1, int y1, int x2, int y2,
                   uint32_t c0, uint32_t c1, uint32_t c2)
{
	(void)ud;
	nnr_tri((float)x0, (float)y0, (float)x1, (float)y1, (float)x2, (float)y2, c0, c1, c2);
}

static void cb_text_run(void *ud, const char *utf8, size_t len, uint8_t slot, uint8_t align,
                        float x, float y, float box_w, float line_height, uint32_t argb)
{
	(void)ud;
	nn_font_draw_run(utf8, len, slot, align, x, y, box_w, line_height, argb);
}

static const nnpk_draw_callbacks_t g_draw_cb = {
	NULL,
	cb_prepare_text,
	cb_set_clip,
	cb_rect,
	cb_grad_rect,
	cb_tex_quad,
	cb_tri,
	NULL,
	cb_text_run
};

/* Upload any internally-baked PocketJS textures (4x4 supersampled AA rounded-corner discs & borders)
 * strictly BEFORE nnr_begin_frame() / sceGxmBeginScene() so zero mid-scene VRAM alloc ever occurs. */
static uint32_t g_last_pk_tex_slots = 0;

static void sync_pocket_internal_textures(void)
{
	if (!g_pk) return;
	uint32_t slots = nnpk_texture_slot_count(g_pk);
	if (slots == g_last_pk_tex_slots) return;
	for (uint32_t s = 0; s < slots; s++) {
		int32_t handle = -1;
		uint32_t w = 0, h = 0, fmt = 0;
		int linear = 1;
		uint64_t rev = 0;
		const uint8_t *px = NULL;
		size_t len = 0;
		if (!nnpk_texture_at(g_pk, s, &handle, &w, &h, &fmt, &linear, &rev, &px, &len)) continue;
		if (handle < 0 || w < 2u || h < 2u || !px || fmt != 0u) continue;
		if (len < (size_t)w * (size_t)h * 4u) continue;
		if (find_tex_entry(handle)) continue;
		int nnr_id = nnr_texture_create(px, (int)w, (int)h, linear ? 1 : 0);
		if (nnr_id > 0) {
			if (register_tex_map(handle, nnr_id, (int)w, (int)h, 0.0f, 0.0f, 1.0f, 1.0f, 1) < 0) {
				nnr_texture_destroy(nnr_id);
			}
		}
	}
	g_last_pk_tex_slots = slots;
}

/* Flush extended Scheme A FX overlay buffer:
 *  kind 1: bezier attack arc [1, x0*16, y0*16, cx*16, cy*16, x1*16, y1*16, hw*16, c_start, c_end, segs, add_blend]
 *  kind 2: 9-slice glow      [2, tex_id, x*16, y*16, w*16, h*16, border*16, argb, add_blend, 0, 0, 0]
 *  kind 3: rotated quad      [3, tex_id, cx*16, cy*16, w*16, h*16, cos*4096, sin*4096, argb, add_blend, 0, 0]
 *  kind 4: sub-rect quad     [4, tex_id, x*16, y*16, w*16, h*16, u0*4096, v0*4096, u1*4096, v1*4096, argb, add_blend]
 *  kind 5: thick line seg    [5, x0*16, y0*16, x1*16, y1*16, thick*16, c0, c1, add_blend, 0, 0, 0]
 *  kind 6: translucent rect  [6, x*16, y*16, w*16, h*16, argb, add_blend, 0, 0, 0, 0, 0]
 *  kind 7: clipped/sliced tx [7, tex_id, x*16, y*16, w*16, h*16, argb, cx*16, cy*16, cw*16, ch*16, mode]
 *                            (mode 0 = clipped full quad, mode 1 = sliced tex with tint argb)
 *  kind 8: solid triangle    [8, x0*16, y0*16, x1*16, y1*16, x2*16, y2*16, argb, add_blend, 0, 0, 0]
 */
static void flush_fx_overlay(void)
{
	if (!g_fx_buf || g_fx_count == 0) return;
	uint32_t n = g_fx_count;
	if (n > NN_FX_WORDS / NN_FX_STRIDE) n = NN_FX_WORDS / NN_FX_STRIDE;
	int cur_add = 0;
	for (uint32_t i = 0; i < n; i++) {
		const int32_t *c = g_fx_buf + i * NN_FX_STRIDE;
		int kind = c[0];
		if (kind == 1) {
			int add = c[11] != 0;
			if (add != cur_add) { nnr_set_blend_add(add); cur_add = add; }
			nnr_bezier_strip(c[1] / 16.0f, c[2] / 16.0f, c[3] / 16.0f, c[4] / 16.0f,
			                 c[5] / 16.0f, c[6] / 16.0f, c[7] / 16.0f,
			                 (uint32_t)c[8], (uint32_t)c[9], c[10]);
		} else if (kind == 2) {
			int add = c[8] != 0;
			if (add != cur_add) { nnr_set_blend_add(add); cur_add = add; }
			int nnr_id = lookup_nnr_tex(c[1]);
			if (nnr_id > 0) {
				nnr_nineslice_glow(nnr_id, c[2] / 16.0f, c[3] / 16.0f,
				                   c[4] / 16.0f, c[5] / 16.0f, c[6] / 16.0f, (uint32_t)c[7]);
			}
		} else if (kind == 3) {
			int add = c[9] != 0;
			if (add != cur_add) { nnr_set_blend_add(add); cur_add = add; }
			nn_tex_entry_t *e = find_tex_entry(c[1]);
			if (e) {
				touch_lru_slot(e->lru_slot);
				nnr_quad_rot(e->nnr_id, c[2] / 16.0f, c[3] / 16.0f,
				             c[4] / 16.0f, c[5] / 16.0f, e->u0, e->v0, e->u1, e->v1,
				             (uint32_t)c[8], c[6] / 4096.0f, c[7] / 4096.0f);
			}
		} else if (kind == 4) {
			int add = c[11] != 0;
			if (add != cur_add) { nnr_set_blend_add(add); cur_add = add; }
			nn_tex_entry_t *e = find_tex_entry(c[1]);
			if (e) {
				float ru0 = c[6] / 4096.0f, rv0 = c[7] / 4096.0f;
				float ru1 = c[8] / 4096.0f, rv1 = c[9] / 4096.0f;
				touch_lru_slot(e->lru_slot);
				float su0 = e->u0 + ru0 * (e->u1 - e->u0);
				float sv0 = e->v0 + rv0 * (e->v1 - e->v0);
				float su1 = e->u0 + ru1 * (e->u1 - e->u0);
				float sv1 = e->v0 + rv1 * (e->v1 - e->v0);
				nnr_quad(e->nnr_id, c[2] / 16.0f, c[3] / 16.0f, c[4] / 16.0f, c[5] / 16.0f,
				         su0, sv0, su1, sv1, (uint32_t)c[10]);
			}
		} else if (kind == 5) {
			int add = c[8] != 0;
			if (add != cur_add) { nnr_set_blend_add(add); cur_add = add; }
			nnr_line_thick(c[1] / 16.0f, c[2] / 16.0f, c[3] / 16.0f, c[4] / 16.0f,
			               c[5] / 16.0f, (uint32_t)c[6], (uint32_t)c[7]);
		} else if (kind == 6) {
			int add = c[6] != 0;
			if (add != cur_add) { nnr_set_blend_add(add); cur_add = add; }
			nnr_rect(c[1] / 16.0f, c[2] / 16.0f, c[3] / 16.0f, c[4] / 16.0f, (uint32_t)c[5]);
		} else if (kind == 7) {
			if (cur_add) { nnr_set_blend_add(0); cur_add = 0; }
			nn_tex_entry_t *e = find_tex_entry(c[1]);
			if (e) {
				touch_lru_slot(e->lru_slot);
				int has_clip = (c[9] > 0 && c[10] > 0);
				if (has_clip) nnr_set_clip(1, c[7] / 16.0f, c[8] / 16.0f, c[9] / 16.0f, c[10] / 16.0f);
				if (c[11] == 1 && e->slice_mode != 0u && e->w > 0 && e->h > 0) {
					draw_sliced_tex(e, c[2] / 16.0f, c[3] / 16.0f, c[4] / 16.0f, c[5] / 16.0f, (uint32_t)c[6]);
				} else {
					nnr_quad(e->nnr_id, c[2] / 16.0f, c[3] / 16.0f, c[4] / 16.0f, c[5] / 16.0f,
					         e->u0, e->v0, e->u1, e->v1, (uint32_t)c[6]);
				}
				if (has_clip) nnr_set_clip(0, 0.0f, 0.0f, 0.0f, 0.0f);
			}
		} else if (kind == 8) {
			int add = c[8] != 0;
			if (add != cur_add) { nnr_set_blend_add(add); cur_add = add; }
			uint32_t col = (uint32_t)c[7];
			nnr_tri(c[1] / 16.0f, c[2] / 16.0f, c[3] / 16.0f, c[4] / 16.0f,
			        c[5] / 16.0f, c[6] / 16.0f, col, col, col);
		}
	}
	if (cur_add) nnr_set_blend_add(0);
	g_fx_count = 0;
}

/* --------------------------------------------------------------------------
 * QuickJS helpers + on-device per-pack FNV-1a bytecode cache
 * -------------------------------------------------------------------------- */
static void report_exception(JSContext *ctx, const char *where)
{
	JSValue exc = JS_GetException(ctx);
	const char *msg = JS_ToCString(ctx, exc);
	JSValue st = JS_GetPropertyStr(ctx, exc, "stack");
	const char *stk = JS_IsUndefined(st) ? NULL : JS_ToCString(ctx, st);
	nn_log("JS EXCEPTION [%s]: %s", where, msg ? msg : "?");
	if (stk) nn_log("%s", stk);
	if (msg) JS_FreeCString(ctx, msg);
	if (stk) JS_FreeCString(ctx, stk);
	JS_FreeValue(ctx, st);
	JS_FreeValue(ctx, exc);
}

static uint64_t fnv1a_64(const void *data, size_t len)
{
	const uint8_t *p = (const uint8_t *)data;
	uint64_t h = UINT64_C(14695981039346656037);
	for (size_t i = 0; i < len; i++) {
		h ^= p[i];
		h *= UINT64_C(1099511628211);
	}
	return h;
}

typedef struct {
	int      used;
	uint64_t name_hash;
	uint64_t src_hash;
	uint8_t *bytes;
	size_t   len;
} nn_qbc_ram_entry_t;

static nn_qbc_ram_entry_t g_qbc_ram[NN_BC_RAM_CAP];
static size_t g_qbc_ram_bytes = 0;
static int g_qbc_ram_dirty = 0;

static const uint8_t *qbc_ram_find(uint64_t name_hash, uint64_t src_hash, size_t *out_len)
{
	uint32_t idx = (uint32_t)(name_hash & (NN_BC_RAM_CAP - 1u));
	for (uint32_t probe = 0; probe < NN_BC_RAM_CAP; probe++) {
		const nn_qbc_ram_entry_t *e = &g_qbc_ram[(idx + probe) & (NN_BC_RAM_CAP - 1u)];
		if (!e->used) return NULL;
		if (e->name_hash == name_hash) {
			if (e->src_hash == src_hash && e->bytes && e->len > 0) {
				if (out_len) *out_len = e->len;
				return e->bytes;
			}
			return NULL;
		}
	}
	return NULL;
}

static void qbc_ram_put(uint64_t name_hash, uint64_t src_hash, const uint8_t *data, size_t len, int mark_dirty)
{
	if (!data || len == 0) return;
	uint32_t idx = (uint32_t)(name_hash & (NN_BC_RAM_CAP - 1u));
	for (uint32_t probe = 0; probe < NN_BC_RAM_CAP; probe++) {
		nn_qbc_ram_entry_t *e = &g_qbc_ram[(idx + probe) & (NN_BC_RAM_CAP - 1u)];
		if (e->used && e->name_hash != name_hash) continue;
		size_t prev_len = e->used ? e->len : 0u;
		if (g_qbc_ram_bytes - prev_len + len > NN_BC_RAM_BUDGET) return;
		uint8_t *copy = (uint8_t *)malloc(len);
		if (!copy) return;
		memcpy(copy, data, len);
		if (e->used) {
			free(e->bytes);
			g_qbc_ram_bytes -= e->len;
		}
		e->used = 1;
		e->name_hash = name_hash;
		e->src_hash = src_hash;
		e->bytes = copy;
		e->len = len;
		g_qbc_ram_bytes += len;
		if (mark_dirty) g_qbc_ram_dirty = 1;
		return;
	}
}

/* Single sequential read warms ALL compiled JS module bytecodes into RAM before QuickJS starts!
 * Loads read-only pre-seeded app0:/bc/qbc_bundle_v2.bin first (0ms cold-boot on fresh VPK install!),
 * then overlays ux0:data/noname/bc/qbc_bundle_v2.bin for any extra user-compiled modes/extensions. */
static uint32_t qbc_bundle_load_one(const char *bpath)
{
	size_t blen = 0;
	uint8_t *buf = (uint8_t *)nn_read_file(bpath, &blen);
	if (!buf || blen < 16u) { free(buf); return 0; }
	uint32_t magic = 0, ver = 0, count = 0;
	memcpy(&magic, buf + 0, 4);
	memcpy(&ver,   buf + 4, 4);
	memcpy(&count, buf + 8, 4);
	if (magic != NN_BC_BUNDLE_MAGIC || ver != NN_BC_VERSION || count > NN_BC_RAM_CAP) {
		free(buf);
		return 0;
	}
	size_t pos = 16u;
	uint32_t loaded = 0;
	for (uint32_t i = 0; i < count; i++) {
		if (pos + 20u > blen) break;
		uint64_t nh = 0, sh = 0;
		uint32_t len = 0;
		memcpy(&nh,  buf + pos + 0,  8);
		memcpy(&sh,  buf + pos + 8,  8);
		memcpy(&len, buf + pos + 16, 4);
		pos += 20u;
		if (len == 0 || pos + len > blen) break;
		qbc_ram_put(nh, sh, buf + pos, (size_t)len, 0);
		pos += len;
		loaded++;
	}
	free(buf);
	return loaded;
}

static void qbc_bundle_load(void)
{
	char bpath[512];
	uint32_t loaded_app = 0, loaded_ux0 = 0;
	snprintf(bpath, sizeof bpath, "%s/bc/qbc_bundle_v2.bin", g_app_root);
	loaded_app = qbc_bundle_load_one(bpath);
	snprintf(bpath, sizeof bpath, "%s/bc/qbc_bundle_v2.bin", g_data_root);
	loaded_ux0 = qbc_bundle_load_one(bpath);
	if (loaded_app > 0 || loaded_ux0 > 0) {
		nn_log("qbc: warmed %u+%u bytecodes (%.1f MiB) from sequential bundle",
		       loaded_app, loaded_ux0, (double)g_qbc_ram_bytes / (1024.0 * 1024.0));
	}
}

static uint8_t *qbc_bundle_serialize(size_t *out_len)
{
	uint32_t count = 0;
	size_t total = 16u;
	for (uint32_t i = 0; i < NN_BC_RAM_CAP; i++) {
		if (g_qbc_ram[i].used && g_qbc_ram[i].bytes && g_qbc_ram[i].len > 0) {
			count++;
			total += 20u + g_qbc_ram[i].len;
		}
	}
	if (count == 0) return NULL;
	uint8_t *buf = (uint8_t *)malloc(total);
	if (!buf) return NULL;
	uint32_t magic = NN_BC_BUNDLE_MAGIC, ver = NN_BC_VERSION, res = 0;
	memcpy(buf + 0,  &magic, 4);
	memcpy(buf + 4,  &ver,   4);
	memcpy(buf + 8,  &count, 4);
	memcpy(buf + 12, &res,   4);
	size_t pos = 16u;
	for (uint32_t i = 0; i < NN_BC_RAM_CAP; i++) {
		if (!g_qbc_ram[i].used || !g_qbc_ram[i].bytes || g_qbc_ram[i].len == 0) continue;
		uint32_t len = (uint32_t)g_qbc_ram[i].len;
		memcpy(buf + pos + 0,  &g_qbc_ram[i].name_hash, 8);
		memcpy(buf + pos + 8,  &g_qbc_ram[i].src_hash,  8);
		memcpy(buf + pos + 16, &len,                    4);
		memcpy(buf + pos + 20, g_qbc_ram[i].bytes,      len);
		pos += 20u + len;
	}
	if (out_len) *out_len = pos;
	return buf;
}

static void qbc_ram_shutdown(void)
{
	for (uint32_t i = 0; i < NN_BC_RAM_CAP; i++) {
		if (g_qbc_ram[i].used) {
			free(g_qbc_ram[i].bytes);
			g_qbc_ram[i].bytes = NULL;
			g_qbc_ram[i].used = 0;
			g_qbc_ram[i].len = 0;
		}
	}
	g_qbc_ram_bytes = 0;
	g_qbc_ram_dirty = 0;
}

static int eval_script_cached(JSContext *ctx, const char *pack_id, const char *rel_path)
{
	(void)pack_id;
	size_t src_len = 0;
	char *src = (char *)nn_vfs_read(rel_path, &src_len, 1); /* Always NUL-terminated for QuickJS! */
	if (!src) {
		nn_log("js: missing script %s", rel_path);
		return -1;
	}
	if (src_len < NN_BC_RAM_MIN) {
		JSValue fn = JS_Eval(ctx, src, src_len, rel_path, JS_EVAL_TYPE_GLOBAL);
		free(src);
		if (JS_IsException(fn)) {
			report_exception(ctx, rel_path);
			JS_FreeValue(ctx, fn);
			return -1;
		}
		JS_FreeValue(ctx, fn);
		return 0;
	}
	uint64_t hash = fnv1a_64(src, src_len);
	uint64_t name_hash = fnv1a_64(rel_path, strlen(rel_path)) ^ UINT64_C(0x5343524950543031);

	/* O(1) RAM bytecode cache hit (pre-warmed from 1 sequential qbc_bundle_v2.bin read -> 0 per-file ux0: I/O!) */
	size_t ram_len = 0;
	const uint8_t *ram_bc = qbc_ram_find(name_hash, hash, &ram_len);
	if (ram_bc) {
		JSValue fn = JS_ReadObject(ctx, ram_bc, ram_len, JS_READ_OBJ_BYTECODE);
		if (!JS_IsException(fn)) {
			JSValue r = JS_EvalFunction(ctx, fn);
			free(src);
			if (JS_IsException(r)) {
				report_exception(ctx, rel_path);
				JS_FreeValue(ctx, r);
				return -1;
			}
			JS_FreeValue(ctx, r);
			return 0;
		}
		JS_FreeValue(ctx, fn);
		JS_FreeValue(ctx, JS_GetException(ctx));
	}

	/* Cache miss: compile once, store in RAM cache (persisted via 1 async bundle write on Core 1), and execute */
	JSValue fn = JS_Eval(ctx, src, src_len, rel_path, JS_EVAL_TYPE_GLOBAL | JS_EVAL_FLAG_COMPILE_ONLY);
	free(src);
	if (JS_IsException(fn)) {
		report_exception(ctx, rel_path);
		JS_FreeValue(ctx, fn);
		return -1;
	}
	size_t out_len = 0;
	uint8_t *bytes = JS_WriteObject(ctx, &out_len, fn, JS_WRITE_OBJ_BYTECODE);
	if (bytes && out_len > 0) {
		qbc_ram_put(name_hash, hash, bytes, out_len, 1);
		js_free(ctx, bytes);
	}
	JSValue r = JS_EvalFunction(ctx, fn);
	if (JS_IsException(r)) {
		report_exception(ctx, rel_path);
		JS_FreeValue(ctx, r);
		return -1;
	}
	JS_FreeValue(ctx, r);
	return 0;
}

/* --------------------------------------------------------------------------
 * QuickJS-ng ES Module Normalizer & VFS/Bytecode-Cached Loader
 * -------------------------------------------------------------------------- */
static void strip_url_prefix(const char *in, char *out, size_t cap)
{
	if (!strncmp(in, "app://noname/", 13)) in += 13;
	else if (!strncmp(in, "app0:/", 6)) in += 6;
	else if (!strncmp(in, "app0:", 5)) in += 5;
	size_t j = 0;
	for (size_t i = 0; in[i] && in[i] != '?' && in[i] != '#' && j + 1 < cap; i++) {
		char c = (in[i] == '\\') ? '/' : in[i];
		out[j++] = c;
	}
	out[j] = '\0';
}

static void collapse_posix_path(const char *in, char *out, size_t cap)
{
	const char *segs[64];
	size_t slen[64];
	int nseg = 0;
	const char *p = in;
	while (*p) {
		while (*p == '/') p++;
		if (!*p) break;
		const char *s = p;
		while (*p && *p != '/') p++;
		size_t l = (size_t)(p - s);
		if (l == 1 && s[0] == '.') continue;
		if (l == 2 && s[0] == '.' && s[1] == '.') {
			if (nseg > 0) nseg--;
			continue;
		}
		if (nseg < 64) { segs[nseg] = s; slen[nseg] = l; nseg++; }
	}
	size_t pos = 0;
	for (int i = 0; i < nseg; i++) {
		if (i > 0 && pos + 1 < cap) out[pos++] = '/';
		size_t cp = slen[i];
		if (pos + cp >= cap) cp = (cap > pos + 1) ? cap - pos - 1 : 0;
		memcpy(out + pos, segs[i], cp);
		pos += cp;
	}
	out[pos] = '\0';
}

static const char *map_npm_specifier(const char *spec)
{
	if (!strcmp(spec, "core-js-bundle")) return "js/npm/empty.js";
	if (!strcmp(spec, "vue") || !strncmp(spec, "vue/", 4)) return "js/npm/vue.js";
	if (!strcmp(spec, "dedent")) return "js/npm/dedent.js";
	if (!strcmp(spec, "path-browserify-esm") || !strcmp(spec, "path")) return "js/npm/path.js";
	if (!strcmp(spec, "crypto-js")) return "js/npm/crypto_js.js";
	if (!strcmp(spec, "pinyin-pro")) return "js/npm/pinyin_pro.js";
	if (!strcmp(spec, "jszip")) return "js/npm/jszip.js";
	if (!strcmp(spec, "nosleep.js")) return "js/npm/nosleep.js";
	if (!strcmp(spec, "stackframe")) return "js/npm/stackframe.js";
	if (!strcmp(spec, "error-stack-parser")) return "js/npm/error_stack_parser.js";
	if (!strcmp(spec, "stacktrace-gps")) return "js/npm/stacktrace_gps.js";
	if (!strcmp(spec, "ws") || !strcmp(spec, "fs") || !strcmp(spec, "typescript") ||
	    !strcmp(spec, "codemirror") || !strncmp(spec, "@codemirror/", 12) ||
	    !strcmp(spec, "eslint-linter-browserify"))
		return "js/npm/empty.js";
	return NULL;
}

static char *nn_module_normalize(JSContext *ctx, const char *base_name,
                                 const char *name, void *opaque)
{
	(void)opaque;
	char clean[512];
	strip_url_prefix(name ? name : "", clean, sizeof clean);

	char resolved[512];
	resolved[0] = '\0';

	const char *npm = map_npm_specifier(clean);
	if (npm) {
		snprintf(resolved, sizeof resolved, "%s", npm);
	} else if (!strcmp(clean, "noname")) {
		snprintf(resolved, sizeof resolved, "noname.js");
	} else if (!strcmp(clean, "/preload.js") || !strcmp(clean, "preload.js")) {
		snprintf(resolved, sizeof resolved, "js/vita_preload.js");
	} else if (!strncmp(clean, "@/", 2)) {
		char tmp[528];
		snprintf(tmp, sizeof tmp, "noname/%s", clean + 2);
		collapse_posix_path(tmp, resolved, sizeof resolved);
	} else if (clean[0] == '/') {
		collapse_posix_path(clean + 1, resolved, sizeof resolved);
	} else if (clean[0] == '.' && (clean[1] == '/' || (clean[1] == '.' && clean[2] == '/'))) {
		char bclean[512], joined[768];
		strip_url_prefix(base_name ? base_name : "", bclean, sizeof bclean);
		char *slash = strrchr(bclean, '/');
		if (slash) *slash = '\0';
		else bclean[0] = '\0';
		if (bclean[0]) snprintf(joined, sizeof joined, "%s/%s", bclean, clean);
		else snprintf(joined, sizeof joined, "%s", clean);
		collapse_posix_path(joined, resolved, sizeof resolved);
	} else {
		collapse_posix_path(clean, resolved, sizeof resolved);
	}

	/* Map .vue single-file components to lightweight stub module */
	size_t rlen = strlen(resolved);
	if (rlen > 4 && !strcmp(resolved + rlen - 4, ".vue")) {
		snprintf(resolved, sizeof resolved, "js/npm/vue_sfc_stub.js");
		rlen = strlen(resolved);
	}
	/* Map .ts imports to pre-transpiled .js modules */
	if (rlen > 3 && !strcmp(resolved + rlen - 3, ".ts")) {
		resolved[rlen - 2] = 'j';
		resolved[rlen - 1] = 's';
	}

	/* Auto-resolve extensionless Vite imports (foo -> foo.js -> foo/index.js) */
	if (nn_vfs_stat(resolved) != 1) {
		char cand[560];
		if (snprintf(cand, sizeof cand, "%s.js", resolved) < (int)sizeof cand &&
		    nn_vfs_stat(cand) == 1) {
			snprintf(resolved, sizeof resolved, "%.511s", cand);
		} else if (snprintf(cand, sizeof cand, "%s/index.js", resolved) < (int)sizeof cand &&
		           nn_vfs_stat(cand) == 1) {
			snprintf(resolved, sizeof resolved, "%.511s", cand);
		}
	}

	char *out = (char *)js_malloc(ctx, strlen(resolved) + 1u);
	if (out) strcpy(out, resolved);
	return out;
}

static void init_module_import_meta(JSContext *ctx, JSModuleDef *m, const char *module_name)
{
	JSValue meta = JS_GetImportMeta(ctx, m);
	if (JS_IsException(meta)) return;
	char url[600];
	snprintf(url, sizeof url, "app://noname/%s", module_name);
	JS_DefinePropertyValueStr(ctx, meta, "url", JS_NewString(ctx, url), JS_PROP_C_W_E);
	JS_DefinePropertyValueStr(ctx, meta, "main", JS_FALSE, JS_PROP_C_W_E);

	JSValue env = JS_NewObject(ctx);
	JS_DefinePropertyValueStr(ctx, env, "DEV", JS_TRUE, JS_PROP_C_W_E);
	JS_DefinePropertyValueStr(ctx, env, "PROD", JS_FALSE, JS_PROP_C_W_E);
	JS_DefinePropertyValueStr(ctx, env, "MODE", JS_NewString(ctx, "psvita"), JS_PROP_C_W_E);
	JS_DefinePropertyValueStr(ctx, env, "BASE_URL", JS_NewString(ctx, "./"), JS_PROP_C_W_E);
	JS_DefinePropertyValueStr(ctx, meta, "env", env, JS_PROP_C_W_E);
	JS_FreeValue(ctx, meta);
}

static int is_qbc_cacheable_esm(const char *name, size_t src_len)
{
	if (!strncmp(name, "noname/", 7)) return src_len >= NN_BC_MIN_CORE;
	if (!strncmp(name, "character/", 10) ||
	    !strncmp(name, "card/", 5) ||
	    !strncmp(name, "mode/", 5)) {
		return src_len >= NN_BC_MIN_SRC;
	}
	return 0;
}

static JSModuleDef *compile_stub_esm(JSContext *ctx, const char *module_name, const char *code, size_t len)
{
	JSValue fv = JS_Eval(ctx, code, len, module_name, JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY);
	if (JS_IsException(fv)) return NULL;
	JSModuleDef *sm = (JSModuleDef *)JS_VALUE_GET_PTR(fv);
	init_module_import_meta(ctx, sm, module_name);
	JS_FreeValue(ctx, fv);
	return sm;
}

static JSModuleDef *nn_module_loader(JSContext *ctx, const char *module_name, void *opaque)
{
	(void)opaque;
	/* Fast-path zero-compile stubs for dead desktop/HTML-only modules superseded by PS Vita native UI.
	 * (connectMenu=true only ever invokes startMenu, characterPackMenu, cardPackMenu — all kept real!) */
	if (strcmp(module_name, "noname/util/sandbox/sandbox.js") == 0) {
		static const char stub_sandbox[] =
			"export const SANDBOX_ENABLED=false;"
			"export const AccessAction={},Rule={},Monitor={},Marshal={},Domain={},Sandbox={};";
		return compile_stub_esm(ctx, module_name, stub_sandbox, sizeof(stub_sandbox) - 1u);
	}
	if (strcmp(module_name, "noname/ui/create/menu/pages/exetensionMenu.js") == 0) {
		static const char stub[] = "export const extensionMenu=function(){};";
		return compile_stub_esm(ctx, module_name, stub, sizeof(stub) - 1u);
	}
	if (strcmp(module_name, "noname/ui/create/menu/pages/optionsMenu.js") == 0) {
		static const char stub[] = "export const optionsMenu=function(){};";
		return compile_stub_esm(ctx, module_name, stub, sizeof(stub) - 1u);
	}
	if (strcmp(module_name, "noname/ui/create/menu/pages/otherMenu.js") == 0) {
		static const char stub[] = "export const otherMenu=function(){};";
		return compile_stub_esm(ctx, module_name, stub, sizeof(stub) - 1u);
	}
	if (strcmp(module_name, "noname/ui/create/editor.js") == 0) {
		static const char stub[] = "export const createEditor=async function(){return undefined;};";
		return compile_stub_esm(ctx, module_name, stub, sizeof(stub) - 1u);
	}

	size_t src_len = 0;
	char *src = (char *)nn_vfs_read(module_name, &src_len, 1);
	if (!src) {
		JS_ThrowReferenceError(ctx, "could not load module '%s'", module_name);
		return NULL;
	}

	JSValue func_val = JS_UNDEFINED;
	int use_ram = (src_len >= NN_BC_RAM_MIN);
	int use_disk = is_qbc_cacheable_esm(module_name, src_len);
	uint64_t src_hash = 0;
	uint64_t name_hash = 0;

	if (use_ram || use_disk) {
		src_hash = fnv1a_64(src, src_len);
		name_hash = fnv1a_64(module_name, strlen(module_name));
		/* O(1) RAM bytecode cache hit (pre-warmed from 1 sequential qbc_bundle_v2.bin read -> 0 per-file ux0: I/O!) */
		size_t ram_len = 0;
		const uint8_t *ram_bc = qbc_ram_find(name_hash, src_hash, &ram_len);
		if (ram_bc) {
			func_val = JS_ReadObject(ctx, ram_bc, ram_len, JS_READ_OBJ_BYTECODE);
			if (JS_IsException(func_val)) {
				JS_FreeValue(ctx, JS_GetException(ctx));
				func_val = JS_UNDEFINED;
			}
		}
	}

	if (JS_IsUndefined(func_val)) {
		/* Compile ES module from RAM-cached core_code.pak */
		func_val = JS_Eval(ctx, src, src_len, module_name,
		                   JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY);
		if ((use_ram || use_disk) && !JS_IsException(func_val)) {
			size_t out_len = 0;
			uint8_t *bytes = JS_WriteObject(ctx, &out_len, func_val, JS_WRITE_OBJ_BYTECODE);
			if (bytes && out_len > 0) {
				qbc_ram_put(name_hash, src_hash, bytes, out_len, 1);
				js_free(ctx, bytes);
			}
		}
	}
	free(src);
	if (JS_IsException(func_val)) return NULL;

	JSModuleDef *m = (JSModuleDef *)JS_VALUE_GET_PTR(func_val);
	init_module_import_meta(ctx, m, module_name);
	JS_FreeValue(ctx, func_val);

	g_boot_mods_loaded++;
	if (g_boot_splash_enabled && g_boot_overlay_active &&
	    (g_boot_mods_loaded == 1 || (g_boot_mods_loaded & 7) == 0)) {
		float frac = (float)g_boot_mods_loaded / 145.0f;
		if (frac > 1.0f) frac = 1.0f;
		const char *msg = (g_reload_count > 0)
			? "正在切换模式..."
			: ((frac < 0.55f) ? "正在加载资源..." : "正在载入武将...");
		boot_splash_step(0.32f + frac * 0.50f, msg, 0);
	}
	return m;
}

static void nn_promise_rejection_tracker(JSContext *ctx, JSValueConst promise,
                                         JSValueConst reason, bool is_handled, void *opaque)
{
	(void)promise; (void)opaque;
	if (is_handled) return;
	const char *msg = JS_ToCString(ctx, reason);
	JSValue st = JS_GetPropertyStr(ctx, reason, "stack");
	const char *stk = JS_IsUndefined(st) ? NULL : JS_ToCString(ctx, st);
	nn_log("UNHANDLED PROMISE REJECTION: %s", msg ? msg : "?");
	if (stk) nn_log("%s", stk);
	if (msg) JS_FreeCString(ctx, msg);
	if (stk) JS_FreeCString(ctx, stk);
	JS_FreeValue(ctx, st);
}

static int eval_entry_module(JSContext *ctx, const char *entry_path)
{
	char boot_code[768];
	snprintf(boot_code, sizeof boot_code,
	         "import('%s').catch(function(e){ console.error('ENTRY LOAD FAILED:', e); });",
	         entry_path);
	JSValue r = JS_Eval(ctx, boot_code, strlen(boot_code), "<entry>", JS_EVAL_TYPE_GLOBAL);
	if (JS_IsException(r)) {
		report_exception(ctx, entry_path);
		JS_FreeValue(ctx, r);
		return -1;
	}
	JS_FreeValue(ctx, r);
	return 0;
}

/* --------------------------------------------------------------------------
 * Native __nn.* bindings exposed to QuickJS-ng
 * -------------------------------------------------------------------------- */
static JSValue js_log(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc > 0) {
		const char *s = JS_ToCString(ctx, argv[0]);
		if (s) { nn_log("%s", s); JS_FreeCString(ctx, s); }
	}
	return JS_UNDEFINED;
}

static JSValue js_now(JSContext *ctx, JSValueConst t, int c, JSValueConst *a)
{
	(void)t; (void)c; (void)a;
	return JS_NewFloat64(ctx, g_sim_ms_step > 0.0 ? g_sim_ms_now : nn_now_ms());
}

static JSValue js_power_tick(JSContext *ctx, JSValueConst t, int c, JSValueConst *a)
{ (void)ctx; (void)t; (void)c; (void)a; nn_platform_power_tick(); return JS_UNDEFINED; }

static void flush_js_idb_before_lifecycle(JSContext *ctx);

static JSValue js_quit(JSContext *ctx, JSValueConst t, int c, JSValueConst *a)
{ (void)t; (void)c; (void)a; flush_js_idb_before_lifecycle(ctx); g_plat.quit = 1; return JS_UNDEFINED; }

static JSValue js_shot(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc > 0) {
		const char *p = JS_ToCString(ctx, argv[0]);
		if (p) { nn_capture_ppm(p); JS_FreeCString(ctx, p); }
	}
	return JS_UNDEFINED;
}

static JSValue js_pk_root(JSContext *ctx, JSValueConst t, int c, JSValueConst *a)
{ (void)t; (void)c; (void)a; return JS_NewInt32(ctx, nnpk_root_id()); }

static JSValue js_pk_create(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	int32_t kind = 0;
	if (argc > 0) JS_ToInt32(ctx, &kind, argv[0]);
	return JS_NewInt32(ctx, nnpk_create_node(g_pk, (uint8_t)kind));
}

static JSValue js_pk_destroy(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	int32_t id = 0;
	if (argc > 0) JS_ToInt32(ctx, &id, argv[0]);
	nnpk_destroy_node(g_pk, id);
	return JS_UNDEFINED;
}

static JSValue js_pk_insert(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	int32_t p = 0, ch = 0, anc = 0;
	if (argc >= 2) { JS_ToInt32(ctx, &p, argv[0]); JS_ToInt32(ctx, &ch, argv[1]); }
	if (argc >= 3) JS_ToInt32(ctx, &anc, argv[2]);
	nnpk_insert_before(g_pk, p, ch, anc);
	return JS_UNDEFINED;
}

static JSValue js_pk_remove(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	int32_t p = 0, ch = 0;
	if (argc >= 2) { JS_ToInt32(ctx, &p, argv[0]); JS_ToInt32(ctx, &ch, argv[1]); }
	nnpk_remove_child(g_pk, p, ch);
	return JS_UNDEFINED;
}

static JSValue js_pk_set_prop_f32(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	int32_t id = 0, prop = 0; double v = 0.0;
	if (argc >= 3) {
		JS_ToInt32(ctx, &id, argv[0]);
		JS_ToInt32(ctx, &prop, argv[1]);
		JS_ToFloat64(ctx, &v, argv[2]);
		nnpk_set_prop_f32(g_pk, id, (uint8_t)prop, (float)v);
	}
	return JS_UNDEFINED;
}

static JSValue js_pk_set_prop_u32(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	int32_t id = 0, prop = 0; uint32_t v = 0;
	if (argc >= 3) {
		JS_ToInt32(ctx, &id, argv[0]);
		JS_ToInt32(ctx, &prop, argv[1]);
		JS_ToUint32(ctx, &v, argv[2]);
		nnpk_set_prop_u32(g_pk, id, (uint8_t)prop, v);
	}
	return JS_UNDEFINED;
}

static JSValue js_pk_set_text(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	int32_t id = 0;
	if (argc >= 2) {
		JS_ToInt32(ctx, &id, argv[0]);
		size_t len = 0;
		const char *s = JS_ToCStringLen(ctx, &len, argv[1]);
		if (s) { nnpk_set_text(g_pk, id, s, len); JS_FreeCString(ctx, s); }
	}
	return JS_UNDEFINED;
}

static JSValue js_pk_set_image(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	int32_t id = 0, tex = -1;
	if (argc >= 2) {
		JS_ToInt32(ctx, &id, argv[0]);
		JS_ToInt32(ctx, &tex, argv[1]);
		nnpk_set_image(g_pk, id, tex);
	}
	return JS_UNDEFINED;
}

static JSValue js_pk_animate(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	int32_t id = 0, prop = 0, dur = 200, easing = 5;
	double target = 0.0;
	if (argc >= 5) {
		JS_ToInt32(ctx, &id, argv[0]);
		JS_ToInt32(ctx, &prop, argv[1]);
		JS_ToFloat64(ctx, &target, argv[2]);
		JS_ToInt32(ctx, &dur, argv[3]);
		JS_ToInt32(ctx, &easing, argv[4]);
		return JS_NewInt32(ctx, nnpk_animate(g_pk, id, (uint8_t)prop, (float)target, (uint32_t)dur, (uint8_t)easing));
	}
	return JS_NewInt32(ctx, -1);
}

static JSValue js_pk_exec_batch(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	uint32_t words = 0;
	if (argc > 0) JS_ToUint32(ctx, &words, argv[0]);
	if (words > NN_BATCH_WORDS) words = NN_BATCH_WORDS;
	return JS_NewUint32(ctx, nnpk_exec_batch(g_pk, g_batch_buf, words));
}

static JSValue js_pk_hit_test(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	double x = 0.0, y = 0.0;
	if (argc >= 2) { JS_ToFloat64(ctx, &x, argv[0]); JS_ToFloat64(ctx, &y, argv[1]); }
	return JS_NewInt32(ctx, nnpk_hit_test(g_pk, (float)x, (float)y));
}

static JSValue js_pk_layout_of(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	int32_t id = 0;
	if (argc < 1) return JS_NULL;
	JS_ToInt32(ctx, &id, argv[0]);
	float x = 0, y = 0, w = 0, h = 0;
	if (!nnpk_layout_of(g_pk, id, &x, &y, &w, &h)) return JS_NULL;
	JSValue arr = JS_NewArray(ctx);
	JS_SetPropertyUint32(ctx, arr, 0, JS_NewFloat64(ctx, x));
	JS_SetPropertyUint32(ctx, arr, 1, JS_NewFloat64(ctx, y));
	JS_SetPropertyUint32(ctx, arr, 2, JS_NewFloat64(ctx, w));
	JS_SetPropertyUint32(ctx, arr, 3, JS_NewFloat64(ctx, h));
	return arr;
}

static JSValue js_pk_set_layout_mode(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 2) return JS_UNDEFINED;
	int32_t id = 0, mode = 0;
	double x = 0.0, y = 0.0, w = 0.0, h = 0.0;
	JS_ToInt32(ctx, &id, argv[0]);
	JS_ToInt32(ctx, &mode, argv[1]);
	if (argc >= 6) {
		JS_ToFloat64(ctx, &x, argv[2]);
		JS_ToFloat64(ctx, &y, argv[3]);
		JS_ToFloat64(ctx, &w, argv[4]);
		JS_ToFloat64(ctx, &h, argv[5]);
	}
	nnpk_set_layout_mode(g_pk, id, (uint8_t)mode, (float)x, (float)y, (float)w, (float)h);
	return JS_UNDEFINED;
}

static JSValue js_ime_open(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	const char *title = (argc > 0 && JS_IsString(argv[0])) ? JS_ToCString(ctx, argv[0]) : NULL;
	const char *init  = (argc > 1 && JS_IsString(argv[1])) ? JS_ToCString(ctx, argv[1]) : NULL;
	int32_t max_len = 128;
	if (argc > 2) JS_ToInt32(ctx, &max_len, argv[2]);
	int rc = nn_ime_open(title ? title : "输入文本", init ? init : "", max_len);
	if (title) JS_FreeCString(ctx, title);
	if (init) JS_FreeCString(ctx, init);
	return JS_NewInt32(ctx, rc);
}

static JSValue js_ime_poll(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t; (void)argc; (void)argv;
	char buf[512];
	buf[0] = '\0';
	int st = nn_ime_poll(buf, sizeof buf);
	JSValue o = JS_NewObject(ctx);
	JS_SetPropertyStr(ctx, o, "status", JS_NewInt32(ctx, st));
	if (st == 2) JS_SetPropertyStr(ctx, o, "text", JS_NewString(ctx, buf));
	return o;
}

static JSValue js_ime_active(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t; (void)argc; (void)argv;
	return JS_NewBool(ctx, nn_ime_is_active() != 0);
}

static JSValue js_fx_commit(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	uint32_t cnt = 0;
	if (argc > 0) JS_ToUint32(ctx, &cnt, argv[0]);
	g_fx_count = cnt;
	return JS_UNDEFINED;
}

/* Procedurally generates a crisp 64x64 9-slice soft glow border texture (replaces CSS box-shadow). */
static JSValue js_tex_create_glow(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t; (void)argc; (void)argv;
	const int sz = 64;
	uint8_t *rgba = (uint8_t *)calloc((size_t)sz * (size_t)sz, 4u);
	if (!rgba) return JS_NewInt32(ctx, -1);
	for (int y = 0; y < sz; y++) {
		for (int x = 0; x < sz; x++) {
			/* Distance from inner 22..42 core box */
			float dx = x < 20 ? (20.0f - (float)x) : (x > 43 ? ((float)x - 43.0f) : 0.0f);
			float dy = y < 20 ? (20.0f - (float)y) : (y > 43 ? ((float)y - 43.0f) : 0.0f);
			float d = sqrtf(dx * dx + dy * dy);
			float a = 0.0f;
			if (d > 0.0f && d < 19.0f) {
				float u = 1.0f - d / 19.0f;
				a = u * u * 235.0f;
			}
			uint8_t *p = rgba + ((size_t)y * (size_t)sz + (size_t)x) * 4u;
			p[0] = 255; p[1] = 255; p[2] = 255; p[3] = (uint8_t)a;
		}
	}
	int nnr_id = nnr_texture_create(rgba, sz, sz, 1);
	free(rgba);
	if (nnr_id <= 0) return JS_NewInt32(ctx, -1);
	int32_t pk_id = nnpk_register_external_texture(g_pk, (uint32_t)sz, (uint32_t)sz, 1);
	if (pk_id < 0 || register_tex_map(pk_id, nnr_id, sz, sz, 0.0f, 0.0f, 1.0f, 1.0f, 1) < 0) {
		if (pk_id >= 0) nnpk_free_texture(g_pk, pk_id);
		nnr_texture_destroy(nnr_id);
		return JS_NewInt32(ctx, -1);
	}
	return JS_NewInt32(ctx, pk_id);
}

/* Procedurally generates an anti-aliased RGBA circular disc texture for `#roundmenu` & `.identity` seals. */
static JSValue js_tex_create_disc(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	int32_t sz = 48;
	uint32_t fill_argb = 0x77000000u;
	uint32_t ring_argb = 0x55ffffffu;
	if (argc > 0) JS_ToInt32(ctx, &sz, argv[0]);
	if (argc > 1) JS_ToUint32(ctx, &fill_argb, argv[1]);
	if (argc > 2) JS_ToUint32(ctx, &ring_argb, argv[2]);
	if (sz < 16) sz = 16;
	if (sz > 128) sz = 128;

	uint8_t *rgba = (uint8_t *)calloc((size_t)sz * (size_t)sz, 4u);
	if (!rgba) return JS_NewInt32(ctx, -1);

	float cx = ((float)sz - 1.0f) * 0.5f;
	float r_out = cx - 0.75f;
	float r_in  = r_out - 1.5f;
	uint8_t fa = (uint8_t)((fill_argb >> 24) & 0xffu);
	uint8_t fr = (uint8_t)((fill_argb >> 16) & 0xffu);
	uint8_t fg = (uint8_t)((fill_argb >>  8) & 0xffu);
	uint8_t fb = (uint8_t)( fill_argb        & 0xffu);
	uint8_t ra = (uint8_t)((ring_argb >> 24) & 0xffu);
	uint8_t rr = (uint8_t)((ring_argb >> 16) & 0xffu);
	uint8_t rg = (uint8_t)((ring_argb >>  8) & 0xffu);
	uint8_t rb = (uint8_t)( ring_argb        & 0xffu);

	for (int y = 0; y < sz; y++) {
		for (int x = 0; x < sz; x++) {
			float dx = (float)x - cx;
			float dy = (float)y - cx;
			float d = sqrtf(dx * dx + dy * dy);
			if (d >= r_out + 1.0f) continue;
			float cov = d <= r_out ? 1.0f : (r_out + 1.0f - d);
			if (cov < 0.0f) cov = 0.0f;
			uint8_t *p = rgba + ((size_t)y * (size_t)sz + (size_t)x) * 4u;
			if (ra > 0 && d >= r_in) {
				float rt = (d - r_in) / 1.5f;
				if (rt > 1.0f) rt = 1.0f;
				p[0] = (uint8_t)(fr + (rr - fr) * rt);
				p[1] = (uint8_t)(fg + (rg - fg) * rt);
				p[2] = (uint8_t)(fb + (rb - fb) * rt);
				p[3] = (uint8_t)((fa + (ra - fa) * rt) * cov);
			} else {
				p[0] = fr; p[1] = fg; p[2] = fb;
				p[3] = (uint8_t)((float)fa * cov);
			}
		}
	}

	int nnr_id = nnr_texture_create(rgba, sz, sz, 1);
	free(rgba);
	if (nnr_id <= 0) return JS_NewInt32(ctx, -1);
	int32_t pk_id = nnpk_register_external_texture(g_pk, (uint32_t)sz, (uint32_t)sz, 1);
	if (pk_id < 0 || register_tex_map(pk_id, nnr_id, sz, sz, 0.0f, 0.0f, 1.0f, 1.0f, 1) < 0) {
		if (pk_id >= 0) nnpk_free_texture(g_pk, pk_id);
		nnr_texture_destroy(nnr_id);
		return JS_NewInt32(ctx, -1);
	}
	return JS_NewInt32(ctx, pk_id);
}

/* Procedurally generates upstream Noname's iconic 12-spoke circular `#roundmenu.clock` dial
 * (`layout/default/layout.css:736-888` + `theme/simple/style.css:186-189`). */
static JSValue js_tex_create_roundmenu(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	int32_t sz = 52;
	int32_t active = 0;
	if (argc > 0) JS_ToInt32(ctx, &sz, argv[0]);
	if (argc > 1) JS_ToInt32(ctx, &active, argv[1]);
	if (sz < 24) sz = 24;
	if (sz > 128) sz = 128;

	uint8_t *rgba = (uint8_t *)calloc((size_t)sz * (size_t)sz, 4u);
	if (!rgba) return JS_NewInt32(ctx, -1);

	float cx = ((float)sz - 1.0f) * 0.5f;
	float r_out = cx - 1.0f;
	float r_rim = r_out - 2.0f;
	float r_tick_out = r_rim - 1.5f;
	float r_tick_in  = r_rim - 6.0f;

	for (int y = 0; y < sz; y++) {
		for (int x = 0; x < sz; x++) {
			float dx = (float)x - cx;
			float dy = (float)y - cx;
			float d = sqrtf(dx * dx + dy * dy);
			if (d >= r_out + 1.0f) continue;
			float cov = d <= r_out ? 1.0f : (r_out + 1.0f - d);
			if (cov < 0.0f) cov = 0.0f;

			float r = active ? 47.0f : 18.0f;
			float g = active ? 101.0f : 18.0f;
			float b = active ? 150.0f : 20.0f;
			float a = active ? 228.0f : 165.0f;

			/* Subtle recessed inner clock shade */
			if (d < r_rim - 1.0f) {
				float shade = 0.78f + 0.22f * (d / r_rim);
				r *= shade; g *= shade; b *= shade;
			}
			/* Soft luminous outer rim */
			if (d >= r_rim) {
				float rt = (d - r_rim) / (r_out - r_rim);
				if (rt > 1.0f) rt = 1.0f;
				float rr = active ? 130.0f : 220.0f;
				float rg = active ? 205.0f : 220.0f;
				float rb = active ? 255.0f : 225.0f;
				r = r + (rr - r) * (0.55f * rt);
				g = g + (rg - g) * (0.55f * rt);
				b = b + (rb - b) * (0.55f * rt);
				a = a + (245.0f - a) * (0.5f * rt);
			}
			/* 12 radial clock ticks around dial perimeter */
			if (d >= r_tick_in && d <= r_tick_out) {
				float ang = atan2f(dy, dx);
				if (ang < 0.0f) ang += 6.2831853f;
				float step = 6.2831853f / 12.0f;
				float idx_f = floorf(ang / step + 0.5f);
				float diff = fabsf(ang - idx_f * step) * d;
				int is_cardinal = ((int)idx_f % 3) == 0;
				float tick_hw = is_cardinal ? 1.15f : 0.72f;
				float tick_in = is_cardinal ? r_tick_in - 1.2f : r_tick_in + 1.0f;
				if (d >= tick_in && diff < tick_hw + 0.6f) {
					float tc = diff <= tick_hw ? 1.0f : (tick_hw + 0.6f - diff) / 0.6f;
					float blend = tc * (is_cardinal ? 0.85f : 0.52f);
					r = r + (255.0f - r) * blend;
					g = g + (255.0f - g) * blend;
					b = b + (255.0f - b) * blend;
					a = a + (255.0f - a) * (blend * 0.7f);
				}
			}
			/* Center 3 crisp horizontal menu bars (or clock hands accent) */
			float ax = fabsf(dx);
			if (ax <= 7.5f) {
				int on_bar = (fabsf(dy) <= 1.15f) || (fabsf(dy - 5.2f) <= 1.15f) || (fabsf(dy + 5.2f) <= 1.15f);
				if (on_bar) {
					r = 250.0f; g = 250.0f; b = 252.0f; a = 248.0f;
				}
			}

			uint8_t *p = rgba + ((size_t)y * (size_t)sz + (size_t)x) * 4u;
			p[0] = (uint8_t)r;
			p[1] = (uint8_t)g;
			p[2] = (uint8_t)b;
			p[3] = (uint8_t)(a * cov);
		}
	}

	int nnr_id = nnr_texture_create(rgba, sz, sz, 1);
	free(rgba);
	if (nnr_id <= 0) return JS_NewInt32(ctx, -1);
	int32_t pk_id = nnpk_register_external_texture(g_pk, (uint32_t)sz, (uint32_t)sz, 1);
	if (pk_id < 0 || register_tex_map(pk_id, nnr_id, sz, sz, 0.0f, 0.0f, 1.0f, 1.0f, 1) < 0) {
		if (pk_id >= 0) nnpk_free_texture(g_pk, pk_id);
		nnr_texture_destroy(nnr_id);
		return JS_NewInt32(ctx, -1);
	}
	return JS_NewInt32(ctx, pk_id);
}

/* Smooth anti-aliased CSS border-radius corner mask applied at texture decode time (0 GPU cost/frame). */
static void apply_rounded_corner_mask(uint8_t *rgba, int w, int h, int radius)
{
	if (!rgba || radius <= 0 || w < 4 || h < 4) return;
	float r = (float)radius;
	if (r > (float)w * 0.45f) r = (float)w * 0.45f;
	if (r > (float)h * 0.45f) r = (float)h * 0.45f;
	int ir = (int)ceilf(r) + 1;
	for (int y = 0; y < h; y++) {
		if (y >= ir && y < h - ir) continue;
		float cy = (y < ir) ? (r - 0.5f) : ((float)h - r - 0.5f);
		float dy = (float)y - cy;
		for (int x = 0; x < w; x++) {
			if (x >= ir && x < w - ir) continue;
			float cx = (x < ir) ? (r - 0.5f) : ((float)w - r - 0.5f);
			float dx = (float)x - cx;
			float dist = sqrtf(dx * dx + dy * dy);
			if (dist <= r - 0.5f) continue;
			float cov = (r + 0.5f - dist);
			if (cov < 0.0f) cov = 0.0f;
			if (cov > 1.0f) cov = 1.0f;
			uint8_t *p = rgba + ((size_t)y * (size_t)w + (size_t)x) * 4u;
			p[3] = (uint8_t)((float)p[3] * cov + 0.5f);
		}
	}
}

static void img_lru_hash_rebuild(void)
{
	for (int i = 0; i < NN_IMG_LRU_HASH; i++) g_img_lru_hash[i] = -1;
	g_img_lru_tombstones = 0;
	for (int i = 0; i < NN_IMG_LRU_CAP; i++) {
		if (!g_img_lru[i].used) continue;
		uint32_t b = (uint32_t)g_img_lru[i].hash & (NN_IMG_LRU_HASH - 1u);
		while (g_img_lru_hash[b] >= 0) b = (b + 1u) & (NN_IMG_LRU_HASH - 1u);
		g_img_lru_hash[b] = (int16_t)i;
	}
}

static void img_lru_hash_remove(int slot, uint64_t h)
{
	uint32_t b = (uint32_t)h & (NN_IMG_LRU_HASH - 1u);
	for (int p = 0; p < NN_IMG_LRU_HASH; p++) {
		int16_t v = g_img_lru_hash[b];
		if (v == -1) return;
		if (v == slot) {
			g_img_lru_hash[b] = -2;
			if (++g_img_lru_tombstones > 96) img_lru_hash_rebuild();
			return;
		}
		b = (b + 1u) & (NN_IMG_LRU_HASH - 1u);
	}
}

static void img_lru_hash_insert(int slot, uint64_t h)
{
	uint32_t b = (uint32_t)h & (NN_IMG_LRU_HASH - 1u);
	int first_tomb = -1;
	for (int p = 0; p < NN_IMG_LRU_HASH; p++) {
		int16_t v = g_img_lru_hash[b];
		if (v == -1) {
			g_img_lru_hash[first_tomb >= 0 ? (uint32_t)first_tomb : b] = (int16_t)slot;
			return;
		}
		if (v == -2 && first_tomb < 0) first_tomb = (int)b;
		b = (b + 1u) & (NN_IMG_LRU_HASH - 1u);
	}
	img_lru_hash_rebuild();
}

static JSValue js_tex_evictions(JSContext *ctx, JSValueConst t, int c, JSValueConst *a)
{ (void)t; (void)c; (void)a; return JS_NewUint32(ctx, g_img_lru_evictions); }

typedef struct {
	uint8_t *pixels;
	uint8_t *alloc_base;
	int is_bc3;
	int orig_w, orig_h;
	int pot_w, pot_h;
} decoded_img_t;

static int build_gxt_sibling_path(const char *rel, char *out, size_t cap)
{
	if (!rel || !out || cap < 8) return 0;
	/* Pre-baked zero-decode PowerVR SGX swizzled BC3 (.gxt / NNTX) roots */
	if (strncmp(rel, "assets/vfx/", 11) != 0 &&
	    strncmp(rel, "assets/dyn_hero/", 16) != 0 &&
	    strncmp(rel, "assets/dyn_servant/", 19) != 0 &&
	    strncmp(rel, "image/background/", 17) != 0 &&
	    strncmp(rel, "image/splash/", 13) != 0 &&
	    strcmp(rel, "assets/ui_atlas.png") != 0) {
		return 0;
	}
	const char *dot = strrchr(rel, '.');
	size_t stem_len = dot ? (size_t)(dot - rel) : strlen(rel);
	if (stem_len == 0 || stem_len + 5u >= cap) return 0;
	memcpy(out, rel, stem_len);
	memcpy(out + stem_len, ".gxt", 5u);
	return 1;
}

static int decode_image_from_vfs(const char *rel, int radius, decoded_img_t *out)
{
	memset(out, 0, sizeof *out);
	/* Fast path: zero-decode pre-baked PowerVR SGX swizzled BC3 (.gxt / NNTX) */
	if (radius == 0) {
		char gxt_path[280];
		if (build_gxt_sibling_path(rel, gxt_path, sizeof gxt_path)) {
			size_t gn = 0;
			uint8_t *gbuf = (uint8_t *)nn_vfs_read(gxt_path, &gn, 0);
			if (gbuf && gn >= sizeof(nntx_hdr_t)) {
				nntx_hdr_t hdr;
				memcpy(&hdr, gbuf, sizeof hdr);
				if (hdr.magic == NNTX_MAGIC && hdr.fmt == NNTX_FMT_BC3 &&
				    hdr.pot_w >= 4u && hdr.pot_h >= 4u &&
				    (size_t)hdr.data_bytes == (size_t)hdr.pot_w * (size_t)hdr.pot_h &&
				    gn >= sizeof(nntx_hdr_t) + (size_t)hdr.data_bytes) {
					/* Zero-copy pointer offset: eliminates multi-MB memmove on every .gxt load! */
					out->alloc_base = gbuf;
					out->pixels = gbuf + sizeof(nntx_hdr_t);
					out->is_bc3 = 1;
					out->orig_w = (int)hdr.orig_w;
					out->orig_h = (int)hdr.orig_h;
					out->pot_w  = (int)hdr.pot_w;
					out->pot_h  = (int)hdr.pot_h;
					return 0;
				}
			}
			free(gbuf);
		}
	}
	size_t n = 0;
	uint8_t *file = (uint8_t *)nn_vfs_read(rel, &n, 0);
	if (!file) return -1;
	int w = 0, h_px = 0, comp = 0;
	uint8_t *px = stbi_load_from_memory(file, (int)n, &w, &h_px, &comp, 4);
	free(file);
	if (!px) return -1;
	if (radius > 0) apply_rounded_corner_mask(px, w, h_px, radius);
	out->pixels = px;
	out->is_bc3 = 0;
	out->orig_w = out->pot_w = w;
	out->orig_h = out->pot_h = h_px;
	return 0;
}

static void free_decoded_img(decoded_img_t *img)
{
	if (!img) return;
	if (img->is_bc3) {
		free(img->alloc_base ? img->alloc_base : img->pixels);
	} else if (img->pixels) {
		stbi_image_free(img->pixels);
	}
	img->pixels = NULL;
	img->alloc_base = NULL;
}

static int find_img_lru_slot(const char *rel, uint64_t h, int radius)
{
	uint32_t b = (uint32_t)h & (NN_IMG_LRU_HASH - 1u);
	for (int p = 0; p < NN_IMG_LRU_HASH; p++) {
		int16_t idx = g_img_lru_hash[b];
		if (idx == -1) break;
		if (idx >= 0 && g_img_lru[idx].used && g_img_lru[idx].hash == h &&
		    g_img_lru[idx].radius == radius && !strcmp(g_img_lru[idx].path, rel)) {
			return (int)idx;
		}
		b = (b + 1u) & (NN_IMG_LRU_HASH - 1u);
	}
	return -1;
}

/* Upload a decoded (RGBA or pre-baked swizzled BC3) image into GPU + insert into g_img_lru (strictly pre-scene!). */
static int32_t commit_decoded_img_to_lru(const char *rel, uint64_t h, int linear, int radius, decoded_img_t *img)
{
	if (!g_pk || !img || !img->pixels) return -1;
	int existing = find_img_lru_slot(rel, h, radius);
	if (existing >= 0) {
		g_img_lru[existing].last_use = ++g_img_lru_clock;
		return g_img_lru[existing].pk_id;
	}
	int nnr_id = img->is_bc3
		? nnr_texture_create_bc3_swizzled(img->pixels, img->pot_w, img->pot_h, linear)
		: nnr_texture_create(img->pixels, img->orig_w, img->orig_h, linear);
	if (nnr_id <= 0) return -1;

	/* Unpin any previous wallpaper or mascot when loading a new one so cycling never pins dead multi-MB VRAM! */
	int is_bg = !strncmp(rel, "image/background/", 17);
	int is_mascot = (!strncmp(rel, "assets/vfx/bg_", 14) || !strncmp(rel, "assets/mascot_", 14) || !strncmp(rel, "assets/dyn_servant/", 19));
	int is_brand = (!strcmp(rel, "js/brand_header.png") || !strcmp(rel, "js/ico_peek_eye.png"));
	if (is_bg) {
		for (int i = 0; i < NN_IMG_LRU_CAP; i++) {
			if (g_img_lru[i].used && g_img_lru[i].pinned &&
			    !strncmp(g_img_lru[i].path, "image/background/", 17)) {
				g_img_lru[i].pinned = 0;
			}
		}
	} else if (is_mascot) {
		for (int i = 0; i < NN_IMG_LRU_CAP; i++) {
			if (g_img_lru[i].used && g_img_lru[i].pinned &&
			    (!strncmp(g_img_lru[i].path, "assets/vfx/bg_", 14) || !strncmp(g_img_lru[i].path, "assets/mascot_", 14) || !strncmp(g_img_lru[i].path, "assets/dyn_servant/", 19))) {
				g_img_lru[i].pinned = 0;
			}
		}
	}

	int free_idx = -1, oldest_unpinned = -1, oldest_any = 0;
	uint32_t oldest_unpinned_clk = 0xffffffffu, oldest_any_clk = 0xffffffffu;
	for (int i = 0; i < NN_IMG_LRU_CAP; i++) {
		if (!g_img_lru[i].used) { free_idx = i; break; }
		if (g_img_lru[i].last_use < oldest_any_clk) {
			oldest_any_clk = g_img_lru[i].last_use;
			oldest_any = i;
		}
		if (!g_img_lru[i].pinned && g_img_lru[i].last_use < oldest_unpinned_clk) {
			oldest_unpinned_clk = g_img_lru[i].last_use;
			oldest_unpinned = i;
		}
	}
	int slot = free_idx >= 0 ? free_idx : (oldest_unpinned >= 0 ? oldest_unpinned : oldest_any);
	if (g_img_lru[slot].used) {
		img_lru_hash_remove(slot, g_img_lru[slot].hash);
		invalidate_tex_by_nnr(g_img_lru[slot].nnr_id);
		nnr_texture_destroy(g_img_lru[slot].nnr_id);
		g_img_lru_evictions++;
	}
	float bu1 = (img->pot_w > 0) ? ((float)img->orig_w / (float)img->pot_w) : 1.0f;
	float bv1 = (img->pot_h > 0) ? ((float)img->orig_h / (float)img->pot_h) : 1.0f;
	int32_t pk_id = nnpk_register_external_texture(g_pk, (uint32_t)img->orig_w, (uint32_t)img->orig_h, linear);
	nn_tex_entry_t *ent = (pk_id >= 0)
		? register_tex_map_ex(pk_id, nnr_id, img->orig_w, img->orig_h, 0.0f, 0.0f, bu1, bv1, 1, (int16_t)slot)
		: NULL;
	if (!ent) {
		if (pk_id >= 0) nnpk_free_texture(g_pk, pk_id);
		nnr_texture_destroy(nnr_id);
		g_img_lru[slot].used = 0;
		return -1;
	}
	ent->base_u1 = bu1;
	ent->base_v1 = bv1;
	g_img_lru[slot].used = 1;
	g_img_lru[slot].pinned = (is_bg || is_mascot || is_brand) ? 1 : 0;
	snprintf(g_img_lru[slot].path, sizeof g_img_lru[slot].path, "%s", rel);
	g_img_lru[slot].hash = h;
	g_img_lru[slot].radius = radius;
	g_img_lru[slot].w = img->orig_w;
	g_img_lru[slot].h = img->orig_h;
	g_img_lru[slot].base_u1 = bu1;
	g_img_lru[slot].base_v1 = bv1;
	g_img_lru[slot].linear = linear;
	g_img_lru[slot].pk_id = pk_id;
	g_img_lru[slot].nnr_id = nnr_id;
	g_img_lru[slot].last_use = ++g_img_lru_clock;
	img_lru_hash_insert(slot, h);
	return pk_id;
}

/* --------------------------------------------------------------------------
 * Core 1 Async Texture Prefetcher + Async QBC Bundle Flusher (zero Core 0 I/O stalls!)
 * -------------------------------------------------------------------------- */
#define NN_PREFETCH_REQ_CAP   64u
#define NN_PREFETCH_READY_CAP 32u

typedef struct {
	char path[256];
	uint64_t hash;
	int linear;
	int radius;
} prefetch_req_t;

typedef struct {
	char path[256];
	uint64_t hash;
	int linear;
	int radius;
	decoded_img_t img;
} prefetch_ready_t;

#define NN_ASYNC_WR_CAP 16u

typedef struct {
	char rel[256];
	uint8_t *buf;
	size_t len;
} async_wr_req_t;

static struct {
	int inited;
	volatile int stop;
	prefetch_req_t req[NN_PREFETCH_REQ_CAP];
	uint32_t req_head, req_tail;
	prefetch_ready_t ready[NN_PREFETCH_READY_CAP];
	volatile uint32_t ready_head, ready_tail;
	async_wr_req_t wreq[NN_ASYNC_WR_CAP];
	uint32_t wreq_head, wreq_tail;
	uint8_t *qbc_flush_buf;
	size_t qbc_flush_len;
	char qbc_flush_path[512];
#ifdef __vita__
	SceKernelLwMutexWork mtx;
	SceUID sema;
	SceUID thread;
#else
	pthread_mutex_t mtx;
	pthread_cond_t cv;
	pthread_t thread;
#endif
} g_pf;

static void pf_lock(void)
{
#ifdef __vita__
	sceKernelLockLwMutex(&g_pf.mtx, 1, NULL);
#else
	pthread_mutex_lock(&g_pf.mtx);
#endif
}

static void pf_unlock(void)
{
#ifdef __vita__
	sceKernelUnlockLwMutex(&g_pf.mtx, 1);
#else
	pthread_mutex_unlock(&g_pf.mtx);
#endif
}

static void pf_worker_loop(void)
{
#ifdef __vita__
	nn_vita_pin_thread_to_core(1);
#endif
	for (;;) {
		prefetch_req_t job;
		int have = 0;
		uint8_t *flush_buf = NULL;
		size_t flush_len = 0;
		char flush_path[512];
		flush_path[0] = '\0';
		async_wr_req_t wr_job;
		memset(&wr_job, 0, sizeof wr_job);
		pf_lock();
		while (!g_pf.stop && g_pf.req_head == g_pf.req_tail &&
		       g_pf.wreq_head == g_pf.wreq_tail && !g_pf.qbc_flush_buf) {
#ifdef __vita__
			pf_unlock();
			sceKernelWaitSema(g_pf.sema, 1, NULL);
			pf_lock();
#else
			pthread_cond_wait(&g_pf.cv, &g_pf.mtx);
#endif
		}
		if (g_pf.stop) {
			pf_unlock();
			break;
		} else if (g_pf.req_head != g_pf.req_tail) {
			/* Prioritize interactive image decodes ahead of background writes & QBC flush! */
			job = g_pf.req[g_pf.req_head & (NN_PREFETCH_REQ_CAP - 1u)];
			g_pf.req_head++;
			have = 1;
		} else if (g_pf.wreq_head != g_pf.wreq_tail) {
			wr_job = g_pf.wreq[g_pf.wreq_head & (NN_ASYNC_WR_CAP - 1u)];
			g_pf.wreq[g_pf.wreq_head & (NN_ASYNC_WR_CAP - 1u)].buf = NULL;
			g_pf.wreq_head++;
		} else if (g_pf.qbc_flush_buf) {
			flush_buf = g_pf.qbc_flush_buf;
			flush_len = g_pf.qbc_flush_len;
			snprintf(flush_path, sizeof flush_path, "%s", g_pf.qbc_flush_path);
			g_pf.qbc_flush_buf = NULL;
			g_pf.qbc_flush_len = 0;
		}
		pf_unlock();
		if (wr_job.buf) {
			nn_vfs_write(wr_job.rel, wr_job.buf, wr_job.len);
			free(wr_job.buf);
			continue;
		}
		if (flush_buf) {
			nn_write_file(flush_path, flush_buf, flush_len);
			free(flush_buf);
			continue;
		}
		if (!have) continue;

		decoded_img_t dec;
		if (decode_image_from_vfs(job.path, job.radius, &dec) == 0) {
			pf_lock();
			if (!g_pf.stop && (g_pf.ready_tail - g_pf.ready_head) < NN_PREFETCH_READY_CAP) {
				prefetch_ready_t *r = &g_pf.ready[g_pf.ready_tail & (NN_PREFETCH_READY_CAP - 1u)];
				snprintf(r->path, sizeof r->path, "%s", job.path);
				r->hash = job.hash;
				r->linear = job.linear;
				r->radius = job.radius;
				r->img = dec;
				__atomic_store_n(&g_pf.ready_tail, g_pf.ready_tail + 1u, __ATOMIC_RELEASE);
				dec.pixels = NULL;
				dec.alloc_base = NULL;
			}
			pf_unlock();
			free_decoded_img(&dec);
		}
	}
}

#ifdef __vita__
static int pf_thread_entry(SceSize args, void *argp)
{
	(void)args; (void)argp;
	pf_worker_loop();
	return 0;
}
#else
static void *pf_thread_entry(void *argp)
{
	(void)argp;
	pf_worker_loop();
	return NULL;
}
#endif

static void nn_img_prefetch_init(void)
{
	if (g_pf.inited) return;
	memset(&g_pf, 0, sizeof g_pf);
#ifdef __vita__
	if (sceKernelCreateLwMutex(&g_pf.mtx, "nn_pf_mtx", 0, 0, NULL) < 0) return;
	g_pf.sema = sceKernelCreateSema("nn_pf_sem", 0, 0, 64, NULL);
	if (g_pf.sema < 0) { sceKernelDeleteLwMutex(&g_pf.mtx); return; }
	/* Pin async image decoder to Core 1 (cpuAffinityMask = 1 << 17 = 0x20000), lower prio than main/audio */
	g_pf.thread = sceKernelCreateThread("nn_img_prefetch", pf_thread_entry, 0x72, 128u * 1024u, 0, 0x00020000, NULL);
	if (g_pf.thread < 0) {
		sceKernelDeleteSema(g_pf.sema);
		sceKernelDeleteLwMutex(&g_pf.mtx);
		return;
	}
	g_pf.inited = 1;
	sceKernelStartThread(g_pf.thread, 0, NULL);
#else
	pthread_mutex_init(&g_pf.mtx, NULL);
	pthread_cond_init(&g_pf.cv, NULL);
	g_pf.inited = 1;
	if (pthread_create(&g_pf.thread, NULL, pf_thread_entry, NULL) != 0) {
		g_pf.inited = 0;
		pthread_cond_destroy(&g_pf.cv);
		pthread_mutex_destroy(&g_pf.mtx);
	}
#endif
}

static void nn_img_prefetch_shutdown(void)
{
	if (!g_pf.inited) return;
	pf_lock();
	g_pf.stop = 1;
#ifdef __vita__
	pf_unlock();
	sceKernelSignalSema(g_pf.sema, 1);
	sceKernelWaitThreadEnd(g_pf.thread, NULL, NULL);
	sceKernelDeleteThread(g_pf.thread);
	sceKernelDeleteSema(g_pf.sema);
	while (g_pf.ready_head != g_pf.ready_tail) {
		free_decoded_img(&g_pf.ready[g_pf.ready_head & (NN_PREFETCH_READY_CAP - 1u)].img);
		g_pf.ready_head++;
	}
	/* Flush any pending Core 1 async VFS writes & QBC bundle before shutdown so saves are NEVER lost! */
	while (g_pf.wreq_head != g_pf.wreq_tail) {
		async_wr_req_t *w = &g_pf.wreq[g_pf.wreq_head & (NN_ASYNC_WR_CAP - 1u)];
		if (w->buf) { nn_vfs_write(w->rel, w->buf, w->len); free(w->buf); w->buf = NULL; }
		g_pf.wreq_head++;
	}
	if (g_pf.qbc_flush_buf) {
		nn_write_file(g_pf.qbc_flush_path, g_pf.qbc_flush_buf, g_pf.qbc_flush_len);
		free(g_pf.qbc_flush_buf); g_pf.qbc_flush_buf = NULL; g_pf.qbc_flush_len = 0;
	}
	sceKernelDeleteLwMutex(&g_pf.mtx);
#else
	pthread_cond_signal(&g_pf.cv);
	pf_unlock();
	pthread_join(g_pf.thread, NULL);
	while (g_pf.ready_head != g_pf.ready_tail) {
		free_decoded_img(&g_pf.ready[g_pf.ready_head & (NN_PREFETCH_READY_CAP - 1u)].img);
		g_pf.ready_head++;
	}
	while (g_pf.wreq_head != g_pf.wreq_tail) {
		async_wr_req_t *w = &g_pf.wreq[g_pf.wreq_head & (NN_ASYNC_WR_CAP - 1u)];
		if (w->buf) { nn_vfs_write(w->rel, w->buf, w->len); free(w->buf); w->buf = NULL; }
		g_pf.wreq_head++;
	}
	if (g_pf.qbc_flush_buf) {
		nn_write_file(g_pf.qbc_flush_path, g_pf.qbc_flush_buf, g_pf.qbc_flush_len);
		free(g_pf.qbc_flush_buf); g_pf.qbc_flush_buf = NULL; g_pf.qbc_flush_len = 0;
	}
	pthread_cond_destroy(&g_pf.cv);
	pthread_mutex_destroy(&g_pf.mtx);
#endif
	g_pf.inited = 0;
}

static int nn_vfs_write_text_async_enqueue(const char *rel, const char *data, size_t len)
{
	if (!rel || !rel[0] || !data) return 0;
	if (!g_pf.inited) return nn_vfs_write(rel, data, len) == 0;
	uint8_t *copy = (uint8_t *)malloc(len > 0 ? len : 1u);
	if (!copy) return nn_vfs_write(rel, data, len) == 0;
	if (len > 0) memcpy(copy, data, len);

	pf_lock();
	/* Coalesce in-place if the same save path is already queued */
	int updated = 0;
	for (uint32_t i = g_pf.wreq_head; i != g_pf.wreq_tail; i++) {
		async_wr_req_t *w = &g_pf.wreq[i & (NN_ASYNC_WR_CAP - 1u)];
		if (w->buf && strcmp(w->rel, rel) == 0) {
			free(w->buf);
			w->buf = copy;
			w->len = len;
			updated = 1;
			break;
		}
	}
	int pushed = 0;
	if (!updated) {
		if ((g_pf.wreq_tail - g_pf.wreq_head) < NN_ASYNC_WR_CAP) {
			async_wr_req_t *w = &g_pf.wreq[g_pf.wreq_tail & (NN_ASYNC_WR_CAP - 1u)];
			snprintf(w->rel, sizeof w->rel, "%s", rel);
			w->buf = copy;
			w->len = len;
			g_pf.wreq_tail++;
			pushed = 1;
		} else {
			pf_unlock();
			int ok = nn_vfs_write(rel, copy, len) == 0;
			free(copy);
			return ok;
		}
	}
#ifdef __vita__
	pf_unlock();
	if (pushed) sceKernelSignalSema(g_pf.sema, 1);
#else
	if (pushed) pthread_cond_signal(&g_pf.cv);
	pf_unlock();
#endif
	return 1;
}

static void nn_img_prefetch_enqueue(const char *rel, int linear, int radius)
{
	if (!g_pf.inited || !rel || !rel[0]) return;
	if (radius < 0) radius = 0;
	if (radius > 32) radius = 32;
	uint64_t h = fnv1a_64(rel, strlen(rel)) ^ ((uint64_t)(uint32_t)radius * UINT64_C(1099511628211));
	if (find_img_lru_slot(rel, h, radius) >= 0) return;

	pf_lock();
	/* Dedup against pending requests & ready items */
	int dup = 0;
	for (uint32_t i = g_pf.req_head; i != g_pf.req_tail; i++) {
		if (g_pf.req[i & (NN_PREFETCH_REQ_CAP - 1u)].hash == h) { dup = 1; break; }
	}
	if (!dup) {
		for (uint32_t i = g_pf.ready_head; i != g_pf.ready_tail; i++) {
			if (g_pf.ready[i & (NN_PREFETCH_READY_CAP - 1u)].hash == h) { dup = 1; break; }
		}
	}
	int pushed = 0;
	if (!dup && (g_pf.req_tail - g_pf.req_head) < NN_PREFETCH_REQ_CAP) {
		prefetch_req_t *q = &g_pf.req[g_pf.req_tail & (NN_PREFETCH_REQ_CAP - 1u)];
		snprintf(q->path, sizeof q->path, "%s", rel);
		q->hash = h;
		q->linear = linear;
		q->radius = radius;
		g_pf.req_tail++;
		pushed = 1;
	}
#ifdef __vita__
	pf_unlock();
	if (pushed) sceKernelSignalSema(g_pf.sema, 1);
#else
	if (pushed) pthread_cond_signal(&g_pf.cv);
	pf_unlock();
#endif
}

static void nn_qbc_bundle_flush_async(void)
{
	if (!g_qbc_ram_dirty || g_is_test_mode) return;
	size_t blen = 0;
	uint8_t *buf = qbc_bundle_serialize(&blen);
	if (!buf || blen == 0) { free(buf); return; }
	g_qbc_ram_dirty = 0;
	char bpath[512];
	snprintf(bpath, sizeof bpath, "%s/bc/qbc_bundle_v2.bin", g_data_root);
	if (g_pf.inited) {
		pf_lock();
		free(g_pf.qbc_flush_buf);
		g_pf.qbc_flush_buf = buf;
		g_pf.qbc_flush_len = blen;
		snprintf(g_pf.qbc_flush_path, sizeof g_pf.qbc_flush_path, "%s", bpath);
#ifdef __vita__
		pf_unlock();
		sceKernelSignalSema(g_pf.sema, 1);
#else
		pthread_cond_signal(&g_pf.cv);
		pf_unlock();
#endif
	} else {
		nn_write_file(bpath, buf, blen);
		free(buf);
	}
}

static uint32_t g_img_async_ready_seq = 0;

static void nn_img_prefetch_drain_pre_scene(int max_uploads, double frame_t0, int allow_first_over)
{
	if (!g_pf.inited || !g_pk) return;
	/* Lock-free fast skip: 0 kernel mutex calls per frame when Core 1 ready queue is empty! */
	if (__atomic_load_n(&g_pf.ready_head, __ATOMIC_RELAXED) ==
	    __atomic_load_n(&g_pf.ready_tail, __ATOMIC_ACQUIRE)) {
		return;
	}
	for (int n = 0; n < max_uploads; n++) {
		if ((n > 0 || !allow_first_over) && (nn_now_ms() - frame_t0) >= 6.0) break;
		prefetch_ready_t item;
		int have = 0;
		pf_lock();
		if (g_pf.ready_head != g_pf.ready_tail) {
			item = g_pf.ready[g_pf.ready_head & (NN_PREFETCH_READY_CAP - 1u)];
			__atomic_store_n(&g_pf.ready_head, g_pf.ready_head + 1u, __ATOMIC_RELEASE);
			have = 1;
		}
		pf_unlock();
		if (!have) break;
		if (item.img.pixels) {
			if (commit_decoded_img_to_lru(item.path, item.hash, item.linear, item.radius, &item.img) >= 0) {
				g_img_async_ready_seq++;
			}
			free_decoded_img(&item.img);
		}
	}
}

static JSValue js_tex_ready_count(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t; (void)argc; (void)argv;
	return JS_NewUint32(ctx, g_img_async_ready_seq);
}

/* Non-blocking texture lookup:
 *   >= 0 : LRU hit or Core 1 ready hit (instant!)
 *   -1   : Asset does not exist in VFS (no decode queued)
 *   -2   : Asset exists & queued onto Core 1 async decoder (Core 0 stays 60 FPS!) */
static JSValue js_tex_try_load(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 1) return JS_NewInt32(ctx, -1);
	const char *rel = JS_ToCString(ctx, argv[0]);
	if (!rel) return JS_NewInt32(ctx, -1);
	int linear = 1, radius = 0;
	if (argc > 1) JS_ToInt32(ctx, &linear, argv[1]);
	if (argc > 2) JS_ToInt32(ctx, &radius, argv[2]);
	if (radius < 0) radius = 0;
	if (radius > 32) radius = 32;
	size_t rlen = strlen(rel);
	uint64_t h = fnv1a_64(rel, rlen) ^ ((uint64_t)(uint32_t)radius * UINT64_C(1099511628211));

	/* 1. O(1) hash probe for LRU cache hit */
	int hit = find_img_lru_slot(rel, h, radius);
	if (hit >= 0) {
		g_img_lru[hit].last_use = ++g_img_lru_clock;
		JS_FreeCString(ctx, rel);
		return JS_NewInt32(ctx, g_img_lru[hit].pk_id);
	}

	/* 2. Steal immediately if Core 1 already finished decoding this path! */
	if (g_pf.inited &&
	    __atomic_load_n(&g_pf.ready_head, __ATOMIC_RELAXED) !=
	    __atomic_load_n(&g_pf.ready_tail, __ATOMIC_ACQUIRE)) {
		decoded_img_t stolen;
		memset(&stolen, 0, sizeof stolen);
		pf_lock();
		for (uint32_t i = g_pf.ready_head; i != g_pf.ready_tail; i++) {
			prefetch_ready_t *r = &g_pf.ready[i & (NN_PREFETCH_READY_CAP - 1u)];
			if (r->img.pixels && r->hash == h && r->radius == radius && !strcmp(r->path, rel)) {
				stolen = r->img;
				r->img.pixels = NULL;
				break;
			}
		}
		pf_unlock();
		if (stolen.pixels) {
			int32_t pk_id = commit_decoded_img_to_lru(rel, h, linear, radius, &stolen);
			if (pk_id >= 0) g_img_async_ready_seq++;
			free_decoded_img(&stolen);
			JS_FreeCString(ctx, rel);
			return JS_NewInt32(ctx, pk_id);
		}
	}

	/* 3. Fast O(1) VFS existence check (including pre-baked .gxt sibling!) */
	int exists = 0;
	if (radius == 0) {
		char gxt_path[280];
		if (build_gxt_sibling_path(rel, gxt_path, sizeof gxt_path) && nn_vfs_stat(gxt_path) == 1) {
			exists = 1;
		}
	}
	if (!exists && nn_vfs_stat(rel) == 1) exists = 1;
	if (!exists) {
		JS_FreeCString(ctx, rel);
		return JS_NewInt32(ctx, -1);
	}

	/* 4. Enqueue onto Core 1 async decoder and return -2 (pending) without blocking Core 0! */
	if (g_pf.inited) {
		nn_img_prefetch_enqueue(rel, linear, radius);
		JS_FreeCString(ctx, rel);
		return JS_NewInt32(ctx, -2);
	}
	/* Fallback if prefetch thread failed to init: synchronous decode */
	decoded_img_t dec;
	if (decode_image_from_vfs(rel, radius, &dec) != 0) {
		JS_FreeCString(ctx, rel);
		return JS_NewInt32(ctx, -1);
	}
	int32_t pk_id = commit_decoded_img_to_lru(rel, h, linear, radius, &dec);
	free_decoded_img(&dec);
	JS_FreeCString(ctx, rel);
	return JS_NewInt32(ctx, pk_id);
}

static JSValue js_tex_prefetch(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 1) return JS_UNDEFINED;
	const char *rel = JS_ToCString(ctx, argv[0]);
	if (!rel) return JS_UNDEFINED;
	int linear = 1, radius = 0;
	if (argc > 1) JS_ToInt32(ctx, &linear, argv[1]);
	if (argc > 2) JS_ToInt32(ctx, &radius, argv[2]);
	nn_img_prefetch_enqueue(rel, linear, radius);
	JS_FreeCString(ctx, rel);
	return JS_UNDEFINED;
}

static JSValue js_tex_load(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 1) return JS_NewInt32(ctx, -1);
	const char *rel = JS_ToCString(ctx, argv[0]);
	if (!rel) return JS_NewInt32(ctx, -1);
	int linear = 1;
	int radius = 0;
	if (argc > 1) JS_ToInt32(ctx, &linear, argv[1]);
	if (argc > 2) JS_ToInt32(ctx, &radius, argv[2]);
	if (radius < 0) radius = 0;
	if (radius > 32) radius = 32;
	size_t rlen = strlen(rel);
	uint64_t h = fnv1a_64(rel, rlen) ^ ((uint64_t)(uint32_t)radius * UINT64_C(1099511628211));

	/* 1. O(1) hash probe for LRU cache hit */
	int hit = find_img_lru_slot(rel, h, radius);
	if (hit >= 0) {
		g_img_lru[hit].last_use = ++g_img_lru_clock;
		JS_FreeCString(ctx, rel);
		return JS_NewInt32(ctx, g_img_lru[hit].pk_id);
	}

	/* 2. Check if Core 1 prefetcher already decoded this texture! */
	if (g_pf.inited) {
		decoded_img_t stolen;
		memset(&stolen, 0, sizeof stolen);
		pf_lock();
		for (uint32_t i = g_pf.ready_head; i != g_pf.ready_tail; i++) {
			prefetch_ready_t *r = &g_pf.ready[i & (NN_PREFETCH_READY_CAP - 1u)];
			if (r->img.pixels && r->hash == h && r->radius == radius && !strcmp(r->path, rel)) {
				stolen = r->img;
				r->img.pixels = NULL;
				break;
			}
		}
		pf_unlock();
		if (stolen.pixels) {
			int32_t pk_id = commit_decoded_img_to_lru(rel, h, linear, radius, &stolen);
			free_decoded_img(&stolen);
			JS_FreeCString(ctx, rel);
			return JS_NewInt32(ctx, pk_id);
		}
	}

	/* 3. Cache miss: zero-decode .gxt fast path or stb_image decode from Overlay VFS */
	decoded_img_t dec;
	if (decode_image_from_vfs(rel, radius, &dec) != 0) {
		JS_FreeCString(ctx, rel);
		return JS_NewInt32(ctx, -1);
	}
	int32_t pk_id = commit_decoded_img_to_lru(rel, h, linear, radius, &dec);
	free_decoded_img(&dec);
	JS_FreeCString(ctx, rel);
	return JS_NewInt32(ctx, pk_id);
}

/* Load the 2048x1344 Shousha/Ten-Year master UI sprite atlas once and keep it pinned across hot reloads. */
static int ensure_ui_atlas_loaded(void)
{
	if (g_ui_atlas_nnr > 0) return 0;
	decoded_img_t dec;
	if (decode_image_from_vfs("assets/ui_atlas.png", 0, &dec) != 0) return -1;
	g_ui_atlas_nnr = dec.is_bc3
		? nnr_texture_create_bc3_swizzled(dec.pixels, dec.pot_w, dec.pot_h, 1)
		: nnr_texture_create(dec.pixels, dec.orig_w, dec.orig_h, 1);
	free_decoded_img(&dec);
	if (g_ui_atlas_nnr <= 0) return -1;
	/* Note: atlas UV divisor is pot_w x pot_h so ae->x / g_ui_atlas_w maps 1:1 into POT BC3! */
	g_ui_atlas_w = dec.pot_w;
	g_ui_atlas_h = dec.pot_h;
	nn_log("atlas: pinned assets/ui_atlas (%dx%d %s, %d sprites)",
	       dec.orig_w, dec.orig_h, dec.is_bc3 ? "GXM-BC3" : "RGBA8", NN_UI_ATLAS_COUNT);
	return 0;
}

static inline uint32_t nn_argb(int r, int g, int b, int a)
{
	return ((uint32_t)(a & 0xff) << 24) | ((uint32_t)(r & 0xff) << 16) |
	       ((uint32_t)(g & 0xff) << 8) | (uint32_t)(b & 0xff);
}

static void boot_draw_rect_outline(float x, float y, float w, float h, float t, uint32_t argb)
{
	nnr_rect(x, y, w, t, argb);
	nnr_rect(x, y + h - t, w, t, argb);
	nnr_rect(x, y + t, t, h - 2.0f * t, argb);
	nnr_rect(x + w - t, y + t, t, h - 2.0f * t, argb);
}

static void boot_draw_grad_v(float x, float y, float w, float h, uint32_t top_c, uint32_t bot_c)
{
	nnr_gradient_rect(x, y, w, h, top_c, top_c, bot_c, bot_c);
}

static void boot_draw_grad_h(float x, float y, float w, float h, uint32_t left_c, uint32_t right_c)
{
	nnr_gradient_rect(x, y, w, h, left_c, right_c, left_c, right_c);
}

static uint32_t boot_scale_a(uint32_t argb, float k)
{
	if (k >= 0.999f) return argb;
	if (k <= 0.0f) return argb & 0x00ffffffu;
	uint32_t a = (uint32_t)((float)((argb >> 24) & 0xffu) * k + 0.5f);
	if (a > 255u) a = 255u;
	return (a << 24) | (argb & 0x00ffffffu);
}

static void ensure_boot_bg_loaded(void)
{
	if (g_boot_bg_nnr > 0) return;
	/* Load sce_sys/pic0.png FIRST (exact bit-for-bit match to Vita OS / Vita3K static splash -> ZERO jitter!) */
	static const char *const cands[] = {
		"sce_sys/pic0.png",
		"image/background/zhanhuo_bg.jpg",
		"image/background/noname_bg.jpg",
		"image/background/ol_bg.jpg"
	};
	for (size_t i = 0; i < sizeof(cands) / sizeof(cands[0]); i++) {
		size_t n = 0;
		uint8_t *file = (uint8_t *)nn_vfs_read(cands[i], &n, 0);
		if (!file) continue;
		int w = 0, h = 0, comp = 0;
		uint8_t *px = stbi_load_from_memory(file, (int)n, &w, &h, &comp, 4);
		free(file);
		if (!px) continue;
		g_boot_bg_nnr = nnr_texture_create(px, w, h, 1);
		stbi_image_free(px);
		if (g_boot_bg_nnr > 0) {
			g_boot_bg_is_pic0 = (i == 0);
			return;
		}
	}
}

static void free_boot_bg(void)
{
	if (g_boot_bg_nnr > 0) {
		nnr_wait_for_gpu();
		nnr_texture_destroy(g_boot_bg_nnr);
		g_boot_bg_nnr = 0;
	}
	g_boot_bg_is_pic0 = 0;
}

/* Zero-jitter 1:1 hardware-accelerated boot splash:
 * Renders the EXACT sce_sys/pic0.png backdrop (0px shift, zero redundant title/frame/clutter!)
 * and smoothly fades in ONLY the slim antique molten-gold progress bar along the lower dark water. */
static void render_boot_splash_frame(float progress, const char *stage_text, double now_ms)
{
	if (nnr_is_background_paused()) return;
	if (progress < 0.0f) progress = 0.0f;
	if (progress > 1.0f) progress = 1.0f;

	/* Strictly pre-scene GPU upload (vital for Vita GXM / vita2d!) */
	ensure_boot_bg_loaded();

	int show_bar = (progress > 0.001f || (stage_text && stage_text[0]));
	const char *stxt = (stage_text && stage_text[0]) ? stage_text : "正在加载资源...";
	char pct[16];
	int pct_i = (int)(progress * 100.0f + 0.5f);
	if (pct_i > 100) pct_i = 100;
	snprintf(pct, sizeof pct, "%d%%", pct_i);

	if (show_bar) {
		nn_font_prepare_run(stxt, strlen(stxt), NN_FONT_BODY_14S, 0.0f);
		nn_font_prepare_run(pct,  strlen(pct),  NN_FONT_BODY_14S, 0.0f);
	}
	if (!g_boot_bg_is_pic0) {
		const char *fb_title = "无名杀";
		nn_font_prepare_run(fb_title, strlen(fb_title), NN_FONT_BOOT_34S, 0.0f);
	}

	nnr_begin_frame(nn_argb(10, 8, 6, 255));

	/* 1. Exact 1:1 full-bleed sce_sys/pic0.png backdrop (0px shift from Vita OS / Vita3K handoff!) */
	if (g_boot_bg_nnr > 0) {
		nnr_quad(g_boot_bg_nnr, 0.0f, 0.0f, (float)NN_SCREEN_W, (float)NN_SCREEN_H,
		         0.0f, 0.0f, 1.0f, 1.0f, 0xffffffffu);
	} else {
		boot_draw_grad_v(0.0f, 0.0f, (float)NN_SCREEN_W, (float)NN_SCREEN_H,
		                 nn_argb(32, 22, 16, 255), nn_argb(12, 9, 7, 255));
	}

	/* Fallback frame & title ONLY if sce_sys/pic0.png was unavailable */
	if (!g_boot_bg_is_pic0) {
		boot_draw_grad_v(0.0f, 320.0f, (float)NN_SCREEN_W, 224.0f, nn_argb(10, 7, 5, 0), nn_argb(10, 7, 5, 196));
		float cx = (float)NN_SCREEN_W * 0.5f;
		const char *fb_title = "无名杀";
		nn_font_draw_run(fb_title, strlen(fb_title), NN_FONT_BOOT_34S, 1,
		                 cx - 160.0f + 1.0f, 134.0f, 320.0f, 0.0f, nn_argb(148, 52, 14, 220));
		nn_font_draw_run(fb_title, strlen(fb_title), NN_FONT_BOOT_34S, 1,
		                 cx - 160.0f, 132.0f, 320.0f, 0.0f, nn_argb(255, 246, 204, 255));
	}

	/* 2. Minimalist Antique Bronze & Molten-Gold Progress Bar (smoothly fades in, zero clutter!) */
	if (show_bar) {
		float bar_a = 1.0f;
		if (now_ms >= 0.0 && now_ms < 220.0) {
			bar_a = 0.25f + 0.75f * (float)(now_ms / 220.0);
		}
		float bx = 200.0f, by = 456.0f, bw = 560.0f, bh = 10.0f;
		nn_font_draw_run(stxt, strlen(stxt), NN_FONT_BODY_14S, 0, bx + 2.0f, by - 24.0f, 440.0f, 0.0f,
		                 boot_scale_a(nn_argb(246, 238, 218, 242), bar_a));
		nn_font_draw_run(pct,  strlen(pct),  NN_FONT_BODY_14S, 2, bx + bw - 92.0f, by - 24.0f, 90.0f, 0.0f,
		                 boot_scale_a(nn_argb(255, 228, 138, 250), bar_a));

		nnr_rect(bx - 6.0f, by - 4.0f, bw + 12.0f, bh + 8.0f, boot_scale_a(nn_argb(6, 4, 2, 132), bar_a));
		float mid_y = by + bh * 0.5f;
		uint32_t fin_rim = boot_scale_a(nn_argb(232, 192, 102, 228), bar_a);
		uint32_t fin_in  = boot_scale_a(nn_argb(255, 244, 196, 240), bar_a);
		nnr_rect(bx - 11.0f, mid_y - 1.0f, 8.0f, 2.0f, fin_rim);
		nnr_rect(bx - 8.0f,  mid_y - 3.5f, 3.0f, 7.0f, fin_rim);
		nnr_rect(bx - 7.5f,  mid_y - 1.5f, 2.0f, 3.0f, fin_in);
		nnr_rect(bx + bw + 3.0f, mid_y - 1.0f, 8.0f, 2.0f, fin_rim);
		nnr_rect(bx + bw + 5.0f, mid_y - 3.5f, 3.0f, 7.0f, fin_rim);
		nnr_rect(bx + bw + 5.5f, mid_y - 1.5f, 2.0f, 3.0f, fin_in);

		boot_draw_grad_v(bx - 2.0f, by - 2.0f, bw + 4.0f, bh + 4.0f,
		                 boot_scale_a(nn_argb(56, 38, 20, 236), bar_a),
		                 boot_scale_a(nn_argb(22, 15, 9, 242), bar_a));
		boot_draw_rect_outline(bx - 2.0f, by - 2.0f, bw + 4.0f, bh + 4.0f, 1.0f,
		                       boot_scale_a(nn_argb(226, 184, 98, 218), bar_a));
		boot_draw_grad_v(bx, by, bw, bh,
		                 boot_scale_a(nn_argb(12, 9, 6, 244), bar_a),
		                 boot_scale_a(nn_argb(28, 20, 13, 244), bar_a));

		float max_fw = bw - 2.0f;
		float fw0 = max_fw * progress;
		if (fw0 >= 2.0f) {
			float fx0 = bx + 1.0f, fy0 = by + 1.0f, fh0 = bh - 2.0f;
			float split = floorf(fw0 * 0.65f);
			if (split >= 1.0f) {
				boot_draw_grad_h(fx0, fy0, split, fh0,
				                 boot_scale_a(nn_argb(182, 108, 22, 255), bar_a),
				                 boot_scale_a(nn_argb(238, 178, 52, 255), bar_a));
			}
			if (fw0 - split >= 1.0f) {
				boot_draw_grad_h(fx0 + split, fy0, fw0 - split, fh0,
				                 boot_scale_a(nn_argb(238, 178, 52, 255), bar_a),
				                 boot_scale_a(nn_argb(255, 228, 126, 255), bar_a));
			}
			boot_draw_grad_v(fx0, fy0, fw0, fh0 * 0.48f,
			                 boot_scale_a(nn_argb(255, 252, 228, 118), bar_a),
			                 boot_scale_a(nn_argb(255, 252, 228, 0), bar_a));
			float glow_w = fw0 < 14.0f ? fw0 : 14.0f;
			boot_draw_grad_h(fx0 + fw0 - glow_w, fy0, glow_w, fh0,
			                 boot_scale_a(nn_argb(255, 248, 206, 0), bar_a),
			                 boot_scale_a(nn_argb(255, 248, 206, 120), bar_a));
			float sweep = (float)fmod((now_ms < 0.0 ? 0.0 : now_ms) * 0.00050, 1.40) - 0.20f;
			float sw = 88.0f;
			float sx = fx0 + sweep * fw0 - sw * 0.5f;
			float cx0 = floorf(sx < fx0 ? fx0 : sx);
			float cx1 = floorf((sx + sw) > (fx0 + fw0) ? (fx0 + fw0) : (sx + sw));
			if (cx1 > cx0 + 4.0f) {
				float mid = floorf((cx0 + cx1) * 0.5f);
				boot_draw_grad_h(cx0, fy0, mid - cx0, fh0,
				                 boot_scale_a(nn_argb(255, 252, 232, 0), bar_a),
				                 boot_scale_a(nn_argb(255, 252, 232, 72), bar_a));
				boot_draw_grad_h(mid, fy0, cx1 - mid, fh0,
				                 boot_scale_a(nn_argb(255, 252, 232, 72), bar_a),
				                 boot_scale_a(nn_argb(255, 252, 232, 0), bar_a));
			}
		}
	}

	nnr_end_frame();
	nn_platform_swap(&g_plat);
	if (show_bar) nn_font_begin_frame();
}

static void boot_splash_step(float prog, const char *stage_text, int force)
{
	if (!g_boot_splash_enabled) return;
	if (prog < g_boot_last_prog) prog = g_boot_last_prog;
	if (prog > 1.0f) prog = 1.0f;
	double now = nn_now_ms();
	if (stage_text && stage_text[0]) snprintf(g_boot_stage, sizeof g_boot_stage, "%s", stage_text);
	if (!force && (now - g_boot_last_draw_ms) < 36.0) return;
	g_boot_last_prog = prog;
	g_boot_last_draw_ms = now;
	nn_platform_power_tick();
	render_boot_splash_frame(prog, g_boot_stage, now - g_boot_start_ms);
}

/* Direct C property check (0 JS_Eval overhead per boot frame!):
 * 0 = loading modules, 1 = initializing mode/packs, 2 = table/lobby ready */
static int check_js_boot_stage(JSContext *ctx)
{
	if (!ctx) return 0;
	int rc = 0;
	JSValue global = JS_GetGlobalObject(ctx);
	JSValue ready = JS_GetPropertyStr(ctx, global, "__nnBootReady");
	int ready_b = JS_ToBool(ctx, ready);
	JS_FreeValue(ctx, ready);
	if (ready_b > 0) {
		JS_FreeValue(ctx, global);
		return 2;
	}
	JSValue nn = JS_GetPropertyStr(ctx, global, "__noname");
	if (JS_IsObject(nn)) {
		JSValue game = JS_GetPropertyStr(ctx, nn, "game");
		JSValue ui = JS_GetPropertyStr(ctx, nn, "ui");
		if (JS_IsObject(game) && JS_IsObject(ui)) {
			rc = 1;
			JSValue players = JS_GetPropertyStr(ctx, game, "players");
			if (JS_IsArray(players)) {
				JSValue len_v = JS_GetPropertyStr(ctx, players, "length");
				int32_t plen = 0;
				if (JS_ToInt32(ctx, &plen, len_v) == 0 && plen > 0) rc = 2;
				JS_FreeValue(ctx, len_v);
			}
			JS_FreeValue(ctx, players);
			if (rc < 2) {
				JSValue dlg = JS_GetPropertyStr(ctx, ui, "dialog");
				JSValue ipn = JS_GetPropertyStr(ctx, ui, "ipnode");
				JSValue ipt = JS_GetPropertyStr(ctx, ui, "iptext");
				JSValue cw = JS_GetPropertyStr(ctx, ui, "chesswidth");
				JSValue ch = JS_GetPropertyStr(ctx, ui, "chessheight");
				int32_t cwi = 0, chi = 0;
				JS_ToInt32(ctx, &cwi, cw);
				JS_ToInt32(ctx, &chi, ch);
				if (JS_ToBool(ctx, dlg) > 0 || JS_ToBool(ctx, ipn) > 0 || JS_ToBool(ctx, ipt) > 0 || (cwi > 0 && chi > 0)) rc = 2;
				JS_FreeValue(ctx, dlg);
				JS_FreeValue(ctx, ipn);
				JS_FreeValue(ctx, ipt);
				JS_FreeValue(ctx, cw);
				JS_FreeValue(ctx, ch);
			}
		}
		JS_FreeValue(ctx, game);
		JS_FreeValue(ctx, ui);
	}
	JS_FreeValue(ctx, nn);
	JS_FreeValue(ctx, global);
	return rc;
}

static JSValue js_atlas_get(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 1) return JS_NewInt32(ctx, -1);
	if (ensure_ui_atlas_loaded() < 0) return JS_NewInt32(ctx, -1);
	const char *key = JS_ToCString(ctx, argv[0]);
	if (!key) return JS_NewInt32(ctx, -1);
	int lo = 0, hi = NN_UI_ATLAS_COUNT - 1, found = -1;
	while (lo <= hi) {
		int mid = (lo + hi) >> 1;
		int cmp = strcmp(NN_UI_ATLAS_ENTRIES[mid].key, key);
		if (cmp == 0) { found = mid; break; }
		if (cmp < 0) lo = mid + 1; else hi = mid - 1;
	}
	JS_FreeCString(ctx, key);
	if (found < 0) return JS_NewInt32(ctx, -1);
	if (g_ui_atlas_pk[found] >= 0) return JS_NewInt32(ctx, g_ui_atlas_pk[found]);
	const nn_ui_atlas_entry_t *ae = &NN_UI_ATLAS_ENTRIES[found];
	float inv_w = 1.0f / (float)g_ui_atlas_w;
	float inv_h = 1.0f / (float)g_ui_atlas_h;
	float u0 = (float)ae->x * inv_w;
	float v0 = (float)ae->y * inv_h;
	float u1 = (float)(ae->x + ae->w) * inv_w;
	float v1 = (float)(ae->y + ae->h) * inv_h;
	int32_t pk_id = nnpk_register_external_texture(g_pk, ae->w, ae->h, 1);
	if (pk_id < 0) return JS_NewInt32(ctx, -1);
	nn_tex_entry_t *ae_ent = register_tex_map_ex(pk_id, g_ui_atlas_nnr, ae->w, ae->h, u0, v0, u1, v1, 0, -1);
	if (!ae_ent) {
		nnpk_free_texture(g_pk, pk_id);
		return JS_NewInt32(ctx, -1);
	}
	apply_atlas_slice_rule(ae_ent, ae->key);
	g_ui_atlas_pk[found] = pk_id;
	return JS_NewInt32(ctx, pk_id);
}

static JSValue js_tex_clone_uv(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 1) return JS_NewInt32(ctx, -1);
	int32_t src_pk = -1;
	double u0 = 0.0, v0 = 0.0, u1 = 1.0, v1 = 1.0;
	JS_ToInt32(ctx, &src_pk, argv[0]);
	if (argc > 1) JS_ToFloat64(ctx, &u0, argv[1]);
	if (argc > 2) JS_ToFloat64(ctx, &v0, argv[2]);
	if (argc > 3) JS_ToFloat64(ctx, &u1, argv[3]);
	if (argc > 4) JS_ToFloat64(ctx, &v1, argv[4]);
	nn_tex_entry_t *src = find_tex_entry(src_pk);
	if (!src || src->nnr_id <= 0) return JS_NewInt32(ctx, -1);
	float bu1 = src->base_u1 > 0.0f ? src->base_u1 : 1.0f;
	float bv1 = src->base_v1 > 0.0f ? src->base_v1 : 1.0f;
	int32_t pk_id = nnpk_register_external_texture(g_pk, (uint32_t)src->w, (uint32_t)src->h, 1);
	nn_tex_entry_t *e = (pk_id >= 0)
		? register_tex_map_ex(pk_id, src->nnr_id, src->w, src->h,
		                      (float)u0 * bu1, (float)v0 * bv1, (float)u1 * bu1, (float)v1 * bv1, 0, src->lru_slot)
		: NULL;
	if (!e) {
		if (pk_id >= 0) nnpk_free_texture(g_pk, pk_id);
		return JS_NewInt32(ctx, -1);
	}
	e->base_u1 = bu1;
	e->base_v1 = bv1;
	return JS_NewInt32(ctx, pk_id);
}

static JSValue js_tex_set_uv(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 5) return JS_UNDEFINED;
	int32_t pk = -1;
	double u0 = 0.0, v0 = 0.0, u1 = 1.0, v1 = 1.0;
	JS_ToInt32(ctx, &pk, argv[0]);
	JS_ToFloat64(ctx, &u0, argv[1]);
	JS_ToFloat64(ctx, &v0, argv[2]);
	JS_ToFloat64(ctx, &u1, argv[3]);
	JS_ToFloat64(ctx, &v1, argv[4]);
	nn_tex_entry_t *e = find_tex_entry(pk);
	if (e) {
		float bu1 = e->base_u1 > 0.0f ? e->base_u1 : 1.0f;
		float bv1 = e->base_v1 > 0.0f ? e->base_v1 : 1.0f;
		e->u0 = (float)u0 * bu1; e->v0 = (float)v0 * bv1;
		e->u1 = (float)u1 * bu1; e->v1 = (float)v1 * bv1;
		e->blend_alpha = 0;
	}
	return JS_UNDEFINED;
}

static JSValue js_tex_set_uv_blend(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 10) return JS_UNDEFINED;
	int32_t pk = -1, alpha = 0;
	double u0 = 0.0, v0 = 0.0, u1 = 1.0, v1 = 1.0;
	double u0b = 0.0, v0b = 0.0, u1b = 1.0, v1b = 1.0;
	JS_ToInt32(ctx, &pk, argv[0]);
	JS_ToFloat64(ctx, &u0, argv[1]);
	JS_ToFloat64(ctx, &v0, argv[2]);
	JS_ToFloat64(ctx, &u1, argv[3]);
	JS_ToFloat64(ctx, &v1, argv[4]);
	JS_ToFloat64(ctx, &u0b, argv[5]);
	JS_ToFloat64(ctx, &v0b, argv[6]);
	JS_ToFloat64(ctx, &u1b, argv[7]);
	JS_ToFloat64(ctx, &v1b, argv[8]);
	JS_ToInt32(ctx, &alpha, argv[9]);
	if (alpha < 0) alpha = 0;
	else if (alpha > 255) alpha = 255;
	nn_tex_entry_t *e = find_tex_entry(pk);
	if (e) {
		float bu1 = e->base_u1 > 0.0f ? e->base_u1 : 1.0f;
		float bv1 = e->base_v1 > 0.0f ? e->base_v1 : 1.0f;
		e->u0 = (float)u0 * bu1; e->v0 = (float)v0 * bv1;
		e->u1 = (float)u1 * bu1; e->v1 = (float)v1 * bv1;
		e->u0_b = (float)u0b * bu1; e->v0_b = (float)v0b * bv1;
		e->u1_b = (float)u1b * bu1; e->v1_b = (float)v1b * bv1;
		e->blend_alpha = (uint8_t)alpha;
	}
	return JS_UNDEFINED;
}

static JSValue js_is_test(JSContext *ctx, JSValueConst t, int c, JSValueConst *a)
{ (void)t; (void)c; (void)a; return JS_NewInt32(ctx, g_is_test_mode); }

static JSValue js_vfs_read_text(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 1) return JS_NULL;
	const char *p = JS_ToCString(ctx, argv[0]);
	if (!p) return JS_NULL;
	size_t n = 0;
	char *d = (char *)nn_vfs_read(p, &n, 1);
	JS_FreeCString(ctx, p);
	if (!d) return JS_NULL;
	JSValue s = JS_NewStringLen(ctx, d, n);
	free(d);
	return s;
}

static JSValue js_vfs_exists(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 1) return JS_FALSE;
	const char *p = JS_ToCString(ctx, argv[0]);
	if (!p) return JS_FALSE;
	int ex = nn_vfs_exists(p);
	if (!ex) {
		char gxt[280];
		if (build_gxt_sibling_path(p, gxt, sizeof gxt)) ex = nn_vfs_exists(gxt);
	}
	JS_FreeCString(ctx, p);
	return JS_NewBool(ctx, ex != 0);
}

static JSValue js_vfs_stat(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 1) return JS_NewInt32(ctx, 0);
	const char *p = JS_ToCString(ctx, argv[0]);
	if (!p) return JS_NewInt32(ctx, 0);
	int st = nn_vfs_stat(p);
	if (st == 0) {
		char gxt[280];
		if (build_gxt_sibling_path(p, gxt, sizeof gxt)) st = nn_vfs_stat(gxt);
	}
	JS_FreeCString(ctx, p);
	return JS_NewInt32(ctx, st);
}

static JSValue js_vfs_read_bytes(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 1) return JS_NULL;
	const char *p = JS_ToCString(ctx, argv[0]);
	if (!p) return JS_NULL;
	size_t n = 0;
	uint8_t *d = (uint8_t *)nn_vfs_read(p, &n, 0);
	JS_FreeCString(ctx, p);
	if (!d) return JS_NULL;
	JSValue ab = JS_NewArrayBufferCopy(ctx, d, n);
	free(d);
	return ab;
}

static JSValue js_vfs_write_bytes(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 2) return JS_FALSE;
	const char *p = JS_ToCString(ctx, argv[0]);
	if (!p) return JS_FALSE;
	size_t sz = 0;
	const uint8_t *buf = NULL;
	JSValue owned_ab = JS_UNDEFINED;
	int matched = 0;
	if (JS_IsArrayBuffer(argv[1])) {
		buf = JS_GetArrayBuffer(ctx, &sz, argv[1]);
		if (buf || sz == 0) matched = 1;
		else JS_FreeValue(ctx, JS_GetException(ctx));
	} else if (JS_IsObject(argv[1])) {
		size_t byte_off = 0, byte_len = 0, bpe = 0;
		owned_ab = JS_GetTypedArrayBuffer(ctx, argv[1], &byte_off, &byte_len, &bpe);
		if (!JS_IsException(owned_ab)) {
			size_t ab_sz = 0;
			uint8_t *ab = JS_GetArrayBuffer(ctx, &ab_sz, owned_ab);
			if (ab && byte_off <= ab_sz && byte_len <= ab_sz - byte_off) {
				buf = ab + byte_off;
				sz = byte_len;
				matched = 1;
			} else if (byte_len == 0 && byte_off == 0) {
				buf = NULL;
				sz = 0;
				matched = 1;
			} else {
				JS_FreeValue(ctx, JS_GetException(ctx));
			}
		} else {
			JS_FreeValue(ctx, JS_GetException(ctx));
			owned_ab = JS_UNDEFINED;
		}
	}
	int ok = 0;
	if (matched) {
		ok = nn_vfs_write(p, (buf && sz > 0) ? (const void *)buf : (const void *)"", sz) == 0;
	}
	JS_FreeValue(ctx, owned_ab);
	JS_FreeCString(ctx, p);
	return JS_NewBool(ctx, ok);
}

static JSValue js_vfs_write_text_async(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 2) return JS_FALSE;
	const char *p = JS_ToCString(ctx, argv[0]);
	if (!p) return JS_FALSE;
	size_t slen = 0;
	const char *s = JS_ToCStringLen(ctx, &slen, argv[1]);
	int ok = 0;
	if (s) {
		ok = nn_vfs_write_text_async_enqueue(p, s, slen);
		JS_FreeCString(ctx, s);
	}
	JS_FreeCString(ctx, p);
	return JS_NewBool(ctx, ok);
}

static JSValue js_vfs_write_text(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 2) return JS_FALSE;
	const char *p = JS_ToCString(ctx, argv[0]);
	if (!p) return JS_FALSE;
	size_t slen = 0;
	const char *s = JS_ToCStringLen(ctx, &slen, argv[1]);
	int ok = 0;
	if (s) {
		ok = nn_vfs_write(p, s, slen) == 0;
		JS_FreeCString(ctx, s);
	}
	JS_FreeCString(ctx, p);
	return JS_NewBool(ctx, ok);
}

static JSValue js_vfs_mkdir(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 1) return JS_FALSE;
	const char *p = JS_ToCString(ctx, argv[0]);
	if (!p) return JS_FALSE;
	int ok = nn_vfs_mkdir(p) == 0;
	JS_FreeCString(ctx, p);
	return JS_NewBool(ctx, ok);
}

static JSValue js_vfs_remove(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 1) return JS_FALSE;
	const char *p = JS_ToCString(ctx, argv[0]);
	if (!p) return JS_FALSE;
	int ok = nn_vfs_remove(p) == 0;
	JS_FreeCString(ctx, p);
	return JS_NewBool(ctx, ok);
}

typedef struct { JSContext *ctx; JSValue arr; uint32_t idx; } vfs_list_js_t;
static int visit_vfs_js(const char *name, int is_dir, void *opaque)
{
	vfs_list_js_t *v = (vfs_list_js_t *)opaque;
	JSValue o = JS_NewObject(v->ctx);
	JS_SetPropertyStr(v->ctx, o, "name", JS_NewString(v->ctx, name));
	JS_SetPropertyStr(v->ctx, o, "type", JS_NewString(v->ctx, is_dir ? "directory" : "file"));
	JS_SetPropertyUint32(v->ctx, v->arr, v->idx++, o);
	return 0;
}

static JSValue js_vfs_list(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	const char *p = (argc > 0) ? JS_ToCString(ctx, argv[0]) : NULL;
	vfs_list_js_t v = { ctx, JS_NewArray(ctx), 0 };
	nn_vfs_list(p ? p : "", visit_vfs_js, &v);
	if (p) JS_FreeCString(ctx, p);
	return v.arr;
}

static JSValue js_eval_vfs_script(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 1) return JS_FALSE;
	const char *raw = JS_ToCString(ctx, argv[0]);
	if (!raw) return JS_FALSE;
	char rel[512];
	strip_url_prefix(raw, rel, sizeof rel);
	JS_FreeCString(ctx, raw);
	char norm[512];
	collapse_posix_path(rel, norm, sizeof norm);
	uint64_t h = fnv1a_64(norm, strlen(norm));
	char pack_id[32];
	snprintf(pack_id, sizeof pack_id, "s_%016llx", (unsigned long long)h);
	int ok = eval_script_cached(ctx, pack_id, norm) == 0;
	return JS_NewBool(ctx, ok);
}

static JSValue js_mount_pak(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 1) return JS_FALSE;
	const char *p = JS_ToCString(ctx, argv[0]);
	if (!p) return JS_FALSE;
	int ok = nn_vfs_mount_pak(p) == 0;
	JS_FreeCString(ctx, p);
	return JS_NewBool(ctx, ok);
}

static int mount_optional_paks(void);

static JSValue js_mounted_paks(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t; (void)argc; (void)argv;
	JSValue arr = JS_NewArray(ctx);
	int n = nn_vfs_pak_count();
	for (int i = 0; i < n; i++) {
		const char *p = nn_vfs_pak_path(i);
		if (!p) continue;
		const char *base = strrchr(p, '/');
		JS_SetPropertyUint32(ctx, arr, (uint32_t)i, JS_NewString(ctx, base ? base + 1 : p));
	}
	return arr;
}

static JSValue js_rescan_paks(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t; (void)argc; (void)argv;
	mount_optional_paks();
	return JS_NewInt32(ctx, nn_vfs_pak_count());
}

static void sanitize_key(const char *k, char *out, size_t cap)
{
	size_t j = 0;
	for (size_t i = 0; k[i] && j + 1 < cap; i++) {
		char c = k[i];
		if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-')
			out[j++] = c;
		else
			out[j++] = '_';
	}
	out[j] = '\0';
}

typedef struct { JSContext *ctx; JSValue arr; uint32_t idx; } keys_ctx_t;
static int visit_save_key(const char *name, void *ud)
{
	keys_ctx_t *kc = (keys_ctx_t *)ud;
	size_t n = strlen(name);
	if (n > 9 && !strncmp(name, "kv_", 3) && !strcmp(name + n - 4, ".dat")) {
		JS_SetPropertyUint32(kc->ctx, kc->arr, kc->idx++, JS_NewStringLen(kc->ctx, name + 3, n - 7));
	}
	return 0;
}

static JSValue js_storage_keys(JSContext *ctx, JSValueConst t, int c, JSValueConst *a)
{
	(void)t; (void)c; (void)a;
	char dir[320];
	snprintf(dir, sizeof dir, "%s/saves", g_data_root);
	keys_ctx_t kc = { ctx, JS_NewArray(ctx), 0 };
	nn_visit_files(dir, visit_save_key, &kc);
	return kc.arr;
}

static JSValue js_storage_get(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 1) return JS_NULL;
	const char *k = JS_ToCString(ctx, argv[0]);
	if (!k) return JS_NULL;
	char sk[128], path[480];
	sanitize_key(k, sk, sizeof sk);
	JS_FreeCString(ctx, k);
	snprintf(path, sizeof path, "%s/saves/kv_%s.dat", g_data_root, sk);
	size_t n = 0;
	char *d = (char *)nn_read_file_nul(path, &n);
	if (!d) return JS_NULL;
	JSValue s = JS_NewStringLen(ctx, d, n);
	free(d);
	return s;
}

static JSValue js_storage_set(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 2) return JS_UNDEFINED;
	const char *k = JS_ToCString(ctx, argv[0]);
	if (!k) return JS_UNDEFINED;
	char sk[128], path[480];
	sanitize_key(k, sk, sizeof sk);
	JS_FreeCString(ctx, k);
	snprintf(path, sizeof path, "%s/saves/kv_%s.dat", g_data_root, sk);
	if (JS_IsNull(argv[1]) || JS_IsUndefined(argv[1])) {
		nn_delete_file(path);
		return JS_UNDEFINED;
	}
	size_t len = 0;
	const char *val = JS_ToCStringLen(ctx, &len, argv[1]);
	if (val) {
		nn_write_file(path, val, len);
		JS_FreeCString(ctx, val);
	}
	return JS_UNDEFINED;
}

static JSValue js_eval_pack(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 2) return JS_FALSE;
	const char *pid = JS_ToCString(ctx, argv[0]);
	const char *rel = JS_ToCString(ctx, argv[1]);
	if (!pid || !rel) {
		if (pid) JS_FreeCString(ctx, pid);
		if (rel) JS_FreeCString(ctx, rel);
		return JS_FALSE;
	}
	int ok = eval_script_cached(ctx, pid, rel) == 0;
	JS_FreeCString(ctx, pid);
	JS_FreeCString(ctx, rel);
	return JS_NewBool(ctx, ok);
}

static JSValue js_gc_hint(JSContext *ctx, JSValueConst t, int c, JSValueConst *a)
{
	(void)t; (void)c; (void)a;
	nn_platform_power_tick();
	JSRuntime *rt = JS_GetRuntime(ctx);
	/* O(1) ~2ns scalar read (eliminates 25-60ms full-heap JS_ComputeMemoryUsage walk on every turn!) */
	size_t used = JS_GetMallocSize(rt);
	if (used < NN_VITA_GC_HINT_MIN) {
		size_t want_thresh = used + (36u * 1024u * 1024u);
		if (want_thresh < NN_VITA_GC_MIN) want_thresh = NN_VITA_GC_MIN;
		if (want_thresh > NN_VITA_GC_MAX) want_thresh = NN_VITA_GC_MAX;
		if (JS_GetGCThreshold(rt) < want_thresh) JS_SetGCThreshold(rt, want_thresh);
		return JS_UNDEFINED;
	}
	double t0 = nn_now_ms();
	JS_RunGC(rt);
	size_t live = JS_GetMallocSize(rt);
	size_t thresh = live + (36u * 1024u * 1024u);
	if (thresh < NN_VITA_GC_MIN) thresh = NN_VITA_GC_MIN;
	if (thresh > NN_VITA_GC_MAX) thresh = NN_VITA_GC_MAX;
	JS_SetGCThreshold(rt, thresh);
	nn_log("gc_hint: %.1f ms live=%lu KiB thresh=%lu KiB",
	       nn_now_ms() - t0, (unsigned long)(live / 1024u), (unsigned long)(thresh / 1024u));
	return JS_UNDEFINED;
}

static JSValue js_audio_play(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 1) return JS_NewInt32(ctx, 0);
	const char *k = JS_ToCString(ctx, argv[0]);
	int loop = 0, vol = 180;
	if (argc > 1) JS_ToInt32(ctx, &loop, argv[1]);
	if (argc > 2) JS_ToInt32(ctx, &vol, argv[2]);
	int id = k ? nn_audio_play(k, loop, vol) : 0;
	if (k) JS_FreeCString(ctx, k);
	return JS_NewInt32(ctx, id);
}

static JSValue js_music_play(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	if (argc < 1) return JS_NewInt32(ctx, 0);
	const char *p = JS_ToCString(ctx, argv[0]);
	int vol = 180;
	if (argc > 1) JS_ToInt32(ctx, &vol, argv[1]);
	int ok = p ? nn_audio_music_play(p, vol) : 0;
	if (p) JS_FreeCString(ctx, p);
	return JS_NewInt32(ctx, ok);
}

static JSValue js_music_vol(JSContext *ctx, JSValueConst t, int argc, JSValueConst *argv)
{
	(void)t;
	int vol = 180;
	if (argc > 0) JS_ToInt32(ctx, &vol, argv[0]);
	nn_audio_music_set_volume(vol);
	return JS_UNDEFINED;
}

static JSValue js_music_stop(JSContext *ctx, JSValueConst t, int c, JSValueConst *a)
{ (void)ctx; (void)t; (void)c; (void)a; nn_audio_music_stop(); return JS_UNDEFINED; }

static JSValue js_ws_open(JSContext *ctx, JSValueConst t, int c, JSValueConst *a)
{
	(void)t;
	if (c < 1) return JS_NewInt32(ctx, -1);
	const char *url = JS_ToCString(ctx, a[0]);
	if (!url) return JS_NewInt32(ctx, -1);
	int id = nn_ws_open(url);
	JS_FreeCString(ctx, url);
	return JS_NewInt32(ctx, id);
}

static JSValue js_ws_send(JSContext *ctx, JSValueConst t, int c, JSValueConst *a)
{
	(void)t;
	if (c < 2) return JS_NewInt32(ctx, -1);
	int32_t id = 0;
	JS_ToInt32(ctx, &id, a[0]);
	if (JS_IsArrayBuffer(a[1])) {
		size_t blen = 0;
		uint8_t *ab = JS_GetArrayBuffer(ctx, &blen, a[1]);
		if (ab || blen == 0) return JS_NewInt32(ctx, nn_ws_send(id, ab, blen, 1));
		JS_FreeValue(ctx, JS_GetException(ctx));
		return JS_NewInt32(ctx, -1);
	}
	if (JS_IsObject(a[1])) {
		size_t byte_off = 0, byte_len = 0, bpe = 0;
		JSValue ta_ab = JS_GetTypedArrayBuffer(ctx, a[1], &byte_off, &byte_len, &bpe);
		if (!JS_IsException(ta_ab)) {
			size_t ab_sz = 0;
			uint8_t *ab = JS_GetArrayBuffer(ctx, &ab_sz, ta_ab);
			int r = -1;
			if (ab && byte_off <= ab_sz && byte_len <= ab_sz - byte_off) {
				r = nn_ws_send(id, ab + byte_off, byte_len, 1);
			} else if (byte_len == 0 && byte_off == 0) {
				r = nn_ws_send(id, NULL, 0, 1);
			} else {
				JS_FreeValue(ctx, JS_GetException(ctx));
			}
			JS_FreeValue(ctx, ta_ab);
			return JS_NewInt32(ctx, r);
		}
		JS_FreeValue(ctx, JS_GetException(ctx));
	}
	size_t slen = 0;
	const char *s = JS_ToCStringLen(ctx, &slen, a[1]);
	if (!s) {
		JS_FreeValue(ctx, JS_GetException(ctx));
		return JS_NewInt32(ctx, -1);
	}
	int r = nn_ws_send(id, (const uint8_t *)s, slen, 0);
	JS_FreeCString(ctx, s);
	return JS_NewInt32(ctx, r);
}

static JSValue js_ws_close(JSContext *ctx, JSValueConst t, int c, JSValueConst *a)
{
	(void)t;
	if (c < 1) return JS_UNDEFINED;
	int32_t id = 0, code = 1000;
	JS_ToInt32(ctx, &id, a[0]);
	if (c >= 2 && !JS_IsUndefined(a[1])) JS_ToInt32(ctx, &code, a[1]);
	const char *reason = (c >= 3 && JS_IsString(a[2])) ? JS_ToCString(ctx, a[2]) : NULL;
	nn_ws_close(id, code, reason);
	if (reason) JS_FreeCString(ctx, reason);
	return JS_UNDEFINED;
}

static JSValue js_ws_poll(JSContext *ctx, JSValueConst t, int c, JSValueConst *a)
{
	(void)t;
	if (c < 1) return JS_NULL;
	int32_t id = 0;
	JS_ToInt32(ctx, &id, a[0]);
	nn_ws_event_t ev;
	if (!nn_ws_poll(id, &ev)) return JS_NULL;
	JSValue arr = JS_NewArray(ctx);
	uint32_t n = 0;
	do {
		JSValue o = JS_NewObject(ctx);
		const char *tstr = "none";
		if (ev.type == NN_WS_EV_OPEN) tstr = "open";
		else if (ev.type == NN_WS_EV_MESSAGE) tstr = "message";
		else if (ev.type == NN_WS_EV_CLOSE) tstr = "close";
		else if (ev.type == NN_WS_EV_ERROR) tstr = "error";
		JS_SetPropertyStr(ctx, o, "type", JS_NewString(ctx, tstr));
		JS_SetPropertyStr(ctx, o, "code", JS_NewInt32(ctx, ev.code));
		if (ev.type == NN_WS_EV_MESSAGE) {
			if (ev.is_binary) {
				JS_SetPropertyStr(ctx, o, "data", JS_NewArrayBufferCopy(ctx, ev.data ? ev.data : (const uint8_t *)"", ev.len));
			} else {
				JS_SetPropertyStr(ctx, o, "data", JS_NewStringLen(ctx, ev.data ? (const char *)ev.data : "", ev.len));
			}
		} else if (ev.type == NN_WS_EV_CLOSE && ev.data && ev.len > 0) {
			JS_SetPropertyStr(ctx, o, "reason", JS_NewStringLen(ctx, (const char *)ev.data, ev.len));
		}
		nn_ws_event_free(&ev);
		JS_SetPropertyUint32(ctx, arr, n++, o);
	} while (n < 16 && nn_ws_poll(id, &ev));
	return arr;
}

static JSValue js_ws_state(JSContext *ctx, JSValueConst t, int c, JSValueConst *a)
{
	(void)t;
	if (c < 1) return JS_NewInt32(ctx, 3);
	int32_t id = 0;
	JS_ToInt32(ctx, &id, a[0]);
	return JS_NewInt32(ctx, nn_ws_state(id));
}

static void flush_js_idb_before_lifecycle(JSContext *ctx)
{
	if (!ctx) return;
	JSValue g = JS_GetGlobalObject(ctx);
	JSValue fn = JS_GetPropertyStr(ctx, g, "__nnFlushAllIdb");
	if (JS_IsFunction(ctx, fn)) {
		JSValue r = JS_Call(ctx, fn, g, 0, NULL);
		if (JS_IsException(r)) JS_FreeValue(ctx, JS_GetException(ctx));
		JS_FreeValue(ctx, r);
	}
	JS_FreeValue(ctx, fn);
	JS_FreeValue(ctx, g);
}

static JSValue js_reload(JSContext *ctx, JSValueConst t, int c, JSValueConst *a)
{ (void)t; (void)c; (void)a; flush_js_idb_before_lifecycle(ctx); g_reload_req = 1; return JS_UNDEFINED; }

static JSValue js_reload_count(JSContext *ctx, JSValueConst t, int c, JSValueConst *a)
{ (void)t; (void)c; (void)a; return JS_NewInt32(ctx, g_reload_count); }

static JSValue js_wall_ms(JSContext *ctx, JSValueConst t, int c, JSValueConst *a)
{ (void)t; (void)c; (void)a; return JS_NewFloat64(ctx, nn_now_ms()); }

static JSValue js_perf_stats(JSContext *ctx, JSValueConst t, int c, JSValueConst *a)
{
	(void)t; (void)c; (void)a;
	const nnp_frame_stats_t *fs = nnp_frames();
	const nnp_resource_stats_t *rs = nnp_resources();
	int img_used = 0;
	for (int i = 0; i < NN_IMG_LRU_CAP; i++) if (g_img_lru[i].used) img_used++;
	JSValue arr = JS_NewArray(ctx);
	double mean = fs->mean_ms > 0.0 ? fs->mean_ms : fs->total_ms;
	JS_SetPropertyUint32(ctx, arr, 0, JS_NewFloat64(ctx, mean));
	JS_SetPropertyUint32(ctx, arr, 1, JS_NewFloat64(ctx, fs->phase_mean[NNP_JS_EVENT] > 0.0 ? fs->phase_mean[NNP_JS_EVENT] : fs->phase_ms[NNP_JS_EVENT]));
	JS_SetPropertyUint32(ctx, arr, 2, JS_NewFloat64(ctx, fs->phase_mean[NNP_TAFFY_LAYOUT] > 0.0 ? fs->phase_mean[NNP_TAFFY_LAYOUT] : fs->phase_ms[NNP_TAFFY_LAYOUT]));
	JS_SetPropertyUint32(ctx, arr, 3, JS_NewFloat64(ctx, fs->phase_mean[NNP_FLUSH] > 0.0 ? fs->phase_mean[NNP_FLUSH] : fs->phase_ms[NNP_FLUSH]));
	JS_SetPropertyUint32(ctx, arr, 4, JS_NewInt32(ctx, nnr_draw_calls()));
	JS_SetPropertyUint32(ctx, arr, 5, JS_NewInt32(ctx, img_used));
	JS_SetPropertyUint32(ctx, arr, 6, JS_NewUint32(ctx, nn_font_lru_hits()));
	JS_SetPropertyUint32(ctx, arr, 7, JS_NewUint32(ctx, nn_font_lru_misses()));
	JS_SetPropertyUint32(ctx, arr, 8, JS_NewUint32(ctx, rs->live));
	JS_SetPropertyUint32(ctx, arr, 9, JS_NewUint32(ctx, (uint32_t)(rs->mapped_bytes / 1024u)));
	JS_SetPropertyUint32(ctx, arr, 10, JS_NewInt32(ctx, g_reload_count));
	return arr;
}

static void destroy_session_textures(int keep_lru)
{
	nnr_wait_for_gpu();
	g_last_pk_tex_slots = 0;
	if (keep_lru) {
		/* Hot reload fast-path: keep all decoded GPU textures in g_img_lru warm (0ms PNG re-decode
		 * for 13.7 MiB mascot, wallpapers, and portraits across mode switches!). Destroy only
		 * ephemeral PocketJS internal/procedural session textures (`lru_slot < 0`). */
		for (int i = 0; i < g_tex_map_n; i++) {
			if (g_tex_map[i].owns_nnr && g_tex_map[i].lru_slot < 0 && g_tex_map[i].nnr_id > 0) {
				nnr_texture_destroy(g_tex_map[i].nnr_id);
			}
		}
		g_tex_map_n = 0;
		for (int i = 0; i < NN_TEX_DIRECT_CAP; i++) g_tex_by_pk[i] = -1;
	} else {
		for (int i = 0; i < g_tex_map_n; i++) {
			if (g_tex_map[i].owns_nnr && g_tex_map[i].nnr_id > 0) {
				nnr_texture_destroy(g_tex_map[i].nnr_id);
			}
		}
		init_tex_tables();
	}
	for (int i = 0; i < NN_UI_ATLAS_COUNT; i++) g_ui_atlas_pk[i] = -1;
	g_fx_count = 0;
}

static void rebind_warm_lru_textures(void)
{
	if (!g_pk) return;
	for (int i = 0; i < NN_IMG_LRU_CAP; i++) {
		if (!g_img_lru[i].used || g_img_lru[i].nnr_id <= 0) continue;
		float bu1 = g_img_lru[i].base_u1 > 0.0f ? g_img_lru[i].base_u1 : 1.0f;
		float bv1 = g_img_lru[i].base_v1 > 0.0f ? g_img_lru[i].base_v1 : 1.0f;
		int32_t pk_id = nnpk_register_external_texture(g_pk, (uint32_t)g_img_lru[i].w,
		                                               (uint32_t)g_img_lru[i].h, g_img_lru[i].linear);
		nn_tex_entry_t *ent = (pk_id >= 0)
			? register_tex_map_ex(pk_id, g_img_lru[i].nnr_id, g_img_lru[i].w, g_img_lru[i].h,
			                      0.0f, 0.0f, bu1, bv1, 1, (int16_t)i)
			: NULL;
		if (!ent) {
			if (pk_id >= 0) nnpk_free_texture(g_pk, pk_id);
			img_lru_hash_remove(i, g_img_lru[i].hash);
			nnr_texture_destroy(g_img_lru[i].nnr_id);
			g_img_lru[i].used = 0;
			g_img_lru[i].nnr_id = 0;
			g_img_lru[i].pk_id = -1;
		} else {
			ent->base_u1 = bu1;
			ent->base_v1 = bv1;
			g_img_lru[i].pk_id = pk_id;
		}
	}
}

typedef struct {
	char names[32][128];
	int count;
} pak_scan_list_t;

static int cmp_pak_name(const void *a, const void *b)
{
	return strcmp((const char *)a, (const char *)b);
}

static int ends_with_pak_ci(const char *name)
{
	if (!name) return 0;
	size_t n = strlen(name);
	if (n <= 4 || name[n - 4] != '.') return 0;
	char c1 = name[n - 3], c2 = name[n - 2], c3 = name[n - 1];
	return (c1 == 'p' || c1 == 'P') && (c2 == 'a' || c2 == 'A') && (c3 == 'k' || c3 == 'K');
}

static int visit_extra_pak(const char *name, void *opaque)
{
	pak_scan_list_t *list = (pak_scan_list_t *)opaque;
	if (!name || list->count >= 32) return 0;
	if (!ends_with_pak_ci(name)) return 0;
	snprintf(list->names[list->count], sizeof list->names[0], "%s", name);
	list->count++;
	return 0;
}

static int mount_extra_paks_in_dir(const char *dir_path)
{
	pak_scan_list_t list;
	list.count = 0;
	if (nn_visit_files(dir_path, visit_extra_pak, &list) != 0 || list.count == 0) return 0;
	if (list.count > 1) qsort(list.names, (size_t)list.count, sizeof list.names[0], cmp_pak_name);
	int mounted = 0;
	for (int i = 0; i < list.count; i++) {
		/* Skip core names already attempted in priority order */
		if (strcmp(list.names[i], "core_code.pak") == 0 ||
		    strcmp(list.names[i], "ui_art.pak") == 0 ||
		    strcmp(list.names[i], "ui_theme.pak") == 0 ||
		    strcmp(list.names[i], "img_card.pak") == 0 ||
		    strcmp(list.names[i], "img_char.pak") == 0 ||
		    strcmp(list.names[i], "audio.pak") == 0) {
			continue;
		}
		char full[512];
		snprintf(full, sizeof full, "%s/%s", dir_path, list.names[i]);
		if (nn_vfs_mount_pak(full) == 0) mounted++;
	}
	return mounted;
}

static int mount_optional_paks(void)
{
	int mounted = 0;
	/* Direct probe known external DLC paths first (zero dependency on sceIoDopen/sceIoDread quirks!) */
	static const char *const dlc_names[] = {
		"dlc_dynamic_skins.pak", "DLC_DYNAMIC_SKINS.PAK"
	};
	for (size_t i = 0; i < sizeof dlc_names / sizeof dlc_names[0]; i++) {
		char p[512];
		snprintf(p, sizeof p, "%s/packs/%s", g_data_root, dlc_names[i]);
		if (nn_vfs_mount_pak(p) == 0) { mounted++; break; }
		snprintf(p, sizeof p, "%s/packs_ext/%s", g_data_root, dlc_names[i]);
		if (nn_vfs_mount_pak(p) == 0) { mounted++; break; }
		snprintf(p, sizeof p, "%s/%s", g_data_root, dlc_names[i]);
		if (nn_vfs_mount_pak(p) == 0) { mounted++; break; }
		snprintf(p, sizeof p, "%s/packs/%s", g_app_root, dlc_names[i]);
		if (nn_vfs_mount_pak(p) == 0) { mounted++; break; }
		snprintf(p, sizeof p, "%s/packs_ext/%s", g_app_root, dlc_names[i]);
		if (nn_vfs_mount_pak(p) == 0) { mounted++; break; }
	}
	/* Auto-discover & mount any additional external/bundled DLC archives (*.pak) */
	char dir[512];
	snprintf(dir, sizeof dir, "%s/packs", g_data_root);
	mounted += mount_extra_paks_in_dir(dir);
	snprintf(dir, sizeof dir, "%s/packs_ext", g_data_root);
	mounted += mount_extra_paks_in_dir(dir);
	mounted += mount_extra_paks_in_dir(g_data_root);
	snprintf(dir, sizeof dir, "%s/packs", g_app_root);
	mounted += mount_extra_paks_in_dir(dir);
	snprintf(dir, sizeof dir, "%s/packs_ext", g_app_root);
	mounted += mount_extra_paks_in_dir(dir);
	return mounted;
}

static int mount_default_paks(void)
{
	static const char *const names[] = {
		"core_code.pak", "ui_art.pak", "audio.pak"
	};
	int mounted = 0;
	for (size_t i = 0; i < sizeof names / sizeof names[0]; i++) {
		char p[512];
		snprintf(p, sizeof p, "%s/packs/%s", g_data_root, names[i]);
		if (nn_vfs_mount_pak(p) == 0) {
			mounted++;
			continue;
		}
		snprintf(p, sizeof p, "%s/packs/%s", g_app_root, names[i]);
		if (nn_vfs_mount_pak(p) == 0) mounted++;
	}
	mounted += mount_optional_paks();
	return mounted;
}

int main(int argc, char **argv)
{
	int max_frames = 0;
	int force_demo_ui = 0;
	const char *shot_path = NULL;
	const char *boot_shot_path = NULL;
	int boot_shot_pct = 68;
	const char *extra_pak = NULL;
	const char *test_script = NULL;
#ifndef __vita__
	max_frames = 12;
#endif
	for (int i = 1; i < argc; i++) {
		if (!strcmp(argv[i], "--frames") && i + 1 < argc) max_frames = atoi(argv[++i]);
		else if (!strcmp(argv[i], "--shot") && i + 1 < argc) shot_path = argv[++i];
		else if (!strcmp(argv[i], "--boot-shot") && i + 2 < argc) { boot_shot_path = argv[++i]; boot_shot_pct = atoi(argv[++i]); }
		else if (!strcmp(argv[i], "--app-root") && i + 1 < argc) snprintf(g_app_root, sizeof g_app_root, "%s", argv[++i]);
		else if (!strcmp(argv[i], "--data-root") && i + 1 < argc) snprintf(g_data_root, sizeof g_data_root, "%s", argv[++i]);
		else if (!strcmp(argv[i], "--pak") && i + 1 < argc) extra_pak = argv[++i];
		else if (!strcmp(argv[i], "--test-js") && i + 1 < argc) { test_script = argv[++i]; g_is_test_mode = 1; }
		else if (!strcmp(argv[i], "--demo-ui")) force_demo_ui = 1;
		else if (!strcmp(argv[i], "--sim-ms") && i + 1 < argc) g_sim_ms_step = atof(argv[++i]);
	}

	nnp_reset();
	if (nn_platform_init(&g_plat, "Noname PS Vita", NN_SCREEN_W, NN_SCREEN_H) < 0) {
		nn_log("fatal: platform init failed");
		return 1;
	}
	init_tex_tables();
	for (int i = 0; i < NN_UI_ATLAS_COUNT; i++) g_ui_atlas_pk[i] = -1;
	nn_vfs_init(g_app_root, g_data_root);
	g_boot_splash_enabled = (!g_is_test_mode && !shot_path && !boot_shot_path && !force_demo_ui);
	if (g_boot_splash_enabled) {
		/* Lock BOTH swapchain buffers to the bit-identical sce_sys/pic0.png IMMEDIATELY before slow PAK/font I/O
		 * so OS/Vita3K -> eboot.bin handoff has 0.0px shift and ZERO background flash/jitter! */
		g_boot_overlay_active = 1;
		ensure_boot_bg_loaded();
		render_boot_splash_frame(0.0f, NULL, 0.0);
		render_boot_splash_frame(0.0f, NULL, 0.0);
	}
	mount_default_paks();
	if (extra_pak) nn_vfs_mount_pak(extra_pak);
	qbc_bundle_load();
	nn_font_init("assets/font.ttf");
	nn_font_load_secondary("assets/font_xinwei.ttf");

	if (boot_shot_path) {
		const char *bmsg = (boot_shot_pct <= 0) ? NULL
			: ((boot_shot_pct >= 100) ? "加载完成" : "正在加载资源...");
		render_boot_splash_frame((float)boot_shot_pct / 100.0f, bmsg, boot_shot_pct <= 0 ? 0.0 : 1200.0);
		nn_capture_ppm(boot_shot_path);
		nn_log("boot_shot: saved %s (%d%%)", boot_shot_path, boot_shot_pct);
		free_boot_bg();
		if (g_ui_atlas_nnr > 0) { nnr_texture_destroy(g_ui_atlas_nnr); g_ui_atlas_nnr = 0; }
		nn_font_shutdown();
		nn_vfs_shutdown();
		nn_platform_shutdown(&g_plat);
		return 0;
	}

	g_boot_start_ms = nn_now_ms();
	g_boot_last_prog = 0.0f;
	g_boot_last_draw_ms = 0.0;
	if (g_boot_splash_enabled) {
		g_boot_overlay_active = 1;
		boot_splash_step(0.10f, "正在加载资源...", 1);
	}
	nn_audio_init();
	nn_img_prefetch_init();

	g_batch_buf = (int32_t *)calloc(NN_BATCH_WORDS, sizeof(int32_t));
	g_fx_buf = (int32_t *)calloc(NN_FX_WORDS, sizeof(int32_t));
	if (!g_batch_buf || !g_fx_buf) { nn_log("fatal: OOM command buffers"); return 1; }

	uint32_t frame = 0;
	int exit_code = 0;

	do {
		g_reload_req = 0;
		g_boot_mods_loaded = 0;
		g_boot_ready_ms = 0.0;
		if (g_boot_splash_enabled) {
			g_boot_overlay_active = 1;
			if (g_reload_count > 0) {
				g_boot_last_prog = 0.12f;
				g_boot_last_draw_ms = 0.0;
				g_boot_start_ms = nn_now_ms();
				boot_splash_step(0.16f, "正在切换模式...", 1);
			} else {
				boot_splash_step(0.18f, "正在加载资源...", 1);
			}
		}
		g_pk = nnpk_create((float)NN_SCREEN_W, (float)NN_SCREEN_H);
		if (!g_pk) { nn_log("fatal: pocketjs-core init failed"); exit_code = 1; break; }
		nnpk_set_text_measurer(g_pk, nn_font_measure_cb, NULL);
		if (g_reload_count > 0) rebind_warm_lru_textures();
		if (g_boot_overlay_active) nnr_set_vblank(0); /* Uncap VBlank stalls while loading JS modules */

		g_rt = JS_NewRuntime();
		JS_SetModuleLoaderFunc(g_rt, nn_module_normalize, nn_module_loader, NULL);
		JS_SetHostPromiseRejectionTracker(g_rt, nn_promise_rejection_tracker, NULL);
#ifdef __vita__
		JS_SetMemoryLimit(g_rt, 176u * 1024u * 1024u);
		JS_SetMaxStackSize(g_rt, 1536u * 1024u);
		JS_SetGCThreshold(g_rt, NN_VITA_GC_MIN);
#endif
		g_ctx = JS_NewContext(g_rt);
		JSValue global = JS_GetGlobalObject(g_ctx);
		JSValue host = JS_NewObject(g_ctx);

#define BIND(name, fn, nargs) JS_SetPropertyStr(g_ctx, host, name, JS_NewCFunction(g_ctx, fn, name, nargs))
		BIND("log",            js_log, 1);
		BIND("now",            js_now, 0);
		BIND("power_tick",     js_power_tick, 0);
		BIND("quit",           js_quit, 0);
		BIND("reload",         js_reload, 0);
		BIND("reload_count",   js_reload_count, 0);
		BIND("wall_ms",        js_wall_ms, 0);
		BIND("perf_stats",     js_perf_stats, 0);
		BIND("shot",           js_shot, 1);
		BIND("pk_root",        js_pk_root, 0);
		BIND("pk_create",      js_pk_create, 1);
		BIND("pk_destroy",     js_pk_destroy, 1);
		BIND("pk_insert",      js_pk_insert, 3);
		BIND("pk_remove",      js_pk_remove, 2);
		BIND("pk_set_prop_f32",js_pk_set_prop_f32, 3);
		BIND("pk_set_prop_u32",js_pk_set_prop_u32, 3);
		BIND("pk_set_text",    js_pk_set_text, 2);
		BIND("pk_set_image",   js_pk_set_image, 2);
		BIND("pk_animate",     js_pk_animate, 5);
		BIND("pk_exec_batch",  js_pk_exec_batch, 1);
		BIND("pk_hit_test",    js_pk_hit_test, 2);
		BIND("pk_layout_of",   js_pk_layout_of, 1);
		BIND("pk_set_layout_mode", js_pk_set_layout_mode, 6);
		BIND("ime_open",       js_ime_open, 3);
		BIND("ime_poll",       js_ime_poll, 0);
		BIND("ime_active",     js_ime_active, 0);
		BIND("fx_commit",      js_fx_commit, 1);
		BIND("tex_create_glow",js_tex_create_glow, 0);
		BIND("tex_create_disc",js_tex_create_disc, 3);
		BIND("tex_create_roundmenu",js_tex_create_roundmenu, 2);
		BIND("tex_load",       js_tex_load, 3);
		BIND("tex_try_load",   js_tex_try_load, 3);
		BIND("tex_ready_count",js_tex_ready_count, 0);
		BIND("tex_prefetch",   js_tex_prefetch, 3);
		BIND("tex_evictions",  js_tex_evictions, 0);
		BIND("atlas_get",      js_atlas_get, 1);
		BIND("tex_clone_uv",   js_tex_clone_uv, 5);
		BIND("tex_set_uv",     js_tex_set_uv, 5);
		BIND("tex_set_uv_blend", js_tex_set_uv_blend, 10);
		BIND("is_test",        js_is_test, 0);
		BIND("vfs_read_text",  js_vfs_read_text, 1);
		BIND("vfs_read_bytes", js_vfs_read_bytes, 1);
		BIND("vfs_write_bytes",js_vfs_write_bytes, 2);
		BIND("vfs_write_text", js_vfs_write_text, 2);
		BIND("vfs_write_text_async", js_vfs_write_text_async, 2);
		BIND("vfs_exists",     js_vfs_exists, 1);
		BIND("vfs_stat",       js_vfs_stat, 1);
		BIND("vfs_list",       js_vfs_list, 1);
		BIND("vfs_mkdir",      js_vfs_mkdir, 1);
		BIND("vfs_remove",     js_vfs_remove, 1);
		BIND("eval_vfs_script",js_eval_vfs_script, 1);
		BIND("mount_pak",      js_mount_pak, 1);
		BIND("mounted_paks",   js_mounted_paks, 0);
		BIND("rescan_paks",    js_rescan_paks, 0);
		BIND("storage_keys",   js_storage_keys, 0);
		BIND("storage_get",    js_storage_get, 1);
		BIND("storage_set",    js_storage_set, 2);
		BIND("eval_pack",      js_eval_pack, 2);
		BIND("gc_hint",        js_gc_hint, 0);
		BIND("audio_play",     js_audio_play, 3);
		BIND("music_play",     js_music_play, 2);
		BIND("music_vol",      js_music_vol, 1);
		BIND("music_stop",     js_music_stop, 0);
		BIND("ws_open",        js_ws_open, 1);
		BIND("ws_send",        js_ws_send, 2);
		BIND("ws_close",       js_ws_close, 3);
		BIND("ws_poll",        js_ws_poll, 1);
		BIND("ws_state",       js_ws_state, 1);
#undef BIND

		nn_node_init(g_ctx, host);

		JSValue in_ab = JS_NewArrayBuffer(g_ctx, (uint8_t *)g_input_buf, sizeof g_input_buf, 0, NULL, NULL, false);
		JSValue ba_ab = JS_NewArrayBuffer(g_ctx, (uint8_t *)g_batch_buf, NN_BATCH_WORDS * sizeof(int32_t), 0, NULL, NULL, false);
		JSValue fx_ab = JS_NewArrayBuffer(g_ctx, (uint8_t *)g_fx_buf, NN_FX_WORDS * sizeof(int32_t), 0, NULL, NULL, false);
		JS_SetPropertyStr(g_ctx, host, "_in_ab", in_ab);
		JS_SetPropertyStr(g_ctx, host, "_ba_ab", ba_ab);
		JS_SetPropertyStr(g_ctx, host, "_fx_ab", fx_ab);
		JS_SetPropertyStr(g_ctx, global, "__nn", host);
		JS_FreeValue(g_ctx, global);

		static const char bind_typed[] =
			"__nn.input_buf = new Int32Array(__nn._in_ab);"
			"__nn.batch_buf = new Int32Array(__nn._ba_ab);"
			"__nn.fx_buf    = new Int32Array(__nn._fx_ab);";
		JSValue br = JS_Eval(g_ctx, bind_typed, sizeof bind_typed - 1, "bind.js", JS_EVAL_TYPE_GLOBAL);
		if (JS_IsException(br)) { report_exception(g_ctx, "bind"); JS_FreeValue(g_ctx, br); exit_code = 1; goto session_cleanup; }
		JS_FreeValue(g_ctx, br);

		/* Boot Scheme A JS runtime layers (external files, cached as device bytecode in bc/<pack>.qbc) */
		if (eval_script_cached(g_ctx, "prelude", "js/prelude.js") < 0 ||
		    eval_script_cached(g_ctx, "dom_bridge", "js/noname_dom_bridge.js") < 0) {
			nn_log("fatal: failed to load Scheme A JS bootstrap layers");
			exit_code = 1;
			goto session_cleanup;
		}
		boot_splash_step(0.26f, g_reload_count > 0 ? "正在切换模式..." : "正在加载资源...", 1);

		int has_noname_core = !force_demo_ui && nn_vfs_stat("noname/entry.js") == 1;
		if (has_noname_core) {
			nn_log("boot: real upstream Noname core detected (noname/entry.js, reload=%d)", g_reload_count);
			if (nn_vfs_stat("js/vita_noname_ui.js") == 1) {
				if (eval_script_cached(g_ctx, "vita_noname_ui", "js/vita_noname_ui.js") < 0) {
					nn_log("fatal: failed to load js/vita_noname_ui.js");
					exit_code = 1;
					goto session_cleanup;
				}
			}
			boot_splash_step(0.32f, g_reload_count > 0 ? "正在切换模式..." : "正在加载资源...", 1);
			if (eval_entry_module(g_ctx, "noname/entry.js") < 0) {
				nn_log("fatal: failed to boot noname/entry.js");
				exit_code = 1;
				goto session_cleanup;
			}
			if (test_script && eval_script_cached(g_ctx, "test_harness", test_script) < 0) {
				nn_log("fatal: failed to load test script %s", test_script);
				exit_code = 1;
				goto session_cleanup;
			}
		} else {
			if (eval_script_cached(g_ctx, "landscape_ui", "js/landscape_ui.js") < 0) {
				nn_log("fatal: failed to load fallback js/landscape_ui.js");
				exit_code = 1;
				goto session_cleanup;
			}
		}

		static const char frame_src[] =
			"(function(){ if (globalThis.__nnFrame) globalThis.__nnFrame();"
			" else { if (globalThis.__nnRunTimers) globalThis.__nnRunTimers();"
			" if (globalThis.__nnRunRAF) globalThis.__nnRunRAF(__nn.now()); } })";
		g_frame_fn = JS_Eval(g_ctx, frame_src, sizeof frame_src - 1, "frame.js", JS_EVAL_TYPE_GLOBAL);
		if (JS_IsException(g_frame_fn)) {
			report_exception(g_ctx, "frame_init");
			JS_FreeValue(g_ctx, g_frame_fn);
			g_frame_fn = JS_UNDEFINED;
			g_frame_fn_ready = 0;
		} else {
			g_frame_fn_ready = 1;
		}

		while (!g_plat.quit && !g_reload_req && (max_frames == 0 || (int)frame < max_frames)) {
			if (nnr_is_background_paused()) {
				nnr_begin_frame(0xff000000u);
				if (nnr_is_background_paused()) continue;
				nnr_abort_frame();
				nnr_wait_for_gpu();
			}

			nnp_frame_begin(frame);
			double frame_t0 = nn_now_ms();
			nnp_mark(NNP_INPUT);
			nn_input_t in;
			nn_platform_poll(&g_plat, &in);
			if (g_plat.quit) break;

			uint32_t cur_ls = nn_stick_4way(&g_lstick, in.lx, in.ly);
			uint32_t cur_rs = nn_stick_4way(&g_rstick, in.rx, in.ry);
			if ((in.pressed & NN_BTN_SELECT) &&
			    (in.held & (NN_BTN_L | NN_BTN_R)) == (NN_BTN_L | NN_BTN_R)) {
				g_dbg_overlay = !g_dbg_overlay;
				in.pressed &= ~NN_BTN_SELECT;
			}
			int was_down = g_ptr_down;
			g_ptr_down = in.touch_active;
			if (g_ptr_down) {
				g_ptr_x = in.touch_x;
				g_ptr_y = in.touch_y;
			}
			g_input_buf[0]  = (int32_t)in.held;
			g_input_buf[1]  = (int32_t)in.pressed;
			g_input_buf[2]  = (int32_t)in.released;
			g_input_buf[3]  = g_ptr_down;
			g_input_buf[4]  = g_ptr_down && !was_down;
			g_input_buf[5]  = !g_ptr_down && was_down;
			g_input_buf[6]  = g_ptr_x;
			g_input_buf[7]  = g_ptr_y;
			g_input_buf[8]  = (int32_t)cur_ls;
			g_input_buf[9]  = (int32_t)(cur_ls & ~g_ls_held);
			g_input_buf[10] = (int32_t)(g_ls_held & ~cur_ls);
			g_input_buf[11] = (int32_t)cur_rs;
			g_input_buf[12] = (int32_t)(cur_rs & ~g_rs_held);
			g_input_buf[13] = (int32_t)(g_rs_held & ~cur_rs);
			g_input_buf[14] = (int32_t)(in.lx * 1000.0f);
			g_input_buf[15] = (int32_t)(in.ly * 1000.0f);
			g_input_buf[16] = (int32_t)(in.rx * 1000.0f);
			g_input_buf[17] = (int32_t)(in.ry * 1000.0f);
			g_input_buf[18] = in.back_touch_active;
			g_input_buf[19] = g_dbg_overlay;
			g_ls_held = cur_ls;
			g_rs_held = cur_rs;
			if (g_boot_overlay_active) {
				/* Ignore stray touches/buttons while animated boot splash is finishing load */
				memset(g_input_buf, 0, sizeof(int32_t) * 19u);
			}

			nnp_mark(NNP_JS_EVENT);
			uint32_t gc_before = JS_GetGCCount(g_rt);
			/* Upload ready Core 1 decoded textures pre-frame so JS sees them with 0 extra frame delay! */
			if (!g_boot_overlay_active) nn_img_prefetch_drain_pre_scene(4, frame_t0, 1);
			if (g_sim_ms_step > 0.0) g_sim_ms_now += g_sim_ms_step;
			if (g_frame_fn_ready) {
				JSValue r = JS_Call(g_ctx, g_frame_fn, JS_UNDEFINED, 0, NULL);
				if (JS_IsException(r)) report_exception(g_ctx, "frame");
				JS_FreeValue(g_ctx, r);
			}
			/* Separate profiler phase `ai=` for upstream Promise/GameEvent/AI microtasks! */
			nnp_mark(NNP_AI_SLICE);
			JSContext *jc = NULL;
			int jrc;
			int job_budget = 2048;
			double job_t0 = nn_now_ms();
			int jobs_done = 0;
			while (!g_reload_req && job_budget-- > 0 && (jrc = JS_ExecutePendingJob(g_rt, &jc)) != 0) {
				if (jrc < 0 && jc) report_exception(jc, "job");
				jobs_done++;
#ifdef __vita__
				/* Check wall-clock on EVERY job in-game (0.3us check prevents 8 heavy AI jobs stacking into 300-560ms spikes!) */
				if (!g_is_test_mode && g_sim_ms_step <= 0.0) {
					if (g_boot_overlay_active) {
						if ((jobs_done & 7) == 0 && (nn_now_ms() - job_t0) >= 128.0) break;
					} else {
						double now_j = nn_now_ms();
						if ((now_j - frame_t0) >= 8.5 || (now_j - job_t0) >= 5.5) break;
					}
				}
#endif
			}
			uint32_t gc_after = JS_GetGCCount(g_rt);
			if (gc_after > gc_before) {
				size_t live = JS_GetMallocSize(g_rt);
#ifdef __vita__
				size_t want_th = live + (44u * 1024u * 1024u);
				if (want_th < NN_VITA_GC_MIN) want_th = NN_VITA_GC_MIN;
				if (want_th > NN_VITA_GC_MAX) want_th = NN_VITA_GC_MAX;
				JS_SetGCThreshold(g_rt, want_th);
#endif
				nn_log("auto_gc: frame=%u +%u live=%lu KiB frame_so_far=%.1fms",
				       frame, gc_after - gc_before, (unsigned long)(live / 1024u), nn_now_ms() - frame_t0);
			}
			(void)job_t0;
			(void)jobs_done;
			if (g_reload_req) break;

			if (g_boot_overlay_active) {
				double now_b = nn_now_ms();
				int bstage = check_js_boot_stage(g_ctx);
				int timed_out = (now_b - g_boot_start_ms) >= 6500.0;
				if (bstage >= 2 || timed_out) {
					if (g_boot_ready_ms <= 0.0) g_boot_ready_ms = now_b;
					g_boot_last_prog = 1.0f;
					snprintf(g_boot_stage, sizeof g_boot_stage, "%s",
					         g_reload_count == 0 ? "加载完成" : "正在进入牌局...");
					if (g_reload_count > 0 || (now_b - g_boot_ready_ms) >= 32.0) {
						g_boot_overlay_active = 0;
						nnr_set_vblank(1);
						nn_qbc_bundle_flush_async();
						/* Keep g_boot_bg_nnr warm across mode switches (saves ~500ms pic0 PNG decode!) */
					} else {
						render_boot_splash_frame(g_boot_last_prog, g_boot_stage, now_b - g_boot_start_ms);
					}
				} else {
					float target_p = (bstage == 1) ? 0.95f : 0.85f;
					if (g_boot_last_prog < target_p) {
						g_boot_last_prog += (target_p - g_boot_last_prog) * 0.14f;
						if (g_boot_last_prog > target_p) g_boot_last_prog = target_p;
					}
					snprintf(g_boot_stage, sizeof g_boot_stage, "%s",
					         (bstage == 1) ? "正在准备对局..." : "正在载入武将...");
					render_boot_splash_frame(g_boot_last_prog, g_boot_stage, now_b - g_boot_start_ms);
				}
				nnp_frame_end(0);
				frame++;
				continue;
			}

			nnp_mark(NNP_TAFFY_LAYOUT);
			nnpk_tick(g_pk);

			nnp_mark(NNP_PREPARE);
			nn_img_prefetch_drain_pre_scene(2, frame_t0, 0);
			nnpk_prepare_and_build(g_pk, &g_draw_cb);
			sync_pocket_internal_textures();

			nnp_mark(NNP_BEGIN);
			nnr_begin_frame(0xff14120fu);

			nnp_mark(NNP_FLUSH);
			nnpk_dispatch_draw(g_pk, &g_draw_cb);
			flush_fx_overlay();

			nnp_mark(NNP_PRESENT);
			nnr_end_frame();
			nn_platform_swap(&g_plat);

			nnp_mark(NNP_RETIRE);
			nn_font_begin_frame();
			nnp_frame_end(0);
			nnp_log_window();

#ifdef __vita__
			if ((frame % 120u) == 119u && JS_GetGCThreshold(g_rt) < NN_VITA_GC_MIN)
				JS_SetGCThreshold(g_rt, NN_VITA_GC_MIN);
#endif
			frame++;
		}

		if (shot_path && !g_reload_req) {
			nn_capture_ppm(shot_path);
			nn_log("shot: saved %s (draws=%d, dl_words=%u, font_lru=%u/%u)",
			       shot_path, nnr_draw_calls(), nnpk_draw_word_count(g_pk),
			       nn_font_lru_hits(), nn_font_lru_misses());
		}

session_cleanup:
		if (g_reload_req && !g_plat.quit && g_boot_splash_enabled) {
			/* Immediately show switching banner before JSRuntime teardown so transitions feel responsive (<16ms)! */
			g_boot_overlay_active = 1;
			g_boot_last_prog = 0.06f;
			g_boot_last_draw_ms = 0.0;
			g_boot_start_ms = nn_now_ms();
			nnr_set_vblank(0);
			boot_splash_step(0.08f, "正在切换模式...", 1);
		} else {
			nnr_set_vblank(1);
		}
		if (g_ctx) flush_js_idb_before_lifecycle(g_ctx);
		if (g_ctx && g_frame_fn_ready) { JS_FreeValue(g_ctx, g_frame_fn); g_frame_fn_ready = 0; }
		nn_ws_reset_all();
		/* Skip redundant JS_RunGC(g_rt) right before JS_FreeRuntime (saves 200-500ms on mode switch!) */
		if (g_ctx) { JS_FreeContext(g_ctx); g_ctx = NULL; }
		if (g_rt)  { JS_FreeRuntime(g_rt);  g_rt = NULL; }
		if (exit_code != 0) g_reload_req = 0;
		destroy_session_textures(g_reload_req && !g_plat.quit);
		if (g_pk)  { nnpk_destroy(g_pk);    g_pk = NULL; }

		if (g_reload_req) {
			g_reload_count++;
			nn_log("boot: hot reload #%d completed cleanly (keeping GPU/VFS/font/audio warm)", g_reload_count);
		}
	} while (g_reload_req && !g_plat.quit && (max_frames == 0 || (int)frame < max_frames));

	destroy_session_textures(0);
	free_boot_bg();
	if (g_ui_atlas_nnr > 0) {
		nnr_texture_destroy(g_ui_atlas_nnr);
		g_ui_atlas_nnr = 0;
	}
	free(g_batch_buf);
	free(g_fx_buf);
	nn_ws_shutdown();
	nn_qbc_bundle_flush_async();
	nn_img_prefetch_shutdown();
	nn_font_shutdown();
	nn_audio_shutdown();
	qbc_ram_shutdown();
	nn_vfs_shutdown();
	nn_platform_shutdown(&g_plat);
#ifdef __vita__
	sceKernelExitProcess(0);
#endif
	return exit_code;
}
