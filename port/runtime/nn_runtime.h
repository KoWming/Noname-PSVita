/* nn_runtime.h -- Shared C11/Rust/QuickJS-ng runtime ABI for Noname PS Vita (Scheme A). */
#pragma once

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define NN_SCREEN_W 960
#define NN_SCREEN_H 544

/* ---------------------------------------------------------------- platform -- */
typedef struct {
	int quit;
	int width, height;
	double now_ms;
} nn_platform_t;

typedef struct {
	float lx, ly, rx, ry;
	uint32_t held;
	uint32_t pressed;
	uint32_t released;
	int touch_active;
	int touch_x, touch_y;
	int touch_count;
	int back_touch_active;
	int back_touch_x, back_touch_y;
} nn_input_t;

enum {
	NN_BTN_CROSS    = 1u << 0,
	NN_BTN_CIRCLE   = 1u << 1,
	NN_BTN_SQUARE   = 1u << 2,
	NN_BTN_TRIANGLE = 1u << 3,
	NN_BTN_UP       = 1u << 4,
	NN_BTN_DOWN     = 1u << 5,
	NN_BTN_LEFT     = 1u << 6,
	NN_BTN_RIGHT    = 1u << 7,
	NN_BTN_L        = 1u << 8,
	NN_BTN_R        = 1u << 9,
	NN_BTN_START    = 1u << 10,
	NN_BTN_SELECT   = 1u << 11,
};

void nn_vita_runtime_init(void);
void nn_vita_pin_thread_to_core(int core);

int nn_platform_init(nn_platform_t *p, const char *title, int w, int h);
void nn_platform_poll(nn_platform_t *p, nn_input_t *in);
void nn_platform_swap(nn_platform_t *p);
void nn_platform_delay(int ms);
void nn_platform_shutdown(nn_platform_t *p);
void nn_platform_power_tick(void);

/* Non-blocking PS Vita SceImeDialog (system virtual keyboard) for online IP / nickname input. */
int nn_ime_open(const char *title_utf8, const char *initial_utf8, int max_len);
int nn_ime_poll(char *out_utf8, size_t cap); /* 0=idle, 1=running, 2=confirmed, -1=cancelled */
int nn_ime_is_active(void);

void nn_log(const char *fmt, ...);
double nn_now_ms(void); /* Monotonic WALL clock (sceKernelGetSystemTimeWide on Vita) */

/* File I/O: looped multi-MB reads and crash-safe atomic temp+rename writes. */
void *nn_read_file(const char *path, size_t *size);
void *nn_read_file_nul(const char *path, size_t *size); /* NUL-terminated for QuickJS lexer safety */
int nn_write_file(const char *path, const void *data, size_t size);
int nn_delete_file(const char *path);
int nn_file_exists(const char *path);
int nn_path_stat(const char *path); /* 0 = missing, 1 = file, 2 = directory */
int nn_mkdir_p(const char *path);
int nn_remove_path(const char *path);
typedef int (*nn_file_visitor)(const char *name, void *opaque);
typedef int (*nn_dir_visitor)(const char *name, int is_dir, void *opaque);
int nn_visit_files(const char *directory, nn_file_visitor visitor, void *opaque);
int nn_visit_entries(const char *directory, nn_dir_visitor visitor, void *opaque);

/* ---------------------------------------------------------------- renderer -- */
void nnr_init(int w, int h);
void nnr_shutdown(void);
void nnr_begin_frame(uint32_t clear_argb);
void nnr_end_frame(void);
void nnr_abort_frame(void);
void nnr_ortho(int w, int h);

/* Textures: generation-tagged handles (gen << 11) | slot, MAX_TEX = 2048 */
int nnr_texture_create(const uint8_t *rgba, int w, int h, int linear_filter);
int nnr_texture_create_a8(const uint8_t *alpha, int w, int h, int linear_filter);
/* Pre-baked PowerVR SGX swizzled BC3/DXT5 texture (16B / 4x4 block, POT pot_w x pot_h).
 * Vita: zero-decode memcpy straight into CDRAM + sceGxmTextureInitSwizzled(UBC3_ABGR).
 * Desktop: software unswizzle + BC3 decode to RGBA for bit-exact visual verification. */
