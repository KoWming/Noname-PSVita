/*
 * test_vita2d_gxm_recovery.c -- C11 ASan/UBSan fault-injection & GXM MMU test for
 * render_vita2d.c (LiveArea pause/resume, full GXM restart texture remapping,
 * 4-slot vertex ring, SceGxmNotification deferred free, and Scheme A bezier/gradient draws).
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <psp2/gxm.h>
#include <vita2d.h>
#include "nn_profile.h"
#include "nn_runtime.h"

extern void nnr_test_set_ui_overlaid(int overlaid);

static int g_checks = 0;
#define CHECK(cond) do { \
	g_checks++; \
	if (!(cond)) { \
		fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); \
		exit(1); \
	} \
} while (0)

static SceGxmVertexProgram g_col_vp = {1}, g_tex_vp = {2};
static SceGxmFragmentProgram g_col_fp = {3}, g_tex_fp = {4};
static SceGxmProgramParameter g_col_wvp = {5}, g_tex_wvp = {6}, g_tex_tint = {7};
SceGxmVertexProgram *_vita2d_colorVertexProgram = &g_col_vp;
SceGxmFragmentProgram *_vita2d_colorFragmentProgram = &g_col_fp;
const SceGxmProgramParameter *_vita2d_colorWvpParam = &g_col_wvp;
SceGxmVertexProgram *_vita2d_textureVertexProgram = &g_tex_vp;
SceGxmFragmentProgram *_vita2d_textureTintFragmentProgram = &g_tex_fp;
const SceGxmProgramParameter *_vita2d_textureWvpParam = &g_tex_wvp;
const SceGxmProgramParameter *_vita2d_textureTintColorParam = &g_tex_tint;
float _vita2d_ortho_matrix[16] = { 1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1 };

static SceGxmContext g_ctx = {42};
static SceGxmRenderTarget g_rt = {1};
static SceGxmSyncObject g_sync = {10};
static SceGxmColorSurface g_surf = {20};
static SceGxmDepthStencilSurface g_dsurf = {30};
static uint16_t g_indices[4096];
static uint8_t g_pool[65536];
static unsigned int g_pool_pos = 0;
static float g_ubuf_v[32], g_ubuf_f[32];
static volatile unsigned int g_notif_region[128];

#define MMU_CAP 512
static struct {
	int gxm_alive;
	int real_in_scene;
	int begin_fail_always;
	int finish_calls;
	int draw_calls;
	int free_calls;
	int unmap_calls, map_calls;
	volatile unsigned int *pend_addr;
	unsigned int pend_val;
	const void *mapped[MMU_CAP];
	const void *last_tex_datap;
} M;

static int mmu_is_mapped(const void *p)
{
	for (int i = 0; i < MMU_CAP; i++) if (M.mapped[i] == p) return 1;
	return 0;
}

double nn_now_ms(void) { static double t = 1000.0; t += 1.0; return t; }
void nn_log(const char *fmt, ...) { (void)fmt; }

int sceGxmBeginScene(SceGxmContext *c, unsigned int f, const SceGxmRenderTarget *rt,
                     const SceGxmValidRegion *vr, SceGxmSyncObject *vs,
                     SceGxmSyncObject *fs, const SceGxmColorSurface *cs,
                     const SceGxmDepthStencilSurface *ds)
{
	(void)c; (void)f; (void)rt; (void)vr; (void)vs; (void)fs; (void)cs; (void)ds;
	if (M.begin_fail_always) return SCE_GXM_ERROR_DRIVER;
	if (M.real_in_scene) return SCE_GXM_ERROR_WITHIN_SCENE;
	M.real_in_scene = 1;
	return 0;
}

int sceGxmEndScene(SceGxmContext *c, const SceGxmNotification *vn, const SceGxmNotification *fn)
{
	(void)c; (void)vn;
	if (!M.real_in_scene) return SCE_GXM_ERROR_NOT_WITHIN_SCENE;
	M.real_in_scene = 0;
	if (fn && fn->address) {
		if (M.pend_addr) *M.pend_addr = M.pend_val;
		M.pend_addr = fn->address;
		M.pend_val = fn->value;
	}
	return 0;
}

int sceGxmDisplayQueueAddEntry(SceGxmSyncObject *o, SceGxmSyncObject *n, const void *cb)
{ (void)o; (void)n; (void)cb; return 0; }

extern int __wrap_sceGxmBeginScene(SceGxmContext*, unsigned int, const SceGxmRenderTarget*,
                                   const SceGxmValidRegion*, SceGxmSyncObject*, SceGxmSyncObject*,
                                   const SceGxmColorSurface*, const SceGxmDepthStencilSurface*);
extern int __wrap_sceGxmEndScene(SceGxmContext*, const SceGxmNotification*, const SceGxmNotification*);
extern int __wrap_sceGxmDisplayQueueAddEntry(SceGxmSyncObject*, SceGxmSyncObject*, const void*);

/* Stubs for libvita2d & SceGxm */
int vita2d_init_advanced(unsigned int sz) { (void)sz; M.gxm_alive = 1; g_pool_pos = 0; return 1; }
int vita2d_fini(void) { M.gxm_alive = 0; memset(M.mapped, 0, sizeof M.mapped); return 1; }
void vita2d_set_vblank_wait(int v) { (void)v; }
void vita2d_set_clear_color(unsigned int c) { (void)c; }
void vita2d_clear_screen(void) {}
void vita2d_set_blend_mode_add(int a) { (void)a; }
void vita2d_texture_set_alloc_memblock_type(int t) { (void)t; }
SceGxmContext *vita2d_get_context(void) { return M.gxm_alive ? &g_ctx : NULL; }
void vita2d_start_drawing(void)
{
	g_pool_pos = 0;
	(void)__wrap_sceGxmBeginScene(&g_ctx, 0, &g_rt, NULL, &g_sync, &g_sync, &g_surf, &g_dsurf);
}
void vita2d_end_drawing(void) { (void)__wrap_sceGxmEndScene(&g_ctx, NULL, NULL); }
void vita2d_swap_buffers(void) { (void)__wrap_sceGxmDisplayQueueAddEntry(&g_sync, &g_sync, NULL); }
void vita2d_wait_rendering_done(void) { M.finish_calls++; if (M.pend_addr) *M.pend_addr = M.pend_val; }
unsigned int vita2d_pool_free_space(void) { return (unsigned int)sizeof(g_pool) - g_pool_pos; }
void *vita2d_pool_memalign(unsigned int sz, unsigned int al)
{
	unsigned int p = (g_pool_pos + al - 1u) & ~(al - 1u);
	if (p + sz > sizeof g_pool) return NULL;
	g_pool_pos = p + sz;
	return g_pool + p;
}
uint16_t *vita2d_get_linear_indices(void) { return g_indices; }

