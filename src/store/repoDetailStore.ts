import { batch, computed, effect, signal } from "nsh";
import { buildCommitGraphLayout, type CommitGraphLayout, type CommitGraphRow } from "../services/gitGraphLayout";
import {
  cherryPickCommit,
  commitChanges,
  createBranchAtCommit,
  createTagAtCommit,
  discardFileChange,
  loadCommitDetail,
  loadCommitFileDiff,
  loadFileDiff,
  loadGitChanges,
  loadGitHistory,
  pullChanges,
  pushChanges,
  pushTagToRemote,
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
  loadChangesVisible,
  loadChangesWidth,
  loadCommitDetailHeight,
  saveChangesViewMode,
  saveChangesVisible,
  saveChangesWidth,
  saveCommitDetailHeight,
} from "../services/storage";
import type {
  BranchDialogTarget,
  CommitActionDialogTarget,
  FileDiffPayload,
  GitChangesSummary,
  GitCommitDetail,
  GitCommitFileStat,
  GitCommitItem,
  GitFileChange,
  ImageDiffPreviewData,
} from "../types";
import type { WorkspaceStore } from "./workspaceStore";

export interface ActionStatus {
  kind: "success" | "error";
  message: string;
  recovery?: "missing-upstream";
}

export interface DiffPreviewState {
  filePath: string;
  sectionLabel: string;
  kind: "text" | "image";
  content: string;
  image: ImageDiffPreviewData | null;
  loading: boolean;
}

function revokeBlobUrl(url: string | null | undefined): void {
  if (!url || !url.startsWith("blob:")) return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    // 忽略已释放或不可撤销的 URL
  }
}

function revokeImageDiffUrls(image: ImageDiffPreviewData | null | undefined): void {
  if (!image) return;
  revokeBlobUrl(image.before?.url);
  revokeBlobUrl(image.after?.url);
}

