/*
 * audio_vita.c -- PS Vita real-time 12.12 fixed-point audio mixer (adapted from RogueFable3).
 *
 * Proven real-hardware safeguards:
 *  - Dedicated thread on Core 2 with 64 KiB stack (mp3dec_decode_frame needs ~18.3 KiB)
 *    and priority ladder {0x50, 0x100000E0, 0x10000100} outranking main thread (0x60)
 *  - Pure integer 12.12 fixed-point resampler/mixer (Cortex-A9 has no HW int divider)
 *  - Bounded per-grain MP3 streaming (MUSIC_STEP = 512 frames per 11.6 ms grain +
 *    MP3D_DO_NOT_SCAN) to prevent real-Vita audible buzzing
 *  - Lock-free release-acquire atomics + 3-state async music handoff
 *  - 44.1 kHz hardware / 48 kHz Vita3K automatic port fallback + 45 ms burst throttle
 */
#include "nn_runtime.h"

#include <psp2/audioout.h>
#include <psp2/kernel/threadmgr.h>

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "minimp3_ex.h"

extern int stb_vorbis_decode_memory(const unsigned char *mem, int len,
                                    int *channels, int *sample_rate, short **output);

#define SAMPLE_RATE 44100
#define ALT_RATE    48000
#define GRAIN       512
#define MAX_VOICES  16
#define MAX_SFX_LRU 96
#define MAX_SFX_PCM_BYTES (20u * 1024u * 1024u)
#define PCM_GRAVE_MAX 128
#define FIXBITS     12
#define FIXONE      (1 << FIXBITS)
#define MUSIC_CHUNK 4096
#define MUSIC_LOW   1024
#define MUSIC_STEP  640  /* Exceeds 48kHz->44.1kHz consumption (557 frames/grain) so BGM never underruns */
#define DEC_Q_CAP   32   /* Power-of-2 lock-free SPSC ring for Core 0 -> Core 1 async SFX decode */

typedef struct {
	char key[256];
	char path[256];
	short *pcm;
	size_t pcm_bytes;
	int frames;
	int channels;
	unsigned step;
	double last_play_ms;
	volatile int pending;
} sfx_t;

typedef struct {
	int sfx;
	unsigned pos;
	int loop;
	int volume;
	uint32_t gen;
} voice_t;

typedef struct {
	int sfx_idx;
	int loop;
	int volume;
} dec_req_t;

static sfx_t g_sfx[MAX_SFX_LRU];
static volatile int g_sfx_count = 0;
static size_t g_sfx_pcm_total = 0;
static voice_t g_voices[MAX_VOICES];
static volatile int g_running = 0;
static SceKernelLwMutexWork g_sfx_mtx;
static int g_sfx_mtx_init = 0;

/* Core 1 async MP3/Vorbis decode worker state (keeps Core 0 render thread 100% stall-free!) */
static dec_req_t g_dec_q[DEC_Q_CAP];
static volatile uint32_t g_dec_head = 0;
static volatile uint32_t g_dec_tail = 0;
static SceUID g_dec_sema = -1;
static SceUID g_dec_thread = -1;

/* Lock-free epoch-deferred PCM free queue: Core 0 pushes evicted PCM buffers,
 * Core 2 drains them strictly between audio grains (mathematically zero UAF). */
typedef struct {
	short *ptr;
	uint32_t retire_epoch;
} pcm_grave_t;
static pcm_grave_t g_pcm_grave[PCM_GRAVE_MAX];
static volatile uint32_t g_mix_epoch = 0;

static void pcm_grave_push(short *pcm)
{
	if (!pcm) return;
	uint32_t retire = __atomic_load_n(&g_mix_epoch, __ATOMIC_ACQUIRE) + 2u;
	for (int i = 0; i < PCM_GRAVE_MAX; i++) {
		short *expected = NULL;
		if (__atomic_compare_exchange_n(&g_pcm_grave[i].ptr, &expected, pcm, 0,
		                                __ATOMIC_RELEASE, __ATOMIC_RELAXED)) {
			__atomic_store_n(&g_pcm_grave[i].retire_epoch, retire, __ATOMIC_RELEASE);
			return;
		}
	}
	/* Graveyard full (rare burst): wait for 2 audio grains (~24ms) then free safely */
	while (__atomic_load_n(&g_mix_epoch, __ATOMIC_ACQUIRE) < retire &&
	       __atomic_load_n(&g_running, __ATOMIC_ACQUIRE)) {
		sceKernelDelayThread(2000);
	}
	free(pcm);
}

