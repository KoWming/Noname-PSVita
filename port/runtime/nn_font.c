/*
 * nn_font.c -- Hybrid CJK font rasterizer + 384-slot CPU-composited text run LRU cache.
 *
 * Key real-hardware PS Vita optimizations carried over from RogueFable3:
 *  - Whole-run CPU compositing into 1:1 device-pixel RGBA textures (eliminates SGX543
 *    fractional UV column dropouts on CJK strokes and turns a 200-char skill description
 *    into 1 single quad)
 *  - TrueType CJK rendering via FreeType2 on PS Vita (NN_HAVE_FREETYPE=1) and pure-Rust
 *    ab_glyph (nnpk_font_*) on Linux desktop, sharing the exact same 4096-entry glyph cache
 *  - Crisp procedural vector suit glyphs (♥ ♦ ♠ ♣ ★) at any pixel size
 *  - 384-slot LRU texture pool + deferred texture graveyard (g_tex_grave)
 *  - Anti-aliased 1 device-px black outline (never 2-3px that swallows 14px Hanzi)
 */
#include "nn_font.h"
#include "nn_runtime.h"
#include "nn_profile.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#ifdef NN_HAVE_FREETYPE
#include <ft2build.h>
#include FT_FREETYPE_H
#else
extern int nnpk_font_load_slot(int slot, const uint8_t *data, size_t len);
extern void nnpk_font_unload(void);
extern int nnpk_font_rasterize_slot(int slot, uint32_t cp, int px,
                                    int *out_w, int *out_h,
                                    int *out_xoff, int *out_yoff, int *out_adv,
                                    uint8_t *out_alpha, size_t cap);
#endif

#define NN_TEXT_LRU_SLOTS   1024
#define NN_TEXT_HASH_CAP    2048
#define NN_FONT_ATLAS_PAGES 4
#define NN_FONT_ATLAS_DIM   1024
#define NN_GLYPH_SETS       2048u
#define NN_GLYPH_WAYS       4u
#define NN_GLYPH_CACHE_CAP  (NN_GLYPH_SETS * NN_GLYPH_WAYS)

typedef struct {
	int px;
	int stroke;
	int line_h;
	uint8_t face; /* 0 = shousha (UI/body), 1 = xinwei (calligraphy names/cards/buttons) */
} nn_font_style_t;

static const nn_font_style_t g_styles[9] = {
	{ 14, 0, 17, 0 }, /* 0: NN_FONT_BODY_14  (clean shousha ink on parchment/menu) */
	{ 14, 1, 17, 0 }, /* 1: NN_FONT_BODY_14S (outlined shousha text over portraits/logs) */
	{ 16, 1, 18, 1 }, /* 2: NN_FONT_CARD_16S (outlined xinwei headings & buttons) */
	{ 18, 1, 22, 1 }, /* 3: NN_FONT_NAME_18S (bold outlined xinwei titles & banners) */
	{ 24, 1, 28, 1 }, /* 4: NN_FONT_TITLE_24S (large xinwei mode covers & victory/skill titles) */
	{ 13, 0, 15, 0 }, /* 5: NN_FONT_SMALL_13 (clean compact card rank & suit on parchment) */
	{ 13, 1, 14, 0 }, /* 6: NN_FONT_VERT_12S (crisp 13px outlined vertical general name in camp strip) */
	{ 16, 0, 18, 1 }, /* 7: NN_FONT_INK_16   (clean xinwei ink on parchment scroll dialogs) */
	{ 34, 2, 38, 1 }, /* 8: NN_FONT_BOOT_34S (34px bold xinwei boot splash centerpiece title) */
};
static inline const nn_font_style_t *font_style_for(uint8_t slot)
{
	return &g_styles[slot < 9u ? slot : 0u];
}

typedef struct {
	uint32_t key_hash;
	uint8_t used;
	uint8_t slot;
	uint8_t atlas_page;
	int16_t line_h;
	uint16_t ax, ay;
	char *text;
	size_t text_len;
	int bw, bh;
	float meas_w, meas_h;
	uint32_t last_use;
} text_lru_entry_t;

typedef struct {
	int tex_id;
	int cur_x;
	int cur_y;
	int shelf_h;
} font_atlas_page_t;

typedef struct {
	uint32_t cp;
	uint8_t px;
	uint8_t face;
	uint8_t used;
	int16_t xoff, yoff, adv;
	uint16_t w, h;
	uint32_t last_use;
	uint8_t *alpha;
} nn_glyph_t;

static uint32_t g_glyph_clock = 0;
static uint32_t g_recip_lut[256]; /* Fixed-point 16.16 (255 << 16) / oa -> ZERO __aeabi_uidiv on Cortex-A9! */

static text_lru_entry_t g_lru[NN_TEXT_LRU_SLOTS];
static int16_t g_lru_hash[NN_TEXT_HASH_CAP]; /* -1 = empty, -2 = tombstone, >=0 = g_lru index */
static uint32_t g_lru_clock = 0;
static uint32_t g_lru_hits = 0;
static uint32_t g_lru_misses = 0;
static int g_lru_hash_tombstones = 0;
static font_atlas_page_t g_atlas[NN_FONT_ATLAS_PAGES];
static int g_atlas_cur = 0;

static void lru_hash_rebuild(void)
{
	for (int i = 0; i < NN_TEXT_HASH_CAP; i++) g_lru_hash[i] = -1;
	g_lru_hash_tombstones = 0;
	for (int i = 0; i < NN_TEXT_LRU_SLOTS; i++) {
		if (!g_lru[i].used) continue;
		uint32_t b = g_lru[i].key_hash & (NN_TEXT_HASH_CAP - 1u);
		while (g_lru_hash[b] >= 0) b = (b + 1u) & (NN_TEXT_HASH_CAP - 1u);
		g_lru_hash[b] = (int16_t)i;
	}
}

