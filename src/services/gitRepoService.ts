import fs from "fs/promises";
import path from "path";
import process from "process";
import type {
  DiffImageSide,
  FileDiffPayload,
  GitBranchesResult,
  GitBranchItem,
  GitChangesSummary,
  GitCommitDetail,
  GitCommitFileStat,
  GitCommitItem,
  GitFileChange,
  GitFileChangeKind,
  GitRefBadge,
  ImageDiffPreviewData,
  RepoQuickStatus,
} from "../types";

const MAX_UNTRACKED_STAT_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_PREVIEW_BYTES = 20 * 1024 * 1024;
const MAX_DIFF_PREVIEW_LINES = 500;

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".avif": "image/avif",
  ".apng": "image/apng",
};

/**
 * 根据文件路径后缀判断是否为支持预览的图片，并返回对应的 MIME 类型；非图片返回 null。
 */
export function getImageMimeType(filePath: string): string | null {
  const lastSlash = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  const fileName = lastSlash === -1 ? filePath : filePath.slice(lastSlash + 1);
  const dotIdx = fileName.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === fileName.length - 1) return null;
  const ext = fileName.slice(dotIdx).toLowerCase();
  return IMAGE_MIME_BY_EXT[ext] ?? null;
}

/**
 * 判断文件路径是否为支持预览的图片格式。
 */
export function isImageFilePath(filePath: string): boolean {
  return getImageMimeType(filePath) !== null;
}

/**
 * 将字节数格式化为易读的文件体积字符串（B / KB / MB）。
 */
export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * 格式化前后两次文件体积的变化量；任一侧缺失时返回 null。
 */
export function formatByteSizeDelta(
  beforeBytes: number | null,
  afterBytes: number | null,
): string | null {
  if (
    beforeBytes === null ||
    afterBytes === null ||
    !Number.isFinite(beforeBytes) ||
    !Number.isFinite(afterBytes)
  ) {
    return null;
  }
  const diff = afterBytes - beforeBytes;
  if (diff === 0) return "体积不变";
  const sign = diff > 0 ? "+" : "-";
  return `${sign}${formatByteSize(Math.abs(diff))}`;
}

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
  /** 仅查看指定分支（或任意 ref）的历史，不会 checkout；指定后忽略 allBranches */
  ref?: string;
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
  const viewRef =
    typeof optionsOrLimit === "number" ? undefined : optionsOrLimit.ref?.trim() || undefined;

  const format = "%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%ad%x1f%ar%x1f%D%x1f%s%x1e";
  const args = ["log"];
  if (viewRef) {
    args.push("--topo-order");
  } else if (allBranches) {
    args.push("--all", "--topo-order");
  }
  args.push("-n", String(limit), "--date=iso-strict", "--decorate=short", `--format=${format}`);
  if (viewRef) {
    args.push(viewRef, "--");
  }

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
      const mime = getImageMimeType(relativePath);
      return {
        added: null,
        deleted: null,
        isBinary: Boolean(mime && mime !== "image/svg+xml"),
      };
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

async function getImageTempDir(): Promise<string> {
  if (process.dataDir) {
    const dir = path.join(process.dataDir, "image-preview-tmp");
    try {
      await fs.mkdir(dir, { recursive: true });
      return dir;
    } catch {
      // 回退到 /tmp
    }
  }
  return "/tmp";
}

function createBlobUrlFromBytes(bytes: Uint8Array, mimeType: string): string {
  const blob = new Blob([bytes as unknown as BufferSource], { type: mimeType });
  return URL.createObjectURL(blob);
}

async function readWorktreeImageSide(
  repoPath: string,
  relativePath: string,
  mimeType: string,
): Promise<DiffImageSide | null> {
  const fullPath = path.join(repoPath, relativePath);
  try {
    const st = await fs.stat(fullPath);
    if (!st.isFile()) return null;
    if (st.size === 0) {
      return { url: null, byteSize: 0, error: "图片文件为空（0 B）" };
    }
    if (st.size > MAX_IMAGE_PREVIEW_BYTES) {
      return {
        url: null,
        byteSize: st.size,
        error: `图片过大（${formatByteSize(st.size)}），超过 20 MB 预览上限`,
      };
    }
    const bytes = await fs.readFile(fullPath);
    if (bytes.byteLength === 0) {
      return { url: null, byteSize: 0, error: "图片文件为空（0 B）" };
    }
    return {
      url: createBlobUrlFromBytes(bytes, mimeType),
      byteSize: bytes.byteLength,
    };
  } catch {
    return null;
  }
}

