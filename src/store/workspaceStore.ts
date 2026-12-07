import path from "path";
import { batch, computed, signal } from "nsh";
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
import type { ProjectConfig, ProjectScanState, RepoInfo, SelectedRepo } from "../types";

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

export function createWorkspaceStore() {
  const projects = signal<ProjectConfig[]>([]);
  const scanStates = signal<Record<string, ProjectScanState>>({});
  const searchQuery = signal("");
  const selectedRepo = signal<SelectedRepo | null>(null);
  const sidebarWidth = signal<number>(DEFAULT_SIDEBAR_WIDTH);
  const addDialogOpen = signal(false);
  const isRefreshingAll = signal(false);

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
      setProjectScanState(projectId, {
        repos,
        loading: false,
        error: null,
        lastScannedAt: Date.now(),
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

  const selectRepo = (projectId: string, repoPath: string): void => {
    selectedRepo.set({ projectId, repoPath });
  };

  const updateSidebarWidth = (width: number): void => {
    const clamped = clampSidebarWidth(width);
    sidebarWidth.set(clamped);
    void saveSidebarWidth(clamped);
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
    isRefreshingAll,
    filteredProjects,
    totalRepoCount,
    selectedRepoDetail,
    init,
    addProject,
    removeProject,
    toggleProjectCollapsed,
    refreshProject,
    refreshAll,
    selectRepo,
    updateSidebarWidth,
  };
}

export type WorkspaceStore = ReturnType<typeof createWorkspaceStore>;
