#!/bin/sh
# 编译入口：先处理版本号，再打包。用法: scripts/build.sh [nsh package 额外参数]
# 本地编译会递增 nsh.json 补丁号；CI 设置 GITDOCK_RELEASE_TAG 时改用 tag 版本，不改仓库文件。
set -e
cd "$(dirname "$0")/.."

if [ -n "${GITDOCK_RELEASE_TAG:-}" ]; then
  version=$(printf '%s' "$GITDOCK_RELEASE_TAG" | sed 's/^[vV]//')
  build_number="${GITDOCK_BUILD_NUMBER:-}"
  if printf '%s' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$'; then
    if [ -n "$build_number" ]; then
      exec nsh package --target macos --app-version "$version" --build "$build_number" "$@"
    fi
    exec nsh package --target macos --app-version "$version" "$@"
  fi
  exec nsh package --target macos "$@"
fi

sh scripts/bump-version.sh
exec nsh package --target macos "$@"
