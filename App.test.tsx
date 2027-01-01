import fs from "fs/promises";
import path from "path";
import { expect, open, test } from "nsh/test";
import { buildCompactChangeTree } from "./src/services/changeTree";
import { buildCommitGraphLayout } from "./src/services/gitGraphLayout";
import {
  cleanGitOutput,
  formatByteSize,
  formatByteSizeDelta,
  getImageMimeType,
  isImageFilePath,
  loadFileDiff,
  parseCommitFilesOutput,
  parseGitBranchesOutput,
  parseGitLogOutput,
  parseGitNumstatZ,
  parseGitStatusPorcelainV2Z,
  parseGitStatusPorcelainZ,
  parseRefDecorations,
  suggestNextTagName,
} from "./src/services/gitRepoService";
import { parseGitHeadContent } from "./src/services/gitScanner";
import { reorderProjectList } from "./src/store/workspaceStore";
import type { ProjectConfig } from "./src/types";

async function removeDirRecursive(targetPath: string): Promise<void> {
  try {
    const st = await fs.lstat(targetPath);
    if (st.isDirectory() && !st.isSymbolicLink()) {
      const names = await fs.readdir(targetPath);
      for (const name of names) {
        await removeDirRecursive(path.join(targetPath, name));
      }
      await fs.rmdir(targetPath);
    } else {
      await fs.unlink(targetPath);
    }
  } catch {
    // 忽略不存在或已清理路径
  }
}

async function createMockGitRepo(
  repoPath: string,
  headContent: string,
): Promise<void> {
  const gitDir = path.join(repoPath, ".git");
  await fs.mkdir(path.join(gitDir, "refs", "heads"), { recursive: true });
  await fs.mkdir(path.join(gitDir, "objects"), { recursive: true });
  await fs.writeFile(path.join(gitDir, "HEAD"), headContent);
}

test("parseGitHeadContent 正确解析常规分支、带斜杠分支与游离 HEAD", () => {
  expect(parseGitHeadContent("ref: refs/heads/main\n")).toEqual({
    branch: "main",
    isDetached: false,
  });
  expect(parseGitHeadContent("ref: refs/heads/feat/sidebar-ui\n")).toEqual({
    branch: "feat/sidebar-ui",
    isDetached: false,
  });
  expect(parseGitHeadContent("a1b2c3d4e5f6789012345678901234567890abcd\n")).toEqual({
    branch: "@a1b2c3d",
    isDetached: true,
  });
});

test("gitRepoService 解析器正确解析提交日志、引用徽标、工作区状态与增删行数", () => {
  expect(parseRefDecorations("HEAD -> main, origin/main, tag: v1.2.0")).toEqual([
    { name: "main", kind: "head" },
    { name: "origin/main", kind: "remote" },
    { name: "v1.2.0", kind: "tag" },
  ]);

  const logRaw = [
    "1111111111111111111111111111111111111111\x1f1111111\x1f2222222222222222222222222222222222222222 3333333333333333333333333333333333333333\x1f张三\x1fzs@example.com\x1f2026-12-07T10:00:00+08:00\x1f2 hours ago\x1fHEAD -> feat/ui, origin/feat/ui\x1ffeat: 实现三列 Git 视图\x1e",
    "2222222222222222222222222222222222222222\x1f2222222\x1f\x1fAlice\x1falice@example.com\x1f2026-12-06T18:00:00+08:00\x1f18 hours ago\x1f\x1fchore: init repo\x1e",
  ].join("\n");
  const parsedLog = parseGitLogOutput(logRaw);
  expect(parsedLog).toHaveLength(2);
  expect(parsedLog[0]).toMatchObject({
    shortHash: "1111111",
    parents: [
      "2222222222222222222222222222222222222222",
      "3333333333333333333333333333333333333333",
    ],
    authorName: "张三",
    subject: "feat: 实现三列 Git 视图",
    refs: [
      { name: "feat/ui", kind: "head" },
      { name: "origin/feat/ui", kind: "remote" },
    ],
  });

  // 验证 status -z：含 ahead/behind、已暂存重命名、同文件既暂存又修改(MM)、未暂存删除( D)、未跟踪(??)
  const statusZ = [
    "## feat/ui...origin/feat/ui [ahead 2, behind 1]",
    "MM src/App.tsx",
    "R  src/newName.ts",
    "src/oldName.ts",
    " D README.md",
    "?? notes/todo.md",
    "",
  ].join("\0");
  const status = parseGitStatusPorcelainZ(statusZ);
  expect(status.branch).toBe("feat/ui");
  expect(status.upstream).toBe("origin/feat/ui");
  expect(status.ahead).toBe(2);
  expect(status.behind).toBe(1);
  expect(status.staged).toEqual([
    { path: "src/App.tsx", origPath: undefined, code: "M", kind: "modified" },
    { path: "src/newName.ts", origPath: "src/oldName.ts", code: "R", kind: "renamed" },
  ]);
  expect(status.unstaged).toEqual([
    { path: "src/App.tsx", origPath: undefined, code: "M", kind: "modified" },
    { path: "README.md", origPath: undefined, code: "D", kind: "deleted" },
  ]);
  expect(status.untracked).toEqual([
    { path: "notes/todo.md", code: "U", kind: "untracked" },
  ]);

  // 验证 numstat -z：含普通文件、二进制文件、重命名双路径
  const numstatZ =
    "18\t4\tsrc/App.tsx\0" +
    "-\t-\tassets/logo.png\0" +
    "5\t2\t\0src/oldName.ts\0src/newName.ts\0";
  const numMap = parseGitNumstatZ(numstatZ);
  expect(numMap.get("src/App.tsx")).toEqual({ added: 18, deleted: 4, isBinary: false });
  expect(numMap.get("assets/logo.png")).toEqual({ added: null, deleted: null, isBinary: true });
  expect(numMap.get("src/newName.ts")).toEqual({ added: 5, deleted: 2, isBinary: false });

  const nameStatusZ =
    "M\0src/App.tsx\0" +
    "M\0assets/logo.png\0" +
    "R100\0src/oldName.ts\0src/newName.ts\0";
  const commitFiles = parseCommitFilesOutput(numstatZ, nameStatusZ);
  expect(commitFiles).toEqual([
    { path: "src/App.tsx", origPath: undefined, status: "M", added: 18, deleted: 4, isBinary: false },
    { path: "assets/logo.png", origPath: undefined, status: "M", added: null, deleted: null, isBinary: true },
    { path: "src/newName.ts", origPath: "src/oldName.ts", status: "R", added: 5, deleted: 2, isBinary: false },
  ]);
});

test("buildCompactChangeTree 正确构建按目录分组与单链压缩目录树", () => {
  const sampleItems = [
    {
      id: "unstaged:README.md",
      path: "README.md",
      section: "unstaged" as const,
      kind: "modified" as const,
      code: "M",
      added: 3,
      deleted: 1,
      isBinary: false,
    },
    {
      id: "unstaged:src/features/guidance/manual-data.ts",
      path: "src/features/guidance/manual-data.ts",
      section: "unstaged" as const,
      kind: "modified" as const,
      code: "M",
      added: 32,
      deleted: 1,
      isBinary: false,
    },
    {
      id: "unstaged:src/features/guidance/content/en/manual.json",
      path: "src/features/guidance/content/en/manual.json",
      section: "unstaged" as const,
      kind: "modified" as const,
      code: "M",
      added: 132,
      deleted: 132,
      isBinary: false,
    },
    {
      id: "unstaged:src/features/guidance/content/zh/manual.json",
      path: "src/features/guidance/content/zh/manual.json",
      section: "unstaged" as const,
      kind: "modified" as const,
      code: "M",
      added: 133,
      deleted: 133,
      isBinary: false,
    },
  ];

  const tree = buildCompactChangeTree(sampleItems);
  expect(tree.files).toHaveLength(1);
  expect(tree.files[0].path).toBe("README.md");

  // src/features/guidance 形成单链，应被压缩为一个目录节点
  expect(tree.dirs).toHaveLength(1);
  const guidanceDir = tree.dirs[0];
  expect(guidanceDir.displayName).toBe("src/features/guidance");
  expect(guidanceDir.fullPath).toBe("src/features/guidance");
  expect(guidanceDir.fileCount).toBe(3);
  expect(guidanceDir.totalAdded).toBe(297);
  expect(guidanceDir.totalDeleted).toBe(266);
  expect(guidanceDir.files.map((f) => f.path)).toEqual([
    "src/features/guidance/manual-data.ts",
  ]);

  // guidance 下的 content/en 与 content/zh 应各保持一个目录节点
  expect(guidanceDir.dirs).toHaveLength(1);
  const contentDir = guidanceDir.dirs[0];
  expect(contentDir.displayName).toBe("content");
  expect(contentDir.dirs.map((d) => d.displayName)).toEqual(["en", "zh"]);
});

test("buildCommitGraphLayout 正确分配分支泳道、合并边与彩色节点", () => {
  const mk = (
    hash: string,
    parents: string[],
    refs: Array<{ name: string; kind: "head" | "branch" | "remote" | "tag" }> = [],
  ) => ({
    hash,
    shortHash: hash.slice(0, 7),
    parents,
    authorName: "Dev",
    authorEmail: "dev@example.com",
    dateIso: "2026-12-07T10:00:00+08:00",
    relativeDate: "1 hour ago",
    refs,
    subject: hash,
  });

  // 拓扑顺序：c5(Merge c4+c3, HEAD) -> c4(main) -> c3(feat) -> c2(parent=c1) -> c1(root)
  const layout = buildCommitGraphLayout([
    mk("c500000", ["c400000", "c300000"], [{ name: "main", kind: "head" }]),
    mk("c400000", ["c200000"]),
    mk("c300000", ["c200000"], [{ name: "feat/x", kind: "branch" }]),
    mk("c200000", ["c100000"]),
    mk("c100000", []),
  ]);

  expect(layout.maxCols).toBeGreaterThanOrEqual(2);
  expect(layout.rows).toHaveLength(5);
  expect(layout.rows[0].isHead).toBe(true);
  expect(layout.rows[0].isMerge).toBe(true);
  expect(layout.rows[0].edges.filter((e) => e.kind === "out")).toHaveLength(2);
  // c4 与 c3 位于不同泳道列且颜色不同；c3 底部直接合入 col 0 的 c2
  expect(layout.rows[1].col).not.toBe(layout.rows[2].col);
  expect(layout.rows[1].color).not.toBe(layout.rows[2].color);
  expect(layout.rows[2].edges.some((e) => e.kind === "out" && e.fromCol === 1 && e.toCol === 0)).toBe(true);
  // c2 收到来自 col 0 的入边
  expect(layout.rows[3].edges.filter((e) => e.kind === "in")).toHaveLength(1);
});

test("reorderProjectList 按目标前后位置重排项目并在无效移动时保持原顺序", () => {
  const list: ProjectConfig[] = [
    { id: "a", name: "A", path: "/a", collapsed: false },
    { id: "b", name: "B", path: "/b", collapsed: false },
    { id: "c", name: "C", path: "/c", collapsed: false },
  ];

  expect(reorderProjectList(list, "a", "c", true).map((p) => p.id)).toEqual(["b", "c", "a"]);
  expect(reorderProjectList(list, "c", "a", false).map((p) => p.id)).toEqual(["c", "a", "b"]);
  expect(reorderProjectList(list, "b", "a", true).map((p) => p.id)).toEqual(["a", "b", "c"]);
  expect(reorderProjectList(list, "a", "a", true)).toBe(list);
  expect(reorderProjectList(list, "missing", "a", false)).toBe(list);
});

test("空状态展示三列引导文案与添加项目入口", async () => {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1360,
    height: 800,
    storage: {},
  });

  expect(app.texts()).toContain("尚未添加项目文件夹");
  expect(app.shows("id:empty-add-project-btn")).toBe(true);
  expect(app.texts()).toContain("0 个项目 · 0 个仓库");
  expect(app.shows("id:git-history-pane")).toBe(true);
  expect(app.shows("id:git-changes-pane")).toBe(true);
  expect(app.texts()).toContain("未选择 Git 仓库");
});

