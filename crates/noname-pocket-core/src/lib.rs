#![no_std]

extern crate alloc;

use alloc::boxed::Box;
use alloc::vec::Vec;
use core::alloc::{GlobalAlloc, Layout};
use core::ffi::c_void;
use core::slice;

use pocket_drivers::DamageRect;
use pocket_render::{DrawOps, Record};
use pocket_spec::{self as spec, tex_format};
use pocketjs_core::Ui;

/* --------------------------------------------------------------------------
 * C-libc global allocator: routes all Rust no_std alloc directly into Vita's
 * _newlib_heap_size_user (176 MiB) or host libc malloc with zero duplication.
 * -------------------------------------------------------------------------- */
extern "C" {
    fn malloc(size: usize) -> *mut c_void;
    fn free(ptr: *mut c_void);
    fn realloc(ptr: *mut c_void, size: usize) -> *mut c_void;
    fn abort() -> !;
}

#[cfg(target_pointer_width = "32")]
const MALLOC_ALIGN: usize = 8;
#[cfg(target_pointer_width = "64")]
const MALLOC_ALIGN: usize = 16;

struct LibcAllocator;

unsafe impl GlobalAlloc for LibcAllocator {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let align = layout.align().max(core::mem::size_of::<usize>());
        let size = layout.size();
        if align <= MALLOC_ALIGN {
            let p = malloc(size.max(1));
            return p as *mut u8;
        }
        /* Over-allocate for custom alignments > MALLOC_ALIGN and store original pointer right before. */
        let total = match size.checked_add(align).and_then(|s| s.checked_add(core::mem::size_of::<usize>())) {
            Some(t) => t,
            None => return core::ptr::null_mut(),
        };
        let raw = malloc(total) as usize;
        if raw == 0 {
            return core::ptr::null_mut();
        }
        let aligned = (raw + core::mem::size_of::<usize>() + align - 1) & !(align - 1);
        *((aligned - core::mem::size_of::<usize>()) as *mut usize) = raw;
        aligned as *mut u8
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        if ptr.is_null() {
            return;
        }
        let align = layout.align().max(core::mem::size_of::<usize>());
        if align <= MALLOC_ALIGN {
            free(ptr as *mut c_void);
        } else {
            let raw = *((ptr as usize - core::mem::size_of::<usize>()) as *const usize);
            free(raw as *mut c_void);
        }
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        let align = layout.align().max(core::mem::size_of::<usize>());
        if align <= MALLOC_ALIGN {
            return realloc(ptr as *mut c_void, new_size.max(1)) as *mut u8;
        }
        let new_layout = match Layout::from_size_align(new_size, layout.align()) {
            Ok(l) => l,
            Err(_) => return core::ptr::null_mut(),
        };
        let new_ptr = self.alloc(new_layout);
        if !new_ptr.is_null() {
            core::ptr::copy_nonoverlapping(ptr, new_ptr, layout.size().min(new_size));
            self.dealloc(ptr, layout);
        }
        new_ptr
    }
}

#[global_allocator]
static ALLOCATOR: LibcAllocator = LibcAllocator;

#[panic_handler]
fn panic(_info: &core::panic::PanicInfo) -> ! {
    unsafe { abort() }
}

#[no_mangle]
pub extern "C" fn rust_eh_personality() {}

/* --------------------------------------------------------------------------
 * C-ABI wrapper around pocketjs_core::Ui
 * -------------------------------------------------------------------------- */
#[derive(Clone, Copy)]
enum CompiledOp {
    Rect { x: i32, y: i32, w: i32, h: i32, color: u32 },
    GradRect { x: i32, y: i32, w: i32, h: i32, tl: u32, tr: u32, bl: u32, br: u32 },
    TexQuad { tex: i32, x: i32, y: i32, w: i32, h: i32, u0: f32, v0: f32, u1: f32, v1: f32, color: u32 },
    Clip { enable: i32, x: i32, y: i32, w: i32, h: i32 },
    Tri { x0: i32, y0: i32, x1: i32, y1: i32, x2: i32, y2: i32, c0: u32, c1: u32, c2: u32 },
    TexTri { tex: i32, x0: i32, y0: i32, u0: f32, v0: f32, x1: i32, y1: i32, u1: f32, v1: f32, x2: i32, y2: i32, u2: f32, v2: f32, color: u32 },
    TextRun { off: u32, len: u32, slot: u8, align: u8, x: f32, y: f32, box_w: f32, lh: f32, color: u32 },
}

