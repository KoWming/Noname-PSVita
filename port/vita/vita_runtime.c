/*
 * vita_runtime.c -- PS Vita startup runtime for Noname (Scheme A: PocketJS + QuickJS-ng + vita2d/GXM).
 *
 * Configured for Extended Memory Mode (param.sfo ATTRIBUTE2=12, ~365 MiB USER_RW + ~128 MiB CDRAM):
 *   _newlib_heap_size_user   = 208 MiB  (QuickJS-ng 176 MiB cap + pocketjs-core + font/audio buffers)
 *   Large GPU textures (>=128K) live in USER_CDRAM_RW (~112 MiB available, zero USER_RW pressure!)
 *   Small USER_RW textures   <= 48 MiB  (CJK text LRU + 160x210 portraits + 116x160 cards)
 *   VTX/vita2d pools & stacks = 15 MiB  (4-slot vtx ring + 3 MiB main stack + 4 MiB sceLibc + ELF)
 *   Total peak USER_RW       <= 275 MiB (>90 MiB safety headroom, zero 256 KiB CDRAM cliff!)
 */
#include <psp2/kernel/clib.h>
#include <psp2/kernel/processmgr.h>
#include <psp2/kernel/threadmgr.h>
#include <psp2/io/stat.h>
#include <psp2/power.h>

#include <stdio.h>

/* Single contiguous memblock allocated at startup for newlib malloc(). */
unsigned int _newlib_heap_size_user = 208u * 1024u * 1024u;

/* Sony libc heap (used by Sony system libraries, separate from newlib heap). */
unsigned int sceLibcHeapSize = 4u * 1024u * 1024u;

/* Main thread stack: 3 MiB comfortably exceeds QuickJS 1.5 MiB JS stack cap while saving 5 MiB USER_RW. */
const unsigned int sceUserMainThreadStackSize = 3u * 1024u * 1024u;

/* Main game/UI thread priority (audio mixer runs higher at 0x50). */
const int sceUserMainThreadPriority = 0x60;

#define NN_DATA_ROOT      "ux0:data/noname"
#define NN_DATA_BC        "ux0:data/noname/bc"
#define NN_DATA_PACKS     "ux0:data/noname/packs"
#define NN_DATA_OVERRIDE  "ux0:data/noname/override"
#define NN_DATA_EXT       "ux0:data/noname/extension"
#define NN_DATA_SAVES     "ux0:data/noname/saves"

static void ensure_data_dirs(void)
{
	sceIoMkdir("ux0:data", 0777);
	sceIoMkdir(NN_DATA_ROOT, 0777);
	sceIoMkdir(NN_DATA_BC, 0777);
	sceIoMkdir(NN_DATA_PACKS, 0777);
	sceIoMkdir(NN_DATA_OVERRIDE, 0777);
	sceIoMkdir(NN_DATA_EXT, 0777);
	sceIoMkdir(NN_DATA_SAVES, 0777);
}

static void set_max_clocks(void)
{
	scePowerSetArmClockFrequency(444);
	scePowerSetBusClockFrequency(222);
	scePowerSetGpuClockFrequency(222);
	scePowerSetGpuXbarClockFrequency(166);
}

/* Pin calling thread to user CPU core 0..2 (core 3 is reserved by VitaOS). */
void nn_vita_pin_thread_to_core(int core)
{
	static const int masks[3] = { 0x10000, 0x20000, 0x40000 };
	if (core >= 0 && core < 3)
		sceKernelChangeThreadCpuAffinityMask(sceKernelGetThreadId(), masks[core]);
}

void nn_vita_runtime_init(void)
{
	set_max_clocks();
	ensure_data_dirs();
	nn_vita_pin_thread_to_core(0);
	sceClibPrintf("noname-vita: extended-mem init heap=%u MiB stack=%u MiB clocks=444/222/222/166\n",
	              _newlib_heap_size_user >> 20, sceUserMainThreadStackSize >> 20);
}
