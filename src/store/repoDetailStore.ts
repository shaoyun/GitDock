import { batch, computed, effect, signal } from "nsh";
import { buildCommitGraphLayout, type CommitGraphLayout, type CommitGraphRow } from "../services/gitGraphLayout";
import {
  commitChanges,
  discardFileChange,
  loadCommitDetail,
  loadCommitFileDiff,
  loadFileDiff,
  loadGitChanges,
  loadGitHistory,
  pullChanges,
  pushChanges,
  stageAll,
  stageFile,
  stageFiles,
  unstageAll,
  unstageFile,
  unstageFiles,
} from "../services/gitRepoService";
import {
  type ChangesViewMode,
  clampChangesWidth,
  clampCommitDetailHeight,
  DEFAULT_CHANGES_WIDTH,
  DEFAULT_COMMIT_DETAIL_HEIGHT,
  loadChangesViewMode,
  loadChangesWidth,
  loadCommitDetailHeight,
  saveChangesViewMode,
  saveChangesWidth,
  saveCommitDetailHeight,
} from "../services/storage";
import type {
  GitChangesSummary,
  GitCommitDetail,
  GitCommitFileStat,
  GitCommitItem,
  GitFileChange,
} from "../types";
import type { WorkspaceStore } from "./workspaceStore";

export interface ActionStatus {
  kind: "success" | "error";
  message: string;
}

export interface DiffPreviewState {
  filePath: string;
  sectionLabel: string;
  content: string;
  loading: boolean;
}