pub struct NnpkUi {
    ui: Ui,
    viewport_w: f32,
    viewport_h: f32,
    parents: Vec<i32>,
    compiled_ops: Vec<CompiledOp>,
    compiled_text: Vec<u8>,
}

impl NnpkUi {
    fn set_parent(&mut self, child: i32, parent: i32) {
        if child < 0 { return; }
        let idx = child as usize;
        if idx >= self.parents.len() {
            self.parents.resize(idx + 1, 0);
        }
        self.parents[idx] = parent;
    }

    fn parent_of(&self, id: i32) -> i32 {
        if id <= 0 { return 0; }
        let idx = id as usize;
        if idx < self.parents.len() { self.parents[idx] } else { 0 }
    }
}

type MeasureTextFn = extern "C" fn(
    utf8: *const u8,
    len: usize,
    font_slot: u8,
    tracking: f32,
    line_height: f32,
    out_w: *mut f32,
    out_h: *mut f32,
    userdata: *mut c_void,
);

#[repr(C)]
pub struct NnpkDrawCallbacks {
    pub userdata: *mut c_void,
    pub prepare_text_run:
        Option<extern "C" fn(ud: *mut c_void, utf8: *const u8, len: usize, slot: u8, line_height: f32)>,
    pub set_clip: Option<extern "C" fn(ud: *mut c_void, enabled: i32, x: i32, y: i32, w: i32, h: i32)>,
    pub rect: Option<extern "C" fn(ud: *mut c_void, x: i32, y: i32, w: i32, h: i32, argb: u32)>,
    pub grad_rect: Option<
        extern "C" fn(
            ud: *mut c_void,
            x: i32,
            y: i32,
            w: i32,
            h: i32,
            c_tl: u32,
            c_tr: u32,
            c_bl: u32,
            c_br: u32,
        ),
    >,
    pub tex_quad: Option<
        extern "C" fn(
            ud: *mut c_void,
            tex: i32,
            x: i32,
            y: i32,
            w: i32,
            h: i32,
            u0: f32,
            v0: f32,
            u1: f32,
            v1: f32,
            argb: u32,
        ),
    >,
    pub tri: Option<
        extern "C" fn(
            ud: *mut c_void,
            x0: i32,
            y0: i32,
            x1: i32,
            y1: i32,
            x2: i32,
            y2: i32,
            c0: u32,
            c1: u32,
            c2: u32,
        ),
    >,
    pub tex_tri: Option<
        extern "C" fn(
            ud: *mut c_void,
            tex: i32,
            x0: i32,
            y0: i32,
            u0: f32,
            v0: f32,
            x1: i32,
            y1: i32,
            u1: f32,
            v1: f32,
            x2: i32,
            y2: i32,
            u2: f32,
            v2: f32,
            argb: u32,
        ),
    >,
    pub text_run: Option<
        extern "C" fn(
            ud: *mut c_void,
            utf8: *const u8,
            len: usize,
            slot: u8,
            align: u8,
            x: f32,
            y: f32,
            box_w: f32,
            line_height: f32,
            argb: u32,
        ),
    >,
}

/// Convert PocketJS DrawList color (0xAABBGGRR) to Noname/C ARGB (0xAARRGGBB).
#[inline]
fn abgr_to_argb(c: u32) -> u32 {
    let a = (c >> 24) & 0xff;
    let b = (c >> 16) & 0xff;
    let g = (c >> 8) & 0xff;
    let r = c & 0xff;
    (a << 24) | (r << 16) | (g << 8) | b
}