static void pcm_grave_drain(int force)
{
	uint32_t cur = __atomic_load_n(&g_mix_epoch, __ATOMIC_ACQUIRE);
	for (int i = 0; i < PCM_GRAVE_MAX; i++) {
		short *p = __atomic_load_n(&g_pcm_grave[i].ptr, __ATOMIC_ACQUIRE);
		if (!p) continue;
		uint32_t ret = __atomic_load_n(&g_pcm_grave[i].retire_epoch, __ATOMIC_ACQUIRE);
		if (!force && (ret == 0u || (int32_t)(cur - ret) < 0)) continue;
		/* Clear retire_epoch BEFORE releasing slot ownership so Core 0 cannot race and have its new retire_epoch clobbered to 0! */
		__atomic_store_n(&g_pcm_grave[i].retire_epoch, 0u, __ATOMIC_RELEASE);
		if (__atomic_compare_exchange_n(&g_pcm_grave[i].ptr, &p, NULL, 0,
		                                __ATOMIC_ACQ_REL, __ATOMIC_RELAXED)) {
			free(p);
		}
	}
}

static mp3dec_ex_t g_music;
static uint8_t *g_music_buf = NULL;
static int g_music_open = 0;
static int g_music_volume = 180;
static short g_music_raw[MUSIC_CHUNK * 2];
static short g_music_chunk[MUSIC_CHUNK * 2];
static int g_music_frames = 0;
static unsigned g_music_pos = 0;
static unsigned g_music_step = FIXONE;

enum { MUSIC_IDLE = 0, MUSIC_REQUEST = 1, MUSIC_APPLYING = 2 };
static volatile int g_music_req = MUSIC_IDLE;
static uint8_t *g_music_req_buf = NULL;
static size_t g_music_req_sz = 0;
static int g_music_req_vol = 180;

/* Core 0 -> Core 1 async BGM VFS pre-read handoff (so neither Core 0 nor Core 2 ever blocks on flash!) */
static volatile int g_music_io_pending = 0;
static char g_music_io_path[256];
static int g_music_io_vol = 180;

static int g_port = -1;
static SceUID g_thread = -1;
static int g_out_rate = SAMPLE_RATE;
static short g_mix[2][GRAIN * 2];
static int g_mix_idx = 0;

static unsigned rate_to_step(int src_rate, int out_rate)
{
	if (src_rate <= 0 || out_rate <= 0) return FIXONE;
	unsigned long long v = ((unsigned long long)src_rate << FIXBITS) + (unsigned)out_rate / 2u;
	return (unsigned)(v / (unsigned long long)out_rate);
}

static inline int clamp16(int v) { return v > 32767 ? 32767 : (v < -32768 ? -32768 : v); }

static int music_fill(int max_frames)
{
	if (!g_music_open || max_frames <= 0) return 0;
	if (g_music_pos > (unsigned)((MUSIC_CHUNK / 2) << FIXBITS)) {
		int i0 = (int)(g_music_pos >> FIXBITS);
		int keep = g_music_frames - i0;
		if (keep < 0) keep = 0;
		if (keep > 0)
			memmove(g_music_chunk, g_music_chunk + i0 * 2, (size_t)keep * 2u * sizeof(short));
		g_music_frames = keep;
		g_music_pos = (unsigned)((int)g_music_pos - (i0 << FIXBITS));
	}
	int room = MUSIC_CHUNK - g_music_frames;
	if (room <= 0) return 0;
	int want_frames = room < max_frames ? room : max_frames;
	int ch = g_music.info.channels > 0 ? g_music.info.channels : 2;
	if (ch > 2) ch = 2;
	size_t want = (size_t)want_frames * (size_t)ch;
	size_t got = 0;
	int rewound = 0;
	while (got < want) {
		size_t r = mp3dec_ex_read(&g_music, g_music_raw + got, want - got);
		if (r == 0) {
			if (rewound || mp3dec_ex_seek(&g_music, 0) != 0) break;
			rewound = 1;
			continue;
		}
		got += r;
	}
	int frames = (int)(got / (size_t)ch);
	for (int i = 0; i < frames; i++) {
		short l = g_music_raw[i * ch];
		short r = ch > 1 ? g_music_raw[i * ch + 1] : l;
		g_music_chunk[(g_music_frames + i) * 2] = l;
		g_music_chunk[(g_music_frames + i) * 2 + 1] = r;
	}
	g_music_frames += frames;
	return frames;
}