static void lru_hash_remove(int slot_idx, uint32_t h)
{
	uint32_t b = h & (NN_TEXT_HASH_CAP - 1u);
	for (int p = 0; p < NN_TEXT_HASH_CAP; p++) {
		int16_t v = g_lru_hash[b];
		if (v == -1) return;
		if (v == slot_idx) {
			g_lru_hash[b] = -2;
			if (++g_lru_hash_tombstones > 192) lru_hash_rebuild();
			return;
		}
		b = (b + 1u) & (NN_TEXT_HASH_CAP - 1u);
	}
}

static void lru_hash_insert(int slot_idx, uint32_t h)
{
	uint32_t b = h & (NN_TEXT_HASH_CAP - 1u);
	int first_tomb = -1;
	for (int p = 0; p < NN_TEXT_HASH_CAP; p++) {
		int16_t v = g_lru_hash[b];
		if (v == -1) {
			g_lru_hash[first_tomb >= 0 ? (uint32_t)first_tomb : b] = (int16_t)slot_idx;
			return;
		}
		if (v == -2 && first_tomb < 0) first_tomb = (int)b;
		b = (b + 1u) & (NN_TEXT_HASH_CAP - 1u);
	}
	lru_hash_rebuild();
}

static nn_glyph_t g_gcache[NN_GLYPH_CACHE_CAP];
static int g_ttf_loaded = 0;
static int g_ttf2_loaded = 0;

#ifdef NN_HAVE_FREETYPE
static FT_Library g_ft_lib = NULL;
static FT_Face g_ft_face = NULL;
static uint8_t *g_ft_buf = NULL;
static int g_ft_cur_px = 0;
static FT_Face g_ft_face2 = NULL;
static uint8_t *g_ft_buf2 = NULL;
static int g_ft_cur_px2 = 0;
#endif

static uint32_t utf8_next(const char **p, const char *end)
{
	const unsigned char *s = (const unsigned char *)*p;
	const unsigned char *e = (const unsigned char *)end;
	if (s >= e) return 0;
	uint32_t cp;
	if (s[0] < 0x80) { cp = s[0]; *p += 1; return cp; }
	if ((s[0] & 0xE0) == 0xC0 && s + 1 < e) {
		cp = ((uint32_t)(s[0] & 0x1F) << 6) | (s[1] & 0x3F);
		*p += 2; return cp;
	}
	if ((s[0] & 0xF0) == 0xE0 && s + 2 < e) {
		cp = ((uint32_t)(s[0] & 0x0F) << 12) | ((uint32_t)(s[1] & 0x3F) << 6) | (s[2] & 0x3F);
		*p += 3; return cp;
	}
	if ((s[0] & 0xF8) == 0xF0 && s + 3 < e) {
		cp = ((uint32_t)(s[0] & 0x07) << 18) | ((uint32_t)(s[1] & 0x3F) << 12) |
		     ((uint32_t)(s[2] & 0x3F) << 6) | (s[3] & 0x3F);
		*p += 4; return cp;
	}
	*p += 1;
	return '?';
}

static uint32_t hash_run(const char *s, size_t len, uint8_t slot, int lh)
{
	uint32_t h = (2166136261u ^ ((uint32_t)slot << 8) ^ (uint32_t)lh) * 16777619u;
	for (size_t i = 0; i < len; i++) {
		h ^= (uint8_t)s[i];
		h *= 16777619u;
	}
	return h ? h : 1u;
}

static int atlas_ensure_page(int page)
{
	if (g_atlas[page].tex_id > 0) return g_atlas[page].tex_id;
	int tid = nnr_texture_create_atlas(NN_FONT_ATLAS_DIM, NN_FONT_ATLAS_DIM, 0);
	if (tid > 0) {
		g_atlas[page].tex_id = tid;
		g_atlas[page].cur_x = 0;
		g_atlas[page].cur_y = 0;
		g_atlas[page].shelf_h = 0;
	}
	return tid;
}

static void atlas_evict_page_entries(int page)
{
	for (int i = 0; i < NN_TEXT_LRU_SLOTS; i++) {
		if (g_lru[i].used && g_lru[i].atlas_page == (uint8_t)page) {
			free(g_lru[i].text);
			g_lru[i].text = NULL;
			g_lru[i].used = 0;
		}
	}
	lru_hash_rebuild();
}

