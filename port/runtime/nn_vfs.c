/*
 * nn_vfs.c -- Overlay VFS + indexed .pak archive reader for Noname PS Vita.
 *
 * Eliminates PS Vita ux0: small-file I/O stalls across Noname's 15,000+ assets
 * while keeping full mod/extension override support:
 *   Lookup priority:
 *     1. <data_root>/override/<rel>   (user custom skins/patches)
 *     2. <data_root>/<rel>            (when rel starts with "extension/")
 *     3. Mounted .pak archives        (O(1) FNV-1a 64-bit hash table, single open fd)
 *     4. <app_root>/<rel>             (app0: VPK fallback)
 *
 * .pak binary format ("NNPK" v1, little-endian):
 *   Header (24 bytes):
 *     char magic[4] = "NNPK"; uint32 version = 1; uint32 entry_count;
 *     uint32 reserved; uint64 table_offset;
 *   Entry (32 bytes each, sorted by hash64 for binary search / direct lookup):
 *     uint64 path_hash64; uint64 data_offset; uint32 data_size;
 *     uint32 path_offset; uint32 path_len; uint32 flags;
 */
#include "nn_runtime.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef __vita__
#include <psp2/io/fcntl.h>
#include <psp2/kernel/threadmgr.h>
#else
#include <pthread.h>
#endif

#define NN_PAK_MAGIC     0x4B504E4Eu /* "NNPK" */
#define NN_PAK_VERSION   1u
#define NN_MAX_PAKS      32
#define NN_PAK_FLAG_LZ4  1u          /* Entry payload = [u32 orig_size][LZ4 block stream] */
#define NN_PAK_BLK_SHIFT 16u         /* 64 KiB PFS-aligned read-ahead chunk (2x Vita 32 KiB PFS block) */
#define NN_PAK_BLK_SIZE  (1u << NN_PAK_BLK_SHIFT)
#define NN_PAK_BLK_SLOTS 4u          /* 256 KiB LRU read cache per disk-backed .pak */

typedef struct {
	uint64_t path_hash64;
	uint64_t data_offset;
	uint32_t data_size;
	uint32_t path_offset;
	uint32_t path_len;
	uint32_t flags;
} nn_pak_entry_t;

typedef struct {
	uint64_t blk_idx;
	uint32_t valid_len;
	uint32_t last_use;
	uint8_t *data;
} nn_pak_blk_t;

typedef struct {
	int used;
	char path[512];
#ifdef __vita__
	SceUID fd;
#else
	FILE *fp;
#endif
	uint64_t file_size;
	uint32_t count;
	nn_pak_entry_t *entries;
	int32_t *hash_tbl;   /* O(1) open-addressing index into entries[], -1 = empty */
	uint32_t hash_mask;
	char *strings;
	size_t strings_size;
	uint64_t *dir_hashes;
	uint32_t dir_count;
	uint8_t *mem_buf;    /* Optional RAM-resident data slab (e.g. core_code.pak -> 0 syscalls on boot/reload!) */
	size_t mem_size;
	nn_pak_blk_t blks[NN_PAK_BLK_SLOTS]; /* 256 KiB aligned read-ahead cache for small/medium pak reads */
	uint32_t blk_clock;
#ifdef __vita__
	SceKernelLwMutexWork io_mtx;
#else
	pthread_mutex_t io_mtx;
#endif
	int mtx_init;
} nn_pak_t;

static char g_app_root[256] = ".";
static char g_data_root[256] = "data";
static nn_pak_t g_paks[NN_MAX_PAKS];
static int g_pak_count = 0;
static int g_has_override = 0;

/* In-memory override/ FNV-1a hash set: avoids 1,000+ ux0: stat misses even when user mods exist! */
#define NN_OV_HASH_CAP 2048u
static uint64_t g_ov_hash[NN_OV_HASH_CAP];
static int g_ov_overflow = 0;
static int g_ov_count = 0;

static void ov_hash_clear(void)
{
	memset(g_ov_hash, 0, sizeof g_ov_hash);
	g_ov_overflow = 0;
	g_ov_count = 0;
}

static void ov_hash_add(uint64_t h)
{
	if (h == 0) h = 1;
	if (g_ov_count >= (int)(NN_OV_HASH_CAP * 3u / 4u)) { g_ov_overflow = 1; return; }
	uint32_t b = (uint32_t)h & (NN_OV_HASH_CAP - 1u);
	for (uint32_t p = 0; p < NN_OV_HASH_CAP; p++) {
		if (g_ov_hash[b] == h) return;
		if (g_ov_hash[b] == 0) { g_ov_hash[b] = h; g_ov_count++; return; }
		b = (b + 1u) & (NN_OV_HASH_CAP - 1u);
	}
	g_ov_overflow = 1;
}

static int ov_hash_may_exist(uint64_t h)
{
	if (!__atomic_load_n(&g_has_override, __ATOMIC_ACQUIRE)) return 0;
	if (g_ov_overflow) return 1;
	if (h == 0) h = 1;
	uint32_t b = (uint32_t)h & (NN_OV_HASH_CAP - 1u);
	for (uint32_t p = 0; p < NN_OV_HASH_CAP; p++) {
		if (g_ov_hash[b] == h) return 1;
		if (g_ov_hash[b] == 0) return 0;
		b = (b + 1u) & (NN_OV_HASH_CAP - 1u);
	}
	return 0;
}

