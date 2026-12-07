import fs from "fs/promises";
import path from "path";
import process from "process";
import type {
  GitChangesSummary,
  GitCommitDetail,
  GitCommitFileStat,
  GitCommitItem,
  GitFileChange,
  GitFileChangeKind,
  GitRefBadge,
} from "../types";

const MAX_UNTRACKED_STAT_BYTES = 2 * 1024 * 1024;
const MAX_DIFF_PREVIEW_LINES = 500;

const OPENSSH_PQ_WARNING_PATTERNS = [
  /^\*\*\s*WARNING:\s*connection is not using a post-quantum/i,
  /^\*\*\s*This session may be vulnerable to/i,
  /^\*\*\s*The server may need to be upgraded\./i,
  /^\*\*\s*See\s+https?:\/\/[^\s]*openssh/i,
];

/**
 * 过滤 Git 命令输出中的 OpenSSH 后量子密钥交换非致命警告，保留真正的操作消息或错误信息。
 */
export function cleanGitOutput(raw: string): string {
  if (!raw) return "";
  return raw
    .split(/\r?\n/)
    .filter((line) => {
      const trimmed = line.trim();
      if (!trimmed) return false;
      return !OPENSSH_PQ_WARNING_PATTERNS.some((pattern) => pattern.test(trimmed));
    })
    .join("\n")
    .trim();
}

async function execGit(
  repoPath: string,
  args: string[],
  timeoutMs = 15_000,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const res = await process.run(
    "git",
    ["-c", "core.quotepath=false", "-C", repoPath, ...args],
    { timeoutMs },
  );
  return {
    code: res.code ?? -1,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

/**
 * 解析 git log %D 装饰引用字符串（例如 "HEAD -> main, origin/main, tag: v1.0.0"）。
 */
export function parseRefDecorations(raw: string): GitRefBadge[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  const parts = trimmed.split(",").map((s) => s.trim()).filter(Boolean);
  const badges: GitRefBadge[] = [];

  for (const part of parts) {
    if (part.startsWith("tag:")) {
      const tagName = part.slice(4).trim();
      if (tagName) {
        badges.push({ name: tagName, kind: "tag" });
      }
      continue;
    }

    const headArrowIdx = part.indexOf("->");
    if (headArrowIdx !== -1) {
      const targetBranch = part.slice(headArrowIdx + 2).trim();
      if (targetBranch) {
        badges.push({ name: targetBranch, kind: "head" });
      }
      continue;
    }

    if (part === "HEAD") {
      badges.push({ name: "HEAD", kind: "head" });
      continue;
    }

    if (part.includes("/")) {
      badges.push({ name: part, kind: "remote" });
      continue;
    }

    badges.push({ name: part, kind: "branch" });
  }

  return badges;
}

/**
 * 解析带 \x1e / \x1f 分隔符的 git log 输出（兼容 9 字段含 parents 与旧 8 字段格式）。
 */
export function parseGitLogOutput(stdout: string): GitCommitItem[] {
  if (!stdout.trim()) return [];
  const records = stdout.split("\x1e");
  const commits: GitCommitItem[] = [];

  for (const rec of records) {
    const clean = rec.replace(/^\r?\n+/, "");
    if (!clean) continue;
    const fields = clean.split("\x1f");
    if (fields.length < 8) continue;

    let hash: string;
    let shortHash: string;
    let parentsRaw = "";
    let authorName: string;
    let authorEmail: string;
    let dateIso: string;
    let relativeDate: string;
    let refsRaw: string;
    let subject: string;

    if (fields.length >= 9) {
      [hash, shortHash, parentsRaw, authorName, authorEmail, dateIso, relativeDate, refsRaw, subject] =
        fields;
    } else {
      [hash, shortHash, authorName, authorEmail, dateIso, relativeDate, refsRaw, subject] =
        fields;
    }

    if (!hash?.trim()) continue;
    const parents = parentsRaw
      .trim()
      .split(/\s+/)
      .map((p) => p.trim())
      .filter(Boolean);

    commits.push({
      hash: hash.trim(),
      shortHash: (shortHash ?? hash.slice(0, 7)).trim(),
      parents,
      authorName: (authorName ?? "").trim(),
      authorEmail: (authorEmail ?? "").trim(),
      dateIso: (dateIso ?? "").trim(),
      relativeDate: (relativeDate ?? "").trim(),
      refs: parseRefDecorations(refsRaw ?? ""),
      subject: (subject ?? "").trim(),
    });
  }

  return commits;
}

export interface ParsedNumstatEntry {
  added: number | null;
  deleted: number | null;
  isBinary: boolean;
}

/**
 * 解析 git diff --numstat -z 输出（兼容二进制 -/- 与 -z 重命名双路径格式）。
 */
export function parseGitNumstatZ(stdout: string): Map<string, ParsedNumstatEntry> {
  const map = new Map<string, ParsedNumstatEntry>();
  if (!stdout) return map;

  const tokens = stdout.split("\0");
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i];
    i += 1;
    if (!token) continue;

    const firstTab = token.indexOf("\t");
    if (firstTab === -1) continue;
    const secondTab = token.indexOf("\t", firstTab + 1);
    if (secondTab === -1) continue;

    const addedRaw = token.slice(0, firstTab).trim();
    const deletedRaw = token.slice(firstTab + 1, secondTab).trim();
    let filePath = token.slice(secondTab + 1);

    // 在 -z 模式下，重命名/复制项的第 3 段为空字符串，接下来两个 token 为 oldPath 和 newPath
    if (filePath === "") {
      const oldPath = tokens[i] ?? "";
      const newPath = tokens[i + 1] ?? "";
      i += 2;
      filePath = newPath || oldPath;
    }

    if (!filePath) continue;

    const isBinary = addedRaw === "-" || deletedRaw === "-";
    const added = isBinary ? null : Number.parseInt(addedRaw, 10);
    const deleted = isBinary ? null : Number.parseInt(deletedRaw, 10);

    map.set(filePath, {
      added: Number.isFinite(added) ? added : null,
      deleted: Number.isFinite(deleted) ? deleted : null,
      isBinary,
    });
  }

  return map;
}

