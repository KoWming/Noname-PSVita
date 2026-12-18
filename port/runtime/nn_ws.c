/*
 * nn_ws.c -- Non-blocking RFC 6455 WebSocket client (PS Vita SceNet + Linux POSIX).
 *
 * Features:
 *   - Pure C11 SHA-1 + Base64 for RFC 6455 Sec-WebSocket-Accept verification
 *   - Non-blocking TCP connect + HTTP/1.1 Upgrade handshake
 *   - Client-to-server 4-byte XOR masking, 7/16/64-bit payload lengths
 *   - Fragmented message reassembly, automatic PING -> PONG replies, clean CLOSE handshake
 *   - Lazy SceNet / SceNetCtl initialization on PS Vita (zero cost when playing offline)
 */
#ifndef __vita__
#ifndef _POSIX_C_SOURCE
#define _POSIX_C_SOURCE 200809L
#endif
#endif

#include "nn_ws.h"
#include "nn_runtime.h"

#include <ctype.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef __vita__
#include <psp2/kernel/threadmgr.h>
#include <psp2/net/net.h>
#include <psp2/net/netctl.h>
#include <psp2/sysmodule.h>
#include <psp2/rtc.h>
typedef int nn_sock_t;
#define NN_INVALID_SOCK (-1)
#else
#include <arpa/inet.h>
#include <fcntl.h>
#include <netdb.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <pthread.h>
#include <sys/socket.h>
#include <sys/types.h>
#include <time.h>
#include <unistd.h>
typedef int nn_sock_t;
#define NN_INVALID_SOCK (-1)
#endif

#define WS_MAX_FRAME_PAYLOAD (4u * 1024u * 1024u)
#define WS_MAX_EVENTS        64

/* --- Compact RFC 3174 SHA-1 ------------------------------------------------- */
typedef struct {
	uint32_t h[5];
	uint64_t total_bits;
	uint8_t buf[64];
	size_t buf_len;
} sha1_ctx_t;

static inline uint32_t rol32(uint32_t v, unsigned n) { return (v << n) | (v >> (32u - n)); }

static void sha1_block(sha1_ctx_t *c, const uint8_t b[64])
{
	uint32_t w[80];
	for (int i = 0; i < 16; i++) {
		w[i] = ((uint32_t)b[i * 4] << 24) | ((uint32_t)b[i * 4 + 1] << 16) |
		       ((uint32_t)b[i * 4 + 2] << 8) | (uint32_t)b[i * 4 + 3];
	}
	for (int i = 16; i < 80; i++)
		w[i] = rol32(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);

	uint32_t a = c->h[0], bb = c->h[1], cc = c->h[2], d = c->h[3], e = c->h[4];
	for (int i = 0; i < 80; i++) {
		uint32_t f, k;
		if (i < 20)      { f = (bb & cc) | ((~bb) & d); k = 0x5A827999u; }
		else if (i < 40) { f = bb ^ cc ^ d;             k = 0x6ED9EBA1u; }
		else if (i < 60) { f = (bb & cc) | (bb & d) | (cc & d); k = 0x8F1BBCDCu; }
		else             { f = bb ^ cc ^ d;             k = 0xCA62C1D6u; }
		uint32_t tmp = rol32(a, 5) + f + e + k + w[i];
		e = d; d = cc; cc = rol32(bb, 30); bb = a; a = tmp;
	}
	c->h[0] += a; c->h[1] += bb; c->h[2] += cc; c->h[3] += d; c->h[4] += e;
}

static void sha1_compute(const uint8_t *data, size_t len, uint8_t out[20])
{
	sha1_ctx_t c;
	c.h[0] = 0x67452301u; c.h[1] = 0xEFCDAB89u; c.h[2] = 0x98BADCFEu;
	c.h[3] = 0x10325476u; c.h[4] = 0xC3D2E1F0u;
	c.total_bits = (uint64_t)len * 8u;
	c.buf_len = 0;
	for (size_t i = 0; i < len; i++) {
		c.buf[c.buf_len++] = data[i];
		if (c.buf_len == 64) { sha1_block(&c, c.buf); c.buf_len = 0; }
	}
	c.buf[c.buf_len++] = 0x80u;
	if (c.buf_len > 56) {
		while (c.buf_len < 64) c.buf[c.buf_len++] = 0;
		sha1_block(&c, c.buf);
		c.buf_len = 0;
	}
	while (c.buf_len < 56) c.buf[c.buf_len++] = 0;
	for (int i = 7; i >= 0; i--) c.buf[c.buf_len++] = (uint8_t)((c.total_bits >> (i * 8)) & 0xFFu);
	sha1_block(&c, c.buf);
	for (int i = 0; i < 5; i++) {
		out[i * 4 + 0] = (uint8_t)((c.h[i] >> 24) & 0xFFu);
		out[i * 4 + 1] = (uint8_t)((c.h[i] >> 16) & 0xFFu);
		out[i * 4 + 2] = (uint8_t)((c.h[i] >>  8) & 0xFFu);
		out[i * 4 + 3] = (uint8_t)( c.h[i]        & 0xFFu);
	}
}