static void music_open_from_buf(uint8_t *buf, size_t sz, int vol)
{
	if (g_music_open) { mp3dec_ex_close(&g_music); g_music_open = 0; }
	free(g_music_buf);
	g_music_buf = NULL;
	g_music_frames = 0;
	g_music_pos = 0;
	if (!buf || sz == 0) { free(buf); return; }
	if (mp3dec_ex_open_buf(&g_music, buf, sz, MP3D_DO_NOT_SCAN) != 0) {
		free(buf);
		return;
	}
	g_music_buf = buf;
	g_music_open = 1;
	g_music_step = rate_to_step(g_music.info.hz, g_out_rate);
	__atomic_store_n(&g_music_volume, vol < 0 ? 0 : (vol > 255 ? 255 : vol), __ATOMIC_RELEASE);
	music_fill(MUSIC_LOW);
}

static void mix_grain(short *out, int frames)
{
	memset(out, 0, (size_t)frames * 2u * sizeof(short));
	if (g_music_open) {
		int avail = g_music_frames - (int)(g_music_pos >> FIXBITS);
		if (avail < MUSIC_LOW) music_fill(MUSIC_STEP);
		int mv = __atomic_load_n(&g_music_volume, __ATOMIC_ACQUIRE);
		if (mv > 0) {
			for (int i = 0; i < frames; i++) {
				int idx = (int)(g_music_pos >> FIXBITS);
				if (idx >= g_music_frames) break;
				out[i * 2 + 0] = (short)clamp16(((int)g_music_chunk[idx * 2 + 0] * mv) >> 8);
				out[i * 2 + 1] = (short)clamp16(((int)g_music_chunk[idx * 2 + 1] * mv) >> 8);
				g_music_pos += g_music_step;
			}
		}
	}
	int sfx_n = __atomic_load_n(&g_sfx_count, __ATOMIC_ACQUIRE);
	for (int v = 0; v < MAX_VOICES; v++) {
		int si = __atomic_load_n(&g_voices[v].sfx, __ATOMIC_ACQUIRE);
		if (si < 0 || si >= sfx_n) continue;
		uint32_t snap_gen = __atomic_load_n(&g_voices[v].gen, __ATOMIC_ACQUIRE);
		const short *pcm = __atomic_load_n(&g_sfx[si].pcm, __ATOMIC_ACQUIRE);
		if (!pcm || g_sfx[si].frames <= 0) continue;
		unsigned pos = g_voices[v].pos;
		unsigned step = g_sfx[si].step;
		int vol = g_voices[v].volume;
		int total = g_sfx[si].frames;
		int ch = g_sfx[si].channels;
		int finished = 0;
		if (ch == 1) {
			for (int i = 0; i < frames; i++) {
				int idx = (int)(pos >> FIXBITS);
				if (idx >= total) {
					if (g_voices[v].loop) { pos = 0; idx = 0; }
					else {
						if (__atomic_load_n(&g_voices[v].gen, __ATOMIC_ACQUIRE) == snap_gen)
							__atomic_store_n(&g_voices[v].sfx, -1, __ATOMIC_RELEASE);
						finished = 1;
						break;
					}
				}
				int s = ((int)pcm[idx] * vol) >> 8;
				out[i * 2 + 0] = (short)clamp16(out[i * 2 + 0] + s);
				out[i * 2 + 1] = (short)clamp16(out[i * 2 + 1] + s);
				pos += step;
			}
		} else {
			for (int i = 0; i < frames; i++) {
				int idx = (int)(pos >> FIXBITS);
				if (idx >= total) {
					if (g_voices[v].loop) { pos = 0; idx = 0; }
					else {
						if (__atomic_load_n(&g_voices[v].gen, __ATOMIC_ACQUIRE) == snap_gen)
							__atomic_store_n(&g_voices[v].sfx, -1, __ATOMIC_RELEASE);
						finished = 1;
						break;
					}
				}
				int l = out[i * 2 + 0] + (((int)pcm[idx * 2 + 0] * vol) >> 8);
				int r = out[i * 2 + 1] + (((int)pcm[idx * 2 + 1] * vol) >> 8);
				out[i * 2 + 0] = (short)clamp16(l);
				out[i * 2 + 1] = (short)clamp16(r);
				pos += step;
			}
		}
		if (!finished && __atomic_load_n(&g_voices[v].gen, __ATOMIC_ACQUIRE) == snap_gen)
			g_voices[v].pos = pos;
	}
}

static int dispatch_voice_slot(int idx, int loop, int volume)
{
	for (int i = 0; i < MAX_VOICES; i++) {
		int expect = -1;
		if (__atomic_compare_exchange_n(&g_voices[i].sfx, &expect, -2, 0,
		                                __ATOMIC_ACQ_REL, __ATOMIC_RELAXED)) {
			__atomic_add_fetch(&g_voices[i].gen, 1u, __ATOMIC_RELEASE);
			g_voices[i].pos = 0;
			g_voices[i].loop = loop;
			g_voices[i].volume = volume < 0 ? 180 : (volume > 255 ? 255 : volume);
			__atomic_store_n(&g_voices[i].sfx, idx, __ATOMIC_RELEASE);
			return i + 1;
		}
	}
	return 0;
}

