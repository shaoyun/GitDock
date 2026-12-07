import fs from "fs/promises";
import path from "path";
import { expect, open, test } from "nsh/test";
import { buildCompactChangeTree } from "./src/services/changeTree";
import { buildCommitGraphLayout } from "./src/services/gitGraphLayout";
import {
  cleanGitOutput,
  parseCommitFilesOutput,
  parseGitLogOutput,
  parseGitNumstatZ,
  parseGitStatusPorcelainZ,
  parseRefDecorations,
} from "./src/services/gitRepoService";
import { parseGitHeadContent } from "./src/services/gitScanner";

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
  const sandboxRoot = `/tmp/projectlabs-test-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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
        "projectlabs.projects.v1": JSON.stringify(presetProjects),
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
  const sandboxRoot = `/tmp/projectlabs-add-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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
  const sandboxRoot = `/tmp/projectlabs-selfrepo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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
        "projectlabs.projects.v1": JSON.stringify(presetProjects),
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
  const sandboxRoot = `/tmp/projectlabs-gitviews-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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
        "projectlabs.projects.v1": JSON.stringify([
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
    expect(historyTexts).toContain("🏷 v0.1.0");
    expect(historyTexts).toContain("chore: 初始化项目仓库");
    expect(app.shows("id:commit-graph-bbbbbbb")).toBe(true);
    expect(app.shows("id:commit-graph-ddddddd")).toBe(true);
    expect(app.shows("id:commit-detail-panel")).toBe(false);

    // 默认展示当前分支（首次 git log 不含 --all），可切换全部分支 / 当前分支
    expect(historyTexts).toContain("当前分支");
    const initialLogCmds = recordedCommands.filter((c) => c.includes(" log "));
    expect(initialLogCmds.length).toBeGreaterThanOrEqual(1);
    expect(initialLogCmds.every((c) => !c.includes(" --all "))).toBe(true);

    await app.press("id:toggle-all-branches-btn");
    await app.waitFor("text:全部分支", { timeout: 3000 });
    expect(recordedCommands.some((c) => c.includes(" log ") && c.includes(" --all "))).toBe(true);

    await app.press("id:toggle-all-branches-btn");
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
  const sandboxRoot = `/tmp/projectlabs-pull-pq-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const repoDir = path.join(sandboxRoot, "idp-repo");

  const pqWarnings = [
    "** WARNING: connection is not using a post-quantum key exchange algorithm.**",
    '** This session may be vulnerable to "store now, decrypt later" attacks.**',
    "** The server may need to be upgraded. See https://www.openssh.com/pq.html**",
  ].join("\n");

  try {
    await createMockGitRepo(repoDir, "ref: refs/heads/idp-preview\n");

    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1360,
      height: 800,
      storage: {
        "projectlabs.projects.v1": JSON.stringify([
          { id: "p_idp", name: "idp-repo", path: repoDir, collapsed: false },
        ]),
      },
      modules: {
        process: {
          run: (_cmd: string, args?: string[]) => {
            const joined = (args ?? []).join(" ");

            if (joined.includes(" log ")) {
              return { code: 0, signal: null, stdout: "", stderr: "" };
            }

            if (joined.includes(" status --porcelain=v1 ")) {
              return { code: 0, signal: null, stdout: "## idp-preview\0", stderr: "" };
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

    await app.press("id:pull-btn");
    await app.waitFor("id:action-status-banner", { timeout: 5000 });

    const texts = app.texts();
    expect(texts.some((t) => t.includes("post-quantum"))).toBe(false);
    expect(
      texts.some((t) =>
        t.includes("当前分支 idp-preview 尚未关联上游分支，且远程 origin 不存在同名分支"),
      ),
    ).toBe(true);
  } finally {
    await removeDirRecursive(sandboxRoot);
  }
});

test("提交详情与变更列表在内容溢出时边界不超出窗口且可正常滚动", async () => {
  const sandboxRoot = `/tmp/projectlabs-scroll-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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
        "projectlabs.projects.v1": JSON.stringify([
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
