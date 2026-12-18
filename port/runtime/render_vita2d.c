/*
 * render_vita2d.c -- Hardened PS Vita vita2d/SceGxm renderer for Noname (Scheme A).
 *
 * Incorporates all real-hardware Vita safeguards proven in RogueFable3:
 *  - Zero external plugins (uses libvita2d.a prebuilt GXM shaders; no libshacccg.suprx)
 *  - Textures allocated in GPU-mapped LPDDR2 (SCE_KERNEL_MEMBLOCK_TYPE_USER_RW)
 *  - Explicit zeroing of libvita2d's uninitialized gxm_rtgt & depth_UID fields
 *  - 1 MiB vita2d temp pool + 4-slot GPU-mapped rotating vertex ring (1 MiB)
 *  - SceGxmNotification hardware fragment completion + 4-slot dynamic texture ring
 *  - Deferred GPU texture free queue (256 slots) + generation-tagged handles (MAX_TEX=1024)
 *  - Linker-wrapped sceGxmBeginScene/EndScene/DisplayQueueAddEntry + LiveArea pause/resume
 *    + persistent MMU texture map table for full GXM context restart recovery
 *  - Hardware stencil clipping + adjacent quad batching (up to 512 quads / draw)
 *  - Scheme A extended primitives: 4-corner gradient rect, quadratic bezier glow strip,
 *    and 9-slice glow box (replacing CSS box-shadow)
 */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <psp2/display.h>
#include <psp2/gxm.h>
#ifdef __vita__
#include <psp2/appmgr.h>
#include <psp2/kernel/sysmem.h>
#include <psp2/kernel/threadmgr.h>
#endif
#include <vita2d.h>

#include "nn_profile.h"
#include "nn_runtime.h"

#define MAX_TEX          2048
#define TEX_SLOT_MASK    (MAX_TEX - 1)
#define TEX_GEN_SHIFT    11
#define BATCH_QUADS      512
#define HELPER_POOL_MIN  128u

#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
#define VTX_RING_SLOTS     4u
#define VTX_RING_SLICE     (256u * 1024u)
#define VTX_RING_TOTAL     (VTX_RING_SLOTS * VTX_RING_SLICE)
#define TEX_RING_MAX       4
#define DEFERRED_FREE_MAX  256
#define NN_GXM_RESTART_STREAK 30
#endif

typedef struct {
	float x0, y0, x1, y1, u0, v0, u1, v1;
} quad_part_t;

typedef struct {
	int used, w, h;
	int gen;
	int linear;
	uint8_t is_cdram;
	uint8_t is_bc3;
	uint8_t is_atlas;
	size_t data_bytes;
	vita2d_texture *t;
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	vita2d_texture *ring[TEX_RING_MAX];
	uint32_t ring_used[TEX_RING_MAX];
	void *ring_map_base[TEX_RING_MAX];
	size_t ring_map_size[TEX_RING_MAX];
	uint8_t ring_mapped[TEX_RING_MAX];
	int ring_idx;
#endif
} tex_t;

#define TRI_BATCH_VERTS 1536

static struct {
	float vs, vox, voy;
	int w, h;
	int clip_on, hw_stencil_valid, stencil_dirty, stencil_frame_init, clip_x0, clip_y0, clip_x1, clip_y1;
	int blend_add;
	tex_t tex[MAX_TEX];
	int draws, in_frame;
	int batching, batch_frame, pool_pending, vblank;
	int batch_count, batch_id;
	uint32_t batch_color;
	quad_part_t pending[BATCH_QUADS];
	int tri_count;
	vita2d_color_vertex tri_pending[TRI_BATCH_VERTS];
	int batch_calls, batch_quads;
	long bytes;
} R;

#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
static struct {
#ifdef __vita__
	SceUID uid;
#endif
	uint8_t *base;
	unsigned int slot;
	unsigned int used;
	uint32_t slot_serial[VTX_RING_SLOTS];
	int mapped;
} g_vtx_ring;

static int g_gxm_prog = 0; /* 0 = unknown, 1 = texTint, 2 = color */
static const vita2d_texture *g_gxm_last_tex = NULL;
static uint32_t g_gxm_last_tint = 0;
static int g_gxm_tint_valid = 0;
static int g_gxm_back_poly_set = 0;
static int g_gxm_scene_open = 0;
static int g_gxm_fail_streak = 0;
static int g_gxm_restarts = 0;
static int g_gxm_bg_paused = 0;
static int g_gxm_had_rejected_scene = 0;
static int g_gxm_resume_refresh = 0;

static volatile unsigned int *g_gxm_notif = NULL;
static struct {
	vita2d_texture *t;
	uint32_t used_serial;
} g_deferred_free[DEFERRED_FREE_MAX];
static int g_deferred_free_n = 0;

extern SceGxmVertexProgram *_vita2d_colorVertexProgram;
extern SceGxmFragmentProgram *_vita2d_colorFragmentProgram;
extern const SceGxmProgramParameter *_vita2d_colorWvpParam;
extern SceGxmVertexProgram *_vita2d_textureVertexProgram;
extern SceGxmFragmentProgram *_vita2d_textureTintFragmentProgram;
extern const SceGxmProgramParameter *_vita2d_textureWvpParam;
extern const SceGxmProgramParameter *_vita2d_textureTintColorParam;
extern float _vita2d_ortho_matrix[16];

extern int __real_sceGxmBeginScene(SceGxmContext *context, unsigned int flags,
                                   const SceGxmRenderTarget *renderTarget,
                                   const SceGxmValidRegion *validRegion,
                                   SceGxmSyncObject *vertexSyncObject,
                                   SceGxmSyncObject *fragmentSyncObject,
                                   const SceGxmColorSurface *colorSurface,
                                   const SceGxmDepthStencilSurface *depthStencil);
extern int __real_sceGxmEndScene(SceGxmContext *context,
                                 const SceGxmNotification *vertexNotification,
                                 const SceGxmNotification *fragmentNotification);
extern int __real_sceGxmDisplayQueueAddEntry(SceGxmSyncObject *oldBuffer,
                                             SceGxmSyncObject *newBuffer,
                                             const void *callbackData);

#ifdef NN_VITA2D_GXM_WRAP_TEST
static int g_test_ui_overlaid = 0;
void nnr_test_set_ui_overlaid(int overlaid) { g_test_ui_overlaid = overlaid != 0; }
#endif

static void gxm_reset_state_cache(void)
{
	g_gxm_prog = 0;
	g_gxm_last_tex = NULL;
	g_gxm_tint_valid = 0;
	g_gxm_back_poly_set = 0;
}

static void gxm_notif_init(void)
{
	volatile unsigned int *reg = sceGxmGetNotificationRegion();
	g_gxm_notif = reg ? &reg[64] : NULL;
	if (g_gxm_notif) *g_gxm_notif = nnp_resources()->completed;
}

static void gxm_poll_completed(void)
{
	if (!g_gxm_notif) return;
	uint32_t done = (uint32_t)(*g_gxm_notif);
	const nnp_resource_stats_t *rs = nnp_resources();
	if (done > rs->completed && done <= rs->submitted)
		nnp_render_completed_to(done);
}

static void gxm_drain_deferred_frees(int force_all)
{
	if (!g_deferred_free_n) return;
	uint32_t done = nnp_resources()->completed;
	int keep = 0;
	for (int i = 0; i < g_deferred_free_n; i++) {
		if (force_all || g_deferred_free[i].used_serial <= done) {
			if (g_deferred_free[i].t) vita2d_free_texture(g_deferred_free[i].t);
		} else {
			g_deferred_free[keep++] = g_deferred_free[i];
		}
	}
	g_deferred_free_n = keep;
}

static void vtx_ring_init(void)
{
	if (g_vtx_ring.base) return;
#ifdef __vita__
	SceUID uid = sceKernelAllocMemBlock("nn_vtx_ring", SCE_KERNEL_MEMBLOCK_TYPE_USER_RW,
	                                    VTX_RING_TOTAL, NULL);
	if (uid < 0) return;
	void *base = NULL;
	if (sceKernelGetMemBlockBase(uid, &base) < 0 || !base) {
		sceKernelFreeMemBlock(uid);
		return;
	}
	if (sceGxmMapMemory(base, VTX_RING_TOTAL, SCE_GXM_MEMORY_ATTRIB_READ) < 0) {
		sceKernelFreeMemBlock(uid);
		return;
	}
	g_vtx_ring.uid = uid;
	g_vtx_ring.base = (uint8_t *)base;
#else
	uint8_t *base = (uint8_t *)calloc(1, VTX_RING_TOTAL);
	if (!base) return;
	if (sceGxmMapMemory(base, VTX_RING_TOTAL, SCE_GXM_MEMORY_ATTRIB_READ) < 0) {
		free(base);
		return;
	}
	g_vtx_ring.base = base;
#endif
	g_vtx_ring.slot = 0;
	g_vtx_ring.used = 0;
	memset(g_vtx_ring.slot_serial, 0, sizeof g_vtx_ring.slot_serial);
	g_vtx_ring.mapped = 1;
}

static void vtx_ring_shutdown(void)
{
	if (!g_vtx_ring.base) return;
	if (g_vtx_ring.mapped) {
		sceGxmUnmapMemory(g_vtx_ring.base);
		g_vtx_ring.mapped = 0;
	}
#ifdef __vita__
	if (g_vtx_ring.uid >= 0) {
		sceKernelFreeMemBlock(g_vtx_ring.uid);
		g_vtx_ring.uid = -1;
	}
#else
	free(g_vtx_ring.base);
#endif
	g_vtx_ring.base = NULL;
	g_vtx_ring.slot = 0;
	g_vtx_ring.used = 0;
}