test("按项目分组扫描本地文件夹下的 Git 仓库并验证三列布局与交互", async () => {
  const sandboxRoot = `/tmp/gitdock-test-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const projectAlpha = path.join(sandboxRoot, "WorkspaceAlpha");
  const projectBeta = path.join(sandboxRoot, "WorkspaceBeta");
  const detachedSha = "89abcdef0123456789abcdef0123456789abcdef";

  try {
    await createMockGitRepo(path.join(projectAlpha, "core-api"), "ref: refs/heads/main\n");
    await createMockGitRepo(path.join(projectAlpha, "desktop-app"), "ref: refs/heads/feat/sidebar-ui\n");
    await createMockGitRepo(path.join(projectAlpha, "docs-site"), `${detachedSha}\n`);
    await fs.mkdir(path.join(projectAlpha, "plain-notes"), { recursive: true });

    await createMockGitRepo(path.join(projectBeta, "ml-pipeline"), "ref: refs/heads/release/v2.0\n");
    const worktreeGitDir = path.join(sandboxRoot, "shared-gitdirs", "wt-demo");
    await fs.mkdir(worktreeGitDir, { recursive: true });
    await fs.writeFile(path.join(worktreeGitDir, "HEAD"), "ref: refs/heads/hotfix/wt\n");
    const wtRepoDir = path.join(projectBeta, "wt-demo");
    await fs.mkdir(wtRepoDir, { recursive: true });
    await fs.writeFile(path.join(wtRepoDir, ".git"), `gitdir: ${worktreeGitDir}\n`);

    const presetProjects = [
      { id: "p_alpha", name: "WorkspaceAlpha", path: projectAlpha, collapsed: false },
      { id: "p_beta", name: "WorkspaceBeta", path: projectBeta, collapsed: false },
    ];

    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1360,
      height: 800,
      storage: {
        "gitdock.projects.v1": JSON.stringify(presetProjects),
      },
    });

    await app.waitFor("text:ml-pipeline", { timeout: 8000 });
    await app.waitFor("text:core-api", { timeout: 8000 });

    const texts = app.texts();
    expect(texts).toContain("WorkspaceAlpha");
    expect(texts).toContain("WorkspaceBeta");
    expect(texts).toContain("core-api");
    expect(texts).toContain("desktop-app");
    expect(texts).toContain("docs-site");
    expect(texts).toContain("ml-pipeline");
    expect(texts).toContain("wt-demo");
    expect(texts).not.toContain("plain-notes");
    expect(texts).toContain("main");
    expect(texts).toContain("feat/sidebar-ui");
    expect(texts).toContain("@89abcde");
    expect(texts).toContain("release/v2.0");
    expect(texts).toContain("hotfix/wt");
    expect(texts).toContain("2 个项目 · 5 个仓库");

    expect(texts).not.toContain("▾");
    expect(texts).not.toContain("▸");
    expect(app.shows("id:project-remove-WorkspaceAlpha")).toBe(false);
    expect(app.shows("id:project-icon-open-WorkspaceAlpha")).toBe(true);
    expect(app.shows("id:project-icon-closed-WorkspaceAlpha")).toBe(false);

    // 验证三列布局尺寸与从左到右排列
    const sidebarLayout = app.layout("id:sidebar-root");
    const historyLayout = app.layout("id:git-history-pane");
    const changesLayout = app.layout("id:git-changes-pane");
    expect(sidebarLayout).not.toBeNull();
    expect(historyLayout).not.toBeNull();
    expect(changesLayout).not.toBeNull();
    expect(sidebarLayout!.width).toBeGreaterThanOrEqual(220);
    expect(historyLayout!.width).toBeGreaterThanOrEqual(340);
    expect(changesLayout!.width).toBeGreaterThanOrEqual(300);
    expect(historyLayout!.x).toBeGreaterThan(sidebarLayout!.width - 2);
    expect(changesLayout!.x).toBeGreaterThan(historyLayout!.x + historyLayout!.width - 2);

    // 折叠与展开切换文件夹图标
    await app.press("id:project-toggle-WorkspaceAlpha");
    await app.waitFor("text:core-api", { state: "gone", timeout: 3000 });
    expect(app.shows("id:project-icon-closed-WorkspaceAlpha")).toBe(true);
    expect(app.shows("id:project-icon-open-WorkspaceAlpha")).toBe(false);
    expect(app.shows("text:ml-pipeline")).toBe(true);

    await app.press("id:project-toggle-WorkspaceAlpha");
    await app.waitFor("text:core-api", { timeout: 3000 });
    expect(app.shows("id:project-icon-open-WorkspaceAlpha")).toBe(true);

    // 验证按分支名筛选
    await app.type("id:sidebar-search", "feat/sidebar-ui");
    await app.waitFor("text:ml-pipeline", { state: "gone", timeout: 3000 });
    expect(app.shows("text:desktop-app")).toBe(true);

    await app.press("id:clear-search-btn");
    await app.waitFor("text:ml-pipeline", { timeout: 3000 });
  } finally {
    await removeDirRecursive(sandboxRoot);
  }
});

test("通过添加项目弹窗手动添加本地项目文件夹并支持右键确认移除", async () => {
  const sandboxRoot = `/tmp/gitdock-add-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const projectDir = path.join(sandboxRoot, "MobileApps");

  try {
    await createMockGitRepo(path.join(projectDir, "ios-client"), "ref: refs/heads/develop\n");
    await createMockGitRepo(path.join(projectDir, "android-client"), "ref: refs/heads/fix/login\n");

    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1360,
      height: 800,
      storage: {},
    });

    await app.press("id:empty-add-project-btn");
    await app.waitFor("id:add-project-dialog", { timeout: 3000 });

    await app.type("id:project-path-input", projectDir);
    await app.type("id:project-name-input", "移动端项目");
    await app.press("id:confirm-add-project-btn");

    await app.waitFor("text:ios-client", { timeout: 8000 });
    const texts = app.texts();
    expect(texts).toContain("移动端项目");
    expect(texts).toContain("ios-client");
    expect(texts).toContain("develop");
    expect(texts).toContain("android-client");
    expect(texts).toContain("fix/login");
    expect(texts).toContain("1 个项目 · 2 个仓库");

    // 右键菜单删除需要确认：先点击取消应保留项目
    app.onDialog(() => "取消");
    await app.rightClick("id:project-header-移动端项目");
    await app.chooseMenuItem("删除项目…");
    expect(app.dialogs().length).toBe(1);
    expect(app.dialogs()[0]?.title).toBe("移除项目「移动端项目」？");
    expect(app.texts()).toContain("移动端项目");

    // 确认移除项目后应回到空状态
    app.onDialog(() => "移除");
    await app.rightClick("id:project-header-移动端项目");
    await app.chooseMenuItem("删除项目…");
    await app.waitFor("text:尚未添加项目文件夹", { timeout: 3000 });
    expect(app.dialogs().length).toBe(2);
  } finally {
    await removeDirRecursive(sandboxRoot);
  }
});

test("支持打开本身就是 Git 仓库的文件夹（单仓库单层直达、多仓库含嵌套保留分组）", async () => {
  const sandboxRoot = `/tmp/gitdock-selfrepo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const standaloneRepo = path.join(sandboxRoot, "solo-service");
  const monorepoWithSub = path.join(sandboxRoot, "parent-repo");

  try {
    await createMockGitRepo(standaloneRepo, "ref: refs/heads/feat/solo\n");
    await fs.mkdir(path.join(standaloneRepo, "src"), { recursive: true });

    await createMockGitRepo(monorepoWithSub, "ref: refs/heads/main\n");
    await createMockGitRepo(path.join(monorepoWithSub, "sub-module"), "ref: refs/heads/sub/dev\n");

    const presetProjects = [
      { id: "p_solo", name: "solo-service", path: standaloneRepo, collapsed: false },
      { id: "p_mono", name: "ParentProject", path: monorepoWithSub, collapsed: false },
    ];

    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1360,
      height: 800,
      storage: {
        "gitdock.projects.v1": JSON.stringify(presetProjects),
      },
    });

    await app.waitFor("text:solo-service", { timeout: 8000 });
    await app.waitFor("text:sub-module", { timeout: 8000 });

    const texts = app.texts();
    const soloOccurrences = texts.filter((t) => t === "solo-service").length;
    expect(soloOccurrences).toBe(1);
    expect(texts).toContain("feat/solo");
    expect(texts).not.toContain("src");
    expect(app.shows("id:project-icon-repo-solo-service")).toBe(true);
    expect(app.shows("id:project-toggle-solo-service")).toBe(false);
    expect(app.shows("id:standalone-repo-solo-service")).toBe(true);

    await app.press("id:standalone-repo-solo-service");
    expect(app.shows("id:git-history-pane")).toBe(true);
    expect(app.shows("id:git-changes-pane")).toBe(true);

    expect(texts).toContain("ParentProject");
    expect(texts).toContain("parent-repo");
    expect(texts).toContain("根");
    expect(texts).toContain("main");
    expect(texts).toContain("sub-module");
    expect(texts).toContain("sub/dev");
    expect(app.shows("id:project-toggle-ParentProject")).toBe(true);
    expect(texts).toContain("2 个项目 · 3 个仓库");

    app.onDialog(() => "移除");
    await app.rightClick("id:project-header-solo-service");
    await app.chooseMenuItem("删除项目…");
    await app.waitFor("text:solo-service", { state: "gone", timeout: 3000 });
    expect(app.texts()).toContain("1 个项目 · 2 个仓库");
  } finally {
    await removeDirRecursive(sandboxRoot);
  }
});

test("选中仓库后中列显示 Git 历史与提交详情，右列显示变更、行数统计与暂存/提交/推送", async () => {
  const sandboxRoot = `/tmp/gitdock-gitviews-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const repoDir = path.join(sandboxRoot, "demo-repo");

  try {
    await createMockGitRepo(repoDir, "ref: refs/heads/main\n");
    await fs.writeFile(path.join(repoDir, "new-notes.txt"), "第一行\n第二行\n第三行\n");

    let stagedSet = new Set<string>(["src/staged.ts"]);
    let committed = false;
    let aheadCount = 1;
    const recordedCommands: string[] = [];

    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1360,
      height: 800,
      storage: {
        "gitdock.projects.v1": JSON.stringify([
          { id: "p_demo", name: "demo-repo", path: repoDir, collapsed: false },
        ]),
      },
      modules: {
        process: {
          run: (_cmd: string, args?: string[]) => {
            const joined = (args ?? []).join(" ");
            recordedCommands.push(joined);

            if (joined.includes(" log ")) {
              const items = [
                committed
                  ? "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\x1faaaaaaa\x1fbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\x1fDeveloper\x1fdev@example.com\x1f2026-12-07T12:55:00+08:00\x1fjust now\x1fHEAD -> main\x1ffeat: 新增功能提交\x1e"
                  : "",
                "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\x1fbbbbbbb\x1fdddddddddddddddddddddddddddddddddddddddd cccccccccccccccccccccccccccccccccccccccc\x1f张三\x1fzs@example.com\x1f2026-12-07T11:00:00+08:00\x1f2 hours ago\x1fHEAD -> main, origin/main\x1ffeat: 完善侧边栏分支展示\x1e",
                "dddddddddddddddddddddddddddddddddddddddd\x1fddddddd\x1fcccccccccccccccccccccccccccccccccccccccc\x1f李四\x1fls@example.com\x1f2026-12-07T09:00:00+08:00\x1f4 hours ago\x1ffeat/graph\x1ffeat: 分支并行开发提交\x1e",
                "cccccccccccccccccccccccccccccccccccccccc\x1fccccccc\x1f\x1fAlice\x1falice@example.com\x1f2026-12-06T09:00:00+08:00\x1f1 day ago\x1ftag: v0.1.0\x1fchore: 初始化项目仓库\x1e",
              ].filter(Boolean);
              return { code: 0, signal: null, stdout: items.join("\n"), stderr: "" };
            }

            if (joined.includes(" show -s --format=%B ")) {
              return {
                code: 0,
                signal: null,
                stdout: "feat: 完善侧边栏分支展示\n\n补充游离 HEAD 提示与分组折叠状态持久化。\n",
                stderr: "",
              };
            }

            if (joined.includes(" show ") && joined.includes(" --numstat ")) {
              return {
                code: 0,
                signal: null,
                stdout: ["25\t6\tsrc/Sidebar.tsx", "10\t0\tsrc/types.ts", ""].join("\0"),
                stderr: "",
              };
            }

            if (joined.includes(" show ") && joined.includes(" --name-status ")) {
              return {
                code: 0,
                signal: null,
                stdout: "M\0src/Sidebar.tsx\0A\0src/types.ts\0",
                stderr: "",
              };
            }

            if (joined.includes(" show ") && joined.includes(" --format= ") && joined.includes(" -- src/Sidebar.tsx")) {
              return {
                code: 0,
                signal: null,
                stdout: [
                  "diff --git a/src/Sidebar.tsx b/src/Sidebar.tsx",
                  "@@ -10,2 +10,3 @@",
                  "-const oldBranch = 'main';",
                  "+const currentBranch = 'feat/ui';",
                  "+const showDetached = true;",
                ].join("\n"),
                stderr: "",
              };
            }

            if (joined.includes(" status --porcelain=v1 ")) {
              if (committed) {
                return {
                  code: 0,
                  signal: null,
                  stdout: `## main...origin/main${aheadCount > 0 ? ` [ahead ${aheadCount}]` : ""}\0`,
                  stderr: "",
                };
              }
              const tokens = [`## main...origin/main [ahead ${aheadCount}]`];
              if (stagedSet.has("src/staged.ts")) tokens.push("A  src/staged.ts");
              if (stagedSet.has("src/modified.ts")) {
                tokens.push("M  src/modified.ts");
              } else {
                tokens.push(" M src/modified.ts");
              }
              tokens.push(" D old-config.json");
              tokens.push("?? new-notes.txt");
              tokens.push("");
              return { code: 0, signal: null, stdout: tokens.join("\0"), stderr: "" };
            }

            if (joined.includes(" diff --cached --numstat ")) {
              if (committed) return { code: 0, signal: null, stdout: "", stderr: "" };
              let out = "12\t0\tsrc/staged.ts\0";
              if (stagedSet.has("src/modified.ts")) {
                out += "8\t3\tsrc/modified.ts\0";
              }
              return { code: 0, signal: null, stdout: out, stderr: "" };
            }

            if (joined.includes(" diff --numstat ")) {
              if (committed) return { code: 0, signal: null, stdout: "", stderr: "" };
              let out = "0\t15\told-config.json\0";
              if (!stagedSet.has("src/modified.ts")) {
                out += "8\t3\tsrc/modified.ts\0";
              }
              return { code: 0, signal: null, stdout: out, stderr: "" };
            }

            if (joined.includes(" add -- src/modified.ts")) {
              stagedSet.add("src/modified.ts");
              return { code: 0, signal: null, stdout: "", stderr: "" };
            }

            if (joined.includes(" commit -m ")) {
              committed = true;
              aheadCount += 1;
              stagedSet.clear();
              return { code: 0, signal: null, stdout: "[main aaaaaaa] feat: 新增功能提交", stderr: "" };
            }

            if (joined.endsWith(" push")) {
              aheadCount = 0;
              return { code: 0, signal: null, stdout: "", stderr: "To origin: main -> main" };
            }

            return { code: 0, signal: null, stdout: "", stderr: "" };
          },
        },
      },
    });

    await app.waitFor("id:standalone-repo-demo-repo", { timeout: 8000 });
    await app.press("id:standalone-repo-demo-repo");

    // 1. 验证中列彩色 Git Graph 与紧凑单行展示
    await app.waitFor("text:feat: 完善侧边栏分支展示", { timeout: 5000 });
    const historyTexts = app.texts();
    expect(historyTexts).toContain("bbbbbbb");
    expect(historyTexts).toContain("张三");
    expect(historyTexts).toContain("ddddddd");
    expect(historyTexts).toContain("feat/graph");
    expect(historyTexts).toContain("ccccccc");
    expect(historyTexts).toContain("v0.1.0");
    expect(historyTexts).toContain("chore: 初始化项目仓库");
    expect(app.shows("id:commit-graph-bbbbbbb")).toBe(true);
    expect(app.shows("id:commit-graph-ddddddd")).toBe(true);
    expect(app.shows("id:commit-detail-panel")).toBe(false);

    // 默认展示当前分支（首次 git log 不含 --all），可切换全部分支 / 当前分支
    expect(historyTexts).toContain("当前分支");
    const initialLogCmds = recordedCommands.filter((c) => c.includes(" log "));
    expect(initialLogCmds.length).toBeGreaterThanOrEqual(1);
    expect(initialLogCmds.every((c) => !c.includes(" --all "))).toBe(true);

    await app.press("id:history-scope-btn");
    await app.chooseMenuItem("全部分支");
    await app.waitFor("text:全部分支", { timeout: 3000 });
    expect(recordedCommands.some((c) => c.includes(" log ") && c.includes(" --all "))).toBe(true);

    await app.press("id:history-scope-btn");
    await app.chooseMenuItem("当前分支");
    await app.waitFor("text:当前分支", { timeout: 3000 });

    const commitRowLayout = app.layout("id:commit-item-bbbbbbb");
    expect(commitRowLayout).not.toBeNull();
    expect(commitRowLayout!.height).toBeLessThanOrEqual(34);

    // 点击提交行展示可拖拽高度的提交详情面板与文件统计，并点击文件查看 Diff 对比
    await app.press("id:commit-item-bbbbbbb");
    await app.waitFor("id:commit-detail-panel", { timeout: 5000 });
    await app.waitFor("text:src/Sidebar.tsx", { timeout: 5000 });
    expect(app.texts()).toContain("+35");
    expect(app.texts()).toContain("-6");

    const detailLayout = app.layout("id:commit-detail-panel");
    expect(detailLayout).not.toBeNull();
    expect(detailLayout!.y).toBeGreaterThan(commitRowLayout!.y);
    expect(detailLayout!.height).toBeGreaterThanOrEqual(140);

    await app.press("id:commit-file-src/Sidebar.tsx");
    await app.waitFor("id:diff-preview-dialog", { timeout: 3000 });
    await app.waitFor("text:+const currentBranch = 'feat/ui';", { timeout: 3000 });
    expect(app.texts()).toContain("-const oldBranch = 'main';");
    await app.press("id:close-diff-dialog-btn");
    await app.waitFor("id:diff-preview-dialog", { state: "gone", timeout: 3000 });

    // 关闭详情面板后应隐藏
    await app.press("id:close-commit-detail-btn");
    await app.waitFor("id:commit-detail-panel", { state: "gone", timeout: 3000 });

    // 验证右列提交区位于变更文件列表底部
    const changesAreaLayout = app.layout("id:changes-list-area");
    const composerLayout = app.layout("id:commit-composer");
    expect(changesAreaLayout).not.toBeNull();
    expect(composerLayout).not.toBeNull();
    expect(composerLayout!.y).toBeGreaterThan(changesAreaLayout!.y);

    // 历史记录搜索过滤
    await app.type("id:history-search", "侧边栏");
    await app.waitFor("text:chore: 初始化项目仓库", { state: "gone", timeout: 3000 });
    expect(app.shows("text:feat: 完善侧边栏分支展示")).toBe(true);
    await app.press("id:clear-history-search-btn");
    await app.waitFor("text:chore: 初始化项目仓库", { timeout: 3000 });

    // 2. 验证右列工作区变更分组（默认按目录树分组）与行数统计
    await app.waitFor("text:已暂存的变更", { timeout: 5000 });
    expect(app.shows("id:change-dir-staged-src")).toBe(true);
    expect(app.shows("id:change-dir-unstaged-src")).toBe(true);
    const changeTexts = app.texts();
    expect(changeTexts).toContain("未暂存的变更");
    expect(changeTexts).toContain("未跟踪的文件");
    expect(changeTexts).toContain("staged.ts");
    expect(changeTexts).toContain("modified.ts");
    expect(changeTexts).toContain("old-config.json");
    expect(changeTexts).toContain("new-notes.txt");
    expect(changeTexts).toContain("+12");
    expect(changeTexts).toContain("+8");
    expect(changeTexts).toContain("-3");
    expect(changeTexts).toContain("-15");
    expect(changeTexts).toContain("+3"); // new-notes.txt 有 3 行
    expect(changeTexts).toContain("↑1");

    // 折叠与展开变更目录分组
    await app.press("id:change-dir-unstaged-src");
    await app.waitFor("text:modified.ts", { state: "gone", timeout: 3000 });
    await app.press("id:change-dir-unstaged-src");
    await app.waitFor("text:modified.ts", { timeout: 3000 });

    // 切换为平铺视图再切回目录视图
    await app.press("id:toggle-changes-view-btn");
    await app.waitFor("text:平铺", { timeout: 3000 });
    expect(app.shows("id:change-dir-unstaged-src")).toBe(false);
    await app.press("id:toggle-changes-view-btn");
    await app.waitFor("text:目录", { timeout: 3000 });
    expect(app.shows("id:change-dir-unstaged-src")).toBe(true);

    // 打开未跟踪文件的 Diff 预览弹窗并关闭
    await app.press("id:diff-trigger-untracked-new-notes.txt");
    await app.waitFor("id:diff-preview-dialog", { timeout: 3000 });
    await app.waitFor("text:+ 第一行", { timeout: 3000 });
    await app.press("id:close-diff-dialog-btn");
    await app.waitFor("id:diff-preview-dialog", { state: "gone", timeout: 3000 });

    // 3. 暂存未暂存的文件 src/modified.ts
    await app.press("id:stage-file-src/modified.ts");
    await app.waitFor("text:提交 (2)", { timeout: 5000 });

    // 4. 输入 Commit Message 并提交
    await app.type("id:commit-message-input", "feat: 新增功能提交");
    await app.press("id:commit-btn");
    await app.waitFor("text:工作区干净", { timeout: 5000 });
    expect(app.texts()).toContain("推送 ↑2");

    // 5. 推送到远端
    await app.press("id:push-btn");
    await app.waitFor("text:推送", { timeout: 5000 });
    expect(recordedCommands.some((c) => c.includes(" commit -m "))).toBe(true);
    expect(recordedCommands.some((c) => c.endsWith(" push"))).toBe(true);
  } finally {
    await removeDirRecursive(sandboxRoot);
  }
});

