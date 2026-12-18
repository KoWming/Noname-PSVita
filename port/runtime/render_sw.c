/*
 * render_sw.c -- Desktop Linux 960x544 headless software rasterizer matching render_vita2d.c.
 * Enables pixel-exact visual verification, automated scripted UI replay, and PPM screenshots
 * on Linux without needing a PS Vita or Vita3K GPU.
 */
#include "nn_profile.h"
#include "nn_runtime.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#define SW_MAX_TEX    2048
#define SW_SLOT_MASK  (SW_MAX_TEX - 1)
#define SW_GEN_SHIFT  11

typedef struct {
	int used, gen, w, h, linear;
	uint8_t *rgba;
} sw_tex_t;

static struct {
	int w, h;
	uint32_t *fb;
	float vs, vox, voy;
	int clip_on, cx0, cy0, cx1, cy1;
	int blend_add;
	int draws;
	sw_tex_t tex[SW_MAX_TEX];
} S;

static int g_sw_gen = 1;

static int sw_slot(int id)
{
	int s = id & SW_SLOT_MASK;
	if (s <= 0 || s >= SW_MAX_TEX || id <= 0) return 0;
	if (!S.tex[s].used || S.tex[s].gen != (id >> SW_GEN_SHIFT)) return 0;
	return s;
}

static inline void blend_pixel(int x, int y, uint32_t src_argb)
{
	if (x < 0 || y < 0 || x >= S.w || y >= S.h) return;
	if (S.clip_on && (x < S.cx0 || y < S.cy0 || x >= S.cx1 || y >= S.cy1)) return;
	uint32_t sa = (src_argb >> 24) & 0xffu;
	if (sa == 0) return;
	uint32_t sr = (src_argb >> 16) & 0xffu;
	uint32_t sg = (src_argb >> 8) & 0xffu;
	uint32_t sb = src_argb & 0xffu;
	uint32_t *dstp = &S.fb[(size_t)y * (size_t)S.w + (size_t)x];
	if (S.blend_add) {
		uint32_t d = *dstp;
		uint32_t dr = ((d >> 16) & 0xffu) + ((sr * sa + 127u) / 255u);
		uint32_t dg = ((d >> 8) & 0xffu) + ((sg * sa + 127u) / 255u);
		uint32_t db = (d & 0xffu) + ((sb * sa + 127u) / 255u);
		if (dr > 255u) dr = 255u;
		if (dg > 255u) dg = 255u;
		if (db > 255u) db = 255u;
		*dstp = 0xff000000u | (dr << 16) | (dg << 8) | db;
		return;
	}
	if (sa == 255u) {
		*dstp = 0xff000000u | (sr << 16) | (sg << 8) | sb;
		return;
	}
	uint32_t d = *dstp;
	uint32_t inv = 255u - sa;
	uint32_t dr = (sr * sa + ((d >> 16) & 0xffu) * inv + 127u) / 255u;
	uint32_t dg = (sg * sa + ((d >> 8) & 0xffu) * inv + 127u) / 255u;
	uint32_t db = (sb * sa + (d & 0xffu) * inv + 127u) / 255u;
	*dstp = 0xff000000u | (dr << 16) | (dg << 8) | db;
}

static uint32_t lerp_argb(uint32_t a, uint32_t b, float t)
{
	uint32_t out = 0;
	for (int sh = 0; sh < 32; sh += 8) {
		float va = (float)((a >> sh) & 0xffu);
		float vb = (float)((b >> sh) & 0xffu);
		uint32_t v = (uint32_t)(va + (vb - va) * t + 0.5f);
		if (v > 255u) v = 255u;
		out |= v << sh;
	}
	return out;
}

void nnr_init(int w, int h)
{
	memset(&S, 0, sizeof S);
	S.w = w > 0 ? w : NN_SCREEN_W;
	S.h = h > 0 ? h : NN_SCREEN_H;
	S.vs = 1.0f;
	S.fb = (uint32_t *)calloc((size_t)S.w * (size_t)S.h, sizeof(uint32_t));
}

void nnr_shutdown(void)
{
	for (int i = 1; i < SW_MAX_TEX; i++) {
		free(S.tex[i].rgba);
		S.tex[i].rgba = NULL;
		S.tex[i].used = 0;
	}
	free(S.fb);
	S.fb = NULL;
}

void nnr_ortho(int w, int h)
{
	if (w > 0 && h > 0 && (w != S.w || h != S.h)) {
		free(S.fb);
		S.w = w; S.h = h;
		S.fb = (uint32_t *)calloc((size_t)w * (size_t)h, sizeof(uint32_t));
	}
}

void nnr_begin_frame(uint32_t clear_argb)
{
	nnp_render_begin();
	S.draws = 0;
	S.clip_on = 0;
	S.blend_add = 0;
	if (!S.fb) return;
	uint32_t c = 0xff000000u | (clear_argb & 0x00ffffffu);
	size_t n = (size_t)S.w * (size_t)S.h;
	for (size_t i = 0; i < n; i++) S.fb[i] = c;
}

void nnr_end_frame(void) { nnp_render_submitted(); nnp_render_completed(); }
void nnr_abort_frame(void) { nnp_render_submitted(); nnp_render_completed(); }

