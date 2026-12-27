# GitDock 项目约束

## 版本号机制（必须遵守）
- 版本号格式：`v主.次.补丁`，初始为 `v0.1.0`，存放于 `nsh.json` 的 `version`（`build` 同步递增）。
- **每次编译（打包）补丁位 +1**：`v0.1.0 → v0.1.1 → v0.1.2 …`。
- 编译请使用 `scripts/build.sh`（先执行 `scripts/bump-version.sh` 再 `nsh package`）；不要绕过。
- CI 在设置 `GITDOCK_RELEASE_TAG` 时仍走 `scripts/build.sh`，但版本取自 tag，不改仓库中的 `nsh.json`。
- About 对话框通过 `appInfo().version` 读取并显示版本号，勿硬编码。