function revokeDiffPreviewState(state: DiffPreviewState | null): void {
  if (!state) return;
  revokeImageDiffUrls(state.image);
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
  const changesPaneVisible = signal<boolean>(true);
  const commitDetailHeight = signal<number>(DEFAULT_COMMIT_DETAIL_HEIGHT);
  const showAllBranches = signal<boolean>(false);
  /** 仅查看（不 checkout）的分支名；null 表示按「当前分支 / 全部分支」展示 */
  const historyBranchRef = signal<string | null>(null);
  const branchDialogTarget = signal<BranchDialogTarget | null>(null);
  const commitActionDialogTarget = signal<CommitActionDialogTarget | null>(null);
  const historyActionStatus = signal<{ kind: "success" | "error"; message: string } | null>(null);

  let currentRepoPath: string | null = null;
  let historyGeneration = 0;
  let changesGeneration = 0;
  let detailGeneration = 0;
  let diffGeneration = 0;

  const initLayout = async (): Promise<void> => {
    const [savedWidth, savedMode, savedDetailHeight, savedVisible] = await Promise.all([
      loadChangesWidth(),
      loadChangesViewMode(),
      loadCommitDetailHeight(),
      loadChangesVisible(),
    ]);
    batch(() => {
      changesPaneWidth.set(savedWidth);
      changesPaneVisible.set(savedVisible);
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

  const setChangesPaneVisible = (visible: boolean): void => {
    changesPaneVisible.set(visible);
    void saveChangesVisible(visible);
  };

  const toggleChangesViewMode = (): void => {
    const next: ChangesViewMode = changesViewMode() === "tree" ? "flat" : "tree";
    changesViewMode.set(next);
    void saveChangesViewMode(next);
  };

  const loadHistoryForPath = async (
    repoPath: string,
    gen: number,
    options?: { silent?: boolean },
  ): Promise<void> => {
    if (!options?.silent) {
      commitsLoading.set(true);
      commitsError.set(null);
    }
    try {
      const list = await loadGitHistory(repoPath, {
        limit: 150,
        allBranches: showAllBranches(),
        ref: historyBranchRef() ?? undefined,
      });
      if (gen !== historyGeneration || currentRepoPath !== repoPath) return;
      batch(() => {
        commits.set(list);
        commitsError.set(null);
      });
    } catch (err) {
      if (gen !== historyGeneration || currentRepoPath !== repoPath) return;
      if (!options?.silent) {
        commitsError.set(err instanceof Error ? err.message : "读取提交历史失败");
        commits.set([]);
      }
    } finally {
      if (gen === historyGeneration && currentRepoPath === repoPath) {
        commitsLoading.set(false);
      }
    }
  };

  const loadChangesForPath = async (
    repoPath: string,
    gen: number,
    options?: { silent?: boolean },
  ): Promise<void> => {
    if (!options?.silent) {
      changesLoading.set(true);
      changesError.set(null);
    }
    try {
      const summary = await loadGitChanges(repoPath);
      if (gen !== changesGeneration || currentRepoPath !== repoPath) return;
      batch(() => {
        changes.set(summary);
        changesError.set(null);
      });
    } catch (err) {
      if (gen !== changesGeneration || currentRepoPath !== repoPath) return;
      if (!options?.silent) {
        changesError.set(err instanceof Error ? err.message : "读取工作区变更失败");
        changes.set(null);
      }
    } finally {
      if (gen === changesGeneration && currentRepoPath === repoPath) {
        changesLoading.set(false);
      }
    }
  };

  const refreshCurrentRepo = async (options?: { silent?: boolean }): Promise<void> => {
    const repoPath = currentRepoPath;
    if (!repoPath) return;
    historyGeneration += 1;
    changesGeneration += 1;
    const histGen = historyGeneration;
    const chgGen = changesGeneration;
    await Promise.all([
      loadHistoryForPath(repoPath, histGen, options),
      loadChangesForPath(repoPath, chgGen, options),
    ]);
  };

  const refreshHistoryOnly = async (): Promise<void> => {
    const repoPath = currentRepoPath;
    if (!repoPath) return;
    historyGeneration += 1;
    await loadHistoryForPath(repoPath, historyGeneration);
  };

  const refreshChangesOnly = async (options?: { silent?: boolean }): Promise<void> => {
    const repoPath = currentRepoPath;
    if (!repoPath) return;
    changesGeneration += 1;
    await loadChangesForPath(repoPath, changesGeneration, options);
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
    historyGeneration += 1;
    changesGeneration += 1;
    detailGeneration += 1;
    diffGeneration += 1;

    batch(() => {
      commits.set([]);
      commitsError.set(null);
      commitsLoading.set(Boolean(nextPath));
      historyQuery.set("");
      historyBranchRef.set(null);
      selectedCommitHash.set(null);
      selectedCommitDetail.set(null);
      commitDetailError.set(null);
      commitDetailLoading.set(false);
      changes.set(null);
      changesError.set(null);
      changesLoading.set(Boolean(nextPath));
      commitMessage.set("");
      actionStatus.set(null);
      historyActionStatus.set(null);
      commitActionDialogTarget.set(null);
      revokeDiffPreviewState(diffPreview());
      diffPreview.set(null);
    });

    if (nextPath) {
      const histGen = historyGeneration;
      const chgGen = changesGeneration;
      void Promise.all([
        loadHistoryForPath(nextPath, histGen),
        loadChangesForPath(nextPath, chgGen),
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

  const setHistoryScope = (
    scope: { kind: "current" } | { kind: "all" } | { kind: "branch"; name: string },
  ): void => {
    batch(() => {
      showAllBranches.set(scope.kind === "all");
      historyBranchRef.set(scope.kind === "branch" ? scope.name : null);
    });
    void refreshHistoryOnly();
  };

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
      void workspaceStore.refreshRepoStatus(repoPath);
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : "操作执行失败";
      const missingUpstream =
        message.includes("尚未关联上游分支") || message.includes("尚未关联远程上游分支");
      actionStatus.set({
        kind: "error",
        message,
        recovery: missingUpstream ? "missing-upstream" : undefined,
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
    loader: (repoPath: string) => Promise<FileDiffPayload>,
  ): Promise<void> => {
    const repoPath = currentRepoPath;
    if (!repoPath) return;

    diffGeneration += 1;
    const gen = diffGeneration;

    revokeDiffPreviewState(diffPreview());
    diffPreview.set({
      filePath,
      sectionLabel,
      kind: "text",
      content: "",
      image: null,
      loading: true,
    });

    try {
      const payload = await loader(repoPath);
      if (gen !== diffGeneration || currentRepoPath !== repoPath) {
        if (payload.kind === "image") {
          revokeImageDiffUrls(payload.image);
        }
        return;
      }
      if (payload.kind === "image") {
        diffPreview.set({
          filePath,
          sectionLabel,
          kind: "image",
          content: payload.image.textDiff ?? "",
          image: payload.image,
          loading: false,
        });
      } else {
        diffPreview.set({
          filePath,
          sectionLabel,
          kind: "text",
          content: payload.content,
          image: null,
          loading: false,
        });
      }
    } catch (err) {
      if (gen !== diffGeneration || currentRepoPath !== repoPath) return;
      diffPreview.set({
        filePath,
        sectionLabel,
        kind: "text",
        content: err instanceof Error ? err.message : "加载 Diff 失败",
        image: null,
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
    revokeDiffPreviewState(diffPreview());
    diffPreview.set(null);
  };

  const clearActionStatus = (): void => {
    actionStatus.set(null);
  };

  const openBranchDialog = (target: BranchDialogTarget): void => {
    branchDialogTarget.set(target);
  };

  const closeBranchDialog = (): void => {
    branchDialogTarget.set(null);
  };

  const openCommitActionDialog = (target: CommitActionDialogTarget): void => {
    commitActionDialogTarget.set(target);
  };

  const closeCommitActionDialog = (): void => {
    commitActionDialogTarget.set(null);
  };

  const clearHistoryActionStatus = (): void => {
    historyActionStatus.set(null);
  };

  const handleCherryPickCommit = async (commit: GitCommitItem): Promise<boolean> => {
    const detail = workspaceStore.selectedRepoDetail();
    if (!detail || actionBusy()) return false;

    actionBusy.set(true);
    historyActionStatus.set(null);
    const mainline = commit.parents.length > 1 ? 1 : undefined;
    try {
      const msg = await cherryPickCommit(detail.repo.path, commit.hash, { mainline });
      historyActionStatus.set({ kind: "success", message: msg });
      await refreshCurrentRepo();
      void workspaceStore.refreshProject(detail.project.id);
      void workspaceStore.refreshRepoStatus(detail.repo.path);
      return true;
    } catch (err) {
      historyActionStatus.set({
        kind: "error",
        message: err instanceof Error ? err.message : "Cherry-Pick 失败",
      });
      await refreshCurrentRepo();
      return false;
    } finally {
      actionBusy.set(false);
    }
  };

  const handleCreateBranchFromCommit = async (
    target: CommitActionDialogTarget,
    branchName: string,
    checkout: boolean,
  ): Promise<string> => {
    const msg = await createBranchAtCommit(
      target.repoPath,
      branchName,
      target.commit.hash,
      checkout,
    );
    await notifyRepoBranchChanged(target.projectId, target.repoPath);
    historyActionStatus.set({ kind: "success", message: msg });
    return msg;
  };

  const handleCreateTagFromCommit = async (
    target: CommitActionDialogTarget,
    tagName: string,
    message?: string,
    options?: { pushToRemote?: boolean },
  ): Promise<string> => {
    const trimmed = tagName.trim();
    const msg = await createTagAtCommit(
      target.repoPath,
      trimmed,
      target.commit.hash,
      message,
    );
    if (workspaceStore.selectedRepo()?.repoPath === target.repoPath) {
      await refreshHistoryOnly();
    }
    if (!options?.pushToRemote) {
      historyActionStatus.set({ kind: "success", message: msg });
      return msg;
    }
    try {
      const pushMsg = await pushTagToRemote(target.repoPath, trimmed);
      const fullMsg = `${msg}，${pushMsg}`;
      historyActionStatus.set({ kind: "success", message: fullMsg });
      return fullMsg;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "推送标签失败";
      const partialMsg = `${msg}，但推送到远程失败：${errMsg}`;
      historyActionStatus.set({ kind: "error", message: partialMsg });
      return partialMsg;
    }
  };

  const notifyRepoBranchChanged = async (
    projectId: string,
    repoPath: string,
  ): Promise<void> => {
    await workspaceStore.refreshProject(projectId);
    void workspaceStore.refreshRepoStatus(repoPath);
    if (workspaceStore.selectedRepo()?.repoPath === repoPath) {
      await refreshCurrentRepo();
    }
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
    historyBranchRef,
    setHistoryScope,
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
    changesPaneVisible,
    setChangesPaneVisible,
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
    branchDialogTarget,
    openBranchDialog,
    closeBranchDialog,
    commitActionDialogTarget,
    historyActionStatus,
    openCommitActionDialog,
    closeCommitActionDialog,
    clearHistoryActionStatus,
    cherryPickCommit: handleCherryPickCommit,
    createBranchFromCommit: handleCreateBranchFromCommit,
    createTagFromCommit: handleCreateTagFromCommit,
    notifyRepoBranchChanged,
  };
}

export type RepoDetailStore = ReturnType<typeof createRepoDetailStore>;