/**
 * 合并单次提交的 --numstat -z 与 --name-status -z 输出。
 */
export function parseCommitFilesOutput(
  numstatOut: string,
  nameStatusOut: string,
): GitCommitFileStat[] {
  const numMap = parseGitNumstatZ(numstatOut);
  const files: GitCommitFileStat[] = [];
  const seenPaths = new Set<string>();

  if (nameStatusOut) {
    const tokens = nameStatusOut.split("\0");
    let i = 0;
    while (i < tokens.length) {
      const statusToken = tokens[i]?.trim();
      i += 1;
      if (!statusToken) continue;

      const rawCode = statusToken[0] ?? "M";
      let status: GitCommitFileStat["status"] = "M";
      if (
        rawCode === "M" ||
        rawCode === "A" ||
        rawCode === "D" ||
        rawCode === "R" ||
        rawCode === "C" ||
        rawCode === "T" ||
        rawCode === "U"
      ) {
        status = rawCode;
      }

      let filePath = "";
      let origPath: string | undefined;

      if (rawCode === "R" || rawCode === "C") {
        origPath = tokens[i] ?? "";
        filePath = tokens[i + 1] ?? "";
        i += 2;
      } else {
        filePath = tokens[i] ?? "";
        i += 1;
      }

      if (!filePath) continue;
      seenPaths.add(filePath);

      const stat = numMap.get(filePath);
      files.push({
        path: filePath,
        origPath,
        status,
        added: stat?.added ?? null,
        deleted: stat?.deleted ?? null,
        isBinary: stat?.isBinary ?? false,
      });
    }
  }

  // 兜底补充只在 numstat 中出现的条目
  for (const [filePath, stat] of numMap.entries()) {
    if (seenPaths.has(filePath)) continue;
    files.push({
      path: filePath,
      status: "M",
      added: stat.added,
      deleted: stat.deleted,
      isBinary: stat.isBinary,
    });
  }

  return files;
}