test("cleanGitOutput 过滤 OpenSSH 后量子警告并保留真实 Git 输出", () => {
  const pqWarnings = [
    "** WARNING: connection is not using a post-quantum key exchange algorithm.**",
    '** This session may be vulnerable to "store now, decrypt later" attacks.**',
    "** The server may need to be upgraded. See https://www.openssh.com/pq.html**",
  ].join("\n");

  expect(cleanGitOutput(pqWarnings)).toBe("");
  expect(
    cleanGitOutput(`${pqWarnings}\nThere is no tracking information for the current branch.`),
  ).toBe("There is no tracking information for the current branch.");
  expect(cleanGitOutput("  Everything up-to-date\n")).toBe("Everything up-to-date");
});

test("无上游追踪分支执行 pull 时过滤 OpenSSH 警告并自动尝试同名远程分支或给出中文提示", async () => {
  const sandboxRoot = `/tmp/gitdock-pull-pq-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const repoDir = path.join(sandboxRoot, "idp-repo");

  const pqWarnings = [
    "** WARNING: connection is not using a post-quantum key exchange algorithm.**",
    '** This session may be vulnerable to "store now, decrypt later" attacks.**',
    "** The server may need to be upgraded. See https://www.openssh.com/pq.html**",
  ].join("\n");

  try {
    await createMockGitRepo(repoDir, "ref: refs/heads/idp-preview\n");

    let upstream: string | null = null;
    const recordedCommands: string[] = [];

    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1360,
      height: 800,
      storage: {
        "gitdock.projects.v1": JSON.stringify([
          { id: "p_idp", name: "idp-repo", path: repoDir, collapsed: false },
        ]),
      },
      modules: {
        process: {
          run: (_cmd: string, args?: string[]) => {
            const joined = (args ?? []).join(" ");
            recordedCommands.push(joined);

            if (joined.includes(" log ")) {
              return { code: 0, signal: null, stdout: "", stderr: "" };
            }

            if (joined.includes(" status --porcelain=v1 ")) {
              return {
                code: 0,
                signal: null,
                stdout: upstream ? `## idp-preview...${upstream}\0` : "## idp-preview\0",
                stderr: "",
              };
            }

            if (joined.includes(" for-each-ref ")) {
              return {
                code: 0,
                signal: null,
                stdout: [
                  `refs/heads/idp-preview\x1fidp-preview\x1f*\x1f${upstream ?? ""}\x1fa1b2c3d`,
                  "refs/heads/main\x1fmain\x1f \x1forigin/main\x1fb2c3d4e",
                  "refs/remotes/origin/main\x1forigin/main\x1f \x1f\x1fb2c3d4e",
                ].join("\n"),
                stderr: "",
              };
            }

            if (joined.includes(" --set-upstream-to=origin/main ")) {
              upstream = "origin/main";
              return { code: 0, signal: null, stdout: "", stderr: "" };
            }

            if (joined.endsWith(" pull origin main")) {
              return { code: 0, signal: null, stdout: "Already up to date.", stderr: pqWarnings };
            }

            if (joined.endsWith(" pull")) {
              return {
                code: 1,
                signal: null,
                stdout: "",
                stderr: `${pqWarnings}\nThere is no tracking information for the current branch.\nPlease specify which branch you want to merge with.`,
              };
            }

            if (joined.endsWith(" pull origin idp-preview")) {
              return {
                code: 128,
                signal: null,
                stdout: "",
                stderr: `${pqWarnings}\nfatal: couldn't find remote ref idp-preview`,
              };
            }

            return { code: 0, signal: null, stdout: "", stderr: "" };
          },
        },
      },
    });

    await app.waitFor("id:standalone-repo-idp-repo", { timeout: 8000 });
    await app.press("id:standalone-repo-idp-repo");
    await app.waitFor("id:pull-btn", { timeout: 5000 });

    // 未关联上游前，当前分支栏展示快捷「设置上游」按钮
    expect(app.shows("id:composer-set-upstream-btn")).toBe(true);

    await app.press("id:pull-btn");
    await app.waitFor("id:action-status-banner", { timeout: 5000 });

    const texts = app.texts();
    expect(texts.some((t) => t.includes("post-quantum"))).toBe(false);
    expect(
      texts.some((t) =>
        t.includes("当前分支 idp-preview 尚未关联上游分支，且远程 origin 不存在同名分支"),
      ),
    ).toBe(true);
    expect(app.shows("id:banner-push-upstream-btn")).toBe(true);
    expect(app.shows("id:banner-set-upstream-btn")).toBe(true);

    // 点击横幅中的「设置上游…」直接进入设置上游界面并关联 origin/main
    await app.press("id:banner-set-upstream-btn");
    await app.waitFor("id:branch-manager-dialog", { timeout: 5000 });
    await app.waitFor("id:upstream-option-origin/main", { timeout: 5000 });
    await app.press("id:upstream-option-origin/main");
    await app.waitFor("text:已将 idp-preview 的上游设为 origin/main", { timeout: 5000 });
    expect(
      recordedCommands.some((c) => c.includes("branch --set-upstream-to=origin/main idp-preview")),
    ).toBe(true);

    // 在分支列表中选中远程 origin/main 并执行「拉取并合并到 idp-preview」
    await app.press("id:branch-row-remote-origin/main");
    await app.waitFor("id:branch-action-pull-remote", { timeout: 3000 });
    await app.press("id:branch-action-pull-remote");
    await app.waitFor("text:Already up to date.", { timeout: 5000 });
    expect(recordedCommands.some((c) => c.endsWith(" pull origin main"))).toBe(true);
  } finally {
    await removeDirRecursive(sandboxRoot);
  }
});

