# 基于 tag 的 macOS 制品

## 目标

提交带有 tag 时，用 GitHub Actions 生成 macOS `GitDock.app` 制品，并上传到 Actions Artifact 与对应 GitHub Release。

## 触发

工作流：`.github/workflows/macos-tag-artifact.yml`

- `push` 到任意分支或任意 tag
- 手动 `workflow_dispatch`
- 检出后检查当前提交是否包含 tag；没有 tag 则跳过打包

因此：

- 推送 tag 会触发
- 推送一个已经打过 tag 的提交也会触发
- 普通无 tag 提交不会生成制品

同一提交有多个 tag 时：

- tag 推送使用本次推送的 tag
- 分支推送使用该提交上按版本排序后的最后一个 tag

## 构建

1. `macos-latest` 安装 `nsh` `0.11.1` 与 Rust（含 `x86_64-apple-darwin`）
2. `nsh check`
3. `scripts/package-macos-artifact.sh`
   - 通过 `scripts/build.sh` 打包
   - CI 设置 `GITDOCK_RELEASE_TAG`，版本取自 tag，不递增仓库里的 `nsh.json`
   - `--sign -` 做 ad hoc 签名
   - `--arch universal` 同时支持 Apple silicon 与 Intel
4. 用 `ditto` 生成 `dist/GitDock-macos-<tag>.zip`

本地日常编译仍走 `scripts/build.sh` 的补丁号递增逻辑。

## 产物

- Actions Artifact：`GitDock-macos-<tag>`
- GitHub Release：同名 zip；Release 不存在时自动创建

当前未配置 Developer ID 证书，因此产物是 ad hoc 签名，适合内部下载验证。正式分发需要后续接入签名与公证。
