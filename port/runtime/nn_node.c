/*
 * nn_node.c -- QuickJS-ng native C NonameNode class (JS_SetOpaque + fallback_mask).
 *
 * Implements zero-closure C prototype accessors for Noname's high-frequency DOM-backed
 * entities (Player, Card, Dialog, Control, Button). Exotic properties written by third-party
 * extensions fall back cleanly per-field into a lazily created GC-marked exotic object.
 */
#include "nn_node.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

static JSClassID g_node_class_id = 0;
static uint32_t g_ui_geom_rev = 1;

uint32_t nn_ui_geom_rev(void) { return g_ui_geom_rev; }
void nn_ui_geom_bump(void) { g_ui_geom_rev++; }

enum {
	NNF_POCKET_ID = 0,
	NNF_X,
	NNF_Y,
	NNF_W,
	NNF_H,
	NNF_TX,
	NNF_TY,
	NNF_SCALE,
	NNF_ROT,
	NNF_OPACITY,
	NNF_ZINDEX,
	NNF_VISIBLE,
	NNF_CLASS_BITS,
	NNF_DIRTY_BITS,
	NNF_COUNT
};

struct nn_node {
	uint32_t fallback_mask;
	uint32_t class_bits;
	uint32_t dirty_bits;
	int32_t pocket_id;
	double x, y, w, h;
	double tx, ty, scale, rot, opacity;
	int32_t z_index;
	uint8_t visible;
	JSValue exotic;
};

static uint32_t class_name_to_bit(const char *s)
{
	if (!s || !s[0]) return 0;
	switch (s[0]) {
	case 's':
		if (!strcmp(s, "selected"))   return NN_CLS_SELECTED;
		if (!strcmp(s, "selectable")) return NN_CLS_SELECTABLE;
		break;
	case 'd':
		if (!strcmp(s, "dead"))       return NN_CLS_DEAD;
		if (!strcmp(s, "disabled"))   return NN_CLS_DISABLED;
		break;
	case 't':
		if (!strcmp(s, "turnedover")) return NN_CLS_TURNEDOVER;
		if (!strcmp(s, "target"))     return NN_CLS_TARGET;
		break;
	case 'l':
		if (!strcmp(s, "linked"))     return NN_CLS_LINKED;
		break;
	case 'o':
		if (!strcmp(s, "out"))        return NN_CLS_OUT;
		break;
	case 'g':
		if (!strcmp(s, "glow"))       return NN_CLS_GLOW;
		if (!strcmp(s, "glows"))      return NN_CLS_GLOW_S;
		break;
	case 'r':
		if (!strcmp(s, "removing"))   return NN_CLS_REMOVING;
		break;
	case 'h':
		if (!strcmp(s, "hidden"))     return NN_CLS_HIDDEN;
		break;
	case 'p':
		if (!strcmp(s, "primary"))    return NN_CLS_PRIMARY;
		break;
	case 'c':
		if (!strcmp(s, "current"))    return NN_CLS_CURRENT;
		break;
	case 'e':
		if (!strcmp(s, "expanded"))   return NN_CLS_EXPANDED;
		break;
	case 'f':
		if (!strcmp(s, "fullskin"))   return NN_CLS_FULLSKIN;
		break;
	default:
		break;
	}
	return 0;
}

static void node_finalizer(JSRuntime *rt, JSValue val)
{
	nn_node_t *n = (nn_node_t *)JS_GetOpaque(val, g_node_class_id);
	if (!n) return;
	JS_FreeValueRT(rt, n->exotic);
	free(n);
}

static void node_gc_mark(JSRuntime *rt, JSValueConst val, JS_MarkFunc *mark_func)
{
	nn_node_t *n = (nn_node_t *)JS_GetOpaque(val, g_node_class_id);
	if (!n) return;
	JS_MarkValue(rt, n->exotic, mark_func);
}

static const JSClassDef g_node_class_def = {
	"NonameNode",
	node_finalizer,
	node_gc_mark,
	NULL,
	NULL
};

nn_node_t *nn_node_from_js(JSValueConst val)
{
	if (!g_node_class_id) return NULL;
	return (nn_node_t *)JS_GetOpaque(val, g_node_class_id);
}