test("提交详情与变更列表在内容溢出时边界不超出窗口且可正常滚动", async () => {
  const sandboxRoot = `/tmp/gitdock-scroll-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const repoDir = path.join(sandboxRoot, "scroll-repo");

  const manyCommits = Array.from({ length: 30 }, (_, i) => {
    const short = (i + 1).toString(16).padStart(7, "0");
    const h = short.padEnd(40, "a");
    return `${h}\x1f${short}\x1f\x1fAuthor\x1fa@b.c\x1f2026-12-07T10:00:00+08:00\x1f2 hours ago\x1f\x1fcommit message ${i + 1}\x1e`;
  }).join("\n");
  const manyFilesNumstat =
    Array.from({ length: 20 }, (_, i) => `${i + 1}\t${i + 2}\tsrc/components/item-${i + 1}.tsx`).join(
      "\0",
    ) + "\0";
  const manyFilesNameStatus =
    Array.from({ length: 20 }, (_, i) => `M\0src/components/item-${i + 1}.tsx`).join("\0") + "\0";

  try {
    await createMockGitRepo(repoDir, "ref: refs/heads/main\n");

    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1360,
      height: 800,
      storage: {
        "gitdock.projects.v1": JSON.stringify([
          { id: "p_scroll", name: "scroll-repo", path: repoDir, collapsed: false },
        ]),
      },
      modules: {
        process: {
          run: (_cmd: string, args?: string[]) => {
            const joined = (args ?? []).join(" ");
            if (joined.includes(" log ")) {
              return { code: 0, signal: null, stdout: manyCommits, stderr: "" };
            }
            if (joined.includes(" show -s --format=%B ")) {
              return {
                code: 0,
                signal: null,
                stdout: "refactor(scroll): verify detail panel bounds and scrollability",
                stderr: "",
              };
            }
            if (joined.includes(" show ") && joined.includes(" --numstat ")) {
              return { code: 0, signal: null, stdout: manyFilesNumstat, stderr: "" };
            }
            if (joined.includes(" show ") && joined.includes(" --name-status ")) {
              return { code: 0, signal: null, stdout: manyFilesNameStatus, stderr: "" };
            }
            if (joined.includes(" status --porcelain=v1 ")) {
              const items = [
                "## main",
                ...Array.from({ length: 25 }, (_, i) => ` M src/dir${i}/file${i}.ts`),
                "",
              ];
              return { code: 0, signal: null, stdout: items.join("\0"), stderr: "" };
            }
            return { code: 0, signal: null, stdout: "", stderr: "" };
          },
        },
      },
    });

    await app.waitFor("id:standalone-repo-scroll-repo", { timeout: 8000 });
    await app.press("id:standalone-repo-scroll-repo");
    await app.waitFor("id:commit-item-0000001", { timeout: 5000 });

    const graphHeader = app.layout("id:history-header-graph");
    const graphHeaderText = app.layout("id:history-header-graph-text");
    const repoVectorIcon = app.layout("id:project-icon-repo-scroll-repo");
    expect(graphHeader).not.toBeNull();
    expect(graphHeaderText).not.toBeNull();
    expect(repoVectorIcon).not.toBeNull();
    expect(graphHeader!.width).toBeGreaterThanOrEqual(54);
    expect(graphHeaderText!.height).toBeLessThanOrEqual(18);
    expect(repoVectorIcon!.width).toBe(16);
    expect(repoVectorIcon!.height).toBe(16);

    await app.press("id:commit-item-0000001");
    await app.waitFor("id:commit-file-src/components/item-1.tsx", { timeout: 5000 });

    const detailPanel = app.layout("id:commit-detail-panel");
    const detailScroll = app.layout("id:commit-detail-scroll");
    const changesArea = app.layout("id:changes-list-area");
    expect(detailPanel).not.toBeNull();
    expect(detailScroll).not.toBeNull();
    expect(changesArea).not.toBeNull();
    expect(detailPanel!.y + detailPanel!.height).toBeLessThanOrEqual(800);
    expect(detailScroll!.y + detailScroll!.height).toBeLessThanOrEqual(800);
    expect(changesArea!.y + changesArea!.height).toBeLessThanOrEqual(800);

    const file1Before = app.layout("id:commit-file-src/components/item-1.tsx");
    const file20Before = app.layout("id:commit-file-src/components/item-20.tsx");
    expect(file1Before).not.toBeNull();
    expect(file20Before).not.toBeNull();
    expect(file20Before!.clipped).toBe(true);

    await app.scroll("id:commit-detail-scroll", 450);

    const file1After = app.layout("id:commit-file-src/components/item-1.tsx");
    const file20After = app.layout("id:commit-file-src/components/item-20.tsx");
    expect(file1After!.y).toBeLessThan(file1Before!.y);
    expect(file20After!.clipped).toBe(false);

    const change25Before = app.layout("id:change-row-unstaged-src/dir24/file24.ts");
    expect(change25Before!.clipped).toBe(true);
    await app.scroll("id:changes-scroll", 700);
    const change25After = app.layout("id:change-row-unstaged-src/dir24/file24.ts");
    expect(change25After!.y).toBeLessThan(change25Before!.y);
  } finally {
    await removeDirRecursive(sandboxRoot);
  }
});

test("parseGitBranchesOutput 正确解析本地分支、上游追踪与远程分支并过滤 HEAD", () => {
  const raw = [
    "refs/heads/main\x1fmain\x1f \x1forigin/main\x1fa1b2c3d",
    "refs/heads/feat/ui\x1ffeat/ui\x1f*\x1forigin/feat/ui\x1fe4f5a6b",
    "refs/remotes/origin/HEAD\x1forigin/HEAD\x1f \x1f\x1fa1b2c3d",
    "refs/remotes/origin/main\x1forigin/main\x1f \x1f\x1fa1b2c3d",
    "refs/remotes/upstream/release/v2\x1fupstream/release/v2\x1f \x1f\x1f9988776",
  ].join("\n");

  const parsed = parseGitBranchesOutput(raw);
  expect(parsed.currentBranch).toBe("feat/ui");
  expect(parsed.isDetached).toBe(false);
  expect(parsed.local).toEqual([
    {
      name: "feat/ui",
      shortName: "feat/ui",
      kind: "local",
      isCurrent: true,
      upstream: "origin/feat/ui",
      commitShortHash: "e4f5a6b",
    },
    {
      name: "main",
      shortName: "main",
      kind: "local",
      isCurrent: false,
      upstream: "origin/main",
      commitShortHash: "a1b2c3d",
    },
  ]);
  expect(parsed.remote).toEqual([
    {
      name: "origin/main",
      shortName: "main",
      kind: "remote",
      isCurrent: false,
      upstream: null,
      remoteName: "origin",
      commitShortHash: "a1b2c3d",
    },
    {
      name: "upstream/release/v2",
      shortName: "release/v2",
      kind: "remote",
      isCurrent: false,
      upstream: null,
      remoteName: "upstream",
      commitShortHash: "9988776",
    },
  ]);
});

test("在 repo 上右键打开分支切换面板，支持搜索、检出分支与新建分支", async () => {
  const sandboxRoot = `/tmp/gitdock-branch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const projectDir = path.join(sandboxRoot, "Workspace");
  const repoA = path.join(projectDir, "service-a");
  const repoB = path.join(projectDir, "service-b");

  try {
    await createMockGitRepo(repoA, "ref: refs/heads/develop\n");
    await createMockGitRepo(repoB, "ref: refs/heads/main\n");

    let currentBranch = "develop";
    const recordedCommands: string[] = [];

    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1360,
      height: 800,
      storage: {
        "gitdock.projects.v1": JSON.stringify([
          { id: "p_ws", name: "Workspace", path: projectDir, collapsed: false },
        ]),
      },
      modules: {
        process: {
          run: (_cmd: string, args?: string[]) => {
            const joined = (args ?? []).join(" ");
            recordedCommands.push(joined);

            if (joined.includes(" for-each-ref ")) {
              const out = [
                `refs/heads/develop\x1fdevelop\x1f${currentBranch === "develop" ? "*" : " "}\x1forigin/develop\x1f1111111`,
                `refs/heads/main\x1fmain\x1f${currentBranch === "main" ? "*" : " "}\x1forigin/main\x1f2222222`,
                "refs/remotes/origin/HEAD\x1forigin/HEAD\x1f \x1f\x1f2222222",
                "refs/remotes/origin/main\x1forigin/main\x1f \x1f\x1f2222222",
                "refs/remotes/origin/release/v3\x1forigin/release/v3\x1f \x1f\x1f3333333",
              ];
              if (currentBranch !== "develop" && currentBranch !== "main") {
                out.push(`refs/heads/${currentBranch}\x1f${currentBranch}\x1f*\x1f\x1f4444444`);
              }
              return { code: 0, signal: null, stdout: out.join("\n"), stderr: "" };
            }

            if (joined.includes(" checkout -b ")) {
              const idx = (args ?? []).indexOf("-b");
              const nextName = (args ?? [])[idx + 1] ?? "feat/new";
              currentBranch = nextName;
              void fs.writeFile(path.join(repoA, ".git", "HEAD"), `ref: refs/heads/${nextName}\n`);
              return { code: 0, signal: null, stdout: "", stderr: `Switched to a new branch '${nextName}'` };
            }

            if (joined.includes(" checkout main")) {
              currentBranch = "main";
              void fs.writeFile(path.join(repoA, ".git", "HEAD"), "ref: refs/heads/main\n");
              return { code: 0, signal: null, stdout: "", stderr: "Switched to branch 'main'" };
            }

            if (joined.includes(" log ")) {
              return { code: 0, signal: null, stdout: "", stderr: "" };
            }

            if (joined.includes(" status --porcelain=v1 ")) {
              return { code: 0, signal: null, stdout: `## ${currentBranch}\0`, stderr: "" };
            }

            return { code: 0, signal: null, stdout: "", stderr: "" };
          },
        },
      },
    });

    await app.waitFor("id:repo-item-service-a", { timeout: 8000 });
    await app.press("id:repo-item-service-a");

    // 1. 在二级仓库 service-a 上右键，选择「切换分支…」
    await app.rightClick("id:repo-item-service-a");
    await app.chooseMenuItem("切换分支…");
    await app.waitFor("id:branch-manager-dialog", { timeout: 5000 });
    await app.waitFor("id:branch-row-local-main", { timeout: 5000 });

    const dialogTexts = app.texts();
    expect(dialogTexts).toContain("Git 分支 · service-a");
    expect(dialogTexts).toContain("本地分支 (2)");
    expect(dialogTexts).toContain("远程分支 (2)");
    expect(dialogTexts).toContain("origin/main");

    // 2. 搜索过滤分支后清除
    await app.type("id:branch-search-input", "release/v3");
    await app.waitFor("id:branch-row-local-main", { state: "gone", timeout: 3000 });
    expect(app.shows("id:branch-row-remote-origin/release/v3")).toBe(true);
    await app.press("id:clear-branch-search-btn");
    await app.waitFor("id:branch-row-local-main", { timeout: 3000 });

    // 3. 选中本地 main 分支并检出，完成后弹窗自动关闭且侧栏刷新
    await app.press("id:branch-row-local-main");
    await app.waitFor("id:branch-action-checkout", { timeout: 3000 });
    await app.press("id:branch-action-checkout");
    await app.waitFor("id:branch-manager-dialog", { state: "gone", timeout: 5000 });
    expect(recordedCommands.some((c) => c.endsWith(" checkout main"))).toBe(true);

    // 4. 从历史顶栏分支按钮再次打开并新建分支
    await app.press("id:history-branch-switcher-btn");
    await app.waitFor("id:branch-manager-dialog", { timeout: 5000 });
    await app.press("id:new-branch-trigger-btn");
    await app.waitFor("id:branch-inline-input", { timeout: 3000 });
    await app.type("id:branch-inline-input", "feat/right-click-branch");
    await app.press("id:branch-inline-confirm-btn");
    await app.waitFor("id:branch-manager-dialog", { state: "gone", timeout: 5000 });
    expect(
      recordedCommands.some((c) => c.includes(" checkout -b feat/right-click-branch")),
    ).toBe(true);
  } finally {
    await removeDirRecursive(sandboxRoot);
  }
});

test("提交历史条目右键菜单支持 Cherry-Pick、从此提交新建分支与新建标签", async () => {
  const sandboxRoot = `/tmp/gitdock-history-ctx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const repoDir = path.join(sandboxRoot, "history-repo");

  const normalHash = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const normalShort = "aaaaaaa";
  const mergeHash = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const mergeShort = "bbbbbbb";
  const parentA = "cccccccccccccccccccccccccccccccccccccccc";
  const parentB = "dddddddddddddddddddddddddddddddddddddddd";

  let currentBranch = "main";
  let tagDecorations: string[] = [];
  let cherryPickShouldConflict = false;
  let hasConflictStatus = false;
  const recordedCommands: string[] = [];

  try {
    await createMockGitRepo(repoDir, "ref: refs/heads/main\n");

    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1360,
      height: 800,
      storage: {
        "gitdock.projects.v1": JSON.stringify([
          { id: "p_hist", name: "HistoryProj", path: repoDir, collapsed: false },
        ]),
      },
      modules: {
        process: {
          run: async (_cmd: string, args?: string[]) => {
            const joined = (args ?? []).join(" ");
            recordedCommands.push(joined);

            if (joined.includes(" log ")) {
              const normalRefs = ["HEAD -> main", ...tagDecorations].join(", ");
              const logStdout = [
                `${normalHash}\x1f${normalShort}\x1f${parentA}\x1fshaoyun\x1fsy@example.com\x1f2026-12-07T18:00:00+08:00\x1f10 minutes ago\x1f${normalRefs}\x1ffeat: 支持提交右键菜单\x1e`,
                `${mergeHash}\x1f${mergeShort}\x1f${parentA} ${parentB}\x1fshaoyun\x1fsy@example.com\x1f2026-12-07T17:00:00+08:00\x1f1 hour ago\x1f\x1fMerge pull request #12\x1e`,
              ].join("\n");
              return { code: 0, signal: null, stdout: logStdout, stderr: "" };
            }

            if (joined.includes(" status --porcelain=v1 ")) {
              const statusLines = [`## ${currentBranch}`];
              if (hasConflictStatus) {
                statusLines.push("UU src/conflict.ts");
              }
              return { code: 0, signal: null, stdout: `${statusLines.join("\0")}\0`, stderr: "" };
            }

            if (joined.includes(" cherry-pick ")) {
              if (cherryPickShouldConflict) {
                hasConflictStatus = true;
                return {
                  code: 1,
                  signal: null,
                  stdout: "",
                  stderr: "CONFLICT (content): Merge conflict in src/conflict.ts",
                };
              }
              return { code: 0, signal: null, stdout: "[main 1234567] cherry-picked", stderr: "" };
            }

            if (joined.includes(" checkout -b ")) {
              const idx = (args ?? []).indexOf("-b");
              const nextName = (args ?? [])[idx + 1] ?? "feat/from-commit";
              currentBranch = nextName;
              await fs.writeFile(path.join(repoDir, ".git", "HEAD"), `ref: refs/heads/${nextName}\n`);
              return { code: 0, signal: null, stdout: "", stderr: `Switched to a new branch '${nextName}'` };
            }

            if (joined.includes(" branch ")) {
              return { code: 0, signal: null, stdout: "", stderr: "" };
            }

            if (joined.includes(" tag ")) {
              const tagFlagIdx = (args ?? []).indexOf("tag");
              const rest = (args ?? []).slice(tagFlagIdx + 1);
              let tagName = "";
              for (let i = 0; i < rest.length; i += 1) {
                const tok = rest[i];
                if (tok === "-a") continue;
                if (tok === "-m") {
                  i += 1;
                  continue;
                }
                tagName = tok;
                break;
              }
              if (tagName) {
                tagDecorations = [...tagDecorations, `tag: ${tagName}`];
              }
              return { code: 0, signal: null, stdout: "", stderr: "" };
            }

            return { code: 0, signal: null, stdout: "", stderr: "" };
          },
        },
      },
    });

    await app.waitFor("id:standalone-repo-HistoryProj", { timeout: 8000 });
    await app.press("id:standalone-repo-HistoryProj");
    await app.waitFor(`id:commit-item-${normalShort}`, { timeout: 8000 });
    await app.waitFor(`id:commit-item-${mergeShort}`, { timeout: 8000 });

    // 1. 右键打开菜单，验证三个菜单项文案准确
    await app.rightClick(`id:commit-item-${normalShort}`);
    const menuItems = app.menu();
    expect(menuItems?.map((m) => m.label)).toEqual([
      "Cherry-Pick",
      "从此提交新建分支…",
      "新建标签…",
    ]);

    // 2. 选择 Cherry-Pick（普通提交）
    app.onDialog(() => "Cherry-Pick");
    await app.chooseMenuItem("Cherry-Pick");
    await app.waitFor("id:history-action-status", { timeout: 5000 });
    expect(app.texts()).toContain(`已完成 Cherry-Pick：${normalShort}`);
    expect(recordedCommands.some((c) => c.endsWith(`cherry-pick ${normalHash}`))).toBe(true);

    // 3. 对合并提交执行 Cherry-Pick，验证传入 -m 1
    app.onDialog(() => "Cherry-Pick");
    await app.rightClick(`id:commit-item-${mergeShort}`);
    await app.chooseMenuItem("Cherry-Pick");
    await app.waitFor(`text:已完成 Cherry-Pick：${mergeShort}`, { timeout: 5000 });
    expect(recordedCommands.some((c) => c.endsWith(`cherry-pick -m 1 ${mergeHash}`))).toBe(true);

    // 4. Cherry-Pick 发生冲突时，显示冲突提示并刷新工作区展示冲突文件
    cherryPickShouldConflict = true;
    app.onDialog(() => "Cherry-Pick");
    await app.rightClick(`id:commit-item-${normalShort}`);
    await app.chooseMenuItem("Cherry-Pick");
    await app.waitFor("id:change-row-unstaged-src/conflict.ts", { timeout: 5000 });
    expect(
      app.texts().some((t) => t.includes("Cherry-Pick 发生冲突")),
    ).toBe(true);

    // 关闭顶部状态条
    await app.press("id:close-history-action-status-btn");
    await app.waitFor("id:history-action-status", { state: "gone", timeout: 3000 });

    // 5. 从此提交新建分支（默认创建后立即切换 -> checkout -b）
    await app.rightClick(`id:commit-item-${normalShort}`);
    await app.chooseMenuItem("从此提交新建分支…");
    await app.waitFor("id:commit-action-dialog", { timeout: 5000 });
    await app.type("id:commit-action-name-input", "feat/from-history");
    await app.press("id:commit-action-confirm-btn");
    await app.waitFor("id:commit-action-dialog", { state: "gone", timeout: 5000 });
    expect(
      recordedCommands.some((c) => c.endsWith(`checkout -b feat/from-history ${normalHash}`)),
    ).toBe(true);
    await app.waitFor(`text:已从 ${normalShort} 创建并切换到分支 feat/from-history`, { timeout: 5000 });

    // 6. 从此提交新建分支（取消勾选“创建后立即切换到该分支” -> git branch）
    await app.rightClick(`id:commit-item-${mergeShort}`);
    await app.chooseMenuItem("从此提交新建分支…");
    await app.waitFor("id:commit-action-dialog", { timeout: 5000 });
    await app.press("id:commit-branch-checkout-toggle");
    await app.type("id:commit-action-name-input", "feat/no-checkout");
    await app.press("id:commit-action-confirm-btn");
    await app.waitFor("id:commit-action-dialog", { state: "gone", timeout: 5000 });
    expect(
      recordedCommands.some((c) => c.endsWith(`branch feat/no-checkout ${mergeHash}`)),
    ).toBe(true);

    // 7. 新建标签（轻量标签）
    await app.rightClick(`id:commit-item-${normalShort}`);
    await app.chooseMenuItem("新建标签…");
    await app.waitFor("id:commit-action-dialog", { timeout: 5000 });
    await app.type("id:commit-action-name-input", "v0.2.0");
    await app.press("id:commit-action-confirm-btn");
    await app.waitFor("id:commit-action-dialog", { state: "gone", timeout: 5000 });
    expect(
      recordedCommands.some((c) => c.endsWith(`tag v0.2.0 ${normalHash}`)),
    ).toBe(true);
    await app.waitFor("text:v0.2.0", { timeout: 5000 });

    // 8. 新建标签（带说明的附注标签）
    await app.rightClick(`id:commit-item-${normalShort}`);
    await app.chooseMenuItem("新建标签…");
    await app.waitFor("id:commit-action-dialog", { timeout: 5000 });
    await app.type("id:commit-action-name-input", "v0.3.0");
    await app.type("id:commit-tag-message-input", "Release 0.3.0");
    await app.press("id:commit-action-confirm-btn");
    await app.waitFor("id:commit-action-dialog", { state: "gone", timeout: 5000 });
    expect(
      recordedCommands.some((c) => c.endsWith(`tag -a v0.3.0 -m Release 0.3.0 ${normalHash}`)),
    ).toBe(true);
    await app.waitFor("text:v0.3.0", { timeout: 5000 });
  } finally {
    await removeDirRecursive(sandboxRoot);
  }
});

