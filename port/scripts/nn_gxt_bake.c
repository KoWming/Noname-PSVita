/*
 * nn_gxt_bake.c -- Fast high-quality PowerVR SGX (PS Vita GXM) Swizzled BC3/DXT5 encoder.
 *
 * Compiled as a shared library (libnngxt.so) or CLI for port/scripts/bake_ui_art_gxt.py.
 * Features:
 *   - Dual-mode BC3 alpha encoder (chooses optimal 8-level vs 6-level+0/255 mode per 4x4 block -> 0 alpha halos!)
 *   - Alpha-weighted principal-axis RGB565 endpoint fitting + 2-pass least-squares refinement
 *   - Exact PowerVR SGX543 TwiddleUV block swizzling (Y in even bits, X in odd bits, POT block grid)
 */
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define NNTX_MAGIC   0x58544E4Eu /* "NNTX" */
#define NNTX_FMT_BC3 1u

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

static inline uint16_t pack_rgb565(int r, int g, int b)
{
	if (r < 0) r = 0; else if (r > 255) r = 255;
	if (g < 0) g = 0; else if (g > 255) g = 255;
	if (b < 0) b = 0; else if (b > 255) b = 255;
	uint16_t r5 = (uint16_t)((r * 31 + 127) / 255);
	uint16_t g6 = (uint16_t)((g * 63 + 127) / 255);
	uint16_t b5 = (uint16_t)((b * 31 + 127) / 255);
	return (uint16_t)((r5 << 11) | (g6 << 5) | b5);
}

static inline void unpack_rgb565(uint16_t c, int *r, int *g, int *b)
{
	*r = (int)(((c >> 11) & 31u) * 255u / 31u);
	*g = (int)(((c >>  5) & 63u) * 255u / 63u);
	*b = (int)(( c        & 31u) * 255u / 31u);
}

static uint32_t eval_alpha_mode(const uint8_t alphas[16], uint8_t a0, uint8_t a1, uint64_t *out_bits)
{
	uint8_t lut[8];
	lut[0] = a0;
	lut[1] = a1;
	if (a0 > a1) {
		for (int i = 0; i < 6; i++)
			lut[2 + i] = (uint8_t)(((6 - i) * a0 + (1 + i) * a1 + 3) / 7);
	} else {
		for (int i = 0; i < 4; i++)
			lut[2 + i] = (uint8_t)(((4 - i) * a0 + (1 + i) * a1 + 2) / 5);
		lut[6] = 0;
		lut[7] = 255;
	}
	uint32_t err = 0;
	uint64_t bits = 0;
	for (int p = 0; p < 16; p++) {
		int a = alphas[p];
		int best_i = 0, best_d = 1 << 20;
		for (int i = 0; i < 8; i++) {
			int d = a - (int)lut[i];
			int d2 = d * d;
			if (d2 < best_d) { best_d = d2; best_i = i; }
		}
		err += (uint32_t)best_d;
		bits |= ((uint64_t)(best_i & 7)) << (p * 3);
	}
	*out_bits = bits;
	return err;
}