static int atlas_alloc_rect(int bw, int bh, int *out_page, uint16_t *out_x, uint16_t *out_y)
{
	int pw = bw + 1;
	int ph = bh + 1;
	if (pw > NN_FONT_ATLAS_DIM || ph > NN_FONT_ATLAS_DIM) return -1;

	for (int attempt = 0; attempt < 2; attempt++) {
		int p = g_atlas_cur;
		if (atlas_ensure_page(p) <= 0) return -1;
		font_atlas_page_t *a = &g_atlas[p];
		if (a->cur_x + pw <= NN_FONT_ATLAS_DIM && a->cur_y + ph <= NN_FONT_ATLAS_DIM) {
			*out_page = p;
			*out_x = (uint16_t)a->cur_x;
			*out_y = (uint16_t)a->cur_y;
			a->cur_x += pw;
			if (ph > a->shelf_h) a->shelf_h = ph;
			return 0;
		}
		int next_y = a->cur_y + a->shelf_h;
		if (next_y + ph <= NN_FONT_ATLAS_DIM) {
			*out_page = p;
			*out_x = 0;
			*out_y = (uint16_t)next_y;
			a->cur_x = pw;
			a->cur_y = next_y;
			a->shelf_h = ph;
			return 0;
		}
		/* Current 1024x1024 shelf page is full: pick an unallocated or GPU-idle page first
		 * (with 4 pages, fast gallery/menu scrolling never wraps onto an in-flight GPU page -> 0ms gpuW!). */
		int next_p = -1;
		for (int step = 1; step < NN_FONT_ATLAS_PAGES; step++) {
			int cand = (p + step) % NN_FONT_ATLAS_PAGES;
			if (g_atlas[cand].tex_id <= 0) { next_p = cand; break; }
		}
		if (next_p < 0) {
			for (int step = 1; step < NN_FONT_ATLAS_PAGES; step++) {
				int cand = (p + step) % NN_FONT_ATLAS_PAGES;
				if (!nnp_resource_pending(g_atlas[cand].tex_id)) { next_p = cand; break; }
			}
		}
		if (next_p < 0) next_p = (p + 1) % NN_FONT_ATLAS_PAGES;
		if (g_atlas[next_p].tex_id > 0) {
			if (nnp_resource_pending(g_atlas[next_p].tex_id)) nnr_wait_for_gpu();
			atlas_evict_page_entries(next_p);
			g_atlas[next_p].cur_x = 0;
			g_atlas[next_p].cur_y = 0;
			g_atlas[next_p].shelf_h = 0;
		}
		g_atlas_cur = next_p;
	}
	return -1;
}

void nn_font_begin_frame(void)
{
	/* Shared 2x 1024x1024 CDRAM shelf atlases need zero per-frame texture destruction! */
}

int nn_font_init(const char *ttf_path)
{
	memset(g_lru, 0, sizeof g_lru);
	for (int i = 0; i < NN_TEXT_HASH_CAP; i++) g_lru_hash[i] = -1;
	g_lru_hash_tombstones = 0;
	memset(g_atlas, 0, sizeof g_atlas);
	g_atlas_cur = 0;
	memset(g_gcache, 0, sizeof g_gcache);
	g_glyph_clock = 0;
	g_recip_lut[0] = 0;
	for (uint32_t a = 1u; a < 256u; a++) {
		g_recip_lut[a] = ((255u << 16) + (a >> 1)) / a;
	}
	g_lru_clock = g_lru_hits = g_lru_misses = 0;
	g_ttf_loaded = 0;
	g_ttf2_loaded = 0;

	if (ttf_path && ttf_path[0]) {
		size_t sz = 0;
		uint8_t *buf = (uint8_t *)nn_vfs_read(ttf_path, &sz, 0);
		if (buf && sz > 0) {
#ifdef NN_HAVE_FREETYPE
			if (FT_Init_FreeType(&g_ft_lib) == 0 &&
			    FT_New_Memory_Face(g_ft_lib, buf, (FT_Long)sz, 0, &g_ft_face) == 0) {
				g_ft_buf = buf;
				g_ft_cur_px = 0;
				g_ttf_loaded = 1;
				nn_log("font: FreeType2 CJK loaded %s (%lu KiB)", ttf_path, (unsigned long)(sz / 1024));
				return 0;
			}
			free(buf);
#else
			int rc = nnpk_font_load_slot(0, buf, sz);
			free(buf);
			if (rc == 0) {
				g_ttf_loaded = 1;
				nn_log("font: ab_glyph CJK loaded %s (%lu KiB)", ttf_path, (unsigned long)(sz / 1024));
				return 0;
			}
#endif
		}
	}
	nn_log("font: initialized fallback bitmap rasterizer (512-slot LRU)");
	return 0;
}

int nn_font_load_secondary(const char *ttf_path)
{
	if (!ttf_path || !ttf_path[0]) return -1;
	size_t sz = 0;
	uint8_t *buf = (uint8_t *)nn_vfs_read(ttf_path, &sz, 0);
	if (!buf || sz == 0) { free(buf); return -1; }
#ifdef NN_HAVE_FREETYPE
	if (!g_ft_lib && FT_Init_FreeType(&g_ft_lib) != 0) { free(buf); return -1; }
	if (g_ft_face2) { FT_Done_Face(g_ft_face2); g_ft_face2 = NULL; }
	free(g_ft_buf2); g_ft_buf2 = NULL;
	if (FT_New_Memory_Face(g_ft_lib, buf, (FT_Long)sz, 0, &g_ft_face2) == 0) {
		g_ft_buf2 = buf;
		g_ft_cur_px2 = 0;
		g_ttf2_loaded = 1;
		nn_log("font: FreeType2 calligraphy loaded %s (%lu KiB)", ttf_path, (unsigned long)(sz / 1024));
		return 0;
	}
	free(buf);
	return -1;
#else
	int rc = nnpk_font_load_slot(1, buf, sz);
	free(buf);
	if (rc == 0) {
		g_ttf2_loaded = 1;
		nn_log("font: ab_glyph calligraphy loaded %s (%lu KiB)", ttf_path, (unsigned long)(sz / 1024));
		return 0;
	}
	return -1;
#endif
}

static uint8_t *g_font_alpha_scratch = NULL;
static size_t   g_font_alpha_cap = 0;
static uint8_t *g_font_rgba_scratch = NULL;
static size_t   g_font_rgba_cap = 0;

