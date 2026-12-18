/* minimp3 lives in its own translation unit: its internal helpers (get_bits, ...) collide with
 * stb_vorbis's when both decoders share a file. */
#define MINIMP3_ONLY_MP3
#define MINIMP3_IMPLEMENTATION
#include "minimp3_ex.h"