export interface RawStatusItem {
  path: string;
  origPath?: string;
  code: string;
  kind: GitFileChangeKind;
}

export interface ParsedGitStatus {
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  staged: RawStatusItem[];
  unstaged: RawStatusItem[];
  untracked: RawStatusItem[];
}

function mapCodeToKind(code: string): GitFileChangeKind {
  switch (code) {
    case "A":
      return "added";
    case "D":
      return "deleted";
    case "R":
      return "renamed";
    case "C":
      return "copied";
    case "?":
      return "untracked";
    case "U":
      return "conflict";
    default:
      return "modified";
  }
}

function parseBranchHeader(headerLine: string): {
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
} {
  const raw = headerLine.replace(/^##\s*/, "").trim();
  if (!raw) {
    return { branch: "HEAD", upstream: null, ahead: 0, behind: 0 };
  }

  const noCommitsMatch = /^(?:No commits yet on|Initial commit on)\s+(.+)$/i.exec(raw);
  if (noCommitsMatch) {
    return {
      branch: noCommitsMatch[1].trim(),
      upstream: null,
      ahead: 0,
      behind: 0,
    };
  }

  if (raw.startsWith("HEAD (no branch)")) {
    return { branch: "HEAD (detached)", upstream: null, ahead: 0, behind: 0 };
  }

  let ahead = 0;
  let behind = 0;
  let mainPart = raw;

  const bracketMatch = /\s+\[([^\]]+)\]$/.exec(raw);
  if (bracketMatch) {
    mainPart = raw.slice(0, bracketMatch.index).trim();
    const info = bracketMatch[1];
    const aheadMatch = /ahead\s+(\d+)/.exec(info);
    const behindMatch = /behind\s+(\d+)/.exec(info);
    if (aheadMatch) ahead = Number.parseInt(aheadMatch[1], 10) || 0;
    if (behindMatch) behind = Number.parseInt(behindMatch[1], 10) || 0;
  }

  const dotsIdx = mainPart.indexOf("...");
  if (dotsIdx !== -1) {
    const branch = mainPart.slice(0, dotsIdx).trim() || "HEAD";
    const upstream = mainPart.slice(dotsIdx + 3).trim() || null;
    return { branch, upstream, ahead, behind };
  }

  return { branch: mainPart, upstream: null, ahead, behind };
}

/**
 * 解析 git status --porcelain=v1 -b -uall -z 的完整输出。
 */
export function parseGitStatusPorcelainZ(stdout: string): ParsedGitStatus {
  const result: ParsedGitStatus = {
    branch: "HEAD",
    upstream: null,
    ahead: 0,
    behind: 0,
    staged: [],
    unstaged: [],
    untracked: [],
  };

  if (!stdout) return result;
  const tokens = stdout.split("\0");
  let i = 0;

  while (i < tokens.length) {
    const entry = tokens[i];
    i += 1;
    if (!entry) continue;

    if (entry.startsWith("## ")) {
      const header = parseBranchHeader(entry);
      result.branch = header.branch;
      result.upstream = header.upstream;
      result.ahead = header.ahead;
      result.behind = header.behind;
      continue;
    }

    if (entry.length < 4) continue;
    const x = entry[0];
    const y = entry[1];
    const filePath = entry.slice(3);
    let origPath: string | undefined;

    if (x === "R" || x === "C" || y === "R" || y === "C") {
      origPath = tokens[i] ?? undefined;
      i += 1;
    }

    if (x === "?" && y === "?") {
      result.untracked.push({
        path: filePath,
        code: "U",
        kind: "untracked",
      });
      continue;
    }

    if (x === "!" && y === "!") {
      continue;
    }

    const isConflict =
      x === "U" ||
      y === "U" ||
      (x === "A" && y === "A") ||
      (x === "D" && y === "D");

    if (isConflict) {
      result.unstaged.push({
        path: filePath,
        origPath,
        code: `${x}${y}`.trim() || "U",
        kind: "conflict",
      });
      continue;
    }

    if (x !== " ") {
      result.staged.push({
        path: filePath,
        origPath,
        code: x,
        kind: mapCodeToKind(x),
      });
    }

    if (y !== " ") {
      result.unstaged.push({
        path: filePath,
        origPath,
        code: y,
        kind: mapCodeToKind(y),
      });
    }
  }

  return result;
}