int nnr_texture_create(const uint8_t *rgba, int w, int h, int linear)
{
	if (!rgba || w <= 0 || h <= 0) return 0;
	for (int i = 1; i < SW_MAX_TEX; i++) {
		if (S.tex[i].used) continue;
		size_t sz = (size_t)w * (size_t)h * 4u;
		uint8_t *copy = (uint8_t *)malloc(sz);
		if (!copy) return 0;
		memcpy(copy, rgba, sz);
		S.tex[i].used = 1;
		S.tex[i].w = w; S.tex[i].h = h;
		S.tex[i].linear = linear;
		S.tex[i].rgba = copy;
		S.tex[i].gen = ++g_sw_gen;
		int id = (S.tex[i].gen << SW_GEN_SHIFT) | i;
		nnp_texture_created(id, w, h, sz, copy);
		return id;
	}
	return 0;
}

int nnr_texture_create_a8(const uint8_t *alpha, int w, int h, int linear)
{
	if (!alpha || w <= 0 || h <= 0) return 0;
	size_t n = (size_t)w * (size_t)h;
	uint8_t *rgba = (uint8_t *)malloc(n * 4u);
	if (!rgba) return 0;
	for (size_t i = 0; i < n; i++) {
		rgba[i * 4 + 0] = 255;
		rgba[i * 4 + 1] = 255;
		rgba[i * 4 + 2] = 255;
		rgba[i * 4 + 3] = alpha[i];
	}
	int id = nnr_texture_create(rgba, w, h, linear);
	free(rgba);
	return id;
}

/* Exact PowerVR SGX (PS Vita GXM) TwiddleUV: Y in even bits (bit 0), X in odd bits (bit 1),
 * remaining high bits of the larger dimension concatenated above 2 * log2(min(bw, bh)). */
static uint32_t gxm_twiddle_uv(uint32_t xsize, uint32_t ysize, uint32_t xpos, uint32_t ypos)
{
	uint32_t min_dim = xsize;
	uint32_t max_val = ypos;
	if (ysize < xsize) { min_dim = ysize; max_val = xpos; }
	uint32_t tw = 0, src_bit = 1, dst_bit = 1, shift = 0;
	while (src_bit < min_dim) {
		if (ypos & src_bit) tw |= dst_bit;
		if (xpos & src_bit) tw |= (dst_bit << 1);
		src_bit <<= 1;
		dst_bit <<= 2;
		shift++;
	}
	tw |= (max_val >> shift) << (2u * shift);
	return tw;
}

static void decode_bc3_block(const uint8_t blk[16], uint8_t *dst, int dst_stride, int max_w, int max_h)
{
	uint8_t a_lut[8];
	a_lut[0] = blk[0];
	a_lut[1] = blk[1];
	if (a_lut[0] > a_lut[1]) {
		for (int i = 0; i < 6; i++)
			a_lut[2 + i] = (uint8_t)(((6 - i) * a_lut[0] + (1 + i) * a_lut[1] + 3) / 7);
	} else {
		for (int i = 0; i < 4; i++)
			a_lut[2 + i] = (uint8_t)(((4 - i) * a_lut[0] + (1 + i) * a_lut[1] + 2) / 5);
		a_lut[6] = 0;
		a_lut[7] = 255;
	}
	uint64_t abits = 0;
	for (int i = 0; i < 6; i++) abits |= ((uint64_t)blk[2 + i]) << (i * 8);

	uint16_t c0 = (uint16_t)(blk[8] | ((uint16_t)blk[9] << 8));
	uint16_t c1 = (uint16_t)(blk[10] | ((uint16_t)blk[11] << 8));
	uint8_t rgb[4][3];
	rgb[0][0] = (uint8_t)(((c0 >> 11) & 31u) * 255u / 31u);
	rgb[0][1] = (uint8_t)(((c0 >>  5) & 63u) * 255u / 63u);
	rgb[0][2] = (uint8_t)(( c0        & 31u) * 255u / 31u);
	rgb[1][0] = (uint8_t)(((c1 >> 11) & 31u) * 255u / 31u);
	rgb[1][1] = (uint8_t)(((c1 >>  5) & 63u) * 255u / 63u);
	rgb[1][2] = (uint8_t)(( c1        & 31u) * 255u / 31u);
	for (int ch = 0; ch < 3; ch++) {
		rgb[2][ch] = (uint8_t)((2 * rgb[0][ch] + rgb[1][ch] + 1) / 3);
		rgb[3][ch] = (uint8_t)((rgb[0][ch] + 2 * rgb[1][ch] + 1) / 3);
	}
	uint32_t cbits = (uint32_t)blk[12] | ((uint32_t)blk[13] << 8) |
	                 ((uint32_t)blk[14] << 16) | ((uint32_t)blk[15] << 24);
	for (int py = 0; py < 4 && py < max_h; py++) {
		uint8_t *row = dst + (size_t)py * (size_t)dst_stride;
		for (int px = 0; px < 4 && px < max_w; px++) {
			int idx = py * 4 + px;
			uint32_t ci = (cbits >> (idx * 2)) & 3u;
			uint32_t ai = (uint32_t)((abits >> (idx * 3)) & 7u);
			row[px * 4 + 0] = rgb[ci][0];
			row[px * 4 + 1] = rgb[ci][1];
			row[px * 4 + 2] = rgb[ci][2];
			row[px * 4 + 3] = a_lut[ai];
		}
	}
}