void nn_font_shutdown(void)
{
	free(g_font_alpha_scratch); g_font_alpha_scratch = NULL; g_font_alpha_cap = 0;
	free(g_font_rgba_scratch);  g_font_rgba_scratch  = NULL; g_font_rgba_cap  = 0;
	for (int i = 0; i < NN_TEXT_LRU_SLOTS; i++) {
		free(g_lru[i].text);
	}
	memset(g_lru, 0, sizeof g_lru);
	for (int i = 0; i < NN_TEXT_HASH_CAP; i++) g_lru_hash[i] = -1;
	g_lru_hash_tombstones = 0;
	for (int p = 0; p < NN_FONT_ATLAS_PAGES; p++) {
		if (g_atlas[p].tex_id > 0) nnr_texture_destroy(g_atlas[p].tex_id);
	}
	memset(g_atlas, 0, sizeof g_atlas);
	g_atlas_cur = 0;
	for (uint32_t i = 0; i < NN_GLYPH_CACHE_CAP; i++)
		free(g_gcache[i].alpha);
	memset(g_gcache, 0, sizeof g_gcache);
	g_ttf_loaded = 0;
	g_ttf2_loaded = 0;
#ifdef NN_HAVE_FREETYPE
	if (g_ft_face2) { FT_Done_Face(g_ft_face2); g_ft_face2 = NULL; }
	free(g_ft_buf2); g_ft_buf2 = NULL;
	if (g_ft_face) { FT_Done_Face(g_ft_face); g_ft_face = NULL; }
	if (g_ft_lib)  { FT_Done_FreeType(g_ft_lib); g_ft_lib = NULL; }
	free(g_ft_buf); g_ft_buf = NULL;
#else
	nnpk_font_unload();
#endif
}

/* Ultra-crisp 8x8 supersampled anti-aliased playing-card suit & star glyphs (♥ ♦ ♠ ♣ ★). */
static int suit_sample_inside(uint32_t cp, float nx, float ny)
{
	float ax = fabsf(nx);
	if (cp == 0x2666u) {
		/* Diamond ♦: graceful concave-faceted jewel */
		float u = ax / 0.72f;
		float v = fabsf(ny) / 0.90f;
		return (powf(u, 0.84f) + powf(v, 0.84f)) <= 1.0f;
	}
	if (cp == 0x2665u) {
		/* Heart ♥: refined classic playing-card heart with crisp cleft & tapered point */
		float dx = ax - 0.405f;
		float dy = ny + 0.30f;
		int in_lobe = (dx * dx + dy * dy) <= (0.415f * 0.415f);
		if (ny < -0.30f) return in_lobe;
		float t = (ny + 0.30f) / 1.16f;
		if (t > 1.0f) return 0;
		float w = 0.815f * powf(1.0f - t, 1.18f) * (1.0f + 0.34f * t * (1.0f - t));
		return in_lobe || (ax <= w);
	}
	if (cp == 0x2660u) {
		/* Spade ♠: sharp spear upper contour + rounded lower lobes + concave flared pedestal */
		float dx = ax - 0.37f;
		float dy = ny - 0.21f;
		int in_lobe = (dx * dx + dy * dy) <= (0.385f * 0.385f);
		if (ny <= 0.21f) {
			float t = (0.21f - ny) / 1.11f;
			if (t > 1.0f) return 0;
			float w = 0.775f * powf(1.0f - t, 1.24f) * (1.0f + 0.28f * t * (1.0f - t));
			return in_lobe || (ax <= w);
		}
		if (in_lobe) return 1;
		if (ny <= 0.89f) {
			float ts = (ny - 0.21f) / 0.68f;
			float sw = 0.095f + 0.31f * powf(ts, 2.6f);
			return ax <= sw;
		}
		return 0;
	}
	if (cp == 0x2663u) {
		/* Club ♣: three cleanly separated circular trefoil lobes + slender concave pedestal */
		float dt_x = nx, dt_y = ny + 0.44f;
		float ds_x = ax - 0.43f, ds_y = ny - 0.08f;
		float dm_x = nx, dm_y = ny + 0.02f;
		if ((dt_x * dt_x + dt_y * dt_y) <= (0.355f * 0.355f)) return 1;
		if ((ds_x * ds_x + ds_y * ds_y) <= (0.355f * 0.355f)) return 1;
		if ((dm_x * dm_x + dm_y * dm_y) <= (0.22f * 0.22f)) return 1;
		if (ny >= 0.08f && ny <= 0.89f) {
			float ts = (ny - 0.08f) / 0.81f;
			float sw = 0.09f + 0.31f * powf(ts, 2.6f);
			return ax <= sw;
		}
		return 0;
	}
	if (cp == 0x2605u) {
		/* 5-point star ★: exact regular star polygon */
		float ang = atan2f(ny, nx) + 1.5707963f;
		float r = sqrtf(nx * nx + ny * ny);
		float sec = fmodf(ang + 6.2831853f, 1.2566371f) - 0.6283185f;
		float a = fabsf(sec);
		/* Line from outer vertex (0, R_out) to inner valley (pi/5, R_in) in polar coordinates */
		const float r_out = 0.90f, r_in = 0.36f, half_sec = 0.62831853f;
		float denom = r_in * sinf(half_sec - a) + r_out * sinf(a);
		float r_edge = (denom > 1e-5f) ? ((r_out * r_in * sinf(half_sec)) / denom) : r_in;
		return r <= r_edge;
	}
	return 0;
}