async function readGitBlobImageSide(
  repoPath: string,
  spec: string,
  mimeType: string,
): Promise<DiffImageSide | null> {
  const revRes = await execGit(repoPath, ["rev-parse", "--verify", "--quiet", spec]);
  const oid = revRes.stdout.trim();
  if (revRes.code !== 0 || !oid) {
    return null;
  }

  const [typeRes, sizeRes, gitDirRes] = await Promise.all([
    execGit(repoPath, ["cat-file", "-t", oid]),
    execGit(repoPath, ["cat-file", "-s", oid]),
    execGit(repoPath, ["rev-parse", "--absolute-git-dir"]),
  ]);

  if (typeRes.code !== 0 || typeRes.stdout.trim() !== "blob") {
    return null;
  }

  const byteSize = Number.parseInt(sizeRes.stdout.trim(), 10);
  if (!Number.isFinite(byteSize)) {
    return { url: null, byteSize: null, error: "无法读取 Git 图片对象大小" };
  }
  if (byteSize === 0) {
    return { url: null, byteSize: 0, error: "图片文件为空（0 B）" };
  }
  if (byteSize > MAX_IMAGE_PREVIEW_BYTES) {
    return {
      url: null,
      byteSize,
      error: `图片过大（${formatByteSize(byteSize)}），超过 20 MB 预览上限`,
    };
  }

  const rawGitDir = gitDirRes.stdout.trim();
  const gitDir = rawGitDir
    ? path.isAbsolute(rawGitDir)
      ? rawGitDir
      : path.resolve(repoPath, rawGitDir)
    : path.join(repoPath, ".git");

  const tempDir = await getImageTempDir();
  const unpackRes = await process.run(
    "git",
    ["--git-dir", gitDir, "unpack-file", oid],
    { cwd: tempDir, timeoutMs: 15_000 },
  );

  const fileName = unpackRes.stdout.trim();
  if (unpackRes.code !== 0 || !fileName) {
    return { url: null, byteSize, error: "无法从 Git 仓库提取图片数据" };
  }

  const unpackedPath = path.isAbsolute(fileName) ? fileName : path.join(tempDir, fileName);
  try {
    const bytes = await fs.readFile(unpackedPath);
    if (bytes.byteLength === 0) {
      return { url: null, byteSize: 0, error: "图片文件为空（0 B）" };
    }
    return {
      url: createBlobUrlFromBytes(bytes, mimeType),
      byteSize: bytes.byteLength,
    };
  } catch {
    return { url: null, byteSize, error: "无法从 Git 仓库提取图片数据" };
  } finally {
    await fs.unlink(unpackedPath).catch(() => {});
  }
}

async function readFirstAvailableGitBlobImageSide(
  repoPath: string,
  specs: string[],
  mimeType: string,
): Promise<DiffImageSide | null> {
  for (const spec of specs) {
    const result = await readGitBlobImageSide(repoPath, spec, mimeType);
    if (result) return result;
  }
  return null;
}