static uint64_t fnv1a_64(const char *s, size_t n);

typedef struct {
	char prefix[384];
	int depth;
} ov_scan_ctx_t;

static int visit_override_entry(const char *name, int is_dir, void *opaque)
{
	ov_scan_ctx_t *sc = (ov_scan_ctx_t *)opaque;
	if (!name || !name[0] || name[0] == '.') return 0;
	char rel[512];
	int n = sc->prefix[0]
		? snprintf(rel, sizeof rel, "%s/%s", sc->prefix, name)
		: snprintf(rel, sizeof rel, "%s", name);
	if (n <= 0 || n >= (int)sizeof rel) return 0;
	ov_hash_add(fnv1a_64(rel, (size_t)n));
	__atomic_store_n(&g_has_override, 1, __ATOMIC_RELEASE);
	if (is_dir && sc->depth < 6 && !g_ov_overflow) {
		char full[768];
		if (snprintf(full, sizeof full, "%s/override/%s", g_data_root, rel) < (int)sizeof full) {
			ov_scan_ctx_t sub;
			if ((size_t)n < sizeof sub.prefix) {
				memcpy(sub.prefix, rel, (size_t)n + 1);
				sub.depth = sc->depth + 1;
				nn_visit_entries(full, visit_override_entry, &sub);
			}
		}
	}
	return 0;
}

static int is_writable_data_prefix(const char *norm)
{
	return !strncmp(norm, "saves/", 6) || !strncmp(norm, "bc/", 3) ||
	       !strncmp(norm, "extension/", 10) || !strncmp(norm, "override/", 9) ||
	       !strcmp(norm, "saves") || !strcmp(norm, "bc") ||
	       !strcmp(norm, "extension") || !strcmp(norm, "override");
}

static uint64_t fnv1a_64(const char *s, size_t n);

static int cmp_u64(const void *a, const void *b)
{
	uint64_t va = *(const uint64_t *)a, vb = *(const uint64_t *)b;
	return va < vb ? -1 : (va > vb ? 1 : 0);
}

static void pak_build_dir_index(nn_pak_t *pak)
{
	if (!pak || pak->count == 0 || !pak->strings) return;
	size_t cap = 64u, n = 0;
	uint64_t *hashes = (uint64_t *)malloc(cap * sizeof(uint64_t));
	if (!hashes) return;
	uint64_t last_pushed = 0;
	for (uint32_t i = 0; i < pak->count; i++) {
		const nn_pak_entry_t *e = &pak->entries[i];
		if ((size_t)e->path_offset + e->path_len > pak->strings_size) continue;
		const char *s = pak->strings + e->path_offset;
		uint64_t h = UINT64_C(14695981039346656037);
		for (uint32_t k = 0; k < e->path_len; k++) {
			if (s[k] == '/' && k > 0) {
				if (n == 0 || h != last_pushed) {
					if (n == cap) {
						size_t nc = cap * 2u;
						uint64_t *nh = (uint64_t *)realloc(hashes, nc * sizeof(uint64_t));
						if (!nh) { free(hashes); return; }
						hashes = nh;
						cap = nc;
					}
					hashes[n++] = h;
					last_pushed = h;
				}
			}
			h ^= (uint8_t)s[k];
			h *= UINT64_C(1099511628211);
		}
	}
	if (n == 0) { free(hashes); return; }
	qsort(hashes, n, sizeof(uint64_t), cmp_u64);
	size_t uniq = 0;
	for (size_t i = 0; i < n; i++) {
		if (uniq == 0 || hashes[i] != hashes[uniq - 1]) hashes[uniq++] = hashes[i];
	}
	uint64_t *shrunk = (uint64_t *)realloc(hashes, uniq * sizeof(uint64_t));
	pak->dir_hashes = shrunk ? shrunk : hashes;
	pak->dir_count = (uint32_t)uniq;
}

static uint64_t fnv1a_64(const char *s, size_t n)
{
	uint64_t h = UINT64_C(14695981039346656037);
	for (size_t i = 0; i < n; i++) {
		h ^= (uint8_t)s[i];
		h *= UINT64_C(1099511628211);
	}
	return h;
}

static void normalize_rel(const char *in, char *out, size_t cap)
{
	while (in[0] == '.' && in[1] == '/') in += 2;
	while (in[0] == '/') in++;
	size_t j = 0;
	for (size_t i = 0; in[i] && j + 1 < cap; i++) {
		char c = in[i] == '\\' ? '/' : in[i];
		if (c == '/' && j > 0 && out[j - 1] == '/') continue;
		out[j++] = c;
	}
	out[j] = '\0';
}