int nnr_texture_create_bc3_swizzled(const uint8_t *swizzled_bc3, int pot_w, int pot_h, int linear)
{
	if (!swizzled_bc3 || pot_w < 4 || pot_h < 4 || (pot_w & (pot_w - 1)) != 0 || (pot_h & (pot_h - 1)) != 0)
		return 0;
	uint8_t *rgba = (uint8_t *)malloc((size_t)pot_w * (size_t)pot_h * 4u);
	if (!rgba) return 0;
	uint32_t bw = (uint32_t)pot_w >> 2;
	uint32_t bh = (uint32_t)pot_h >> 2;
	int stride = pot_w * 4;
	for (uint32_t by = 0; by < bh; by++) {
		for (uint32_t bx = 0; bx < bw; bx++) {
			uint32_t tw = gxm_twiddle_uv(bw, bh, bx, by);
			decode_bc3_block(swizzled_bc3 + (size_t)tw * 16u,
			                 rgba + (size_t)(by * 4u) * (size_t)stride + (size_t)(bx * 4u) * 4u,
			                 stride, 4, 4);
		}
	}
	int id = nnr_texture_create(rgba, pot_w, pot_h, linear);
	free(rgba);
	return id;
}

int nnr_texture_create_atlas(int w, int h, int linear)
{
	if (w <= 0 || h <= 0) return 0;
	uint8_t *zero = (uint8_t *)calloc((size_t)w * (size_t)h, 4u);
	if (!zero) return 0;
	int id = nnr_texture_create(zero, w, h, linear);
	free(zero);
	return id;
}

void nnr_texture_update_subrect(int tex, int x, int y, int w, int h, const uint8_t *rgba)
{
	int s = sw_slot(tex);
	if (!s || !rgba || w <= 0 || h <= 0) return;
	if (x < 0 || y < 0 || x + w > S.tex[s].w || y + h > S.tex[s].h) return;
	size_t dst_stride = (size_t)S.tex[s].w * 4u;
	size_t src_stride = (size_t)w * 4u;
	for (int r = 0; r < h; r++) {
		memcpy(S.tex[s].rgba + (size_t)(y + r) * dst_stride + (size_t)x * 4u,
		       rgba + (size_t)r * src_stride, src_stride);
	}
}

void nnr_texture_destroy(int tex)
{
	int s = sw_slot(tex);
	if (!s) return;
	nnp_texture_destroyed(tex);
	free(S.tex[s].rgba);
	memset(&S.tex[s], 0, sizeof S.tex[s]);
}

void nnr_texture_update(int tex, const uint8_t *rgba)
{
	int s = sw_slot(tex);
	if (!s || !rgba) return;
	memcpy(S.tex[s].rgba, rgba, (size_t)S.tex[s].w * (size_t)S.tex[s].h * 4u);
	nnp_texture_updated(tex);
}

void nnr_texture_update_region(int tex, const uint8_t *rgba, int y, int h)
{
	int s = sw_slot(tex);
	if (!s || !rgba || y < 0 || h <= 0 || y + h > S.tex[s].h) return;
	size_t row = (size_t)S.tex[s].w * 4u;
	memcpy(S.tex[s].rgba + (size_t)y * row, rgba, (size_t)h * row);
	nnp_texture_updated(tex);
}

void nnr_set_view(float scale, float ox, float oy) { S.vs = scale; S.vox = ox; S.voy = oy; }
void nnr_set_blend_add(int enabled) { S.blend_add = enabled != 0; }
void nnr_set_clip(int enabled, float x, float y, float w, float h)
{
	S.clip_on = enabled != 0;
	if (!S.clip_on) return;
	S.cx0 = (int)floorf(x * S.vs + S.vox + 0.5f);
	S.cy0 = (int)floorf(y * S.vs + S.voy + 0.5f);
	S.cx1 = (int)floorf((x + w) * S.vs + S.vox + 0.5f);
	S.cy1 = (int)floorf((y + h) * S.vs + S.voy + 0.5f);
}

void nnr_rect(float x, float y, float w, float h, uint32_t color_argb)
{
	if (!S.fb || w <= 0.0f || h <= 0.0f) return;
	int x0 = (int)floorf(x * S.vs + S.vox + 0.5f);
	int y0 = (int)floorf(y * S.vs + S.voy + 0.5f);
	int x1 = (int)floorf((x + w) * S.vs + S.vox + 0.5f);
	int y1 = (int)floorf((y + h) * S.vs + S.voy + 0.5f);
	for (int py = y0; py < y1; py++)
		for (int px = x0; px < x1; px++)
			blend_pixel(px, py, color_argb);
	S.draws++;
}