int32_t nn_node_pocket_id(const nn_node_t *n) { return n ? n->pocket_id : 0; }
uint32_t nn_node_class_bits(const nn_node_t *n) { return n ? n->class_bits : 0; }
uint32_t nn_node_dirty_bits(const nn_node_t *n) { return n ? n->dirty_bits : 0; }
void nn_node_clear_dirty(nn_node_t *n) { if (n) n->dirty_bits = 0; }

static JSValue node_ensure_exotic(JSContext *ctx, nn_node_t *n)
{
	if (JS_IsUndefined(n->exotic))
		n->exotic = JS_NewObject(ctx);
	return n->exotic;
}

static const char *const g_nf_names[NNF_COUNT] = {
	"__pocketId", "_nnX", "_nnY", "_nnW", "_nnH",
	"_nnTx", "_nnTy", "_nnScale", "_nnRot", "_nnOpacity",
	"_nnZIndex", "_nnVisible", "_nnClassBits", "_nnDirtyBits"
};

static JSValue node_get_field(JSContext *ctx, JSValueConst this_val, int magic)
{
	nn_node_t *n = nn_node_from_js(this_val);
	if (!n || magic < 0 || magic >= NNF_COUNT) return JS_UNDEFINED;
	if (n->fallback_mask & (1u << magic)) {
		if (!JS_IsUndefined(n->exotic))
			return JS_GetPropertyStr(ctx, n->exotic, g_nf_names[magic]);
		return JS_UNDEFINED;
	}
	switch (magic) {
	case NNF_POCKET_ID:  return JS_NewInt32(ctx, n->pocket_id);
	case NNF_X:          return JS_NewFloat64(ctx, n->x);
	case NNF_Y:          return JS_NewFloat64(ctx, n->y);
	case NNF_W:          return JS_NewFloat64(ctx, n->w);
	case NNF_H:          return JS_NewFloat64(ctx, n->h);
	case NNF_TX:         return JS_NewFloat64(ctx, n->tx);
	case NNF_TY:         return JS_NewFloat64(ctx, n->ty);
	case NNF_SCALE:      return JS_NewFloat64(ctx, n->scale);
	case NNF_ROT:        return JS_NewFloat64(ctx, n->rot);
	case NNF_OPACITY:    return JS_NewFloat64(ctx, n->opacity);
	case NNF_ZINDEX:     return JS_NewInt32(ctx, n->z_index);
	case NNF_VISIBLE:    return JS_NewBool(ctx, n->visible != 0);
	case NNF_CLASS_BITS: return JS_NewUint32(ctx, n->class_bits);
	case NNF_DIRTY_BITS: return JS_NewUint32(ctx, n->dirty_bits);
	default: return JS_UNDEFINED;
	}
}

static __attribute__((noinline)) JSValue node_set_exotic(JSContext *ctx, nn_node_t *n, int magic, JSValueConst val)
{
	JSValue ex = node_ensure_exotic(ctx, n);
	if (JS_IsException(ex)) return JS_EXCEPTION;
	n->fallback_mask |= (1u << magic);
	n->dirty_bits |= NN_DIRTY_VISUAL;
	if (JS_SetPropertyStr(ctx, ex, g_nf_names[magic], JS_DupValue(ctx, val)) < 0)
		return JS_EXCEPTION;
	return JS_UNDEFINED;
}