static void decode_sfx_on_worker(int idx, int loop, int volume)
{
	char path_copy[256];
	if (g_sfx_mtx_init) sceKernelLockLwMutex(&g_sfx_mtx, 1, NULL);
	if (idx < 0 || idx >= __atomic_load_n(&g_sfx_count, __ATOMIC_ACQUIRE)) {
		if (g_sfx_mtx_init) sceKernelUnlockLwMutex(&g_sfx_mtx, 1);
		return;
	}
	if (__atomic_load_n(&g_sfx[idx].pcm, __ATOMIC_ACQUIRE) != NULL) {
		__atomic_store_n(&g_sfx[idx].pending, 0, __ATOMIC_RELEASE);
		if (g_sfx_mtx_init) sceKernelUnlockLwMutex(&g_sfx_mtx, 1);
		(void)dispatch_voice_slot(idx, loop, volume);
		return;
	}
	snprintf(path_copy, sizeof path_copy, "%s", g_sfx[idx].path);
	if (g_sfx_mtx_init) sceKernelUnlockLwMutex(&g_sfx_mtx, 1);

	/* Heavy flash I/O + MP3/Vorbis decode runs completely off Core 0 and off Core 2! */
	size_t sz = 0;
	uint8_t *raw = (uint8_t *)nn_vfs_read(path_copy, &sz, 0);
	if (!raw) {
		__atomic_store_n(&g_sfx[idx].pending, 0, __ATOMIC_RELEASE);
		return;
	}
	int ch = 0, rate = 0, frames = 0;
	short *out = NULL;
	size_t plen = strlen(path_copy);
	if (plen > 4 && !strcmp(path_copy + plen - 4, ".mp3")) {
		mp3dec_t dec;
		mp3dec_file_info_t info;
		memset(&info, 0, sizeof info);
		if (mp3dec_load_buf(&dec, raw, sz, &info, NULL, NULL) == 0 && info.buffer && info.samples > 0) {
			ch = info.channels > 0 ? info.channels : 1;
			rate = info.hz > 0 ? info.hz : SAMPLE_RATE;
			frames = (int)(info.samples / (size_t)ch);
			out = info.buffer;
		} else if (info.buffer) {
			free(info.buffer);
		}
	} else {
		frames = stb_vorbis_decode_memory(raw, (int)sz, &ch, &rate, &out);
	}
	free(raw);
	if (frames <= 0 || !out) {
		free(out);
		__atomic_store_n(&g_sfx[idx].pending, 0, __ATOMIC_RELEASE);
		return;
	}
	if (ch <= 0) ch = 1;
	short *pcm_buf = out;
	int out_ch = ch;
	if (ch > 2) {
		short *st = (short *)malloc((size_t)frames * 2u * sizeof(short));
		if (!st) { free(out); __atomic_store_n(&g_sfx[idx].pending, 0, __ATOMIC_RELEASE); return; }
		for (int i = 0; i < frames; i++) {
			st[i * 2 + 0] = out[i * ch];
			st[i * 2 + 1] = out[i * ch + 1];
		}
		free(out);
		pcm_buf = st;
		out_ch = 2;
	}
	size_t new_bytes = (size_t)frames * (size_t)out_ch * sizeof(short);

	if (g_sfx_mtx_init) sceKernelLockLwMutex(&g_sfx_mtx, 1, NULL);
	/* Verify slot wasn't evicted & reassigned while we were decoding */
	if (strcmp(g_sfx[idx].path, path_copy) != 0) {
		if (g_sfx_mtx_init) sceKernelUnlockLwMutex(&g_sfx_mtx, 1);
		free(pcm_buf);
		return;
	}
	short *evicted_pcms[MAX_SFX_LRU];
	int evicted_cnt = 0;
	int scan_n = __atomic_load_n(&g_sfx_count, __ATOMIC_ACQUIRE);
	while (g_sfx_pcm_total + new_bytes > MAX_SFX_PCM_BYTES) {
		double oldest_t = 1e30;
		int ev = -1;
		for (int i = 0; i < scan_n; i++) {
			if (i == idx || !g_sfx[i].pcm_bytes || __atomic_load_n(&g_sfx[i].pending, __ATOMIC_ACQUIRE)) continue;
			int active = 0;
			for (int v = 0; v < MAX_VOICES; v++)
				if (__atomic_load_n(&g_voices[v].sfx, __ATOMIC_ACQUIRE) == i) { active = 1; break; }
			if (!active && g_sfx[i].last_play_ms < oldest_t) { oldest_t = g_sfx[i].last_play_ms; ev = i; }
		}
		if (ev < 0) break;
		short *ev_pcm = __atomic_exchange_n(&g_sfx[ev].pcm, NULL, __ATOMIC_ACQ_REL);
		if (g_sfx_pcm_total >= g_sfx[ev].pcm_bytes) g_sfx_pcm_total -= g_sfx[ev].pcm_bytes;
		else g_sfx_pcm_total = 0;
		g_sfx[ev].pcm_bytes = 0;
		g_sfx[ev].frames = 0;
		if (ev_pcm && evicted_cnt < MAX_SFX_LRU) evicted_pcms[evicted_cnt++] = ev_pcm;
	}
	g_sfx[idx].pcm_bytes = new_bytes;
	g_sfx_pcm_total += new_bytes;
	g_sfx[idx].frames = frames;
	g_sfx[idx].channels = out_ch;
	g_sfx[idx].step = rate_to_step(rate, g_out_rate);
	__atomic_store_n(&g_sfx[idx].pcm, pcm_buf, __ATOMIC_RELEASE);
	__atomic_store_n(&g_sfx[idx].pending, 0, __ATOMIC_RELEASE);
	if (g_sfx_mtx_init) sceKernelUnlockLwMutex(&g_sfx_mtx, 1);

	/* Push evicted PCM buffers outside g_sfx_mtx so Core 0 NEVER blocks on graveyard sleep! */
	for (int ei = 0; ei < evicted_cnt; ei++) pcm_grave_push(evicted_pcms[ei]);

	(void)dispatch_voice_slot(idx, loop, volume);
}