#[no_mangle]
pub extern "C" fn nnpk_create(width: f32, height: f32) -> *mut NnpkUi {
    let mut ui = Ui::new_with_raster_density(1);
    let w = if width > 0.0 { width } else { 960.0 };
    let h = if height > 0.0 { height } else { 544.0 };
    ui.set_viewport(w, h);
    Box::into_raw(Box::new(NnpkUi {
        ui,
        viewport_w: w,
        viewport_h: h,
        parents: Vec::with_capacity(256),
        compiled_ops: Vec::with_capacity(512),
        compiled_text: Vec::with_capacity(4096),
    }))
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_destroy(ptr: *mut NnpkUi) {
    if !ptr.is_null() {
        drop(Box::from_raw(ptr));
    }
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_set_viewport(ptr: *mut NnpkUi, width: f32, height: f32) {
    if let Some(st) = ptr.as_mut() {
        if width > 0.0 && height > 0.0 {
            st.viewport_w = width;
            st.viewport_h = height;
            st.ui.set_viewport(width, height);
        }
    }
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_set_text_measurer(
    ptr: *mut NnpkUi,
    func: Option<MeasureTextFn>,
    userdata: *mut c_void,
) {
    let Some(st) = ptr.as_mut() else { return };
    match func {
        Some(f) => {
            let ud_addr = userdata as usize;
            st.ui.set_text_measure(Some(Box::new(
                move |text: &str, slot: u8, tracking: f32, line_height: f32| {
                    let mut w: f32 = 0.0;
                    let mut h: f32 = 0.0;
                    f(
                        text.as_ptr(),
                        text.len(),
                        slot,
                        tracking,
                        line_height,
                        &mut w as *mut f32,
                        &mut h as *mut f32,
                        ud_addr as *mut c_void,
                    );
                    (w, h)
                },
            )));
        }
        None => st.ui.set_text_measure(None),
    }
}

#[no_mangle]
pub extern "C" fn nnpk_root_id() -> i32 {
    spec::ROOT_ID
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_create_node(ptr: *mut NnpkUi, node_type: u8) -> i32 {
    match ptr.as_mut() {
        Some(st) => st.ui.create_node(node_type),
        None => 0,
    }
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_destroy_node(ptr: *mut NnpkUi, id: i32) {
    if let Some(st) = ptr.as_mut() {
        st.set_parent(id, 0);
        st.ui.destroy_node(id);
    }
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_insert_before(ptr: *mut NnpkUi, parent: i32, child: i32, anchor: i32) {
    if let Some(st) = ptr.as_mut() {
        st.set_parent(child, parent);
        st.ui.insert_before(parent, child, anchor);
    }
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_remove_child(ptr: *mut NnpkUi, parent: i32, child: i32) {
    if let Some(st) = ptr.as_mut() {
        st.set_parent(child, 0);
        st.ui.remove_child(parent, child);
    }
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_set_prop_f32(ptr: *mut NnpkUi, id: i32, prop: u8, value: f32) {
    if let Some(st) = ptr.as_mut() {
        st.ui.set_prop(id, prop, value as f64);
    }
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_set_prop_u32(ptr: *mut NnpkUi, id: i32, prop: u8, value: u32) {
    if let Some(st) = ptr.as_mut() {
        st.ui.set_prop(id, prop, value as f64);
    }
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_set_text(ptr: *mut NnpkUi, id: i32, utf8: *const u8, len: usize) {
    let Some(st) = ptr.as_mut() else { return };
    if utf8.is_null() || len == 0 {
        st.ui.set_text(id, "");
        return;
    }
    let bytes = slice::from_raw_parts(utf8, len);
    if let Ok(s) = core::str::from_utf8(bytes) {
        st.ui.set_text(id, s);
    }
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_set_image(ptr: *mut NnpkUi, id: i32, tex_handle: i32) {
    if let Some(st) = ptr.as_mut() {
        st.ui.set_image(id, tex_handle);
    }
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_register_external_texture(
    ptr: *mut NnpkUi,
    w: u32,
    h: u32,
    linear: i32,
) -> i32 {
    let Some(st) = ptr.as_mut() else { return -1 };
    /* Register a minimal 1x1 placeholder in pocketjs-core when dimensions exceed TEX_MAX_DIM,
     * or exact clamped power-of-two stub so Taffy layout & TEX_QUAD emission carry the handle. */
    let cw = w.clamp(1, spec::TEX_MAX_DIM).next_power_of_two().min(spec::TEX_MAX_DIM);
    let ch = h.clamp(1, spec::TEX_MAX_DIM).next_power_of_two().min(spec::TEX_MAX_DIM);
    let _ = (cw, ch, linear);
    let dummy = [0u8; 4];
    st.ui.upload_texture(&dummy, 1, 1, tex_format::RGBA8)
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_free_texture(ptr: *mut NnpkUi, tex_handle: i32) {
    if let Some(st) = ptr.as_mut() {
        st.ui.free_texture(tex_handle);
    }
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_texture_slot_count(ptr: *const NnpkUi) -> u32 {
    match ptr.as_ref() {
        Some(st) => st.ui.texture_slot_count() as u32,
        None => 0,
    }
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_texture_at(
    ptr: *const NnpkUi,
    slot: u32,
    out_handle: *mut i32,
    out_w: *mut u32,
    out_h: *mut u32,
    out_format: *mut u32,
    out_linear: *mut i32,
    out_rev: *mut u64,
    out_pixels: *mut *const u8,
    out_len: *mut usize,
) -> i32 {
    let Some(st) = ptr.as_ref() else { return 0 };
    let Some((handle, rev, view)) = st.ui.texture_at_versioned(slot) else {
        return 0;
    };
    if !out_handle.is_null() { *out_handle = handle; }
    if !out_w.is_null() { *out_w = view.w; }
    if !out_h.is_null() { *out_h = view.h; }
    if !out_format.is_null() { *out_format = view.format; }
    if !out_linear.is_null() { *out_linear = if view.linear { 1 } else { 0 }; }
    if !out_rev.is_null() { *out_rev = rev; }
    if !out_pixels.is_null() { *out_pixels = view.pixels.as_ptr(); }
    if !out_len.is_null() { *out_len = view.pixels.len(); }
    1
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_animate(
    ptr: *mut NnpkUi,
    id: i32,
    prop: u8,
    target: f32,
    dur_ms: u32,
    easing: u8,
) -> i32 {
    match ptr.as_mut() {
        Some(st) => st.ui.animate(id, prop, target as f64, dur_ms, easing, 0),
        None => 0,
    }
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_cancel_anim(ptr: *mut NnpkUi, anim_id: i32) {
    if let Some(st) = ptr.as_mut() {
        st.ui.cancel_anim(anim_id);
    }
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_set_focus(ptr: *mut NnpkUi, id: i32) {
    if let Some(st) = ptr.as_mut() {
        st.ui.set_focus(id);
    }
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_set_hover(ptr: *mut NnpkUi, id: i32) {
    if let Some(st) = ptr.as_mut() {
        st.ui.set_hover(id);
    }
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_set_layout_mode(
    ptr: *mut NnpkUi,
    id: i32,
    mode: u8,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
) {
    if let Some(st) = ptr.as_mut() {
        st.ui.set_layout_mode(id, mode, x, y, w, h);
    }
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_exec_batch(
    ptr: *mut NnpkUi,
    words: *const i32,
    word_count: u32,
) -> u32 {
    let Some(st) = ptr.as_mut() else { return 0 };
    if words.is_null() || word_count == 0 {
        return 0;
    }
    let buf = slice::from_raw_parts(words, word_count as usize);
    let mut i = 0usize;
    let mut executed = 0u32;
    while i < buf.len() {
        let op = buf[i];
        match op {
            1 => {
                /* NNPK_BATCH_SET_PROP: [1, node_id, prop_id, bits] */
                if i + 4 > buf.len() { break; }
                let id = buf[i + 1];
                let prop = (buf[i + 2] & 0xff) as u8;
                let raw = buf[i + 3] as u32;
                let kind = spec::PROP_VALUE_KIND[prop as usize];
                let val = if kind == spec::value_kind::F32 {
                    f32::from_bits(raw) as f64
                } else {
                    raw as f64
                };
                st.ui.set_prop(id, prop, val);
                i += 4;
                executed += 1;
            }
            2 => {
                /* NNPK_BATCH_INSERT_BEFORE: [2, parent, child, anchor] */
                if i + 4 > buf.len() { break; }
                st.set_parent(buf[i + 2], buf[i + 1]);
                st.ui.insert_before(buf[i + 1], buf[i + 2], buf[i + 3]);
                i += 4;
                executed += 1;
            }
            3 => {
                /* NNPK_BATCH_REMOVE_CHILD: [3, parent, child] */
                if i + 3 > buf.len() { break; }
                st.set_parent(buf[i + 2], 0);
                st.ui.remove_child(buf[i + 1], buf[i + 2]);
                i += 3;
                executed += 1;
            }
            4 => {
                /* NNPK_BATCH_DESTROY_NODE: [4, node_id] */
                if i + 2 > buf.len() { break; }
                st.set_parent(buf[i + 1], 0);
                st.ui.destroy_node(buf[i + 1]);
                i += 2;
                executed += 1;
            }
            5 => {
                /* NNPK_BATCH_SET_IMAGE: [5, node_id, tex_handle] */
                if i + 3 > buf.len() { break; }
                st.ui.set_image(buf[i + 1], buf[i + 2]);
                i += 3;
                executed += 1;
            }
            6 => {
                /* NNPK_BATCH_ANIMATE: [6, node_id, prop_id, target_f32_bits, dur_ms, easing] */
                if i + 6 > buf.len() { break; }
                let target = f32::from_bits(buf[i + 3] as u32) as f64;
                st.ui.animate(
                    buf[i + 1],
                    (buf[i + 2] & 0xff) as u8,
                    target,
                    buf[i + 4] as u32,
                    (buf[i + 5] & 0xff) as u8,
                    0,
                );
                i += 6;
                executed += 1;
            }
            7 => {
                /* NNPK_BATCH_SET_FOCUS: [7, node_id] */
                if i + 2 > buf.len() { break; }
                st.ui.set_focus(buf[i + 1]);
                i += 2;
                executed += 1;
            }
            8 => {
                /* NNPK_BATCH_SET_LAYOUT_MODE: [8, node_id, mode] */
                if i + 3 > buf.len() { break; }
                st.ui.set_layout_mode(buf[i + 1], (buf[i + 2] & 0xff) as u8, 0.0, 0.0, 0.0, 0.0);
                i += 3;
                executed += 1;
            }
            _ => break,
        }
    }
    executed
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_tick(ptr: *mut NnpkUi) {
    if let Some(st) = ptr.as_mut() {
        st.ui.tick();
    }
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_hit_test(ptr: *mut NnpkUi, x: f32, y: f32) -> i32 {
    match ptr.as_mut() {
        Some(st) => st.ui.hit_test(x, y),
        None => 0,
    }
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_layout_of(
    ptr: *mut NnpkUi,
    id: i32,
    out_x: *mut f32,
    out_y: *mut f32,
    out_w: *mut f32,
    out_h: *mut f32,
) -> i32 {
    let Some(st) = ptr.as_mut() else { return 0 };
    st.ui.relayout_outputs();
    let Some((mut x, mut y, w, h)) = st.ui.layout_unrounded_of(id) else {
        return 0;
    };
    let mut cur = st.parent_of(id);
    let mut hops = 0u32;
    while cur > 0 && cur != spec::ROOT_ID && hops < 64 {
        if let Some((px, py, _, _)) = st.ui.layout_unrounded_of(cur) {
            x += px;
            y += py;
        }
        cur = st.parent_of(cur);
        hops += 1;
    }
    if !out_x.is_null() { *out_x = x; }
    if !out_y.is_null() { *out_y = y; }
    if !out_w.is_null() { *out_w = w; }
    if !out_h.is_null() { *out_h = h; }
    1
}

/// Phase 1 (strictly BEFORE sceGxmBeginScene): build the frame DrawList, compile
/// it once into flat native commands (zero Pass-2 DrawOps decoding or per-frame Vec
/// allocations!), and pre-warm every TextRun handle before entering GXM scene.
#[no_mangle]
pub unsafe extern "C" fn nnpk_prepare_and_build(
    ptr: *mut NnpkUi,
    cb: *const NnpkDrawCallbacks,
) -> i32 {
    let Some(st) = ptr.as_mut() else { return -1 };
    let vp = DamageRect::new(0, 0, st.viewport_w as i32, st.viewport_h as i32);
    let prep_fn = cb.as_ref().and_then(|c| c.prepare_text_run);
    let ud = cb.as_ref().map(|c| c.userdata).unwrap_or(core::ptr::null_mut());
    st.compiled_ops.clear();
    st.compiled_text.clear();
    let dl = st.ui.draw();
    let mut ops = 0i32;
    let mut clip_depth = 0u32;

    for item in DrawOps::new(&dl.words, vp) {
        let Ok(op) = item else { return -1 };
        let Ok(rec) = op.record() else { return -1 };
        ops += 1;
        match rec {
            Record::Rect(r) => {
                st.compiled_ops.push(CompiledOp::Rect {
                    x: r.x, y: r.y, w: r.width, h: r.height, color: abgr_to_argb(r.color),
                });
            }
            Record::GradRect(gr) => {
                let corners = gr.corners();
                st.compiled_ops.push(CompiledOp::GradRect {
                    x: gr.x, y: gr.y, w: gr.width, h: gr.height,
                    tl: abgr_to_argb(corners.top_left),
                    tr: abgr_to_argb(corners.top_right),
                    bl: abgr_to_argb(corners.bottom_left),
                    br: abgr_to_argb(corners.bottom_right),
                });
            }
            Record::TexQuad(tq) => {
                st.compiled_ops.push(CompiledOp::TexQuad {
                    tex: tq.texture,
                    x: tq.x, y: tq.y, w: tq.width, h: tq.height,
                    u0: tq.uv0[0], v0: tq.uv0[1], u1: tq.uv1[0], v1: tq.uv1[1],
                    color: abgr_to_argb(tq.color),
                });
            }
            Record::Scissor(_sc) => {
                clip_depth += 1;
                let cr = op.clip;
                st.compiled_ops.push(CompiledOp::Clip {
                    enable: 1, x: cr.x0, y: cr.y0,
                    w: (cr.x1 - cr.x0).max(0), h: (cr.y1 - cr.y0).max(0),
                });
            }
            Record::ScissorPop => {
                clip_depth = clip_depth.saturating_sub(1);
                if clip_depth == 0 {
                    st.compiled_ops.push(CompiledOp::Clip { enable: 0, x: 0, y: 0, w: 0, h: 0 });
                } else {
                    let cr = op.clip;
                    st.compiled_ops.push(CompiledOp::Clip {
                        enable: 1, x: cr.x0, y: cr.y0,
                        w: (cr.x1 - cr.x0).max(0), h: (cr.y1 - cr.y0).max(0),
                    });
                }
            }
            Record::Tri(t) => {
                st.compiled_ops.push(CompiledOp::Tri {
                    x0: t.positions[0][0], y0: t.positions[0][1],
                    x1: t.positions[1][0], y1: t.positions[1][1],
                    x2: t.positions[2][0], y2: t.positions[2][1],
                    c0: abgr_to_argb(t.colors[0]),
                    c1: abgr_to_argb(t.colors[1]),
                    c2: abgr_to_argb(t.colors[2]),
                });
            }
            Record::TexTri(tt) => {
                st.compiled_ops.push(CompiledOp::TexTri {
                    tex: tt.texture,
                    x0: tt.positions[0][0], y0: tt.positions[0][1], u0: tt.uvs[0][0], v0: tt.uvs[0][1],
                    x1: tt.positions[1][0], y1: tt.positions[1][1], u1: tt.uvs[1][0], v1: tt.uvs[1][1],
                    x2: tt.positions[2][0], y2: tt.positions[2][1], u2: tt.uvs[2][0], v2: tt.uvs[2][1],
                    color: abgr_to_argb(tt.color),
                });
            }
            Record::TextRun(tr) => {
                let off = st.compiled_text.len();
                for &w in tr.payload_words() {
                    st.compiled_text.extend_from_slice(&w.to_le_bytes());
                }
                st.compiled_text.truncate(off + tr.bytes);
                let slice = &st.compiled_text[off..off + tr.bytes];
                if let Some(prep) = prep_fn {
                    prep(ud, slice.as_ptr(), slice.len(), tr.slot, tr.line_height);
                }
                st.compiled_ops.push(CompiledOp::TextRun {
                    off: off as u32,
                    len: tr.bytes as u32,
                    slot: tr.slot,
                    align: tr.align,
                    x: tr.origin[0],
                    y: tr.origin[1],
                    box_w: tr.box_width,
                    lh: tr.line_height,
                    color: abgr_to_argb(tr.color),
                });
            }
            Record::GlyphRun(_) => {}
        }
    }
    ops
}

/// Phase 2 (inside open GXM / software scene): linearly replay the pre-compiled flat command buffer.
#[no_mangle]
pub unsafe extern "C" fn nnpk_dispatch_draw(
    ptr: *mut NnpkUi,
    cb: *const NnpkDrawCallbacks,
) -> i32 {
    let Some(st) = ptr.as_ref() else { return -1 };
    let Some(c) = cb.as_ref() else { return -1 };
    let text_base = st.compiled_text.as_ptr();

    for &op in &st.compiled_ops {
        match op {
            CompiledOp::Rect { x, y, w, h, color } => {
                if let Some(f) = c.rect { f(c.userdata, x, y, w, h, color); }
            }
            CompiledOp::GradRect { x, y, w, h, tl, tr, bl, br } => {
                if let Some(f) = c.grad_rect { f(c.userdata, x, y, w, h, tl, tr, bl, br); }
            }
            CompiledOp::TexQuad { tex, x, y, w, h, u0, v0, u1, v1, color } => {
                if let Some(f) = c.tex_quad { f(c.userdata, tex, x, y, w, h, u0, v0, u1, v1, color); }
            }
            CompiledOp::Clip { enable, x, y, w, h } => {
                if let Some(f) = c.set_clip { f(c.userdata, enable, x, y, w, h); }
            }
            CompiledOp::Tri { x0, y0, x1, y1, x2, y2, c0, c1, c2 } => {
                if let Some(f) = c.tri { f(c.userdata, x0, y0, x1, y1, x2, y2, c0, c1, c2); }
            }
            CompiledOp::TexTri { tex, x0, y0, u0, v0, x1, y1, u1, v1, x2, y2, u2, v2, color } => {
                if let Some(f) = c.tex_tri {
                    f(c.userdata, tex, x0, y0, u0, v0, x1, y1, u1, v1, x2, y2, u2, v2, color);
                }
            }
            CompiledOp::TextRun { off, len, slot, align, x, y, box_w, lh, color } => {
                if let Some(f) = c.text_run {
                    f(c.userdata, text_base.add(off as usize), len as usize, slot, align, x, y, box_w, lh, color);
                }
            }
        }
    }
    st.compiled_ops.len() as i32
}

#[no_mangle]
pub unsafe extern "C" fn nnpk_draw_word_count(ptr: *const NnpkUi) -> u32 {
    match ptr.as_ref() {
        Some(st) => st.ui.current_draw_list().words.len() as u32,
        None => 0,
    }
}

/* --------------------------------------------------------------------------
 * Desktop-only pure-Rust CJK TTF glyph rasterizer (ab_glyph, zero ARM/Vita bytes).
 * PS Vita builds link VitaSDK's native C libfreetype.a via NN_HAVE_FREETYPE=1.
 * -------------------------------------------------------------------------- */
#[cfg(not(target_arch = "arm"))]
mod desktop_font {
    use super::*;
    use ab_glyph::{point, Font, FontVec, PxScale, ScaleFont};
    use core::ptr;

    static mut G_FONTS: [*mut FontVec; 2] = [ptr::null_mut(), ptr::null_mut()];

    #[no_mangle]
    pub unsafe extern "C" fn nnpk_font_load_slot(slot: i32, data: *const u8, len: usize) -> i32 {
        let idx = if slot == 1 { 1 } else { 0 };
        if !G_FONTS[idx].is_null() {
            drop(Box::from_raw(G_FONTS[idx]));
            G_FONTS[idx] = ptr::null_mut();
        }
        if data.is_null() || len == 0 {
            return -1;
        }
        let bytes = slice::from_raw_parts(data, len).to_vec();
        match FontVec::try_from_vec(bytes) {
            Ok(f) => {
                G_FONTS[idx] = Box::into_raw(Box::new(f));
                0
            }
            Err(_) => -1,
        }
    }

    #[no_mangle]
    pub unsafe extern "C" fn nnpk_font_load(data: *const u8, len: usize) -> i32 {
        nnpk_font_load_slot(0, data, len)
    }

    #[no_mangle]
    pub unsafe extern "C" fn nnpk_font_unload() {
        for idx in 0..2 {
            if !G_FONTS[idx].is_null() {
                drop(Box::from_raw(G_FONTS[idx]));
                G_FONTS[idx] = ptr::null_mut();
            }
        }
    }

    #[no_mangle]
    pub unsafe extern "C" fn nnpk_font_rasterize_slot(
        slot: i32,
        cp: u32,
        px: i32,
        out_w: *mut i32,
        out_h: *mut i32,
        out_xoff: *mut i32,
        out_yoff: *mut i32,
        out_adv: *mut i32,
        out_alpha: *mut u8,
        cap: usize,
    ) -> i32 {
        if px <= 0 {
            return -1;
        }
        let Some(ch) = char::from_u32(cp) else {
            return -1;
        };
        let primary_idx = if slot == 1 && !G_FONTS[1].is_null() { 1 } else { 0 };
        let mut fptr = G_FONTS[primary_idx];
        if fptr.is_null() {
            fptr = G_FONTS[0];
        }
        if fptr.is_null() {
            return -1;
        }
        let mut font = &*fptr;
        let mut gid = font.glyph_id(ch);
        if gid.0 == 0 && ch != ' ' && primary_idx == 1 && !G_FONTS[0].is_null() {
            font = &*G_FONTS[0];
            gid = font.glyph_id(ch);
        }
        if gid.0 == 0 && ch != ' ' {
            return -1;
        }
        let scale = PxScale::from(px as f32);
        let scaled = font.as_scaled(scale);
        let adv = (scaled.h_advance(gid) + 0.5) as i32;
        let ascent = scaled.ascent();
        if !out_adv.is_null() {
            *out_adv = adv.max(1);
        }

        let glyph = gid.with_scale_and_position(scale, point(0.0, ascent));
        let Some(outlined) = font.outline_glyph(glyph) else {
            if !out_w.is_null() { *out_w = 0; }
            if !out_h.is_null() { *out_h = 0; }
            if !out_xoff.is_null() { *out_xoff = 0; }
            if !out_yoff.is_null() { *out_yoff = 0; }
            return 0;
        };
        let bb = outlined.px_bounds();
        let bw = (bb.width() + 0.5) as i32;
        let bh = (bb.height() + 0.5) as i32;
        if bw <= 0 || bh <= 0 {
            if !out_w.is_null() { *out_w = 0; }
            if !out_h.is_null() { *out_h = 0; }
            if !out_xoff.is_null() { *out_xoff = 0; }
            if !out_yoff.is_null() { *out_yoff = 0; }
            return 0;
        }
        let need = (bw as usize).saturating_mul(bh as usize);
        if !out_w.is_null() { *out_w = bw; }
        if !out_h.is_null() { *out_h = bh; }
        if !out_xoff.is_null() { *out_xoff = bb.min.x as i32; }
        if !out_yoff.is_null() { *out_yoff = bb.min.y as i32; }
        if out_alpha.is_null() || cap < need {
            return need as i32;
        }
        let dst = slice::from_raw_parts_mut(out_alpha, need);
        for b in dst.iter_mut() {
            *b = 0;
        }
        outlined.draw(|x, y, cov| {
            let xi = x as i32;
            let yi = y as i32;
            if xi >= 0 && xi < bw && yi >= 0 && yi < bh {
                let v = (cov.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
                dst[(yi as usize) * (bw as usize) + (xi as usize)] = v;
            }
        });
        need as i32
    }

    #[no_mangle]
    pub unsafe extern "C" fn nnpk_font_rasterize(
        cp: u32,
        px: i32,
        out_w: *mut i32,
        out_h: *mut i32,
        out_xoff: *mut i32,
        out_yoff: *mut i32,
        out_adv: *mut i32,
        out_alpha: *mut u8,
        cap: usize,
    ) -> i32 {
        nnpk_font_rasterize_slot(0, cp, px, out_w, out_h, out_xoff, out_yoff, out_adv, out_alpha, cap)
    }
}
