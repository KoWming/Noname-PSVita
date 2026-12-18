/* nn_profile.c -- 120-frame rolling exclusive-phase CPU profiler + GPU resource tracker. */
#include "nn_profile.h"
#include "nn_runtime.h"

#include <stdlib.h>
#include <string.h>

#define NNP_TEX_SLOTS 2048

typedef struct {
	int id;
	uint32_t used_serial;
	uint64_t logical, mapped;
	const void *address;
} tracked_tex_t;

static tracked_tex_t g_tex[NNP_TEX_SLOTS];
static nnp_frame_stats_t g_frames;
static nnp_resource_stats_t g_res;
static struct {
	double begin, since, sums[NNP_PHASES], totals[NNP_WINDOW];
	uint32_t n, failed, over16, over33;
	int phase, open, trace, have_window;
} P;

static double elapsed_ms(double now, double then) { return now >= then ? now - then : 0.0; }

void nnp_reset(void)
{
	memset(&g_frames, 0, sizeof g_frames);
	memset(&g_res, 0, sizeof g_res);
	memset(&g_tex, 0, sizeof g_tex);
	memset(&P, 0, sizeof P);
}

void nnp_frame_begin(uint32_t frame)
{
	g_frames.frame = frame;
	memset(g_frames.phase_ms, 0, sizeof g_frames.phase_ms);
	P.begin = P.since = nn_now_ms();
	P.phase = NNP_OTHER;
	P.open = 1;
}

void nnp_mark(int phase)
{
	if (!P.open || phase < 0 || phase >= NNP_PHASES) return;
	double now = nn_now_ms();
	g_frames.phase_ms[P.phase] += elapsed_ms(now, P.since);
	P.since = now;
	P.phase = phase;
}

int nnp_current_phase(void) { return P.open ? P.phase : NNP_OTHER; }

static int cmp_double(const void *a, const void *b)
{
	double x = *(const double *)a, y = *(const double *)b;
	return (x > y) - (x < y);
}

void nnp_frame_end(int failed)
{
	if (!P.open) return;
	double now = nn_now_ms();
	g_frames.phase_ms[P.phase] += elapsed_ms(now, P.since);
	g_frames.total_ms = elapsed_ms(now, P.begin);
	P.open = 0;

	if (P.n == NNP_WINDOW) {
		P.n = P.failed = P.over16 = P.over33 = 0;
		memset(P.sums, 0, sizeof P.sums);
	}
	P.totals[P.n++] = g_frames.total_ms;
	P.failed += (failed != 0);
	P.over16 += (g_frames.total_ms > 1000.0 / 60.0);
	P.over33 += (g_frames.total_ms > 1000.0 / 30.0);
	for (int i = 0; i < NNP_PHASES; i++)
		P.sums[i] += g_frames.phase_ms[i];

	g_frames.samples = P.n;
	g_frames.failed_frames = P.failed;
	g_frames.over_16ms = P.over16;
	g_frames.over_33ms = P.over33;

	if (P.n == NNP_WINDOW || (P.n == 1 && !P.have_window)) {
		if (P.n == NNP_WINDOW) {
			P.have_window = 1;
			g_frames.windows++;
		}
		double sorted[NNP_WINDOW], sum = 0.0;
		memcpy(sorted, P.totals, P.n * sizeof(double));
		qsort(sorted, P.n, sizeof(double), cmp_double);
		for (uint32_t i = 0; i < P.n; i++) sum += P.totals[i];
		g_frames.mean_ms = sum / (double)P.n;
		g_frames.p95_ms = sorted[(P.n - 1u) * 95u / 100u];
		g_frames.max_ms = sorted[P.n - 1u];
		for (int i = 0; i < NNP_PHASES; i++)
			g_frames.phase_mean[i] = P.sums[i] / (double)P.n;
	}
}

const nnp_frame_stats_t *nnp_frames(void) { return &g_frames; }
const nnp_resource_stats_t *nnp_resources(void) { return &g_res; }

