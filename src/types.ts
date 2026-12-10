/** 单个项目配置（对应本地的一个文件夹） */
export interface ProjectConfig {
  id: string;
  name: string;
  path: string;
  collapsed: boolean;
}

/** 侧边栏轻量状态监控获取的仓库分支同步与工作区变更摘要 */
export interface RepoQuickStatus {
  headOid: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  stagedCount: number;
  unstagedCount: number;
  untrackedCount: number;
  conflictCount: number;
  totalChangedFiles: number;
  worktreeSignature: string;
}

/** 扫描得到的 Git 仓库信息 */
export interface RepoInfo {
  id: string;
  name: string;
  path: string;
  branch: string;
  isDetached: boolean;
  error?: string;
  status?: RepoQuickStatus;
}

/** 单个项目分组的扫描状态 */
export interface ProjectScanState {
  repos: RepoInfo[];
  loading: boolean;
  error: string | null;
  lastScannedAt: number | null;
}

/** 当前在左侧列表中选中的仓库 */
export interface SelectedRepo {
  projectId: string;
  repoPath: string;
}

/** Git 提交上的分支/Tag 引用徽标 */
export interface GitRefBadge {
  name: string;
  kind: "head" | "branch" | "remote" | "tag";
}

/** Git 历史提交列表项 */
export interface GitCommitItem {
  hash: string;
  shortHash: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  dateIso: string;
  relativeDate: string;
  refs: GitRefBadge[];
  subject: string;
}

/** 某次提交中的单文件改动统计 */
export interface GitCommitFileStat {
  path: string;
  origPath?: string;
  status: "M" | "A" | "D" | "R" | "C" | "T" | "U";
  added: number | null;
  deleted: number | null;
  isBinary: boolean;
}

/** 某次提交的详细信息与改动文件列表 */
export interface GitCommitDetail {
  hash: string;
  fullMessage: string;
  files: GitCommitFileStat[];
  totalAdded: number;
  totalDeleted: number;
}

/** 工作区文件变更类型 */
export type GitFileChangeKind =
  | "modified"
  | "added"
  | "deleted"
  | "untracked"
  | "renamed"
  | "copied"
  | "conflict";

/** 工作区单条文件变更 */
export interface GitFileChange {
  id: string;
  path: string;
  origPath?: string;
  section: "staged" | "unstaged" | "untracked";
  kind: GitFileChangeKind;
  code: string;
  added: number | null;
  deleted: number | null;
  isBinary: boolean;
}

/** 工作区整体变更摘要与上下游同步状态 */
export interface GitChangesSummary {
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  staged: GitFileChange[];
  unstaged: GitFileChange[];
  untracked: GitFileChange[];
  totalFiles: number;
  totalAdded: number;
  totalDeleted: number;
}

/** Git 分支列表条目（本地或远程） */
export interface GitBranchItem {
  name: string;
  shortName: string;
  kind: "local" | "remote";
  isCurrent: boolean;
  upstream: string | null;
  remoteName?: string;
  commitShortHash?: string;
}

/** 仓库分支查询结果 */
export interface GitBranchesResult {
  currentBranch: string;
  isDetached: boolean;
  local: GitBranchItem[];
  remote: GitBranchItem[];
}

/** 分支切换与管理弹窗目标仓库 */
export interface BranchDialogTarget {
  projectId: string;
  repoPath: string;
  repoName: string;
  initialAction?: "set-upstream";
}

/** 历史提交右键快捷弹窗目标（基于提交新建分支或新建标签） */
export interface CommitActionDialogTarget {
  kind: "new-branch" | "new-tag";
  projectId: string;
  repoPath: string;
  repoName: string;
  commit: GitCommitItem;
}

/** 图片对比中单侧（变更前或变更后）的预览数据 */
export interface DiffImageSide {
  url: string | null;
  byteSize: number | null;
  error?: string;
}

/** 图片变更对比预览数据 */
export interface ImageDiffPreviewData {
  mimeType: string;
  isSvg: boolean;
  before: DiffImageSide | null;
  after: DiffImageSide | null;
  textDiff?: string;
}

/** 文件 Diff 加载结果（文本 Diff 或图片对比预览） */
export type FileDiffPayload =
  | { kind: "text"; content: string }
  | { kind: "image"; image: ImageDiffPreviewData };