static void *vtx_ring_alloc(unsigned int bytes, unsigned int align)
{
	if (!g_vtx_ring.mapped || !g_vtx_ring.base) return NULL;
	unsigned int mask = align - 1u;
	unsigned int off = (g_vtx_ring.used + mask) & ~mask;
	if (off > VTX_RING_SLICE || bytes > VTX_RING_SLICE - off) return NULL;
	g_vtx_ring.used = off + bytes;
	g_vtx_ring.slot_serial[g_vtx_ring.slot] = nnp_resources()->serial;
	return g_vtx_ring.base + g_vtx_ring.slot * VTX_RING_SLICE + off;
}

static int vita_poll_system_ui(void)
{
#ifdef __vita__
	SceAppMgrAppState st;
	memset(&st, 0, sizeof st);
	if (_sceAppMgrGetAppState(&st, sizeof st, 0) >= 0) {
		for (uint32_t i = 0; i < st.systemEventNum && i < 8u; i++) {
			SceAppMgrSystemEvent ev;
			memset(&ev, 0, sizeof ev);
			if (sceAppMgrReceiveSystemEvent(&ev) < 0) break;
			if (ev.systemEvent == SCE_APPMGR_SYSTEMEVENT_ON_RESUME)
				g_gxm_had_rejected_scene = 1;
		}
		return st.isSystemUiOverlaid != 0;
	}
	return 0;
#elif defined(NN_VITA2D_GXM_WRAP_TEST)
	return g_test_ui_overlaid;
#else
	return 0;
#endif
}

static void tex_record_mapping(tex_t *tx, int k, vita2d_texture *rt)
{
	void *datap = rt ? vita2d_texture_get_datap(rt) : NULL;
	if (!datap || tx->h <= 0) {
		tx->ring_map_base[k] = NULL;
		tx->ring_map_size[k] = 0;
		tx->ring_mapped[k] = 0;
		return;
	}
	void *mbase = datap;
	size_t msize = tx->is_bc3 ? tx->data_bytes
	                          : (size_t)vita2d_texture_get_stride(rt) * (size_t)tx->h;
#ifdef __vita__
	SceKernelMemBlockInfo info;
	memset(&info, 0, sizeof info);
	info.size = sizeof info;
	if (sceKernelGetMemBlockInfoByAddr(datap, &info) >= 0 && info.mappedBase && info.mappedSize) {
		mbase = info.mappedBase;
		msize = (size_t)info.mappedSize;
	} else {
		msize = (msize + 4095u) & ~(size_t)4095u;
	}
#endif
	tx->ring_map_base[k] = mbase;
	tx->ring_map_size[k] = msize;
	tx->ring_mapped[k] = 1;
}
#endif /* __vita__ || NN_VITA2D_GXM_WRAP_TEST */

/* Convert 0xAARRGGBB -> vita2d 0xAABBGGRR. */
static inline uint32_t to_v2d(uint32_t c)
{
	uint32_t a = (c >> 24) & 0xffu, r = (c >> 16) & 0xffu, g = (c >> 8) & 0xffu, b = c & 0xffu;
	return (a << 24) | (b << 16) | (g << 8) | r;
}

static inline uint32_t to_v2d_premul_if_add(uint32_t c)
{
	uint32_t a = (c >> 24) & 0xffu, r = (c >> 16) & 0xffu, g = (c >> 8) & 0xffu, b = c & 0xffu;
	if (R.blend_add) {
		r = (r * a + 127u) / 255u;
		g = (g * a + 127u) / 255u;
		b = (b * a + 127u) / 255u;
	}
	return (a << 24) | (b << 16) | (g << 8) | r;
}

static int g_tex_gen = 1;
static int next_tex_gen(int slot)
{
	int g = g_tex_gen++;
	if (g_tex_gen > 0x1fffff || g_tex_gen <= 0) g_tex_gen = 1;
	if (g == R.tex[slot].gen) {
		g = g_tex_gen++;
		if (g_tex_gen > 0x1fffff || g_tex_gen <= 0) g_tex_gen = 1;
	}
	return g;
}

static inline int tex_slot(int id)
{
	int slot = id & TEX_SLOT_MASK;
	if (slot <= 0 || slot >= MAX_TEX || id <= 0) return 0;
	if (!R.tex[slot].used || R.tex[slot].gen != (id >> TEX_GEN_SHIFT)) return 0;
	return slot;
}

static void stencil_test(int enabled)
{
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	SceGxmContext *ctx = vita2d_get_context();
	if (!ctx) return;
	sceGxmSetFrontStencilRef(ctx, 1);
	sceGxmSetBackStencilRef(ctx, 1);
	SceGxmStencilFunc f = enabled ? SCE_GXM_STENCIL_FUNC_EQUAL : SCE_GXM_STENCIL_FUNC_ALWAYS;
	sceGxmSetFrontStencilFunc(ctx, f, SCE_GXM_STENCIL_OP_KEEP, SCE_GXM_STENCIL_OP_KEEP, SCE_GXM_STENCIL_OP_KEEP, 255, 0);
	sceGxmSetBackStencilFunc(ctx, f, SCE_GXM_STENCIL_OP_KEEP, SCE_GXM_STENCIL_OP_KEEP, SCE_GXM_STENCIL_OP_KEEP, 255, 0);
#else
	(void)enabled;
#endif
}

#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
int __wrap_sceGxmBeginScene(SceGxmContext *context, unsigned int flags,
                            const SceGxmRenderTarget *renderTarget,
                            const SceGxmValidRegion *validRegion,
                            SceGxmSyncObject *vertexSyncObject,
                            SceGxmSyncObject *fragmentSyncObject,
                            const SceGxmColorSurface *colorSurface,
                            const SceGxmDepthStencilSurface *depthStencil)
{
	int err = __real_sceGxmBeginScene(context, flags, renderTarget, validRegion,
	                                  vertexSyncObject, fragmentSyncObject,
	                                  colorSurface, depthStencil);
	if (err >= 0) {
		g_gxm_scene_open = 1;
		return err;
	}
	if ((unsigned int)err == (unsigned int)SCE_GXM_ERROR_WITHIN_SCENE) {
		(void)__real_sceGxmEndScene(context, NULL, NULL);
		if (context) sceGxmFinish(context);
		err = __real_sceGxmBeginScene(context, flags, renderTarget, validRegion,
		                              vertexSyncObject, fragmentSyncObject,
		                              colorSurface, depthStencil);
	} else {
		if (context) sceGxmFinish(context);
		sceGxmDisplayQueueFinish();
		err = __real_sceGxmBeginScene(context, flags, renderTarget, validRegion,
		                              vertexSyncObject, fragmentSyncObject,
		                              colorSurface, depthStencil);
	}
	g_gxm_scene_open = (err >= 0) ? 1 : 0;
	return err;
}

int __wrap_sceGxmEndScene(SceGxmContext *context,
                          const SceGxmNotification *vertexNotification,
                          const SceGxmNotification *fragmentNotification)
{
	if (!g_gxm_scene_open) return 0;
	SceGxmNotification fnotif;
	const SceGxmNotification *use_fn = fragmentNotification;
	if (!use_fn && g_gxm_notif) {
		fnotif.address = g_gxm_notif;
		fnotif.value = (unsigned int)nnp_resources()->serial;
		use_fn = &fnotif;
	}
	int err = __real_sceGxmEndScene(context, vertexNotification, use_fn);
	g_gxm_scene_open = 0;
	return err;
}

int __wrap_sceGxmDisplayQueueAddEntry(SceGxmSyncObject *oldBuffer,
                                      SceGxmSyncObject *newBuffer,
                                      const void *callbackData)
{
	int err = __real_sceGxmDisplayQueueAddEntry(oldBuffer, newBuffer, callbackData);
	if (err < 0) {
		sceGxmDisplayQueueFinish();
		err = __real_sceGxmDisplayQueueAddEntry(oldBuffer, newBuffer, callbackData);
	}
	return err;
}

static int draw_color_prim_checked(SceGxmPrimitiveType prim, const vita2d_color_vertex *v, unsigned int count)
{
	SceGxmContext *ctx = vita2d_get_context();
	void *ub = NULL;
	if (!ctx || !v || !g_gxm_scene_open) return -1;
	if (g_gxm_prog != 2) {
		sceGxmSetVertexProgram(ctx, _vita2d_colorVertexProgram);
		sceGxmSetFragmentProgram(ctx, _vita2d_colorFragmentProgram);
		int err = sceGxmReserveVertexDefaultUniformBuffer(ctx, &ub);
		if (err < 0 || !ub) { gxm_reset_state_cache(); return err < 0 ? err : -2; }
		err = sceGxmSetUniformDataF(ub, _vita2d_colorWvpParam, 0, 16, _vita2d_ortho_matrix);
		if (err < 0) { gxm_reset_state_cache(); return err; }
		g_gxm_prog = 2;
		g_gxm_tint_valid = 0;
		g_gxm_last_tex = NULL;
	}
	if (!g_gxm_back_poly_set) {
		sceGxmSetBackPolygonMode(ctx, SCE_GXM_POLYGON_MODE_TRIANGLE_FILL);
		g_gxm_back_poly_set = 1;
	}
	int err = sceGxmSetVertexStream(ctx, 0, v);
	if (err < 0) { gxm_reset_state_cache(); return err; }
	err = sceGxmDraw(ctx, prim, SCE_GXM_INDEX_FORMAT_U16, vita2d_get_linear_indices(), count);
	if (err < 0) gxm_reset_state_cache();
	return err;
}