void nnr_gradient_rect(float x, float y, float w, float h,
                       uint32_t c_tl, uint32_t c_tr, uint32_t c_bl, uint32_t c_br)
{
	if (!S.fb || w <= 0.0f || h <= 0.0f) return;
	int x0 = (int)floorf(x * S.vs + S.vox + 0.5f);
	int y0 = (int)floorf(y * S.vs + S.voy + 0.5f);
	int x1 = (int)floorf((x + w) * S.vs + S.vox + 0.5f);
	int y1 = (int)floorf((y + h) * S.vs + S.voy + 0.5f);
	float fw = (float)(x1 - x0 > 1 ? x1 - x0 - 1 : 1);
	float fh = (float)(y1 - y0 > 1 ? y1 - y0 - 1 : 1);
	for (int py = y0; py < y1; py++) {
		float ty = (float)(py - y0) / fh;
		uint32_t cl = lerp_argb(c_tl, c_bl, ty);
		uint32_t cr = lerp_argb(c_tr, c_br, ty);
		for (int px = x0; px < x1; px++) {
			float tx = (float)(px - x0) / fw;
			blend_pixel(px, py, lerp_argb(cl, cr, tx));
		}
	}
	S.draws++;
}

static inline int sw_is_top_left(float ax, float ay, float bx, float by)
{
	return (ay == by && bx < ax) || (by > ay);
}

void nnr_tri(float x0, float y0, float x1, float y1, float x2, float y2,
             uint32_t c0, uint32_t c1, uint32_t c2)
{
	if (!S.fb) return;
	float vx0 = x0 * S.vs + S.vox, vy0 = y0 * S.vs + S.voy;
	float vx1 = x1 * S.vs + S.vox, vy1 = y1 * S.vs + S.voy;
	float vx2 = x2 * S.vs + S.vox, vy2 = y2 * S.vs + S.voy;
	float area = (vx1 - vx0) * (vy2 - vy0) - (vy1 - vy0) * (vx2 - vx0);
	if (fabsf(area) < 1e-4f) return;
	if (area < 0.0f) {
		float tx = vx1, ty = vy1; vx1 = vx2; vy1 = vy2; vx2 = tx; vy2 = ty;
		uint32_t tc = c1; c1 = c2; c2 = tc;
		area = -area;
	}
	int min_x = (int)floorf(fminf(vx0, fminf(vx1, vx2)));
	int min_y = (int)floorf(fminf(vy0, fminf(vy1, vy2)));
	int max_x = (int)ceilf(fmaxf(vx0, fmaxf(vx1, vx2)));
	int max_y = (int)ceilf(fmaxf(vy0, fmaxf(vy1, vy2)));
	if (min_x < 0) min_x = 0;
	if (min_y < 0) min_y = 0;
	if (max_x > S.w) max_x = S.w;
	if (max_y > S.h) max_y = S.h;
	if (min_x >= max_x || min_y >= max_y) return;

	int same_col = (c0 == c1 && c1 == c2);
	float inv_a = 1.0f / area;
	int tl0 = sw_is_top_left(vx1, vy1, vx2, vy2);
	int tl1 = sw_is_top_left(vx2, vy2, vx0, vy0);
	int tl2 = sw_is_top_left(vx0, vy0, vx1, vy1);

	for (int py = min_y; py < max_y; py++) {
		float fy = (float)py + 0.5f;
		for (int px = min_x; px < max_x; px++) {
			float fx = (float)px + 0.5f;
			float e0 = (vx2 - vx1) * (fy - vy1) - (vy2 - vy1) * (fx - vx1);
			if (e0 < 0.0f || (e0 == 0.0f && !tl0)) continue;
			float e1 = (vx0 - vx2) * (fy - vy2) - (vy0 - vy2) * (fx - vx2);
			if (e1 < 0.0f || (e1 == 0.0f && !tl1)) continue;
			float e2 = (vx1 - vx0) * (fy - vy0) - (vy1 - vy0) * (fx - vx0);
			if (e2 < 0.0f || (e2 == 0.0f && !tl2)) continue;
			uint32_t col = c0;
			if (!same_col) {
				float w0 = e0 * inv_a, w1 = e1 * inv_a, w2 = 1.0f - w0 - w1;
				uint32_t ca = (uint32_t)(((c0 >> 24) & 0xffu) * w0 + ((c1 >> 24) & 0xffu) * w1 + ((c2 >> 24) & 0xffu) * w2 + 0.5f);
				uint32_t cr = (uint32_t)(((c0 >> 16) & 0xffu) * w0 + ((c1 >> 16) & 0xffu) * w1 + ((c2 >> 16) & 0xffu) * w2 + 0.5f);
				uint32_t cg = (uint32_t)(((c0 >>  8) & 0xffu) * w0 + ((c1 >>  8) & 0xffu) * w1 + ((c2 >>  8) & 0xffu) * w2 + 0.5f);
				uint32_t cb = (uint32_t)(( c0        & 0xffu) * w0 + ( c1        & 0xffu) * w1 + ( c2        & 0xffu) * w2 + 0.5f);
				if (ca > 255u) ca = 255u;
				if (cr > 255u) cr = 255u;
				if (cg > 255u) cg = 255u;
				if (cb > 255u) cb = 255u;
				col = (ca << 24) | (cr << 16) | (cg << 8) | cb;
			}
			blend_pixel(px, py, col);
		}
	}
	S.draws++;
}