static size_t base64_encode(const uint8_t *in, size_t len, char *out)
{
	static const char T[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
	size_t o = 0;
	for (size_t i = 0; i < len; i += 3) {
		uint32_t v = ((uint32_t)in[i] << 16) |
		             (i + 1 < len ? ((uint32_t)in[i + 1] << 8) : 0u) |
		             (i + 2 < len ?  (uint32_t)in[i + 2]       : 0u);
		out[o++] = T[(v >> 18) & 63u];
		out[o++] = T[(v >> 12) & 63u];
		out[o++] = (i + 1 < len) ? T[(v >> 6) & 63u] : '=';
		out[o++] = (i + 2 < len) ? T[v & 63u] : '=';
	}
	out[o] = '\0';
	return o;
}

static uint32_t g_rng = 0x5EED1234u;
static uint32_t ws_rand32(void)
{
	g_rng ^= g_rng << 13;
	g_rng ^= g_rng >> 17;
	g_rng ^= g_rng << 5;
	return g_rng;
}

/* --- Dynamic byte buffer ---------------------------------------------------- */
typedef struct {
	uint8_t *ptr;
	size_t len;
	size_t cap;
} bytebuf_t;

static int bb_reserve(bytebuf_t *b, size_t need)
{
	if (need > SIZE_MAX - b->len) return -1;
	size_t req = b->len + need;
	if (req <= b->cap) return 0;
	size_t ncap = b->cap ? b->cap : 1024;
	while (ncap < req) {
		if (ncap > SIZE_MAX / 2u) { ncap = req; break; }
		ncap *= 2u;
	}
	uint8_t *np = (uint8_t *)realloc(b->ptr, ncap);
	if (!np) return -1;
	b->ptr = np;
	b->cap = ncap;
	return 0;
}

static int bb_append(bytebuf_t *b, const void *src, size_t n)
{
	if (n == 0) return 0;
	if (bb_reserve(b, n) < 0) return -1;
	memcpy(b->ptr + b->len, src, n);
	b->len += n;
	return 0;
}

static void bb_consume(bytebuf_t *b, size_t n)
{
	if (n >= b->len) { b->len = 0; return; }
	memmove(b->ptr, b->ptr + n, b->len - n);
	b->len -= n;
}

static void bb_free(bytebuf_t *b)
{
	free(b->ptr);
	b->ptr = NULL;
	b->len = b->cap = 0;
}

/* --- Per-socket state ------------------------------------------------------- */
typedef enum {
	SLOT_FREE = 0,
	SLOT_RESOLVING_DNS,
	SLOT_CONNECTING_TCP,
	SLOT_HANDSHAKE,
	SLOT_OPEN,
	SLOT_CLOSING,
	SLOT_CLOSED
} ws_slot_state_t;

typedef struct {
	ws_slot_state_t state;
	nn_sock_t sock;
	char host[192];
	char path[256];
	uint16_t port;
	uint32_t dns_gen;
	volatile int dns_status; /* 0 = pending, 1 = ok, -1 = failed */
	uint32_t dns_ipv4_net;   /* network byte order IPv4 result */
	char key_b64[32];
	char expected_accept[36];
	bytebuf_t tx;
	bytebuf_t rx;
	bytebuf_t frag;
	int frag_opcode;
	int close_sent;
	int close_emitted;
	nn_ws_event_t ev_q[WS_MAX_EVENTS];
	int ev_head, ev_tail, ev_count;
} ws_slot_t;

typedef struct {
	int slot_idx;
	uint32_t gen;
	char host[192];
} dns_job_t;

static ws_slot_t g_slots[NN_WS_MAX_SOCKETS];
static int g_inited = 0;

#ifdef __vita__
static int g_vita_net_up = 0;
static uint8_t g_vita_net_mem[256 * 1024] __attribute__((aligned(64)));

static int ensure_vita_net(void)
{
	if (g_vita_net_up) return 0;
	sceSysmoduleLoadModule(SCE_SYSMODULE_NET);
	SceNetInitParam param;
	param.memory = g_vita_net_mem;
	param.size = (int)sizeof(g_vita_net_mem);
	param.flags = 0;
	int r = sceNetInit(&param);
	if (r < 0 && r != (int)SCE_NET_ERROR_EBUSY) {
		nn_log("ws: sceNetInit failed: 0x%08x", (unsigned)r);
		return -1;
	}
	sceNetCtlInit();
	g_vita_net_up = 1;
	return 0;
}
#endif

static void sock_close_raw(nn_sock_t s)
{
	if (s == NN_INVALID_SOCK) return;
#ifdef __vita__
	sceNetSocketClose(s);
#else
	close(s);
#endif
}

static void push_ev(ws_slot_t *s, nn_ws_event_type_t type, int is_binary, int code, const uint8_t *data, size_t len)
{
	if (s->ev_count >= WS_MAX_EVENTS) {
		if (type != NN_WS_EV_CLOSE) return;
		/* Never drop CLOSE: evict oldest queued event to guarantee JS observes close. */
		nn_ws_event_free(&s->ev_q[s->ev_head]);
		memset(&s->ev_q[s->ev_head], 0, sizeof s->ev_q[s->ev_head]);
		s->ev_head = (s->ev_head + 1) % WS_MAX_EVENTS;
		s->ev_count--;
	}
	nn_ws_event_t *e = &s->ev_q[s->ev_tail];
	memset(e, 0, sizeof *e);
	e->type = type;
	e->is_binary = is_binary;
	e->code = code;
	if (data && len > 0) {
		e->data = (uint8_t *)malloc(len + 1);
		if (e->data) {
			memcpy(e->data, data, len);
			e->data[len] = '\0';
			e->len = len;
		}
	}
	s->ev_tail = (s->ev_tail + 1) % WS_MAX_EVENTS;
	s->ev_count++;
}

static void slot_fail(ws_slot_t *s, int code, const char *reason)
{
	sock_close_raw(s->sock);
	s->sock = NN_INVALID_SOCK;
	s->state = SLOT_CLOSED;
	push_ev(s, NN_WS_EV_ERROR, 0, code, NULL, 0);
	if (!s->close_emitted) {
		s->close_emitted = 1;
		push_ev(s, NN_WS_EV_CLOSE, 0, code, (const uint8_t *)reason, reason ? strlen(reason) : 0);
	}
}

static void slot_cleanup(ws_slot_t *s)
{
	uint32_t next_gen = __atomic_add_fetch(&s->dns_gen, 1u, __ATOMIC_ACQ_REL);
	sock_close_raw(s->sock);
	s->sock = NN_INVALID_SOCK;
	bb_free(&s->tx);
	bb_free(&s->rx);
	bb_free(&s->frag);
	while (s->ev_count > 0) {
		nn_ws_event_free(&s->ev_q[s->ev_head]);
		s->ev_head = (s->ev_head + 1) % WS_MAX_EVENTS;
		s->ev_count--;
	}
	memset(s, 0, sizeof *s);
	s->sock = NN_INVALID_SOCK;
	__atomic_store_n(&s->dns_gen, next_gen, __ATOMIC_RELEASE);
}

static void queue_http_upgrade(ws_slot_t *s);

static void start_tcp_connect_ipv4(ws_slot_t *s, uint32_t ipv4_net)
{
#ifdef __vita__
	SceNetSockaddrIn addr;
	memset(&addr, 0, sizeof addr);
	addr.sin_len = sizeof addr;
	addr.sin_family = SCE_NET_AF_INET;
	addr.sin_port = sceNetHtons(s->port);
	addr.sin_addr.s_addr = ipv4_net;
	nn_sock_t fd = sceNetSocket("nn_ws", SCE_NET_AF_INET, SCE_NET_SOCK_STREAM, 0);
	if (fd < 0) { slot_fail(s, 1006, "socket failed"); return; }
	int one = 1;
	sceNetSetsockopt(fd, SCE_NET_SOL_SOCKET, SCE_NET_SO_NBIO, &one, sizeof one);
	sceNetSetsockopt(fd, SCE_NET_IPPROTO_TCP, SCE_NET_TCP_NODELAY, &one, sizeof one);
	int cr = sceNetConnect(fd, (const SceNetSockaddr *)&addr, sizeof addr);
	s->sock = fd;
	if (cr == 0) {
		s->state = SLOT_HANDSHAKE;
		queue_http_upgrade(s);
	} else if (cr == (int)SCE_NET_ERROR_EINPROGRESS || cr == (int)SCE_NET_ERROR_EWOULDBLOCK) {
		s->state = SLOT_CONNECTING_TCP;
	} else {
		slot_fail(s, 1006, "connect failed");
	}
#else
	struct sockaddr_in addr;
	memset(&addr, 0, sizeof addr);
	addr.sin_family = AF_INET;
	addr.sin_port = htons(s->port);
	addr.sin_addr.s_addr = ipv4_net;
	nn_sock_t fd = socket(AF_INET, SOCK_STREAM, 0);
	if (fd < 0) { slot_fail(s, 1006, "socket failed"); return; }
	int fl = fcntl(fd, F_GETFL, 0);
	if (fl >= 0) fcntl(fd, F_SETFL, fl | O_NONBLOCK);
	int one = 1;
	setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof one);
	int cr = connect(fd, (const struct sockaddr *)&addr, sizeof addr);
	s->sock = fd;
	if (cr == 0) {
		s->state = SLOT_HANDSHAKE;
		queue_http_upgrade(s);
	} else if (errno == EINPROGRESS) {
		s->state = SLOT_CONNECTING_TCP;
	} else {
		slot_fail(s, 1006, "connect failed");
	}
#endif
}