test("提交历史列表列内容过长时严格裁切在列内不覆盖下一列", async () => {
  const sandboxRoot = `/tmp/gitdock-overflow-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const repoDir = path.join(sandboxRoot, "overflow-repo");

  const longCommitHash = "42d086942d086942d086942d086942d086942d08";
  const longCommitShort = "42d0869";
  const parentHash = "b8dee73b8dee73b8dee73b8dee73b8dee73b8dee";

  try {
    await createMockGitRepo(repoDir, "ref: refs/heads/idp-preview\n");

    const app = await open("./App.tsx", {
      platform: "macos",
      width: 960,
      height: 800,
      storage: {
        "gitdock.projects.v1": JSON.stringify([
          { id: "p_ov", name: "OverflowProj", path: repoDir, collapsed: false },
        ]),
      },
      modules: {
        process: {
          run: (_cmd: string, args?: string[]) => {
            const joined = (args ?? []).join(" ");
            if (joined.includes(" log ")) {
              const refs = [
                "HEAD -> idp-preview",
                "tag: v2026-12-01.sync.001",
                "origin/main",
                "origin/idp_sync_cycor",
                "origin/HEAD",
                "main",
              ].join(", ");
              const stdout = [
                `${longCommitHash}\x1f${longCommitShort}\x1f${parentHash}\x1fvery-long-author-name-example\x1fauthor@example.com\x1f2026-12-01T12:00:00+08:00\x1f11 months ago\x1f${refs}\x1ffeat(gateway): 超长提交说明与多引用标签测试，确保不会越界覆盖到下一列时间作者内容\x1e`,
                `${parentHash}\x1fb8dee73\x1f\x1fBeita\x1fbeita@example.com\x1f2026-11-30T12:00:00+08:00\x1f7 days ago\x1f\x1ffeat(gateway): base commit\x1e`,
              ].join("\n");
              return { code: 0, signal: null, stdout, stderr: "" };
            }
            if (joined.includes(" show -s ")) {
              return {
                code: 0,
                signal: null,
                stdout: "feat(gateway): 超长提交说明与多引用标签测试",
                stderr: "",
              };
            }
            if (joined.includes(" show ") && (joined.includes(" --numstat ") || joined.includes(" --name-status "))) {
              return { code: 0, signal: null, stdout: "", stderr: "" };
            }
            if (joined.includes(" status --porcelain=v1 ")) {
              return { code: 0, signal: null, stdout: "## idp-preview\0", stderr: "" };
            }
            return { code: 0, signal: null, stdout: "", stderr: "" };
          },
        },
      },
    });

    await app.waitFor("id:standalone-repo-OverflowProj", { timeout: 8000 });
    await app.press("id:standalone-repo-OverflowProj");
    await app.waitFor(`id:commit-item-${longCommitShort}`, { timeout: 8000 });
    await app.waitFor(`id:commit-refs-more-${longCommitShort}`, { timeout: 5000 });

    expect(app.texts()).toContain("+3");

    const historyPane = app.layout("id:git-history-pane");
    const subjectCell = app.layout(`id:commit-subject-cell-${longCommitShort}`);
    const dateCell = app.layout(`id:commit-date-${longCommitShort}`);
    const authorCell = app.layout(`id:commit-author-${longCommitShort}`);
    const hashCell = app.layout(`id:commit-hash-${longCommitShort}`);

    expect(historyPane).not.toBeNull();
    expect(subjectCell).not.toBeNull();
    expect(dateCell).not.toBeNull();
    expect(authorCell).not.toBeNull();
    expect(hashCell).not.toBeNull();

    // 各列严格不重叠、不越界，且右三列单行不折行
    expect(subjectCell!.x + subjectCell!.width).toBeLessThanOrEqual(dateCell!.x);
    expect(dateCell!.x + dateCell!.width).toBeLessThanOrEqual(authorCell!.x);
    expect(authorCell!.x + authorCell!.width).toBeLessThanOrEqual(hashCell!.x);
    expect(hashCell!.x + hashCell!.width).toBeLessThanOrEqual(
      historyPane!.x + historyPane!.width,
    );
    expect(dateCell!.height).toBeLessThanOrEqual(20);
    expect(authorCell!.height).toBeLessThanOrEqual(20);
    expect(hashCell!.height).toBeLessThanOrEqual(20);

    // 点击该提交后，详情面板展示完整引用（含被行内折叠的 origin/idp_sync_cycor）
    await app.press(`id:commit-item-${longCommitShort}`);
    await app.waitFor("id:commit-detail-refs", { timeout: 5000 });
    expect(app.texts()).toContain("origin/idp_sync_cycor");
  } finally {
    await removeDirRecursive(sandboxRoot);
  }
});

test("suggestNextTagName 正确根据日期与序列号规则生成推荐标签", () => {
  const today = new Date(2026, 11, 7); // 2026-12-07

  // 1. 同时含日期与序列号：日期变化重置为 001（保持原位数），同日递增
  expect(suggestNextTagName("v2026-12-01.sync.001", today)).toBe("v2026-12-07.sync.001");
  expect(suggestNextTagName("v2026-11-25.kong.006", today)).toBe("v2026-12-07.kong.001");
  expect(suggestNextTagName("v20261201-release-05", today)).toBe("v20261207-release-01");
  expect(suggestNextTagName("v2026-12-07.sync.001", today)).toBe("v2026-12-07.sync.002");
  expect(suggestNextTagName("v2026-12-07.sync.009", today)).toBe("v2026-12-07.sync.010");
  expect(suggestNextTagName("v2026-12-07.sync.999", today)).toBe("v2026-12-07.sync.1000");
  expect(suggestNextTagName("v2026-12-07-1", today)).toBe("v2026-12-07-2");

  // 2. 仅含日期（无尾部序号）：跨天更新日期，同日不重复推荐
  expect(suggestNextTagName("v2026-12-01.sync", today)).toBe("v2026-12-07.sync");
  expect(suggestNextTagName("release-2026-12-01", today)).toBe("release-2026-12-07");
  expect(suggestNextTagName("v2026.12.01", today)).toBe("v2026.12.07");
  expect(suggestNextTagName("deploy_2026_12_01", today)).toBe("deploy_2026_12_07");
  expect(suggestNextTagName("release-2026-12-07", today)).toBeNull();

  // 3. 仅含尾部序号（无日期）：序号 +1
  expect(suggestNextTagName("sync.001", today)).toBe("sync.002");
  expect(suggestNextTagName("kong-09", today)).toBe("kong-10");
  expect(suggestNextTagName("deploy_003", today)).toBe("deploy_004");

  // 4. 不符合日期与序号规则（如 SemVer 或纯文本）：不推荐
  expect(suggestNextTagName("v1.0.0", today)).toBeNull();
  expect(suggestNextTagName("1.2.3", today)).toBeNull();
  expect(suggestNextTagName("release-alpha", today)).toBeNull();
  expect(suggestNextTagName("", today)).toBeNull();
});

test("新建标签弹窗支持基于最近标签自动推荐名称及推送标签到远程", async () => {
  const sandboxRoot = `/tmp/gitdock-tag-suggest-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const repoDir = path.join(sandboxRoot, "tag-repo");

  const commitA = "1111111111111111111111111111111111111111";
  const shortA = "1111111";
  const commitB = "2222222222222222222222222222222222222222";
  const shortB = "2222222";
  const commitC = "3333333333333333333333333333333333333333";
  const shortC = "3333333";

  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const expectedSuggestedTag = `v${todayStr}.sync.001`;

  const recordedCommands: string[] = [];
  let createdTagsOnA: string[] = [];
  let pushShouldFail = false;

  try {
    await createMockGitRepo(repoDir, "ref: refs/heads/main\n");

    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1360,
      height: 800,
      storage: {
        "gitdock.projects.v1": JSON.stringify([
          { id: "p_tag", name: "TagProj", path: repoDir, collapsed: false },
        ]),
      },
      modules: {
        process: {
          run: (_cmd: string, args?: string[]) => {
            const joined = (args ?? []).join(" ");
            recordedCommands.push(joined);

            if (joined.includes(" log ")) {
              const aRefs = ["HEAD -> main", ...createdTagsOnA.map((t) => `tag: ${t}`)].join(", ");
              const logStdout = [
                `${commitA}\x1f${shortA}\x1f${commitB}\x1fshaoyun\x1fsy@example.com\x1f2026-12-07T18:00:00+08:00\x1f10 minutes ago\x1f${aRefs}\x1ffeat: date+seq commit\x1e`,
                `${commitB}\x1f${shortB}\x1f${commitC}\x1fshaoyun\x1fsy@example.com\x1f2026-12-07T17:00:00+08:00\x1f1 hour ago\x1f\x1ffeat: semver commit\x1e`,
                `${commitC}\x1f${shortC}\x1f\x1fshaoyun\x1fsy@example.com\x1f2026-12-07T16:00:00+08:00\x1f2 hours ago\x1f\x1fchore: no tag commit\x1e`,
              ].join("\n");
              return { code: 0, signal: null, stdout: logStdout, stderr: "" };
            }

            if (joined.includes(" status --porcelain=v1 ")) {
              return { code: 0, signal: null, stdout: "## main\0", stderr: "" };
            }

            if (joined.includes(" describe --tags --abbrev=0 ")) {
              const targetHash = (args ?? []).at(-1);
              if (targetHash === commitA) {
                return { code: 0, signal: null, stdout: "v2026-12-01.sync.001\n", stderr: "" };
              }
              if (targetHash === commitB) {
                return { code: 0, signal: null, stdout: "v1.0.0\n", stderr: "" };
              }
              return { code: 128, signal: null, stdout: "", stderr: "fatal: No names found" };
            }

            if (joined.includes(" tag --points-at ")) {
              if (joined.includes("v2026-12-01.sync.001")) {
                return { code: 0, signal: null, stdout: "v2026-12-01.sync.001\n", stderr: "" };
              }
              if (joined.includes("v1.0.0")) {
                return { code: 0, signal: null, stdout: "v1.0.0\n", stderr: "" };
              }
              return { code: 0, signal: null, stdout: "", stderr: "" };
            }

            if ((args ?? []).includes("remote") && !(args ?? []).includes("push")) {
              return { code: 0, signal: null, stdout: "origin\n", stderr: "" };
            }

            if (joined.includes(" push ")) {
              if (pushShouldFail) {
                return { code: 1, signal: null, stdout: "", stderr: "remote rejected tag push" };
              }
              return { code: 0, signal: null, stdout: "", stderr: "" };
            }

            if (joined.includes(" tag ")) {
              const idx = (args ?? []).indexOf("tag");
              const tagName = (args ?? [])[idx + 1];
              const hash = (args ?? [])[idx + 2];
              if (hash === commitA && tagName) {
                createdTagsOnA = [...createdTagsOnA, tagName];
              }
              return { code: 0, signal: null, stdout: "", stderr: "" };
            }

            return { code: 0, signal: null, stdout: "", stderr: "" };
          },
        },
      },
    });

    await app.waitFor("id:standalone-repo-TagProj", { timeout: 8000 });
    await app.press("id:standalone-repo-TagProj");
    await app.waitFor(`id:commit-item-${shortA}`, { timeout: 8000 });

    // 场景 A：commitA 最近标签为 v2026-12-01.sync.001 -> 自动预填推荐名并支持勾选推送
    await app.rightClick(`id:commit-item-${shortA}`);
    await app.chooseMenuItem("新建标签…");
    await app.waitFor("id:commit-action-dialog", { timeout: 5000 });
    await app.waitFor("id:commit-last-tag-hint", { timeout: 5000 });
    expect(app.texts()).toContain("最近标签：");
    expect(app.texts()).toContain("v2026-12-01.sync.001");

    // 勾选“创建后推送标签到远程”后按钮变为“创建并推送”，不输入直接点提交即可使用推荐 Tag
    await app.press("id:commit-tag-push-toggle");
    expect(app.texts()).toContain("创建并推送");
    await app.press("id:commit-action-confirm-btn");
    await app.waitFor("id:commit-action-dialog", { state: "gone", timeout: 5000 });

    expect(
      recordedCommands.some((c) => c.endsWith(`tag ${expectedSuggestedTag} ${commitA}`)),
    ).toBe(true);
    expect(
      recordedCommands.some((c) => c.endsWith(`push origin refs/tags/${expectedSuggestedTag}`)),
    ).toBe(true);
    await app.waitFor(`text:已在 ${shortA} 创建标签 ${expectedSuggestedTag}，已推送到 origin`, {
      timeout: 5000,
    });

    // 场景 B：commitB 最近标签为 v1.0.0（不匹配日期与序号规则）-> 显示最近标签但不预填，且推送失败给出提示
    await app.rightClick(`id:commit-item-${shortB}`);
    await app.chooseMenuItem("新建标签…");
    await app.waitFor("id:commit-action-dialog", { timeout: 5000 });
    await app.waitFor("id:commit-last-tag-hint", { timeout: 5000 });
    expect(app.texts()).toContain("v1.0.0");

    // 未预填时直接点创建会拦截并提示输入标签名
    await app.press("id:commit-action-confirm-btn");
    await app.waitFor("id:commit-action-error", { timeout: 3000 });
    expect(app.texts()).toContain("请输入标签名称");

    // 手动输入标签并勾选推送，模拟远程推送失败：本地创建成功并关闭弹窗，历史横幅展示推送失败
    pushShouldFail = true;
    await app.type("id:commit-action-name-input", "release.001");
    await app.press("id:commit-tag-push-toggle");
    await app.press("id:commit-action-confirm-btn");
    await app.waitFor("id:commit-action-dialog", { state: "gone", timeout: 5000 });
    await app.waitFor("id:history-action-status", { timeout: 5000 });
    expect(
      app.texts().some((t) => t.includes(`已在 ${shortB} 创建标签 release.001，但推送到远程失败`)),
    ).toBe(true);

    // 场景 C：commitC 无历史标签 -> 不显示最近标签提示
    await app.rightClick(`id:commit-item-${shortC}`);
    await app.chooseMenuItem("新建标签…");
    await app.waitFor("id:commit-action-dialog", { timeout: 5000 });
    await app.press("id:commit-action-confirm-btn");
    await app.waitFor("id:commit-action-error", { timeout: 3000 });
    expect(app.shows("id:commit-last-tag-hint")).toBe(false);
    await app.press("id:commit-action-cancel-btn");
    await app.waitFor("id:commit-action-dialog", { state: "gone", timeout: 3000 });
  } finally {
    await removeDirRecursive(sandboxRoot);
  }
});