void nnr_quad(int tex, float x, float y, float w, float h,
              float u0, float v0, float u1, float v1, uint32_t color_argb)
{
	if (!S.fb || w <= 0.0f || h <= 0.0f) return;
	int s = sw_slot(tex);
	if (!s) { nnr_rect(x, y, w, h, color_argb); return; }
	const sw_tex_t *t = &S.tex[s];
	int x0 = (int)floorf(x * S.vs + S.vox + 0.5f);
	int y0 = (int)floorf(y * S.vs + S.voy + 0.5f);
	int x1 = (int)floorf((x + w) * S.vs + S.vox + 0.5f);
	int y1 = (int)floorf((y + h) * S.vs + S.voy + 0.5f);
	uint32_t ta = (color_argb >> 24) & 0xffu;
	uint32_t tr = (color_argb >> 16) & 0xffu;
	uint32_t tg = (color_argb >> 8) & 0xffu;
	uint32_t tb = color_argb & 0xffu;
	int dw = y1 - y0 > 0 ? (x1 - x0) : 0;
	int dh = y1 - y0;
	if (dw <= 0 || dh <= 0) { S.draws++; return; }
	float du = (u1 - u0) * (float)t->w;
	float dv = (v1 - v0) * (float)t->h;
	int use_bilerp = t->linear && (fabsf(fabsf(du) - (float)dw) > 0.5f || fabsf(fabsf(dv) - (float)dh) > 0.5f);
	float inv_dw = 1.0f / (float)dw;
	float inv_dh = 1.0f / (float)dh;
	int tw = t->w, th = t->h;
	int min_sx = (int)floorf((u0 < u1 ? u0 : u1) * (float)tw);
	int max_sx = (int)ceilf((u0 < u1 ? u1 : u0) * (float)tw) - 1;
	int min_sy = (int)floorf((v0 < v1 ? v0 : v1) * (float)th);
	int max_sy = (int)ceilf((v0 < v1 ? v1 : v0) * (float)th) - 1;
	if (min_sx < 0) min_sx = 0;
	if (max_sx >= tw) max_sx = tw - 1;
	if (max_sx < min_sx) max_sx = min_sx;
	if (min_sy < 0) min_sy = 0;
	if (max_sy >= th) max_sy = th - 1;
	if (max_sy < min_sy) max_sy = min_sy;
	for (int py = y0; py < y1; py++) {
		if (py < 0 || py >= S.h) continue;
		float fy = ((float)(py - y0) + 0.5f) * inv_dh;
		float syf = (v0 + (v1 - v0) * fy) * (float)th - 0.5f;
		if (!use_bilerp) {
			int sy = (int)floorf(syf + 0.5f);
			if (sy < min_sy) sy = min_sy; else if (sy > max_sy) sy = max_sy;
			const uint8_t *row = t->rgba + (size_t)sy * (size_t)tw * 4u;
			for (int px = x0; px < x1; px++) {
				if (px < 0 || px >= S.w) continue;
				float fx = ((float)(px - x0) + 0.5f) * inv_dw;
				int sx = (int)floorf((u0 + (u1 - u0) * fx) * (float)tw);
				if (sx < min_sx) sx = min_sx; else if (sx > max_sx) sx = max_sx;
				const uint8_t *p = row + (size_t)sx * 4u;
				uint32_t a = (p[3] * ta + 127u) / 255u;
				if (a == 0) continue;
				uint32_t r = (p[0] * tr + 127u) / 255u;
				uint32_t g = (p[1] * tg + 127u) / 255u;
				uint32_t b = (p[2] * tb + 127u) / 255u;
				blend_pixel(px, py, (a << 24) | (r << 16) | (g << 8) | b);
			}
		} else {
			int sy0 = (int)floorf(syf);
			float wy = syf - (float)sy0;
			int sy1 = sy0 + 1;
			if (sy0 < min_sy) sy0 = min_sy; else if (sy0 > max_sy) sy0 = max_sy;
			if (sy1 < min_sy) sy1 = min_sy; else if (sy1 > max_sy) sy1 = max_sy;
			uint32_t iwy = (uint32_t)(wy * 256.0f + 0.5f);
			if (iwy > 256u) iwy = 256u;
			uint32_t iwy0 = 256u - iwy;
			const uint8_t *row0 = t->rgba + (size_t)sy0 * (size_t)tw * 4u;
			const uint8_t *row1 = t->rgba + (size_t)sy1 * (size_t)tw * 4u;
			for (int px = x0; px < x1; px++) {
				if (px < 0 || px >= S.w) continue;
				float fx = ((float)(px - x0) + 0.5f) * inv_dw;
				float sxf = (u0 + (u1 - u0) * fx) * (float)tw - 0.5f;
				int sx0 = (int)floorf(sxf);
				float wx = sxf - (float)sx0;
				int sx1 = sx0 + 1;
				if (sx0 < min_sx) sx0 = min_sx; else if (sx0 > max_sx) sx0 = max_sx;
				if (sx1 < min_sx) sx1 = min_sx; else if (sx1 > max_sx) sx1 = max_sx;
				uint32_t iwx = (uint32_t)(wx * 256.0f + 0.5f);
				if (iwx > 256u) iwx = 256u;
				uint32_t iwx0 = 256u - iwx;
				uint32_t w00 = (iwx0 * iwy0) >> 8;
				uint32_t w10 = (iwx  * iwy0) >> 8;
				uint32_t w01 = (iwx0 * iwy ) >> 8;
				uint32_t w11 = 256u - w00 - w10 - w01;
				const uint8_t *p00 = row0 + (size_t)sx0 * 4u;
				const uint8_t *p10 = row0 + (size_t)sx1 * 4u;
				const uint8_t *p01 = row1 + (size_t)sx0 * 4u;
				const uint8_t *p11 = row1 + (size_t)sx1 * 4u;
				uint32_t sa = (p00[3] * w00 + p10[3] * w10 + p01[3] * w01 + p11[3] * w11 + 128u) >> 8;
				uint32_t a = (sa * ta + 127u) / 255u;
				if (a == 0) continue;
				uint32_t sr = (p00[0] * w00 + p10[0] * w10 + p01[0] * w01 + p11[0] * w11 + 128u) >> 8;
				uint32_t sg = (p00[1] * w00 + p10[1] * w10 + p01[1] * w01 + p11[1] * w11 + 128u) >> 8;
				uint32_t sb = (p00[2] * w00 + p10[2] * w10 + p01[2] * w01 + p11[2] * w11 + 128u) >> 8;
				uint32_t r = (sr * tr + 127u) / 255u;
				uint32_t g = (sg * tg + 127u) / 255u;
				uint32_t b = (sb * tb + 127u) / 255u;
				blend_pixel(px, py, (a << 24) | (r << 16) | (g << 8) | b);
			}
		}
	}
	S.draws++;
}

