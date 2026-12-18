/* platform_desktop.c -- Linux desktop headless/simulator platform backend. */
#define _POSIX_C_SOURCE 200809L
#include <dirent.h>
#include <errno.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

#include "nn_runtime.h"

double nn_now_ms(void)
{
	struct timespec ts;
	clock_gettime(CLOCK_MONOTONIC, &ts);
	return (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec / 1e6;
}

void nn_log(const char *fmt, ...)
{
	va_list ap;
	va_start(ap, fmt);
	vfprintf(stderr, fmt, ap);
	fputc('\n', stderr);
	va_end(ap);
}

void nn_platform_power_tick(void) {}

int nn_platform_init(nn_platform_t *p, const char *title, int w, int h)
{
	(void)title;
	memset(p, 0, sizeof *p);
	p->width = w;
	p->height = h;
	nn_vita_runtime_init();
	nnr_init(w, h);
	nnr_ortho(w, h);
	p->now_ms = nn_now_ms();
	return 0;
}

void nn_platform_poll(nn_platform_t *p, nn_input_t *in)
{
	memset(in, 0, sizeof *in);
	p->now_ms = nn_now_ms();
}

void nn_platform_swap(nn_platform_t *p) { (void)p; }

void nn_platform_delay(int ms)
{
	if (ms > 0) {
		struct timespec ts = { ms / 1000, (long)(ms % 1000) * 1000000L };
		nanosleep(&ts, NULL);
	}
}

void nn_platform_shutdown(nn_platform_t *p)
{
	(void)p;
	nnr_shutdown();
}

static int g_desk_ime_pending = 0;
static char g_desk_ime_val[256];

int nn_ime_open(const char *title_utf8, const char *initial_utf8, int max_len)
{
	(void)title_utf8; (void)max_len;
	const char *env_ov = getenv("NN_IME_TEST_VALUE");
	const char *use = (env_ov && env_ov[0]) ? env_ov : (initial_utf8 ? initial_utf8 : "");
	snprintf(g_desk_ime_val, sizeof g_desk_ime_val, "%s", use);
	g_desk_ime_pending = 1;
	return 0;
}

int nn_ime_poll(char *out_utf8, size_t cap)
{
	if (!g_desk_ime_pending) return 0;
	g_desk_ime_pending = 0;
	if (out_utf8 && cap > 0) snprintf(out_utf8, cap, "%s", g_desk_ime_val);
	return 2;
}

int nn_ime_is_active(void) { return g_desk_ime_pending; }

int nn_delete_file(const char *path)
{
	return (unlink(path) == 0 || errno == ENOENT) ? 0 : -1;
}

int nn_file_exists(const char *path)
{
	struct stat st;
	return stat(path, &st) == 0;
}

int nn_path_stat(const char *path)
{
	struct stat st;
	if (!path || stat(path, &st) != 0) return 0;
	if (S_ISDIR(st.st_mode)) return 2;
	if (S_ISREG(st.st_mode)) return 1;
	return 0;
}

int nn_mkdir_p(const char *path)
{
	if (!path || !path[0]) return -1;
	char dir[1024];
	size_t n = strlen(path);
	if (n >= sizeof dir) return -1;
	memcpy(dir, path, n + 1);
	for (size_t i = 1; i < n; i++) {
		if (dir[i] == '/') {
			dir[i] = '\0';
			if (dir[0] != '\0') mkdir(dir, 0755);
			dir[i] = '/';
		}
	}
	return (mkdir(dir, 0755) == 0 || errno == EEXIST) ? 0 : -1;
}

int nn_remove_path(const char *path)
{
	int st = nn_path_stat(path);
	if (st == 0) return 0;
	if (st == 1) return nn_delete_file(path);
	return rmdir(path) == 0 ? 0 : -1;
}

int nn_visit_entries(const char *directory, nn_dir_visitor visitor, void *opaque)
{
	if (!visitor) return -1;
	DIR *d = opendir(directory);
	if (!d) return errno == ENOENT ? 0 : -1;
	int res = 0;
	struct dirent *ent;
	while ((ent = readdir(d)) != NULL) {
		if (ent->d_name[0] == '.' &&
		    (ent->d_name[1] == '\0' || (ent->d_name[1] == '.' && ent->d_name[2] == '\0')))
			continue;
		char full[1024];
		struct stat st;
		if (snprintf(full, sizeof full, "%s/%s", directory, ent->d_name) >= (int)sizeof full)
			continue;
		if (stat(full, &st) == 0) {
			int is_dir = S_ISDIR(st.st_mode) ? 1 : 0;
			if (is_dir || S_ISREG(st.st_mode)) {
				res = visitor(ent->d_name, is_dir, opaque);
				if (res) break;
			}
		}
	}
	closedir(d);
	return res;
}

int nn_visit_files(const char *directory, nn_file_visitor visitor, void *opaque)
{
	if (!visitor) return -1;
	DIR *d = opendir(directory);
	if (!d) return errno == ENOENT ? 0 : -1;
	int res = 0;
	struct dirent *ent;
	while ((ent = readdir(d)) != NULL) {
		if (ent->d_name[0] == '.' &&
		    (ent->d_name[1] == '\0' || (ent->d_name[1] == '.' && ent->d_name[2] == '\0')))
			continue;
		char full[1024];
		struct stat st;
		if (snprintf(full, sizeof full, "%s/%s", directory, ent->d_name) >= (int)sizeof full)
			continue;
		if (stat(full, &st) == 0 && S_ISREG(st.st_mode)) {
			res = visitor(ent->d_name, opaque);
			if (res) break;
		}
	}
	closedir(d);
	return res;
}

static void *read_file_internal(const char *path, size_t *size, int nul_term)
{
	FILE *f = fopen(path, "rb");
	if (!f) return NULL;
	if (fseek(f, 0, SEEK_END) != 0) { fclose(f); return NULL; }
	long n = ftell(f);
	if (n < 0 || fseek(f, 0, SEEK_SET) != 0) { fclose(f); return NULL; }
	size_t want = (size_t)n;
	size_t alloc_n = want + (nul_term ? 1u : (want == 0 ? 1u : 0u));
	uint8_t *buf = (uint8_t *)malloc(alloc_n);
	if (!buf) { fclose(f); return NULL; }
	if (want > 0 && fread(buf, 1, want, f) != want) {
		fclose(f);
		free(buf);
		return NULL;
	}
	fclose(f);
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
	char dir[1024];
	size_t n = strlen(path);
	if (n >= sizeof dir) return;
	memcpy(dir, path, n + 1);
	for (size_t i = 1; i < n; i++) {
		if (dir[i] == '/') {
			dir[i] = '\0';
			if (dir[0] != '\0') mkdir(dir, 0755);
			dir[i] = '/';
		}
	}
}

int nn_write_file(const char *path, const void *data, size_t size)
{
	if (!path || (!data && size > 0)) return -1;
	ensure_parent_dirs(path);
	char tmp[1024];
	if (snprintf(tmp, sizeof tmp, "%s.tmp", path) >= (int)sizeof tmp) return -1;
	FILE *f = fopen(tmp, "wb");
	if (!f) return -1;
	if (size > 0 && fwrite(data, 1, size, f) != size) {
		fclose(f);
		unlink(tmp);
		return -1;
	}
	if (fclose(f) != 0) {
		unlink(tmp);
		return -1;
	}
	if (rename(tmp, path) != 0) {
		unlink(tmp);
		return -1;
	}
	return 0;
}

int nn_capture_ppm(const char *path)
{
	uint32_t *fb = nnr_framebuffer();
	int w = nnr_width(), h = nnr_height();
	if (!fb || w <= 0 || h <= 0 || !path) return -1;
	FILE *f = fopen(path, "wb");
	if (!f) return -1;
	fprintf(f, "P6\n%d %d\n255\n", w, h);
	uint8_t *row = (uint8_t *)malloc((size_t)w * 3u);
	if (!row) { fclose(f); return -1; }
	for (int y = 0; y < h; y++) {
		const uint32_t *src = fb + (size_t)y * (size_t)w;
		for (int x = 0; x < w; x++) {
			uint32_t px = src[x];
			row[x * 3 + 0] = (uint8_t)((px >> 16) & 0xffu);
			row[x * 3 + 1] = (uint8_t)((px >> 8) & 0xffu);
			row[x * 3 + 2] = (uint8_t)(px & 0xffu);
		}
		fwrite(row, 1, (size_t)w * 3u, f);
	}
	free(row);
	fclose(f);
	return 0;
}