static void dns_worker_exec(dns_job_t *job)
{
	uint32_t ip_net = 0;
	int ok = 0;
#ifdef __vita__
	SceNetInAddr ina;
	memset(&ina, 0, sizeof ina);
	int rid = sceNetResolverCreate("nn_ws_dns", NULL, 0);
	if (rid >= 0) {
		if (sceNetResolverStartNtoa(rid, job->host, &ina, 3000000, 1, 0) >= 0) {
			ip_net = ina.s_addr;
			ok = 1;
		}
		sceNetResolverDestroy(rid);
	}
#else
	struct addrinfo hints, *res = NULL;
	memset(&hints, 0, sizeof hints);
	hints.ai_family = AF_INET;
	hints.ai_socktype = SOCK_STREAM;
	if (getaddrinfo(job->host, NULL, &hints, &res) == 0 && res) {
		if (res->ai_family == AF_INET && res->ai_addrlen >= sizeof(struct sockaddr_in)) {
			ip_net = ((const struct sockaddr_in *)res->ai_addr)->sin_addr.s_addr;
			ok = 1;
		}
		freeaddrinfo(res);
	}
#endif
	if (job->slot_idx >= 0 && job->slot_idx < NN_WS_MAX_SOCKETS) {
		ws_slot_t *s = &g_slots[job->slot_idx];
		if (__atomic_load_n(&s->dns_gen, __ATOMIC_ACQUIRE) == job->gen) {
			s->dns_ipv4_net = ip_net;
			__atomic_store_n(&s->dns_status, ok ? 1 : -1, __ATOMIC_RELEASE);
		}
	}
	free(job);
}

