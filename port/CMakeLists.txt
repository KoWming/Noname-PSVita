cmake_minimum_required(VERSION 3.16)

# ---------------------------------------------------------------------------
# Noname (libnoname/noname) -> PS Vita Scheme A Port
#   PocketJS (pocketjs-core Rust staticlib) + QuickJS-ng + Hardened vita2d/GXM
#   Extended Memory Mode: param.sfo ATTRIBUTE2=12 (~365 MiB MAIN RAM)
#
#   Vita:    cmake -S port -B port/build-vita -DCMAKE_TOOLCHAIN_FILE=$VITASDK/share/vita.toolchain.cmake
#   Desktop: cmake -S port -B port/build-desktop -DNN_DESKTOP=ON
# ---------------------------------------------------------------------------
set(NN_PORT_ROOT ${CMAKE_CURRENT_SOURCE_DIR})
set(NN_REPO_ROOT ${CMAKE_CURRENT_SOURCE_DIR}/..)

set(NN_VERSION_FILE "${NN_REPO_ROOT}/VERSION")
if(EXISTS "${NN_VERSION_FILE}")
  file(STRINGS "${NN_VERSION_FILE}" _nn_ver_lines LIMIT_COUNT 1)
  list(GET _nn_ver_lines 0 NN_RELEASE_VERSION)
  string(STRIP "${NN_RELEASE_VERSION}" NN_RELEASE_VERSION)
else()
  set(NN_RELEASE_VERSION "0.1.0")
endif()
if(NN_RELEASE_VERSION MATCHES "^([0-9]+)\\.([0-9]+)")
  math(EXPR _nn_maj "${CMAKE_MATCH_1}")
  math(EXPR _nn_min "${CMAKE_MATCH_2}")
  if(_nn_maj LESS 10)
    set(_nn_maj_s "0${_nn_maj}")
  else()
    set(_nn_maj_s "${_nn_maj}")
  endif()
  if(_nn_min LESS 10)
    set(_nn_min_s "0${_nn_min}")
  else()
    set(_nn_min_s "${_nn_min}")
  endif()
  set(NN_VITA_SFO_VERSION "${_nn_maj_s}.${_nn_min_s}")
else()
  set(NN_VITA_SFO_VERSION "00.10")
endif()

if(NOT NN_DESKTOP AND NOT DEFINED CMAKE_TOOLCHAIN_FILE AND DEFINED ENV{VITASDK})
  set(CMAKE_TOOLCHAIN_FILE "$ENV{VITASDK}/share/vita.toolchain.cmake" CACHE PATH "toolchain file")
endif()

project(noname_vita C)

if(NOT NN_DESKTOP AND CMAKE_SYSTEM_PROCESSOR STREQUAL "armv7-a")
  set(NN_IS_VITA TRUE)
endif()

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_C_EXTENSIONS ON)

# --- QuickJS-ng static core (MIT, with Vita newlib malloc_usable_size patch) --
set(QUICKJS_SOURCE ${NN_PORT_ROOT}/third_party/quickjs-ng)
add_library(qjs STATIC
  ${QUICKJS_SOURCE}/dtoa.c
  ${QUICKJS_SOURCE}/libregexp.c
  ${QUICKJS_SOURCE}/libunicode.c
  ${QUICKJS_SOURCE}/quickjs.c)
target_include_directories(qjs PUBLIC ${QUICKJS_SOURCE})
target_compile_definitions(qjs PRIVATE _GNU_SOURCE QUICKJS_NG_BUILD)
target_compile_options(qjs PRIVATE
  -O3 -funsigned-char -ffunction-sections -fdata-sections
  -Wno-sign-compare -Wno-implicit-fallthrough -Wno-unused-parameter
  -Wno-unused-but-set-variable -Wno-missing-field-initializers)
if(NN_IS_VITA)
  target_compile_definitions(qjs PRIVATE NDEBUG)
  target_compile_options(qjs PRIVATE -mcpu=cortex-a9 -mtune=cortex-a9 -mfpu=neon)
endif()
target_link_libraries(qjs PUBLIC m -pthread)

# --- Scheme A PocketJS Rust staticlib (crates/noname-pocket-core) ------------
if(NN_IS_VITA)
  set(NN_POCKET_CORE_LIB "${NN_REPO_ROOT}/crates/noname-pocket-core/target/armv7a-none-eabihf/release/libnoname_pocket_core.a")
else()
  set(NN_POCKET_CORE_LIB "${NN_REPO_ROOT}/crates/noname-pocket-core/target/release/libnoname_pocket_core.a")
endif()
if(NOT EXISTS "${NN_POCKET_CORE_LIB}")
  message(FATAL_ERROR "Missing Rust staticlib: ${NN_POCKET_CORE_LIB}. Build crates/noname-pocket-core first.")
endif()

# Strict IEEE-754 double fidelity for JS-equivalent DOM node runtime (keep VFPv3/NEON vmla enabled on render_vita2d.c!)
set_source_files_properties(
  runtime/nn_node.c
  PROPERTIES COMPILE_OPTIONS "-fno-fast-math;-ffp-contract=off")

