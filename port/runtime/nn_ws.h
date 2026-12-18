/*
 * nn_ws.h -- Non-blocking RFC 6455 WebSocket client for PS Vita (SceNet) & Desktop (POSIX).
 * Powers upstream Noname `game.connect()` / `mode/connect.js` (`new WebSocket(url)`).
 */
#ifndef NN_WS_H
#define NN_WS_H

#include <stddef.h>
#include <stdint.h>

#define NN_WS_MAX_SOCKETS 4

typedef enum {
	NN_WS_EV_NONE = 0,
	NN_WS_EV_OPEN = 1,
	NN_WS_EV_MESSAGE = 2,
	NN_WS_EV_CLOSE = 3,
	NN_WS_EV_ERROR = 4
} nn_ws_event_type_t;

typedef struct {
	nn_ws_event_type_t type;
	int is_binary;
	int code;
	uint8_t *data;   /* heap-allocated payload (null-terminated for text/reason); caller frees via nn_ws_event_free */
	size_t len;
} nn_ws_event_t;

/* Initialize/shutdown global WebSocket table (lazy-inits SceNet on Vita upon first open). */
void nn_ws_init(void);
void nn_ws_reset_all(void);
void nn_ws_shutdown(void);

/* Open a ws://host[:port][/path] connection. Returns handle id (1..NN_WS_MAX_SOCKETS) or -1 on error. */
int nn_ws_open(const char *url);

/* Queue an RFC 6455 text (is_binary=0) or binary (is_binary=1) frame. Returns 0 on success, -1 on error. */
int nn_ws_send(int id, const uint8_t *data, size_t len, int is_binary);

/* Initiate clean RFC 6455 close handshake. */
void nn_ws_close(int id, int code, const char *reason);

/* Drive non-blocking I/O for socket `id` and pop the next queued event.
 * Returns 1 if an event was written into `out` (must be freed with nn_ws_event_free), 0 if none. */
int nn_ws_poll(int id, nn_ws_event_t *out);

/* Free payload memory owned by an event returned by nn_ws_poll. */
void nn_ws_event_free(nn_ws_event_t *ev);

/* Query current readyState: 0=CONNECTING, 1=OPEN, 2=CLOSING, 3=CLOSED. */
int nn_ws_state(int id);

#endif /* NN_WS_H */