async function loadTextFileDiff(repoPath: string, change: GitFileChange): Promise<string> {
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

async function loadTextCommitFileDiff(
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

/**
 * 读取指定变更文件的 Diff 或图片对比预览内容。
 */
export async function loadFileDiff(
  repoPath: string,
  change: GitFileChange,
): Promise<FileDiffPayload> {
  const afterMime = getImageMimeType(change.path);
  const beforeMime = getImageMimeType(change.origPath ?? change.path);
  const mimeType = afterMime ?? beforeMime;

  if (mimeType) {
    const isSvg = mimeType === "image/svg+xml";
    const resolvedBeforeMime = beforeMime ?? mimeType;
    const resolvedAfterMime = afterMime ?? mimeType;

    const loadBefore = async (): Promise<DiffImageSide | null> => {
      if (change.section === "untracked") {
        return null;
      }
      if (change.section === "staged") {
        if (change.kind === "added") return null;
        return readGitBlobImageSide(
          repoPath,
          `HEAD:${change.origPath ?? change.path}`,
          resolvedBeforeMime,
        );
      }
      if (change.kind === "conflict") {
        return readFirstAvailableGitBlobImageSide(
          repoPath,
          [`:2:${change.path}`, `:1:${change.path}`, `HEAD:${change.path}`],
          resolvedBeforeMime,
        );
      }
      return readGitBlobImageSide(
        repoPath,
        `:0:${change.origPath ?? change.path}`,
        resolvedBeforeMime,
      );
    };

    const loadAfter = async (): Promise<DiffImageSide | null> => {
      if (change.kind === "deleted") return null;
      if (change.section === "staged") {
        return readGitBlobImageSide(repoPath, `:0:${change.path}`, resolvedAfterMime);
      }
      return readWorktreeImageSide(repoPath, change.path, resolvedAfterMime);
    };

    const [before, after, textDiff] = await Promise.all([
      loadBefore(),
      loadAfter(),
      isSvg && !change.isBinary ? loadTextFileDiff(repoPath, change).catch(() => undefined) : Promise.resolve(undefined),
    ]);

    const image: ImageDiffPreviewData = {
      mimeType,
      isSvg,
      before,
      after,
      textDiff,
    };
    return { kind: "image", image };
  }

  return {
    kind: "text",
    content: await loadTextFileDiff(repoPath, change),
  };
}

/**
 * 读取历史提交中单个文件的 Diff 或图片对比内容。
 */
export async function loadCommitFileDiff(
  repoPath: string,
  hash: string,
  file: GitCommitFileStat,
): Promise<FileDiffPayload> {
  const afterMime = getImageMimeType(file.path);
  const beforeMime = getImageMimeType(file.origPath ?? file.path);
  const mimeType = afterMime ?? beforeMime;

  if (mimeType) {
    const isSvg = mimeType === "image/svg+xml";
    const resolvedBeforeMime = beforeMime ?? mimeType;
    const resolvedAfterMime = afterMime ?? mimeType;

    const [before, after, textDiff] = await Promise.all([
      file.status === "A"
        ? Promise.resolve(null)
        : readGitBlobImageSide(
            repoPath,
            `${hash}^1:${file.origPath ?? file.path}`,
            resolvedBeforeMime,
          ),
      file.status === "D"
        ? Promise.resolve(null)
        : readGitBlobImageSide(repoPath, `${hash}:${file.path}`, resolvedAfterMime),
      isSvg && !file.isBinary
        ? loadTextCommitFileDiff(repoPath, hash, file).catch(() => undefined)
        : Promise.resolve(undefined),
    ]);

    const image: ImageDiffPreviewData = {
      mimeType,
      isSvg,
      before,
      after,
      textDiff,
    };
    return { kind: "image", image };
  }

  return {
    kind: "text",
    content: await loadTextCommitFileDiff(repoPath, hash, file),
  };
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

/**
 * 解析 git for-each-ref 输出的本地与远程分支列表。
 */
export function parseGitBranchesOutput(stdout: string): GitBranchesResult {
  const local: GitBranchItem[] = [];
  const remote: GitBranchItem[] = [];
  let currentBranch = "";

  const lines = stdout.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.replace(/\r$/, "");
    if (!line.trim()) continue;
    const [refName = "", shortRef = "", headFlag = "", upstreamRaw = "", shortHash = ""] =
      line.split("\x1f");
    if (!refName) continue;

    if (refName.startsWith("refs/heads/")) {
      const name = shortRef || refName.slice("refs/heads/".length);
      const isCurrent = headFlag.trim() === "*";
      if (isCurrent) {
        currentBranch = name;
      }
      local.push({
        name,
        shortName: name,
        kind: "local",
        isCurrent,
        upstream: upstreamRaw.trim() || null,
        commitShortHash: shortHash.trim() || undefined,
      });
    } else if (refName.startsWith("refs/remotes/")) {
      const name = shortRef || refName.slice("refs/remotes/".length);
      if (!name || name.endsWith("/HEAD")) continue;
      const slashIdx = name.indexOf("/");
      if (slashIdx <= 0 || slashIdx === name.length - 1) continue;
      const remoteName = name.slice(0, slashIdx);
      const shortName = name.slice(slashIdx + 1);
      if (shortName === "HEAD") continue;

      remote.push({
        name,
        shortName,
        kind: "remote",
        isCurrent: false,
        upstream: null,
        remoteName,
        commitShortHash: shortHash.trim() || undefined,
      });
    }
  }

  local.sort((a, b) => {
    if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
    return 0;
  });

  return {
    currentBranch: currentBranch || "HEAD",
    isDetached: !currentBranch,
    local,
    remote,
  };
}

/**
 * 查询仓库所有本地与远程分支列表。
 */
export async function loadGitBranches(repoPath: string): Promise<GitBranchesResult> {
  const res = await execGit(repoPath, [
    "for-each-ref",
    "--sort=-committerdate",
    "--format=%(refname)%1f%(refname:short)%1f%(HEAD)%1f%(upstream:short)%1f%(objectname:short)",
    "refs/heads",
    "refs/remotes",
  ]);
  if (res.code !== 0) {
    throw new Error(cleanGitOutput(res.stderr) || "获取分支列表失败");
  }

  const parsed = parseGitBranchesOutput(res.stdout);
  if (parsed.local.length === 0) {
    const sym = await execGit(repoPath, ["symbolic-ref", "--short", "HEAD"]);
    if (sym.code === 0 && sym.stdout.trim()) {
      return {
        currentBranch: sym.stdout.trim(),
        isDetached: false,
        local: [],
        remote: parsed.remote,
      };
    }
  }
  return parsed;
}

export async function fetchRepoRemotes(repoPath: string): Promise<string> {
  const res = await execGit(repoPath, ["fetch", "--prune"], 60_000);
  if (res.code !== 0) {
    throw new Error(cleanGitOutput(res.stderr) || cleanGitOutput(res.stdout) || "拉取远程分支失败");
  }
  return cleanGitOutput(res.stderr) || cleanGitOutput(res.stdout) || "已同步远程分支";
}

export async function checkoutLocalBranch(
  repoPath: string,
  branchName: string,
): Promise<string> {
  const res = await execGit(repoPath, ["checkout", branchName], 30_000);
  if (res.code !== 0) {
    throw new Error(cleanGitOutput(res.stderr) || cleanGitOutput(res.stdout) || `切换分支 ${branchName} 失败`);
  }
  return `已切换到 ${branchName}`;
}

export async function checkoutRemoteBranch(
  repoPath: string,
  remoteBranch: GitBranchItem,
  existingLocalNames: string[],
): Promise<string> {
  const args = existingLocalNames.includes(remoteBranch.shortName)
    ? ["checkout", remoteBranch.shortName]
    : ["checkout", "--track", remoteBranch.name];
  const res = await execGit(repoPath, args, 30_000);
  if (res.code !== 0) {
    throw new Error(
      cleanGitOutput(res.stderr) ||
        cleanGitOutput(res.stdout) ||
        `检出远程分支 ${remoteBranch.name} 失败`,
    );
  }
  return `已切换到 ${remoteBranch.shortName}`;
}

export async function createAndCheckoutBranch(
  repoPath: string,
  newBranchName: string,
  startPoint?: string,
): Promise<string> {
  const trimmed = newBranchName.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    throw new Error("请输入合法的新分支名称（不能包含空格）");
  }
  const args = startPoint ? ["checkout", "-b", trimmed, startPoint] : ["checkout", "-b", trimmed];
  const res = await execGit(repoPath, args, 30_000);
  if (res.code !== 0) {
    throw new Error(cleanGitOutput(res.stderr) || cleanGitOutput(res.stdout) || `创建分支 ${trimmed} 失败`);
  }
  return `已创建并切换到 ${trimmed}`;
}

export async function mergeBranchIntoCurrent(
  repoPath: string,
  sourceBranch: string,
): Promise<string> {
  const res = await execGit(repoPath, ["merge", sourceBranch], 60_000);
  if (res.code !== 0) {
    throw new Error(cleanGitOutput(res.stderr) || cleanGitOutput(res.stdout) || `合并 ${sourceBranch} 失败`);
  }
  return cleanGitOutput(res.stdout) || `已将 ${sourceBranch} 合并到当前分支`;
}

export async function rebaseCurrentOntoBranch(
  repoPath: string,
  targetBranch: string,
): Promise<string> {
  const res = await execGit(repoPath, ["rebase", targetBranch], 60_000);
  if (res.code !== 0) {
    throw new Error(cleanGitOutput(res.stderr) || cleanGitOutput(res.stdout) || `变基到 ${targetBranch} 失败`);
  }
  return cleanGitOutput(res.stdout) || `已将当前分支变基到 ${targetBranch}`;
}

export async function renameLocalBranch(
  repoPath: string,
  oldName: string,
  newName: string,
): Promise<string> {
  const trimmed = newName.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    throw new Error("请输入合法的分支名称（不能包含空格）");
  }
  const res = await execGit(repoPath, ["branch", "-m", oldName, trimmed], 15_000);
  if (res.code !== 0) {
    throw new Error(cleanGitOutput(res.stderr) || cleanGitOutput(res.stdout) || `重命名分支 ${oldName} 失败`);
  }
  return `已将 ${oldName} 重命名为 ${trimmed}`;
}