static int draw_tex_prim_checked(const vita2d_texture *t, const vita2d_texture_vertex *v,
                                 unsigned int count, uint32_t v2d_color)
{
	SceGxmContext *ctx = vita2d_get_context();
	void *ub = NULL;
	if (!ctx || !t || !v || !g_gxm_scene_open) return -1;
	if (g_gxm_prog != 1) {
		sceGxmSetVertexProgram(ctx, _vita2d_textureVertexProgram);
		sceGxmSetFragmentProgram(ctx, _vita2d_textureTintFragmentProgram);
		int err = sceGxmReserveVertexDefaultUniformBuffer(ctx, &ub);
		if (err < 0 || !ub) { gxm_reset_state_cache(); return err < 0 ? err : -2; }
		err = sceGxmSetUniformDataF(ub, _vita2d_textureWvpParam, 0, 16, _vita2d_ortho_matrix);
		if (err < 0) { gxm_reset_state_cache(); return err; }
		g_gxm_prog = 1;
		g_gxm_tint_valid = 0;
		g_gxm_last_tex = NULL;
	}
	if (!g_gxm_tint_valid || g_gxm_last_tint != v2d_color) {
		float a = (float)((v2d_color >> 24) & 0xffu) / 255.0f;
		float m = R.blend_add ? a : 1.0f;
		float tint[4] = {
			((float)(v2d_color & 0xffu) / 255.0f) * m,
			((float)((v2d_color >> 8) & 0xffu) / 255.0f) * m,
			((float)((v2d_color >> 16) & 0xffu) / 255.0f) * m,
			a
		};
		ub = NULL;
		int err = sceGxmReserveFragmentDefaultUniformBuffer(ctx, &ub);
		if (err < 0 || !ub) { gxm_reset_state_cache(); return err < 0 ? err : -3; }
		err = sceGxmSetUniformDataF(ub, _vita2d_textureTintColorParam, 0, 4, tint);
		if (err < 0) { gxm_reset_state_cache(); return err; }
		g_gxm_last_tint = v2d_color;
		g_gxm_tint_valid = 1;
	}
	if (!g_gxm_back_poly_set) {
		sceGxmSetBackPolygonMode(ctx, SCE_GXM_POLYGON_MODE_TRIANGLE_FILL);
		g_gxm_back_poly_set = 1;
	}
	if (g_gxm_last_tex != t) {
		int err = sceGxmSetFragmentTexture(ctx, 0, &t->gxm_tex);
		if (err < 0) { gxm_reset_state_cache(); return err; }
		g_gxm_last_tex = t;
	}
	int err = sceGxmSetVertexStream(ctx, 0, v);
	if (err < 0) { gxm_reset_state_cache(); return err; }
	err = sceGxmDraw(ctx, SCE_GXM_PRIMITIVE_TRIANGLES, SCE_GXM_INDEX_FORMAT_U16,
	                 vita2d_get_linear_indices(), count);
	if (err < 0) gxm_reset_state_cache();
	return err;
}
#endif

static void flush_tri_batch(void)
{
	int vcount = R.tri_count;
	if (vcount <= 0) return;
	R.tri_count = 0;
	if (!R.in_frame) return;
	unsigned int bytes = (unsigned int)vcount * sizeof(vita2d_color_vertex);
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	int from_pool = 0;
	vita2d_color_vertex *v = (vita2d_color_vertex *)vtx_ring_alloc(bytes, 16u);
	if (!v && vita2d_pool_free_space() >= bytes + 64u) {
		v = (vita2d_color_vertex *)vita2d_pool_memalign(bytes, 16u);
		if (v) from_pool = 1;
	}
	if (!v) return;
	memcpy(v, R.tri_pending, bytes);
	int err = draw_color_prim_checked(SCE_GXM_PRIMITIVE_TRIANGLES, v, (unsigned int)vcount);
	if (from_pool) R.pool_pending = 1;
	if (err < 0) { nnr_abort_frame(); return; }
#else
	vita2d_color_vertex *v = (vita2d_color_vertex *)vita2d_pool_memalign(bytes, 16u);
	if (!v) return;
	memcpy(v, R.tri_pending, bytes);
	vita2d_draw_array(SCE_GXM_PRIMITIVE_TRIANGLES, v, (size_t)vcount);
	R.pool_pending = 1;
#endif
	R.draws++;
}

static void flush_quad_batch(void)
{
	int count = R.batch_count;
	if (!count) return;
	R.batch_count = 0;
	int id = R.batch_id;
	int slot = tex_slot(id);
	if (!slot || !R.tex[slot].t) return;
	const tex_t *t = &R.tex[slot];
	unsigned int bytes = (unsigned int)count * 6u * sizeof(vita2d_texture_vertex);
	vita2d_texture_vertex *verts = NULL;
	int from_pool = 0;
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	verts = (vita2d_texture_vertex *)vtx_ring_alloc(bytes, 16u);
#endif
	if (!verts && vita2d_pool_free_space() >= bytes + 64u) {
		verts = (vita2d_texture_vertex *)vita2d_pool_memalign(bytes, 16u);
		if (verts) from_pool = 1;
	}
	if (!verts) return;
	for (int i = 0; i < count; i++) {
		const quad_part_t *q = &R.pending[i];
		vita2d_texture_vertex tl = { q->x0, q->y0, 0.5f, q->u0, q->v0 };
		vita2d_texture_vertex tr = { q->x1, q->y0, 0.5f, q->u1, q->v0 };
		vita2d_texture_vertex bl = { q->x0, q->y1, 0.5f, q->u0, q->v1 };
		vita2d_texture_vertex br = { q->x1, q->y1, 0.5f, q->u1, q->v1 };
		vita2d_texture_vertex *v = verts + i * 6;
		v[0] = tl; v[1] = tr; v[2] = bl;
		v[3] = tr; v[4] = br; v[5] = bl;
	}
	nnp_texture_used(id);
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	R.tex[slot].ring_used[R.tex[slot].ring_idx] = nnp_resources()->serial;
	int err = draw_tex_prim_checked(t->t, verts, (unsigned int)count * 6u, R.batch_color);
	if (from_pool) R.pool_pending = 1;
	if (err < 0) { nnr_abort_frame(); return; }
#else
	(void)from_pool;
	vita2d_draw_array_textured(t->t, SCE_GXM_PRIMITIVE_TRIANGLES, verts, (size_t)count * 6u, R.batch_color);
	R.pool_pending = 1;
#endif
	R.batch_calls++;
	R.batch_quads += count;
	R.draws++;
}

static void flush_batch(void)
{
	if (R.tri_count > 0) flush_tri_batch();
	if (R.batch_count > 0) flush_quad_batch();
}

void nnr_init(int w, int h)
{
	memset(&R, 0, sizeof R);
	R.w = w;
	R.h = h;
	R.batching = 1;
	R.vs = 1.0f;
	vita2d_init_advanced(1u << 20);
	vita2d_set_vblank_wait(1);
	R.vblank = 1;
	vita2d_texture_set_alloc_memblock_type(SCE_KERNEL_MEMBLOCK_TYPE_USER_RW);
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	gxm_reset_state_cache();
	vtx_ring_init();
	gxm_notif_init();
	g_deferred_free_n = 0;
	vita2d_set_blend_mode_add(0);
#endif
}

void nnr_ortho(int w, int h) { R.w = w; R.h = h; }

int nnr_wait_for_gpu(void)
{
	if (R.in_frame) return 0;
	int ph = nnp_current_phase();
	nnp_mark(NNP_GPU_WAIT);
	double t0 = nn_now_ms();
	vita2d_wait_rendering_done();
	nnp_render_completed();
	R.pool_pending = 0;
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	gxm_drain_deferred_frees(1);
#endif
	nnp_sync_wait(nn_now_ms() - t0);
	nnp_mark(ph);
	return 1;
}

static int sync_resource(int id)
{
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	gxm_poll_completed();
#endif
	if (!nnp_resource_pending(id)) return 1;
	if (R.in_frame) return 0;
	return nnr_wait_for_gpu();
}

void nnr_shutdown(void)
{
	nnr_abort_frame();
	if (!nnr_wait_for_gpu()) return;
	for (int i = 1; i < MAX_TEX; i++) {
		if (!R.tex[i].used) continue;
		nnp_texture_destroyed((R.tex[i].gen << TEX_GEN_SHIFT) | i);
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
		for (int k = 0; k < TEX_RING_MAX; k++) {
			if (R.tex[i].ring[k]) {
				vita2d_free_texture(R.tex[i].ring[k]);
				R.tex[i].ring[k] = NULL;
			}
			R.tex[i].ring_used[k] = 0;
			R.tex[i].ring_map_base[k] = NULL;
			R.tex[i].ring_map_size[k] = 0;
			R.tex[i].ring_mapped[k] = 0;
		}
		R.tex[i].t = NULL;
#else
		vita2d_free_texture(R.tex[i].t);
		R.tex[i].t = NULL;
#endif
		R.tex[i].used = 0;
	}
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	gxm_drain_deferred_frees(1);
	g_gxm_notif = NULL;
	vita2d_set_blend_mode_add(0);
	gxm_reset_state_cache();
	vtx_ring_shutdown();
#endif
	vita2d_fini();
}