static JSValue node_set_field(JSContext *ctx, JSValueConst this_val, JSValueConst val, int magic)
{
	nn_node_t *n = nn_node_from_js(this_val);
	if (!n || magic < 0 || magic >= NNF_COUNT) return JS_UNDEFINED;

	if (magic == NNF_VISIBLE) {
		int b = JS_ToBool(ctx, val);
		if (b < 0) return JS_EXCEPTION;
		if (n->visible != (uint8_t)b) {
			n->visible = (uint8_t)b;
			n->dirty_bits |= NN_DIRTY_VISUAL;
			g_ui_geom_rev++;
		}
		n->fallback_mask &= ~(1u << magic);
		return JS_UNDEFINED;
	}
	if (!JS_IsNumber(val)) {
		return node_set_exotic(ctx, n, magic, val);
	}
	double d = 0.0;
	if (JS_ToFloat64(ctx, &d, val) < 0) return JS_EXCEPTION;
	n->fallback_mask &= ~(1u << magic);

	switch (magic) {
	case NNF_POCKET_ID:  n->pocket_id = (int32_t)d; break;
	case NNF_X:          if (n->x != d) { n->x = d; n->dirty_bits |= NN_DIRTY_GEOM; g_ui_geom_rev++; } break;
	case NNF_Y:          if (n->y != d) { n->y = d; n->dirty_bits |= NN_DIRTY_GEOM; g_ui_geom_rev++; } break;
	case NNF_W:          if (n->w != d) { n->w = d; n->dirty_bits |= NN_DIRTY_GEOM; g_ui_geom_rev++; } break;
	case NNF_H:          if (n->h != d) { n->h = d; n->dirty_bits |= NN_DIRTY_GEOM; g_ui_geom_rev++; } break;
	case NNF_TX:         if (n->tx != d) { n->tx = d; n->dirty_bits |= NN_DIRTY_XFORM; g_ui_geom_rev++; } break;
	case NNF_TY:         if (n->ty != d) { n->ty = d; n->dirty_bits |= NN_DIRTY_XFORM; g_ui_geom_rev++; } break;
	case NNF_SCALE:      if (n->scale != d) { n->scale = d; n->dirty_bits |= NN_DIRTY_XFORM; g_ui_geom_rev++; } break;
	case NNF_ROT:        if (n->rot != d) { n->rot = d; n->dirty_bits |= NN_DIRTY_XFORM; } break;
	case NNF_OPACITY:    if (n->opacity != d) { n->opacity = d; n->dirty_bits |= NN_DIRTY_VISUAL; } break;
	case NNF_ZINDEX:     if (n->z_index != (int32_t)d) { n->z_index = (int32_t)d; n->dirty_bits |= NN_DIRTY_VISUAL; } break;
	case NNF_CLASS_BITS: if (n->class_bits != (uint32_t)d) { n->class_bits = (uint32_t)d; n->dirty_bits |= NN_DIRTY_CLASS; } break;
	case NNF_DIRTY_BITS: n->dirty_bits = (uint32_t)d; break;
	default: break;
	}
	return JS_UNDEFINED;
}

static JSValue js_node_new(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	int32_t pocket_id = 0;
	if (argc > 0) JS_ToInt32(ctx, &pocket_id, argv[0]);
	nn_node_t *n = (nn_node_t *)calloc(1, sizeof *n);
	if (!n) return JS_ThrowOutOfMemory(ctx);
	n->pocket_id = pocket_id;
	n->scale = 1.0;
	n->opacity = 1.0;
	n->visible = 1;
	n->exotic = JS_UNDEFINED;
	JSValue obj = JS_NewObjectClass(ctx, (int)g_node_class_id);
	if (JS_IsException(obj)) { free(n); return JS_EXCEPTION; }
	JS_SetOpaque(obj, n);
	return obj;
}

static JSValue js_node_class_op(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv, int op)
{
	(void)this_val;
	if (argc < 2) return JS_NewUint32(ctx, 0);
	nn_node_t *n = nn_node_from_js(argv[0]);
	if (!n) return JS_NewUint32(ctx, 0);
	const char *cls = JS_ToCString(ctx, argv[1]);
	if (!cls) return JS_EXCEPTION;
	uint32_t bit = class_name_to_bit(cls);
	JS_FreeCString(ctx, cls);
	if (bit) {
		uint32_t old = n->class_bits;
		if (op == 0) n->class_bits |= bit;
		else if (op == 1) n->class_bits &= ~bit;
		else if (op == 2) n->class_bits ^= bit;
		else if (op == 3) return JS_NewBool(ctx, (n->class_bits & bit) != 0);
		if (n->class_bits != old) {
			n->dirty_bits |= NN_DIRTY_CLASS;
			g_ui_geom_rev++;
		}
	} else if (op == 3) {
		return JS_FALSE;
	}
	return JS_NewUint32(ctx, bit);
}

static JSValue js_node_cls_add(JSContext *ctx, JSValueConst t, int c, JSValueConst *a) { return js_node_class_op(ctx, t, c, a, 0); }
static JSValue js_node_cls_rem(JSContext *ctx, JSValueConst t, int c, JSValueConst *a) { return js_node_class_op(ctx, t, c, a, 1); }
static JSValue js_node_cls_tog(JSContext *ctx, JSValueConst t, int c, JSValueConst *a) { return js_node_class_op(ctx, t, c, a, 2); }
static JSValue js_node_cls_has(JSContext *ctx, JSValueConst t, int c, JSValueConst *a) { return js_node_class_op(ctx, t, c, a, 3); }