static int rasterize_suit_glyph(uint32_t cp, int px, nn_glyph_t *e)
{
	if (cp != 0x2665u && cp != 0x2666u && cp != 0x2660u && cp != 0x2663u && cp != 0x2605u)
		return 0;
	int s = px > 9 ? px - 1 : 8;
	uint8_t *buf = (uint8_t *)calloc((size_t)s * (size_t)s, 1);
	if (!buf) return 0;

	/* 8x8 supersampling (64 subsamples/pixel): smooth analytic coverage, cached once per (cp, px). */
	const float inv_s = 2.0f / (float)s;
	for (int y = 0; y < s; y++) {
		for (int x = 0; x < s; x++) {
			int hits = 0;
			for (int sy = 0; sy < 8; sy++) {
				float ny = ((float)y + ((float)sy + 0.5f) * 0.125f) * inv_s - 1.0f;
				for (int sx = 0; sx < 8; sx++) {
					float nx = ((float)x + ((float)sx + 0.5f) * 0.125f) * inv_s - 1.0f;
					hits += suit_sample_inside(cp, nx, ny);
				}
			}
			if (hits > 0) {
				int a = (hits * 255 + 32) / 64;
				if (a > 255) a = 255;
				buf[(size_t)y * (size_t)s + (size_t)x] = (uint8_t)a;
			}
		}
	}

	free(e->alpha);
	e->alpha = buf;
	e->cp = cp;
	e->px = (uint8_t)px;
	e->face = 0;
	e->w = (uint16_t)s;
	e->h = (uint16_t)s;
	e->xoff = 1;
	e->yoff = (int16_t)((px - s) / 2 + 1);
	e->adv = (int16_t)(s + 1);
	e->used = 1;
	return 1;
}

static const nn_glyph_t *get_cached_glyph(uint32_t cp, int px, uint8_t face)
{
	uint8_t eff_face = (face == 1 && g_ttf2_loaded) ? 1u : 0u;
	uint32_t set = (((cp * 2654435761u) ^ ((uint32_t)px * 31u)) ^ ((uint32_t)eff_face << 11)) & (NN_GLYPH_SETS - 1u);
	nn_glyph_t *base = &g_gcache[set * NN_GLYPH_WAYS];
	nn_glyph_t *victim = &base[0];
	uint32_t oldest = 0xffffffffu;
	for (uint32_t w = 0; w < NN_GLYPH_WAYS; w++) {
		nn_glyph_t *cand = &base[w];
		if (cand->used && cand->cp == cp && cand->px == (uint8_t)px && cand->face == eff_face) {
			cand->last_use = ++g_glyph_clock;
			return cand;
		}
		if (!cand->used) { victim = cand; oldest = 0; break; }
		if (cand->last_use < oldest) { oldest = cand->last_use; victim = cand; }
	}
	nn_glyph_t *e = victim;
	e->last_use = ++g_glyph_clock;

	if (rasterize_suit_glyph(cp, px, e)) { e->face = eff_face; return e; }
	if (!g_ttf_loaded && !g_ttf2_loaded) return NULL;

#ifdef NN_HAVE_FREETYPE
	FT_Face ft = (eff_face == 1 && g_ft_face2) ? g_ft_face2 : g_ft_face;
	int *cur_px = (ft == g_ft_face2) ? &g_ft_cur_px2 : &g_ft_cur_px;
	if (!ft) return NULL;
	if (ft == g_ft_face2 && FT_Get_Char_Index(ft, cp) == 0 && g_ft_face) {
		ft = g_ft_face;
		cur_px = &g_ft_cur_px;
	}
	if (*cur_px != px) {
		FT_Set_Pixel_Sizes(ft, 0, (FT_UInt)px);
		*cur_px = px;
	}
	if (FT_Load_Char(ft, cp, FT_LOAD_RENDER | FT_LOAD_NO_BITMAP) != 0) return NULL;
	FT_GlyphSlot gs = ft->glyph;
	free(e->alpha);
	e->alpha = NULL;
	uint16_t w = (uint16_t)gs->bitmap.width;
	uint16_t h = (uint16_t)gs->bitmap.rows;
	if (w > 0 && h > 0 && gs->bitmap.buffer &&
	    gs->bitmap.pixel_mode == FT_PIXEL_MODE_GRAY && gs->bitmap.pitch >= (int)w) {
		e->alpha = (uint8_t *)malloc((size_t)w * (size_t)h);
		if (!e->alpha) { e->used = 0; return NULL; }
		for (uint16_t y = 0; y < h; y++)
			memcpy(e->alpha + (size_t)y * w, gs->bitmap.buffer + (size_t)y * (size_t)gs->bitmap.pitch, w);
	} else {
		w = 0; h = 0;
	}
	e->cp = cp;
	e->px = (uint8_t)px;
	e->face = eff_face;
	e->w = w;
	e->h = h;
	e->xoff = (int16_t)gs->bitmap_left;
	int ascent = (int)((ft->size->metrics.ascender + 32) >> 6);
	int min_asc = (px * 74 + 50) / 100;
	int max_asc = (px * 92 + 50) / 100;
	if (ascent < min_asc || ascent > max_asc) ascent = (px * 82 + 50) / 100;
	e->yoff = (int16_t)(ascent - gs->bitmap_top);
	e->adv = (int16_t)((gs->advance.x + 32) >> 6);
	e->used = 1;
	return e;
#else
	int w = 0, h = 0, xoff = 0, yoff = 0, adv = 0;
	uint8_t stack_buf[64 * 64];
	int rc = nnpk_font_rasterize_slot((int)eff_face, cp, px, &w, &h, &xoff, &yoff, &adv, stack_buf, sizeof stack_buf);
	if (rc < 0) return NULL;
	free(e->alpha);
	e->alpha = NULL;
	if (w > 0 && h > 0) {
		size_t need = (size_t)w * (size_t)h;
		e->alpha = (uint8_t *)malloc(need);
		if (!e->alpha) { e->used = 0; return NULL; }
		if (need <= sizeof stack_buf) {
			memcpy(e->alpha, stack_buf, need);
		} else {
			if (nnpk_font_rasterize_slot((int)eff_face, cp, px, &w, &h, &xoff, &yoff, &adv, e->alpha, need) < 0) {
				free(e->alpha); e->alpha = NULL; e->used = 0; return NULL;
			}
		}
	}
	e->cp = cp;
	e->px = (uint8_t)px;
	e->face = eff_face;
	e->w = (uint16_t)w;
	e->h = (uint16_t)h;
	e->xoff = (int16_t)xoff;
	e->yoff = (int16_t)yoff;
	e->adv = (int16_t)adv;
	e->used = 1;
	return e;
#endif
}