export async function deleteLocalBranch(
  repoPath: string,
  branchName: string,
  force = false,
): Promise<string> {
  const flag = force ? "-D" : "-d";
  const res = await execGit(repoPath, ["branch", flag, branchName], 15_000);
  if (res.code !== 0) {
    throw new Error(cleanGitOutput(res.stderr) || cleanGitOutput(res.stdout) || `删除分支 ${branchName} 失败`);
  }
  return `已删除本地分支 ${branchName}`;
}

export async function deleteRemoteBranch(
  repoPath: string,
  remoteName: string,
  shortBranchName: string,
): Promise<string> {
  const res = await execGit(repoPath, ["push", remoteName, "--delete", shortBranchName], 60_000);
  if (res.code !== 0) {
    throw new Error(
      cleanGitOutput(res.stderr) ||
        cleanGitOutput(res.stdout) ||
        `删除远程分支 ${remoteName}/${shortBranchName} 失败`,
    );
  }
  return `已删除远程分支 ${remoteName}/${shortBranchName}`;
}

export async function setBranchUpstream(
  repoPath: string,
  localBranch: string,
  upstreamRef: string,
): Promise<string> {
  const res = await execGit(
    repoPath,
    ["branch", `--set-upstream-to=${upstreamRef}`, localBranch],
    15_000,
  );
  if (res.code !== 0) {
    throw new Error(
      cleanGitOutput(res.stderr) ||
        cleanGitOutput(res.stdout) ||
        `设置 ${localBranch} 上游为 ${upstreamRef} 失败`,
    );
  }
  return `已将 ${localBranch} 的上游设为 ${upstreamRef}`;
}

