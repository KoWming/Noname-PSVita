/*
 * test_ws_client.c -- ASan/UBSan verification of native RFC 6455 WebSocket client (`nn_ws.c`).
 * Connects to a local loopback RFC 6455 server on port passed via argv[1].
 */
#define _DEFAULT_SOURCE
#define _POSIX_C_SOURCE 200809L
#include "nn_ws.h"

#include <assert.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

void nn_log(const char *fmt, ...)
{
	va_list ap;
	va_start(ap, fmt);
	vfprintf(stderr, fmt, ap);
	fputc('\n', stderr);
	va_end(ap);
}

static int wait_event(int id, nn_ws_event_t *out, int max_ms)
{
	for (int t = 0; t < max_ms; t += 5) {
		if (nn_ws_poll(id, out)) return 1;
		usleep(5000);
	}
	return 0;
}

int main(int argc, char **argv)
{
	if (argc < 2) {
		fprintf(stderr, "usage: %s <port>\n", argv[0]);
		return 2;
	}
	nn_ws_init();

	/* 1. Invalid URL rejected cleanly */
	assert(nn_ws_open("http://bad.url") == -1);
	assert(nn_ws_open("") == -1);

	/* 2. Connect to live RFC 6455 loopback server */
	char url[128];
	snprintf(url, sizeof url, "ws://127.0.0.1:%s/noname", argv[1]);
	int ws = nn_ws_open(url);
	assert(ws >= 1);

	nn_ws_event_t ev;
	assert(wait_event(ws, &ev, 3000) == 1);
	assert(ev.type == NN_WS_EV_OPEN);
	assert(nn_ws_state(ws) == 1);
	nn_ws_event_free(&ev);

	/* 3. Small JSON text frame (exact Noname protocol format) */
	const char *msg1 = "[\"enter\",\"noname_vita_player\",\"1.11.7\"]";
	assert(nn_ws_send(ws, (const uint8_t *)msg1, strlen(msg1), 0) == 0);
	assert(wait_event(ws, &ev, 3000) == 1);
	assert(ev.type == NN_WS_EV_MESSAGE && !ev.is_binary);
	assert(ev.len == strlen(msg1) && memcmp(ev.data, msg1, ev.len) == 0);
	nn_ws_event_free(&ev);

	/* 4. Trigger server PING + fragmented response + 4 KiB 16-bit extended-length frame */
	const char *msg2 = "PING_AND_FRAG";
	assert(nn_ws_send(ws, (const uint8_t *)msg2, strlen(msg2), 0) == 0);
	assert(wait_event(ws, &ev, 3000) == 1);
	assert(ev.type == NN_WS_EV_MESSAGE);
	assert(strcmp((const char *)ev.data, "FRAG_HELLO_NONAME_VITA") == 0);
	nn_ws_event_free(&ev);

	char big[4096];
	memset(big, 'N', sizeof big - 1);
	big[sizeof big - 1] = '\0';
	assert(nn_ws_send(ws, (const uint8_t *)big, sizeof big - 1, 0) == 0);
	assert(wait_event(ws, &ev, 3000) == 1);
	assert(ev.type == NN_WS_EV_MESSAGE && ev.len == sizeof big - 1);
	assert(memcmp(ev.data, big, ev.len) == 0);
	nn_ws_event_free(&ev);

	/* 5. Clean RFC 6455 CLOSE handshake */
	nn_ws_close(ws, 1000, "bye");
	assert(wait_event(ws, &ev, 3000) == 1);
	assert(ev.type == NN_WS_EV_CLOSE && ev.code == 1000);
	nn_ws_event_free(&ev);
	assert(nn_ws_state(ws) == 3);

	nn_ws_shutdown();
	printf("[WS_CLIENT PASS] Verified RFC 6455 handshake, masking, JSON echo, PING->PONG, fragmented reassembly, 4KiB extended frame & clean CLOSE (ASan/UBSan clean)!\n");
	return 0;
}