/* Fast bounds-checked standard LZ4 block decompressor (~400+ MB/s on Cortex-A9; zero external deps). */
static int nn_lz4_decompress(const uint8_t *src, size_t src_len, uint8_t *dst, size_t dst_len)
{
	const uint8_t *ip = src;
	const uint8_t *iend = src + src_len;
	uint8_t *op = dst;
	uint8_t *oend = dst + dst_len;
	while (ip < iend) {
		unsigned token = *ip++;
		size_t lit_len = token >> 4;
		if (lit_len == 15u) {
			unsigned s;
			do {
				if (ip >= iend) return -1;
				s = *ip++;
				lit_len += s;
			} while (s == 255u);
		}
		if (lit_len > (size_t)(iend - ip) || lit_len > (size_t)(oend - op)) return -1;
		if (lit_len > 0) {
			memcpy(op, ip, lit_len);
			ip += lit_len;
			op += lit_len;
		}
		if (ip >= iend) break;
		if ((size_t)(iend - ip) < 2u) return -1;
		size_t offset = (size_t)ip[0] | ((size_t)ip[1] << 8);
		ip += 2;
		if (offset == 0 || offset > (size_t)(op - dst)) return -1;
		size_t match_len = (token & 0x0fu) + 4u;
		if ((token & 0x0fu) == 15u) {
			unsigned s;
			do {
				if (ip >= iend) return -1;
				s = *ip++;
				match_len += s;
			} while (s == 255u);
		}
		if (match_len > (size_t)(oend - op)) return -1;
		const uint8_t *ref = op - offset;
		if (offset >= match_len) {
			memcpy(op, ref, match_len);
			op += match_len;
		} else {
			while (match_len--) *op++ = *ref++;
		}
	}
	return (op == oend) ? 0 : -1;
}

static int pak_pread_raw_locked(nn_pak_t *pak, uint64_t off, void *buf, size_t len)
{
	if (len == 0) return 0;
#ifdef __vita__
	uint8_t *p = (uint8_t *)buf;
	size_t got = 0;
	while (got < len) {
		int r = (int)sceIoPread(pak->fd, p + got, (unsigned int)(len - got), (SceOff)(off + got));
		if (r <= 0) return -1;
		got += (size_t)r;
	}
	return 0;
#else
	return (fseek(pak->fp, (long)off, SEEK_SET) == 0 && fread(buf, 1, len, pak->fp) == len) ? 0 : -1;
#endif
}

static int pak_pread(nn_pak_t *pak, uint64_t off, void *buf, size_t len)
{
	if (len == 0) return 0;
	if (pak->mem_buf && off <= (uint64_t)pak->mem_size && len <= pak->mem_size - (size_t)off) {
		memcpy(buf, pak->mem_buf + (size_t)off, len);
		return 0;
	}
#ifdef __vita__
	if (pak->mtx_init) sceKernelLockLwMutex(&pak->io_mtx, 1, NULL);
#else
	if (pak->mtx_init) pthread_mutex_lock(&pak->io_mtx);
#endif
	int rc = 0;
	/* Small/medium reads (<= 64 KiB: portraits, cards, SFX MP3s) ride the 256 KiB aligned read-ahead cache
	 * to coalesce Vita app0: PFS 32 KiB block decrypts; large reads stream directly without polluting cache. */
	if (pak->file_size > 0 && len <= NN_PAK_BLK_SIZE && off < pak->file_size) {
		uint8_t *dst = (uint8_t *)buf;
		uint64_t cur = off;
		size_t rem = len;
		while (rem > 0) {
			uint64_t bidx = cur >> NN_PAK_BLK_SHIFT;
			size_t boff = (size_t)(cur & (NN_PAK_BLK_SIZE - 1u));
			size_t take = NN_PAK_BLK_SIZE - boff;
			if (take > rem) take = rem;

			int hit = -1;
			for (uint32_t s = 0; s < NN_PAK_BLK_SLOTS; s++) {
				if (pak->blks[s].data && pak->blks[s].valid_len > 0 && pak->blks[s].blk_idx == bidx) {
					hit = (int)s;
					break;
				}
			}
			if (hit < 0) {
				int vic = 0;
				uint32_t oldest = 0xffffffffu;
				for (uint32_t s = 0; s < NN_PAK_BLK_SLOTS; s++) {
					if (!pak->blks[s].data) { vic = (int)s; break; }
					if (pak->blks[s].last_use < oldest) { oldest = pak->blks[s].last_use; vic = (int)s; }
				}
				if (!pak->blks[vic].data) {
					pak->blks[vic].data = (uint8_t *)malloc(NN_PAK_BLK_SIZE);
					if (!pak->blks[vic].data) {
						rc = pak_pread_raw_locked(pak, cur, dst, rem);
						break;
					}
				}
				uint64_t base_off = bidx << NN_PAK_BLK_SHIFT;
				size_t to_read = NN_PAK_BLK_SIZE;
				if (base_off + to_read > pak->file_size) {
					to_read = (base_off < pak->file_size) ? (size_t)(pak->file_size - base_off) : 0u;
				}
				if (to_read == 0 || pak_pread_raw_locked(pak, base_off, pak->blks[vic].data, to_read) < 0) {
					pak->blks[vic].valid_len = 0;
					rc = -1;
					break;
				}
				pak->blks[vic].blk_idx = bidx;
				pak->blks[vic].valid_len = (uint32_t)to_read;
				hit = vic;
			}
			if (boff + take > (size_t)pak->blks[hit].valid_len) { rc = -1; break; }
			pak->blks[hit].last_use = ++pak->blk_clock;
			memcpy(dst, pak->blks[hit].data + boff, take);
			dst += take;
			cur += take;
			rem -= take;
		}
	} else {
		rc = pak_pread_raw_locked(pak, off, buf, len);
	}
#ifdef __vita__
	if (pak->mtx_init) sceKernelUnlockLwMutex(&pak->io_mtx, 1);
#else
	if (pak->mtx_init) pthread_mutex_unlock(&pak->io_mtx);
#endif
	return rc;
}

