#!/usr/bin/env bash
# fetch_upstream.sh -- Clone pinned upstream repositories and apply PS Vita patches.
#
# Upstreams:
#   - libnoname/noname    (https://github.com/libnoname/noname)
#   - pocket-nexus/pocketjs (https://github.com/pocket-nexus/pocketjs)
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
UPSTREAM_DIR="${REPO_ROOT}/upstream"

NONAME_URL="https://github.com/libnoname/noname.git"
NONAME_SHA="2c60f1653b22a93af466afc7449d236666eb9078"

POCKETJS_URL="https://github.com/pocket-nexus/pocketjs.git"
POCKETJS_SHA="046a899954af43b4e2f81e86e5edea4e037bca1f"
POCKETJS_PATCH="${REPO_ROOT}/port/patches/pocketjs-vita.patch"

mkdir -p "${UPSTREAM_DIR}"

fetch_repo() {
  local name="$1"
  local url="$2"
  local sha="$3"
  local dir="${UPSTREAM_DIR}/${name}"
  if [ ! -d "${dir}/.git" ]; then
    echo "[fetch_upstream] Cloning ${name} @ ${sha}..."
    git init -q "${dir}"
    git -C "${dir}" remote add origin "${url}"
    git -C "${dir}" fetch --depth 1 origin "${sha}"
    git -C "${dir}" checkout -q FETCH_HEAD
  else
    local cur
    cur="$(git -C "${dir}" rev-parse HEAD 2>/dev/null || true)"
    if [ "${cur}" != "${sha}" ]; then
      echo "[fetch_upstream] Updating ${name} -> ${sha}..."
      git -C "${dir}" fetch --depth 1 origin "${sha}"
      git -C "${dir}" checkout -q --force FETCH_HEAD
    else
      echo "[fetch_upstream] ${name} already at ${sha}"
    fi
  fi
}

fetch_repo "noname" "${NONAME_URL}" "${NONAME_SHA}"
fetch_repo "pocketjs" "${POCKETJS_URL}" "${POCKETJS_SHA}"

if [ -f "${POCKETJS_PATCH}" ]; then
  if git -C "${UPSTREAM_DIR}/pocketjs" apply --reverse --check "${POCKETJS_PATCH}" 2>/dev/null; then
    echo "[fetch_upstream] pocketjs-vita.patch already applied."
  else
    echo "[fetch_upstream] Applying port/patches/pocketjs-vita.patch..."
    git -C "${UPSTREAM_DIR}/pocketjs" apply "${POCKETJS_PATCH}"
  fi
fi

echo "[fetch_upstream] Done."
