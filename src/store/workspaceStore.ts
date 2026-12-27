import path from "path";
import { batch, computed, signal } from "nsh";
import { loadRepoQuickStatus, type ParsedRepoQuickStatus } from "../services/gitRepoService";
import { scanProjectFolder } from "../services/gitScanner";
import { expandHomePath } from "../services/macosBridge";
import {
  clampSidebarWidth,
  DEFAULT_SIDEBAR_WIDTH,
  loadProjects,
  loadSidebarWidth,
  saveProjects,
  saveSidebarWidth,
} from "../services/storage";
import type {
  ProjectConfig,
  ProjectScanState,
  RepoInfo,
  RepoQuickStatus,
  SelectedRepo,
} from "../types";

export interface FilteredProjectGroup {
  project: ProjectConfig;
  repos: RepoInfo[];
  totalCount: number;
  loading: boolean;
  error: string | null;
  effectiveCollapsed: boolean;
  /** 项目文件夹本身就是一个独立的 Git 仓库（不含嵌套子仓库） */
  isStandaloneRepo: boolean;
}

export interface AddProjectResult {
  ok: boolean;
  error?: string;
}

export interface RepoStatusChangeEvent {
  projectId: string;
  repoPath: string;
  hadPreviousStatus: boolean;
  branchOrHeadChanged: boolean;
  worktreeChanged: boolean;
}

function isSameQuickStatus(
  a: RepoQuickStatus | undefined,
  b: RepoQuickStatus | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.headOid === b.headOid &&
    a.upstream === b.upstream &&
    a.ahead === b.ahead &&
    a.behind === b.behind &&
    a.stagedCount === b.stagedCount &&
    a.unstagedCount === b.unstagedCount &&
    a.untrackedCount === b.untrackedCount &&
    a.conflictCount === b.conflictCount &&
    a.totalChangedFiles === b.totalChangedFiles &&
    a.worktreeSignature === b.worktreeSignature
  );
}

/** 将 fromId 移动到 targetId 之前或之后；无效或无需移动时返回原列表。 */
export function reorderProjectList(
  list: ProjectConfig[],
  fromId: string,
  targetId: string,
  placeAfter: boolean,
): ProjectConfig[] {
  if (!fromId || !targetId || fromId === targetId) return list;
  const fromIndex = list.findIndex((p) => p.id === fromId);
  const targetIndex = list.findIndex((p) => p.id === targetId);
  if (fromIndex < 0 || targetIndex < 0) return list;

  const next = list.slice();
  const [moved] = next.splice(fromIndex, 1);
  let insertAt = next.findIndex((p) => p.id === targetId);
  if (insertAt < 0) return list;
  if (placeAfter) insertAt += 1;
  next.splice(insertAt, 0, moved);

  if (next.every((item, index) => item.id === list[index]?.id)) {
    return list;
  }
  return next;
}

function resolveUpdatedBranch(prev: RepoInfo, parsed: ParsedRepoQuickStatus): string {
  if (
    parsed.isDetached &&
    prev.isDetached &&
    (prev.status
      ? prev.status.headOid === parsed.status.headOid
      : Boolean(prev.branch && !prev.branch.startsWith("@") && prev.branch !== "HEAD"))
  ) {
    return prev.branch;
  }
  return parsed.branch;
}