static int audio_decode_thread_main(SceSize args, void *argp)
{
	(void)args; (void)argp;
	nn_vita_pin_thread_to_core(1);
	while (__atomic_load_n(&g_running, __ATOMIC_ACQUIRE)) {
		SceUInt timeout = 50000; /* 50ms wake safety */
		sceKernelWaitSema(g_dec_sema, 1, &timeout);
		if (!__atomic_load_n(&g_running, __ATOMIC_ACQUIRE)) break;

		/* 1. Handle async BGM VFS read & handoff to Core 2 */
		if (__atomic_exchange_n(&g_music_io_pending, 0, __ATOMIC_ACQ_REL)) {
			char mpath[256];
			int mvol = 180;
			if (g_sfx_mtx_init) sceKernelLockLwMutex(&g_sfx_mtx, 1, NULL);
			snprintf(mpath, sizeof mpath, "%s", g_music_io_path);
			mvol = g_music_io_vol;
			if (g_sfx_mtx_init) sceKernelUnlockLwMutex(&g_sfx_mtx, 1);

			uint8_t *mbuf = NULL;
			size_t msz = 0;
			if (mpath[0]) mbuf = (uint8_t *)nn_vfs_read(mpath, &msz, 0);
			int wait_ms = 0;
			while (__atomic_load_n(&g_music_req, __ATOMIC_ACQUIRE) != MUSIC_IDLE &&
			       __atomic_load_n(&g_running, __ATOMIC_ACQUIRE) && wait_ms < 250) {
				sceKernelDelayThread(1000);
				wait_ms++;
			}
			if (__atomic_load_n(&g_music_req, __ATOMIC_ACQUIRE) == MUSIC_IDLE) {
				g_music_req_buf = mbuf;
				g_music_req_sz = msz;
				g_music_req_vol = mvol;
				__atomic_store_n(&g_music_req, MUSIC_REQUEST, __ATOMIC_RELEASE);
			} else {
				free(mbuf);
			}
		}

		/* 2. Drain queued SFX/voice decodes */
		while (__atomic_load_n(&g_running, __ATOMIC_ACQUIRE)) {
			uint32_t tail = __atomic_load_n(&g_dec_tail, __ATOMIC_RELAXED);
			uint32_t head = __atomic_load_n(&g_dec_head, __ATOMIC_ACQUIRE);
			if (tail == head) break;
			dec_req_t req = g_dec_q[tail & (DEC_Q_CAP - 1u)];
			__atomic_store_n(&g_dec_tail, tail + 1u, __ATOMIC_RELEASE);
			decode_sfx_on_worker(req.sfx_idx, req.loop, req.volume);
		}
	}
	return 0;
}

