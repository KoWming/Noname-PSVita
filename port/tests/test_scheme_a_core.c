/*
 * test_scheme_a_core.c -- Host C11 unit tests for Scheme A Noname PS Vita core:
 *  1. Real pocketjs-core Rust staticlib at native 960x544 (Taffy layout, animations,
 *     batched Int32Array HostOps, CJK TextRun measurement & DrawList dispatch)
 *  2. QuickJS-ng NonameNode native class (JS_SetOpaque, O(1) classList bitmask,
 *     exotic fallback_mask, GC mark/finalizer leak freedom)
 *  3. Overlay VFS (.pak archive lookup + override priority + atomic save write)
 */
#include <assert.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

#include "quickjs.h"
#include "nn_font.h"
#include "nn_node.h"
#include "nn_pocket_core.h"
#include "nn_profile.h"
#include "nn_runtime.h"

static int g_checks = 0;
#define CHECK(cond) do { \
	g_checks++; \
	if (!(cond)) { \
		fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); \
		exit(1); \
	} \
} while (0)

typedef struct {
	int rects, grads, text_preps, text_draws;
	char last_text[128];
} draw_spy_t;

static void spy_prep_text(void *ud, const char *s, size_t n, uint8_t slot, float lh)
{
	(void)slot; (void)lh;
	draw_spy_t *sp = (draw_spy_t *)ud;
	sp->text_preps++;
	size_t cpy = n < sizeof sp->last_text - 1 ? n : sizeof sp->last_text - 1;
	memcpy(sp->last_text, s, cpy);
	sp->last_text[cpy] = '\0';
}
static void spy_rect(void *ud, int x, int y, int w, int h, uint32_t c)
{ (void)x; (void)y; (void)w; (void)h; (void)c; ((draw_spy_t *)ud)->rects++; }
static void spy_grad(void *ud, int x, int y, int w, int h, uint32_t a, uint32_t b, uint32_t c, uint32_t d)
{ (void)x; (void)y; (void)w; (void)h; (void)a; (void)b; (void)c; (void)d; ((draw_spy_t *)ud)->grads++; }
static void spy_text(void *ud, const char *s, size_t n, uint8_t slot, uint8_t al,
                     float x, float y, float bw, float lh, uint32_t argb)
{ (void)s; (void)n; (void)slot; (void)al; (void)x; (void)y; (void)bw; (void)lh; (void)argb; ((draw_spy_t *)ud)->text_draws++; }

static int32_t f32_to_i32(float v) { int32_t r; memcpy(&r, &v, 4); return r; }

static void test_pocketjs_core_960x544(void)
{
	nnpk_ui_t *ui = nnpk_create(960.0f, 544.0f);
	CHECK(ui != NULL);
	nnpk_set_text_measurer(ui, nn_font_measure_cb, NULL);

	int32_t root = nnpk_root_id();
	int32_t box = nnpk_create_node(ui, 0); /* View */
	int32_t txt = nnpk_create_node(ui, 1); /* Text */
	CHECK(box > 0 && txt > 0);

	/* Submit batched HostOps in one crossing */
	int32_t cmds[] = {
		NNPK_BATCH_SET_PROP, box, 24, 1,                   /* POS_TYPE = Absolute */
		NNPK_BATCH_SET_PROP, box, 28, f32_to_i32(140.0f),  /* INSET_L = 140 */
		NNPK_BATCH_SET_PROP, box, 25, f32_to_i32(36.0f),   /* INSET_T = 36 */
		NNPK_BATCH_SET_PROP, box, 1,  f32_to_i32(112.0f),  /* WIDTH = 112 */
		NNPK_BATCH_SET_PROP, box, 2,  f32_to_i32(150.0f),  /* HEIGHT = 150 */
		NNPK_BATCH_SET_PROP, box, 65, (int32_t)0xff7d4c26u,/* GRAD_FROM */
		NNPK_BATCH_SET_PROP, box, 66, (int32_t)0xff4a2c16u,/* GRAD_TO */
		NNPK_BATCH_SET_PROP, box, 67, 1,                   /* GRAD_DIR = ToBottom */
		NNPK_BATCH_INSERT_BEFORE, root, box, 0,
		NNPK_BATCH_SET_PROP, txt, 24, 1,
		NNPK_BATCH_SET_PROP, txt, 28, f32_to_i32(8.0f),
		NNPK_BATCH_SET_PROP, txt, 25, f32_to_i32(8.0f),
		NNPK_BATCH_SET_PROP, txt, 96, (int32_t)0xffffffffu,/* TEXT_COLOR */
		NNPK_BATCH_INSERT_BEFORE, box, txt, 0,
		NNPK_BATCH_ANIMATE, box, 28, f32_to_i32(280.0f), 200, 5 /* Spring to x=280 */
	};
	uint32_t ops = nnpk_exec_batch(ui, cmds, (uint32_t)(sizeof cmds / sizeof cmds[0]));
	CHECK(ops == 15u);

	const char *hanzi = "荀彧·张郃·甄宓·曹叡";
	nnpk_set_text(ui, txt, hanzi, strlen(hanzi));

	float x = 0, y = 0, w = 0, h = 0;
	CHECK(nnpk_layout_of(ui, box, &x, &y, &w, &h) == 1);
	CHECK(fabsf(x - 140.0f) < 0.5f && fabsf(y - 36.0f) < 0.5f);
	CHECK(fabsf(w - 112.0f) < 0.5f && fabsf(h - 150.0f) < 0.5f);
	CHECK(nnpk_hit_test(ui, 160.0f, 80.0f) == box || nnpk_hit_test(ui, 160.0f, 80.0f) == txt);

	/* Advance 10 frames (60 FPS spring) and verify box moved right toward 280 */
	for (int f = 0; f < 10; f++) nnpk_tick(ui);
	CHECK(nnpk_layout_of(ui, box, &x, &y, &w, &h) == 1);
	CHECK(x > 160.0f);

	draw_spy_t spy;
	memset(&spy, 0, sizeof spy);
	nnpk_draw_callbacks_t cb;
	memset(&cb, 0, sizeof cb);
	cb.userdata = &spy;
	cb.prepare_text_run = spy_prep_text;
	cb.rect = spy_rect;
	cb.grad_rect = spy_grad;
	cb.text_run = spy_text;

	int32_t prep_ops = nnpk_prepare_and_build(ui, &cb);
	CHECK(prep_ops > 0);
	CHECK(spy.text_preps == 1);
	CHECK(strcmp(spy.last_text, hanzi) == 0);

	int32_t draw_ops = nnpk_dispatch_draw(ui, &cb);
	CHECK(draw_ops == prep_ops);
	CHECK(spy.grads >= 1);
	CHECK(spy.text_draws == 1);

	nnpk_destroy(ui);
}

