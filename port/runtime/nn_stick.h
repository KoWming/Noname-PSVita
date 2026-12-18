/* nn_stick.h -- Analog stick -> 4-way digital converter with deadzone hysteresis. */
#pragma once

#include <math.h>
#include <stdint.h>
#include "nn_runtime.h"

#define NN_STICK_ENTER   0.50f
#define NN_STICK_RELEASE 0.35f

typedef struct {
	uint32_t dir;
} nn_stick_state_t;

static inline uint32_t nn_stick_4way(nn_stick_state_t *st, float x, float y)
{
	if (!st) return 0;
	if (!isfinite(x)) x = 0.0f;
	if (!isfinite(y)) y = 0.0f;

	float ax = fabsf(x);
	float ay = fabsf(y);

	if (ax >= NN_STICK_ENTER || ay >= NN_STICK_ENTER) {
		if (ax >= ay)
			st->dir = (x < 0.0f) ? NN_BTN_LEFT : NN_BTN_RIGHT;
		else
			st->dir = (y < 0.0f) ? NN_BTN_UP : NN_BTN_DOWN;
		return st->dir;
	}

	switch (st->dir) {
	case NN_BTN_LEFT:  if (x <= -NN_STICK_RELEASE) return NN_BTN_LEFT;  break;
	case NN_BTN_RIGHT: if (x >=  NN_STICK_RELEASE) return NN_BTN_RIGHT; break;
	case NN_BTN_UP:    if (y <= -NN_STICK_RELEASE) return NN_BTN_UP;    break;
	case NN_BTN_DOWN:  if (y >=  NN_STICK_RELEASE) return NN_BTN_DOWN;  break;
	default: break;
	}
	st->dir = 0;
	return 0;
}