export async function unsetBranchUpstream(
  repoPath: string,
  localBranch: string,
): Promise<string> {
  const res = await execGit(repoPath, ["branch", "--unset-upstream", localBranch], 15_000);
  if (res.code !== 0) {
    throw new Error(
      cleanGitOutput(res.stderr) ||
        cleanGitOutput(res.stdout) ||
        `取消 ${localBranch} 上游关联失败`,
    );
  }
  return `已取消 ${localBranch} 的上游关联`;
}

export async function pullFromRemoteBranch(
  repoPath: string,
  remoteName: string,
  shortBranchName: string,
): Promise<string> {
  const res = await execGit(repoPath, ["pull", remoteName, shortBranchName], 60_000);
  if (res.code !== 0) {
    throw new Error(
      cleanGitOutput(res.stderr) ||
        cleanGitOutput(res.stdout) ||
        `从 ${remoteName}/${shortBranchName} 拉取失败`,
    );
  }
  return (
    cleanGitOutput(res.stdout) ||
    cleanGitOutput(res.stderr) ||
    `已从 ${remoteName}/${shortBranchName} 拉取并合并`
  );
}

export async function cherryPickCommit(
  repoPath: string,
  commitHash: string,
  options?: { mainline?: number },
): Promise<string> {
  const mainline = options?.mainline;
  const args =
    typeof mainline === "number" && Number.isInteger(mainline) && mainline > 0
      ? ["cherry-pick", "-m", String(mainline), commitHash]
      : ["cherry-pick", commitHash];
  const res = await execGit(repoPath, args, 60_000);
  if (res.code !== 0) {
    const errText = cleanGitOutput(res.stderr) || cleanGitOutput(res.stdout);
    if (errText.toLowerCase().includes("conflict")) {
      throw new Error(`Cherry-Pick 发生冲突，请在右侧变更处理冲突或中止：${errText}`);
    }
    throw new Error(errText || "Cherry-Pick 失败");
  }
  return `已完成 Cherry-Pick：${commitHash.slice(0, 7)}`;
}

