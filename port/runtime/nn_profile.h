/* nn_profile.h -- Exclusive-phase 120-frame profiler and GPU completion serial tracker. */
#pragma once

#include <stddef.h>
#include <stdint.h>

#define NNP_WINDOW 120u

enum {
	NNP_OTHER = 0,
	NNP_INPUT,
	NNP_JS_EVENT,
	NNP_AI_SLICE,
	NNP_SOLID_BATCH,
	NNP_TAFFY_LAYOUT,
	NNP_PREPARE,
	NNP_BEGIN,
	NNP_FLUSH,
	NNP_PRESENT,
	NNP_RETIRE,
	NNP_GPU_WAIT,
	NNP_PHASES
};

typedef struct {
	uint32_t frame;
	uint32_t samples;
	uint32_t windows;
	uint32_t failed_frames;
	uint32_t over_16ms;
	uint32_t over_33ms;
	double total_ms;
	double mean_ms;
	double p95_ms;
	double max_ms;
	double phase_ms[NNP_PHASES];
	double phase_mean[NNP_PHASES];
} nnp_frame_stats_t;

typedef struct {
	uint32_t serial;
	uint32_t submitted;
	uint32_t completed;
	int completion_known;
	int render_open;
	int sync_mode;
	uint32_t live;
	uint32_t peak_live;
	uint64_t logical_bytes;
	uint64_t mapped_bytes;
	uint64_t peak_mapped_bytes;
	uint32_t creates;
	uint32_t updates;
	uint32_t destroys;
	uint32_t failures;
	uint32_t invalid_ids;
	uint32_t sync_waits;
	double sync_wait_ms;
} nnp_resource_stats_t;

void nnp_reset(void);
void nnp_frame_begin(uint32_t frame);
void nnp_mark(int phase);
int nnp_current_phase(void);
void nnp_frame_end(int failed);
const nnp_frame_stats_t *nnp_frames(void);
const nnp_resource_stats_t *nnp_resources(void);
void nnp_log_window(void);

void nnp_sync_mode(int enabled);
void nnp_resource_trace(int enabled);
void nnp_render_begin(void);
void nnp_render_submitted(void);
void nnp_render_completed(void);
void nnp_render_completed_to(uint32_t serial);
void nnp_sync_wait(double ms);

int nnp_resource_pending(int id);
void nnp_texture_created(int id, int w, int h, size_t mapped, const void *addr);
void nnp_texture_used(int id);
void nnp_texture_updated(int id);
void nnp_texture_updated_async(int id);
void nnp_texture_destroyed(int id);
void nnp_texture_destroyed_deferred(int id);
void nnp_texture_failed(void);
void nnp_texture_invalid(void);