test("变更与提交栏可通过关闭按钮收起，并从历史顶部按钮重新打开", async () => {
  const sandboxRoot = `/tmp/gitdock-toggle-pane-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const repoDir = path.join(sandboxRoot, "toggle-repo");

  try {
    await createMockGitRepo(repoDir, "ref: refs/heads/main\n");

    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1360,
      height: 800,
      storage: {
        "gitdock.projects.v1": JSON.stringify([
          { id: "p_toggle", name: "toggle-repo", path: repoDir, collapsed: false },
        ]),
      },
    });

    await app.waitFor("id:standalone-repo-toggle-repo", { timeout: 8000 });
    await app.press("id:standalone-repo-toggle-repo");
    await app.waitFor("id:git-changes-pane", { timeout: 5000 });
    expect(app.shows("id:open-changes-pane-btn")).toBe(false);
    expect(app.shows("id:close-changes-pane-btn")).toBe(true);

    await app.press("id:close-changes-pane-btn");
    await app.waitFor("id:open-changes-pane-btn", { timeout: 3000 });
    expect(app.shows("id:git-changes-pane")).toBe(false);

    await app.press("id:open-changes-pane-btn");
    await app.waitFor("id:git-changes-pane", { timeout: 3000 });
    expect(app.shows("id:open-changes-pane-btn")).toBe(false);
  } finally {
    await removeDirRecursive(sandboxRoot);
  }
});

test("历史顶部下拉可选择分支仅查看其提交记录且不 checkout", async () => {
  const sandboxRoot = `/tmp/gitdock-scope-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const repoDir = path.join(sandboxRoot, "scope-repo");
  const recordedCommands: string[] = [];
  const mainHash = "1".repeat(40);
  const featHash = "2".repeat(40);

  try {
    await createMockGitRepo(repoDir, "ref: refs/heads/main\n");

    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1360,
      height: 800,
      storage: {
        "gitdock.projects.v1": JSON.stringify([
          { id: "p_scope", name: "scope-repo", path: repoDir, collapsed: false },
        ]),
      },
      modules: {
        process: {
          run: (_cmd: string, args?: string[]) => {
            const joined = (args ?? []).join(" ");
            recordedCommands.push(joined);

            if (joined.includes(" for-each-ref ")) {
              const out = [
                "refs/heads/main\x1fmain\x1f*\x1f\x1f1111111",
                "refs/heads/feat/x\x1ffeat/x\x1f \x1f\x1f2222222",
                "refs/remotes/origin/release\x1forigin/release\x1f \x1f\x1f3333333",
              ];
              return { code: 0, signal: null, stdout: out.join("\n"), stderr: "" };
            }
            if (joined.includes(" log ")) {
              const onFeat = joined.includes(" feat/x --");
              const hash = onFeat ? featHash : mainHash;
              const subject = onFeat ? "feat: 在 feat/x 上的提交" : "chore: main 上的提交";
              return {
                code: 0,
                signal: null,
                stdout: `${hash}\x1f${hash.slice(0, 7)}\x1f\x1fshaoyun\x1fa@b.c\x1f2026-12-07T10:00:00+08:00\x1f1 hour ago\x1f\x1f${subject}\x1e`,
                stderr: "",
              };
            }
            if (joined.includes(" status --porcelain=v1 ")) {
              return { code: 0, signal: null, stdout: "## main\0", stderr: "" };
            }
            return { code: 0, signal: null, stdout: "", stderr: "" };
          },
        },
      },
    });

    await app.waitFor("id:standalone-repo-scope-repo", { timeout: 8000 });
    await app.press("id:standalone-repo-scope-repo");
    await app.waitFor("text:chore: main 上的提交", { timeout: 5000 });

    await app.press("id:history-scope-btn");
    const labels = (app.menu() ?? []).map((m) => m.label);
    expect(labels).toContain("当前分支");
    expect(labels).toContain("全部分支");
    expect(labels).toContain("feat/x");
    expect(labels).toContain("远程分支 > origin/release");

    await app.chooseMenuItem("feat/x");
    await app.waitFor("text:feat: 在 feat/x 上的提交", { timeout: 5000 });
    expect(recordedCommands.some((c) => c.includes(" log ") && c.includes(" feat/x --"))).toBe(true);
    expect(recordedCommands.some((c) => c.includes(" checkout "))).toBe(false);

    await app.press("id:history-scope-btn");
    await app.chooseMenuItem("当前分支");
    await app.waitFor("text:chore: main 上的提交", { timeout: 5000 });
  } finally {
    await removeDirRecursive(sandboxRoot);
  }
});

test("parseGitStatusPorcelainV2Z 正确解析分支同步状态、工作区分类计数、重命名、冲突与游离 HEAD", () => {
  expect(parseGitStatusPorcelainV2Z("")).toBeNull();
  expect(parseGitStatusPorcelainV2Z("# branch.oid 1234567\0")).toBeNull();

  const dirtyOut = [
    "# branch.oid 0123456789abcdef0123456789abcdef01234567",
    "# branch.head idp-preview",
    "# branch.upstream origin/idp-preview",
    "# branch.ab +2 -3",
    "1 .M N... 100644 100644 100644 111 111 src/a.ts",
    "1 MM N... 100644 100644 100644 111 222 src/b.ts",
    "2 R. N... 100644 100644 100644 111 111 R100 src/new.ts",
    "src/old.ts",
    "u UU N... 100644 100644 100644 100644 111 222 333 src/conflict.ts",
    "? notes/todo.md",
    "! dist/out.js",
    "",
  ].join("\0");

  const parsed = parseGitStatusPorcelainV2Z(dirtyOut);
  expect(parsed).not.toBeNull();
  expect(parsed).toMatchObject({
    branch: "idp-preview",
    isDetached: false,
    status: {
      headOid: "0123456789abcdef0123456789abcdef01234567",
      upstream: "origin/idp-preview",
      ahead: 2,
      behind: 3,
      stagedCount: 2,
      unstagedCount: 2,
      untrackedCount: 1,
      conflictCount: 1,
      totalChangedFiles: 5,
    },
  });
  expect(parsed!.status.worktreeSignature.length).toBe(8);

  const stagedOnlyOut = [
    "# branch.oid 0123456789abcdef0123456789abcdef01234567",
    "# branch.head idp-preview",
    "# branch.upstream origin/idp-preview",
    "# branch.ab +2 -3",
    "1 M. N... 100644 100644 100644 111 222 src/a.ts",
    "",
  ].join("\0");
  const unstagedOnlyOut = [
    "# branch.oid 0123456789abcdef0123456789abcdef01234567",
    "# branch.head idp-preview",
    "# branch.upstream origin/idp-preview",
    "# branch.ab +2 -3",
    "1 .M N... 100644 100644 100644 111 222 src/a.ts",
    "",
  ].join("\0");
  expect(parseGitStatusPorcelainV2Z(stagedOnlyOut)!.status.worktreeSignature).not.toBe(
    parseGitStatusPorcelainV2Z(unstagedOnlyOut)!.status.worktreeSignature,
  );

  const cleanOut = [
    "# branch.oid 0123456789abcdef0123456789abcdef01234567",
    "# branch.head main",
    "# branch.upstream origin/main",
    "# branch.ab +0 -0",
    "",
  ].join("\0");
  expect(parseGitStatusPorcelainV2Z(cleanOut)).toEqual({
    branch: "main",
    isDetached: false,
    status: {
      headOid: "0123456789abcdef0123456789abcdef01234567",
      upstream: "origin/main",
      ahead: 0,
      behind: 0,
      stagedCount: 0,
      unstagedCount: 0,
      untrackedCount: 0,
      conflictCount: 0,
      totalChangedFiles: 0,
      worktreeSignature: "",
    },
  });

  const detachedOut = [
    "# branch.oid abcdef1234567890abcdef1234567890abcdef12",
    "# branch.head (detached)",
    "",
  ].join("\0");
  expect(parseGitStatusPorcelainV2Z(detachedOut)).toMatchObject({
    branch: "@abcdef1",
    isDetached: true,
  });

  const initialOut = [
    "# branch.oid (initial)",
    "# branch.head feat/init",
    "",
  ].join("\0");
  expect(parseGitStatusPorcelainV2Z(initialOut)).toMatchObject({
    branch: "feat/init",
    isDetached: false,
    status: {
      headOid: null,
    },
  });
});