void nnp_log_window(void)
{
	if (P.n != NNP_WINDOW) return;
	nn_log("PERF n=%u mean=%.2f p95=%.2f max=%.2f js=%.2f ai=%.2f solid=%.2f taffy=%.2f prep=%.2f flush=%.2f pres=%.2f gpuW=%.2f over16=%u",
	       P.n, g_frames.mean_ms, g_frames.p95_ms, g_frames.max_ms,
	       g_frames.phase_mean[NNP_JS_EVENT], g_frames.phase_mean[NNP_AI_SLICE],
	       g_frames.phase_mean[NNP_SOLID_BATCH], g_frames.phase_mean[NNP_TAFFY_LAYOUT],
	       g_frames.phase_mean[NNP_PREPARE], g_frames.phase_mean[NNP_FLUSH],
	       g_frames.phase_mean[NNP_PRESENT], g_frames.phase_mean[NNP_GPU_WAIT],
	       P.over16);
}

void nnp_sync_mode(int enabled) { g_res.sync_mode = enabled != 0; }
void nnp_resource_trace(int enabled) { P.trace = enabled != 0; }
void nnp_render_begin(void) { g_res.serial++; g_res.render_open = 1; }
void nnp_render_submitted(void) { g_res.submitted = g_res.serial; g_res.render_open = 0; }

void nnp_render_completed(void)
{
	g_res.completed = g_res.submitted;
	g_res.completion_known = 1;
}

void nnp_render_completed_to(uint32_t serial)
{
	if (serial > g_res.submitted) serial = g_res.submitted;
	if (serial > g_res.completed) {
		g_res.completed = serial;
		g_res.completion_known = 1;
	}
}

void nnp_sync_wait(double ms)
{
	g_res.sync_waits++;
	if (ms > 0.0) g_res.sync_wait_ms += ms;
}

static tracked_tex_t *lookup_tex(int id)
{
	int slot = id & (NNP_TEX_SLOTS - 1);
	return (id > 0 && slot > 0 && slot < NNP_TEX_SLOTS && g_tex[slot].id == id) ? &g_tex[slot] : NULL;
}

int nnp_resource_pending(int id)
{
	tracked_tex_t *t = lookup_tex(id);
	return t && t->used_serial > g_res.completed;
}

void nnp_texture_created(int id, int w, int h, size_t mapped, const void *addr)
{
	int slot = id & (NNP_TEX_SLOTS - 1);
	if (id <= 0 || slot <= 0 || slot >= NNP_TEX_SLOTS || w <= 0 || h <= 0 || g_tex[slot].id) {
		g_res.invalid_ids++;
		return;
	}
	tracked_tex_t *t = &g_tex[slot];
	t->id = id;
	t->address = addr;
	t->used_serial = 0;
	t->logical = (uint64_t)(unsigned)w * (uint64_t)(unsigned)h * 4u;
	t->mapped = mapped;
	g_res.creates++;
	g_res.live++;
	g_res.logical_bytes += t->logical;
	g_res.mapped_bytes += t->mapped;
	if (g_res.live > g_res.peak_live) g_res.peak_live = g_res.live;
	if (g_res.mapped_bytes > g_res.peak_mapped_bytes) g_res.peak_mapped_bytes = g_res.mapped_bytes;
}

void nnp_texture_used(int id)
{
	tracked_tex_t *t = lookup_tex(id);
	if (t) t->used_serial = g_res.serial;
	else g_res.invalid_ids++;
}

void nnp_texture_updated(int id)
{
	tracked_tex_t *t = lookup_tex(id);
	if (!t) { g_res.invalid_ids++; return; }
	g_res.updates++;
}

void nnp_texture_updated_async(int id)
{
	tracked_tex_t *t = lookup_tex(id);
	if (!t) { g_res.invalid_ids++; return; }
	t->used_serial = 0;
	g_res.updates++;
}

void nnp_texture_destroyed(int id)
{
	tracked_tex_t *t = lookup_tex(id);
	if (!t) { g_res.invalid_ids++; return; }
	g_res.destroys++;
	g_res.live--;
	g_res.logical_bytes -= t->logical;
	g_res.mapped_bytes -= t->mapped;
	memset(t, 0, sizeof *t);
}

void nnp_texture_destroyed_deferred(int id)
{
	nnp_texture_destroyed(id);
}

void nnp_texture_failed(void) { g_res.failures++; }
void nnp_texture_invalid(void) { g_res.invalid_ids++; }