#ifdef __vita__
static int dns_thread_entry(SceSize args, void *argp)
{
	(void)args;
	dns_job_t *job = NULL;
	if (argp && args >= sizeof(dns_job_t *)) memcpy(&job, argp, sizeof job);
	if (job) dns_worker_exec(job);
	return sceKernelExitDeleteThread(0);
}
#else
static void *dns_thread_entry(void *argp)
{
	if (argp) dns_worker_exec((dns_job_t *)argp);
	return NULL;
}
#endif

static int spawn_async_dns(int idx, ws_slot_t *s)
{
	dns_job_t *job = (dns_job_t *)malloc(sizeof(dns_job_t));
	if (!job) return -1;
	uint32_t gen = __atomic_add_fetch(&s->dns_gen, 1u, __ATOMIC_ACQ_REL);
	__atomic_store_n(&s->dns_status, 0, __ATOMIC_RELEASE);
	job->slot_idx = idx;
	job->gen = gen;
	snprintf(job->host, sizeof job->host, "%s", s->host);
#ifdef __vita__
	/* Run DNS resolver on Core 1 so Core 0 stays locked at 60 FPS even during 3s timeouts! */
	SceUID th = sceKernelCreateThread("nn_ws_dns", dns_thread_entry, 0x74, 32u * 1024u, 0, 0x00020000, NULL);
	if (th < 0) { free(job); return -1; }
	if (sceKernelStartThread(th, sizeof(dns_job_t *), &job) < 0) {
		sceKernelDeleteThread(th);
		free(job);
		return -1;
	}
	return 0;
#else
	pthread_t tid;
	pthread_attr_t attr;
	pthread_attr_init(&attr);
	pthread_attr_setdetachstate(&attr, PTHREAD_CREATE_DETACHED);
	int r = pthread_create(&tid, &attr, dns_thread_entry, job);
	pthread_attr_destroy(&attr);
	if (r != 0) { free(job); return -1; }
	return 0;
#endif
}

static int parse_ws_url(const char *url, char *host, size_t host_cap, uint16_t *port, char *path, size_t path_cap, int *is_wss)
{
	if (!url || !*url) return -1;
	*is_wss = 0;
	const char *p = url;
	if (strncmp(p, "ws://", 5) == 0) {
		p += 5;
		*port = 80;
	} else if (strncmp(p, "wss://", 6) == 0) {
		p += 6;
		*port = 443;
		*is_wss = 1;
	} else {
		return -1;
	}
	const char *slash = strchr(p, '/');
	const char *host_end = slash ? slash : (p + strlen(p));
	const char *colon = NULL;
	for (const char *q = p; q < host_end; q++) {
		if (*q == ':') { colon = q; break; }
	}
	size_t hlen = (size_t)((colon ? colon : host_end) - p);
	if (hlen == 0 || hlen >= host_cap) return -1;
	memcpy(host, p, hlen);
	host[hlen] = '\0';
	if (colon && colon + 1 < host_end) {
		int pval = atoi(colon + 1);
		if (pval <= 0 || pval > 65535) return -1;
		*port = (uint16_t)pval;
	}
	if (slash) {
		size_t plen = strlen(slash);
		if (plen >= path_cap) return -1;
		memcpy(path, slash, plen + 1);
	} else {
		snprintf(path, path_cap, "/");
	}
	return 0;
}