static void pak_build_hash_index(nn_pak_t *pak)
{
	if (!pak || pak->count == 0 || !pak->entries) return;
	uint32_t cap = 64u;
	while (cap < pak->count * 2u && cap < (1u << 22)) cap <<= 1;
	int32_t *tbl = (int32_t *)malloc((size_t)cap * sizeof(int32_t));
	if (!tbl) return;
	for (uint32_t i = 0; i < cap; i++) tbl[i] = -1;
	uint32_t mask = cap - 1u;
	for (uint32_t i = 0; i < pak->count; i++) {
		uint32_t b = (uint32_t)pak->entries[i].path_hash64 & mask;
		while (tbl[b] >= 0) b = (b + 1u) & mask;
		tbl[b] = (int32_t)i;
	}
	pak->hash_tbl = tbl;
	pak->hash_mask = mask;
}

int nn_vfs_init(const char *app_root, const char *data_root)
{
	if (app_root && app_root[0]) snprintf(g_app_root, sizeof g_app_root, "%s", app_root);
	if (data_root && data_root[0]) snprintf(g_data_root, sizeof g_data_root, "%s", data_root);
	ov_hash_clear();
	__atomic_store_n(&g_has_override, 0, __ATOMIC_RELEASE);
	char ov[512];
	if (snprintf(ov, sizeof ov, "%s/override", g_data_root) < (int)sizeof ov) {
		ov_scan_ctx_t root;
		root.prefix[0] = '\0';
		root.depth = 0;
		nn_visit_entries(ov, visit_override_entry, &root);
	}
	return 0;
}

int nn_vfs_pak_count(void)
{
	return __atomic_load_n(&g_pak_count, __ATOMIC_ACQUIRE);
}

const char *nn_vfs_pak_path(int idx)
{
	int pc = __atomic_load_n(&g_pak_count, __ATOMIC_ACQUIRE);
	if (idx < 0 || idx >= pc || !g_paks[idx].used) return NULL;
	return g_paks[idx].path;
}

static int str_eq_ci(const char *a, const char *b)
{
	while (*a && *b) {
		char ca = *a++, cb = *b++;
		if (ca >= 'A' && ca <= 'Z') ca = (char)(ca + ('a' - 'A'));
		if (cb >= 'A' && cb <= 'Z') cb = (char)(cb + ('a' - 'A'));
		if (ca != cb) return 0;
	}
	return *a == '\0' && *b == '\0';
}

int nn_vfs_mount_pak(const char *pak_path)
{
	int pc = __atomic_load_n(&g_pak_count, __ATOMIC_RELAXED);
	if (!pak_path || pc >= NN_MAX_PAKS) return -1;
	const char *in_base = strrchr(pak_path, '/');
	in_base = in_base ? in_base + 1 : pak_path;
	for (int i = 0; i < pc; i++) {
		if (!g_paks[i].used) continue;
		if (str_eq_ci(g_paks[i].path, pak_path)) return 0;
		const char *eb = strrchr(g_paks[i].path, '/');
		eb = eb ? eb + 1 : g_paks[i].path;
		if (str_eq_ci(eb, in_base)) return 0;
	}
	nn_pak_t *pak = &g_paks[pc];
	memset(pak, 0, sizeof *pak);
	snprintf(pak->path, sizeof pak->path, "%s", pak_path);

#ifdef __vita__
	pak->fd = sceIoOpen(pak_path, SCE_O_RDONLY, 0);
	if (pak->fd < 0) return -1;
	SceOff file_len = sceIoLseek(pak->fd, 0, SCE_SEEK_END);
#else
	pak->fp = fopen(pak_path, "rb");
	if (!pak->fp) return -1;
	fseek(pak->fp, 0, SEEK_END);
	long file_len = ftell(pak->fp);
#endif
	if (file_len < 24) goto fail;
	pak->file_size = (uint64_t)file_len;

	uint8_t hdr[24];
	if (pak_pread(pak, 0, hdr, 24) < 0) goto fail;
	uint32_t magic = 0, version = 0, count = 0;
	uint64_t table_off = 0;
	memcpy(&magic, hdr + 0, 4);
	memcpy(&version, hdr + 4, 4);
	memcpy(&count, hdr + 8, 4);
	memcpy(&table_off, hdr + 16, 8);
	if (magic != NN_PAK_MAGIC || version != NN_PAK_VERSION) goto fail;
	if (table_off > (uint64_t)file_len) goto fail;
	uint64_t entries_bytes = (uint64_t)count * sizeof(nn_pak_entry_t);
	if (entries_bytes > (uint64_t)file_len - table_off) goto fail;

	if (count > 0) {
		pak->entries = (nn_pak_entry_t *)malloc((size_t)entries_bytes);
		if (!pak->entries) goto fail;
		if (pak_pread(pak, table_off, pak->entries, (size_t)entries_bytes) < 0) goto fail;
	}
	uint64_t str_off = table_off + entries_bytes;
	size_t str_sz = (size_t)((uint64_t)file_len - str_off);
	if (str_sz > 0) {
		pak->strings = (char *)malloc(str_sz + 1u);
		if (!pak->strings) goto fail;
		if (pak_pread(pak, str_off, pak->strings, str_sz) < 0) goto fail;
		pak->strings[str_sz] = '\0';
		pak->strings_size = str_sz;
	}
	pak->count = count;
	pak_build_hash_index(pak);
	pak_build_dir_index(pak);
	/* Pre-load core_code.pak sequentially into RAM once (kept warm across mode hot-reloads ->
	 * 0 sceIoPread syscalls when parsing 168-248 JS ES modules on cold boot & mode switches!). */
	if (strcmp(in_base, "core_code.pak") == 0 && table_off > 24 && table_off <= (28u * 1024u * 1024u)) {
		uint8_t *mb = (uint8_t *)malloc((size_t)table_off);
		if (mb) {
			if (pak_pread(pak, 0, mb, (size_t)table_off) == 0) {
				pak->mem_buf = mb;
				pak->mem_size = (size_t)table_off;
			} else {
				free(mb);
			}
		}
	}
#ifdef __vita__
	if (sceKernelCreateLwMutex(&pak->io_mtx, "nn_pak", 0, 0, NULL) >= 0) pak->mtx_init = 1;
#else
	if (pthread_mutex_init(&pak->io_mtx, NULL) == 0) pak->mtx_init = 1;
#endif
	pak->used = 1;
	__atomic_store_n(&g_pak_count, pc + 1, __ATOMIC_RELEASE);
	nn_log("vfs: mounted %s (%u entries, %u dirs%s)", pak_path, count, pak->dir_count,
	       pak->mem_buf ? ", RAM-cached" : "");
	return 0;

fail:
	for (uint32_t s = 0; s < NN_PAK_BLK_SLOTS; s++) free(pak->blks[s].data);
	free(pak->mem_buf);
	free(pak->hash_tbl);
	free(pak->entries);
	free(pak->strings);
	free(pak->dir_hashes);
#ifdef __vita__
	if (pak->fd >= 0) sceIoClose(pak->fd);
#else
	if (pak->fp) fclose(pak->fp);
#endif
	memset(pak, 0, sizeof *pak);
	return -1;
}