void nnr_quad_rot(int tex, float cx, float cy, float w, float h,
                  float u0, float v0, float u1, float v1, uint32_t color_argb,
                  float cs, float sn)
{
	if (!S.fb || w <= 0.0f || h <= 0.0f) return;
	if (fabsf(sn) < 1e-4f && fabsf(cs - 1.0f) < 1e-4f) {
		nnr_quad(tex, cx - w * 0.5f, cy - h * 0.5f, w, h, u0, v0, u1, v1, color_argb);
		return;
	}
	int s = sw_slot(tex);
	if (!s) { nnr_rect(cx - w * 0.5f, cy - h * 0.5f, w, h, color_argb); return; }
	const sw_tex_t *t = &S.tex[s];
	float scx = cx * S.vs + S.vox, scy = cy * S.vs + S.voy;
	float sw = w * S.vs, sh = h * S.vs;
	if (sw <= 0.5f || sh <= 0.5f) { S.draws++; return; }
	float hw = sw * 0.5f, hh = sh * 0.5f;
	float acs = fabsf(cs), asn = fabsf(sn);
	float bx = hw * acs + hh * asn, by = hw * asn + hh * acs;
	int x0 = (int)floorf(scx - bx), x1 = (int)ceilf(scx + bx);
	int y0 = (int)floorf(scy - by), y1 = (int)ceilf(scy + by);
	if (x0 < 0) x0 = 0;
	if (x1 > S.w) x1 = S.w;
	if (y0 < 0) y0 = 0;
	if (y1 > S.h) y1 = S.h;
	uint32_t ta = (color_argb >> 24) & 0xffu;
	uint32_t tr = (color_argb >> 16) & 0xffu;
	uint32_t tg = (color_argb >> 8) & 0xffu;
	uint32_t tb = color_argb & 0xffu;
	int tw = t->w, th = t->h;
	int min_sx = (int)floorf((u0 < u1 ? u0 : u1) * (float)tw);
	int max_sx = (int)ceilf((u0 < u1 ? u1 : u0) * (float)tw) - 1;
	int min_sy = (int)floorf((v0 < v1 ? v0 : v1) * (float)th);
	int max_sy = (int)ceilf((v0 < v1 ? v1 : v0) * (float)th) - 1;
	if (min_sx < 0) min_sx = 0;
	if (max_sx >= tw) max_sx = tw - 1;
	if (max_sx < min_sx) max_sx = min_sx;
	if (min_sy < 0) min_sy = 0;
	if (max_sy >= th) max_sy = th - 1;
	if (max_sy < min_sy) max_sy = min_sy;
	float inv_w = 1.0f / sw, inv_h = 1.0f / sh;
	for (int py = y0; py < y1; py++) {
		float dy = (float)py + 0.5f - scy;
		for (int px = x0; px < x1; px++) {
			float dx = (float)px + 0.5f - scx;
			float lx =  dx * cs + dy * sn;
			float ly = -dx * sn + dy * cs;
			if (lx < -hw || lx > hw || ly < -hh || ly > hh) continue;
			float fx = (lx + hw) * inv_w;
			float fy = (ly + hh) * inv_h;
			float sxf = (u0 + (u1 - u0) * fx) * (float)tw - 0.5f;
			float syf = (v0 + (v1 - v0) * fy) * (float)th - 0.5f;
			int sx0 = (int)floorf(sxf), sy0 = (int)floorf(syf);
			float wx = sxf - (float)sx0, wy = syf - (float)sy0;
			int sx1 = sx0 + 1, sy1 = sy0 + 1;
			if (sx0 < min_sx) sx0 = min_sx; else if (sx0 > max_sx) sx0 = max_sx;
			if (sx1 < min_sx) sx1 = min_sx; else if (sx1 > max_sx) sx1 = max_sx;
			if (sy0 < min_sy) sy0 = min_sy; else if (sy0 > max_sy) sy0 = max_sy;
			if (sy1 < min_sy) sy1 = min_sy; else if (sy1 > max_sy) sy1 = max_sy;
			uint32_t iwx = (uint32_t)(wx * 256.0f + 0.5f); if (iwx > 256u) iwx = 256u;
			uint32_t iwy = (uint32_t)(wy * 256.0f + 0.5f); if (iwy > 256u) iwy = 256u;
			uint32_t iwx0 = 256u - iwx, iwy0 = 256u - iwy;
			uint32_t w00 = (iwx0 * iwy0) >> 8, w10 = (iwx * iwy0) >> 8;
			uint32_t w01 = (iwx0 * iwy)  >> 8, w11 = 256u - w00 - w10 - w01;
			const uint8_t *row0 = t->rgba + (size_t)sy0 * (size_t)tw * 4u;
			const uint8_t *row1 = t->rgba + (size_t)sy1 * (size_t)tw * 4u;
			const uint8_t *p00 = row0 + (size_t)sx0 * 4u, *p10 = row0 + (size_t)sx1 * 4u;
			const uint8_t *p01 = row1 + (size_t)sx0 * 4u, *p11 = row1 + (size_t)sx1 * 4u;
			uint32_t sa = (p00[3] * w00 + p10[3] * w10 + p01[3] * w01 + p11[3] * w11 + 128u) >> 8;
			uint32_t a = (sa * ta + 127u) / 255u;
			if (a == 0) continue;
			uint32_t sr = (p00[0] * w00 + p10[0] * w10 + p01[0] * w01 + p11[0] * w11 + 128u) >> 8;
			uint32_t sg = (p00[1] * w00 + p10[1] * w10 + p01[1] * w01 + p11[1] * w11 + 128u) >> 8;
			uint32_t sb = (p00[2] * w00 + p10[2] * w10 + p01[2] * w01 + p11[2] * w11 + 128u) >> 8;
			uint32_t r = (sr * tr + 127u) / 255u;
			uint32_t g = (sg * tg + 127u) / 255u;
			uint32_t b = (sb * tb + 127u) / 255u;
			blend_pixel(px, py, (a << 24) | (r << 16) | (g << 8) | b);
		}
	}
	S.draws++;
}