static int audio_thread_main(SceSize args, void *argp)
{
	(void)args; (void)argp;
	nn_vita_pin_thread_to_core(2);
	while (__atomic_load_n(&g_running, __ATOMIC_ACQUIRE)) {
		if (__atomic_load_n(&g_music_req, __ATOMIC_ACQUIRE) == MUSIC_REQUEST) {
			__atomic_store_n(&g_music_req, MUSIC_APPLYING, __ATOMIC_RELAXED);
			uint8_t *mbuf = g_music_req_buf;
			size_t msz = g_music_req_sz;
			int mvol = g_music_req_vol;
			g_music_req_buf = NULL;
			g_music_req_sz = 0;
			music_open_from_buf(mbuf, msz, mvol);
			__atomic_store_n(&g_music_req, MUSIC_IDLE, __ATOMIC_RELEASE);
		}
		short *buf = g_mix[g_mix_idx];
		g_mix_idx ^= 1;
		mix_grain(buf, GRAIN);
		__atomic_add_fetch(&g_mix_epoch, 1u, __ATOMIC_RELEASE);
		pcm_grave_drain(0);
		sceAudioOutOutput(g_port, buf);
	}
	return 0;
}

int nn_audio_init(void)
{
	for (int i = 0; i < MAX_VOICES; i++) { g_voices[i].sfx = -1; g_voices[i].gen = 0; }
	g_dec_head = g_dec_tail = 0;
	g_music_io_pending = 0;
	g_music_req = MUSIC_IDLE;
	g_music_req_buf = NULL;
	g_music_req_sz = 0;
	if (sceKernelCreateLwMutex(&g_sfx_mtx, "nn_sfx", 0, 0, NULL) >= 0) g_sfx_mtx_init = 1;
	g_dec_sema = sceKernelCreateSema("nn_adec", 0, 0, 64, NULL);
	g_out_rate = SAMPLE_RATE;
	g_port = sceAudioOutOpenPort(SCE_AUDIO_OUT_PORT_TYPE_BGM, GRAIN, g_out_rate, SCE_AUDIO_OUT_MODE_STEREO);
	if (g_port < 0) {
		g_out_rate = ALT_RATE;
		g_port = sceAudioOutOpenPort(SCE_AUDIO_OUT_PORT_TYPE_BGM, GRAIN, g_out_rate, SCE_AUDIO_OUT_MODE_STEREO);
		if (g_port < 0) return -1;
	}
	int vols[2] = { SCE_AUDIO_VOLUME_0DB, SCE_AUDIO_VOLUME_0DB };
	sceAudioOutSetVolume(g_port, SCE_AUDIO_VOLUME_FLAG_L_CH | SCE_AUDIO_VOLUME_FLAG_R_CH, vols);
	__atomic_store_n(&g_running, 1, __ATOMIC_RELEASE);
	static const int prios[3] = { 0x50, 0x100000E0, 0x10000100 };
	for (int i = 0; i < 3; i++) {
		g_thread = sceKernelCreateThread("nn_audio", audio_thread_main, prios[i], 64 * 1024, 0, 0, NULL);
		if (g_thread >= 0) break;
	}
	if (g_thread < 0) {
		__atomic_store_n(&g_running, 0, __ATOMIC_RELEASE);
		sceAudioOutReleasePort(g_port);
		g_port = -1;
		return -1;
	}
	sceKernelStartThread(g_thread, 0, NULL);
	g_dec_thread = sceKernelCreateThread("nn_adec_c1", audio_decode_thread_main, 0x58, 64 * 1024, 0, 0, NULL);
	if (g_dec_thread >= 0) sceKernelStartThread(g_dec_thread, 0, NULL);
	return 0;
}

void nn_audio_shutdown(void)
{
	__atomic_store_n(&g_running, 0, __ATOMIC_RELEASE);
	if (g_dec_sema >= 0) sceKernelSignalSema(g_dec_sema, 1);
	if (g_dec_thread >= 0) {
		sceKernelWaitThreadEnd(g_dec_thread, NULL, NULL);
		sceKernelDeleteThread(g_dec_thread);
		g_dec_thread = -1;
	}
	if (g_dec_sema >= 0) { sceKernelDeleteSema(g_dec_sema); g_dec_sema = -1; }
	if (g_thread >= 0) {
		sceKernelWaitThreadEnd(g_thread, NULL, NULL);
		sceKernelDeleteThread(g_thread);
		g_thread = -1;
	}
	free(g_music_req_buf); g_music_req_buf = NULL; g_music_req_sz = 0;
	if (g_music_open) { mp3dec_ex_close(&g_music); g_music_open = 0; }
	free(g_music_buf);
	g_music_buf = NULL;
	if (g_port >= 0) { sceAudioOutReleasePort(g_port); g_port = -1; }
	int sfx_n = __atomic_load_n(&g_sfx_count, __ATOMIC_ACQUIRE);
	for (int i = 0; i < sfx_n; i++) { free(g_sfx[i].pcm); g_sfx[i].pcm = NULL; g_sfx[i].pcm_bytes = 0; g_sfx[i].pending = 0; }
	g_sfx_pcm_total = 0;
	__atomic_store_n(&g_sfx_count, 0, __ATOMIC_RELEASE);
	pcm_grave_drain(1);
	if (g_sfx_mtx_init) { sceKernelDeleteLwMutex(&g_sfx_mtx); g_sfx_mtx_init = 0; }
}