int nnr_texture_create(const uint8_t *rgba, int w, int h, int linear)
{
	if (!rgba || w <= 0 || h <= 0) { nnp_texture_failed(); return 0; }
	for (int i = 1; i < MAX_TEX; i++) {
		if (R.tex[i].used) continue;
		/* Route large textures (>= 512 KiB: ui_atlas, mascots, HD VFX, wallpapers) to fast GPU CDRAM
		 * (~112 MiB free VRAM, 256 KiB-aligned) while keeping portraits (240x318 = 305 KiB) & cards in
		 * 4 KiB-aligned USER_RW — zero 256 KiB alignment waste & automatic CDRAM -> USER_RW fallback! */
		size_t tex_bytes = (size_t)w * (size_t)h * 4u;
		int use_cdram = (tex_bytes >= (512u * 1024u));
		vita2d_texture *t = NULL;
#ifdef __vita__
		if (use_cdram) {
			vita2d_texture_set_alloc_memblock_type(SCE_KERNEL_MEMBLOCK_TYPE_USER_CDRAM_RW);
			t = vita2d_create_empty_texture_format(
			    (unsigned)w, (unsigned)h, SCE_GXM_TEXTURE_FORMAT_U8U8U8U8_ABGR);
			vita2d_texture_set_alloc_memblock_type(SCE_KERNEL_MEMBLOCK_TYPE_USER_RW);
		}
		if (!t) {
			use_cdram = 0;
			t = vita2d_create_empty_texture_format(
			    (unsigned)w, (unsigned)h, SCE_GXM_TEXTURE_FORMAT_U8U8U8U8_ABGR);
		}
#else
		use_cdram = 0;
		t = vita2d_create_empty_texture_format(
		    (unsigned)w, (unsigned)h, SCE_GXM_TEXTURE_FORMAT_U8U8U8U8_ABGR);
#endif
		if (!t) { nnp_texture_failed(); return 0; }
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
		/* Fix installed libvita2d.a uninitialized render target & depth UID bug. */
		t->gxm_rtgt = NULL;
		t->depth_UID = 0;
#endif
		const uint8_t *src = rgba;
		uint8_t *base = (uint8_t *)vita2d_texture_get_datap(t);
		unsigned int stride = vita2d_texture_get_stride(t);
		if (stride == (unsigned int)w * 4u) {
			memcpy(base, src, (size_t)w * (size_t)h * 4u);
		} else {
			for (int y = 0; y < h; y++) {
				memcpy(base + (size_t)y * stride, src, (size_t)w * 4u);
				src += (size_t)w * 4u;
			}
		}
		vita2d_texture_set_filters(t,
		    linear ? SCE_GXM_TEXTURE_FILTER_LINEAR : SCE_GXM_TEXTURE_FILTER_POINT,
		    linear ? SCE_GXM_TEXTURE_FILTER_LINEAR : SCE_GXM_TEXTURE_FILTER_POINT);
		R.tex[i].used = 1;
		R.tex[i].w = w;
		R.tex[i].h = h;
		R.tex[i].linear = linear;
		R.tex[i].is_cdram = (uint8_t)use_cdram;
		R.tex[i].is_bc3 = 0;
		R.tex[i].is_atlas = 0;
		R.tex[i].data_bytes = (size_t)stride * (size_t)h;
		R.tex[i].t = t;
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
		R.tex[i].ring[0] = t;
		R.tex[i].ring_used[0] = 0;
		tex_record_mapping(&R.tex[i], 0, t);
		for (int k = 1; k < TEX_RING_MAX; k++) {
			R.tex[i].ring[k] = NULL;
			R.tex[i].ring_used[k] = 0;
			R.tex[i].ring_map_base[k] = NULL;
			R.tex[i].ring_map_size[k] = 0;
			R.tex[i].ring_mapped[k] = 0;
		}
		R.tex[i].ring_idx = 0;
#endif
		R.bytes += (long)R.tex[i].data_bytes;
		R.tex[i].gen = next_tex_gen(i);
		int id = (R.tex[i].gen << TEX_GEN_SHIFT) | i;
		nnp_texture_created(id, w, h, R.tex[i].data_bytes, base);
		return id;
	}
	nnp_texture_failed();
	return 0;
}

int nnr_texture_create_bc3_swizzled(const uint8_t *swizzled_bc3, int pot_w, int pot_h, int linear)
{
	if (!swizzled_bc3 || pot_w < 4 || pot_h < 4 || (pot_w & (pot_w - 1)) != 0 || (pot_h & (pot_h - 1)) != 0) {
		nnp_texture_failed();
		return 0;
	}
	for (int i = 1; i < MAX_TEX; i++) {
		if (R.tex[i].used) continue;
		size_t data_sz = (size_t)pot_w * (size_t)pot_h; /* BC3 = 16B per 4x4 block = 1B/px */
#ifdef __vita__
		int use_cdram = 1;
		size_t align_sz = (data_sz + 0x3ffffu) & ~(size_t)0x3ffffu;
		SceUID uid = sceKernelAllocMemBlock("nn_bc3", SCE_KERNEL_MEMBLOCK_TYPE_USER_CDRAM_RW, (int)align_sz, NULL);
		if (uid < 0) {
			use_cdram = 0;
			align_sz = (data_sz + 4095u) & ~(size_t)4095u;
			uid = sceKernelAllocMemBlock("nn_bc3", SCE_KERNEL_MEMBLOCK_TYPE_USER_RW, (int)align_sz, NULL);
		}
		if (uid < 0) { nnp_texture_failed(); return 0; }
		void *base = NULL;
		if (sceKernelGetMemBlockBase(uid, &base) < 0 || !base) {
			sceKernelFreeMemBlock(uid);
			nnp_texture_failed();
			return 0;
		}
		if (sceGxmMapMemory(base, align_sz, SCE_GXM_MEMORY_ATTRIB_READ) < 0) {
			sceKernelFreeMemBlock(uid);
			nnp_texture_failed();
			return 0;
		}
		memcpy(base, swizzled_bc3, data_sz);
		vita2d_texture *t = (vita2d_texture *)calloc(1, sizeof(vita2d_texture));
		if (!t) {
			sceGxmUnmapMemory(base);
			sceKernelFreeMemBlock(uid);
			nnp_texture_failed();
			return 0;
		}
		t->data_UID = uid;
		t->palette_UID = 0;
		t->gxm_rtgt = NULL;
		t->depth_UID = 0;
		if (sceGxmTextureInitSwizzled(&t->gxm_tex, base, SCE_GXM_TEXTURE_FORMAT_UBC3_ABGR,
		                              (unsigned)pot_w, (unsigned)pot_h, 1) < 0) {
			vita2d_free_texture(t);
			nnp_texture_failed();
			return 0;
		}
		sceGxmTextureSetMinFilter(&t->gxm_tex, linear ? SCE_GXM_TEXTURE_FILTER_LINEAR : SCE_GXM_TEXTURE_FILTER_POINT);
		sceGxmTextureSetMagFilter(&t->gxm_tex, linear ? SCE_GXM_TEXTURE_FILTER_LINEAR : SCE_GXM_TEXTURE_FILTER_POINT);
		sceGxmTextureSetUAddrMode(&t->gxm_tex, SCE_GXM_TEXTURE_ADDR_CLAMP);
		sceGxmTextureSetVAddrMode(&t->gxm_tex, SCE_GXM_TEXTURE_ADDR_CLAMP);
		R.tex[i].used = 1;
		R.tex[i].w = pot_w;
		R.tex[i].h = pot_h;
		R.tex[i].linear = linear;
		R.tex[i].is_cdram = (uint8_t)use_cdram;
		R.tex[i].is_bc3 = 1;
		R.tex[i].is_atlas = 0;
		R.tex[i].data_bytes = align_sz;
		R.tex[i].t = t;
		R.tex[i].ring[0] = t;
		R.tex[i].ring_used[0] = 0;
		R.tex[i].ring_map_base[0] = base;
		R.tex[i].ring_map_size[0] = align_sz;
		R.tex[i].ring_mapped[0] = 1;
		for (int k = 1; k < TEX_RING_MAX; k++) {
			R.tex[i].ring[k] = NULL;
			R.tex[i].ring_used[k] = 0;
			R.tex[i].ring_map_base[k] = NULL;
			R.tex[i].ring_map_size[k] = 0;
			R.tex[i].ring_mapped[k] = 0;
		}
		R.tex[i].ring_idx = 0;
		R.bytes += (long)align_sz;
		R.tex[i].gen = next_tex_gen(i);
		int id = (R.tex[i].gen << TEX_GEN_SHIFT) | i;
		nnp_texture_created(id, pot_w, pot_h, align_sz, base);
		return id;
#else
		(void)data_sz;
		break;
#endif
	}
	nnp_texture_failed();
	return 0;
}

int nnr_texture_create_atlas(int w, int h, int linear)
{
	if (w <= 0 || h <= 0) { nnp_texture_failed(); return 0; }
	for (int i = 1; i < MAX_TEX; i++) {
		if (R.tex[i].used) continue;
		int use_cdram = 0;
		vita2d_texture *t = NULL;
#ifdef __vita__
		use_cdram = 1;
		vita2d_texture_set_alloc_memblock_type(SCE_KERNEL_MEMBLOCK_TYPE_USER_CDRAM_RW);
		t = vita2d_create_empty_texture_format((unsigned)w, (unsigned)h, SCE_GXM_TEXTURE_FORMAT_U8U8U8U8_ABGR);
		vita2d_texture_set_alloc_memblock_type(SCE_KERNEL_MEMBLOCK_TYPE_USER_RW);
		if (!t) {
			use_cdram = 0;
			t = vita2d_create_empty_texture_format((unsigned)w, (unsigned)h, SCE_GXM_TEXTURE_FORMAT_U8U8U8U8_ABGR);
		}
#else
		t = vita2d_create_empty_texture_format((unsigned)w, (unsigned)h, SCE_GXM_TEXTURE_FORMAT_U8U8U8U8_ABGR);
#endif
		if (!t) { nnp_texture_failed(); return 0; }
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
		t->gxm_rtgt = NULL;
		t->depth_UID = 0;
#endif
		uint8_t *base = (uint8_t *)vita2d_texture_get_datap(t);
		unsigned int stride = vita2d_texture_get_stride(t);
		memset(base, 0, (size_t)stride * (size_t)h);
		vita2d_texture_set_filters(t,
		    linear ? SCE_GXM_TEXTURE_FILTER_LINEAR : SCE_GXM_TEXTURE_FILTER_POINT,
		    linear ? SCE_GXM_TEXTURE_FILTER_LINEAR : SCE_GXM_TEXTURE_FILTER_POINT);
		R.tex[i].used = 1;
		R.tex[i].w = w;
		R.tex[i].h = h;
		R.tex[i].linear = linear;
		R.tex[i].is_cdram = (uint8_t)use_cdram;
		R.tex[i].is_bc3 = 0;
		R.tex[i].is_atlas = 1;
		R.tex[i].data_bytes = (size_t)stride * (size_t)h;
		R.tex[i].t = t;
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
		R.tex[i].ring[0] = t;
		R.tex[i].ring_used[0] = 0;
		tex_record_mapping(&R.tex[i], 0, t);
		for (int k = 1; k < TEX_RING_MAX; k++) {
			R.tex[i].ring[k] = NULL;
			R.tex[i].ring_used[k] = 0;
			R.tex[i].ring_map_base[k] = NULL;
			R.tex[i].ring_map_size[k] = 0;
			R.tex[i].ring_mapped[k] = 0;
		}
		R.tex[i].ring_idx = 0;
#endif
		R.bytes += (long)R.tex[i].data_bytes;
		R.tex[i].gen = next_tex_gen(i);
		int id = (R.tex[i].gen << TEX_GEN_SHIFT) | i;
		nnp_texture_created(id, w, h, R.tex[i].data_bytes, base);
		return id;
	}
	nnp_texture_failed();
	return 0;
}