void nnr_bezier_strip(float x0, float y0, float cx, float cy, float x1, float y1,
                      float half_width, uint32_t c_start, uint32_t c_end, int segments)
{
	if (!S.fb || half_width <= 0.0f) return;
	(void)segments;
	/* True continuous triangle-strip quad ribbon matching render_vita2d.c (zero dotted beads!). */
	float ax0 = x0 * S.vs + S.vox, ay0 = y0 * S.vs + S.voy;
	float acx = cx * S.vs + S.vox, acy = cy * S.vs + S.voy;
	float ax1 = x1 * S.vs + S.vox, ay1 = y1 * S.vs + S.voy;
	float approx_len = hypotf(acx - ax0, acy - ay0) + hypotf(ax1 - acx, ay1 - acy);
	int segs = (int)(approx_len / 12.0f);
	if (segs < 24) segs = 24;
	if (segs > 96) segs = 96;
	float hw_px = half_width * S.vs;
	if (hw_px < 1.0f) hw_px = 1.0f;

	float lx[97], ly[97], rx[97], ry[97];
	uint32_t cols[97];
	for (int i = 0; i <= segs; i++) {
		float t = (float)i / (float)segs;
		float u = 1.0f - t;
		float px = u * u * ax0 + 2.0f * u * t * acx + t * t * ax1;
		float py = u * u * ay0 + 2.0f * u * t * acy + t * t * ay1;
		float tx = 2.0f * u * (acx - ax0) + 2.0f * t * (ax1 - acx);
		float ty = 2.0f * u * (acy - ay0) + 2.0f * t * (ay1 - acy);
		float tl = hypotf(tx, ty);
		if (tl < 1e-4f) { tx = 1.0f; ty = 0.0f; tl = 1.0f; }
		float nx = -ty / tl, ny = tx / tl;
		float w = hw_px * (0.28f + 0.72f * sinf(t * 3.14159265f));
		lx[i] = px + nx * w; ly[i] = py + ny * w;
		rx[i] = px - nx * w; ry[i] = py - ny * w;
		cols[i] = lerp_argb(c_start, c_end, t);
	}
	for (int i = 0; i < segs; i++) {
		float minx = fminf(fminf(lx[i], rx[i]), fminf(lx[i + 1], rx[i + 1]));
		float maxx = fmaxf(fmaxf(lx[i], rx[i]), fmaxf(lx[i + 1], rx[i + 1]));
		float miny = fminf(fminf(ly[i], ry[i]), fminf(ly[i + 1], ry[i + 1]));
		float maxy = fmaxf(fmaxf(ly[i], ry[i]), fmaxf(ly[i + 1], ry[i + 1]));
		int ix0 = (int)floorf(minx), ix1 = (int)ceilf(maxx);
		int iy0 = (int)floorf(miny), iy1 = (int)ceilf(maxy);
		float bx0 = (lx[i] + rx[i]) * 0.5f, by0 = (ly[i] + ry[i]) * 0.5f;
		float bx1 = (lx[i + 1] + rx[i + 1]) * 0.5f, by1 = (ly[i + 1] + ry[i + 1]) * 0.5f;
		float vx = bx1 - bx0, vy = by1 - by0;
		float vlen2 = vx * vx + vy * vy;
		if (vlen2 < 1e-4f) continue;
		float w0 = hypotf(lx[i] - bx0, ly[i] - by0);
		float w1 = hypotf(lx[i + 1] - bx1, ly[i + 1] - by1);
		uint32_t col = cols[i];
		uint8_t base_a = (uint8_t)(col >> 24);
		uint32_t rgb = col & 0x00ffffffu;
		for (int py = iy0; py <= iy1; py++) {
			for (int px = ix0; px <= ix1; px++) {
				float proj = ((px - bx0) * vx + (py - by0) * vy) / vlen2;
				if (proj < 0.0f || proj > 1.0f) continue;
				float qx = bx0 + proj * vx, qy = by0 + proj * vy;
				float dist = hypotf((float)px - qx, (float)py - qy);
				float w = w0 + (w1 - w0) * proj;
				if (dist > w) continue;
				float edge = 1.0f - (dist / (w + 0.001f));
				float fall = edge * edge;
				uint8_t a = (uint8_t)((float)base_a * fall);
				if (a > 0) blend_pixel(px, py, ((uint32_t)a << 24) | rgb);
			}
		}
	}
	S.draws++;
}