export interface LoadGitHistoryOptions {
  limit?: number;
  allBranches?: boolean;
}

/**
 * 加载仓库的提交历史。对于尚无任何提交的新仓库返回空数组。
 */
export async function loadGitHistory(
  repoPath: string,
  optionsOrLimit: number | LoadGitHistoryOptions = {},
): Promise<GitCommitItem[]> {
  const limit =
    typeof optionsOrLimit === "number" ? optionsOrLimit : (optionsOrLimit.limit ?? 150);
  const allBranches =
    typeof optionsOrLimit === "number" ? true : (optionsOrLimit.allBranches ?? true);

  const format = "%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%ad%x1f%ar%x1f%D%x1f%s%x1e";
  const args = ["log"];
  if (allBranches) {
    args.push("--all", "--topo-order");
  }
  args.push("-n", String(limit), "--date=iso-strict", "--decorate=short", `--format=${format}`);

  const res = await execGit(repoPath, args);

  if (res.code !== 0) {
    const errLower = res.stderr.toLowerCase();
    if (
      errLower.includes("does not have any commits yet") ||
      errLower.includes("bad default revision 'head'")
    ) {
      return [];
    }
    throw new Error(res.stderr.trim() || "读取 Git 提交历史失败");
  }

  return parseGitLogOutput(res.stdout);
}

/**
 * 加载某一次提交的完整信息以及改动文件列表与增删行数。
 */
export async function loadCommitDetail(
  repoPath: string,
  hash: string,
): Promise<GitCommitDetail> {
  const [msgRes, numstatRes, nameStatusRes] = await Promise.all([
    execGit(repoPath, ["show", "-s", "--format=%B", hash]),
    execGit(repoPath, ["show", "-m", "--first-parent", "--format=", "--numstat", "-z", hash]),
    execGit(repoPath, ["show", "-m", "--first-parent", "--format=", "--name-status", "-z", hash]),
  ]);

  if (msgRes.code !== 0) {
    throw new Error(msgRes.stderr.trim() || "读取提交详情失败");
  }

  const files = parseCommitFilesOutput(numstatRes.stdout, nameStatusRes.stdout);
  let totalAdded = 0;
  let totalDeleted = 0;
  for (const file of files) {
    totalAdded += file.added ?? 0;
    totalDeleted += file.deleted ?? 0;
  }

  return {
    hash,
    fullMessage: msgRes.stdout.trim(),
    files,
    totalAdded,
    totalDeleted,
  };
}

async function countUntrackedFileLines(
  repoPath: string,
  relativePath: string,
): Promise<ParsedNumstatEntry> {
  const fullPath = path.join(repoPath, relativePath);
  try {
    const st = await fs.stat(fullPath);
    if (!st.isFile() || st.size > MAX_UNTRACKED_STAT_BYTES) {
      return { added: null, deleted: null, isBinary: false };
    }
    if (st.size === 0) {
      return { added: 0, deleted: 0, isBinary: false };
    }
    const bytes = await fs.readFile(fullPath);
    const probeLen = Math.min(bytes.length, 8192);
    for (let i = 0; i < probeLen; i++) {
      if (bytes[i] === 0) {
        return { added: null, deleted: null, isBinary: true };
      }
    }
    let lines = 1;
    for (let i = 0; i < bytes.length - 1; i++) {
      if (bytes[i] === 10) {
        lines += 1;
      }
    }
    return { added: lines, deleted: 0, isBinary: false };
  } catch {
    return { added: null, deleted: null, isBinary: false };
  }
}