vita2d_texture *vita2d_create_empty_texture_format(unsigned int w, unsigned int h, unsigned int f)
{
	(void)f;
	vita2d_texture *t = (vita2d_texture *)malloc(sizeof *t);
	memset(t, 0xCC, sizeof *t); /* Deliberately dirty like stock libvita2d.a! */
	t->datap = (uint8_t *)calloc((size_t)w * (size_t)h, 4u);
	t->stride = w * 4u;
	t->w = w; t->h = h;
	M.last_tex_datap = t->datap;
	sceGxmMapMemory(t->datap, (size_t)t->stride * h, SCE_GXM_MEMORY_ATTRIB_RW);
	return t;
}
void vita2d_free_texture(vita2d_texture *t)
{
	if (!t) return;
	/* Assert our bugfix zeroed gxm_rtgt and depth_UID! */
	CHECK(t->gxm_rtgt == NULL && t->depth_UID == 0);
	M.free_calls++;
	free(t->datap);
	free(t);
}
void *vita2d_texture_get_datap(const vita2d_texture *t) { return t->datap; }
unsigned int vita2d_texture_get_stride(const vita2d_texture *t) { return t->stride; }
void vita2d_texture_set_filters(vita2d_texture *t, int minf, int magf)
{ (void)t; (void)minf; (void)magf; }
void vita2d_draw_texture_tint_part_scale(const vita2d_texture *t, float x, float y,
                                         float tx, float ty, float tw, float th,
                                         float xs, float ys, uint32_t color)
{ (void)t; (void)x; (void)y; (void)tx; (void)ty; (void)tw; (void)th; (void)xs; (void)ys; (void)color; M.draw_calls++; }