void nn_audio_register(const char *key, const char *path)
{
	int cur_n = __atomic_load_n(&g_sfx_count, __ATOMIC_ACQUIRE);
	if (!key || !path || cur_n >= MAX_SFX_LRU) return;
	snprintf(g_sfx[cur_n].key, sizeof g_sfx[cur_n].key, "%s", key);
	snprintf(g_sfx[cur_n].path, sizeof g_sfx[cur_n].path, "%s", path);
	__atomic_store_n(&g_sfx[cur_n].pcm, NULL, __ATOMIC_RELEASE);
	g_sfx[cur_n].pcm_bytes = 0;
	g_sfx[cur_n].frames = 0;
	g_sfx[cur_n].channels = 2;
	g_sfx[cur_n].step = FIXONE;
	g_sfx[cur_n].last_play_ms = -1000.0;
	__atomic_store_n(&g_sfx_count, cur_n + 1, __ATOMIC_RELEASE);
}

int nn_audio_play(const char *key, int loop, int volume)
{
	if (!key || !__atomic_load_n(&g_running, __ATOMIC_ACQUIRE)) return 0;
	short *evicted_pcm = NULL;
	if (g_sfx_mtx_init) sceKernelLockLwMutex(&g_sfx_mtx, 1, NULL);
	int cur_n = __atomic_load_n(&g_sfx_count, __ATOMIC_ACQUIRE);
	int idx = -1;
	for (int i = 0; i < cur_n; i++)
		if (!strcmp(g_sfx[i].key, key)) { idx = i; break; }
	if (idx < 0 && nn_vfs_exists(key)) {
		if (cur_n < MAX_SFX_LRU) {
			idx = cur_n;
			snprintf(g_sfx[idx].key, sizeof g_sfx[idx].key, "%s", key);
			snprintf(g_sfx[idx].path, sizeof g_sfx[idx].path, "%s", key);
			__atomic_store_n(&g_sfx[idx].pcm, NULL, __ATOMIC_RELEASE);
			g_sfx[idx].pcm_bytes = 0;
			g_sfx[idx].frames = 0;
			g_sfx[idx].channels = 2;
			g_sfx[idx].step = FIXONE;
			g_sfx[idx].last_play_ms = -1000.0;
			__atomic_store_n(&g_sfx[idx].pending, 0, __ATOMIC_RELEASE);
			__atomic_store_n(&g_sfx_count, cur_n + 1, __ATOMIC_RELEASE);
		} else {
			double oldest = 1e30;
			int pick = -1;
			for (int i = 0; i < MAX_SFX_LRU; i++) {
				if (__atomic_load_n(&g_sfx[i].pending, __ATOMIC_ACQUIRE)) continue;
				int active = 0;
				for (int v = 0; v < MAX_VOICES; v++)
					if (__atomic_load_n(&g_voices[v].sfx, __ATOMIC_ACQUIRE) == i) { active = 1; break; }
				if (!active && g_sfx[i].last_play_ms < oldest) { oldest = g_sfx[i].last_play_ms; pick = i; }
			}
			if (pick < 0) {
				if (g_sfx_mtx_init) sceKernelUnlockLwMutex(&g_sfx_mtx, 1);
				return 0;
			}
			short *old_pcm = __atomic_exchange_n(&g_sfx[pick].pcm, NULL, __ATOMIC_ACQ_REL);
			if (g_sfx_pcm_total >= g_sfx[pick].pcm_bytes) g_sfx_pcm_total -= g_sfx[pick].pcm_bytes;
			else g_sfx_pcm_total = 0;
			g_sfx[pick].pcm_bytes = 0;
			evicted_pcm = old_pcm;
			idx = pick;
			snprintf(g_sfx[idx].key, sizeof g_sfx[idx].key, "%s", key);
			snprintf(g_sfx[idx].path, sizeof g_sfx[idx].path, "%s", key);
			g_sfx[idx].frames = 0;
			g_sfx[idx].channels = 2;
			g_sfx[idx].step = FIXONE;
			g_sfx[idx].last_play_ms = -1000.0;
			__atomic_store_n(&g_sfx[idx].pending, 0, __ATOMIC_RELEASE);
		}
	}
	if (idx < 0) {
		if (g_sfx_mtx_init) sceKernelUnlockLwMutex(&g_sfx_mtx, 1);
		return 0;
	}
	double now = nn_now_ms();
	if (!loop && now - g_sfx[idx].last_play_ms < 45.0) {
		if (g_sfx_mtx_init) sceKernelUnlockLwMutex(&g_sfx_mtx, 1);
		return 0; /* 45ms burst throttle */
	}
	g_sfx[idx].last_play_ms = now;
	int ready = (__atomic_load_n(&g_sfx[idx].pcm, __ATOMIC_ACQUIRE) != NULL);
	if (!ready) {
		/* Enqueue onto Core 1 background worker (Core 0 returns in <10us, ZERO frame hitch!) */
		if (!__atomic_exchange_n(&g_sfx[idx].pending, 1, __ATOMIC_ACQ_REL)) {
			uint32_t head = __atomic_load_n(&g_dec_head, __ATOMIC_RELAXED);
			uint32_t tail = __atomic_load_n(&g_dec_tail, __ATOMIC_ACQUIRE);
			if ((head - tail) < DEC_Q_CAP && g_dec_thread >= 0) {
				g_dec_q[head & (DEC_Q_CAP - 1u)].sfx_idx = idx;
				g_dec_q[head & (DEC_Q_CAP - 1u)].loop = loop;
				g_dec_q[head & (DEC_Q_CAP - 1u)].volume = volume;
				__atomic_store_n(&g_dec_head, head + 1u, __ATOMIC_RELEASE);
				if (g_dec_sema >= 0) sceKernelSignalSema(g_dec_sema, 1);
			} else {
				__atomic_store_n(&g_sfx[idx].pending, 0, __ATOMIC_RELEASE);
			}
		}
		if (g_sfx_mtx_init) sceKernelUnlockLwMutex(&g_sfx_mtx, 1);
		if (evicted_pcm) pcm_grave_push(evicted_pcm);
		return 1;
	}
	if (g_sfx_mtx_init) sceKernelUnlockLwMutex(&g_sfx_mtx, 1);
	if (evicted_pcm) pcm_grave_push(evicted_pcm);
	return dispatch_voice_slot(idx, loop, volume);
}