void nnr_texture_update_subrect(int tex, int x, int y, int w, int h, const uint8_t *rgba)
{
	int slot = tex_slot(tex);
	if (!slot || !R.tex[slot].t || !rgba || w <= 0 || h <= 0) return;
	if (x < 0 || y < 0 || x + w > R.tex[slot].w || y + h > R.tex[slot].h) return;
	/* Strictly pre-scene append-only upload into unused shelf pixels (0 ring duplication!) */
	uint8_t *base = (uint8_t *)vita2d_texture_get_datap(R.tex[slot].t);
	unsigned int stride = vita2d_texture_get_stride(R.tex[slot].t);
	for (int r = 0; r < h; r++) {
		memcpy(base + (size_t)(y + r) * stride + (size_t)x * 4u,
		       rgba + (size_t)r * (size_t)w * 4u, (size_t)w * 4u);
	}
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

#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
static int tex_ring_acquire(tex_t *tx, int id, int full_overwrite)
{
	gxm_poll_completed();
	uint32_t done = nnp_resources()->completed;
	int cur = tx->ring_idx;
	if (tx->ring_used[cur] <= done) return 1;
	if (R.in_frame) return 0;
	int pick = -1;
	for (int k = 0; k < TEX_RING_MAX; k++) {
		if (tx->ring[k] && tx->ring_used[k] <= done) { pick = k; break; }
	}
	if (pick < 0) {
		for (int k = 0; k < TEX_RING_MAX; k++) {
			if (!tx->ring[k]) {
				vita2d_texture *nt = vita2d_create_empty_texture_format(
				    (unsigned)tx->w, (unsigned)tx->h, SCE_GXM_TEXTURE_FORMAT_U8U8U8U8_ABGR);
				if (!nt) break;
				nt->gxm_rtgt = NULL;
				nt->depth_UID = 0;
				vita2d_texture_set_filters(nt,
				    tx->linear ? SCE_GXM_TEXTURE_FILTER_LINEAR : SCE_GXM_TEXTURE_FILTER_POINT,
				    tx->linear ? SCE_GXM_TEXTURE_FILTER_LINEAR : SCE_GXM_TEXTURE_FILTER_POINT);
				tx->ring[k] = nt;
				tx->ring_used[k] = 0;
				tex_record_mapping(tx, k, nt);
				pick = k;
				break;
			}
		}
	}
	if (pick >= 0) {
		if (!full_overwrite && pick != cur) {
			const uint8_t *old_b = (const uint8_t *)vita2d_texture_get_datap(tx->ring[cur]);
			uint8_t *new_b = (uint8_t *)vita2d_texture_get_datap(tx->ring[pick]);
			unsigned int os = vita2d_texture_get_stride(tx->ring[cur]);
			unsigned int ns = vita2d_texture_get_stride(tx->ring[pick]);
			if (os == ns) memcpy(new_b, old_b, (size_t)os * (size_t)tx->h);
			else for (int ry = 0; ry < tx->h; ry++)
				memcpy(new_b + (size_t)ry * ns, old_b + (size_t)ry * os, (size_t)tx->w * 4u);
		}
		tx->ring_idx = pick;
		tx->t = tx->ring[pick];
		tx->ring_used[pick] = 0;
		return 2;
	}
	return sync_resource(id) ? 1 : 0;
}
#endif

void nnr_texture_update(int tex, const uint8_t *rgba)
{
	int id = tex, slot = tex_slot(tex);
	if (!slot || !R.tex[slot].t || !rgba) { nnp_texture_invalid(); return; }
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	int acq = tex_ring_acquire(&R.tex[slot], id, 1);
	if (!acq) return;
	if (acq == 2) nnp_texture_updated_async(id);
	else nnp_texture_updated(id);
#else
	if (!sync_resource(id)) return;
	nnp_texture_updated(id);
#endif
	int w = R.tex[slot].w, h = R.tex[slot].h;
	uint8_t *base = (uint8_t *)vita2d_texture_get_datap(R.tex[slot].t);
	unsigned int stride = vita2d_texture_get_stride(R.tex[slot].t);
	if (stride == (unsigned int)w * 4u) memcpy(base, rgba, (size_t)w * (size_t)h * 4u);
	else for (int y = 0; y < h; y++)
		memcpy(base + (size_t)y * stride, rgba + (size_t)y * (size_t)w * 4u, (size_t)w * 4u);
}

void nnr_texture_update_region(int tex, const uint8_t *rgba, int y, int h)
{
	int id = tex, slot = tex_slot(tex);
	if (!slot || !R.tex[slot].t || !rgba) { nnp_texture_invalid(); return; }
	if (y < 0 || h <= 0 || y + h > R.tex[slot].h) return;
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	int acq = tex_ring_acquire(&R.tex[slot], id, 0);
	if (!acq) return;
	if (acq == 2) nnp_texture_updated_async(id);
	else nnp_texture_updated(id);
#else
	if (!sync_resource(id)) return;
	nnp_texture_updated(id);
#endif
	int w = R.tex[slot].w;
	uint8_t *base = (uint8_t *)vita2d_texture_get_datap(R.tex[slot].t);
	unsigned int stride = vita2d_texture_get_stride(R.tex[slot].t);
	for (int r = 0; r < h; r++)
		memcpy(base + (size_t)(y + r) * stride, rgba + (size_t)r * (size_t)w * 4u, (size_t)w * 4u);
}

void nnr_texture_destroy(int tex)
{
	int id = tex, slot = tex_slot(tex);
	if (!slot) return;
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	gxm_poll_completed();
	gxm_drain_deferred_frees(0);
	uint32_t done = nnp_resources()->completed;
	int in_flight = 0;
	for (int k = 0; k < TEX_RING_MAX; k++)
		if (R.tex[slot].ring[k] && R.tex[slot].ring_used[k] > done) in_flight++;
	if (in_flight > 0 && !R.in_frame && g_gxm_notif && g_deferred_free_n + in_flight <= DEFERRED_FREE_MAX) {
		for (int k = 0; k < TEX_RING_MAX; k++) {
			vita2d_texture *rt = R.tex[slot].ring[k];
			if (!rt) continue;
			if (R.tex[slot].ring_used[k] > done) {
				g_deferred_free[g_deferred_free_n].t = rt;
				g_deferred_free[g_deferred_free_n].used_serial = R.tex[slot].ring_used[k];
				g_deferred_free_n++;
			} else {
				vita2d_free_texture(rt);
			}
			R.tex[slot].ring[k] = NULL;
			R.tex[slot].ring_used[k] = 0;
			R.tex[slot].ring_map_base[k] = NULL;
			R.tex[slot].ring_map_size[k] = 0;
			R.tex[slot].ring_mapped[k] = 0;
		}
		nnp_texture_destroyed_deferred(id);
		R.bytes -= (long)R.tex[slot].data_bytes;
		R.tex[slot].used = 0;
		R.tex[slot].t = NULL;
		return;
	}
	if (in_flight > 0) {
		if (R.in_frame) return;
		nnr_wait_for_gpu();
	}
	nnp_texture_destroyed(id);
	R.bytes -= (long)R.tex[slot].data_bytes;
	for (int k = 0; k < TEX_RING_MAX; k++) {
		if (R.tex[slot].ring[k]) {
			vita2d_free_texture(R.tex[slot].ring[k]);
			R.tex[slot].ring[k] = NULL;
		}
		R.tex[slot].ring_used[k] = 0;
		R.tex[slot].ring_map_base[k] = NULL;
		R.tex[slot].ring_map_size[k] = 0;
		R.tex[slot].ring_mapped[k] = 0;
	}
	R.tex[slot].used = 0;
	R.tex[slot].t = NULL;
#else
	if (!sync_resource(id)) return;
	nnp_texture_destroyed(id);
	vita2d_free_texture(R.tex[slot].t);
	R.tex[slot].used = 0;
	R.tex[slot].t = NULL;
#endif
}

int nnr_restart_renderer(void)
{
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	if (R.in_frame) return 0;
	SceGxmContext *ctx = vita2d_get_context();
	if (ctx) {
		sceGxmFinish(ctx);
		sceGxmDisplayQueueFinish();
	}
	gxm_drain_deferred_frees(1);
	for (int i = 1; i < MAX_TEX; i++) {
		if (!R.tex[i].used) continue;
		for (int k = 0; k < TEX_RING_MAX; k++) {
			vita2d_texture *rt = R.tex[i].ring[k];
			if (!rt) continue;
			if (!R.tex[i].ring_map_base[k] || !R.tex[i].ring_map_size[k])
				tex_record_mapping(&R.tex[i], k, rt);
			if (R.tex[i].ring_mapped[k] && R.tex[i].ring_map_base[k]) {
				(void)sceGxmUnmapMemory(R.tex[i].ring_map_base[k]);
				R.tex[i].ring_mapped[k] = 0;
			}
			R.tex[i].ring_used[k] = 0;
		}
	}
	if (g_vtx_ring.base && g_vtx_ring.mapped) {
		(void)sceGxmUnmapMemory(g_vtx_ring.base);
		g_vtx_ring.mapped = 0;
	}
	gxm_reset_state_cache();
	g_gxm_notif = NULL;
	if (ctx) vita2d_fini();
	if (vita2d_init_advanced(1u << 20) < 0 || !vita2d_get_context()) {
		g_gxm_scene_open = 0;
		R.in_frame = 0;
		g_gxm_fail_streak = 0;
		g_gxm_had_rejected_scene = 1;
		return 0;
	}
	for (int i = 1; i < MAX_TEX; i++) {
		if (!R.tex[i].used) continue;
		for (int k = 0; k < TEX_RING_MAX; k++) {
			if (!R.tex[i].ring[k] || R.tex[i].ring_mapped[k]) continue;
			if (!R.tex[i].ring_map_base[k] || !R.tex[i].ring_map_size[k]) continue;
			if (sceGxmMapMemory(R.tex[i].ring_map_base[k], R.tex[i].ring_map_size[k],
			                    SCE_GXM_MEMORY_ATTRIB_RW) >= 0)
				R.tex[i].ring_mapped[k] = 1;
		}
	}
	if (g_vtx_ring.base && !g_vtx_ring.mapped) {
		if (sceGxmMapMemory(g_vtx_ring.base, VTX_RING_TOTAL, SCE_GXM_MEMORY_ATTRIB_READ) >= 0) {
			g_vtx_ring.mapped = 1;
			g_vtx_ring.slot = 0;
			g_vtx_ring.used = 0;
		}
	}
	vita2d_set_vblank_wait(R.vblank ? 1 : 0);
	vita2d_texture_set_alloc_memblock_type(SCE_KERNEL_MEMBLOCK_TYPE_USER_RW);
	R.blend_add = 0;
	vita2d_set_blend_mode_add(0);
	g_gxm_scene_open = 0;
	R.in_frame = 0;
	R.clip_on = 0;
	R.hw_stencil_valid = 0;
	R.stencil_dirty = 0;
	R.batch_count = 0;
	R.tri_count = 0;
	R.pool_pending = 1;
	nnp_render_completed();
	gxm_notif_init();
	g_gxm_fail_streak = 0;
	g_gxm_had_rejected_scene = 1;
	g_gxm_restarts++;
	return 1;
#else
	return 0;
#endif
}

int nnr_renderer_restarts(void)
{
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	return g_gxm_restarts;
#else
	return 0;
#endif
}
int nnr_is_background_paused(void)
{
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	return g_gxm_bg_paused;
#else
	return 0;
#endif
}
int nnr_consume_resume_refresh(void)
{
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	int r = g_gxm_resume_refresh;
	g_gxm_resume_refresh = 0;
	return r;
#else
	return 0;
#endif
}

void nnr_begin_frame(uint32_t clear_argb)
{
	if (R.in_frame) nnr_abort_frame();
	R.draws = R.batch_count = R.tri_count = R.batch_calls = R.batch_quads = 0;
	R.batch_frame = R.batching;
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	int ui_overlaid = vita_poll_system_ui();
	if (!vita2d_get_context()) {
		g_gxm_had_rejected_scene = 1;
		if (ui_overlaid) {
			g_gxm_bg_paused = 1;
#ifdef __vita__
			sceKernelDelayThread(16000);
#endif
			return;
		}
		if (!nnr_restart_renderer()) return;
	}
	gxm_poll_completed();
	gxm_drain_deferred_frees(0);
	const nnp_resource_stats_t *rs = nnp_resources();
	if (g_vtx_ring.mapped) {
		unsigned int next_slot = (g_vtx_ring.slot + 1u) & (VTX_RING_SLOTS - 1u);
		if (g_vtx_ring.slot_serial[next_slot] > rs->completed) {
			nnr_wait_for_gpu();
			gxm_poll_completed();
			rs = nnp_resources();
		}
		g_vtx_ring.slot = next_slot;
		g_vtx_ring.used = 0;
		g_vtx_ring.slot_serial[next_slot] = 0;
	}
	if (R.pool_pending || (!g_vtx_ring.mapped && R.batching && rs->submitted > rs->completed))
		nnr_wait_for_gpu();
#endif
	nnp_render_begin();
	vita2d_set_clear_color(to_v2d(clear_argb));
	vita2d_start_drawing();
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	if (!g_gxm_scene_open) {
		vita2d_end_drawing();
		nnp_render_submitted();
		R.in_frame = 0;
		R.pool_pending = 1;
		g_gxm_had_rejected_scene = 1;
		if (ui_overlaid) {
			g_gxm_bg_paused = 1;
			g_gxm_fail_streak = 0;
#ifdef __vita__
			sceKernelDelayThread(16000);
#endif
			return;
		}
		g_gxm_bg_paused = 0;
		if (++g_gxm_fail_streak >= NN_GXM_RESTART_STREAK)
			nnr_restart_renderer();
		return;
	}
	g_gxm_fail_streak = 0;
	g_gxm_bg_paused = 0;
	if (g_gxm_had_rejected_scene) {
		g_gxm_had_rejected_scene = 0;
		g_gxm_resume_refresh = 1;
	}
#endif
	if (R.clip_on || R.stencil_dirty || R.hw_stencil_valid) {
		stencil_test(0);
		R.clip_on = 0;
		R.hw_stencil_valid = 0;
		R.stencil_dirty = 0;
	}
	R.stencil_frame_init = 0;
	if (R.blend_add) {
		R.blend_add = 0;
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
		vita2d_set_blend_mode_add(0);
#endif
	}
	vita2d_clear_screen();
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	gxm_reset_state_cache();
#endif
	R.in_frame = 1;
}

void nnr_abort_frame(void)
{
	if (!R.in_frame) return;
	R.batch_count = 0;
	R.tri_count = 0;
	vita2d_end_drawing();
	nnp_render_submitted();
	R.in_frame = 0;
	R.pool_pending = 1;
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	if (R.blend_add) { R.blend_add = 0; vita2d_set_blend_mode_add(0); }
	gxm_reset_state_cache();
#endif
}

void nnr_end_frame(void)
{
	if (!R.in_frame) return;
	flush_batch();
	if (!R.in_frame) return;
	vita2d_end_drawing();
	nnp_render_submitted();
	R.in_frame = 0;
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	if (R.blend_add) { R.blend_add = 0; vita2d_set_blend_mode_add(0); }
	gxm_reset_state_cache();
#endif
#ifdef __vita__
	if (nn_ime_is_active()) vita2d_common_dialog_update();
#endif
	vita2d_swap_buffers();
}

void nnr_set_vblank(int on) { R.vblank = on != 0; vita2d_set_vblank_wait(R.vblank); }
void nnr_set_batching(int enabled) { enabled = enabled != 0; if (R.batching != enabled) { flush_batch(); R.batching = enabled; } }
int nnr_batching(void) { return R.batching; }
int nnr_draw_calls(void) { return R.draws; }
int nnr_batch_calls(void) { return R.batch_calls; }
int nnr_batch_quads(void) { return R.batch_quads; }
int nnr_width(void) { return R.w; }
int nnr_height(void) { return R.h; }
uint32_t *nnr_framebuffer(void) { return NULL; }
void nnr_flush(void) { flush_batch(); }

void nnr_set_view(float scale, float ox, float oy) { flush_batch(); R.vs = scale; R.vox = ox; R.voy = oy; }

void nnr_set_blend_add(int enabled)
{
	enabled = enabled != 0;
	if (R.blend_add == enabled) return;
	flush_batch();
	R.blend_add = enabled;
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	vita2d_set_blend_mode_add(enabled);
	g_gxm_prog = 0;
	g_gxm_tint_valid = 0;
#endif
}

static void draw_color_rect_internal(float x, float y, float w, float h,
                                     uint32_t c_tl, uint32_t c_tr, uint32_t c_bl, uint32_t c_br)
{
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	int from_pool = 0;
	vita2d_color_vertex *v = (vita2d_color_vertex *)vtx_ring_alloc(4u * sizeof(*v), 16u);
	if (!v) {
		v = (vita2d_color_vertex *)vita2d_pool_memalign(4u * sizeof(*v), 16u);
		if (!v) return;
		from_pool = 1;
	}
	v[0].x = x;     v[0].y = y;     v[0].z = 0.5f; v[0].color = c_tl;
	v[1].x = x + w; v[1].y = y;     v[1].z = 0.5f; v[1].color = c_tr;
	v[2].x = x;     v[2].y = y + h; v[2].z = 0.5f; v[2].color = c_bl;
	v[3].x = x + w; v[3].y = y + h; v[3].z = 0.5f; v[3].color = c_br;
	int err = draw_color_prim_checked(SCE_GXM_PRIMITIVE_TRIANGLE_STRIP, v, 4u);
	if (from_pool) R.pool_pending = 1;
	if (err < 0) nnr_abort_frame();
#else
	(void)c_tr; (void)c_bl; (void)c_br;
	vita2d_draw_rectangle(x, y, w, h, c_tl);
#endif
}

static inline uint32_t lerp_argb(uint32_t a, uint32_t b, float t)
{
	uint32_t out = 0;
	for (int s = 0; s < 32; s += 8) {
		float va = (float)((a >> s) & 0xffu);
		float vb = (float)((b >> s) & 0xffu);
		uint32_t v = (uint32_t)(va + (vb - va) * t + 0.5f);
		if (v > 255u) v = 255u;
		out |= v << s;
	}
	return out;
}

static void ensure_hw_stencil(void)
{
	if (!R.clip_on || R.hw_stencil_valid || !R.in_frame) return;
	flush_batch();
	if (!R.in_frame) return;
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	SceGxmContext *ctx = vita2d_get_context();
	if (!ctx || !g_gxm_scene_open) return;
	R.stencil_dirty = 1;
	float clr_x = R.stencil_frame_init ? (float)R.clip_x0 : 0.0f;
	float clr_y = R.stencil_frame_init ? (float)R.clip_y0 : 0.0f;
	float clr_w = R.stencil_frame_init ? (float)(R.clip_x1 - R.clip_x0) : (float)R.w;
	float clr_h = R.stencil_frame_init ? (float)(R.clip_y1 - R.clip_y0) : (float)R.h;
	R.stencil_frame_init = 1;
	for (int pass = 0; pass < 2; pass++) {
		SceGxmStencilOp op = pass ? SCE_GXM_STENCIL_OP_REPLACE : SCE_GXM_STENCIL_OP_ZERO;
		sceGxmSetFrontStencilRef(ctx, 1);
		sceGxmSetBackStencilRef(ctx, 1);
		sceGxmSetFrontStencilFunc(ctx, SCE_GXM_STENCIL_FUNC_NEVER, op, op, op, 255, 255);
		sceGxmSetBackStencilFunc(ctx, SCE_GXM_STENCIL_FUNC_NEVER, op, op, op, 255, 255);
		float rx = pass ? (float)R.clip_x0 : clr_x;
		float ry = pass ? (float)R.clip_y0 : clr_y;
		float rw = pass ? (float)(R.clip_x1 - R.clip_x0) : clr_w;
		float rh = pass ? (float)(R.clip_y1 - R.clip_y0) : clr_h;
		if (rw > 0.0f && rh > 0.0f) {
			draw_color_rect_internal(rx, ry, rw, rh, 0, 0, 0, 0);
		}
	}
	stencil_test(1);
#endif
	R.hw_stencil_valid = 1;
}

void nnr_set_clip(int enabled, float x, float y, float w, float h)
{
	enabled = enabled != 0;
	if (!enabled && !R.clip_on) return;
	int x0 = (int)floorf(x * R.vs + R.vox + 0.5f);
	int y0 = (int)floorf(y * R.vs + R.voy + 0.5f);
	int x1 = (int)floorf((x + w) * R.vs + R.vox + 0.5f);
	int y1 = (int)floorf((y + h) * R.vs + R.voy + 0.5f);
	if (enabled) {
		if (x0 < 0) x0 = 0;
		if (y0 < 0) y0 = 0;
		if (x1 > R.w) x1 = R.w;
		if (y1 > R.h) y1 = R.h;
		if (x1 < x0) x1 = x0;
		if (y1 < y0) y1 = y0;
		if (R.clip_on && x0 == R.clip_x0 && y0 == R.clip_y0 && x1 == R.clip_x1 && y1 == R.clip_y1)
			return;
	}
	/* Only flush & toggle GXM stencil if a non-axis-aligned draw actually activated HW stencil!
	 * Axis-aligned rects & quads perform exact CPU clipping inline -> ZERO 2-pass stencil thrash! */
	if (R.hw_stencil_valid) {
		flush_batch();
		if (R.in_frame) stencil_test(0);
		R.hw_stencil_valid = 0;
	}
	if (!enabled) {
		R.clip_on = 0;
		R.stencil_dirty = 0;
		return;
	}
	R.clip_x0 = x0; R.clip_y0 = y0; R.clip_x1 = x1; R.clip_y1 = y1;
	R.clip_on = 1;
}

static inline void push_color_quad_tris(float x0, float y0, float x1, float y1,
                                        uint32_t vc_tl, uint32_t vc_tr, uint32_t vc_bl, uint32_t vc_br)
{
	if (R.batch_count > 0) flush_quad_batch();
	if (R.tri_count + 6 > TRI_BATCH_VERTS) flush_tri_batch();
	if (!R.in_frame) return;
	vita2d_color_vertex *v = &R.tri_pending[R.tri_count];
	v[0] = (vita2d_color_vertex){ x0, y0, 0.5f, vc_tl };
	v[1] = (vita2d_color_vertex){ x1, y0, 0.5f, vc_tr };
	v[2] = (vita2d_color_vertex){ x0, y1, 0.5f, vc_bl };
	v[3] = (vita2d_color_vertex){ x1, y0, 0.5f, vc_tr };
	v[4] = (vita2d_color_vertex){ x1, y1, 0.5f, vc_br };
	v[5] = (vita2d_color_vertex){ x0, y1, 0.5f, vc_bl };
	R.tri_count += 6;
}

void nnr_rect(float x, float y, float w, float h, uint32_t color_argb)
{
	if (!R.in_frame || w <= 0.0f || h <= 0.0f) return;
	float x0 = x * R.vs + R.vox, y0 = y * R.vs + R.voy;
	float x1 = x0 + w * R.vs, y1 = y0 + h * R.vs;
	if (R.clip_on && !R.hw_stencil_valid) {
		if (x0 < (float)R.clip_x0) x0 = (float)R.clip_x0;
		if (y0 < (float)R.clip_y0) y0 = (float)R.clip_y0;
		if (x1 > (float)R.clip_x1) x1 = (float)R.clip_x1;
		if (y1 > (float)R.clip_y1) y1 = (float)R.clip_y1;
		if (x1 <= x0 || y1 <= y0) return;
	}
	uint32_t c = to_v2d_premul_if_add(color_argb);
	push_color_quad_tris(x0, y0, x1, y1, c, c, c, c);
}

void nnr_gradient_rect(float x, float y, float w, float h,
                       uint32_t c_tl, uint32_t c_tr, uint32_t c_bl, uint32_t c_br)
{
	if (!R.in_frame || w <= 0.0f || h <= 0.0f) return;
	float x0 = x * R.vs + R.vox, y0 = y * R.vs + R.voy;
	float rw = w * R.vs, rh = h * R.vs;
	float x1 = x0 + rw, y1 = y0 + rh;
	if (R.clip_on && !R.hw_stencil_valid) {
		float cx0 = x0 < (float)R.clip_x0 ? (float)R.clip_x0 : x0;
		float cy0 = y0 < (float)R.clip_y0 ? (float)R.clip_y0 : y0;
		float cx1 = x1 > (float)R.clip_x1 ? (float)R.clip_x1 : x1;
		float cy1 = y1 > (float)R.clip_y1 ? (float)R.clip_y1 : y1;
		if (cx1 <= cx0 || cy1 <= cy0) return;
		if (cx0 != x0 || cx1 != x1 || cy0 != y0 || cy1 != y1) {
			float tx0 = (cx0 - x0) / rw, tx1 = (cx1 - x0) / rw;
			float ty0 = (cy0 - y0) / rh, ty1 = (cy1 - y0) / rh;
			uint32_t top0 = lerp_argb(c_tl, c_tr, tx0), top1 = lerp_argb(c_tl, c_tr, tx1);
			uint32_t bot0 = lerp_argb(c_bl, c_br, tx0), bot1 = lerp_argb(c_bl, c_br, tx1);
			c_tl = lerp_argb(top0, bot0, ty0);
			c_tr = lerp_argb(top1, bot1, ty0);
			c_bl = lerp_argb(top0, bot0, ty1);
			c_br = lerp_argb(top1, bot1, ty1);
			x0 = cx0; y0 = cy0; x1 = cx1; y1 = cy1;
		}
	}
	push_color_quad_tris(x0, y0, x1, y1,
	                     to_v2d_premul_if_add(c_tl), to_v2d_premul_if_add(c_tr),
	                     to_v2d_premul_if_add(c_bl), to_v2d_premul_if_add(c_br));
}

void nnr_tri(float x0, float y0, float x1, float y1, float x2, float y2,
             uint32_t c0, uint32_t c1, uint32_t c2)
{
	if (!R.in_frame) return;
	if (R.clip_on && !R.hw_stencil_valid) ensure_hw_stencil();
	if (R.batch_count > 0) flush_quad_batch();
	if (R.tri_count + 3 > TRI_BATCH_VERTS) flush_tri_batch();
	if (!R.in_frame) return;
	vita2d_color_vertex *v = &R.tri_pending[R.tri_count];
	v[0].x = x0 * R.vs + R.vox; v[0].y = y0 * R.vs + R.voy; v[0].z = 0.5f; v[0].color = to_v2d_premul_if_add(c0);
	v[1].x = x1 * R.vs + R.vox; v[1].y = y1 * R.vs + R.voy; v[1].z = 0.5f; v[1].color = to_v2d_premul_if_add(c1);
	v[2].x = x2 * R.vs + R.vox; v[2].y = y2 * R.vs + R.voy; v[2].z = 0.5f; v[2].color = to_v2d_premul_if_add(c2);
	R.tri_count += 3;
}

void nnr_bezier_strip(float x0, float y0, float cx, float cy, float x1, float y1,
                      float half_width, uint32_t c_start, uint32_t c_end, int segments)
{
	if (R.clip_on && !R.hw_stencil_valid) ensure_hw_stencil();
	flush_batch();
	if (!R.in_frame || half_width <= 0.0f) return;
	if (segments < 4) segments = 4;
	if (segments > 32) segments = 32;
	unsigned int vcount = (unsigned int)(segments + 1) * 2u;
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	int from_pool = 0;
	vita2d_color_vertex *v = (vita2d_color_vertex *)vtx_ring_alloc(vcount * sizeof(*v), 16u);
	if (!v) {
		v = (vita2d_color_vertex *)vita2d_pool_memalign(vcount * sizeof(*v), 16u);
		if (!v) return;
		from_pool = 1;
	}
	float hw = half_width * R.vs;
	for (int i = 0; i <= segments; i++) {
		float t = (float)i / (float)segments;
		float u = 1.0f - t;
		float px = (u * u * x0 + 2.0f * u * t * cx + t * t * x1) * R.vs + R.vox;
		float py = (u * u * y0 + 2.0f * u * t * cy + t * t * y1) * R.vs + R.voy;
		float tx = 2.0f * u * (cx - x0) + 2.0f * t * (x1 - cx);
		float ty = 2.0f * u * (cy - y0) + 2.0f * t * (y1 - cy);
		float len = sqrtf(tx * tx + ty * ty);
		float nx = len > 1e-4f ? -ty / len : 0.0f;
		float ny = len > 1e-4f ?  tx / len : 1.0f;
		/* Taper tail and head slightly for sleek Sanguosha attack arc look */
		float taper = 0.35f + 0.65f * sinf(t * 3.14159265f);
		uint32_t col = to_v2d_premul_if_add(lerp_argb(c_start, c_end, t));
		v[i * 2 + 0].x = px + nx * hw * taper;
		v[i * 2 + 0].y = py + ny * hw * taper;
		v[i * 2 + 0].z = 0.5f;
		v[i * 2 + 0].color = col;
		v[i * 2 + 1].x = px - nx * hw * taper;
		v[i * 2 + 1].y = py - ny * hw * taper;
		v[i * 2 + 1].z = 0.5f;
		v[i * 2 + 1].color = col;
	}
	int err = draw_color_prim_checked(SCE_GXM_PRIMITIVE_TRIANGLE_STRIP, v, vcount);
	if (from_pool) R.pool_pending = 1;
	if (err < 0) nnr_abort_frame();
#else
	(void)x0; (void)y0; (void)cx; (void)cy; (void)x1; (void)y1;
	(void)c_start; (void)c_end; (void)vcount;
#endif
	R.draws++;
}

void nnr_line_thick(float x0, float y0, float x1, float y1,
                    float thick, uint32_t c0, uint32_t c1)
{
	if (!R.in_frame || thick <= 0.0f) return;
	if (R.clip_on && !R.hw_stencil_valid) ensure_hw_stencil();
	float ax0 = x0 * R.vs + R.vox, ay0 = y0 * R.vs + R.voy;
	float ax1 = x1 * R.vs + R.vox, ay1 = y1 * R.vs + R.voy;
	float dx = ax1 - ax0, dy = ay1 - ay0;
	float len = sqrtf(dx * dx + dy * dy);
	if (len < 0.001f) return;
	float hw = thick * R.vs * 0.5f;
	float nx = (-dy / len) * hw;
	float ny = ( dx / len) * hw;
	if (R.batch_count > 0) flush_quad_batch();
	if (R.tri_count + 6 > TRI_BATCH_VERTS) flush_tri_batch();
	if (!R.in_frame) return;
	uint32_t vc0 = to_v2d_premul_if_add(c0);
	uint32_t vc1 = to_v2d_premul_if_add(c1);
	vita2d_color_vertex *v = &R.tri_pending[R.tri_count];
	v[0] = (vita2d_color_vertex){ ax0 + nx, ay0 + ny, 0.5f, vc0 };
	v[1] = (vita2d_color_vertex){ ax0 - nx, ay0 - ny, 0.5f, vc0 };
	v[2] = (vita2d_color_vertex){ ax1 + nx, ay1 + ny, 0.5f, vc1 };
	v[3] = (vita2d_color_vertex){ ax0 - nx, ay0 - ny, 0.5f, vc0 };
	v[4] = (vita2d_color_vertex){ ax1 - nx, ay1 - ny, 0.5f, vc1 };
	v[5] = (vita2d_color_vertex){ ax1 + nx, ay1 + ny, 0.5f, vc1 };
	R.tri_count += 6;
}

void nnr_quad(int tex, float x, float y, float w, float h,
              float u0, float v0, float u1, float v1, uint32_t color_argb)
{
	if (!R.in_frame || w <= 0.0f || h <= 0.0f) return;
	if (R.tri_count > 0) flush_tri_batch();
	int id = tex, slot = tex_slot(tex);
	if (!slot) { nnr_rect(x, y, w, h, color_argb); return; }
	x = floorf(x * R.vs + R.vox + 0.5f);
	y = floorf(y * R.vs + R.voy + 0.5f);
	w *= R.vs; h *= R.vs;
	const tex_t *t = &R.tex[slot];
	float du = u1 - u0, dv = v1 - v0;
	if (!(du > 0.0f) || !(dv > 0.0f)) return;
	if (R.clip_on && !R.hw_stencil_valid) {
		float cx0 = x < (float)R.clip_x0 ? (float)R.clip_x0 : x;
		float cy0 = y < (float)R.clip_y0 ? (float)R.clip_y0 : y;
		float cx1 = (x + w) > (float)R.clip_x1 ? (float)R.clip_x1 : (x + w);
		float cy1 = (y + h) > (float)R.clip_y1 ? (float)R.clip_y1 : (y + h);
		if (cx1 <= cx0 || cy1 <= cy0) return;
		if (cx0 != x || cy0 != y || cx1 != x + w || cy1 != y + h) {
			float inv_w = 1.0f / w, inv_h = 1.0f / h;
			float nu0 = u0 + (cx0 - x) * inv_w * du;
			float nv0 = v0 + (cy0 - y) * inv_h * dv;
			u1 = u0 + (cx1 - x) * inv_w * du;
			v1 = v0 + (cy1 - y) * inv_h * dv;
			u0 = nu0; v0 = nv0;
			du = u1 - u0; dv = v1 - v0;
			x = cx0; y = cy0; w = cx1 - cx0; h = cy1 - cy0;
		}
	}
	if (w < 0.01f || h < 0.01f) return;
	uint32_t tint = to_v2d(color_argb);
	if (R.batching) {
		if (R.batch_count && (R.batch_id != id || R.batch_color != tint || R.batch_count == BATCH_QUADS))
			flush_batch();
		if (!R.in_frame) return;
		nnp_texture_used(id);
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
		R.tex[slot].ring_used[R.tex[slot].ring_idx] = nnp_resources()->serial;
#endif
		R.batch_id = id;
		R.batch_color = tint;
		quad_part_t *q = &R.pending[R.batch_count++];
		q->x0 = x; q->y0 = y; q->x1 = x + w; q->y1 = y + h;
		q->u0 = u0; q->v0 = v0; q->u1 = u1; q->v1 = v1;
	} else {
		float tx = u0 * (float)t->w, ty = v0 * (float)t->h;
		float sx = (float)t->w * du, sy = (float)t->h * dv;
		if (sx < 0.01f || sy < 0.01f) return;
		nnp_texture_used(id);
		vita2d_draw_texture_tint_part_scale(t->t, x, y, tx, ty, sx, sy, w / sx, h / sy, tint);
		R.pool_pending = 1;
		R.draws++;
	}
}

void nnr_quad_rot(int tex, float cx, float cy, float w, float h,
                  float u0, float v0, float u1, float v1, uint32_t color_argb,
                  float cs, float sn)
{
	if (R.clip_on && !R.hw_stencil_valid) ensure_hw_stencil();
	flush_batch();
	if (!R.in_frame) return;
	int id = tex, slot = tex_slot(tex);
	if (!slot) { nnr_rect(cx - w * 0.5f, cy - h * 0.5f, w, h, color_argb); return; }
	cx = cx * R.vs + R.vox; cy = cy * R.vs + R.voy; w *= R.vs; h *= R.vs;
	const tex_t *t = &R.tex[slot];
#if defined(__vita__) || defined(NN_VITA2D_GXM_WRAP_TEST)
	int from_pool = 0;
	vita2d_texture_vertex *v = (vita2d_texture_vertex *)vtx_ring_alloc(6u * sizeof(*v), 16u);
	if (!v) {
		v = (vita2d_texture_vertex *)vita2d_pool_memalign(6u * sizeof(*v), 16u);
		if (!v) return;
		from_pool = 1;
	}
	float hw = w * 0.5f, hh = h * 0.5f;
	float x_tl = cx - hw * cs + hh * sn, y_tl = cy - hw * sn - hh * cs;
	float x_tr = cx + hw * cs + hh * sn, y_tr = cy + hw * sn - hh * cs;
	float x_bl = cx - hw * cs - hh * sn, y_bl = cy - hw * sn + hh * cs;
	float x_br = cx + hw * cs - hh * sn, y_br = cy + hw * sn + hh * cs;
	v[0] = (vita2d_texture_vertex){ x_tl, y_tl, 0.5f, u0, v0 };
	v[1] = (vita2d_texture_vertex){ x_tr, y_tr, 0.5f, u1, v0 };
	v[2] = (vita2d_texture_vertex){ x_bl, y_bl, 0.5f, u0, v1 };
	v[3] = (vita2d_texture_vertex){ x_tr, y_tr, 0.5f, u1, v0 };
	v[4] = (vita2d_texture_vertex){ x_br, y_br, 0.5f, u1, v1 };
	v[5] = (vita2d_texture_vertex){ x_bl, y_bl, 0.5f, u0, v1 };
	nnp_texture_used(id);
	R.tex[slot].ring_used[R.tex[slot].ring_idx] = nnp_resources()->serial;
	int err = draw_tex_prim_checked(t->t, v, 6u, to_v2d(color_argb));
	if (from_pool) R.pool_pending = 1;
	if (err < 0) nnr_abort_frame();
#else
	(void)id; (void)cs; (void)sn; (void)t;
#endif
	R.draws++;
}

void nnr_nineslice_glow(int tex, float x, float y, float w, float h,
                        float border, uint32_t color_argb)
{
	if (!R.in_frame || w <= 0.0f || h <= 0.0f) return;
	if (border <= 0.0f || !tex_slot(tex)) {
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
	for (int r = 0; r < 3; r++) {
		for (int c = 0; c < 3; c++) {
			float cw = xs[c + 1] - xs[c], ch = ys[r + 1] - ys[r];
			if (cw > 0.0f && ch > 0.0f)
				nnr_quad(tex, xs[c], ys[r], cw, ch, us[c], vs[r], us[c + 1], vs[r + 1], color_argb);
		}
	}
}