volatile unsigned int *sceGxmGetNotificationRegion(void) { return g_notif_region; }
int sceGxmMapMemory(void *b, size_t s, int f)
{
	(void)s; (void)f;
	if (!M.gxm_alive) return -1;
	M.map_calls++;
	for (int i = 0; i < MMU_CAP; i++) if (!M.mapped[i]) { M.mapped[i] = b; return 0; }
	return -1;
}
int sceGxmUnmapMemory(void *b)
{
	M.unmap_calls++;
	for (int i = 0; i < MMU_CAP; i++) if (M.mapped[i] == b) { M.mapped[i] = NULL; return 0; }
	return -1;
}
int sceGxmFinish(SceGxmContext *c) { (void)c; M.finish_calls++; return 0; }
int sceGxmDisplayQueueFinish(void) { return 0; }
void sceGxmSetVertexProgram(SceGxmContext *c, const SceGxmVertexProgram *p) { (void)c; (void)p; }
void sceGxmSetFragmentProgram(SceGxmContext *c, const SceGxmFragmentProgram *p) { (void)c; (void)p; }
int sceGxmReserveVertexDefaultUniformBuffer(SceGxmContext *c, void **ub) { (void)c; *ub = g_ubuf_v; return 0; }
int sceGxmReserveFragmentDefaultUniformBuffer(SceGxmContext *c, void **ub) { (void)c; *ub = g_ubuf_f; return 0; }
int sceGxmSetUniformDataF(void *ub, const SceGxmProgramParameter *p, unsigned int off, unsigned int cnt, const float *d)
{ (void)ub; (void)p; (void)off; (void)cnt; (void)d; return 0; }
void sceGxmSetBackPolygonMode(SceGxmContext *c, SceGxmPolygonMode m) { (void)c; (void)m; }
int sceGxmSetFragmentTexture(SceGxmContext *c, unsigned int i, const SceGxmTexture *t)
{ (void)c; (void)i; (void)t; return 0; }
int sceGxmSetVertexStream(SceGxmContext *c, unsigned int i, const void *v)
{ (void)c; (void)i; CHECK(v != NULL); return 0; }
int sceGxmDraw(SceGxmContext *c, SceGxmPrimitiveType p, SceGxmIndexFormat f, const void *idx, unsigned int cnt)
{ (void)c; (void)p; (void)f; (void)idx; (void)cnt; M.draw_calls++; return 0; }
void sceGxmSetFrontStencilRef(SceGxmContext *c, unsigned int r) { (void)c; (void)r; }
void sceGxmSetBackStencilRef(SceGxmContext *c, unsigned int r) { (void)c; (void)r; }
void sceGxmSetFrontStencilFunc(SceGxmContext *c, SceGxmStencilFunc f, SceGxmStencilOp a, SceGxmStencilOp b, SceGxmStencilOp d, unsigned char m1, unsigned char m2)
{ (void)c; (void)f; (void)a; (void)b; (void)d; (void)m1; (void)m2; }
void sceGxmSetBackStencilFunc(SceGxmContext *c, SceGxmStencilFunc f, SceGxmStencilOp a, SceGxmStencilOp b, SceGxmStencilOp d, unsigned char m1, unsigned char m2)
{ (void)c; (void)f; (void)a; (void)b; (void)d; (void)m1; (void)m2; }

int main(void)
{
	nnp_reset();
	nnr_init(960, 544);

	/* 1. Verify zero-stall 4-slot vertex ring + extended primitives (gradient + bezier + 9-slice) */
	uint8_t px[16 * 16 * 4];
	memset(px, 0xff, sizeof px);
	int tex = nnr_texture_create(px, 16, 16, 1);
	CHECK(tex > 0);
	int finish_before = M.finish_calls;

	for (int f = 0; f < 16; f++) {
		nnr_begin_frame(0xff14120fu);
		nnr_gradient_rect(0, 0, 960, 544, 0xff2b2118u, 0xff2b2118u, 0xff19130eu, 0xff19130eu);
		nnr_set_clip(1, 10, 10, 940, 520);
		nnr_quad(tex, 100, 100, 80, 112, 0, 0, 1, 1, 0xffffffffu);
		nnr_nineslice_glow(tex, 92, 92, 96, 128, 12, 0xffffd85au);
		nnr_set_blend_add(1);
		nnr_bezier_strip(880, 460, 520, 220, 480, 110, 4.5f, 0x55ff5a30u, 0xffffd85au, 20);
		nnr_set_blend_add(0);
		nnr_set_clip(0, 0, 0, 0, 0);
		nnr_end_frame();
		/* Update texture dynamically across frames without blocking on sceGxmFinish */
		nnr_texture_update(tex, px);
	}
	CHECK(M.finish_calls == finish_before);
	CHECK(M.draw_calls > 32);

	/* 2. Simulate PS button -> LiveArea overlay: must pause cleanly WITHOUT tearing down GXM */
	M.begin_fail_always = 1;
	nnr_test_set_ui_overlaid(1);
	nnr_begin_frame(0xff000000u);
	CHECK(nnr_is_background_paused() == 1);
	CHECK(nnr_renderer_restarts() == 0);

	/* Return from LiveArea -> resume cleanly */
	nnr_test_set_ui_overlaid(0);
	M.begin_fail_always = 0;
	nnr_begin_frame(0xff000000u);
	CHECK(nnr_is_background_paused() == 0);
	CHECK(nnr_consume_resume_refresh() == 1);
	nnr_end_frame();

	/* 3. Simulate wedged GXM driver -> automatic restart + texture MMU remap */
	int maps_before = M.map_calls;
	CHECK(nnr_restart_renderer() == 1);
	CHECK(nnr_renderer_restarts() == 1);
	CHECK(M.map_calls > maps_before);
	CHECK(mmu_is_mapped(M.last_tex_datap) == 1);

	/* 4. Deferred destroy of in-flight texture + clean shutdown */
	nnr_begin_frame(0xff000000u);
	nnr_quad(tex, 10, 10, 32, 32, 0, 0, 1, 1, 0xffffffffu);
	nnr_end_frame();
	nnr_texture_destroy(tex);
	nnr_shutdown();
	CHECK(M.free_calls >= 1);

	printf("PASS test_vita2d_gxm_recovery (%d checks, zero-stall 16 frames, LiveArea & MMU restart verified)\n", g_checks);
	return 0;
}
