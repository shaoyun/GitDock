/** 单个项目配置（对应本地的一个文件夹） */
export interface ProjectConfig {
  id: string;
  name: string;
  path: string;
  collapsed: boolean;
}

/** 扫描得到的 Git 仓库信息 */
export interface RepoInfo {
  id: string;
  name: string;
  path: string;
  branch: string;
  isDetached: boolean;
  error?: string;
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