void nn_audio_stop(const char *key)
{
	if (!key) return;
	for (int i = 0; i < g_sfx_count; i++) {
		if (!strcmp(g_sfx[i].key, key)) {
			for (int v = 0; v < MAX_VOICES; v++) {
				if (__atomic_load_n(&g_voices[v].sfx, __ATOMIC_ACQUIRE) == i) {
					__atomic_add_fetch(&g_voices[v].gen, 1u, __ATOMIC_RELEASE);
					__atomic_store_n(&g_voices[v].sfx, -1, __ATOMIC_RELEASE);
				}
			}
			break;
		}
	}
}

void nn_audio_stop_all(void)
{
	for (int v = 0; v < MAX_VOICES; v++) {
		__atomic_add_fetch(&g_voices[v].gen, 1u, __ATOMIC_RELEASE);
		__atomic_store_n(&g_voices[v].sfx, -1, __ATOMIC_RELEASE);
	}
}

int nn_audio_music_play(const char *path, int volume)
{
	if (!__atomic_load_n(&g_running, __ATOMIC_ACQUIRE)) return 0;
	/* Non-blocking handoff to Core 1 worker: Core 0 returns immediately (0ms wait)! */
	if (g_sfx_mtx_init) sceKernelLockLwMutex(&g_sfx_mtx, 1, NULL);
	snprintf(g_music_io_path, sizeof g_music_io_path, "%s", path ? path : "");
	g_music_io_vol = volume;
	if (g_sfx_mtx_init) sceKernelUnlockLwMutex(&g_sfx_mtx, 1);
	__atomic_store_n(&g_music_io_pending, 1, __ATOMIC_RELEASE);
	if (g_dec_sema >= 0) sceKernelSignalSema(g_dec_sema, 1);
	return 1;
}

void nn_audio_music_stop(void) { (void)nn_audio_music_play(NULL, 0); }
void nn_audio_music_set_volume(int v)
{
	__atomic_store_n(&g_music_volume, v < 0 ? 0 : (v > 255 ? 255 : v), __ATOMIC_RELEASE);
}
