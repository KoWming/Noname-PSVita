/*
 * nn_node.h -- QuickJS-ng native C display/DOM node class (JS_SetOpaque + fallback_mask).
 *
 * Replaces slow pure-JS Proxy objects for Noname's HTMLDivElement-inheriting entities
 * (Player, Card, Button, Control, Dialog) with zero-overhead native struct accessors
 * directly bound to PocketJS node ids and dirty-bitmask batching.
 */
#pragma once

#include <stdint.h>
#include "quickjs.h"

/* High-frequency Noname CSS class bits tracked in O(1) without string scanning. */
enum {
	NN_CLS_SELECTED   = 1u << 0,
	NN_CLS_SELECTABLE = 1u << 1,
	NN_CLS_DEAD       = 1u << 2,
	NN_CLS_TURNEDOVER = 1u << 3,
	NN_CLS_LINKED     = 1u << 4,
	NN_CLS_OUT        = 1u << 5,
	NN_CLS_GLOW       = 1u << 6,
	NN_CLS_GLOW_S     = 1u << 7,
	NN_CLS_REMOVING   = 1u << 8,
	NN_CLS_HIDDEN     = 1u << 9,
	NN_CLS_PRIMARY    = 1u << 10,
	NN_CLS_DISABLED   = 1u << 11,
	NN_CLS_CURRENT    = 1u << 12,
	NN_CLS_TARGET     = 1u << 13,
	NN_CLS_EXPANDED   = 1u << 14,
	NN_CLS_FULLSKIN   = 1u << 15,
};

/* Dirty bits cleared when flushed to PocketJS / SolidJS store. */
enum {
	NN_DIRTY_GEOM   = 1u << 0,
	NN_DIRTY_XFORM  = 1u << 1,
	NN_DIRTY_CLASS  = 1u << 2,
	NN_DIRTY_TEXT   = 1u << 3,
	NN_DIRTY_TREE   = 1u << 4,
	NN_DIRTY_VISUAL = 1u << 5,
};

typedef struct nn_node nn_node_t;

int nn_node_init(JSContext *ctx, JSValueConst host_obj);
uint32_t nn_ui_geom_rev(void);
void nn_ui_geom_bump(void);

nn_node_t *nn_node_from_js(JSValueConst val);
int32_t nn_node_pocket_id(const nn_node_t *n);
uint32_t nn_node_class_bits(const nn_node_t *n);
uint32_t nn_node_dirty_bits(const nn_node_t *n);
void nn_node_clear_dirty(nn_node_t *n);