static int queue_ws_frame(ws_slot_t *s, uint8_t opcode, const uint8_t *data, size_t len)
{
	uint8_t hdr[14];
	size_t hlen = 0;
	hdr[hlen++] = (uint8_t)(0x80u | (opcode & 0x0Fu));
	if (len <= 125) {
		hdr[hlen++] = (uint8_t)(0x80u | len);
	} else if (len <= 65535) {
		hdr[hlen++] = 0x80u | 126u;
		hdr[hlen++] = (uint8_t)((len >> 8) & 0xFFu);
		hdr[hlen++] = (uint8_t)(len & 0xFFu);
	} else {
		hdr[hlen++] = 0x80u | 127u;
		uint64_t l64 = (uint64_t)len;
		for (int i = 7; i >= 0; i--) hdr[hlen++] = (uint8_t)((l64 >> (i * 8)) & 0xFFu);
	}
	uint32_t m = ws_rand32();
	uint8_t mask[4] = {
		(uint8_t)(m & 0xFFu), (uint8_t)((m >> 8) & 0xFFu),
		(uint8_t)((m >> 16) & 0xFFu), (uint8_t)((m >> 24) & 0xFFu)
	};
	memcpy(hdr + hlen, mask, 4);
	hlen += 4;
	size_t pay = (len > 0 && data) ? len : 0u;
	if (pay > SIZE_MAX - hlen || bb_reserve(&s->tx, hlen + pay) < 0) return -1;
	memcpy(s->tx.ptr + s->tx.len, hdr, hlen);
	s->tx.len += hlen;
	if (pay > 0) {
		uint8_t *dst = s->tx.ptr + s->tx.len;
		for (size_t i = 0; i < pay; i++) dst[i] = data[i] ^ mask[i & 3u];
		s->tx.len += pay;
	}
	return 0;
}

static void queue_http_upgrade(ws_slot_t *s)
{
	uint8_t raw_key[16];
	for (int i = 0; i < 4; i++) {
		uint32_t r = ws_rand32();
		raw_key[i * 4 + 0] = (uint8_t)(r & 0xFFu);
		raw_key[i * 4 + 1] = (uint8_t)((r >> 8) & 0xFFu);
		raw_key[i * 4 + 2] = (uint8_t)((r >> 16) & 0xFFu);
		raw_key[i * 4 + 3] = (uint8_t)((r >> 24) & 0xFFu);
	}
	base64_encode(raw_key, 16, s->key_b64);

	char concat[128];
	snprintf(concat, sizeof concat, "%s258EAFA5-E914-47DA-95CA-C5AB0DC85B11", s->key_b64);
	uint8_t sha[20];
	sha1_compute((const uint8_t *)concat, strlen(concat), sha);
	base64_encode(sha, 20, s->expected_accept);

	char req[768];
	int n = snprintf(req, sizeof req,
		"GET %s HTTP/1.1\r\n"
		"Host: %s:%u\r\n"
		"Upgrade: websocket\r\n"
		"Connection: Upgrade\r\n"
		"Sec-WebSocket-Key: %s\r\n"
		"Sec-WebSocket-Version: 13\r\n"
		"\r\n",
		s->path, s->host, (unsigned)s->port, s->key_b64);
	if (n > 0) bb_append(&s->tx, req, (size_t)n);
}

static int drain_tx(ws_slot_t *s)
{
	while (s->tx.len > 0 && s->sock != NN_INVALID_SOCK) {
#ifdef __vita__
		int r = sceNetSend(s->sock, s->tx.ptr, (unsigned int)s->tx.len, 0);
		if (r > 0) { bb_consume(&s->tx, (size_t)r); continue; }
		if (r == (int)SCE_NET_ERROR_EAGAIN || r == (int)SCE_NET_ERROR_EWOULDBLOCK) return 0;
		return -1;
#else
		ssize_t r = send(s->sock, s->tx.ptr, s->tx.len, MSG_NOSIGNAL);
		if (r > 0) { bb_consume(&s->tx, (size_t)r); continue; }
		if (r < 0 && (errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR)) return 0;
		return -1;
#endif
	}
	return 0;
}

static int pump_rx(ws_slot_t *s)
{
	uint8_t tmp[4096];
	for (int iter = 0; iter < 8 && s->sock != NN_INVALID_SOCK; iter++) {
#ifdef __vita__
		int r = sceNetRecv(s->sock, tmp, sizeof tmp, 0);
		if (r > 0) { if (bb_append(&s->rx, tmp, (size_t)r) < 0) return -1; continue; }
		if (r == 0) return -2; /* EOF */
		if (r == (int)SCE_NET_ERROR_EAGAIN || r == (int)SCE_NET_ERROR_EWOULDBLOCK) return 0;
		return -1;
#else
		ssize_t r = recv(s->sock, tmp, sizeof tmp, 0);
		if (r > 0) { if (bb_append(&s->rx, tmp, (size_t)r) < 0) return -1; continue; }
		if (r == 0) return -2; /* EOF */
		if (errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR) return 0;
		return -1;
#endif
	}
	return 0;
}

static const char *find_header_ci(const char *hdr, size_t hlen, const char *name)
{
	size_t nlen = strlen(name);
	for (size_t i = 0; i + nlen < hlen; i++) {
		if (i > 0 && hdr[i - 1] != '\n') continue;
		size_t j = 0;
		while (j < nlen && tolower((unsigned char)hdr[i + j]) == tolower((unsigned char)name[j])) j++;
		if (j == nlen && hdr[i + j] == ':') {
			const char *v = hdr + i + j + 1;
			while (v < hdr + hlen && (*v == ' ' || *v == '\t')) v++;
			return v;
		}
	}
	return NULL;
}

