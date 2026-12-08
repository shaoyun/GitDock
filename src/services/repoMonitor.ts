import { effect, lifecycle, network, untracked, wakeCount } from "nsh";
import { currentWindow, isAvailable } from "nsh/desktop";
import type { RepoDetailStore } from "../store/repoDetailStore";
import type { WorkspaceStore } from "../store/workspaceStore";
import type { RepoInfo } from "../types";
import {
  fetchRepoRemotesSilent,
  loadRepoQuickStatus,
  type ParsedRepoQuickStatus,
} from "./gitRepoService";

export const ACTIVE_LOCAL_POLL_MS = 20_000;
export const INACTIVE_LOCAL_POLL_MS = 60_000;
export const FOCUS_REFRESH_COOLDOWN_MS = 3_000;
export const REMOTE_FETCH_INITIAL_DELAY_MS = 15_000;
export const REMOTE_FETCH_INTERVAL_MS = 5 * 60_000;
export const LOCAL_CONCURRENCY = 3;
export const REMOTE_CONCURRENCY = 2;
export const SLOW_REPO_THRESHOLD_MS = 800;
export const MAX_SLOW_REPO_BACKOFF_MS = 120_000;
export const ERROR_REPO_BACKOFF_MS = 60_000;
export const FETCH_ERROR_BACKOFF_MS = 10 * 60_000;

export interface RepoMonitorOptions {
  activeLocalPollMs?: number;
  inactiveLocalPollMs?: number;
  focusRefreshCooldownMs?: number;
  remoteFetchInitialDelayMs?: number;
  remoteFetchIntervalMs?: number;
  localConcurrency?: number;
  remoteConcurrency?: number;
}

export interface RepoMonitor {
  dispose: () => void;
}

async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const workerCount = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;

  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      await worker(items[index]);
    }
  });

  await Promise.all(workers);
}

/**
 * 创建自适应多仓库 Git 状态监控器：
 * - 前台活跃低频轮询（20s），失焦降频（60s），后台完全暂停；
 * - 窗口聚焦、睡眠唤醒、展开分组、手动刷新时按冷却策略立即同步；
 * - 全程使用 `--no-optional-locks` 与 `-unormal` 并限制并发与慢仓库退避，避免锁冲突与性能开销；
 * - 独立低频静默 `fetch`（默认 5 分钟）保持远程 `↓behind` 提示及时更新。
 */
