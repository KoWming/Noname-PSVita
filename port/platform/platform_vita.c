/*
 * platform_vita.c -- PS Vita platform layer (wall clock, controls, multi-touch,
 * looped sceIoRead, crash-safe atomic write-and-replace).
 */
#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <psp2/apputil.h>
#include <psp2/common_dialog.h>
#include <psp2/ctrl.h>
#include <psp2/ime_dialog.h>
#include <psp2/io/dirent.h>
#include <psp2/io/fcntl.h>
#include <psp2/io/stat.h>
#include <psp2/kernel/clib.h>
#include <psp2/kernel/processmgr.h>
#include <psp2/kernel/threadmgr.h>
#include <psp2/power.h>
#include <psp2/touch.h>

#include "nn_runtime.h"

#define NN_IO_ENOENT UINT32_C(0x80010002)

/* True wall clock (microseconds / 1000.0), never sceKernelGetProcessTimeWide(). */
double nn_now_ms(void) { return (double)sceKernelGetSystemTimeWide() / 1000.0; }

void nn_log(const char *fmt, ...)
{
	char buf[1024];
	va_list ap;
	va_start(ap, fmt);
	vsnprintf(buf, sizeof buf, fmt, ap);
	va_end(ap);
	sceClibPrintf("%s\n", buf);
}

void nn_platform_power_tick(void)
{
	sceKernelPowerTick(SCE_KERNEL_POWER_TICK_DISABLE_AUTO_SUSPEND);
}

int nn_platform_init(nn_platform_t *p, const char *title, int w, int h)
{
	(void)title;
	memset(p, 0, sizeof *p);
	p->width = w;
	p->height = h;
	nn_vita_runtime_init();
	sceCtrlSetSamplingMode(SCE_CTRL_MODE_ANALOG_WIDE);
	sceTouchSetSamplingState(SCE_TOUCH_PORT_FRONT, SCE_TOUCH_SAMPLING_STATE_START);
	sceTouchSetSamplingState(SCE_TOUCH_PORT_BACK, SCE_TOUCH_SAMPLING_STATE_START);
	nnr_init(w, h);
	nnr_ortho(w, h);
	p->now_ms = nn_now_ms();
	return 0;
}

static uint32_t map_buttons(unsigned int b)
{
	uint32_t r = 0;
	if (b & SCE_CTRL_CROSS)    r |= NN_BTN_CROSS;
	if (b & SCE_CTRL_CIRCLE)   r |= NN_BTN_CIRCLE;
	if (b & SCE_CTRL_SQUARE)   r |= NN_BTN_SQUARE;
	if (b & SCE_CTRL_TRIANGLE) r |= NN_BTN_TRIANGLE;
	if (b & SCE_CTRL_UP)       r |= NN_BTN_UP;
	if (b & SCE_CTRL_DOWN)     r |= NN_BTN_DOWN;
	if (b & SCE_CTRL_LEFT)     r |= NN_BTN_LEFT;
	if (b & SCE_CTRL_RIGHT)    r |= NN_BTN_RIGHT;
	if (b & SCE_CTRL_LTRIGGER) r |= NN_BTN_L;
	if (b & SCE_CTRL_RTRIGGER) r |= NN_BTN_R;
	if (b & SCE_CTRL_START)    r |= NN_BTN_START;
	if (b & SCE_CTRL_SELECT)   r |= NN_BTN_SELECT;
	return r;
}

static uint32_t g_held = 0;
static uint32_t g_power_tick_cnt = 0;
static int g_last_tx = 0, g_last_ty = 0;