/**
 * 加载工作区变更列表（已暂存、未暂存、未跟踪）及逐行增删统计。
 */
export async function loadGitChanges(repoPath: string): Promise<GitChangesSummary> {
  const [statusRes, cachedNumRes, unstagedNumRes] = await Promise.all([
    execGit(repoPath, ["status", "--porcelain=v1", "-b", "-uall", "-z"]),
    execGit(repoPath, ["diff", "--cached", "--numstat", "-z"]),
    execGit(repoPath, ["diff", "--numstat", "-z"]),
  ]);

  if (statusRes.code !== 0) {
    throw new Error(statusRes.stderr.trim() || "读取 Git 工作区变更失败");
  }

  const parsedStatus = parseGitStatusPorcelainZ(statusRes.stdout);
  const stagedStats = parseGitNumstatZ(cachedNumRes.stdout);
  const unstagedStats = parseGitNumstatZ(unstagedNumRes.stdout);

  const staged: GitFileChange[] = parsedStatus.staged.map((item) => {
    const stat = stagedStats.get(item.path);
    return {
      id: `staged:${item.path}`,
      path: item.path,
      origPath: item.origPath,
      section: "staged",
      kind: item.kind,
      code: item.code,
      added: stat?.added ?? null,
      deleted: stat?.deleted ?? null,
      isBinary: stat?.isBinary ?? false,
    };
  });

  const unstaged: GitFileChange[] = parsedStatus.unstaged.map((item) => {
    const stat = unstagedStats.get(item.path);
    return {
      id: `unstaged:${item.path}`,
      path: item.path,
      origPath: item.origPath,
      section: "unstaged",
      kind: item.kind,
      code: item.code,
      added: stat?.added ?? null,
      deleted: stat?.deleted ?? null,
      isBinary: stat?.isBinary ?? false,
    };
  });

  // 并发统计未跟踪文件的新增行数（分批限制）
  const untracked: GitFileChange[] = [];
  const BATCH_SIZE = 12;
  for (let i = 0; i < parsedStatus.untracked.length; i += BATCH_SIZE) {
    const batch = parsedStatus.untracked.slice(i, i + BATCH_SIZE);
    const batchResults = await Promise.all(
      batch.map(async (item): Promise<GitFileChange> => {
        const stat = await countUntrackedFileLines(repoPath, item.path);
        return {
          id: `untracked:${item.path}`,
          path: item.path,
          section: "untracked",
          kind: "untracked",
          code: "U",
          added: stat.added,
          deleted: 0,
          isBinary: stat.isBinary,
        };
      }),
    );
    untracked.push(...batchResults);
  }

  let totalAdded = 0;
  let totalDeleted = 0;
  const uniquePaths = new Set<string>();

  for (const item of [...staged, ...unstaged, ...untracked]) {
    uniquePaths.add(item.path);
    totalAdded += item.added ?? 0;
    totalDeleted += item.deleted ?? 0;
  }

  return {
    branch: parsedStatus.branch,
    upstream: parsedStatus.upstream,
    ahead: parsedStatus.ahead,
    behind: parsedStatus.behind,
    staged,
    unstaged,
    untracked,
    totalFiles: uniquePaths.size,
    totalAdded,
    totalDeleted,
  };
}

function truncateDiffOutput(rawStdout: string): string {
  const lines = rawStdout.split(/\r?\n/);
  if (lines.length > MAX_DIFF_PREVIEW_LINES) {
    return [
      ...lines.slice(0, MAX_DIFF_PREVIEW_LINES),
      `... (内容过长，仅展示前 ${MAX_DIFF_PREVIEW_LINES} 行)`,
    ].join("\n");
  }
  return rawStdout.trim() || "(无文本差异)";
}