static void parse_frames(ws_slot_t *s)
{
	while (s->state == SLOT_OPEN || s->state == SLOT_CLOSING) {
		if (s->rx.len < 2) return;
		const uint8_t *p = s->rx.ptr;
		uint8_t b0 = p[0], b1 = p[1];
		int fin = (b0 & 0x80u) != 0;
		int opcode = b0 & 0x0Fu;
		int masked = (b1 & 0x80u) != 0;
		uint64_t plen = b1 & 0x7Fu;
		size_t off = 2;
		if (plen == 126) {
			if (s->rx.len < off + 2) return;
			plen = ((uint64_t)p[off] << 8) | p[off + 1];
			off += 2;
		} else if (plen == 127) {
			if (s->rx.len < off + 8) return;
			plen = 0;
			for (int i = 0; i < 8; i++) plen = (plen << 8) | p[off + i];
			off += 8;
		}
		if (plen > WS_MAX_FRAME_PAYLOAD) {
			slot_fail(s, 1009, "frame too large");
			return;
		}
		uint8_t mask[4] = {0, 0, 0, 0};
		if (masked) {
			if (s->rx.len < off + 4) return;
			memcpy(mask, p + off, 4);
			off += 4;
		}
		if (s->rx.len < off + (size_t)plen) return;

		/* Extract payload (unmask if server masked it). */
		uint8_t *payload = NULL;
		if (plen > 0) {
			payload = (uint8_t *)malloc((size_t)plen + 1);
			if (!payload) { slot_fail(s, 1011, "oom"); return; }
			memcpy(payload, p + off, (size_t)plen);
			if (masked) {
				for (size_t i = 0; i < (size_t)plen; i++) payload[i] ^= mask[i & 3u];
			}
			payload[plen] = '\0';
		}
		bb_consume(&s->rx, off + (size_t)plen);

		if (opcode == 0x8) {
			/* CLOSE */
			int code = 1000;
			const uint8_t *rtxt = NULL;
			size_t rlen = 0;
			if (payload && plen >= 2) {
				code = ((int)payload[0] << 8) | payload[1];
				if (plen > 2) { rtxt = payload + 2; rlen = (size_t)plen - 2; }
			}
			if (!s->close_sent) {
				s->close_sent = 1;
				uint8_t cb[2] = { (uint8_t)((code >> 8) & 0xFF), (uint8_t)(code & 0xFF) };
				queue_ws_frame(s, 0x8, cb, 2);
				drain_tx(s);
			}
			sock_close_raw(s->sock);
			s->sock = NN_INVALID_SOCK;
			s->state = SLOT_CLOSED;
			if (!s->close_emitted) {
				s->close_emitted = 1;
				push_ev(s, NN_WS_EV_CLOSE, 0, code, rtxt, rlen);
			}
			free(payload);
			return;
		} else if (opcode == 0x9) {
			/* PING -> reply PONG */
			queue_ws_frame(s, 0xA, payload, (size_t)plen);
			drain_tx(s);
			free(payload);
		} else if (opcode == 0xA) {
			/* PONG */
			free(payload);
		} else if (opcode == 0x1 || opcode == 0x2 || opcode == 0x0) {
			if (opcode != 0x0) {
				s->frag.len = 0;
				s->frag_opcode = opcode;
			}
			if (payload && plen > 0) {
				if (plen > (uint64_t)(WS_MAX_FRAME_PAYLOAD - s->frag.len) ||
				    bb_append(&s->frag, payload, (size_t)plen) < 0) {
					free(payload);
					slot_fail(s, 1009, "message too large");
					return;
				}
			}
			free(payload);
			if (fin) {
				push_ev(s, NN_WS_EV_MESSAGE, s->frag_opcode == 0x2, 0, s->frag.ptr, s->frag.len);
				s->frag.len = 0;
				s->frag_opcode = 0;
			}
		} else {
			free(payload);
		}
	}
}