void nn_platform_poll(nn_platform_t *p, nn_input_t *in)
{
	SceCtrlData pad;
	memset(in, 0, sizeof *in);
	in->touch_x = g_last_tx;
	in->touch_y = g_last_ty;
	if (sceCtrlPeekBufferPositive(0, &pad, 1) > 0) {
		uint32_t held = map_buttons(pad.buttons);
		in->held = held;
		in->pressed = held & ~g_held;
		in->released = g_held & ~held;
		g_held = held;
		in->lx = (pad.lx - 128) / 127.0f;
		in->ly = (pad.ly - 128) / 127.0f;
		in->rx = (pad.rx - 128) / 127.0f;
		in->ry = (pad.ry - 128) / 127.0f;
		if (in->lx < -1.0f) in->lx = -1.0f; else if (in->lx > 1.0f) in->lx = 1.0f;
		if (in->ly < -1.0f) in->ly = -1.0f; else if (in->ly > 1.0f) in->ly = 1.0f;
		if (in->rx < -1.0f) in->rx = -1.0f; else if (in->rx > 1.0f) in->rx = 1.0f;
		if (in->ry < -1.0f) in->ry = -1.0f; else if (in->ry > 1.0f) in->ry = 1.0f;
	}

	SceTouchData td;
	memset(&td, 0, sizeof td);
	if (sceTouchPeek(SCE_TOUCH_PORT_FRONT, &td, 1) > 0 && td.reportNum > 0) {
		in->touch_active = 1;
		in->touch_count = (int)td.reportNum;
		int tx = td.report[0].x * NN_SCREEN_W / 1920;
		int ty = td.report[0].y * NN_SCREEN_H / 1088;
		g_last_tx = tx < 0 ? 0 : (tx >= NN_SCREEN_W ? NN_SCREEN_W - 1 : tx);
		g_last_ty = ty < 0 ? 0 : (ty >= NN_SCREEN_H ? NN_SCREEN_H - 1 : ty);
		in->touch_x = g_last_tx;
		in->touch_y = g_last_ty;
	}
	memset(&td, 0, sizeof td);
	if (sceTouchPeek(SCE_TOUCH_PORT_BACK, &td, 1) > 0 && td.reportNum > 0) {
		in->back_touch_active = 1;
		int bx = td.report[0].x * NN_SCREEN_W / 1920;
		int by = td.report[0].y * NN_SCREEN_H / 1088;
		in->back_touch_x = bx < 0 ? 0 : (bx >= NN_SCREEN_W ? NN_SCREEN_W - 1 : bx);
		in->back_touch_y = by < 0 ? 0 : (by >= NN_SCREEN_H ? NN_SCREEN_H - 1 : by);
	}

	/* Keep Vita awake during touch play and long 7-AI Noname turns. */
	if (in->held || in->touch_active ||
	    fabsf(in->lx) > 0.35f || fabsf(in->ly) > 0.35f ||
	    fabsf(in->rx) > 0.35f || fabsf(in->ry) > 0.35f ||
	    (++g_power_tick_cnt % 60u) == 0u) {
		nn_platform_power_tick();
	}
	p->now_ms = nn_now_ms();
}

void nn_platform_swap(nn_platform_t *p) { (void)p; }

void nn_platform_delay(int ms)
{
	if (ms > 0) sceKernelDelayThread((SceUInt32)ms * 1000u);
}

void nn_platform_shutdown(nn_platform_t *p)
{
	(void)p;
	nnr_shutdown();
}

/* --------------------------------------------------------------------------
 * PS Vita native SceImeDialog (system virtual keyboard) for online IP/nick
 * -------------------------------------------------------------------------- */
static int g_ime_sys_inited = 0;
static int g_ime_active = 0;
static SceWChar16 g_ime_title[128];
static SceWChar16 g_ime_init[256];
static SceWChar16 g_ime_out[256];

static void utf8_to_utf16(const char *src, SceWChar16 *dst, size_t max_chars)
{
	size_t o = 0;
	if (!src || max_chars == 0) { if (dst && max_chars) dst[0] = 0; return; }
	const unsigned char *s = (const unsigned char *)src;
	while (*s && o + 1 < max_chars) {
		uint32_t cp = *s++;
		if (cp >= 0x80) {
			if ((cp & 0xE0) == 0xC0 && s[0]) {
				cp = ((cp & 0x1F) << 6) | (*s++ & 0x3F);
			} else if ((cp & 0xF0) == 0xE0 && s[0] && s[1]) {
				cp = ((cp & 0x0F) << 12) | ((s[0] & 0x3F) << 6) | (s[1] & 0x3F);
				s += 2;
			} else if ((cp & 0xF8) == 0xF0 && s[0] && s[1] && s[2]) {
				cp = ((cp & 0x07) << 18) | ((s[0] & 0x3F) << 12) | ((s[1] & 0x3F) << 6) | (s[2] & 0x3F);
				s += 3;
			} else {
				cp = '?';
			}
		}
		if (cp <= 0xFFFFu) dst[o++] = (SceWChar16)cp;
	}
	dst[o] = 0;
}

