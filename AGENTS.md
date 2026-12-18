# GitDock 项目约束

## 版本号机制（必须遵守）
- 版本号格式：`v主.次.补丁`，初始为 `v0.1.0`，存放于 `nsh.json` 的 `version`（`build` 同步递增）。
- **每次编译（打包）补丁位 +1**：`v0.1.0 → v0.1.1 → v0.1.2 …`。
- 编译请使用 `scripts/build.sh`（先执行 `scripts/bump-version.sh` 再 `nsh package`）；不要绕过。
- About 对话框通过 `appInfo().version` 读取并显示版本号，勿硬编码。