export function createWorkspaceStore() {
  const projects = signal<ProjectConfig[]>([]);
  const scanStates = signal<Record<string, ProjectScanState>>({});
  const searchQuery = signal("");
  const selectedRepo = signal<SelectedRepo | null>(null);
  const sidebarWidth = signal<number>(DEFAULT_SIDEBAR_WIDTH);
  const addDialogOpen = signal(false);
  const aboutDialogOpen = signal(false);
  const isRefreshingAll = signal(false);
  const statusRefreshNonce = signal(0);

  const setProjectScanState = (projectId: string, next: ProjectScanState) => {
    scanStates.update((prev) => ({
      ...prev,
      [projectId]: next,
    }));
  };

  const refreshProject = async (projectId: string): Promise<void> => {
    const project = projects().find((p) => p.id === projectId);
    if (!project) return;

    const prevState = scanStates()[projectId];
    setProjectScanState(projectId, {
      repos: prevState?.repos ?? [],
      loading: true,
      error: null,
      lastScannedAt: prevState?.lastScannedAt ?? null,
    });

    try {
      const repos = await scanProjectFolder(project.path);
      // 扫描完成时确认该项目尚未被移除
      if (!projects().some((p) => p.id === projectId)) return;
      const latestPrev = scanStates()[projectId];
      const prevStatusByPath = new Map<string, RepoQuickStatus>();
      for (const r of latestPrev?.repos ?? []) {
        if (r.status) {
          prevStatusByPath.set(r.path, r.status);
        }
      }
      const mergedRepos = repos.map((repo) => {
        const prevStatus = prevStatusByPath.get(repo.path);
        return prevStatus ? { ...repo, status: prevStatus } : repo;
      });
      batch(() => {
        setProjectScanState(projectId, {
          repos: mergedRepos,
          loading: false,
          error: null,
          lastScannedAt: Date.now(),
        });
        statusRefreshNonce.update((n) => n + 1);
      });
    } catch (err) {
      if (!projects().some((p) => p.id === projectId)) return;
      const message = err instanceof Error ? err.message : "扫描项目文件夹失败";
      setProjectScanState(projectId, {
        repos: [],
        loading: false,
        error: message,
        lastScannedAt: Date.now(),
      });
    }
  };

  const refreshAll = async (): Promise<void> => {
    const list = projects();
    if (list.length === 0) return;
    isRefreshingAll.set(true);
    try {
      await Promise.all(list.map((p) => refreshProject(p.id)));
    } finally {
      isRefreshingAll.set(false);
    }
  };

  const init = async (): Promise<void> => {
    const [savedProjects, savedWidth] = await Promise.all([
      loadProjects(),
      loadSidebarWidth(),
    ]);
    batch(() => {
      projects.set(savedProjects);
      sidebarWidth.set(savedWidth);
    });
    if (savedProjects.length > 0) {
      await refreshAll();
    }
  };

  const addProject = async (rawPath: string, customName?: string): Promise<AddProjectResult> => {
    const expanded = expandHomePath(rawPath);
    if (!expanded) {
      return { ok: false, error: "请输入或选择项目文件夹路径" };
    }

    const normalizedPath = path.resolve(expanded);

    if (projects().some((p) => path.resolve(p.path) === normalizedPath)) {
      return { ok: false, error: "该项目文件夹已在列表中" };
    }

    // 预先验证目录可访问且为文件夹，再写入持久化列表
    let initialRepos: RepoInfo[];
    try {
      initialRepos = await scanProjectFolder(normalizedPath);
    } catch (err) {
      const message = err instanceof Error ? err.message : "无法读取该文件夹";
      return { ok: false, error: message };
    }

    const folderName = path.basename(normalizedPath) || normalizedPath;
    const displayName = (customName ?? "").trim() || folderName;
    const id = `proj_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    const nextProject: ProjectConfig = {
      id,
      name: displayName,
      path: normalizedPath,
      collapsed: false,
    };

    const nextList = [...projects(), nextProject];
    batch(() => {
      projects.set(nextList);
      setProjectScanState(id, {
        repos: initialRepos,
        loading: false,
        error: null,
        lastScannedAt: Date.now(),
      });
    });

    await saveProjects(nextList);
    return { ok: true };
  };

  const removeProject = async (projectId: string): Promise<void> => {
    const nextList = projects().filter((p) => p.id !== projectId);
    batch(() => {
      projects.set(nextList);
      scanStates.update((prev) => {
        const copy = { ...prev };
        delete copy[projectId];
        return copy;
      });
      const currentSelected = selectedRepo();
      if (currentSelected?.projectId === projectId) {
        selectedRepo.set(null);
      }
    });
    await saveProjects(nextList);
  };

  const toggleProjectCollapsed = async (projectId: string): Promise<void> => {
    const nextList = projects().map((p) =>
      p.id === projectId ? { ...p, collapsed: !p.collapsed } : p,
    );
    projects.set(nextList);
    await saveProjects(nextList);
  };

  const reorderProjects = async (
    fromId: string,
    targetId: string,
    placeAfter: boolean,
  ): Promise<void> => {
    const nextList = reorderProjectList(projects(), fromId, targetId, placeAfter);
    if (nextList === projects()) return;
    projects.set(nextList);
    await saveProjects(nextList);
  };

  const moveProjectBy = async (projectId: string, delta: number): Promise<void> => {
    const list = projects();
    const index = list.findIndex((p) => p.id === projectId);
    const targetIndex = index + delta;
    if (index < 0 || targetIndex < 0 || targetIndex >= list.length) return;
    const targetId = list[targetIndex].id;
    await reorderProjects(projectId, targetId, delta > 0);
  };

  const selectRepo = (projectId: string, repoPath: string): void => {
    selectedRepo.set({ projectId, repoPath });
  };

  const updateSidebarWidth = (width: number): void => {
    const clamped = clampSidebarWidth(width);
    sidebarWidth.set(clamped);
    void saveSidebarWidth(clamped);
  };

  const applyRepoStatuses = (
    updates: ReadonlyMap<string, ParsedRepoQuickStatus>,
  ): RepoStatusChangeEvent[] => {
    if (updates.size === 0) return [];

    const prevStates = scanStates();
    let anyProjectChanged = false;
    const nextStates: Record<string, ProjectScanState> = {};
    const events: RepoStatusChangeEvent[] = [];

    for (const [projectId, state] of Object.entries(prevStates)) {
      let projectReposChanged = false;
      const nextRepos = state.repos.map((repo) => {
        const parsed = updates.get(repo.path);
        if (!parsed) return repo;

        const nextBranch = resolveUpdatedBranch(repo, parsed);
        const branchChanged = nextBranch !== repo.branch || parsed.isDetached !== repo.isDetached;
        const statusChanged = !isSameQuickStatus(repo.status, parsed.status);

        if (!branchChanged && !statusChanged) {
          return repo;
        }

        projectReposChanged = true;
        const prevStatus = repo.status;
        const branchOrHeadChanged =
          branchChanged ||
          !prevStatus ||
          prevStatus.headOid !== parsed.status.headOid ||
          prevStatus.upstream !== parsed.status.upstream ||
          prevStatus.ahead !== parsed.status.ahead ||
          prevStatus.behind !== parsed.status.behind;
        const worktreeChanged =
          !prevStatus || prevStatus.worktreeSignature !== parsed.status.worktreeSignature;

        events.push({
          projectId,
          repoPath: repo.path,
          hadPreviousStatus: Boolean(prevStatus),
          branchOrHeadChanged,
          worktreeChanged,
        });

        return {
          ...repo,
          branch: nextBranch,
          isDetached: parsed.isDetached,
          status: parsed.status,
        };
      });

      if (projectReposChanged) {
        anyProjectChanged = true;
        nextStates[projectId] = {
          ...state,
          repos: nextRepos,
        };
      } else {
        nextStates[projectId] = state;
      }
    }

    if (anyProjectChanged) {
      scanStates.set(nextStates);
    }

    return events;
  };

  const refreshRepoStatus = async (repoPath: string): Promise<RepoStatusChangeEvent[]> => {
    const parsed = await loadRepoQuickStatus(repoPath);
    if (!parsed) return [];
    return applyRepoStatuses(new Map([[repoPath, parsed]]));
  };

  const filteredProjects = computed<FilteredProjectGroup[]>(() => {
    const query = searchQuery().trim().toLowerCase();
    const states = scanStates();

    return projects()
      .map((project): FilteredProjectGroup | null => {
        const state = states[project.id];
        const allRepos = state?.repos ?? [];
        const loading = state?.loading ?? false;
        const error = state?.error ?? null;
        const isStandaloneRepo =
          !loading &&
          !error &&
          allRepos.length === 1 &&
          path.resolve(allRepos[0].path) === path.resolve(project.path);

        if (!query) {
          return {
            project,
            repos: allRepos,
            totalCount: allRepos.length,
            loading,
            error,
            effectiveCollapsed: project.collapsed,
            isStandaloneRepo,
          };
        }

        const projectMatch =
          project.name.toLowerCase().includes(query) ||
          project.path.toLowerCase().includes(query);

        const matchedRepos = projectMatch
          ? allRepos
          : allRepos.filter(
              (repo) =>
                repo.name.toLowerCase().includes(query) ||
                repo.branch.toLowerCase().includes(query),
            );

        if (!projectMatch && matchedRepos.length === 0) {
          return null;
        }

        return {
          project,
          repos: isStandaloneRepo ? allRepos : matchedRepos,
          totalCount: allRepos.length,
          loading,
          error,
          effectiveCollapsed: false,
          isStandaloneRepo,
        };
      })
      .filter((item): item is FilteredProjectGroup => item !== null);
  });

  const totalRepoCount = computed(() => {
    const states = scanStates();
    return projects().reduce((sum, p) => sum + (states[p.id]?.repos.length ?? 0), 0);
  });

  const selectedRepoDetail = computed(() => {
    const sel = selectedRepo();
    if (!sel) return null;
    const project = projects().find((p) => p.id === sel.projectId);
    if (!project) return null;
    const repos = scanStates()[sel.projectId]?.repos ?? [];
    const repo = repos.find((r) => r.path === sel.repoPath);
    if (!repo) return null;
    return { project, repo };
  });

  return {
    projects,
    scanStates,
    searchQuery,
    selectedRepo,
    sidebarWidth,
    addDialogOpen,
    aboutDialogOpen,
    isRefreshingAll,
    statusRefreshNonce,
    filteredProjects,
    totalRepoCount,
    selectedRepoDetail,
    init,
    addProject,
    removeProject,
    toggleProjectCollapsed,
    reorderProjects,
    moveProjectBy,
    refreshProject,
    refreshAll,
    applyRepoStatuses,
    refreshRepoStatus,
    selectRepo,
    updateSidebarWidth,
  };
}

export type WorkspaceStore = ReturnType<typeof createWorkspaceStore>;