test("侧边栏双位置显示分支同步与工作区变更状态，并支持定时轮询、静默同步、后台暂停与折叠跳过", async () => {
  const sandboxRoot = `/tmp/gitdock-monitor-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const idpProject = path.join(sandboxRoot, "idp");
  const serviceRepo = path.join(idpProject, "idp-service");
  const cleanRepo = path.join(idpProject, "idp-clean");
  const collapsedProject = path.join(sandboxRoot, "collapsed-group");
  const hiddenRepo = path.join(collapsedProject, "hidden-repo");
  const soloRepo = path.join(sandboxRoot, "solo-app");

  const statusCommands: Array<{ repoPath: string; joined: string }> = [];
  let serviceMutated = false;
  let cleanHasUntracked = false;

  try {
    await createMockGitRepo(serviceRepo, "ref: refs/heads/idp-preview\n");
    await createMockGitRepo(cleanRepo, "ref: refs/heads/main\n");
    await createMockGitRepo(hiddenRepo, "ref: refs/heads/dev\n");
    await createMockGitRepo(soloRepo, "ref: refs/heads/main\n");

    const presetProjects = [
      { id: "p_idp", name: "idp", path: idpProject, collapsed: false },
      { id: "p_collapsed", name: "collapsed-group", path: collapsedProject, collapsed: true },
      { id: "p_solo", name: "solo-app", path: soloRepo, collapsed: false },
    ];

    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1360,
      height: 800,
      clock: {},
      storage: {
        "gitdock.projects.v1": JSON.stringify(presetProjects),
      },
      modules: {
        process: {
          run: (_cmd: string, args?: string[]) => {
            const list = args ?? [];
            const joined = list.join(" ");
            const cIdx = list.indexOf("-C");
            const repoPath = cIdx >= 0 ? (list[cIdx + 1] ?? "") : "";

            if (joined.includes("status --porcelain=v2")) {
              statusCommands.push({ repoPath, joined });
              if (repoPath === serviceRepo) {
                if (!serviceMutated) {
                  return {
                    code: 0,
                    signal: null,
                    stdout: [
                      "# branch.oid 1111111111111111111111111111111111111111",
                      "# branch.head idp-preview",
                      "# branch.upstream origin/idp-preview",
                      "# branch.ab +2 -3",
                      "1 A. N... 100644 100644 100644 111 111 src/staged.ts",
                      "1 .M N... 100644 100644 100644 111 111 src/m1.ts",
                      "1 .M N... 100644 100644 100644 111 111 src/m2.ts",
                      "u UU N... 100644 100644 100644 100644 111 222 333 src/conflict.ts",
                      "? todo.md",
                      "",
                    ].join("\0"),
                    stderr: "",
                  };
                }
                return {
                  code: 0,
                  signal: null,
                  stdout: [
                    "# branch.oid 2222222222222222222222222222222222222222",
                    "# branch.head feat/hotfix",
                    "# branch.upstream origin/feat/hotfix",
                    "# branch.ab +0 -0",
                    "1 .M N... 100644 100644 100644 111 111 src/hotfix.ts",
                    "",
                  ].join("\0"),
                  stderr: "",
                };
              }

              if (repoPath === cleanRepo) {
                const lines = [
                  "# branch.oid 3333333333333333333333333333333333333333",
                  "# branch.head main",
                  "# branch.upstream origin/main",
                  "# branch.ab +0 -0",
                ];
                if (cleanHasUntracked) {
                  lines.push("? new-file.txt");
                }
                lines.push("");
                return { code: 0, signal: null, stdout: lines.join("\0"), stderr: "" };
              }

              if (repoPath === hiddenRepo) {
                return {
                  code: 0,
                  signal: null,
                  stdout: [
                    "# branch.oid 4444444444444444444444444444444444444444",
                    "# branch.head dev",
                    "# branch.upstream origin/dev",
                    "# branch.ab +0 -1",
                    "1 M. N... 100644 100644 100644 111 111 README.md",
                    "",
                  ].join("\0"),
                  stderr: "",
                };
              }

              if (repoPath === soloRepo) {
                return {
                  code: 0,
                  signal: null,
                  stdout: [
                    "# branch.oid 5555555555555555555555555555555555555555",
                    "# branch.head main",
                    "# branch.upstream origin/main",
                    "# branch.ab +1 -0",
                    "1 .M N... 100644 100644 100644 111 111 index.ts",
                    "",
                  ].join("\0"),
                  stderr: "",
                };
              }
            }

            if (repoPath === serviceRepo && joined.includes(" log ")) {
              const hash = serviceMutated ? "2".repeat(40) : "1".repeat(40);
              const subject = serviceMutated ? "fix: hotfix 提交" : "feat: 初始提交";
              return {
                code: 0,
                signal: null,
                stdout: `${hash}\x1f${hash.slice(0, 7)}\x1f\x1fshaoyun\x1fa@b.c\x1f2026-12-07T10:00:00+08:00\x1f1 hour ago\x1f\x1f${subject}\x1e`,
                stderr: "",
              };
            }

            if (repoPath === serviceRepo && joined.includes(" status --porcelain=v1 ")) {
              if (!serviceMutated) {
                return {
                  code: 0,
                  signal: null,
                  stdout: "## idp-preview...origin/idp-preview [ahead 2, behind 3]\0 M src/m1.ts\0",
                  stderr: "",
                };
              }
              return {
                code: 0,
                signal: null,
                stdout: "## feat/hotfix...origin/feat/hotfix\0 M src/hotfix.ts\0",
                stderr: "",
              };
            }

            if (repoPath === serviceRepo && joined.includes(" diff --numstat ")) {
              return {
                code: 0,
                signal: null,
                stdout: serviceMutated ? "5\t1\tsrc/hotfix.ts\0" : "2\t0\tsrc/m1.ts\0",
                stderr: "",
              };
            }

            return { code: 0, signal: null, stdout: "", stderr: "" };
          },
        },
      },
    });

    await app.waitFor("id:repo-branch-sync-idp-service", { timeout: 8000 });
    await app.waitFor("id:repo-changes-badge-idp-service", { timeout: 8000 });
    await app.waitFor("id:repo-branch-ahead-solo-app", { timeout: 8000 });
    await app.waitFor("id:repo-changes-unstaged-solo-app", { timeout: 8000 });

    // 验证所有轻量状态检查均使用 --no-optional-locks 与 -unormal
    expect(statusCommands.length).toBeGreaterThan(0);
    expect(
      statusCommands.every(
        (c) => c.joined.includes("--no-optional-locks") && c.joined.includes("-unormal"),
      ),
    ).toBe(true);

    // 验证双位置徽标内容与干净仓库零多余徽标
    expect(app.shows("id:repo-branch-behind-idp-service")).toBe(true);
    expect(app.shows("id:repo-branch-ahead-idp-service")).toBe(true);
    expect(app.shows("id:repo-changes-conflict-idp-service")).toBe(true);
    expect(app.shows("id:repo-changes-staged-idp-service")).toBe(true);
    expect(app.shows("id:repo-changes-unstaged-idp-service")).toBe(true);
    expect(app.shows("id:repo-changes-untracked-idp-service")).toBe(true);
    expect(app.texts()).toContain("↓3");
    expect(app.texts()).toContain("↑2");
    expect(app.texts()).toContain("!1");
    expect(app.texts()).toContain("?1");

    expect(app.shows("id:repo-branch-sync-idp-clean")).toBe(false);
    expect(app.shows("id:repo-changes-badge-idp-clean")).toBe(false);

    // 折叠分组中的仓库不应被后台探测
    expect(statusCommands.some((c) => c.repoPath === hiddenRepo)).toBe(false);

    // 验证上方同步徽标与下方变更徽标的相对位置和侧边栏边界
    const sidebarLayout = app.layout("id:sidebar-root")!;
    const syncLayout = app.layout("id:repo-branch-sync-idp-service")!;
    const changesLayout = app.layout("id:repo-changes-badge-idp-service")!;
    expect(syncLayout.y).toBeLessThan(changesLayout.y);
    expect(syncLayout.x + syncLayout.width).toBeLessThanOrEqual(
      sidebarLayout.x + sidebarLayout.width + 1,
    );
    expect(changesLayout.x + changesLayout.width).toBeLessThanOrEqual(
      sidebarLayout.x + sidebarLayout.width + 1,
    );

    // 选中 idp-service 后，推进定时轮询应捕获外部变更并静默同步右侧列表
    await app.press("id:repo-item-idp-service");
    await app.waitFor("text:m1.ts", { timeout: 5000 });

    serviceMutated = true;
    await app.clock!.runFor(21_000);
    await app.waitFor("text:feat/hotfix", { timeout: 5000 });
    await app.waitFor("id:repo-branch-sync-idp-service", { state: "gone", timeout: 5000 });
    await app.waitFor("text:hotfix.ts", { timeout: 5000 });
    expect(app.texts()).toContain("fix: hotfix 提交");

    // 切入后台后不应继续定时执行 git status；回到前台后立即刷新
    await app.setLifecycle("background");
    const countInBackground = statusCommands.length;
    await app.clock!.runFor(90_000);
    expect(statusCommands.length).toBe(countInBackground);

    cleanHasUntracked = true;
    await app.setLifecycle("active");
    await app.waitFor("id:repo-changes-untracked-idp-clean", { timeout: 5000 });

    // 展开原本折叠的分组后应立即探测其仓库状态
    await app.press("id:project-toggle-collapsed-group");
    await app.waitFor("id:repo-branch-behind-hidden-repo", { timeout: 5000 });
    expect(app.shows("id:repo-changes-staged-hidden-repo")).toBe(true);
  } finally {
    await removeDirRecursive(sandboxRoot);
  }
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let b = 0; b < 8; b++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(4 + 4 + data.length + 4);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  const crcInput = chunk.subarray(4, 8 + data.length);
  view.setUint32(8 + data.length, crc32(crcInput), false);
  return chunk;
}

/** 生成指定尺寸与 RGBA 颜色的合法最小 PNG 字节数组，用于测试真实解码与尺寸识别 */
function createTestPngBytes(
  width: number,
  height: number,
  rgba: [number, number, number, number],
): Uint8Array {
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowStride = 1 + width * 4;
  const raw = new Uint8Array(rowStride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowStride;
    raw[rowStart] = 0; // filter type 0
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 4;
      raw[px] = rgba[0];
      raw[px + 1] = rgba[1];
      raw[px + 2] = rgba[2];
      raw[px + 3] = rgba[3];
    }
  }

  // zlib stored block（zlib header 2B + block header 5B + raw + adler32 4B）
  const zlibData = new Uint8Array(2 + 5 + raw.length + 4);
  zlibData[0] = 0x78;
  zlibData[1] = 0x01;
  zlibData[2] = 0x01; // final stored block
  const len = raw.length;
  zlibData[3] = len & 0xff;
  zlibData[4] = (len >>> 8) & 0xff;
  const nlen = (~len) & 0xffff;
  zlibData[5] = nlen & 0xff;
  zlibData[6] = (nlen >>> 8) & 0xff;
  zlibData.set(raw, 7);
  const adler = adler32(raw);
  new DataView(zlibData.buffer).setUint32(7 + raw.length, adler, false);

  const ihdrChunk = makePngChunk("IHDR", ihdr);
  const idatChunk = makePngChunk("IDAT", zlibData);
  const iendChunk = makePngChunk("IEND", new Uint8Array(0));

  const out = new Uint8Array(
    signature.length + ihdrChunk.length + idatChunk.length + iendChunk.length,
  );
  let offset = 0;
  for (const part of [signature, ihdrChunk, idatChunk, iendChunk]) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

test("图片格式识别、体积格式化与体积变化计算工具正确工作", () => {
  expect(getImageMimeType("assets/logo.png")).toBe("image/png");
  expect(getImageMimeType("docs/PREVIEW.JPG")).toBe("image/jpeg");
  expect(getImageMimeType("photo.jpeg")).toBe("image/jpeg");
  expect(getImageMimeType("icons/app.svg")).toBe("image/svg+xml");
  expect(getImageMimeType("anim/spin.webp")).toBe("image/webp");
  expect(getImageMimeType("anim/loader.gif")).toBe("image/gif");
  expect(getImageMimeType("photo/img.heic")).toBe("image/heic");
  expect(getImageMimeType("img/a.avif")).toBe("image/avif");
  expect(getImageMimeType("src/App.tsx")).toBeNull();
  expect(getImageMimeType("v1.0/readme")).toBeNull();
  expect(getImageMimeType("noext.")).toBeNull();
  expect(getImageMimeType(".gitignore")).toBeNull();

  expect(isImageFilePath("assets/logo.PNG")).toBe(true);
  expect(isImageFilePath("data/model.bin")).toBe(false);

  expect(formatByteSize(512)).toBe("512 B");
  expect(formatByteSize(2048)).toBe("2.0 KB");
  expect(formatByteSize(1.5 * 1024 * 1024)).toBe("1.50 MB");

  expect(formatByteSizeDelta(1024, 3072)).toBe("+2.0 KB");
  expect(formatByteSizeDelta(4096, 2048)).toBe("-2.0 KB");
  expect(formatByteSizeDelta(100, 100)).toBe("体积不变");
  expect(formatByteSizeDelta(null, 100)).toBeNull();
});

test("loadFileDiff 对未跟踪图片、空图片及非图片二进制文件返回正确结构", async () => {
  const sandboxRoot = `/tmp/gitdock-imgsvc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const repoDir = path.join(sandboxRoot, "img-repo");
  const urlsToRevoke: string[] = [];

  try {
    await createMockGitRepo(repoDir, "ref: refs/heads/main\n");
    await fs.mkdir(path.join(repoDir, "assets"), { recursive: true });

    const pngBytes = createTestPngBytes(4, 4, [255, 0, 0, 255]);
    const svgContent = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="#2563EB"/></svg>\n';
    await fs.writeFile(path.join(repoDir, "assets", "untracked.png"), pngBytes);
    await fs.writeFile(path.join(repoDir, "assets", "empty.png"), new Uint8Array(0));
    await fs.writeFile(path.join(repoDir, "assets", "new.svg"), svgContent);

    const pngPayload = await loadFileDiff(repoDir, {
      id: "untracked:assets/untracked.png",
      path: "assets/untracked.png",
      section: "untracked",
      kind: "untracked",
      code: "U",
      added: null,
      deleted: 0,
      isBinary: true,
    });
    expect(pngPayload.kind).toBe("image");
    if (pngPayload.kind === "image") {
      if (pngPayload.image.after?.url) urlsToRevoke.push(pngPayload.image.after.url);
      expect(pngPayload.image.mimeType).toBe("image/png");
      expect(pngPayload.image.isSvg).toBe(false);
      expect(pngPayload.image.before).toBeNull();
      expect(pngPayload.image.after?.url?.startsWith("blob:")).toBe(true);
      expect(pngPayload.image.after?.byteSize).toBe(pngBytes.byteLength);
    }

    const emptyPayload = await loadFileDiff(repoDir, {
      id: "untracked:assets/empty.png",
      path: "assets/empty.png",
      section: "untracked",
      kind: "untracked",
      code: "U",
      added: 0,
      deleted: 0,
      isBinary: false,
    });
    expect(emptyPayload.kind).toBe("image");
    if (emptyPayload.kind === "image") {
      expect(emptyPayload.image.after?.url).toBeNull();
      expect(emptyPayload.image.after?.error).toContain("0 B");
    }

    const svgPayload = await loadFileDiff(repoDir, {
      id: "untracked:assets/new.svg",
      path: "assets/new.svg",
      section: "untracked",
      kind: "untracked",
      code: "U",
      added: 1,
      deleted: 0,
      isBinary: false,
    });
    expect(svgPayload.kind).toBe("image");
    if (svgPayload.kind === "image") {
      if (svgPayload.image.after?.url) urlsToRevoke.push(svgPayload.image.after.url);
      expect(svgPayload.image.isSvg).toBe(true);
      expect(svgPayload.image.textDiff).toContain("#2563EB");
    }

    const binPayload = await loadFileDiff(repoDir, {
      id: "unstaged:data.bin",
      path: "data.bin",
      section: "unstaged",
      kind: "modified",
      code: "M",
      added: null,
      deleted: null,
      isBinary: true,
    });
    expect(binPayload).toEqual({
      kind: "text",
      content: "二进制文件，不支持文本 Diff 预览。",
    });
  } finally {
    for (const url of urlsToRevoke) {
      URL.revokeObjectURL(url);
    }
    await removeDirRecursive(sandboxRoot);
  }
});