static void encode_bc3_block(const uint8_t px[16 * 4], uint8_t out[16])
{
	/* 1. Alpha block (dual 8-level vs 6-level+0/255 optimal selection) */
	uint8_t alphas[16];
	int min_a = 255, max_a = 0;
	int min_mid = 255, max_mid = 0, has_mid = 0;
	for (int i = 0; i < 16; i++) {
		int a = px[i * 4 + 3];
		alphas[i] = (uint8_t)a;
		if (a < min_a) min_a = a;
		if (a > max_a) max_a = a;
		if (a > 0 && a < 255) {
			if (a < min_mid) min_mid = a;
			if (a > max_mid) max_mid = a;
			has_mid = 1;
		}
	}
	uint8_t best_a0 = (uint8_t)max_a, best_a1 = (uint8_t)min_a;
	uint64_t best_abits = 0;
	if (min_a == max_a) {
		best_a0 = best_a1 = (uint8_t)min_a;
		best_abits = 0;
	} else {
		uint64_t b8 = 0;
		uint32_t e8 = eval_alpha_mode(alphas, (uint8_t)max_a, (uint8_t)min_a, &b8);
		best_abits = b8;
		if (min_a == 0 || max_a == 255) {
			uint8_t m0 = has_mid ? (uint8_t)min_mid : 0;
			uint8_t m1 = has_mid ? (uint8_t)max_mid : 255;
			if (m0 > m1) { uint8_t t = m0; m0 = m1; m1 = t; }
			uint64_t b6 = 0;
			uint32_t e6 = eval_alpha_mode(alphas, m0, m1, &b6);
			if (e6 < e8) { best_a0 = m0; best_a1 = m1; best_abits = b6; }
		}
	}
	out[0] = best_a0;
	out[1] = best_a1;
	for (int i = 0; i < 6; i++) out[2 + i] = (uint8_t)((best_abits >> (i * 8)) & 0xffu);

	/* 2. Color block: ignore a==0 transparent pixels so invisible RGB never pollutes glowing edges */
	float mr = 0.0f, mg = 0.0f, mb = 0.0f, wsum = 0.0f;
	int vis_n = 0;
	int min_r = 255, max_r = 0, min_g = 255, max_g = 0, min_b = 255, max_b = 0;
	for (int i = 0; i < 16; i++) {
		int a = px[i * 4 + 3];
		if (a == 0) continue;
		int r = px[i * 4 + 0], g = px[i * 4 + 1], b = px[i * 4 + 2];
		float w = (float)a * (1.0f / 255.0f);
		mr += r * w; mg += g * w; mb += b * w; wsum += w;
		if (r < min_r) min_r = r; if (r > max_r) max_r = r;
		if (g < min_g) min_g = g; if (g > max_g) max_g = g;
		if (b < min_b) min_b = b; if (b > max_b) max_b = b;
		vis_n++;
	}
	if (vis_n == 0) {
		memset(out + 8, 0, 8);
		return;
	}
	mr /= wsum; mg /= wsum; mb /= wsum;

	/* Principal axis via covariance + 4 power iterations */
	float cov[6] = { 0 }; /* rr, rg, rb, gg, gb, bb */
	for (int i = 0; i < 16; i++) {
		int a = px[i * 4 + 3];
		if (a == 0) continue;
		float w = (float)a * (1.0f / 255.0f);
		float dr = (float)px[i * 4 + 0] - mr;
		float dg = (float)px[i * 4 + 1] - mg;
		float db = (float)px[i * 4 + 2] - mb;
		cov[0] += w * dr * dr; cov[1] += w * dr * dg; cov[2] += w * dr * db;
		cov[3] += w * dg * dg; cov[4] += w * dg * db; cov[5] += w * db * db;
	}
	float ax = (float)(max_r - min_r), ay = (float)(max_g - min_g), az = (float)(max_b - min_b);
	if (ax == 0.0f && ay == 0.0f && az == 0.0f) { ax = 1.0f; ay = 1.0f; az = 1.0f; }
	for (int it = 0; it < 4; it++) {
		float nx = cov[0] * ax + cov[1] * ay + cov[2] * az;
		float ny = cov[1] * ax + cov[3] * ay + cov[4] * az;
		float nz = cov[2] * ax + cov[4] * ay + cov[5] * az;
		float len = sqrtf(nx * nx + ny * ny + nz * nz);
		if (len > 1e-5f) { ax = nx / len; ay = ny / len; az = nz / len; }
	}

	float min_p = 1e30f, max_p = -1e30f;
	int lo_i = 0, hi_i = 0;
	for (int i = 0; i < 16; i++) {
		if (px[i * 4 + 3] == 0) continue;
		float p = (px[i * 4 + 0] - mr) * ax + (px[i * 4 + 1] - mg) * ay + (px[i * 4 + 2] - mb) * az;
		if (p < min_p) { min_p = p; lo_i = i; }
		if (p > max_p) { max_p = p; hi_i = i; }
	}
	uint16_t c0 = pack_rgb565(px[hi_i * 4 + 0], px[hi_i * 4 + 1], px[hi_i * 4 + 2]);
	uint16_t c1 = pack_rgb565(px[lo_i * 4 + 0], px[lo_i * 4 + 1], px[lo_i * 4 + 2]);

	/* 2-pass least-squares endpoint refinement */
	for (int pass = 0; pass < 2; pass++) {
		if (c0 < c1) { uint16_t t = c0; c0 = c1; c1 = t; }
		int pr[4], pg[4], pb[4];
		unpack_rgb565(c0, &pr[0], &pg[0], &pb[0]);
		unpack_rgb565(c1, &pr[1], &pg[1], &pb[1]);
		pr[2] = (2 * pr[0] + pr[1] + 1) / 3; pg[2] = (2 * pg[0] + pg[1] + 1) / 3; pb[2] = (2 * pb[0] + pb[1] + 1) / 3;
		pr[3] = (pr[0] + 2 * pr[1] + 1) / 3; pg[3] = (pg[0] + 2 * pg[1] + 1) / 3; pb[3] = (pb[0] + 2 * pb[1] + 1) / 3;

		static const float w0_tbl[4] = { 1.0f, 0.0f, 2.0f / 3.0f, 1.0f / 3.0f };
		float aa = 0.0f, ab = 0.0f, bb = 0.0f;
		float xr = 0.0f, xg = 0.0f, xb = 0.0f;
		float yr = 0.0f, yg = 0.0f, yb = 0.0f;
		for (int i = 0; i < 16; i++) {
			int a = px[i * 4 + 3];
			if (a == 0) continue;
			int r = px[i * 4 + 0], g = px[i * 4 + 1], b = px[i * 4 + 2];
			int bi = 0, bd = 1 << 30;
			for (int k = 0; k < 4; k++) {
				int dr = r - pr[k], dg = g - pg[k], db = b - pb[k];
				int d = dr * dr * 3 + dg * dg * 6 + db * db; /* perceptual luma weights */
				if (d < bd) { bd = d; bi = k; }
			}
			float wa = w0_tbl[bi], wb = 1.0f - wa;
			float pw = (float)a * (1.0f / 255.0f);
			aa += pw * wa * wa; ab += pw * wa * wb; bb += pw * wb * wb;
			xr += pw * wa * r; xg += pw * wa * g; xb += pw * wa * b;
			yr += pw * wb * r; yg += pw * wb * g; yb += pw * wb * b;
		}
		float det = aa * bb - ab * ab;
		if (det > 1e-4f) {
			float inv = 1.0f / det;
			int r0 = (int)lroundf(( bb * xr - ab * yr) * inv);
			int g0 = (int)lroundf(( bb * xg - ab * yg) * inv);
			int b0 = (int)lroundf(( bb * xb - ab * yb) * inv);
			int r1 = (int)lroundf((-ab * xr + aa * yr) * inv);
			int g1 = (int)lroundf((-ab * xg + aa * yg) * inv);
			int b1 = (int)lroundf((-ab * xb + aa * yb) * inv);
			c0 = pack_rgb565(r0, g0, b0);
			c1 = pack_rgb565(r1, g1, b1);
		}
	}

	if (c0 < c1) { uint16_t t = c0; c0 = c1; c1 = t; }
	int pr[4], pg[4], pb[4];
	unpack_rgb565(c0, &pr[0], &pg[0], &pb[0]);
	unpack_rgb565(c1, &pr[1], &pg[1], &pb[1]);
	pr[2] = (2 * pr[0] + pr[1] + 1) / 3; pg[2] = (2 * pg[0] + pg[1] + 1) / 3; pb[2] = (2 * pb[0] + pb[1] + 1) / 3;
	pr[3] = (pr[0] + 2 * pr[1] + 1) / 3; pg[3] = (pg[0] + 2 * pg[1] + 1) / 3; pb[3] = (pb[0] + 2 * pb[1] + 1) / 3;

	uint32_t cbits = 0;
	for (int i = 0; i < 16; i++) {
		int r = px[i * 4 + 0], g = px[i * 4 + 1], b = px[i * 4 + 2];
		int bi = 0, bd = 1 << 30;
		for (int k = 0; k < 4; k++) {
			int dr = r - pr[k], dg = g - pg[k], db = b - pb[k];
			int d = dr * dr * 3 + dg * dg * 6 + db * db;
			if (d < bd) { bd = d; bi = k; }
		}
		cbits |= ((uint32_t)bi) << (i * 2);
	}
	/* If c0 == c1, all 4 indices are identical in 4-color mode (c0 > c1) or 3-color mode; index 0 is always c0. */
	if (c0 == c1) cbits = 0;
	out[8]  = (uint8_t)(c0 & 0xffu);
	out[9]  = (uint8_t)(c0 >> 8);
	out[10] = (uint8_t)(c1 & 0xffu);
	out[11] = (uint8_t)(c1 >> 8);
	out[12] = (uint8_t)(cbits & 0xffu);
	out[13] = (uint8_t)((cbits >> 8) & 0xffu);
	out[14] = (uint8_t)((cbits >> 16) & 0xffu);
	out[15] = (uint8_t)((cbits >> 24) & 0xffu);
}