static const nn_pak_entry_t *pak_find(const nn_pak_t *pak, const char *norm, size_t nlen, uint64_t h)
{
	if (!pak->used || pak->count == 0) return NULL;
	if (pak->hash_tbl) {
		uint32_t mask = pak->hash_mask;
		uint32_t b = (uint32_t)h & mask;
		for (;;) {
			int32_t idx = pak->hash_tbl[b];
			if (idx < 0) return NULL;
			const nn_pak_entry_t *e = &pak->entries[idx];
			if (e->path_hash64 == h && e->path_len == nlen &&
			    (size_t)e->path_offset + e->path_len <= pak->strings_size &&
			    memcmp(pak->strings + e->path_offset, norm, nlen) == 0) {
				return e;
			}
			b = (b + 1u) & mask;
		}
	}
	uint32_t lo = 0, hi = pak->count;
	while (lo < hi) {
		uint32_t mid = lo + (hi - lo) / 2u;
		if (pak->entries[mid].path_hash64 < h) lo = mid + 1u;
		else hi = mid;
	}
	for (uint32_t i = lo; i < pak->count && pak->entries[i].path_hash64 == h; i++) {
		const nn_pak_entry_t *e = &pak->entries[i];
		if (e->path_len == nlen &&
		    (size_t)e->path_offset + e->path_len <= pak->strings_size &&
		    memcmp(pak->strings + e->path_offset, norm, nlen) == 0) {
			return e;
		}
	}
	return NULL;
}

/* Read-only asset roots packaged 100% inside mounted .pak archives on PS Vita:
 * if absent from override/ (when non-empty) and .pak, never waste ux0:/app0: syscalls! */
#ifdef __vita__
static int is_pak_only_prefix(const char *norm)
{
	return !strncmp(norm, "image/", 6) ||
	       !strncmp(norm, "audio/", 6) ||
	       !strncmp(norm, "character/", 10) ||
	       !strncmp(norm, "card/", 5) ||
	       !strncmp(norm, "mode/", 5) ||
	       !strncmp(norm, "noname/", 7) ||
	       !strncmp(norm, "assets/", 7) ||
	       !strncmp(norm, "theme/", 6) ||
	       !strncmp(norm, "game/", 5) ||
	       !strncmp(norm, "layout/", 7) ||
	       !strncmp(norm, "play/", 5);
}
#endif

