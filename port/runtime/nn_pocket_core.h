/* nn_pocket_core.h -- C ABI for Scheme A Rust pocketjs-core staticlib bridge. */
#pragma once

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct nnpk_ui nnpk_ui_t;

/* Host text measurement callback hooked into pocketjs-core Taffy layout. */
typedef void (*nnpk_measure_text_fn)(const char *utf8, size_t len, uint8_t font_slot,
                                     float tracking, float line_height,
                                     float *out_w, float *out_h, void *userdata);

/* Draw dispatch callbacks invoked by nnpk_prepare_frame / nnpk_dispatch_draw.
 * Colors are 0xAARRGGBB (converted from PocketJS DrawList 0xAABBGGRR). */
typedef struct {
	void *userdata;
	void (*prepare_text_run)(void *ud, const char *utf8, size_t len, uint8_t slot, float line_height);
	void (*set_clip)(void *ud, int enabled, int x, int y, int w, int h);
	void (*rect)(void *ud, int x, int y, int w, int h, uint32_t argb);
	void (*grad_rect)(void *ud, int x, int y, int w, int h,
	                  uint32_t c_tl, uint32_t c_tr, uint32_t c_bl, uint32_t c_br);
	void (*tex_quad)(void *ud, int tex, int x, int y, int w, int h,
	                 float u0, float v0, float u1, float v1, uint32_t argb);
	void (*tri)(void *ud, int x0, int y0, int x1, int y1, int x2, int y2,
	            uint32_t c0, uint32_t c1, uint32_t c2);
	void (*tex_tri)(void *ud, int tex,
	                int x0, int y0, float u0, float v0,
	                int x1, int y1, float u1, float v1,
	                int x2, int y2, float u2, float v2, uint32_t argb);
	void (*text_run)(void *ud, const char *utf8, size_t len, uint8_t slot, uint8_t align,
	                 float x, float y, float box_w, float line_height, uint32_t argb);
} nnpk_draw_callbacks_t;

/* Batched HostOps opcodes encoded into shared Int32Array for single-crossing JS->Rust submit. */
enum {
	NNPK_BATCH_SET_PROP      = 1, /* [op, node_id, prop_id, f32_bits_or_u32] (4 words) */
	NNPK_BATCH_INSERT_BEFORE = 2, /* [op, parent_id, child_id, anchor_id]    (4 words) */
	NNPK_BATCH_REMOVE_CHILD  = 3, /* [op, parent_id, child_id]               (3 words) */
	NNPK_BATCH_DESTROY_NODE  = 4, /* [op, node_id]                           (2 words) */
	NNPK_BATCH_SET_IMAGE     = 5, /* [op, node_id, tex_handle]               (3 words) */
	NNPK_BATCH_ANIMATE       = 6, /* [op, node_id, prop_id, target_f32_bits, dur_ms, easing] (6 words) */
	NNPK_BATCH_SET_FOCUS     = 7, /* [op, node_id]                           (2 words) */
	NNPK_BATCH_SET_LAYOUT_MODE = 8, /* [op, node_id, mode]                   (3 words) */
};

nnpk_ui_t *nnpk_create(float width, float height);
void nnpk_destroy(nnpk_ui_t *ui);
void nnpk_set_viewport(nnpk_ui_t *ui, float width, float height);
void nnpk_set_text_measurer(nnpk_ui_t *ui, nnpk_measure_text_fn fn, void *userdata);

int32_t nnpk_root_id(void);
int32_t nnpk_create_node(nnpk_ui_t *ui, uint8_t node_type);
void nnpk_destroy_node(nnpk_ui_t *ui, int32_t id);
void nnpk_insert_before(nnpk_ui_t *ui, int32_t parent, int32_t child, int32_t anchor);
void nnpk_remove_child(nnpk_ui_t *ui, int32_t parent, int32_t child);
void nnpk_set_prop_f32(nnpk_ui_t *ui, int32_t id, uint8_t prop, float value);
void nnpk_set_prop_u32(nnpk_ui_t *ui, int32_t id, uint8_t prop, uint32_t value);
void nnpk_set_text(nnpk_ui_t *ui, int32_t id, const char *utf8, size_t len);
void nnpk_set_image(nnpk_ui_t *ui, int32_t id, int32_t tex_handle);
int32_t nnpk_register_external_texture(nnpk_ui_t *ui, uint32_t w, uint32_t h, int linear);
void nnpk_free_texture(nnpk_ui_t *ui, int32_t tex_handle);
uint32_t nnpk_texture_slot_count(const nnpk_ui_t *ui);
int nnpk_texture_at(const nnpk_ui_t *ui, uint32_t slot,
                    int32_t *out_handle, uint32_t *out_w, uint32_t *out_h,
                    uint32_t *out_format, int *out_linear, uint64_t *out_rev,
                    const uint8_t **out_pixels, size_t *out_len);
int32_t nnpk_animate(nnpk_ui_t *ui, int32_t id, uint8_t prop, float target,
                     uint32_t dur_ms, uint8_t easing);
void nnpk_cancel_anim(nnpk_ui_t *ui, int32_t anim_id);
void nnpk_set_focus(nnpk_ui_t *ui, int32_t id);
void nnpk_set_hover(nnpk_ui_t *ui, int32_t id);
/* Switch node layout mode: 0 = LAYOUT_LIVE (Taffy), 1 = LAYOUT_STATIC (fixed rect), 2 = LAYOUT_FORMULA (zero-Taffy absolute). */
void nnpk_set_layout_mode(nnpk_ui_t *ui, int32_t id, uint8_t mode, float x, float y, float w, float h);

/* Execute a flat int32 batch of NNPK_BATCH_* ops in one crossing. Returns executed op count. */
uint32_t nnpk_exec_batch(nnpk_ui_t *ui, const int32_t *words, uint32_t word_count);

void nnpk_tick(nnpk_ui_t *ui);
int32_t nnpk_hit_test(nnpk_ui_t *ui, float x, float y);
int nnpk_layout_of(nnpk_ui_t *ui, int32_t id, float *x, float *y, float *w, float *h);

/* Pre-scene text/resource preparation + in-scene DrawList dispatch.
 * Returns number of DrawList operations processed, or -1 on decode error. */
int32_t nnpk_prepare_and_build(nnpk_ui_t *ui, const nnpk_draw_callbacks_t *cb);
int32_t nnpk_dispatch_draw(nnpk_ui_t *ui, const nnpk_draw_callbacks_t *cb);
uint32_t nnpk_draw_word_count(const nnpk_ui_t *ui);

#ifdef __cplusplus
}
#endif
