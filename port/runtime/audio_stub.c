/* audio_stub.c -- Headless desktop audio stub. */
#include "nn_runtime.h"

int nn_audio_init(void) { return 0; }
void nn_audio_shutdown(void) {}
void nn_audio_register(const char *key, const char *path) { (void)key; (void)path; }
int nn_audio_play(const char *key, int loop, int volume) { (void)key; (void)loop; (void)volume; return 0; }
void nn_audio_stop(const char *key) { (void)key; }
void nn_audio_stop_all(void) {}
int nn_audio_music_play(const char *path, int volume) { (void)path; (void)volume; return 0; }
void nn_audio_music_stop(void) {}
void nn_audio_music_set_volume(int v) { (void)v; }