void *nn_vfs_read(const char *rel_path, size_t *out_size, int nul_terminate)
{
	if (!rel_path || !rel_path[0]) return NULL;
	if (!strncmp(rel_path, "app0:", 5) || !strncmp(rel_path, "ux0:", 4) || rel_path[0] == '/') {
		return nul_terminate ? nn_read_file_nul(rel_path, out_size)
		                     : nn_read_file(rel_path, out_size);
	}

	char norm[512], full[768];
	normalize_rel(rel_path, norm, sizeof norm);
	size_t nlen = strlen(norm);
	uint64_t h = fnv1a_64(norm, nlen);

	/* 1. User override directory (O(1) RAM hash filter -> ZERO ux0: stat misses even when mods exist!) */
	if (ov_hash_may_exist(h) &&
	    snprintf(full, sizeof full, "%s/override/%s", g_data_root, norm) < (int)sizeof full) {
		void *d = nul_terminate ? nn_read_file_nul(full, out_size) : nn_read_file(full, out_size);
		if (d) return d;
	}

	/* 2. Writable user data directories (`saves/`, `bc/`, `extension/`) before .pak */
	int is_user_dir = is_writable_data_prefix(norm);
	if (is_user_dir && snprintf(full, sizeof full, "%s/%s", g_data_root, norm) < (int)sizeof full) {
		void *d = nul_terminate ? nn_read_file_nul(full, out_size) : nn_read_file(full, out_size);
		if (d) return d;
	}
	/* `saves/` and `bc/` are strictly user-data-only — NEVER fall back to .pak or app0:! */
	if (!strncmp(norm, "saves/", 6) || !strncmp(norm, "bc/", 3)) return NULL;

	/* 3. Mounted .pak archives (O(1) hash lookup, 256 KiB aligned read-ahead cache, optional fast LZ4) */
	int pc = __atomic_load_n(&g_pak_count, __ATOMIC_ACQUIRE);
	for (int i = pc - 1; i >= 0; i--) {
		const nn_pak_entry_t *e = pak_find(&g_paks[i], norm, nlen, h);
		if (!e) continue;
		size_t sz = (size_t)e->data_size;
		if (e->flags & NN_PAK_FLAG_LZ4) {
			if (sz < 4u) return NULL;
			uint8_t *comp = (uint8_t *)malloc(sz);
			if (!comp) return NULL;
			if (pak_pread(&g_paks[i], e->data_offset, comp, sz) < 0) {
				free(comp);
				return NULL;
			}
			uint32_t orig_sz = 0;
			memcpy(&orig_sz, comp, 4);
			if (orig_sz > (64u * 1024u * 1024u)) { free(comp); return NULL; }
			uint8_t *out = (uint8_t *)malloc((size_t)orig_sz + (nul_terminate ? 1u : (orig_sz == 0 ? 1u : 0u)));
			if (!out) { free(comp); return NULL; }
			int drc = nn_lz4_decompress(comp + 4u, sz - 4u, out, (size_t)orig_sz);
			free(comp);
			if (drc < 0) { free(out); return NULL; }
			if (nul_terminate) out[orig_sz] = 0;
			if (out_size) *out_size = (size_t)orig_sz;
			return out;
		}
		uint8_t *buf = (uint8_t *)malloc(sz + (nul_terminate ? 1u : (sz == 0 ? 1u : 0u)));
		if (!buf) return NULL;
		if (pak_pread(&g_paks[i], e->data_offset, buf, sz) < 0) {
			free(buf);
			return NULL;
		}
		if (nul_terminate) buf[sz] = 0;
		if (out_size) *out_size = sz;
		return buf;
	}

	/* 4. Loose data_root fallback (non-writable prefixes not present in .pak) */
#ifdef __vita__
	if (is_pak_only_prefix(norm)) return NULL;
	if (!is_user_dir && strncmp(norm, "js/", 3) != 0 && strncmp(norm, "sce_sys/", 8) != 0 &&
	    snprintf(full, sizeof full, "%s/%s", g_data_root, norm) < (int)sizeof full) {
		void *d = nul_terminate ? nn_read_file_nul(full, out_size) : nn_read_file(full, out_size);
		if (d) return d;
	}
#else
	if (!is_user_dir && snprintf(full, sizeof full, "%s/%s", g_data_root, norm) < (int)sizeof full) {
		void *d = nul_terminate ? nn_read_file_nul(full, out_size) : nn_read_file(full, out_size);
		if (d) return d;
	}
#endif

	/* 5. App bundle fallback (app0: on Vita or local project root on desktop) */
	if (snprintf(full, sizeof full, "%s/%s", g_app_root, norm) < (int)sizeof full) {
		return nul_terminate ? nn_read_file_nul(full, out_size) : nn_read_file(full, out_size);
	}
	return NULL;
}

static int pak_has_dir(const nn_pak_t *pak, uint64_t h, size_t nlen)
{
	if (!pak->used || pak->count == 0) return 0;
	if (nlen == 0) return 1;
	if (!pak->dir_hashes || pak->dir_count == 0) return 0;
	uint32_t lo = 0, hi = pak->dir_count;
	while (lo < hi) {
		uint32_t mid = lo + (hi - lo) / 2u;
		if (pak->dir_hashes[mid] < h) lo = mid + 1u;
		else hi = mid;
	}
	return lo < pak->dir_count && pak->dir_hashes[lo] == h;
}

