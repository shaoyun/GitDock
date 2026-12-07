import fs from "fs/promises";
import path from "path";
import process from "process";
import type { RepoInfo } from "../types";

export interface GitBranchResult {
  branch: string;
  isDetached: boolean;
}

const HEX_HASH_RE = /^[0-9a-f]{40,64}$/i;

/**
 * 解析 .git/HEAD 文件内容，提取分支名与是否为游离 HEAD 状态。
 */
export function parseGitHeadContent(content: string): GitBranchResult {
  const trimmed = content.trim();
  if (!trimmed) {
    return { branch: "HEAD", isDetached: true };
  }

  const headsPrefix = "ref: refs/heads/";
  if (trimmed.startsWith(headsPrefix)) {
    const branch = trimmed.slice(headsPrefix.length).trim();
    return {
      branch: branch || "HEAD",
      isDetached: false,
    };
  }

  const refPrefix = "ref: ";
  if (trimmed.startsWith(refPrefix)) {
    const refName = trimmed.slice(refPrefix.length).trim();
    return {
      branch: refName || "HEAD",
      isDetached: false,
    };
  }

  if (HEX_HASH_RE.test(trimmed)) {
    return {
      branch: `@${trimmed.slice(0, 7)}`,
      isDetached: true,
    };
  }

  return {
    branch: trimmed,
    isDetached: true,
  };
}

/**
 * 解析仓库下的真实 gitdir 路径（兼容普通 .git 目录以及 worktree/submodule 的 .git 文件）。
 */
export async function resolveGitDir(repoPath: string): Promise<string | null> {
  const dotGitPath = path.join(repoPath, ".git");
  let dotGitStat;
  try {
    dotGitStat = await fs.stat(dotGitPath);
  } catch {
    return null;
  }

  if (dotGitStat.isDirectory()) {
    return dotGitPath;
  }

  if (dotGitStat.isFile()) {
    try {
      const content = await fs.readFile(dotGitPath, "utf8");
      const firstLine = content.split(/\r?\n/)[0]?.trim() ?? "";
      const prefix = "gitdir:";
      if (firstLine.toLowerCase().startsWith(prefix)) {
        const rawTarget = firstLine.slice(prefix.length).trim();
        if (!rawTarget) return null;
        return path.isAbsolute(rawTarget)
          ? rawTarget
          : path.resolve(repoPath, rawTarget);
      }
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * 读取指定仓库的当前分支。
 * 优先直接读取 <gitDir>/HEAD（毫秒级、不拉起子进程），仅在游离 HEAD 或读取失败时轻量调用 git。
 */
export async function readRepoBranch(repoPath: string): Promise<GitBranchResult | null> {
  const gitDir = await resolveGitDir(repoPath);
  if (!gitDir) {
    return null;
  }

  const headPath = path.join(gitDir, "HEAD");
  try {
    const headContent = await fs.readFile(headPath, "utf8");
    const parsed = parseGitHeadContent(headContent);

    if (parsed.isDetached) {
      // 游离 HEAD 时尝试匹配精确 tag，让副标题更具可读性
      try {
        const tagRes = await process.run(
          "git",
          ["-C", repoPath, "describe", "--tags", "--exact-match"],
          { timeoutMs: 2000 },
        );
        if (tagRes.code === 0) {
          const tag = tagRes.stdout.trim();
          if (tag) {
            return { branch: tag, isDetached: true };
          }
        }
      } catch {
        // 忽略 git 命令失败，保留短 commit SHA
      }
    }

    return parsed;
  } catch {
    // HEAD 文件不可读时回退调用 git rev-parse
    try {
      const res = await process.run(
        "git",
        ["-C", repoPath, "rev-parse", "--abbrev-ref", "HEAD"],
        { timeoutMs: 2000 },
      );
      if (res.code === 0) {
        const name = res.stdout.trim();
        if (name === "HEAD") {
          const shaRes = await process.run(
            "git",
            ["-C", repoPath, "rev-parse", "--short=7", "HEAD"],
            { timeoutMs: 2000 },
          );
          const shortSha = shaRes.code === 0 ? shaRes.stdout.trim() : "";
          return {
            branch: shortSha ? `@${shortSha}` : "HEAD",
            isDetached: true,
          };
        }
        return { branch: name || "HEAD", isDetached: false };
      }
    } catch {
      return { branch: "未知分支", isDetached: false };
    }
  }

  return { branch: "未知分支", isDetached: false };
}

/**
 * 扫描项目文件夹：若文件夹本身就是 Git 仓库则直接纳入，同时继续扫描其直接子目录中的 Git 仓库。
 */
export async function scanProjectFolder(folderPath: string): Promise<RepoInfo[]> {
  let rootStat;
  try {
    rootStat = await fs.stat(folderPath);
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "ENOENT") {
      throw new Error(`文件夹不存在：${folderPath}`);
    }
    if (code === "ERR_ACCESS_DENIED") {
      throw new Error(`没有权限读取文件夹：${folderPath}`);
    }
    throw new Error(`无法访问文件夹：${folderPath}`);
  }

  if (!rootStat.isDirectory()) {
    throw new Error(`路径不是文件夹：${folderPath}`);
  }

  // 检查所选项目文件夹本身是否就是一个 Git 仓库
  const selfBranch = await readRepoBranch(folderPath);
  const selfRepo: RepoInfo | null = selfBranch
    ? {
        id: folderPath,
        name: path.basename(folderPath) || folderPath,
        path: folderPath,
        branch: selfBranch.branch,
        isDetached: selfBranch.isDetached,
      }
    : null;

  const entries = await fs.readdir(folderPath, { withFileTypes: true });
  const candidateDirs: { name: string; fullPath: string }[] = [];

  for (const entry of entries) {
    if (entry.name.startsWith(".")) {
      continue;
    }
    const fullPath = path.join(folderPath, entry.name);
    if (entry.isDirectory()) {
      candidateDirs.push({ name: entry.name, fullPath });
      continue;
    }
    // 兼容指向文件夹的符号链接
    try {
      const st = await fs.stat(fullPath);
      if (st.isDirectory()) {
        candidateDirs.push({ name: entry.name, fullPath });
      }
    } catch {
      // 损坏的符号链接或无法访问的条目直接跳过
    }
  }

  // 分批并发检查子目录，避免一次性打开过多文件描述符
  const BATCH_SIZE = 16;
  const subRepos: RepoInfo[] = [];

  for (let i = 0; i < candidateDirs.length; i += BATCH_SIZE) {
    const batch = candidateDirs.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      batch.map(async ({ name, fullPath }): Promise<RepoInfo | null> => {
        const branchInfo = await readRepoBranch(fullPath);
        if (!branchInfo) {
          return null;
        }
        return {
          id: fullPath,
          name,
          path: fullPath,
          branch: branchInfo.branch,
          isDetached: branchInfo.isDetached,
        };
      }),
    );

    for (const repo of results) {
      if (repo) {
        subRepos.push(repo);
      }
    }
  }

  subRepos.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  return selfRepo ? [selfRepo, ...subRepos] : subRepos;
}