test("对比弹窗支持图片预览、并排/切换对比、SVG 图片与文本 Diff 切换及列表图片标识", async () => {
  const sandboxRoot = `/tmp/gitdock-img-ui-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const repoDir = path.join(sandboxRoot, "img-ui-repo");

  try {
    await createMockGitRepo(repoDir, "ref: refs/heads/main\n");
    await fs.mkdir(path.join(repoDir, "assets"), { recursive: true });

    const pngBefore = createTestPngBytes(8, 8, [239, 68, 68, 255]);
    const pngAfter = createTestPngBytes(16, 16, [59, 130, 246, 255]);
    const pngRemoved = createTestPngBytes(6, 6, [16, 185, 129, 255]);
    const svgBefore = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="12" fill="#111111"/></svg>\n';
    const svgAfter = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="12" fill="#2563EB"/></svg>\n';

    // 工作区文件（用于 readWorktreeImageSide）
    await fs.writeFile(path.join(repoDir, "assets", "logo.png"), pngAfter);
    await fs.writeFile(path.join(repoDir, "assets", "new.png"), pngAfter);
    await fs.writeFile(path.join(repoDir, "assets", "badge.svg"), svgAfter);
    await fs.writeFile(path.join(repoDir, "raw.bin"), new Uint8Array([0, 7, 8, 0, 9]));

    const oidLogoV1 = "1111111111111111111111111111111111111111";
    const oidLogoV2 = "2222222222222222222222222222222222222222";
    const oidOldPng = "3333333333333333333333333333333333333333";
    const oidSvgV1 = "4444444444444444444444444444444444444444";

    const encoder = new TextEncoder();
    const blobStore: Record<string, Uint8Array> = {
      [oidLogoV1]: pngBefore,
      [oidLogoV2]: pngAfter,
      [oidOldPng]: pngRemoved,
      [oidSvgV1]: encoder.encode(svgBefore),
    };
    const specToOid: Record<string, string> = {
      ":0:assets/logo.png": oidLogoV1,
      ":0:assets/old.png": oidOldPng,
      ":0:assets/badge.svg": oidSvgV1,
      "2222222222222222222222222222222222222222^1:assets/logo.png": oidLogoV1,
      "2222222222222222222222222222222222222222:assets/logo.png": oidLogoV2,
    };

    const unpackDirsUsed = new Set<string>();
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1360,
      height: 800,
      storage: {
        "gitdock.projects.v1": JSON.stringify([
          { id: "p_img", name: "img-ui-repo", path: repoDir, collapsed: false },
        ]),
        "gitdock.changesViewMode.v1": "flat",
      },
      modules: {
        process: {
          run: async (_cmd: string, args?: string[], options?: { cwd?: string }) => {
            const list = args ?? [];
            const joined = list.join(" ");

            if (joined.includes(" log ")) {
              const items = [
                "2222222222222222222222222222222222222222\x1f2222222\x1f1111111111111111111111111111111111111111\x1fUI Tester\x1fui@example.com\x1f2026-12-08T10:00:00+08:00\x1f1 hour ago\x1fHEAD -> main\x1fstyle: update logo image\x1e",
                "1111111111111111111111111111111111111111\x1f1111111\x1f\x1fUI Tester\x1fui@example.com\x1f2026-12-08T09:00:00+08:00\x1f2 hours ago\x1f\x1fchore: base images\x1e",
              ];
              return { code: 0, signal: null, stdout: items.join("\n"), stderr: "" };
            }

            if (joined.includes(" show -s --format=%B ")) {
              return { code: 0, signal: null, stdout: "style: update logo image\n", stderr: "" };
            }

            if (joined.includes(" show ") && joined.includes(" --numstat ")) {
              return { code: 0, signal: null, stdout: "-\t-\tassets/logo.png\0", stderr: "" };
            }

            if (joined.includes(" show ") && joined.includes(" --name-status ")) {
              return { code: 0, signal: null, stdout: "M\0assets/logo.png\0", stderr: "" };
            }

            if (joined.includes(" status --porcelain=v1 ")) {
              return {
                code: 0,
                signal: null,
                stdout: [
                  "## main",
                  " M assets/logo.png",
                  " D assets/old.png",
                  " M assets/badge.svg",
                  " M raw.bin",
                  "?? assets/new.png",
                  "",
                ].join("\0"),
                stderr: "",
              };
            }

            if (joined.includes(" diff --numstat ")) {
              return {
                code: 0,
                signal: null,
                stdout: [
                  "-\t-\tassets/logo.png",
                  "-\t-\tassets/old.png",
                  "1\t1\tassets/badge.svg",
                  "-\t-\traw.bin",
                  "",
                ].join("\0"),
                stderr: "",
              };
            }

            if (joined.includes(" diff -- assets/badge.svg")) {
              return {
                code: 0,
                signal: null,
                stdout: [
                  "diff --git a/assets/badge.svg b/assets/badge.svg",
                  "@@ -1 +1 @@",
                  `-${svgBefore.trim()}`,
                  `+${svgAfter.trim()}`,
                ].join("\n"),
                stderr: "",
              };
            }

            if (joined.includes(" rev-parse --verify --quiet ")) {
              const spec = list[list.length - 1] ?? "";
              const oid = specToOid[spec];
              if (!oid) return { code: 1, signal: null, stdout: "", stderr: "" };
              return { code: 0, signal: null, stdout: `${oid}\n`, stderr: "" };
            }

            if (joined.includes(" rev-parse --absolute-git-dir")) {
              return { code: 0, signal: null, stdout: `${path.join(repoDir, ".git")}\n`, stderr: "" };
            }

            if (joined.includes(" cat-file -t ")) {
              const oid = list[list.length - 1] ?? "";
              return blobStore[oid]
                ? { code: 0, signal: null, stdout: "blob\n", stderr: "" }
                : { code: 1, signal: null, stdout: "", stderr: "" };
            }

            if (joined.includes(" cat-file -s ")) {
              const oid = list[list.length - 1] ?? "";
              const data = blobStore[oid];
              return data
                ? { code: 0, signal: null, stdout: `${data.byteLength}\n`, stderr: "" }
                : { code: 1, signal: null, stdout: "", stderr: "" };
            }

            if (list.includes("unpack-file")) {
              const oid = list[list.length - 1] ?? "";
              const data = blobStore[oid];
              const targetDir = options?.cwd ?? "/tmp";
              if (!data) {
                return { code: 128, signal: null, stdout: "", stderr: "missing blob" };
              }
              unpackDirsUsed.add(targetDir);
              const fileName = `.merge_file_${oid.slice(0, 6)}_${Date.now()}`;
              await fs.writeFile(path.join(targetDir, fileName), data);
              return { code: 0, signal: null, stdout: `${fileName}\n`, stderr: "" };
            }

            return { code: 0, signal: null, stdout: "", stderr: "" };
          },
        },
      },
    });

    await app.waitFor("id:standalone-repo-img-ui-repo", { timeout: 8000 });
    await app.press("id:standalone-repo-img-ui-repo");
    await app.waitFor("text:未暂存的变更", { timeout: 8000 });

    // 列表右侧二进制图片显示「图片」，非图片二进制显示「二进制」
    const listTexts = app.texts();
    expect(listTexts).toContain("图片");
    expect(listTexts).toContain("二进制");

    // 1. 未跟踪新增 PNG：单图预览
    await app.press("id:diff-trigger-untracked-assets/new.png");
    await app.waitFor("id:diff-preview-dialog", { timeout: 5000 });
    await app.waitFor("id:diff-image-after", { timeout: 5000 });
    expect(app.texts()).toContain("新增");
    expect(app.shows("id:diff-image-before")).toBe(false);
    expect(app.texts()).not.toContain("二进制文件，不支持文本 Diff 预览。");
    await app.press("id:close-diff-dialog-btn");
    await app.waitFor("id:diff-preview-dialog", { state: "gone", timeout: 3000 });

    // 2. 已修改 PNG：并排对比 + 切换对比
    await app.press("id:diff-trigger-unstaged-assets/logo.png");
    await app.waitFor("id:diff-preview-dialog", { timeout: 5000 });
    await app.waitFor("id:diff-image-before", { timeout: 5000 });
    await app.waitFor("id:diff-image-after", { timeout: 5000 });
    expect(app.texts()).toContain("并排对比");
    expect(app.texts()).toContain("切换对比");

    await app.press("id:diff-compare-mode-toggle");
    await app.waitFor("id:diff-image-toggle-before", { timeout: 3000 });
    expect(app.shows("id:diff-image-after")).toBe(true);
    expect(app.shows("id:diff-image-before")).toBe(false);

    await app.press("id:diff-image-toggle-before");
    await app.waitFor("id:diff-image-before", { timeout: 3000 });
    expect(app.shows("id:diff-image-after")).toBe(false);

    await app.press("id:close-diff-dialog-btn");
    await app.waitFor("id:diff-preview-dialog", { state: "gone", timeout: 3000 });

    // 3. 已删除 PNG：单图预览（变更前）
    await app.press("id:diff-trigger-unstaged-assets/old.png");
    await app.waitFor("id:diff-preview-dialog", { timeout: 5000 });
    await app.waitFor("id:diff-image-before", { timeout: 5000 });
    expect(app.texts()).toContain("已删除");
    expect(app.shows("id:diff-image-after")).toBe(false);
    await app.press("id:close-diff-dialog-btn");
    await app.waitFor("id:diff-preview-dialog", { state: "gone", timeout: 3000 });

    // 4. SVG 图片：默认图片预览，并可切换到文本 Diff
    await app.press("id:diff-trigger-unstaged-assets/badge.svg");
    await app.waitFor("id:diff-preview-dialog", { timeout: 5000 });
    await app.waitFor("id:diff-image-preview", { timeout: 5000 });
    expect(app.shows("id:diff-tab-image")).toBe(true);
    expect(app.shows("id:diff-tab-text")).toBe(true);

    await app.press("id:diff-tab-text");
    await app.waitFor("id:diff-scroll", { timeout: 3000 });
    expect(app.shows("id:diff-image-preview")).toBe(false);

    await app.press("id:diff-tab-image");
    await app.waitFor("id:diff-image-preview", { timeout: 3000 });
    await app.press("id:close-diff-dialog-btn");
    await app.waitFor("id:diff-preview-dialog", { state: "gone", timeout: 3000 });

    // 5. 非图片二进制文件仍提示不支持文本 Diff
    await app.press("id:diff-trigger-unstaged-raw.bin");
    await app.waitFor("id:diff-preview-dialog", { timeout: 5000 });
    await app.waitFor("text:二进制文件，不支持文本 Diff 预览。", { timeout: 3000 });
    await app.press("id:close-diff-dialog-btn");
    await app.waitFor("id:diff-preview-dialog", { state: "gone", timeout: 3000 });

    // 6. 历史提交中的图片对比
    await app.press("text:style: update logo image");
    await app.waitFor("id:commit-detail-panel", { timeout: 5000 });
    await app.waitFor("id:commit-file-assets/logo.png", { timeout: 5000 });
    await app.press("id:commit-file-assets/logo.png");
    await app.waitFor("id:diff-preview-dialog", { timeout: 5000 });
    await app.waitFor("id:diff-image-before", { timeout: 5000 });
    await app.waitFor("id:diff-image-after", { timeout: 5000 });
    await app.press("id:close-diff-dialog-btn");
    await app.waitFor("id:diff-preview-dialog", { state: "gone", timeout: 3000 });

    // 验证所有 unpack-file 临时文件均已被清理
    expect(unpackDirsUsed.size).toBeGreaterThan(0);
    for (const dir of unpackDirsUsed) {
      const entries = await fs.readdir(dir);
      expect(entries.some((name) => name.startsWith(".merge_file_"))).toBe(false);
    }
  } finally {
    await removeDirRecursive(sandboxRoot);
  }
});

test("左侧项目列表支持拖动排序并持久化顺序", async () => {
  const sandboxRoot = `/tmp/gitdock-reorder-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const projectAlpha = path.join(sandboxRoot, "ReorderAlpha");
  const projectBeta = path.join(sandboxRoot, "ReorderBeta");
  const projectGamma = path.join(sandboxRoot, "ReorderGamma");

  try {
    await createMockGitRepo(projectAlpha, "ref: refs/heads/main\n");
    await createMockGitRepo(projectBeta, "ref: refs/heads/main\n");
    await createMockGitRepo(projectGamma, "ref: refs/heads/main\n");

    const presetProjects = [
      { id: "p_alpha", name: "ReorderAlpha", path: projectAlpha, collapsed: false },
      { id: "p_beta", name: "ReorderBeta", path: projectBeta, collapsed: false },
      { id: "p_gamma", name: "ReorderGamma", path: projectGamma, collapsed: false },
    ];

    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1360,
      height: 800,
      storage: {
        "gitdock.projects.v1": JSON.stringify(presetProjects),
      },
    });

    await app.waitFor("id:project-group-ReorderAlpha", { timeout: 8000 });
    await app.waitFor("id:project-group-ReorderGamma", { timeout: 8000 });

    const alphaBefore = app.layout("id:project-group-ReorderAlpha");
    const gammaBefore = app.layout("id:project-group-ReorderGamma");
    expect(alphaBefore).not.toBeNull();
    expect(gammaBefore).not.toBeNull();
    expect(alphaBefore!.y).toBeLessThan(gammaBefore!.y);

    const startY = alphaBefore!.y + alphaBefore!.height / 2;
    const endY = gammaBefore!.y + gammaBefore!.height * 0.8;
    await app.drag("id:project-group-ReorderAlpha", { x: 0, y: endY - startY });

    await app.waitUntil(() => {
      const alpha = app.layout("id:project-group-ReorderAlpha");
      const gamma = app.layout("id:project-group-ReorderGamma");
      return Boolean(alpha && gamma && gamma.y < alpha.y);
    }, { timeout: 3000 });

    const saved = JSON.parse(app.storage()["gitdock.projects.v1"] ?? "[]") as Array<{ id: string }>;
    expect(saved.map((item) => item.id)).toEqual(["p_beta", "p_gamma", "p_alpha"]);

    await app.press("id:standalone-repo-ReorderAlpha");
    await app.waitFor("text:ReorderAlpha", { timeout: 3000 });
  } finally {
    await removeDirRecursive(sandboxRoot);
  }
});

test("右侧变更栏按钮默认图标加文字，窄栏时按语义收起次要文字", async () => {
  const sandboxRoot = `/tmp/gitdock-changes-btns-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const repoDir = path.join(sandboxRoot, "btn-repo");

  try {
    await createMockGitRepo(repoDir, "ref: refs/heads/main\n");

    const wideApp = await open("./App.tsx", {
      platform: "macos",
      width: 1360,
      height: 800,
      storage: {
        "gitdock.projects.v1": JSON.stringify([
          { id: "p_btn", name: "btn-repo", path: repoDir, collapsed: false },
        ]),
        "gitdock.changesWidth.v1": "380",
      },
    });

    await appWaitSelect(wideApp, "btn-repo");
    expect(wideApp.texts()).toContain("目录");
    expect(wideApp.texts()).toContain("拉取");
    expect(wideApp.texts()).toContain("提交并推送");
    expect(wideApp.texts()).toContain("推送");
    expect(wideApp.shows("id:toggle-changes-view-btn")).toBe(true);
    expect(wideApp.shows("id:pull-btn")).toBe(true);
    expect(wideApp.shows("id:refresh-changes-btn")).toBe(true);
    expect(wideApp.shows("id:close-changes-pane-btn")).toBe(true);

    const narrowApp = await open("./App.tsx", {
      platform: "macos",
      width: 1360,
      height: 800,
      storage: {
        "gitdock.projects.v1": JSON.stringify([
          { id: "p_btn", name: "btn-repo", path: repoDir, collapsed: false },
        ]),
        "gitdock.changesWidth.v1": "300",
      },
    });

    await appWaitSelect(narrowApp, "btn-repo");
    const narrowTexts = narrowApp.texts();
    expect(narrowTexts).not.toContain("目录");
    expect(narrowTexts).not.toContain("平铺");
    expect(narrowTexts).not.toContain("拉取");
    expect(narrowTexts).not.toContain("提交并推送");
    expect(narrowTexts).toContain("提交");
    expect(narrowApp.shows("id:toggle-changes-view-btn")).toBe(true);
    expect(narrowApp.shows("id:pull-btn")).toBe(true);
    expect(narrowApp.shows("id:commit-push-btn")).toBe(true);
    expect(narrowApp.shows("id:push-btn")).toBe(true);
    expect(narrowApp.shows("id:refresh-changes-btn")).toBe(true);
    expect(narrowApp.shows("id:close-changes-pane-btn")).toBe(true);
  } finally {
    await removeDirRecursive(sandboxRoot);
  }
});

async function appWaitSelect(
  app: Awaited<ReturnType<typeof open>>,
  repoName: string,
): Promise<void> {
  await app.waitFor(`id:standalone-repo-${repoName}`, { timeout: 8000 });
  await app.press(`id:standalone-repo-${repoName}`);
  await app.waitFor("id:commit-btn", { timeout: 5000 });
}

test("macOS 关闭主窗体后点击 Dock 可重新打开主窗体并保留状态", async () => {
  const sandboxRoot = `/tmp/gitdock-reopen-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const repoDir = path.join(sandboxRoot, "reopen-repo");

  try {
    await createMockGitRepo(repoDir, "ref: refs/heads/main\n");

    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1360,
      height: 800,
      storage: {
        "gitdock.projects.v1": JSON.stringify([
          { id: "p_reopen", name: "reopen-repo", path: repoDir, collapsed: false },
        ]),
      },
    });

    await appWaitSelect(app, "reopen-repo");
    expect(app.windowIds()).toEqual(["main"]);

    await app.window("main").pressClose();
    expect(app.quit()).toBe(false);
    expect(app.windowIds()).toEqual([]);
    expect(app.window("main").state()).toBeNull();

    await app.reopen();
    expect(app.windowIds()).toEqual(["main"]);
    expect(app.window("main").state()).not.toBeNull();
    await app.waitFor("id:commit-btn", { timeout: 5000 });
    await app.waitFor("id:standalone-repo-reopen-repo", { timeout: 5000 });

    await app.window("main").pressClose();
    expect(app.quit()).toBe(false);
    expect(app.windowIds()).toEqual([]);
    expect(app.window("main").state()).toBeNull();

    await app.reopen();
    expect(app.windowIds()).toEqual(["main"]);
    expect(app.window("main").state()).not.toBeNull();
    await app.waitFor("id:commit-btn", { timeout: 5000 });
    await app.waitFor("id:standalone-repo-reopen-repo", { timeout: 5000 });
  } finally {
    await removeDirRecursive(sandboxRoot);
  }
});