int nn_vfs_stat(const char *rel_path)
{
	if (!rel_path || !rel_path[0]) return 0;
	if (!strncmp(rel_path, "app0:", 5) || !strncmp(rel_path, "ux0:", 4) || rel_path[0] == '/') {
		return nn_path_stat(rel_path);
	}
	char norm[512], full[768];
	normalize_rel(rel_path, norm, sizeof norm);
	size_t nlen = strlen(norm);
	while (nlen > 0 && norm[nlen - 1] == '/') norm[--nlen] = '\0';
	if (nlen == 0 || (nlen == 1 && norm[0] == '.')) return 2;

	int st = 0;
	uint64_t h = fnv1a_64(norm, nlen);
	if (ov_hash_may_exist(h) &&
	    snprintf(full, sizeof full, "%s/override/%s", g_data_root, norm) < (int)sizeof full) {
		st = nn_path_stat(full);
		if (st) return st;
	}
	int is_user_dir = is_writable_data_prefix(norm);
	if (is_user_dir && snprintf(full, sizeof full, "%s/%s", g_data_root, norm) < (int)sizeof full) {
		st = nn_path_stat(full);
		if (st) return st;
	}
	if (!strncmp(norm, "saves/", 6) || !strncmp(norm, "bc/", 3)) return 0;
	int pc = __atomic_load_n(&g_pak_count, __ATOMIC_ACQUIRE);
	for (int i = pc - 1; i >= 0; i--) {
		if (pak_find(&g_paks[i], norm, nlen, h)) return 1;
		if (pak_has_dir(&g_paks[i], h, nlen)) return 2;
	}
#ifdef __vita__
	if (is_pak_only_prefix(norm)) return 0;
	if (!is_user_dir && strncmp(norm, "js/", 3) != 0 && strncmp(norm, "sce_sys/", 8) != 0 &&
	    snprintf(full, sizeof full, "%s/%s", g_data_root, norm) < (int)sizeof full) {
		st = nn_path_stat(full);
		if (st) return st;
	}
#else
	if (!is_user_dir && snprintf(full, sizeof full, "%s/%s", g_data_root, norm) < (int)sizeof full) {
		st = nn_path_stat(full);
		if (st) return st;
	}
#endif
	if (snprintf(full, sizeof full, "%s/%s", g_app_root, norm) < (int)sizeof full) {
		st = nn_path_stat(full);
		if (st) return st;
	}
	return 0;
}

int nn_vfs_exists(const char *rel_path)
{
	return nn_vfs_stat(rel_path) != 0;
}

int nn_vfs_write(const char *rel_path, const void *data, size_t size)
{
	if (!rel_path || !rel_path[0]) return -1;
	char norm[512], full[768];
	normalize_rel(rel_path, norm, sizeof norm);
	if (!norm[0] || strstr(norm, "..")) return -1;
#ifdef __vita__
	if (is_pak_only_prefix(norm)) {
		if (snprintf(full, sizeof full, "%s/override/%s", g_data_root, norm) >= (int)sizeof full) return -1;
		int wrc = nn_write_file(full, data, size);
		if (wrc == 0) {
			ov_hash_add(fnv1a_64(norm, strlen(norm)));
			__atomic_store_n(&g_has_override, 1, __ATOMIC_RELEASE);
		}
		return wrc;
	}
#endif
	if (snprintf(full, sizeof full, "%s/%s", g_data_root, norm) >= (int)sizeof full) return -1;
	int wrc = nn_write_file(full, data, size);
	if (wrc == 0 && !strncmp(norm, "override/", 9)) {
		const char *sub = norm + 9;
		ov_hash_add(fnv1a_64(sub, strlen(sub)));
		__atomic_store_n(&g_has_override, 1, __ATOMIC_RELEASE);
	}
	return wrc;
}

int nn_vfs_mkdir(const char *rel_path)
{
	if (!rel_path || !rel_path[0]) return -1;
	char norm[512], full[768];
	normalize_rel(rel_path, norm, sizeof norm);
	if (!norm[0] || strstr(norm, "..")) return -1;
	if (snprintf(full, sizeof full, "%s/%s", g_data_root, norm) >= (int)sizeof full) return -1;
	return nn_mkdir_p(full);
}

int nn_vfs_remove(const char *rel_path)
{
	if (!rel_path || !rel_path[0]) return -1;
	char norm[512], full[768];
	normalize_rel(rel_path, norm, sizeof norm);
	if (!norm[0] || strstr(norm, "..")) return -1;
	if (snprintf(full, sizeof full, "%s/%s", g_data_root, norm) >= (int)sizeof full) return -1;
	return nn_remove_path(full);
}

typedef struct {
	char **names;
	int *is_dirs;
	size_t count, cap;
} vfs_list_acc_t;

static int vfs_list_add(const char *name, int is_dir, void *opaque)
{
	vfs_list_acc_t *a = (vfs_list_acc_t *)opaque;
	if (!name || !name[0]) return 0;
	for (size_t i = 0; i < a->count; i++) {
		if (strcmp(a->names[i], name) == 0) {
			if (is_dir) a->is_dirs[i] = 1;
			return 0;
		}
	}
	if (a->count == a->cap) {
		size_t nc = a->cap ? a->cap * 2u : 32u;
		char **nn = (char **)realloc(a->names, nc * sizeof(char *));
		if (nn) a->names = nn;
		int *nd = (int *)realloc(a->is_dirs, nc * sizeof(int));
		if (nd) a->is_dirs = nd;
		if (!nn || !nd) return -1;
		a->cap = nc;
	}
	size_t len = strlen(name);
	char *dup = (char *)malloc(len + 1u);
	if (!dup) return -1;
	memcpy(dup, name, len + 1u);
	a->names[a->count] = dup;
	a->is_dirs[a->count] = is_dir ? 1 : 0;
	a->count++;
	return 0;
}