export async function createBranchAtCommit(
  repoPath: string,
  newBranchName: string,
  commitHash: string,
  checkout = true,
): Promise<string> {
  const trimmed = newBranchName.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    throw new Error("请输入合法的新分支名称（不能包含空格）");
  }
  if (checkout) {
    await createAndCheckoutBranch(repoPath, trimmed, commitHash);
    return `已从 ${commitHash.slice(0, 7)} 创建并切换到分支 ${trimmed}`;
  }
  const res = await execGit(repoPath, ["branch", trimmed, commitHash], 30_000);
  if (res.code !== 0) {
    throw new Error(
      cleanGitOutput(res.stderr) ||
        cleanGitOutput(res.stdout) ||
        `创建分支 ${trimmed} 失败`,
    );
  }
  return `已从 ${commitHash.slice(0, 7)} 创建分支 ${trimmed}`;
}

export async function createTagAtCommit(
  repoPath: string,
  tagName: string,
  commitHash: string,
  message?: string,
): Promise<string> {
  const trimmed = tagName.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    throw new Error("请输入合法的标签名称（不能包含空格）");
  }
  const note = message?.trim() ?? "";
  const args = note
    ? ["tag", "-a", trimmed, "-m", note, commitHash]
    : ["tag", trimmed, commitHash];
  const res = await execGit(repoPath, args, 30_000);
  if (res.code !== 0) {
    throw new Error(
      cleanGitOutput(res.stderr) ||
        cleanGitOutput(res.stdout) ||
        `创建标签 ${trimmed} 失败`,
    );
  }
  return `已在 ${commitHash.slice(0, 7)} 创建标签 ${trimmed}`;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1970 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(year, month - 1, day);
  return (
    dt.getFullYear() === year &&
    dt.getMonth() === month - 1 &&
    dt.getDate() === day
  );
}

interface MatchedDateSegment {
  start: number;
  end: number;
  year: string;
  month: string;
  day: string;
  sep: string;
}

function findDateSegment(tagName: string): MatchedDateSegment | null {
  const delimitedRegex = /((?:19|20)\d{2})([-._/])(\d{2})\2(\d{2})/g;
  for (const m of tagName.matchAll(delimitedRegex)) {
    const start = m.index ?? -1;
    if (start < 0) continue;
    const end = start + m[0].length;
    const prevOk = start === 0 || !/\d/.test(tagName[start - 1]);
    const nextOk = end === tagName.length || !/\d/.test(tagName[end]);
    if (!prevOk || !nextOk) continue;

    const year = Number.parseInt(m[1], 10);
    const month = Number.parseInt(m[3], 10);
    const day = Number.parseInt(m[4], 10);
    if (!isValidCalendarDate(year, month, day)) continue;

    return {
      start,
      end,
      year: m[1],
      month: m[3],
      day: m[4],
      sep: m[2],
    };
  }

  const compactRegex = /((?:19|20)\d{2})(\d{2})(\d{2})/g;
  for (const m of tagName.matchAll(compactRegex)) {
    const start = m.index ?? -1;
    if (start < 0) continue;
    const end = start + m[0].length;
    const prevOk = start === 0 || !/\d/.test(tagName[start - 1]);
    const nextOk = end === tagName.length || !/\d/.test(tagName[end]);
    if (!prevOk || !nextOk) continue;

    const year = Number.parseInt(m[1], 10);
    const month = Number.parseInt(m[2], 10);
    const day = Number.parseInt(m[3], 10);
    if (!isValidCalendarDate(year, month, day)) continue;

    return {
      start,
      end,
      year: m[1],
      month: m[2],
      day: m[3],
      sep: "",
    };
  }

  return null;
}

/**
 * 根据最近一次 Tag 名称按「日期替换为当天 + 尾部序列号递增/跨天归 001」规则生成推荐 Tag 名。
 * 未匹配到日期或尾部序号规则（或仅匹配当天日期无序号）时返回 null。
 */