static void step_slot(ws_slot_t *s)
{
	if (s->state == SLOT_FREE || s->state == SLOT_CLOSED) return;

	if (s->state == SLOT_RESOLVING_DNS) {
		int dst = __atomic_load_n(&s->dns_status, __ATOMIC_ACQUIRE);
		if (dst == 0) return; /* background DNS still running */
		if (dst < 0) {
			slot_fail(s, 1006, "dns failed");
			return;
		}
		start_tcp_connect_ipv4(s, s->dns_ipv4_net);
		if (s->state == SLOT_CLOSED || s->state == SLOT_CONNECTING_TCP) return;
	}

	if (s->state == SLOT_CONNECTING_TCP) {
#ifdef __vita__
		int err = 0;
		unsigned int elen = sizeof(err);
		/* Probe writability via non-blocking 0-byte send + SO_ERROR */
		int sr = sceNetSend(s->sock, "", 0, 0);
		if (sr == 0) {
			if (sceNetGetsockopt(s->sock, SCE_NET_SOL_SOCKET, SCE_NET_SO_ERROR, &err, &elen) == 0 && err == 0) {
				s->state = SLOT_HANDSHAKE;
				queue_http_upgrade(s);
			} else {
				slot_fail(s, 1006, "connect failed");
				return;
			}
		} else if (sr == (int)SCE_NET_ERROR_EAGAIN || sr == (int)SCE_NET_ERROR_EWOULDBLOCK ||
		           sr == (int)SCE_NET_ERROR_EINPROGRESS || sr == (int)SCE_NET_ERROR_ENOTCONN) {
			return; /* still connecting */
		} else {
			slot_fail(s, 1006, "connect failed");
			return;
		}
#else
		struct pollfd pfd;
		pfd.fd = s->sock;
		pfd.events = POLLOUT;
		pfd.revents = 0;
		int pr = poll(&pfd, 1, 0);
		if (pr == 0) return; /* still connecting */
		if (pr < 0) { slot_fail(s, 1006, "poll failed"); return; }
		int err = 0;
		socklen_t elen = sizeof err;
		if (getsockopt(s->sock, SOL_SOCKET, SO_ERROR, &err, &elen) < 0 || err != 0) {
			slot_fail(s, 1006, "connect refused");
			return;
		}
		s->state = SLOT_HANDSHAKE;
		queue_http_upgrade(s);
#endif
	}

	if (drain_tx(s) < 0) {
		slot_fail(s, 1006, "send error");
		return;
	}

	int rr = pump_rx(s);
	if (rr == -1) {
		slot_fail(s, 1006, "recv error");
		return;
	}

	if (s->state == SLOT_HANDSHAKE) {
		/* Search for \r\n\r\n */
		int found_hdr = 0;
		for (size_t i = 0; i + 3 < s->rx.len; i++) {
			if (s->rx.ptr[i] == '\r' && s->rx.ptr[i + 1] == '\n' &&
			    s->rx.ptr[i + 2] == '\r' && s->rx.ptr[i + 3] == '\n') {
				found_hdr = 1;
				size_t hlen = i + 4;
				const char *hdr = (const char *)s->rx.ptr;
				int ok_101 = (hlen >= 12 && strncmp(hdr, "HTTP/1.1 101", 12) == 0);
				const char *acc = find_header_ci(hdr, hlen, "sec-websocket-accept");
				size_t elen = strlen(s->expected_accept);
				int ok_acc = (acc != NULL && (size_t)(hdr + hlen - acc) >= elen &&
				              strncmp(acc, s->expected_accept, elen) == 0);
				if (!ok_101 || !ok_acc) {
					slot_fail(s, 1002, "bad handshake");
					return;
				}
				bb_consume(&s->rx, hlen);
				s->state = SLOT_OPEN;
				push_ev(s, NN_WS_EV_OPEN, 0, 0, NULL, 0);
				break;
			}
		}
		if (!found_hdr && s->rx.len > 16384u) {
			slot_fail(s, 1002, "handshake too large");
			return;
		}
	}

	if (s->state == SLOT_OPEN || s->state == SLOT_CLOSING) {
		parse_frames(s);
	}

	if (rr == -2 && s->state != SLOT_CLOSED) {
		sock_close_raw(s->sock);
		s->sock = NN_INVALID_SOCK;
		s->state = SLOT_CLOSED;
		if (!s->close_emitted) {
			s->close_emitted = 1;
			push_ev(s, NN_WS_EV_CLOSE, 0, 1006, (const uint8_t *)"eof", 3);
		}
	}
}

void nn_ws_init(void)
{
	if (g_inited) return;
	for (int i = 0; i < NN_WS_MAX_SOCKETS; i++) {
		memset(&g_slots[i], 0, sizeof g_slots[i]);
		g_slots[i].sock = NN_INVALID_SOCK;
	}
#ifdef __vita__
	SceRtcTick tk;
	if (sceRtcGetCurrentTick(&tk) == 0) g_rng ^= (uint32_t)(tk.tick ^ (tk.tick >> 32));
#else
	g_rng ^= (uint32_t)time(NULL) ^ (uint32_t)getpid();
#endif
	if (g_rng == 0) g_rng = 0x13579BDFu;
	g_inited = 1;
}

void nn_ws_reset_all(void)
{
	if (!g_inited) return;
	for (int i = 0; i < NN_WS_MAX_SOCKETS; i++) {
		ws_slot_t *s = &g_slots[i];
		if (s->state == SLOT_FREE) continue;
		if (s->state == SLOT_OPEN && !s->close_sent) {
			s->close_sent = 1;
			uint8_t cb[2] = { 0x03u, 0xE9u }; /* 1001 Going Away */
			if (queue_ws_frame(s, 0x8, cb, 2) == 0) drain_tx(s);
		}
		slot_cleanup(s);
	}
}

void nn_ws_shutdown(void)
{
	if (!g_inited) return;
	for (int i = 0; i < NN_WS_MAX_SOCKETS; i++) {
		if (g_slots[i].state != SLOT_FREE) slot_cleanup(&g_slots[i]);
	}
#ifdef __vita__
	if (g_vita_net_up) {
		sceNetCtlTerm();
		sceNetTerm();
		g_vita_net_up = 0;
	}
#endif
	g_inited = 0;
}