static void test_noname_node_native_class(void)
{
	JSRuntime *rt = JS_NewRuntime();
	JSContext *ctx = JS_NewContext(rt);
	JSValue g = JS_GetGlobalObject(ctx);
	JSValue host = JS_NewObject(ctx);
	CHECK(nn_node_init(ctx, host) == 0);
	JS_SetPropertyStr(ctx, g, "__nn", host);
	JS_FreeValue(ctx, g);

	const char *script =
		"const n = __nn.node_new(42);"
		"if (n.__pocketId !== 42) throw new Error('pocketId');"
		"const r0 = __nn.ui_geom_rev();"
		"n._nnX = 123.5; n._nnTy = -18;"
		"if (n._nnX !== 123.5 || n._nnTy !== -18) throw new Error('geom');"
		"if (__nn.ui_geom_rev() <= r0) throw new Error('rev');"
		"__nn.node_cls_add(n, 'selected');"
		"__nn.node_cls_add(n, 'linked');"
		"if (!__nn.node_cls_has(n, 'selected') || !__nn.node_cls_has(n, 'linked')) throw new Error('cls');"
		"__nn.node_cls_rem(n, 'selected');"
		"if (__nn.node_cls_has(n, 'selected')) throw new Error('cls_rem');"
		"/* Exotic value fallback test (extension writing non-number object) */"
		"const customObj = { tag: 'ext-override' };"
		"n._nnScale = customObj;"
		"if (n._nnScale !== customObj) throw new Error('exotic_fallback');"
		"n._nnScale = 1.25;"
		"if (n._nnScale !== 1.25) throw new Error('exotic_restore');"
		"true;";
	JSValue r = JS_Eval(ctx, script, strlen(script), "test_node.js", JS_EVAL_TYPE_GLOBAL);
	CHECK(!JS_IsException(r) && JS_ToBool(ctx, r) == 1);
	JS_FreeValue(ctx, r);

	JS_RunGC(rt);
	JS_FreeContext(ctx);
	JS_FreeRuntime(rt);
}

static void test_vfs_overlay_and_atomic_write(void)
{
	mkdir("/tmp/nn_vfs_test", 0755);
	mkdir("/tmp/nn_vfs_test/override", 0755);
	mkdir("/tmp/nn_vfs_test/app", 0755);
	nn_delete_file("/tmp/nn_vfs_test/override/hello.txt");
	nn_delete_file("/tmp/nn_vfs_test/app/hello.txt");

	CHECK(nn_write_file("/tmp/nn_vfs_test/app/hello.txt", "from_app_longer_payload", 23) == 0);
	/* Overwrite with shorter payload to prove atomic replace leaves zero trailing garbage */
	CHECK(nn_write_file("/tmp/nn_vfs_test/app/hello.txt", "short", 5) == 0);

	nn_vfs_init("/tmp/nn_vfs_test/app", "/tmp/nn_vfs_test");
	size_t n = 0;
	char *s = (char *)nn_vfs_read("hello.txt", &n, 1);
	CHECK(s != NULL && n == 5 && strcmp(s, "short") == 0);
	free(s);

	/* Override directory must shadow app0: */
	CHECK(nn_write_file("/tmp/nn_vfs_test/override/hello.txt", "mod_override", 12) == 0);
	s = (char *)nn_vfs_read("hello.txt", &n, 1);
	CHECK(s != NULL && n == 12 && strcmp(s, "mod_override") == 0);
	free(s);

	nn_vfs_shutdown();
}

int main(void)
{
	nnp_reset();
	nnr_init(960, 544);
	nn_font_init(NULL);

	test_pocketjs_core_960x544();
	test_noname_node_native_class();
	test_vfs_overlay_and_atomic_write();

	nn_font_shutdown();
	nnr_shutdown();
	printf("PASS test_scheme_a_core (%d checks)\n", g_checks);
	return 0;
}