/* Exported C API for Python ctypes: encodes orig_w x orig_h RGBA into POT pot_w x pot_h
 * PowerVR SGX swizzled BC3 buffer (`out_buf` must be at least 24 + pot_w * pot_h bytes). */
int nn_encode_gxt_bc3(const uint8_t *rgba, int orig_w, int orig_h, int pot_w, int pot_h, uint8_t *out_buf)
{
	if (!rgba || !out_buf || orig_w <= 0 || orig_h <= 0 ||
	    pot_w < 4 || pot_h < 4 || (pot_w & (pot_w - 1)) != 0 || (pot_h & (pot_h - 1)) != 0)
		return -1;
	uint32_t data_bytes = (uint32_t)pot_w * (uint32_t)pot_h;
	uint32_t hdr[6] = {
		NNTX_MAGIC,
		(uint32_t)(uint16_t)orig_w | ((uint32_t)(uint16_t)orig_h << 16),
		(uint32_t)(uint16_t)pot_w  | ((uint32_t)(uint16_t)pot_h  << 16),
		NNTX_FMT_BC3,
		data_bytes,
		0u
	};
	memcpy(out_buf, hdr, 24);
	uint8_t *dst = out_buf + 24;
	uint32_t bw = (uint32_t)pot_w >> 2;
	uint32_t bh = (uint32_t)pot_h >> 2;
	for (uint32_t by = 0; by < bh; by++) {
		for (uint32_t bx = 0; bx < bw; bx++) {
			uint8_t blk_px[16 * 4];
			int has_any = 0;
			for (int py = 0; py < 4; py++) {
				int sy = (int)(by * 4u) + py;
				int cy = sy < orig_h ? sy : (orig_h - 1);
				for (int px = 0; px < 4; px++) {
					int sx = (int)(bx * 4u) + px;
					int cx = sx < orig_w ? sx : (orig_w - 1);
					uint8_t *d = &blk_px[(py * 4 + px) * 4];
					if (sx < orig_w && sy < orig_h) {
						const uint8_t *s = rgba + ((size_t)cy * (size_t)orig_w + (size_t)cx) * 4u;
						d[0] = s[0]; d[1] = s[1]; d[2] = s[2]; d[3] = s[3];
						if (d[3]) has_any = 1;
					} else {
						/* Clamp edge RGB with alpha=0 in POT padding so linear border never bleeds dark */
						const uint8_t *s = rgba + ((size_t)cy * (size_t)orig_w + (size_t)cx) * 4u;
						d[0] = s[0]; d[1] = s[1]; d[2] = s[2]; d[3] = 0;
					}
				}
			}
			uint32_t tw = gxm_twiddle_uv(bw, bh, bx, by);
			if (!has_any) {
				memset(dst + (size_t)tw * 16u, 0, 16);
			} else {
				encode_bc3_block(blk_px, dst + (size_t)tw * 16u);
			}
		}
	}
	return (int)(24u + data_bytes);
}