/**
 * 读取指定变更文件的 Diff 文本预览内容。
 */
export async function loadFileDiff(
  repoPath: string,
  change: GitFileChange,
): Promise<string> {
  if (change.isBinary) {
    return "二进制文件，不支持文本 Diff 预览。";
  }

  if (change.section === "untracked") {
    const fullPath = path.join(repoPath, change.path);
    try {
      const content = await fs.readFile(fullPath, "utf8");
      const lines = content.split(/\r?\n/);
      const truncated = lines.length > MAX_DIFF_PREVIEW_LINES;
      const slice = lines.slice(0, MAX_DIFF_PREVIEW_LINES).map((line) => `+ ${line}`);
      if (truncated) {
        slice.push(`... (共 ${lines.length} 行，仅预览前 ${MAX_DIFF_PREVIEW_LINES} 行)`);
      }
      return slice.join("\n") || "(空文件)";
    } catch {
      return "无法读取该未跟踪文件内容。";
    }
  }

  const args =
    change.section === "staged"
      ? ["diff", "--cached", "--", change.path]
      : ["diff", "--", change.path];

  const res = await execGit(repoPath, args);
  if (res.code !== 0) {
    throw new Error(res.stderr.trim() || "读取文件 Diff 失败");
  }

  return truncateDiffOutput(res.stdout);
}

/**
 * 读取历史提交中单个文件的 Diff 对比内容。
 */
export async function loadCommitFileDiff(
  repoPath: string,
  hash: string,
  file: GitCommitFileStat,
): Promise<string> {
  if (file.isBinary) {
    return "二进制文件，不支持文本 Diff 预览。";
  }

  const paths = file.origPath ? [file.origPath, file.path] : [file.path];
  const res = await execGit(repoPath, [
    "show",
    "-m",
    "--first-parent",
    "--format=",
    hash,
    "--",
    ...paths,
  ]);
  if (res.code !== 0) {
    throw new Error(res.stderr.trim() || "读取提交文件对比失败");
  }

  return truncateDiffOutput(res.stdout);
}

export async function stageFile(repoPath: string, filePath: string): Promise<void> {
  const res = await execGit(repoPath, ["add", "--", filePath]);
  if (res.code !== 0) {
    throw new Error(res.stderr.trim() || `暂存文件失败：${filePath}`);
  }
}

export async function stageFiles(repoPath: string, filePaths: string[]): Promise<void> {
  if (filePaths.length === 0) return;
  const res = await execGit(repoPath, ["add", "--", ...filePaths]);
  if (res.code !== 0) {
    throw new Error(res.stderr.trim() || "批量暂存文件失败");
  }
}

export async function stageAll(repoPath: string): Promise<void> {
  const res = await execGit(repoPath, ["add", "-A"]);
  if (res.code !== 0) {
    throw new Error(res.stderr.trim() || "暂存全部变更失败");
  }
}

export async function unstageFile(repoPath: string, filePath: string): Promise<void> {
  const res = await execGit(repoPath, ["reset", "HEAD", "--", filePath]);
  if (res.code === 0) return;

  // 若仓库尚无首次提交（HEAD 不存在），回退到 git rm --cached
  const fallback = await execGit(repoPath, ["rm", "--cached", "--", filePath]);
  if (fallback.code !== 0) {
    throw new Error(res.stderr.trim() || fallback.stderr.trim() || `取消暂存失败：${filePath}`);
  }
}

export async function unstageFiles(repoPath: string, filePaths: string[]): Promise<void> {
  if (filePaths.length === 0) return;
  const res = await execGit(repoPath, ["reset", "HEAD", "--", ...filePaths]);
  if (res.code === 0) return;

  const fallback = await execGit(repoPath, ["rm", "--cached", "--", ...filePaths]);
  if (fallback.code !== 0) {
    throw new Error(res.stderr.trim() || fallback.stderr.trim() || "批量取消暂存失败");
  }
}