export function suggestNextTagName(
  lastTag: string,
  now: Date = new Date(),
): string | null {
  const trimmed = lastTag.trim();
  if (!trimmed) return null;

  const dateMatch = findDateSegment(trimmed);
  const todayY = String(now.getFullYear());
  const todayM = String(now.getMonth() + 1).padStart(2, "0");
  const todayD = String(now.getDate()).padStart(2, "0");

  const dateChanged = dateMatch
    ? dateMatch.year !== todayY ||
      dateMatch.month !== todayM ||
      dateMatch.day !== todayD
    : false;

  const todayFormatted = dateMatch
    ? `${todayY}${dateMatch.sep}${todayM}${dateMatch.sep}${todayD}`
    : "";

  let nextTag: string;
  if (dateMatch) {
    const prefix = trimmed.slice(0, dateMatch.start);
    const tail = trimmed.slice(dateMatch.end);
    const seqMatch = /([._-])(\d{1,6})$/.exec(tail);
    if (seqMatch) {
      const sep = seqMatch[1];
      const digits = seqMatch[2];
      const nextNum = dateChanged ? 1 : Number.parseInt(digits, 10) + 1;
      const nextSeq = String(nextNum).padStart(digits.length, "0");
      const updatedTail = `${tail.slice(0, seqMatch.index)}${sep}${nextSeq}`;
      nextTag = `${prefix}${todayFormatted}${updatedTail}`;
    } else {
      nextTag = `${prefix}${todayFormatted}${tail}`;
    }
  } else {
    if (/^v?\d+(?:\.\d+)+$/i.test(trimmed)) {
      return null;
    }
    const seqMatch = /([._-])(\d{2,6})$/.exec(trimmed);
    if (!seqMatch || seqMatch.index <= 0) {
      return null;
    }
    const sep = seqMatch[1];
    const digits = seqMatch[2];
    const nextNum = Number.parseInt(digits, 10) + 1;
    const nextSeq = String(nextNum).padStart(digits.length, "0");
    nextTag = `${trimmed.slice(0, seqMatch.index)}${sep}${nextSeq}`;
  }

  return nextTag === trimmed ? null : nextTag;
}

/**
 * 查询指定提交（含祖先提交）可达的最近一次 Tag 名称。
 */
export async function loadLatestTagForCommit(
  repoPath: string,
  commitHash: string,
): Promise<string | null> {
  const descRes = await execGit(
    repoPath,
    ["describe", "--tags", "--abbrev=0", commitHash],
    15_000,
  );
  if (descRes.code !== 0) {
    return null;
  }
  const described = descRes.stdout.trim();
  if (!described) {
    return null;
  }

  const pointsRes = await execGit(
    repoPath,
    ["tag", "--points-at", `${described}^{commit}`, "--sort=-version:refname"],
    15_000,
  );
  if (pointsRes.code === 0) {
    const firstTag = pointsRes.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
    if (firstTag) {
      return firstTag;
    }
  }

  return described;
}

/**
 * 将指定本地标签推送到远程仓库（优先 origin）。
 */
export async function pushTagToRemote(
  repoPath: string,
  tagName: string,
): Promise<string> {
  const trimmed = tagName.trim();
  if (!trimmed) {
    throw new Error("标签名称不能为空");
  }

  const remoteRes = await execGit(repoPath, ["remote"], 10_000);
  const remotes =
    remoteRes.code === 0
      ? remoteRes.stdout
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
      : [];
  const remote = remotes.includes("origin") ? "origin" : (remotes[0] ?? "origin");

  const res = await execGit(
    repoPath,
    ["push", remote, `refs/tags/${trimmed}`],
    60_000,
  );
  if (res.code !== 0) {
    throw new Error(
      cleanGitOutput(res.stderr) ||
        cleanGitOutput(res.stdout) ||
        `推送标签 ${trimmed} 到 ${remote} 失败`,
    );
  }
  return `已推送到 ${remote}`;
}

export interface ParsedRepoQuickStatus {
  branch: string;
  isDetached: boolean;
  status: RepoQuickStatus;
}