static void utf16_to_utf8(const SceWChar16 *src, char *dst, size_t cap)
{
	if (!dst || cap == 0) return;
	size_t o = 0;
	for (size_t i = 0; src && src[i] && o + 1 < cap; i++) {
		uint32_t cp = (uint32_t)src[i];
		if (cp < 0x80u) {
			dst[o++] = (char)cp;
		} else if (cp < 0x800u && o + 2 < cap) {
			dst[o++] = (char)(0xC0u | (cp >> 6));
			dst[o++] = (char)(0x80u | (cp & 0x3Fu));
		} else if (o + 3 < cap) {
			dst[o++] = (char)(0xE0u | (cp >> 12));
			dst[o++] = (char)(0x80u | ((cp >> 6) & 0x3Fu));
			dst[o++] = (char)(0x80u | (cp & 0x3Fu));
		}
	}
	dst[o] = '\0';
}

int nn_ime_open(const char *title_utf8, const char *initial_utf8, int max_len)
{
	if (g_ime_active) return 0;
	if (!g_ime_sys_inited) {
		SceAppUtilInitParam ip;
		SceAppUtilBootParam bp;
		memset(&ip, 0, sizeof ip);
		memset(&bp, 0, sizeof bp);
		sceAppUtilInit(&ip, &bp);
		SceCommonDialogConfigParam cp;
		sceCommonDialogConfigParamInit(&cp);
		sceCommonDialogSetConfigParam(&cp);
		g_ime_sys_inited = 1;
	}
	if (max_len < 8) max_len = 8;
	if (max_len > 250) max_len = 250;
	utf8_to_utf16(title_utf8 ? title_utf8 : "输入服务器地址", g_ime_title, 128);
	utf8_to_utf16(initial_utf8 ? initial_utf8 : "", g_ime_init, 256);
	memset(g_ime_out, 0, sizeof g_ime_out);

	SceImeDialogParam param;
	sceImeDialogParamInit(&param);
	param.supportedLanguages = SCE_IME_LANGUAGE_SIMPLIFIED_CHINESE | SCE_IME_LANGUAGE_ENGLISH;
	param.languagesForced = SCE_FALSE;
	param.type = SCE_IME_TYPE_DEFAULT;
	param.option = 0;
	param.dialogMode = SCE_IME_DIALOG_DIALOG_MODE_WITH_CANCEL;
	param.textBoxMode = SCE_IME_DIALOG_TEXTBOX_MODE_WITH_CLEAR;
	param.title = g_ime_title;
	param.maxTextLength = (SceUInt32)max_len;
	param.initialText = g_ime_init;
	param.inputTextBuffer = g_ime_out;
	int r = sceImeDialogInit(&param);
	if (r < 0) {
		nn_log("ime: sceImeDialogInit failed 0x%08x", (unsigned)r);
		return -1;
	}
	g_ime_active = 1;
	return 0;
}

int nn_ime_poll(char *out_utf8, size_t cap)
{
	if (!g_ime_active) return 0;
	SceCommonDialogStatus st = sceImeDialogGetStatus();
	if (st == SCE_COMMON_DIALOG_STATUS_RUNNING) return 1;
	if (st == SCE_COMMON_DIALOG_STATUS_FINISHED) {
		SceImeDialogResult res;
		memset(&res, 0, sizeof res);
		sceImeDialogGetResult(&res);
		sceImeDialogTerm();
		g_ime_active = 0;
		if (res.result == SCE_COMMON_DIALOG_RESULT_OK &&
		    res.button != SCE_IME_DIALOG_BUTTON_CLOSE) {
			utf16_to_utf8(g_ime_out, out_utf8, cap);
			return 2;
		}
		return -1;
	}
	sceImeDialogTerm();
	g_ime_active = 0;
	return -1;
}