int nn_ws_open(const char *url)
{
	if (!g_inited) nn_ws_init();

	int idx = -1;
	for (int i = 0; i < NN_WS_MAX_SOCKETS; i++) {
		if (g_slots[i].state == SLOT_FREE || (g_slots[i].state == SLOT_CLOSED && g_slots[i].ev_count == 0)) {
			if (g_slots[i].state != SLOT_FREE) slot_cleanup(&g_slots[i]);
			idx = i;
			break;
		}
	}
	if (idx < 0) return -1;

	ws_slot_t *s = &g_slots[idx];
	int is_wss = 0;
	if (parse_ws_url(url, s->host, sizeof s->host, &s->port, s->path, sizeof s->path, &is_wss) < 0) {
		return -1;
	}
	if (is_wss) {
		/* Raw TLS not available; return valid handle that emits clean error+close asynchronously. */
		s->state = SLOT_CLOSED;
		slot_fail(s, 1006, "wss TLS unsupported; use ws://");
		return idx + 1;
	}

#ifdef __vita__
	if (ensure_vita_net() < 0) {
		slot_fail(s, 1006, "vita net init failed");
		return idx + 1;
	}
	SceNetInAddr lit_addr;
	memset(&lit_addr, 0, sizeof lit_addr);
	if (sceNetInetPton(SCE_NET_AF_INET, s->host, &lit_addr) > 0) {
		start_tcp_connect_ipv4(s, lit_addr.s_addr);
	} else {
		s->state = SLOT_RESOLVING_DNS;
		if (spawn_async_dns(idx, s) < 0) {
			slot_fail(s, 1006, "dns thread failed");
		}
	}
#else
	struct in_addr lit_addr;
	if (inet_pton(AF_INET, s->host, &lit_addr) == 1) {
		start_tcp_connect_ipv4(s, lit_addr.s_addr);
	} else {
		s->state = SLOT_RESOLVING_DNS;
		if (spawn_async_dns(idx, s) < 0) {
			slot_fail(s, 1006, "dns thread failed");
		}
	}
#endif
	return idx + 1;
}

int nn_ws_send(int id, const uint8_t *data, size_t len, int is_binary)
{
	if (id < 1 || id > NN_WS_MAX_SOCKETS) return -1;
	ws_slot_t *s = &g_slots[id - 1];
	if (s->state != SLOT_OPEN) return -1;
	if (queue_ws_frame(s, is_binary ? 0x2u : 0x1u, data, len) < 0) {
		slot_fail(s, 1011, "tx oom");
		return -1;
	}
	if (drain_tx(s) < 0) {
		slot_fail(s, 1006, "send error");
		return -1;
	}
	return 0;
}

void nn_ws_close(int id, int code, const char *reason)
{
	if (id < 1 || id > NN_WS_MAX_SOCKETS) return;
	ws_slot_t *s = &g_slots[id - 1];
	if (s->state == SLOT_FREE || s->state == SLOT_CLOSED) return;
	if (code < 1000) code = 1000;
	if (s->state == SLOT_OPEN && !s->close_sent) {
		s->close_sent = 1;
		s->state = SLOT_CLOSING;
		size_t rlen = reason ? strlen(reason) : 0;
		if (rlen > 120) rlen = 120;
		uint8_t buf[124];
		buf[0] = (uint8_t)((code >> 8) & 0xFF);
		buf[1] = (uint8_t)(code & 0xFF);
		if (rlen > 0) memcpy(buf + 2, reason, rlen);
		queue_ws_frame(s, 0x8, buf, 2 + rlen);
		drain_tx(s);
	} else {
		sock_close_raw(s->sock);
		s->sock = NN_INVALID_SOCK;
		s->state = SLOT_CLOSED;
		if (!s->close_emitted) {
			s->close_emitted = 1;
			push_ev(s, NN_WS_EV_CLOSE, 0, code, (const uint8_t *)reason, reason ? strlen(reason) : 0);
		}
	}
}

int nn_ws_poll(int id, nn_ws_event_t *out)
{
	if (!out || id < 1 || id > NN_WS_MAX_SOCKETS) return 0;
	ws_slot_t *s = &g_slots[id - 1];
	step_slot(s);
	if (s->ev_count == 0) return 0;
	*out = s->ev_q[s->ev_head];
	memset(&s->ev_q[s->ev_head], 0, sizeof s->ev_q[s->ev_head]);
	s->ev_head = (s->ev_head + 1) % WS_MAX_EVENTS;
	s->ev_count--;
	return 1;
}

void nn_ws_event_free(nn_ws_event_t *ev)
{
	if (!ev) return;
	free(ev->data);
	ev->data = NULL;
	ev->len = 0;
}

int nn_ws_state(int id)
{
	if (id < 1 || id > NN_WS_MAX_SOCKETS) return 3;
	switch (g_slots[id - 1].state) {
		case SLOT_RESOLVING_DNS:
		case SLOT_CONNECTING_TCP:
		case SLOT_HANDSHAKE: return 0;
		case SLOT_OPEN:      return 1;
		case SLOT_CLOSING:   return 2;
		default:             return 3;
	}
}