static int is_ignorable_cp(uint32_t cp)
{
	return (cp >= 0xFE00u && cp <= 0xFE0Fu) ||
	       (cp >= 0x200Bu && cp <= 0x200Fu) ||
	       (cp >= 0x202Au && cp <= 0x202Eu) ||
	       cp == 0x2060u || cp == 0xFEFFu || cp == 0x00ADu;
}

static int glyph_advance(uint32_t cp, int px, uint8_t face)
{
	if (is_ignorable_cp(cp)) return 0;
	if (cp == 0x00A0u) cp = ' ';
	const nn_glyph_t *g = get_cached_glyph(cp, px, face);
	if (g) return g->adv;
	if (cp == ' ') return (px * 4) / 10;
	if (cp < 0x80) return (px * 6) / 10;
	return px; /* Full-width CJK square advance */
}

static text_lru_entry_t *lru_find_readonly(const char *utf8, size_t len, uint8_t font_slot, int lh)
{
	if (!utf8 || len == 0) return NULL;
	uint32_t h = hash_run(utf8, len, font_slot, lh);
	uint32_t b = h & (NN_TEXT_HASH_CAP - 1u);
	for (int p = 0; p < NN_TEXT_HASH_CAP; p++) {
		int16_t idx = g_lru_hash[b];
		if (idx == -1) break;
		if (idx >= 0) {
			text_lru_entry_t *e = &g_lru[idx];
			if (e->used && e->key_hash == h && e->slot == font_slot &&
			    e->line_h == lh && e->text_len == len && memcmp(e->text, utf8, len) == 0) {
				return e;
			}
		}
		b = (b + 1u) & (NN_TEXT_HASH_CAP - 1u);
	}
	return NULL;
}

static void measure_run_uncached(const char *utf8, size_t len, uint8_t font_slot,
                                 float tracking, int lh, float *out_w, float *out_h)
{
	const nn_font_style_t *st = font_style_for(font_slot);
	float cur = 0.0f, max_w = 0.0f;
	int lines = 1;
	const char *p = utf8, *end = utf8 + len;
	while (p < end) {
		uint32_t cp = utf8_next(&p, end);
		if (cp == '\n') {
			if (cur > max_w) max_w = cur;
			cur = 0.0f;
			lines++;
			continue;
		}
		if (cp == '\r' || is_ignorable_cp(cp)) continue;
		if (cp == 0x00A0u) cp = ' ';
		cur += (float)glyph_advance(cp, st->px, st->face) + tracking;
	}
	if (cur > max_w) max_w = cur;
	if (out_w) *out_w = max_w + (st->stroke ? 2.0f : 0.0f);
	if (out_h) *out_h = (float)(lines * lh + (st->stroke ? 2 : 0));
}

void nn_font_measure_cb(const char *utf8, size_t len, uint8_t font_slot,
                        float tracking, float line_height,
                        float *out_w, float *out_h, void *userdata)
{
	(void)userdata;
	const nn_font_style_t *st = font_style_for(font_slot);
	int lh = line_height > 0.5f ? (int)(line_height + 0.5f) : st->line_h;
	/* O(1) fast path: skip UTF-8 decode + glyph cache probes completely when run is already in LRU! */
	if (tracking == 0.0f) {
		text_lru_entry_t *hit = lru_find_readonly(utf8, len, font_slot, lh);
		if (hit) {
			if (out_w) *out_w = hit->meas_w;
			if (out_h) *out_h = hit->meas_h;
			return;
		}
	}
	measure_run_uncached(utf8, len, font_slot, tracking, lh, out_w, out_h);
}

