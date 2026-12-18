/*
 * nn_font.h -- Hybrid CJK font engine + 384-slot CPU-composited text run LRU cache.
 *
 * Hooks directly into pocketjs-core's native text measurer (nnpk_set_text_measurer)
 * so Taffy flexbox lays out Chinese text accurately and emits Record::TextRun directly.
 * Supports:
 *   - Tier 1: Optional pre-baked RFTA bitmap atlas (0-latency frequent Hanzi)
 *   - Tier 2: Dynamic FreeType2 rasterization (on Vita via libfreetype.a) for all
 *             5,000~7,500+ rare Three Kingdoms Hanzi (彧/郃/宓/叡/繇/毌/笮/麴/蒯/祢)
 *   - Tier 3: Built-in 8x8 ASCII + CJK placeholder fallback (zero-asset desktop tests)
 *   - Pre-scene texture upload (prepare_text_run) + deferred graveyard (g_tex_grave)
 */
#pragma once

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Font slot -> pixel size + 1px stroke convention (5" 960x544 readability floor >= 13px). */
enum {
	NN_FONT_BODY_14   = 0, /* 14px plain */
	NN_FONT_BODY_14S  = 1, /* 14px + 1px black outline */
	NN_FONT_CARD_16S  = 2, /* 16px + 1px black outline (card names & UI buttons) */
	NN_FONT_NAME_18S  = 3, /* 18px + 1px black outline (general names) */
	NN_FONT_TITLE_22S = 4, /* 22px + 1px black outline (menus & headers) */
	NN_FONT_SMALL_13  = 5, /* 13px plain (compact equip / log text) */
	NN_FONT_BOOT_34S  = 8, /* 34px + 2px outline xinwei (boot splash title) */
};

int nn_font_init(const char *ttf_path);
int nn_font_load_secondary(const char *ttf_path);
void nn_font_shutdown(void);
void nn_font_begin_frame(void); /* Drains deferred texture graveyard after previous frame */

/* pocketjs-core nnpk_measure_text_fn compatible callback */
void nn_font_measure_cb(const char *utf8, size_t len, uint8_t font_slot,
                        float tracking, float line_height,
                        float *out_w, float *out_h, void *userdata);

/* Pre-scene (BEFORE nnr_begin_frame) & in-scene rendering of UTF-8 runs */
void nn_font_prepare_run(const char *utf8, size_t len, uint8_t font_slot, float line_height);
void nn_font_draw_run(const char *utf8, size_t len, uint8_t font_slot, uint8_t align,
                      float x, float y, float box_w, float line_height, uint32_t argb);

uint32_t nn_font_lru_hits(void);
uint32_t nn_font_lru_misses(void);

#ifdef __cplusplus
}
#endif