int nn_vfs_list(const char *rel_dir, nn_dir_visitor visitor, void *opaque)
{
	if (!visitor) return -1;
	char norm[512], full[768];
	normalize_rel(rel_dir ? rel_dir : "", norm, sizeof norm);
	size_t nlen = strlen(norm);
	while (nlen > 0 && norm[nlen - 1] == '/') norm[--nlen] = '\0';
	if (nlen == 1 && norm[0] == '.') { norm[0] = '\0'; nlen = 0; }

	vfs_list_acc_t acc;
	memset(&acc, 0, sizeof acc);

	if (nlen > 0) {
		uint64_t dh = fnv1a_64(norm, nlen);
		if (ov_hash_may_exist(dh) &&
		    snprintf(full, sizeof full, "%s/override/%s", g_data_root, norm) < (int)sizeof full)
			nn_visit_entries(full, vfs_list_add, &acc);
#ifdef __vita__
		if (!is_pak_only_prefix(norm)) {
			if (snprintf(full, sizeof full, "%s/%s", g_data_root, norm) < (int)sizeof full)
				nn_visit_entries(full, vfs_list_add, &acc);
			if (strncmp(norm, "saves/", 6) != 0 && strcmp(norm, "saves") != 0 &&
			    strncmp(norm, "bc/", 3) != 0 && strcmp(norm, "bc") != 0 &&
			    snprintf(full, sizeof full, "%s/%s", g_app_root, norm) < (int)sizeof full)
				nn_visit_entries(full, vfs_list_add, &acc);
		}
#else
		if (snprintf(full, sizeof full, "%s/%s", g_data_root, norm) < (int)sizeof full)
			nn_visit_entries(full, vfs_list_add, &acc);
		if (snprintf(full, sizeof full, "%s/%s", g_app_root, norm) < (int)sizeof full)
			nn_visit_entries(full, vfs_list_add, &acc);
#endif
	} else {
		if (snprintf(full, sizeof full, "%s/override", g_data_root) < (int)sizeof full)
			nn_visit_entries(full, vfs_list_add, &acc);
		nn_visit_entries(g_data_root, vfs_list_add, &acc);
		nn_visit_entries(g_app_root, vfs_list_add, &acc);
	}

	uint64_t dh_list = nlen > 0 ? fnv1a_64(norm, nlen) : 0;
	int pc = __atomic_load_n(&g_pak_count, __ATOMIC_ACQUIRE);
	for (int p = 0; p < pc; p++) {
		const nn_pak_t *pak = &g_paks[p];
		if (!pak->used) continue;
		/* O(log D) directory pre-filter skips unrelated paks (e.g. audio.pak 9,941 entries!) instantly */
		if (nlen > 0 && !pak_has_dir(pak, dh_list, nlen)) continue;
		for (uint32_t i = 0; i < pak->count; i++) {
			const nn_pak_entry_t *e = &pak->entries[i];
			if ((size_t)e->path_offset + e->path_len > pak->strings_size) continue;
			const char *s = pak->strings + e->path_offset;
			size_t slen = e->path_len;
			const char *sub = s;
			size_t sublen = slen;
			if (nlen > 0) {
				if (slen <= nlen + 1u || memcmp(s, norm, nlen) != 0 || s[nlen] != '/') continue;
				sub = s + nlen + 1u;
				sublen = slen - nlen - 1u;
			}
			const char *slash = (const char *)memchr(sub, '/', sublen);
			char child[256];
			size_t clen = slash ? (size_t)(slash - sub) : sublen;
			if (clen == 0 || clen >= sizeof child) continue;
			memcpy(child, sub, clen);
			child[clen] = '\0';
			vfs_list_add(child, slash != NULL, &acc);
		}
	}

	int res = 0;
	for (size_t i = 0; i < acc.count; i++) {
		if (res == 0) res = visitor(acc.names[i], acc.is_dirs[i], opaque);
		free(acc.names[i]);
	}
	free(acc.names);
	free(acc.is_dirs);
	return res;
}

void nn_vfs_shutdown(void)
{
	int pc = __atomic_load_n(&g_pak_count, __ATOMIC_ACQUIRE);
	__atomic_store_n(&g_pak_count, 0, __ATOMIC_RELEASE);
	for (int i = 0; i < pc; i++) {
		if (!g_paks[i].used) continue;
		for (uint32_t s = 0; s < NN_PAK_BLK_SLOTS; s++) free(g_paks[i].blks[s].data);
		free(g_paks[i].mem_buf);
		free(g_paks[i].hash_tbl);
		free(g_paks[i].entries);
		free(g_paks[i].strings);
		free(g_paks[i].dir_hashes);
		if (g_paks[i].mtx_init) {
#ifdef __vita__
			sceKernelDeleteLwMutex(&g_paks[i].io_mtx);
#else
			pthread_mutex_destroy(&g_paks[i].io_mtx);
#endif
		}
#ifdef __vita__
		if (g_paks[i].fd >= 0) sceIoClose(g_paks[i].fd);
#else
		if (g_paks[i].fp) fclose(g_paks[i].fp);
#endif
		memset(&g_paks[i], 0, sizeof g_paks[i]);
	}
}
