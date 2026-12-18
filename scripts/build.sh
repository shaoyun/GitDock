#!/bin/sh
# 编译入口：先递增版本号，再打包。用法: scripts/build.sh [nsh package 额外参数]
set -e
cd "$(dirname "$0")/.."
sh scripts/bump-version.sh
exec nsh package --target macos "$@"