int nn_ime_is_active(void) { return g_ime_active; }

int nn_delete_file(const char *path)
{
	int res = sceIoRemove(path);
	return (res >= 0 || (uint32_t)res == NN_IO_ENOENT) ? 0 : -1;
}

int nn_file_exists(const char *path)
{
	SceIoStat st;
	return sceIoGetstat(path, &st) >= 0;
}

int nn_path_stat(const char *path)
{
	SceIoStat st;
	memset(&st, 0, sizeof st);
	if (!path || sceIoGetstat(path, &st) < 0) return 0;
	if (SCE_S_ISDIR(st.st_mode) || SCE_SO_ISDIR(st.st_attr)) return 2;
	if (SCE_S_ISREG(st.st_mode) || SCE_SO_ISREG(st.st_attr)) return 1;
	return 1;
}

int nn_mkdir_p(const char *path)
{
	if (!path || !path[0]) return -1;
	char dir[600];
	size_t n = strlen(path);
	if (n >= sizeof dir) return -1;
	memcpy(dir, path, n + 1);
	for (size_t i = 1; i < n; i++) {
		if (dir[i] == '/') {
			dir[i] = '\0';
			if (dir[0] != '\0' && dir[i - 1] != ':') sceIoMkdir(dir, 0777);
			dir[i] = '/';
		}
	}
	int r = sceIoMkdir(dir, 0777);
	return (r >= 0 || nn_path_stat(dir) == 2) ? 0 : -1;
}

int nn_remove_path(const char *path)
{
	int st = nn_path_stat(path);
	if (st == 0) return 0;
	if (st == 1) return nn_delete_file(path);
	return sceIoRmdir(path) >= 0 ? 0 : -1;
}

int nn_visit_entries(const char *directory, nn_dir_visitor visitor, void *opaque)
{
	if (!visitor) return -1;
	SceUID fd = sceIoDopen(directory);
	if (fd < 0) return (uint32_t)fd == NN_IO_ENOENT ? 0 : -1;
	int result = 0;
	for (;;) {
		SceIoDirent ent;
		memset(&ent, 0, sizeof ent);
		int count = sceIoDread(fd, &ent);
		if (count <= 0) {
			if (count < 0) result = -1;
			break;
		}
		if (ent.d_name[0] == '.' &&
		    (ent.d_name[1] == '\0' || (ent.d_name[1] == '.' && ent.d_name[2] == '\0')))
			continue;
		int is_dir = (SCE_S_ISDIR(ent.d_stat.st_mode) || SCE_SO_ISDIR(ent.d_stat.st_attr)) ? 1 : 0;
		int is_reg = (SCE_S_ISREG(ent.d_stat.st_mode) || SCE_SO_ISREG(ent.d_stat.st_attr)) ? 1 : 0;
		if (!is_dir && !is_reg && ent.d_name[0] == '.') continue;
		result = visitor(ent.d_name, is_dir, opaque);
		if (result) break;
	}
	if (sceIoDclose(fd) < 0 && result == 0) result = -1;
	return result;
}

int nn_visit_files(const char *directory, nn_file_visitor visitor, void *opaque)
{
	if (!visitor) return -1;
	SceUID fd = sceIoDopen(directory);
	if (fd < 0) return (uint32_t)fd == NN_IO_ENOENT ? 0 : -1;
	int result = 0;
	for (;;) {
		SceIoDirent ent;
		memset(&ent, 0, sizeof ent);
		int count = sceIoDread(fd, &ent);
		if (count <= 0) {
			if (count < 0) result = -1;
			break;
		}
		if (ent.d_name[0] == '.' &&
		    (ent.d_name[1] == '\0' || (ent.d_name[1] == '.' && ent.d_name[2] == '\0')))
			continue;
		/* Vita3K / FAT32 ux0: may populate st_attr (SCE_SO_IFDIR/IFREG) instead of st_mode: accept non-dir files robustly! */
		int is_dir = (SCE_S_ISDIR(ent.d_stat.st_mode) || SCE_SO_ISDIR(ent.d_stat.st_attr)) ? 1 : 0;
		if (is_dir) continue;
		result = visitor(ent.d_name, opaque);
		if (result) break;
	}
	if (sceIoDclose(fd) < 0 && result == 0) result = -1;
	return result;
}