function hashWorktreeEntries(entries: string[]): string {
  if (entries.length === 0) return "";
  let hash = 0x811c9dc5;
  for (const entry of entries) {
    for (let i = 0; i < entry.length; i++) {
      hash ^= entry.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    hash ^= 0;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * 解析 `git status --porcelain=v2 --branch -unormal -z` 输出。
 * 若输出中未包含 `# branch.head ` 头部（例如 mock 或异常空输出），返回 `null` 避免覆盖现有分支信息。
 */
export function parseGitStatusPorcelainV2Z(stdout: string): ParsedRepoQuickStatus | null {
  if (!stdout) return null;

  const tokens = stdout.split("\0");
  let sawBranchHead = false;
  let headOid: string | null = null;
  let rawHead = "";
  let upstream: string | null = null;
  let ahead = 0;
  let behind = 0;
  let stagedCount = 0;
  let unstagedCount = 0;
  let untrackedCount = 0;
  let conflictCount = 0;
  let totalChangedFiles = 0;
  const sigParts: string[] = [];

  let i = 0;
  while (i < tokens.length) {
    const entry = tokens[i];
    i += 1;
    if (!entry) continue;

    if (entry.startsWith("# ")) {
      if (entry.startsWith("# branch.oid ")) {
        const val = entry.slice("# branch.oid ".length).trim();
        headOid = !val || val === "(initial)" ? null : val;
      } else if (entry.startsWith("# branch.head ")) {
        sawBranchHead = true;
        rawHead = entry.slice("# branch.head ".length).trim();
      } else if (entry.startsWith("# branch.upstream ")) {
        const val = entry.slice("# branch.upstream ".length).trim();
        upstream = val || null;
      } else if (entry.startsWith("# branch.ab ")) {
        const val = entry.slice("# branch.ab ".length).trim();
        const match = /^\+(\d+)\s+-(\d+)$/.exec(val);
        if (match) {
          ahead = Number.parseInt(match[1], 10) || 0;
          behind = Number.parseInt(match[2], 10) || 0;
        }
      }
      continue;
    }

    if (entry.startsWith("1 ")) {
      sigParts.push(entry);
      const x = entry[2] ?? ".";
      const y = entry[3] ?? ".";
      if (x !== ".") stagedCount += 1;
      if (y !== ".") unstagedCount += 1;
      totalChangedFiles += 1;
      continue;
    }

    if (entry.startsWith("2 ")) {
      const origPath = tokens[i] ?? "";
      i += 1;
      sigParts.push(entry, origPath);
      const x = entry[2] ?? ".";
      const y = entry[3] ?? ".";
      if (x !== ".") stagedCount += 1;
      if (y !== ".") unstagedCount += 1;
      totalChangedFiles += 1;
      continue;
    }

    if (entry.startsWith("u ")) {
      sigParts.push(entry);
      conflictCount += 1;
      totalChangedFiles += 1;
      continue;
    }

    if (entry.startsWith("? ")) {
      sigParts.push(entry);
      untrackedCount += 1;
      totalChangedFiles += 1;
      continue;
    }

    if (entry.startsWith("! ")) {
      continue;
    }
  }

  if (!sawBranchHead) {
    return null;
  }

  const isDetached = rawHead === "(detached)";
  const branch = isDetached
    ? headOid
      ? `@${headOid.slice(0, 7)}`
      : "HEAD"
    : rawHead || "HEAD";

  return {
    branch,
    isDetached,
    status: {
      headOid,
      upstream,
      ahead,
      behind,
      stagedCount,
      unstagedCount,
      untrackedCount,
      conflictCount,
      totalChangedFiles,
      worktreeSignature: hashWorktreeEntries(sigParts),
    },
  };
}

/**
 * 轻量读取仓库的分支同步与工作区变更摘要（不加 index 锁、不展开未跟踪目录、不计算行级 diff）。
 */
export async function loadRepoQuickStatus(
  repoPath: string,
  timeoutMs = 5_000,
): Promise<ParsedRepoQuickStatus | null> {
  try {
    const res = await process.run(
      "git",
      [
        "--no-optional-locks",
        "-c",
        "core.quotepath=false",
        "-C",
        repoPath,
        "status",
        "--porcelain=v2",
        "--branch",
        "-unormal",
        "-z",
      ],
      { timeoutMs },
    );
    if ((res.code ?? -1) !== 0) {
      return null;
    }
    return parseGitStatusPorcelainV2Z(res.stdout ?? "");
  } catch {
    return null;
  }
}

/**
 * 后台静默同步远端引用（不拉取 tag、不递归子模块、不加可选锁），失败或超时静默返回 false。
 */
export async function fetchRepoRemotesSilent(
  repoPath: string,
  timeoutMs = 15_000,
): Promise<boolean> {
  try {
    const res = await process.run(
      "git",
      [
        "--no-optional-locks",
        "-c",
        "core.quotepath=false",
        "-C",
        repoPath,
        "fetch",
        "--quiet",
        "--no-tags",
        "--no-recurse-submodules",
      ],
      { timeoutMs },
    );
    return (res.code ?? -1) === 0;
  } catch {
    return false;
  }
}