export function createRepoDetailStore(workspaceStore: WorkspaceStore) {
  const commits = signal<GitCommitItem[]>([]);
  const commitsLoading = signal(false);
  const commitsError = signal<string | null>(null);
  const historyQuery = signal("");

  const selectedCommitHash = signal<string | null>(null);
  const selectedCommitDetail = signal<GitCommitDetail | null>(null);
  const commitDetailLoading = signal(false);
  const commitDetailError = signal<string | null>(null);

  const changes = signal<GitChangesSummary | null>(null);
  const changesLoading = signal(false);
  const changesError = signal<string | null>(null);

  const commitMessage = signal("");
  const actionBusy = signal(false);
  const actionStatus = signal<ActionStatus | null>(null);
  const diffPreview = signal<DiffPreviewState | null>(null);
  const changesPaneWidth = signal<number>(DEFAULT_CHANGES_WIDTH);
  const changesViewMode = signal<ChangesViewMode>("tree");
  const commitDetailHeight = signal<number>(DEFAULT_COMMIT_DETAIL_HEIGHT);
  const showAllBranches = signal<boolean>(false);

  let currentRepoPath: string | null = null;
  let loadGeneration = 0;
  let detailGeneration = 0;
  let diffGeneration = 0;

  const initLayout = async (): Promise<void> => {
    const [savedWidth, savedMode, savedDetailHeight] = await Promise.all([
      loadChangesWidth(),
      loadChangesViewMode(),
      loadCommitDetailHeight(),
    ]);
    batch(() => {
      changesPaneWidth.set(savedWidth);
      changesViewMode.set(savedMode);
      commitDetailHeight.set(savedDetailHeight);
    });
  };

  const updateChangesPaneWidth = (width: number): void => {
    const clamped = clampChangesWidth(width);
    changesPaneWidth.set(clamped);
    void saveChangesWidth(clamped);
  };

  const updateCommitDetailHeight = (height: number): void => {
    const clamped = clampCommitDetailHeight(height);
    commitDetailHeight.set(clamped);
    void saveCommitDetailHeight(clamped);
  };

  const toggleChangesViewMode = (): void => {
    const next: ChangesViewMode = changesViewMode() === "tree" ? "flat" : "tree";
    changesViewMode.set(next);
    void saveChangesViewMode(next);
  };

  const loadHistoryForPath = async (repoPath: string, gen: number): Promise<void> => {
    commitsLoading.set(true);
    commitsError.set(null);
    try {
      const list = await loadGitHistory(repoPath, {
        limit: 150,
        allBranches: showAllBranches(),
      });
      if (gen !== loadGeneration || currentRepoPath !== repoPath) return;
      commits.set(list);
    } catch (err) {
      if (gen !== loadGeneration || currentRepoPath !== repoPath) return;
      commitsError.set(err instanceof Error ? err.message : "读取提交历史失败");
      commits.set([]);
    } finally {
      if (gen === loadGeneration && currentRepoPath === repoPath) {
        commitsLoading.set(false);
      }
    }
  };

  const loadChangesForPath = async (repoPath: string, gen: number): Promise<void> => {
    changesLoading.set(true);
    changesError.set(null);
    try {
      const summary = await loadGitChanges(repoPath);
      if (gen !== loadGeneration || currentRepoPath !== repoPath) return;
      changes.set(summary);
    } catch (err) {
      if (gen !== loadGeneration || currentRepoPath !== repoPath) return;
      changesError.set(err instanceof Error ? err.message : "读取工作区变更失败");
      changes.set(null);
    } finally {
      if (gen === loadGeneration && currentRepoPath === repoPath) {
        changesLoading.set(false);
      }
    }
  };

  const refreshCurrentRepo = async (): Promise<void> => {
    const repoPath = currentRepoPath;
    if (!repoPath) return;
    loadGeneration += 1;
    const gen = loadGeneration;
    await Promise.all([
      loadHistoryForPath(repoPath, gen),
      loadChangesForPath(repoPath, gen),
    ]);
  };

  const refreshHistoryOnly = async (): Promise<void> => {
    const repoPath = currentRepoPath;
    if (!repoPath) return;
    loadGeneration += 1;
    await loadHistoryForPath(repoPath, loadGeneration);
  };

  const refreshChangesOnly = async (): Promise<void> => {
    const repoPath = currentRepoPath;
    if (!repoPath) return;
    loadGeneration += 1;
    await loadChangesForPath(repoPath, loadGeneration);
  };

  const selectCommit = async (hash: string): Promise<void> => {
    const repoPath = currentRepoPath;
    if (!repoPath) return;

    if (selectedCommitHash() === hash && selectedCommitDetail()?.hash === hash) {
      return;
    }

    detailGeneration += 1;
    const gen = detailGeneration;
    batch(() => {
      selectedCommitHash.set(hash);
      selectedCommitDetail.set(null);
      commitDetailError.set(null);
      commitDetailLoading.set(true);
    });

    try {
      const detail = await loadCommitDetail(repoPath, hash);
      if (gen !== detailGeneration || currentRepoPath !== repoPath) return;
      selectedCommitDetail.set(detail);
    } catch (err) {
      if (gen !== detailGeneration || currentRepoPath !== repoPath) return;
      commitDetailError.set(err instanceof Error ? err.message : "读取提交详情失败");
    } finally {
      if (gen === detailGeneration && currentRepoPath === repoPath) {
        commitDetailLoading.set(false);
      }
    }
  };

  const clearCommitSelection = (): void => {
    detailGeneration += 1;
    batch(() => {
      selectedCommitHash.set(null);
      selectedCommitDetail.set(null);
      commitDetailError.set(null);
      commitDetailLoading.set(false);
    });
  };

  // 监听左侧选中的仓库切换
  effect(() => {
    const detail = workspaceStore.selectedRepoDetail();
    const nextPath = detail?.repo.path ?? null;

    if (nextPath === currentRepoPath) {
      return;
    }

    currentRepoPath = nextPath;
    loadGeneration += 1;
    detailGeneration += 1;
    diffGeneration += 1;

    batch(() => {
      commits.set([]);
      commitsError.set(null);
      commitsLoading.set(Boolean(nextPath));
      historyQuery.set("");
      selectedCommitHash.set(null);
      selectedCommitDetail.set(null);
      commitDetailError.set(null);
      commitDetailLoading.set(false);
      changes.set(null);
      changesError.set(null);
      changesLoading.set(Boolean(nextPath));
      commitMessage.set("");
      actionStatus.set(null);
      diffPreview.set(null);
    });

    if (nextPath) {
      const gen = loadGeneration;
      void Promise.all([
        loadHistoryForPath(nextPath, gen),
        loadChangesForPath(nextPath, gen),
      ]);
    }
  });

  const filteredCommits = computed<GitCommitItem[]>(() => {
    const q = historyQuery().trim().toLowerCase();
    const list = commits();
    if (!q) return list;

    return list.filter(
      (item) =>
        item.subject.toLowerCase().includes(q) ||
        item.authorName.toLowerCase().includes(q) ||
        item.shortHash.toLowerCase().includes(q) ||
        item.hash.toLowerCase().includes(q) ||
        item.refs.some((r) => r.name.toLowerCase().includes(q)),
    );
  });

  const graphLayout = computed<CommitGraphLayout>(() =>
    buildCommitGraphLayout(commits()),
  );

  const filteredGraphRows = computed<CommitGraphRow[]>(() => {
    const q = historyQuery().trim().toLowerCase();
    const rows = graphLayout().rows;
    if (!q) return rows;

    return rows.filter(({ commit }) =>
      commit.subject.toLowerCase().includes(q) ||
      commit.authorName.toLowerCase().includes(q) ||
      commit.shortHash.toLowerCase().includes(q) ||
      commit.hash.toLowerCase().includes(q) ||
      commit.refs.some((r) => r.name.toLowerCase().includes(q)),
    );
  });

  const toggleShowAllBranches = (): void => {
    showAllBranches.update((v) => !v);
    void refreshHistoryOnly();
  };

  const runRepoAction = async (
    task: (repoPath: string) => Promise<string | void>,
    options?: { refreshWorkspaceBranch?: boolean; refreshHistory?: boolean },
  ): Promise<boolean> => {
    const detail = workspaceStore.selectedRepoDetail();
    if (!detail || actionBusy()) return false;
    const repoPath = detail.repo.path;
    const projectId = detail.project.id;

    actionBusy.set(true);
    actionStatus.set(null);
    try {
      const msg = await task(repoPath);
      if (msg) {
        actionStatus.set({ kind: "success", message: msg });
      }
      if (options?.refreshHistory) {
        await refreshCurrentRepo();
      } else {
        await refreshChangesOnly();
      }
      if (options?.refreshWorkspaceBranch) {
        void workspaceStore.refreshProject(projectId);
      }
      return true;
    } catch (err) {
      actionStatus.set({
        kind: "error",
        message: err instanceof Error ? err.message : "操作执行失败",
      });
      return false;
    } finally {
      actionBusy.set(false);
    }
  };

  const handleStageFile = (filePath: string) =>
    runRepoAction(async (repoPath) => {
      await stageFile(repoPath, filePath);
    });

  const handleStageFiles = (filePaths: string[]) =>
    runRepoAction(async (repoPath) => {
      await stageFiles(repoPath, filePaths);
    });

  const handleStageAll = () =>
    runRepoAction(async (repoPath) => {
      await stageAll(repoPath);
    });

  const handleUnstageFile = (filePath: string) =>
    runRepoAction(async (repoPath) => {
      await unstageFile(repoPath, filePath);
    });

  const handleUnstageFiles = (filePaths: string[]) =>
    runRepoAction(async (repoPath) => {
      await unstageFiles(repoPath, filePaths);
    });

  const handleUnstageAll = () =>
    runRepoAction(async (repoPath) => {
      await unstageAll(repoPath);
    });

  const handleDiscardFile = (change: GitFileChange) =>
    runRepoAction(async (repoPath) => {
      await discardFileChange(repoPath, change);
      return `已放弃 ${change.path} 的改动`;
    });

  const handleCommit = async (options?: {
    stageAllIfEmpty?: boolean;
    pushAfter?: boolean;
  }): Promise<boolean> => {
    const msg = commitMessage().trim();
    if (!msg) {
      actionStatus.set({ kind: "error", message: "请先输入提交信息" });
      return false;
    }

    const currentChanges = changes();
    const stagedCount = currentChanges?.staged.length ?? 0;
    const branch = currentChanges?.branch;

    return runRepoAction(
      async (repoPath) => {
        if (stagedCount === 0 && options?.stageAllIfEmpty) {
          await stageAll(repoPath);
        }
        await commitChanges(repoPath, msg);
        commitMessage.set("");
        if (options?.pushAfter) {
          const pushMsg = await pushChanges(repoPath, branch);
          return `已提交并推送：${pushMsg}`;
        }
        return "提交成功";
      },
      { refreshWorkspaceBranch: true, refreshHistory: true },
    );
  };

  const handlePush = () => {
    const branch = changes()?.branch;
    return runRepoAction(
      async (repoPath) => {
        const msg = await pushChanges(repoPath, branch);
        return msg || "推送成功";
      },
      { refreshWorkspaceBranch: true, refreshHistory: true },
    );
  };

  const handlePull = () => {
    const branch = changes()?.branch;
    return runRepoAction(
      async (repoPath) => {
        const msg = await pullChanges(repoPath, branch);
        return msg || "拉取完成";
      },
      { refreshWorkspaceBranch: true, refreshHistory: true },
    );
  };

  const openDiffWithLoader = async (
    filePath: string,
    sectionLabel: string,
    loader: (repoPath: string) => Promise<string>,
  ): Promise<void> => {
    const repoPath = currentRepoPath;
    if (!repoPath) return;

    diffGeneration += 1;
    const gen = diffGeneration;

    diffPreview.set({
      filePath,
      sectionLabel,
      content: "",
      loading: true,
    });

    try {
      const content = await loader(repoPath);
      if (gen !== diffGeneration || currentRepoPath !== repoPath) return;
      diffPreview.set({
        filePath,
        sectionLabel,
        content,
        loading: false,
      });
    } catch (err) {
      if (gen !== diffGeneration || currentRepoPath !== repoPath) return;
      diffPreview.set({
        filePath,
        sectionLabel,
        content: err instanceof Error ? err.message : "加载 Diff 失败",
        loading: false,
      });
    }
  };

  const openFileDiff = (change: GitFileChange): Promise<void> => {
    const sectionLabel =
      change.section === "staged"
        ? "已暂存的变更"
        : change.section === "untracked"
          ? "未跟踪的文件"
          : "未暂存的变更";
    return openDiffWithLoader(change.path, sectionLabel, (repoPath) =>
      loadFileDiff(repoPath, change),
    );
  };

  const openCommitFileDiff = (hash: string, file: GitCommitFileStat): Promise<void> => {
    const statusMap: Record<GitCommitFileStat["status"], string> = {
      A: "新增",
      M: "修改",
      D: "删除",
      R: "重命名",
      C: "复制",
      T: "类型变更",
      U: "未合并",
    };
    const label = `提交 ${hash.slice(0, 7)} · ${statusMap[file.status]}`;
    const displayPath = file.origPath ? `${file.origPath} → ${file.path}` : file.path;
    return openDiffWithLoader(displayPath, label, (repoPath) =>
      loadCommitFileDiff(repoPath, hash, file),
    );
  };

  const closeFileDiff = (): void => {
    diffGeneration += 1;
    diffPreview.set(null);
  };

  const clearActionStatus = (): void => {
    actionStatus.set(null);
  };

  return {
    commits,
    commitsLoading,
    commitsError,
    historyQuery,
    filteredCommits,
    graphLayout,
    filteredGraphRows,
    showAllBranches,
    selectedCommitHash,
    selectedCommitDetail,
    commitDetailLoading,
    commitDetailError,
    changes,
    changesLoading,
    changesError,
    commitMessage,
    actionBusy,
    actionStatus,
    diffPreview,
    changesPaneWidth,
    changesViewMode,
    commitDetailHeight,
    initLayout,
    updateChangesPaneWidth,
    updateCommitDetailHeight,
    toggleChangesViewMode,
    toggleShowAllBranches,
    refreshCurrentRepo,
    refreshHistoryOnly,
    refreshChangesOnly,
    selectCommit,
    clearCommitSelection,
    stageFile: handleStageFile,
    stageFiles: handleStageFiles,
    stageAll: handleStageAll,
    unstageFile: handleUnstageFile,
    unstageFiles: handleUnstageFiles,
    unstageAll: handleUnstageAll,
    discardFile: handleDiscardFile,
    commit: handleCommit,
    push: handlePush,
    pull: handlePull,
    openFileDiff,
    openCommitFileDiff,
    closeFileDiff,
    clearActionStatus,
  };
}

export type RepoDetailStore = ReturnType<typeof createRepoDetailStore>;