static JSValue js_ui_geom_rev(JSContext *ctx, JSValueConst t, int c, JSValueConst *a)
{
	(void)t; (void)c; (void)a;
	return JS_NewUint32(ctx, g_ui_geom_rev);
}

static JSValue js_ui_geom_bump(JSContext *ctx, JSValueConst t, int c, JSValueConst *a)
{
	(void)t; (void)c; (void)a;
	g_ui_geom_rev++;
	return JS_NewUint32(ctx, g_ui_geom_rev);
}

static const JSCFunctionListEntry g_node_proto_funcs[] = {
	JS_CGETSET_MAGIC_DEF("__pocketId",   node_get_field, node_set_field, NNF_POCKET_ID),
	JS_CGETSET_MAGIC_DEF("_nnX",         node_get_field, node_set_field, NNF_X),
	JS_CGETSET_MAGIC_DEF("_nnY",         node_get_field, node_set_field, NNF_Y),
	JS_CGETSET_MAGIC_DEF("_nnW",         node_get_field, node_set_field, NNF_W),
	JS_CGETSET_MAGIC_DEF("_nnH",         node_get_field, node_set_field, NNF_H),
	JS_CGETSET_MAGIC_DEF("_nnTx",        node_get_field, node_set_field, NNF_TX),
	JS_CGETSET_MAGIC_DEF("_nnTy",        node_get_field, node_set_field, NNF_TY),
	JS_CGETSET_MAGIC_DEF("_nnScale",     node_get_field, node_set_field, NNF_SCALE),
	JS_CGETSET_MAGIC_DEF("_nnRot",       node_get_field, node_set_field, NNF_ROT),
	JS_CGETSET_MAGIC_DEF("_nnOpacity",   node_get_field, node_set_field, NNF_OPACITY),
	JS_CGETSET_MAGIC_DEF("_nnZIndex",    node_get_field, node_set_field, NNF_ZINDEX),
	JS_CGETSET_MAGIC_DEF("_nnVisible",   node_get_field, node_set_field, NNF_VISIBLE),
	JS_CGETSET_MAGIC_DEF("_nnClassBits", node_get_field, node_set_field, NNF_CLASS_BITS),
	JS_CGETSET_MAGIC_DEF("_nnDirtyBits", node_get_field, node_set_field, NNF_DIRTY_BITS),
};

int nn_node_init(JSContext *ctx, JSValueConst host_obj)
{
	JSRuntime *rt = JS_GetRuntime(ctx);
	if (!g_node_class_id)
		JS_NewClassID(rt, &g_node_class_id);
	if (!JS_IsRegisteredClass(rt, g_node_class_id)) {
		if (JS_NewClass(rt, g_node_class_id, &g_node_class_def) < 0)
			return -1;
	}
	JSValue proto = JS_NewObject(ctx);
	if (JS_IsException(proto)) return -1;
	JS_SetPropertyFunctionList(ctx, proto, g_node_proto_funcs,
	                           (int)(sizeof g_node_proto_funcs / sizeof g_node_proto_funcs[0]));
	JS_SetClassProto(ctx, g_node_class_id, JS_DupValue(ctx, proto));

	JS_SetPropertyStr(ctx, host_obj, "node_version", JS_NewInt32(ctx, 1));
	JS_SetPropertyStr(ctx, host_obj, "node_proto", proto);
	JS_SetPropertyStr(ctx, host_obj, "node_new", JS_NewCFunction(ctx, js_node_new, "node_new", 1));
	JS_SetPropertyStr(ctx, host_obj, "node_cls_add", JS_NewCFunction(ctx, js_node_cls_add, "node_cls_add", 2));
	JS_SetPropertyStr(ctx, host_obj, "node_cls_rem", JS_NewCFunction(ctx, js_node_cls_rem, "node_cls_rem", 2));
	JS_SetPropertyStr(ctx, host_obj, "node_cls_tog", JS_NewCFunction(ctx, js_node_cls_tog, "node_cls_tog", 2));
	JS_SetPropertyStr(ctx, host_obj, "node_cls_has", JS_NewCFunction(ctx, js_node_cls_has, "node_cls_has", 2));
	JS_SetPropertyStr(ctx, host_obj, "ui_geom_rev", JS_NewCFunction(ctx, js_ui_geom_rev, "ui_geom_rev", 0));
	JS_SetPropertyStr(ctx, host_obj, "ui_geom_bump", JS_NewCFunction(ctx, js_ui_geom_bump, "ui_geom_bump", 0));
	return 0;
}