static uint8_t *compose_run_rgba(const char *utf8, size_t len, uint8_t font_slot, int lh,
                                 int *out_w, int *out_h, float *out_mw, float *out_mh)
{
	const nn_font_style_t *st = font_style_for(font_slot);
	int pad = st->stroke ? 1 : 0;
	float fw = 0.0f, fh = 0.0f;
	measure_run_uncached(utf8, len, font_slot, 0.0f, lh, &fw, &fh);
	if (out_mw) *out_mw = fw;
	if (out_mh) *out_mh = fh;
	/* Tight width (fw already includes stroke ? 2 : 0) eliminates 1px leftward centering bias */
	int bw = (int)ceilf(fw); if (bw < 2) bw = 2; if (bw > 960) bw = 960;
	int bh = (int)ceilf(fh) + 2; if (bh < 2) bh = 2; if (bh > 508) bh = 508;

	/* Detect vertical 1-char-per-line columns (e.g. "S\nP\n曹\n操", "斗\n地\n主") so narrow
	 * ASCII characters center cleanly inside the column instead of clinging to the left edge. */
	int is_vert_col = 0;
	{
		int line_cnt = 1, cur_cps = 0, max_cps = 0;
		const char *vp = utf8, *vend = utf8 + len;
		while (vp < vend) {
			uint32_t vcp = utf8_next(&vp, vend);
			if (vcp == '\n') {
				if (cur_cps > max_cps) max_cps = cur_cps;
				cur_cps = 0;
				line_cnt++;
			} else if (vcp != '\r' && !is_ignorable_cp(vcp)) {
				cur_cps++;
			}
		}
		if (cur_cps > max_cps) max_cps = cur_cps;
		if (line_cnt >= 2 && max_cps == 1) is_vert_col = 1;
	}
	int inner_w = bw - 2 * pad;
	if (inner_w < 1) inner_w = 1;

	size_t need_a = (size_t)bw * (size_t)bh;
	if (need_a > g_font_alpha_cap) {
		uint8_t *na = (uint8_t *)realloc(g_font_alpha_scratch, need_a);
		if (!na) return NULL;
		g_font_alpha_scratch = na;
		g_font_alpha_cap = need_a;
	}
	uint8_t *alpha = g_font_alpha_scratch;
	memset(alpha, 0, need_a);

	int pen_x = pad, pen_y = pad;
	const char *p = utf8, *end = utf8 + len;
	while (p < end) {
		uint32_t cp = utf8_next(&p, end);
		if (cp == '\n') { pen_x = pad; pen_y += lh; continue; }
		if (cp == '\r' || is_ignorable_cp(cp)) continue;
		if (cp == 0x00A0u) cp = ' ';
		const nn_glyph_t *g = get_cached_glyph(cp, st->px, st->face);
		if (g) {
			int draw_x = pen_x;
			if (is_vert_col && g->adv < inner_w) {
				draw_x = pad + (inner_w - g->adv) / 2;
			}
			if (g->alpha) {
				for (int gy = 0; gy < g->h; gy++) {
					int dy = pen_y + g->yoff + gy;
					if (dy < 0 || dy >= bh) continue;
					for (int gx = 0; gx < g->w; gx++) {
						int dx = draw_x + g->xoff + gx;
						if (dx < 0 || dx >= bw) continue;
						uint8_t a = g->alpha[(size_t)gy * g->w + (size_t)gx];
						uint8_t *d = &alpha[(size_t)dy * (size_t)bw + (size_t)dx];
						if (a > *d) *d = a;
					}
				}
			}
			pen_x += g->adv;
			continue;
		}
		/* Zero-asset deterministic fallback glyph block when no TTF is mounted. */
		int adv = glyph_advance(cp, st->px, st->face);
		if (cp > ' ') {
			int gw = adv - 2; if (gw < 2) gw = 2;
			int gh = st->px - 3; if (gh < 4) gh = 4;
			for (int gy = 1; gy < gh; gy++) {
				int dy = pen_y + gy + 1;
				if (dy < 0 || dy >= bh) continue;
				for (int gx = 0; gx < gw; gx++) {
					int dx = pen_x + gx + 1;
					if (dx < 0 || dx >= bw) continue;
					if (gy == 1 || gy == gh - 1 || gx == 0 || gx == gw - 1 ||
					    (((cp + (uint32_t)gx * 7u + (uint32_t)gy * 13u) & 3u) == 0u)) {
						alpha[(size_t)dy * (size_t)bw + (size_t)dx] = 235;
					}
				}
			}
		}
		pen_x += adv;
	}

	size_t need_rgba = need_a * 4u;
	if (need_rgba > g_font_rgba_cap) {
		uint8_t *nr = (uint8_t *)realloc(g_font_rgba_scratch, need_rgba);
		if (!nr) return NULL;
		g_font_rgba_scratch = nr;
		g_font_rgba_cap = need_rgba;
	}
	uint8_t *rgba = g_font_rgba_scratch;
	memset(rgba, 0, need_rgba);
	for (int y = 0; y < bh; y++) {
		for (int x = 0; x < bw; x++) {
			uint8_t fa = alpha[(size_t)y * (size_t)bw + (size_t)x];
			uint8_t *dst = rgba + ((size_t)y * (size_t)bw + (size_t)x) * 4u;
			if (!st->stroke) {
				if (fa > 0) {
					/* Gentle OLED midtone stem boost (~1.16x) keeps thin CJK strokes razor-sharp at 960x544 */
					uint32_t fa_s = ((uint32_t)fa * 297u + 128u) >> 8;
					dst[0] = 255; dst[1] = 255; dst[2] = 255; dst[3] = fa_s > 255u ? 255u : (uint8_t)fa_s;
				}
			} else {
				/* Crisp 8-neighbor rounded black outline + subtle 1px drop-shadow (Android high-contrast legibility!) */
				uint32_t oa = fa;
				if (x > 0) {
					uint32_t v = alpha[(size_t)y * (size_t)bw + (size_t)(x - 1)];
					if (v > oa) oa = v;
				}
				if (x + 1 < bw) {
					uint32_t v = alpha[(size_t)y * (size_t)bw + (size_t)(x + 1)];
					if (v > oa) oa = v;
				}
				if (y > 0) {
					uint32_t v = alpha[(size_t)(y - 1) * (size_t)bw + (size_t)x];
					if (v > oa) oa = v;
				}
				if (y + 1 < bh) {
					uint32_t v = alpha[(size_t)(y + 1) * (size_t)bw + (size_t)x];
					if (v > oa) oa = v;
				}
				/* Softened 75% diagonal neighbors close corner gaps on slanted Hanzi strokes without bloating! */
				uint32_t dmax = 0;
				if (x > 0 && y > 0) {
					uint32_t v = alpha[(size_t)(y - 1) * (size_t)bw + (size_t)(x - 1)];
					/* Bottom-right drop-shadow bias (source at x-1, y-1) at 86% weight! */
					uint32_t sh = (v * 220u) >> 8;
					if (sh > oa) oa = sh;
				}
				if (x + 1 < bw && y > 0) {
					uint32_t v = alpha[(size_t)(y - 1) * (size_t)bw + (size_t)(x + 1)];
					if (v > dmax) dmax = v;
				}
				if (x > 0 && y + 1 < bh) {
					uint32_t v = alpha[(size_t)(y + 1) * (size_t)bw + (size_t)(x - 1)];
					if (v > dmax) dmax = v;
				}
				if (x + 1 < bw && y + 1 < bh) {
					uint32_t v = alpha[(size_t)(y + 1) * (size_t)bw + (size_t)(x + 1)];
					if (v > dmax) dmax = v;
				}
				dmax = (dmax * 188u) >> 8;
				if (dmax > oa) oa = dmax;
				if (oa > 255u) oa = 255u;
				if (oa > 0u) {
					/* Brightened stem interior (~1.38x) over crisp dark rim using 16.16 reciprocal LUT */
					uint32_t fa_hi = ((uint32_t)fa * 353u) >> 8;
					if (fa_hi > oa) fa_hi = oa;
					uint32_t lum32 = (fa_hi * g_recip_lut[oa] + 32768u) >> 16;
					uint8_t lum = lum32 > 255u ? 255u : (uint8_t)lum32;
					dst[0] = lum; dst[1] = lum; dst[2] = lum; dst[3] = (uint8_t)oa;
				}
			}
		}
	}
	*out_w = bw;
	*out_h = bh;
	return rgba;
}