export function createRepoMonitor(
  workspaceStore: WorkspaceStore,
  detailStore: RepoDetailStore,
  options: RepoMonitorOptions = {},
): RepoMonitor {
  const activePollMs = options.activeLocalPollMs ?? ACTIVE_LOCAL_POLL_MS;
  const inactivePollMs = options.inactiveLocalPollMs ?? INACTIVE_LOCAL_POLL_MS;
  const focusCooldownMs = options.focusRefreshCooldownMs ?? FOCUS_REFRESH_COOLDOWN_MS;
  const remoteInitialDelayMs =
    options.remoteFetchInitialDelayMs ?? REMOTE_FETCH_INITIAL_DELAY_MS;
  const remoteIntervalMs = options.remoteFetchIntervalMs ?? REMOTE_FETCH_INTERVAL_MS;
  const localConcurrency = options.localConcurrency ?? LOCAL_CONCURRENCY;
  const remoteConcurrency = options.remoteConcurrency ?? REMOTE_CONCURRENCY;

  let disposed = false;
  let localTimer: ReturnType<typeof setTimeout> | null = null;
  let remoteTimer: ReturnType<typeof setTimeout> | null = null;
  let localScheduleToken = 0;
  let remoteScheduleToken = 0;
  let hasRanRemoteFetch = false;
  let lastLocalScanAt: number | null = null;
  let lastRefreshNonce = untracked(workspaceStore.statusRefreshNonce);
  let prevLifecycle: "active" | "inactive" | "background" | null = null;
  let prevWakeCount: number | null = null;

  const inFlightLocal = new Set<string>();
  const inFlightRemote = new Set<string>();
  const nextLocalAllowedAt = new Map<string, number>();
  const nextRemoteAllowedAt = new Map<string, number>();
  const initialProbedPaths = new Set<string>();

  const clearLocalTimer = () => {
    if (localTimer !== null) {
      clearTimeout(localTimer);
      localTimer = null;
    }
  };

  const clearRemoteTimer = () => {
    if (remoteTimer !== null) {
      clearTimeout(remoteTimer);
      remoteTimer = null;
    }
  };

  const pruneStaleRepoKeys = () => {
    const knownPaths = new Set<string>();
    const states = untracked(workspaceStore.scanStates);
    for (const state of Object.values(states)) {
      for (const repo of state.repos) {
        knownPaths.add(repo.path);
      }
    }
    for (const p of nextLocalAllowedAt.keys()) {
      if (!knownPaths.has(p)) nextLocalAllowedAt.delete(p);
    }
    for (const p of nextRemoteAllowedAt.keys()) {
      if (!knownPaths.has(p)) nextRemoteAllowedAt.delete(p);
    }
    for (const p of initialProbedPaths) {
      if (!knownPaths.has(p)) initialProbedPaths.delete(p);
    }
  };

  const collectVisibleRepos = (): RepoInfo[] =>
    untracked(() => {
      const groups = workspaceStore.filteredProjects();
      const selectedPath = workspaceStore.selectedRepo()?.repoPath ?? null;
      const seen = new Set<string>();
      const collected: RepoInfo[] = [];

      for (const group of groups) {
        if (!group.isStandaloneRepo && group.effectiveCollapsed) {
          continue;
        }
        for (const repo of group.repos) {
          if (seen.has(repo.path)) continue;
          seen.add(repo.path);
          collected.push(repo);
        }
      }

      if (selectedPath) {
        const idx = collected.findIndex((r) => r.path === selectedPath);
        if (idx > 0) {
          const [selected] = collected.splice(idx, 1);
          collected.unshift(selected);
        }
      }

      return collected;
    });

  const applyAndSyncSelectedRepo = (
    updates: ReadonlyMap<string, ParsedRepoQuickStatus>,
  ) => {
    if (disposed || updates.size === 0) return;
    const events = workspaceStore.applyRepoStatuses(updates);
    if (events.length === 0) return;

    const selectedPath = untracked(() => workspaceStore.selectedRepo()?.repoPath ?? null);
    if (!selectedPath) return;

    const selectedEvent = events.find((ev) => ev.repoPath === selectedPath);
    if (!selectedEvent || !selectedEvent.hadPreviousStatus) return;
    if (untracked(detailStore.actionBusy)) return;

    if (selectedEvent.branchOrHeadChanged) {
      void detailStore.refreshCurrentRepo({ silent: true });
    } else if (selectedEvent.worktreeChanged) {
      void detailStore.refreshChangesOnly({ silent: true });
    }
  };

  const scanLocalRepos = async (
    targetPaths?: ReadonlySet<string>,
    scanOptions?: { ignoreBackoff?: boolean },
  ): Promise<void> => {
    if (disposed) return;

    pruneStaleRepoKeys();
    const now = Date.now();
    const visibleRepos = collectVisibleRepos();
    const candidates = visibleRepos.filter((repo) => {
      if (targetPaths && !targetPaths.has(repo.path)) return false;
      if (inFlightLocal.has(repo.path)) return false;
      if (!scanOptions?.ignoreBackoff && (nextLocalAllowedAt.get(repo.path) ?? 0) > now) {
        return false;
      }
      return true;
    });

    if (candidates.length === 0) return;

    lastLocalScanAt = now;
    const updates = new Map<string, ParsedRepoQuickStatus>();

    await runWithConcurrency(candidates, localConcurrency, async (repo) => {
      if (disposed) return;
      initialProbedPaths.add(repo.path);
      inFlightLocal.add(repo.path);
      const startedAt = Date.now();
      try {
        const parsed = await loadRepoQuickStatus(repo.path);
        const duration = Date.now() - startedAt;
        if (disposed) return;

        if (!parsed) {
          nextLocalAllowedAt.set(repo.path, Date.now() + ERROR_REPO_BACKOFF_MS);
          return;
        }

        if (duration > SLOW_REPO_THRESHOLD_MS) {
          nextLocalAllowedAt.set(
            repo.path,
            Date.now() + Math.min(duration * 20, MAX_SLOW_REPO_BACKOFF_MS),
          );
        } else {
          nextLocalAllowedAt.delete(repo.path);
        }
        updates.set(repo.path, parsed);
      } finally {
        inFlightLocal.delete(repo.path);
      }
    });

    if (disposed) return;
    applyAndSyncSelectedRepo(updates);
  };

  const scheduleNextLocalPoll = () => {
    if (disposed) return;
    const lc = untracked(lifecycle);
    if (lc === "background") {
      clearLocalTimer();
      return;
    }

    clearLocalTimer();
    const token = ++localScheduleToken;
    const delay = lc === "active" ? activePollMs : inactivePollMs;
    localTimer = setTimeout(() => {
      localTimer = null;
      if (disposed || token !== localScheduleToken) return;
      void (async () => {
        await scanLocalRepos();
        if (disposed || token !== localScheduleToken) return;
        scheduleNextLocalPoll();
      })();
    }, delay);
  };

  const triggerImmediateLocalScan = async (scanOptions?: {
    ignoreBackoff?: boolean;
  }): Promise<void> => {
    if (disposed) return;
    const lc = untracked(lifecycle);
    if (lc === "background") return;

    clearLocalTimer();
    const token = ++localScheduleToken;
    await scanLocalRepos(undefined, scanOptions);
    if (disposed || token !== localScheduleToken) return;
    scheduleNextLocalPoll();
  };

  const runRemoteFetchOnce = async (): Promise<void> => {
    if (disposed) return;
    const net = untracked(network);
    if (!net.online || net.constrained) return;

    const now = Date.now();
    const busy = untracked(detailStore.actionBusy);
    const selectedPath = untracked(() => workspaceStore.selectedRepo()?.repoPath ?? null);
    const visibleRepos = collectVisibleRepos();

    const candidates = visibleRepos.filter((repo) => {
      if (!repo.status?.upstream) return false;
      if (inFlightRemote.has(repo.path)) return false;
      if ((nextRemoteAllowedAt.get(repo.path) ?? 0) > now) return false;
      if (busy && selectedPath === repo.path) return false;
      return true;
    });

    if (candidates.length === 0) return;

    await runWithConcurrency(candidates, remoteConcurrency, async (repo) => {
      if (disposed) return;
      inFlightRemote.add(repo.path);
      try {
        const ok = await fetchRepoRemotesSilent(repo.path);
        if (disposed) return;
        if (!ok) {
          nextRemoteAllowedAt.set(repo.path, Date.now() + FETCH_ERROR_BACKOFF_MS);
          return;
        }
        nextRemoteAllowedAt.delete(repo.path);
        const parsed = await loadRepoQuickStatus(repo.path);
        if (disposed || !parsed) return;
        applyAndSyncSelectedRepo(new Map([[repo.path, parsed]]));
      } finally {
        inFlightRemote.delete(repo.path);
      }
    });
  };

  const scheduleNextRemoteFetch = (delayMs: number) => {
    if (disposed) return;
    const lc = untracked(lifecycle);
    if (lc === "background") {
      clearRemoteTimer();
      return;
    }

    clearRemoteTimer();
    const token = ++remoteScheduleToken;
    remoteTimer = setTimeout(() => {
      remoteTimer = null;
      if (disposed || token !== remoteScheduleToken) return;
      hasRanRemoteFetch = true;
      void (async () => {
        await runRemoteFetchOnce();
        if (disposed || token !== remoteScheduleToken) return;
        scheduleNextRemoteFetch(remoteIntervalMs);
      })();
    }, delayMs);
  };

  // 1. 监听可见仓库与手动刷新信号：首次发现未探测仓库或手动刷新时立即更新状态
  effect(() => {
    if (disposed) return;
    const groups = workspaceStore.filteredProjects();
    const nonce = workspaceStore.statusRefreshNonce();
    const lc = untracked(lifecycle);

    if (nonce !== lastRefreshNonce) {
      lastRefreshNonce = nonce;
      if (lc !== "background") {
        for (const group of groups) {
          for (const repo of group.repos) {
            nextLocalAllowedAt.delete(repo.path);
          }
        }
        void triggerImmediateLocalScan({ ignoreBackoff: true });
        return;
      }
    }

    const unprobed = new Set<string>();
    for (const group of groups) {
      if (!group.isStandaloneRepo && group.effectiveCollapsed) {
        continue;
      }
      for (const repo of group.repos) {
        if (!initialProbedPaths.has(repo.path)) {
          initialProbedPaths.add(repo.path);
          unprobed.add(repo.path);
        }
      }
    }

    if (unprobed.size > 0 && lc !== "background") {
      void scanLocalRepos(unprobed);
    }
  });

  // 2. 监听应用前后台状态与系统睡眠唤醒：后台完全暂停，回到前台或唤醒立即刷新并重置调度
  effect(() => {
    if (disposed) return;
    const lc = lifecycle();
    const wake = wakeCount();

    if (lc === "background") {
      localScheduleToken += 1;
      remoteScheduleToken += 1;
      clearLocalTimer();
      clearRemoteTimer();
      prevLifecycle = lc;
      prevWakeCount = wake;
      return;
    }

    if (prevLifecycle === null) {
      prevLifecycle = lc;
      prevWakeCount = wake;
      scheduleNextLocalPoll();
      scheduleNextRemoteFetch(remoteInitialDelayMs);
      return;
    }

    const wokeUp = prevWakeCount !== null && wake !== prevWakeCount;
    const resumedActive = prevLifecycle !== "active" && lc === "active";
    const modeChanged = prevLifecycle !== lc;

    prevLifecycle = lc;
    prevWakeCount = wake;

    if (remoteTimer === null) {
      scheduleNextRemoteFetch(hasRanRemoteFetch ? remoteIntervalMs : remoteInitialDelayMs);
    }

    if (wokeUp || resumedActive) {
      if (lastLocalScanAt === null || Date.now() - lastLocalScanAt >= focusCooldownMs) {
        void triggerImmediateLocalScan();
      } else {
        scheduleNextLocalPoll();
      }
      return;
    }

    if (modeChanged) {
      scheduleNextLocalPoll();
    }
  });

  // 3. 监听桌面窗口激活焦点：切回窗口时按冷却时间刷新一次状态
  let unlistenWindowFocus: (() => void) | null = null;
  if (isAvailable) {
    try {
      const win = currentWindow();
      unlistenWindowFocus = win.on("focusChange", ({ focused }) => {
        if (disposed || !focused) return;
        if (untracked(lifecycle) === "background") return;
        if (lastLocalScanAt !== null && Date.now() - lastLocalScanAt < focusCooldownMs) return;
        void triggerImmediateLocalScan();
      });
    } catch {
      // 无原生窗口上下文时忽略
    }
  }

  return {
    dispose: () => {
      if (disposed) return;
      disposed = true;
      localScheduleToken += 1;
      remoteScheduleToken += 1;
      clearLocalTimer();
      clearRemoteTimer();
      if (unlistenWindowFocus) {
        try {
          unlistenWindowFocus();
        } catch {
          // 忽略释放异常
        }
        unlistenWindowFocus = null;
      }
    },
  };
}