static void *read_file_internal(const char *path, size_t *size, int nul_term)
{
	SceUID fd = sceIoOpen(path, SCE_O_RDONLY, 0);
	if (fd < 0) return NULL;
	SceOff n = sceIoLseek(fd, 0, SCE_SEEK_END);
	if (n < 0 || n > (SceOff)0x40000000 || sceIoLseek(fd, 0, SCE_SEEK_SET) < 0) {
		sceIoClose(fd);
		return NULL;
	}
	size_t want = (size_t)n;
	size_t alloc_n = want + (nul_term ? 1u : (want == 0 ? 1u : 0u));
	uint8_t *buf = (uint8_t *)malloc(alloc_n);
	if (!buf) { sceIoClose(fd); return NULL; }
	size_t got = 0;
	while (got < want) {
		int chunk = (int)sceIoRead(fd, buf + got, (unsigned int)(want - got));
		if (chunk <= 0) {
			sceIoClose(fd);
			free(buf);
			return NULL;
		}
		got += (size_t)chunk;
	}
	sceIoClose(fd);
	if (nul_term) buf[want] = 0;
	if (size) *size = want;
	return buf;
}

void *nn_read_file(const char *path, size_t *size)
{
	return read_file_internal(path, size, 0);
}

void *nn_read_file_nul(const char *path, size_t *size)
{
	return read_file_internal(path, size, 1);
}

static void ensure_parent_dirs(const char *path)
{
	char dir[600];
	size_t n = strlen(path);
	if (n >= sizeof dir) return;
	memcpy(dir, path, n + 1);
	for (size_t i = 1; i < n; i++) {
		if (dir[i] == '/') {
			dir[i] = '\0';
			if (dir[0] != '\0' && dir[i - 1] != ':') sceIoMkdir(dir, 0777);
			dir[i] = '/';
		}
	}
}

/* Crash-safe atomic temp + backup + rename (minimized syscalls on ux0:). */
int nn_write_file(const char *path, const void *data, size_t size)
{
	if (!path || (!data && size > 0)) return -1;
	char tmp[600], bak[600];
	if (snprintf(tmp, sizeof tmp, "%s.tmp", path) >= (int)sizeof tmp) return -1;
	if (snprintf(bak, sizeof bak, "%s.bak", path) >= (int)sizeof bak) return -1;

	SceUID fd = sceIoOpen(tmp, SCE_O_WRONLY | SCE_O_CREAT | SCE_O_TRUNC, 0777);
	if (fd < 0) {
		ensure_parent_dirs(path);
		fd = sceIoOpen(tmp, SCE_O_WRONLY | SCE_O_CREAT | SCE_O_TRUNC, 0777);
		if (fd < 0) return -1;
	}

	const uint8_t *p = (const uint8_t *)data;
	size_t written = 0;
	while (written < size) {
		int chunk = (int)sceIoWrite(fd, p + written, (unsigned int)(size - written));
		if (chunk <= 0) {
			sceIoClose(fd);
			sceIoRemove(tmp);
			return -1;
		}
		written += (size_t)chunk;
	}
	if (sceIoClose(fd) < 0) {
		sceIoRemove(tmp);
		return -1;
	}

	int had_old = nn_file_exists(path);
	if (had_old) {
		if (sceIoRename(path, bak) < 0) {
			sceIoRemove(bak);
			if (sceIoRename(path, bak) < 0) {
				sceIoRemove(tmp);
				return -1;
			}
		}
	}
	if (sceIoRename(tmp, path) < 0) {
		if (had_old) sceIoRename(bak, path);
		sceIoRemove(tmp);
		return -1;
	}
	if (had_old) sceIoRemove(bak);
	return 0;
}

int nn_capture_ppm(const char *path)
{
	(void)path;
	return -1;
}
