/* host_runtime.c -- Linux desktop headless/simulator runtime stub. */
#include <stdio.h>
#include <sys/stat.h>

void nn_vita_pin_thread_to_core(int core)
{
	(void)core;
}

void nn_vita_runtime_init(void)
{
	mkdir("data", 0755);
	mkdir("data/bc", 0755);
	mkdir("data/packs", 0755);
	mkdir("data/override", 0755);
	mkdir("data/extension", 0755);
	mkdir("data/saves", 0755);
}