static text_lru_entry_t *lru_get_or_create(const char *utf8, size_t len, uint8_t font_slot,
                                           float line_height, int allow_create)
{
	if (!utf8 || len == 0) return NULL;
	const nn_font_style_t *st = font_style_for(font_slot);
	int lh = line_height > 0.5f ? (int)(line_height + 0.5f) : st->line_h;
	uint32_t h = hash_run(utf8, len, font_slot, lh);

	/* O(1) hash probe for text run LRU hit (eliminates 512-slot scan x 150+ calls/frame!) */
	uint32_t b = h & (NN_TEXT_HASH_CAP - 1u);
	for (int p = 0; p < NN_TEXT_HASH_CAP; p++) {
		int16_t idx = g_lru_hash[b];
		if (idx == -1) break;
		if (idx >= 0) {
			text_lru_entry_t *e = &g_lru[idx];
			if (e->used && e->key_hash == h && e->slot == font_slot &&
			    e->line_h == lh && e->text_len == len && memcmp(e->text, utf8, len) == 0) {
				e->last_use = ++g_lru_clock;
				g_lru_hits++;
				return e;
			}
		}
		b = (b + 1u) & (NN_TEXT_HASH_CAP - 1u);
	}
	if (!allow_create) return NULL;
	g_lru_misses++;

	int bw = 0, bh = 0;
	float mw = 0.0f, mh = 0.0f;
	uint8_t *rgba = compose_run_rgba(utf8, len, font_slot, lh, &bw, &bh, &mw, &mh);
	if (!rgba) return NULL;

	int page = 0;
	uint16_t ax = 0, ay = 0;
	if (atlas_alloc_rect(bw, bh, &page, &ax, &ay) < 0) {
		return NULL;
	}
	nnr_texture_update_subrect(g_atlas[page].tex_id, (int)ax, (int)ay, bw, bh, rgba);

	int free_idx = -1, lru_idx = 0;
	uint32_t oldest = 0xffffffffu;
	for (int i = 0; i < NN_TEXT_LRU_SLOTS; i++) {
		if (!g_lru[i].used) { free_idx = i; break; }
		if (g_lru[i].last_use < oldest) { oldest = g_lru[i].last_use; lru_idx = i; }
	}

	int pick = free_idx >= 0 ? free_idx : lru_idx;
	text_lru_entry_t *dst = &g_lru[pick];
	if (dst->used) {
		lru_hash_remove(pick, dst->key_hash);
	}
	free(dst->text);
	dst->text = (char *)malloc(len + 1u);
	if (!dst->text) { dst->used = 0; return NULL; }
	memcpy(dst->text, utf8, len);
	dst->text[len] = '\0';
	dst->text_len = len;
	dst->key_hash = h;
	dst->used = 1;
	dst->slot = font_slot;
	dst->atlas_page = (uint8_t)page;
	dst->line_h = (int16_t)lh;
	dst->ax = ax;
	dst->ay = ay;
	dst->bw = bw;
	dst->bh = bh;
	dst->meas_w = mw;
	dst->meas_h = mh;
	dst->last_use = ++g_lru_clock;
	lru_hash_insert(pick, h);
	return dst;
}

void nn_font_prepare_run(const char *utf8, size_t len, uint8_t font_slot, float line_height)
{
	(void)lru_get_or_create(utf8, len, font_slot, line_height, 1);
}

void nn_font_draw_run(const char *utf8, size_t len, uint8_t font_slot, uint8_t align,
                      float x, float y, float box_w, float line_height, uint32_t argb)
{
	/* Strictly lookup-only in-scene (allow_create = 0) so GXM never allocates textures mid-scene! */
	text_lru_entry_t *e = lru_get_or_create(utf8, len, font_slot, line_height, 0);
	if (!e || !e->used) return;
	int tid = g_atlas[e->atlas_page].tex_id;
	if (tid <= 0) return;
	float dx = x;
	if (align == 1 && box_w > 0.5f) dx += (box_w - (float)e->bw) * 0.5f;
	else if (align == 2 && box_w > 0.5f) dx += (box_w - (float)e->bw);
	const float inv = 1.0f / (float)NN_FONT_ATLAS_DIM;
	float u0 = (float)e->ax * inv;
	float v0 = (float)e->ay * inv;
	float u1 = (float)(e->ax + e->bw) * inv;
	float v1 = (float)(e->ay + e->bh) * inv;
	nnr_quad(tid, floorf(dx + 0.5f), floorf(y + 0.5f), (float)e->bw, (float)e->bh,
	         u0, v0, u1, v1, argb);
}

uint32_t nn_font_lru_hits(void) { return g_lru_hits; }
uint32_t nn_font_lru_misses(void) { return g_lru_misses; }