set(NN_COMMON_SRC
  runtime/nn_profile.c
  runtime/nn_vfs.c
  runtime/nn_node.c
  runtime/nn_font.c
  runtime/nn_ws.c
  app/noname_main.c)

if(NN_IS_VITA)
  include("$ENV{VITASDK}/share/vita.cmake" REQUIRED)
  set(VITA_APP_NAME "Noname")
  set(VITA_TITLEID "NONA00001")
  set(VITA_VERSION "${NN_VITA_SFO_VERSION}")

  # Extended Memory Mode (~365 MiB MAIN RAM)
  set(VITA_MKSFOEX_FLAGS "-d ATTRIBUTE2=12")
  unset(VITA_PACK_VPK_FLAGS)
  unset(VITA_PACK_VPK_FLAGS CACHE)

  add_executable(noname_vita
    ${NN_COMMON_SRC}
    runtime/render_vita2d.c
    runtime/audio_vita.c
    third_party/stb_vorbis.c
    third_party/minimp3_impl.c
    platform/platform_vita.c
    vita/vita_runtime.c)
  target_include_directories(noname_vita PRIVATE
    runtime app third_party
    "$ENV{VITASDK}/arm-vita-eabi/include/freetype2")
  target_compile_definitions(noname_vita PRIVATE
    __VITA_PORT__=1 NDEBUG NN_HAVE_FREETYPE=1)
  target_compile_options(noname_vita PRIVATE
    -O3 -mcpu=cortex-a9 -mtune=cortex-a9 -mfpu=neon -fno-strict-aliasing -fno-exceptions -ffunction-sections -fdata-sections)
  target_link_libraries(noname_vita
    qjs
    "${NN_POCKET_CORE_LIB}"
    vita2d freetype png jpeg bz2 z
    SceGxm_stub SceDisplay_stub SceCtrl_stub SceTouch_stub
    SceAudio_stub ScePower_stub SceAppUtil_stub SceCommonDialog_stub
    SceKernelDmacMgr_stub SceAppMgr_stub SceIofilemgr_stub SceSysmem_stub
    SceKernelThreadMgr_stub SceProcessmgr_stub SceRtc_stub
    SceNet_stub SceNetCtl_stub SceSysmodule_stub
    m c -pthread)
  # Preserve sceUserMainThreadStackSize symbol & wrap GXM calls for LiveArea recovery;
  # ensure >= 64 KiB segment alignment so vita-elf-create always has headroom for SCE metadata.
  target_link_options(noname_vita PRIVATE
    -Wl,-q
    -Wl,--gc-sections
    -Wl,--defsym=__sce_headroom=0x10000
    -Wl,-z,noexecstack
    -Wl,-u,sceUserMainThreadStackSize
    -Wl,-u,_newlib_heap_size_user
    -Wl,-u,sceLibcHeapSize
    -Wl,--wrap=sceGxmBeginScene
    -Wl,--wrap=sceGxmEndScene
    -Wl,--wrap=sceGxmDisplayQueueAddEntry)

  vita_create_self(noname_vita.self noname_vita)

  file(GLOB_RECURSE NN_JS_FILES CONFIGURE_DEPENDS "${NN_PORT_ROOT}/js/*.js" "${NN_PORT_ROOT}/js/*.png")
  file(GLOB_RECURSE NN_SCE_SYS_FILES CONFIGURE_DEPENDS "${NN_PORT_ROOT}/sce_sys/*")

  # Direct VERBATIM vita-mksfoex + vita-pack-vpk (space-safe paths + ATTRIBUTE2=12 extended memory).
  if(NOT DEFINED NN_VPK_NAME OR NN_VPK_NAME STREQUAL "")
    set(NN_VPK_NAME "noname_vita.vpk")
  endif()
  set(NN_PARAM_SFO "${CMAKE_CURRENT_BINARY_DIR}/noname_vita.vpk_param.sfo")
  set(NN_VPK_OUT "${CMAKE_CURRENT_BINARY_DIR}/${NN_VPK_NAME}")
  # Bundle ALL core + extension .pak archives directly inside the single self-contained VPK!
  set(NN_VPK_EXTRA_ARGS "")
  set(NN_VPK_EXTRA_DEPS "")
  file(GLOB NN_CORE_PAKS CONFIGURE_DEPENDS "${NN_REPO_ROOT}/build/packs/*.pak")
  list(SORT NN_CORE_PAKS)
  foreach(_pak_path ${NN_CORE_PAKS})
    get_filename_component(_pak_name "${_pak_path}" NAME)
    list(APPEND NN_VPK_EXTRA_ARGS -a "${_pak_path}=packs/${_pak_name}")
    list(APPEND NN_VPK_EXTRA_DEPS "${_pak_path}")
  endforeach()
  file(GLOB NN_EXT_PAKS CONFIGURE_DEPENDS "${NN_REPO_ROOT}/build/packs_ext/*.pak")
  list(SORT NN_EXT_PAKS)
  set(_nn_ext_seen "")
  foreach(_pak_path ${NN_EXT_PAKS})
    get_filename_component(_pak_name "${_pak_path}" NAME)
    # dlc_char_extra.pak is already duplicated inside core packs; dlc_dynamic_skins.pak (34.6 MiB) is bundled directly inside the VPK!
    if(_pak_name STREQUAL "dlc_char_extra.pak")
      continue()
    endif()
    list(APPEND _nn_ext_seen "${_pak_name}")
    list(APPEND NN_VPK_EXTRA_ARGS -a "${_pak_path}=packs_ext/${_pak_name}")
    list(APPEND NN_VPK_EXTRA_DEPS "${_pak_path}")
  endforeach()
  file(GLOB NN_TRACKED_EXT_PAKS CONFIGURE_DEPENDS "${NN_PORT_ROOT}/assets/packs_ext/*.pak")
  list(SORT NN_TRACKED_EXT_PAKS)
  foreach(_pak_path ${NN_TRACKED_EXT_PAKS})
    get_filename_component(_pak_name "${_pak_path}" NAME)
    if(_pak_name STREQUAL "dlc_char_extra.pak")
      continue()
    endif()
    list(FIND _nn_ext_seen "${_pak_name}" _already_idx)
    if(_already_idx EQUAL -1)
      list(APPEND NN_VPK_EXTRA_ARGS -a "${_pak_path}=packs_ext/${_pak_name}")
      list(APPEND NN_VPK_EXTRA_DEPS "${_pak_path}")
    endif()
  endforeach()
  if(EXISTS "${NN_REPO_ROOT}/build/bc/qbc_bundle_v2.bin")
    list(APPEND NN_VPK_EXTRA_ARGS -a "${NN_REPO_ROOT}/build/bc/qbc_bundle_v2.bin=bc/qbc_bundle_v2.bin")
    list(APPEND NN_VPK_EXTRA_DEPS "${NN_REPO_ROOT}/build/bc/qbc_bundle_v2.bin")
  endif()

  add_custom_command(
    OUTPUT "${NN_PARAM_SFO}"
    COMMAND "${VITA_MKSFOEX}" -d ATTRIBUTE2=12 -s "APP_VER=${VITA_VERSION}" -s "TITLE_ID=${VITA_TITLEID}" "${VITA_APP_NAME}" "${NN_PARAM_SFO}"
    DEPENDS noname_vita.self-self
    COMMENT "Generating extended-memory (ATTRIBUTE2=12) param.sfo for noname_vita.vpk"
    VERBATIM)
  add_custom_command(
    OUTPUT "${NN_VPK_OUT}"
    COMMAND ${CMAKE_COMMAND} -E rm -f "${NN_VPK_OUT}"
    COMMAND ${CMAKE_COMMAND} -E remove_directory "${CMAKE_CURRENT_BINARY_DIR}/sce_sys_clean"
    COMMAND ${CMAKE_COMMAND} -E copy_directory "${NN_PORT_ROOT}/sce_sys" "${CMAKE_CURRENT_BINARY_DIR}/sce_sys_clean/sce_sys"
    COMMAND ${CMAKE_COMMAND} -E remove_directory "${CMAKE_CURRENT_BINARY_DIR}/js_clean"
    COMMAND ${CMAKE_COMMAND} -E copy_directory "${NN_PORT_ROOT}/js" "${CMAKE_CURRENT_BINARY_DIR}/js_clean/js"
    COMMAND "${VITA_PACK_VPK}"
      -a "${CMAKE_CURRENT_BINARY_DIR}/sce_sys_clean/sce_sys=sce_sys"
      -a "${CMAKE_CURRENT_BINARY_DIR}/js_clean/js=js"
      ${NN_VPK_EXTRA_ARGS}
      -s "${NN_PARAM_SFO}"
      -b "${CMAKE_CURRENT_BINARY_DIR}/noname_vita.self"
      "${NN_VPK_OUT}"
    COMMAND sh -c "if command -v python3 >/dev/null 2>&1; then python3 \"$1\" \"$2\"; fi" _ "${NN_PORT_ROOT}/scripts/optimize_vpk_zip.py" "${NN_VPK_OUT}"
    DEPENDS "${NN_PARAM_SFO}"
      "${CMAKE_CURRENT_BINARY_DIR}/noname_vita.self"
      noname_vita.self-self
      ${NN_SCE_SYS_FILES}
      ${NN_JS_FILES}
      ${NN_VPK_EXTRA_DEPS}
    COMMENT "Packaging PS Vita VPK ${NN_VPK_NAME}"
    VERBATIM)
  add_custom_target(noname_vita.vpk-vpk ALL DEPENDS "${NN_VPK_OUT}")
else()
  add_executable(noname_vita
    ${NN_COMMON_SRC}
    runtime/render_sw.c
    runtime/audio_stub.c
    platform/platform_desktop.c
    desktop/host_runtime.c)
  target_include_directories(noname_vita PRIVATE runtime app third_party)
  target_compile_definitions(noname_vita PRIVATE __VITA_PORT__=0)
  target_compile_options(noname_vita PRIVATE -O2 -Wall -Wextra -Wno-unused-parameter)
  target_link_libraries(noname_vita qjs "${NN_POCKET_CORE_LIB}" m -pthread)
endif()