void nnr_line_thick(float x0, float y0, float x1, float y1,
                    float thick, uint32_t c0, uint32_t c1)
{
	if (!S.fb || thick <= 0.0f) return;
	float ax0 = x0 * S.vs + S.vox, ay0 = y0 * S.vs + S.voy;
	float ax1 = x1 * S.vs + S.vox, ay1 = y1 * S.vs + S.voy;
	float dx = ax1 - ax0, dy = ay1 - ay0;
	float len2 = dx * dx + dy * dy;
	if (len2 < 1e-4f) return;
	float half = thick * S.vs * 0.5f;
	float pad = half + 1.5f;
	int ix0 = (int)floorf((ax0 < ax1 ? ax0 : ax1) - pad);
	int ix1 = (int)ceilf((ax0 > ax1 ? ax0 : ax1) + pad);
	int iy0 = (int)floorf((ay0 < ay1 ? ay0 : ay1) - pad);
	int iy1 = (int)ceilf((ay0 > ay1 ? ay0 : ay1) + pad);
	if (ix0 < 0) ix0 = 0;
	if (iy0 < 0) iy0 = 0;
	if (ix1 > S.w) ix1 = S.w;
	if (iy1 > S.h) iy1 = S.h;
	float inv_len2 = 1.0f / len2;
	for (int py = iy0; py < iy1; py++) {
		float fy = (float)py + 0.5f - ay0;
		for (int px = ix0; px < ix1; px++) {
			float fx = (float)px + 0.5f - ax0;
			float t = (fx * dx + fy * dy) * inv_len2;
			if (t < 0.0f) t = 0.0f;
			else if (t > 1.0f) t = 1.0f;
			float rx = fx - t * dx, ry = fy - t * dy;
			float dist = sqrtf(rx * rx + ry * ry);
			if (dist > half + 1.0f) continue;
			float cov = (dist <= half) ? 1.0f : (1.0f - (dist - half));
			if (cov <= 0.0f) continue;
			uint32_t col = lerp_argb(c0, c1, t);
			uint8_t a = (uint8_t)((float)((col >> 24) & 0xffu) * cov + 0.5f);
			if (a > 0) blend_pixel(px, py, ((uint32_t)a << 24) | (col & 0x00ffffffu));
		}
	}
	S.draws++;
}

void nnr_nineslice_glow(int tex, float x, float y, float w, float h,
                        float border, uint32_t color_argb)
{
	if (!S.fb || w <= 0.0f || h <= 0.0f) return;
	if (!sw_slot(tex) || border <= 0.0f) {
		nnr_rect(x, y, w, h, color_argb);
		return;
	}
	float b = border;
	if (b * 2.0f > w) b = w * 0.5f;
	if (b * 2.0f > h) b = h * 0.5f;
	float xs[4] = { x, x + b, x + w - b, x + w };
	float ys[4] = { y, y + b, y + h - b, y + h };
	float us[4] = { 0.0f, 0.333333f, 0.666667f, 1.0f };
	float vs[4] = { 0.0f, 0.333333f, 0.666667f, 1.0f };
	for (int r = 0; r < 3; r++)
		for (int c = 0; c < 3; c++)
			nnr_quad(tex, xs[c], ys[r], xs[c + 1] - xs[c], ys[r + 1] - ys[r],
			         us[c], vs[r], us[c + 1], vs[r + 1], color_argb);
}

void nnr_flush(void) {}
void nnr_set_vblank(int on) { (void)on; }
void nnr_set_batching(int enabled) { (void)enabled; }
int nnr_batching(void) { return 1; }
int nnr_draw_calls(void) { return S.draws; }
int nnr_batch_calls(void) { return 0; }
int nnr_batch_quads(void) { return 0; }
int nnr_width(void) { return S.w; }
int nnr_height(void) { return S.h; }
int nnr_wait_for_gpu(void) { return 1; }
int nnr_restart_renderer(void) { return 0; }
int nnr_renderer_restarts(void) { return 0; }
int nnr_is_background_paused(void) { return 0; }
int nnr_consume_resume_refresh(void) { return 0; }
uint32_t *nnr_framebuffer(void) { return S.fb; }