export async function unstageAll(repoPath: string): Promise<void> {
  const res = await execGit(repoPath, ["reset", "HEAD"]);
  if (res.code === 0) return;

  const fallback = await execGit(repoPath, ["rm", "--cached", "-r", "."]);
  if (fallback.code !== 0) {
    throw new Error(res.stderr.trim() || fallback.stderr.trim() || "全部取消暂存失败");
  }
}

export async function discardFileChange(
  repoPath: string,
  change: GitFileChange,
): Promise<void> {
  if (change.section === "untracked") {
    await fs.unlink(path.join(repoPath, change.path));
    return;
  }

  const res = await execGit(repoPath, ["checkout", "--", change.path]);
  if (res.code !== 0) {
    throw new Error(res.stderr.trim() || `放弃修改失败：${change.path}`);
  }
}

export async function commitChanges(
  repoPath: string,
  message: string,
): Promise<string> {
  const trimmed = message.trim();
  if (!trimmed) {
    throw new Error("请输入提交信息");
  }
  const res = await execGit(repoPath, ["commit", "-m", trimmed], 30_000);
  if (res.code !== 0) {
    throw new Error(cleanGitOutput(res.stderr) || cleanGitOutput(res.stdout) || "提交失败");
  }
  return cleanGitOutput(res.stdout) || "提交成功";
}

export async function pushChanges(
  repoPath: string,
  branch?: string,
): Promise<string> {
  const res = await execGit(repoPath, ["push"], 60_000);
  if (res.code === 0) {
    return cleanGitOutput(res.stderr) || cleanGitOutput(res.stdout) || "推送成功";
  }

  const errText = cleanGitOutput(res.stderr);
  if (
    branch &&
    errText.toLowerCase().includes("has no upstream branch")
  ) {
    const upstreamRes = await execGit(
      repoPath,
      ["push", "-u", "origin", branch],
      60_000,
    );
    if (upstreamRes.code === 0) {
      return (
        cleanGitOutput(upstreamRes.stderr) ||
        cleanGitOutput(upstreamRes.stdout) ||
        `已推送并关联 origin/${branch}`
      );
    }
    throw new Error(
      cleanGitOutput(upstreamRes.stderr) ||
        cleanGitOutput(upstreamRes.stdout) ||
        "推送失败",
    );
  }

  throw new Error(errText || cleanGitOutput(res.stdout) || "推送失败");
}

export async function pullChanges(
  repoPath: string,
  branch?: string,
): Promise<string> {
  const res = await execGit(repoPath, ["pull"], 60_000);
  if (res.code === 0) {
    return cleanGitOutput(res.stdout) || cleanGitOutput(res.stderr) || "拉取完成";
  }

  const errText = cleanGitOutput(res.stderr) || cleanGitOutput(res.stdout);
  if (errText.toLowerCase().includes("no tracking information for the current branch")) {
    const validBranch = branch && !branch.startsWith("HEAD") ? branch.trim() : "";
    if (validBranch) {
      const fallback = await execGit(repoPath, ["pull", "origin", validBranch], 60_000);
      if (fallback.code === 0) {
        return (
          cleanGitOutput(fallback.stdout) ||
          cleanGitOutput(fallback.stderr) ||
          `已从 origin/${validBranch} 拉取完成`
        );
      }
      const fallbackErr = cleanGitOutput(fallback.stderr) || cleanGitOutput(fallback.stdout);
      if (fallbackErr.toLowerCase().includes("couldn't find remote ref")) {
        throw new Error(
          `当前分支 ${validBranch} 尚未关联上游分支，且远程 origin 不存在同名分支，请先推送或设置上游分支`,
        );
      }
      throw new Error(fallbackErr || "拉取失败");
    }
    throw new Error("当前分支尚未关联远程上游分支，请先推送或设置上游分支");
  }

  throw new Error(errText || "拉取失败");
}