int nnr_texture_create_bc3_swizzled(const uint8_t *swizzled_bc3, int pot_w, int pot_h, int linear_filter);
/* CDRAM-backed append-only shelf atlas texture (used by nn_font.c 2x 1024x1024 font atlases). */
int nnr_texture_create_atlas(int w, int h, int linear_filter);
void nnr_texture_update_subrect(int tex, int x, int y, int w, int h, const uint8_t *rgba);
void nnr_texture_destroy(int tex);
void nnr_texture_update(int tex, const uint8_t *rgba);
void nnr_texture_update_region(int tex, const uint8_t *rgba, int y, int h);

/* Core & Extended DrawList Primitives (Scheme A) */
void nnr_set_view(float scale, float ox, float oy);
void nnr_set_clip(int enabled, float x, float y, float w, float h);
void nnr_set_blend_add(int enabled);
void nnr_rect(float x, float y, float w, float h, uint32_t color_argb);
void nnr_gradient_rect(float x, float y, float w, float h,
                       uint32_t c_tl, uint32_t c_tr, uint32_t c_bl, uint32_t c_br);
void nnr_tri(float x0, float y0, float x1, float y1, float x2, float y2,
             uint32_t c0, uint32_t c1, uint32_t c2);
void nnr_quad(int tex, float x, float y, float w, float h,
              float u0, float v0, float u1, float v1, uint32_t color_argb);
void nnr_quad_rot(int tex, float cx, float cy, float w, float h,
                  float u0, float v0, float u1, float v1, uint32_t color_argb,
                  float cs, float sn);
void nnr_bezier_strip(float x0, float y0, float cx, float cy, float x1, float y1,
                      float half_width, uint32_t c_start, uint32_t c_end, int segments);
void nnr_line_thick(float x0, float y0, float x1, float y1,
                    float thick, uint32_t c0, uint32_t c1);
void nnr_nineslice_glow(int tex, float x, float y, float w, float h,
                        float border, uint32_t color_argb);
void nnr_flush(void);

/* Renderer diagnostics & GXM LiveArea lifecycle */
void nnr_set_vblank(int on);
void nnr_set_batching(int enabled);
int nnr_batching(void);
int nnr_draw_calls(void);
int nnr_batch_calls(void);
int nnr_batch_quads(void);
int nnr_width(void);
int nnr_height(void);
int nnr_wait_for_gpu(void);
int nnr_restart_renderer(void);
int nnr_renderer_restarts(void);
int nnr_is_background_paused(void);
int nnr_consume_resume_refresh(void);
uint32_t *nnr_framebuffer(void);
int nn_capture_ppm(const char *path);

/* ------------------------------------------------------------------- vfs -- */
/* Overlay VFS priority: override/ > extension/ > mounted .pak archives > app0: */
int nn_vfs_init(const char *app_root, const char *data_root);
int nn_vfs_mount_pak(const char *pak_path);
int nn_vfs_pak_count(void);
const char *nn_vfs_pak_path(int idx);
void *nn_vfs_read(const char *rel_path, size_t *out_size, int nul_terminate);
int nn_vfs_write(const char *rel_path, const void *data, size_t size);
int nn_vfs_exists(const char *rel_path);
int nn_vfs_stat(const char *rel_path); /* 0 = missing, 1 = file, 2 = directory */
int nn_vfs_mkdir(const char *rel_path);
int nn_vfs_remove(const char *rel_path);
int nn_vfs_list(const char *rel_dir, nn_dir_visitor visitor, void *opaque);
void nn_vfs_shutdown(void);

/* ------------------------------------------------------------------ audio -- */
int nn_audio_init(void);
void nn_audio_shutdown(void);
void nn_audio_register(const char *key, const char *path);
int nn_audio_play(const char *key, int loop, int volume_0_255);
void nn_audio_stop(const char *key);
void nn_audio_stop_all(void);
int nn_audio_music_play(const char *path, int volume_0_255);
void nn_audio_music_stop(void);
void nn_audio_music_set_volume(int volume_0_255);

#ifdef __cplusplus
}
#endif
