import { computed, effect, Scroll, signal, Text, View } from "nsh";
import { AlertDialog, Button, Dialog, Input } from "nsh/base";
import {
  checkoutLocalBranch,
  checkoutRemoteBranch,
  createAndCheckoutBranch,
  deleteLocalBranch,
  deleteRemoteBranch,
  fetchRepoRemotes,
  loadGitBranches,
  mergeBranchIntoCurrent,
  pullChanges,
  pullFromRemoteBranch,
  pushChanges,
  rebaseCurrentOntoBranch,
  renameLocalBranch,
  setBranchUpstream,
  unsetBranchUpstream,
} from "../services/gitRepoService";
import type { RepoDetailStore } from "../store/repoDetailStore";
import type { GitBranchItem, GitBranchesResult } from "../types";
import { GitBranchIcon } from "./Icons";

export interface BranchManagerDialogProps {
  detailStore: RepoDetailStore;
}

const REMOTE_COLLAPSED_LIMIT = 8;

type InlineFormMode =
  | { kind: "create"; baseRef?: string }
  | { kind: "rename"; oldName: string }
  | { kind: "set-upstream"; localBranch: string; currentUpstream: string | null };

export function BranchManagerDialog(props: BranchManagerDialogProps) {
  const branchesData = signal<GitBranchesResult | null>(null);
  const loading = signal(false);
  const busy = signal(false);
  const query = signal("");
  const showAllRemote = signal(false);
  const selectedKey = signal<string | null>(null);
  const statusFeedback = signal<{ kind: "success" | "error"; message: string } | null>(null);
  const inlineForm = signal<InlineFormMode | null>(null);
  const inlineInput = signal("");

  let activeRepoPath: string | null = null;
  let loadGen = 0;
  let consumedInitialAction = false;

  const refreshBranches = async (repoPath: string, gen: number): Promise<void> => {
    loading.set(true);
    try {
      const result = await loadGitBranches(repoPath);
      if (gen !== loadGen || activeRepoPath !== repoPath) return;
      branchesData.set(result);

      // 优先保持当前选中项，否则默认选中当前分支（或首个本地/远程分支）
      const prevKey = selectedKey();
      const allItems = [...result.local, ...result.remote];
      const stillExists =
        prevKey && allItems.some((item) => `${item.kind}:${item.name}` === prevKey);
      if (!stillExists) {
        const defaultItem =
          result.local.find((b) => b.isCurrent) ?? result.local[0] ?? result.remote[0] ?? null;
        selectedKey.set(defaultItem ? `${defaultItem.kind}:${defaultItem.name}` : null);
      }

      if (
        !consumedInitialAction &&
        props.detailStore.branchDialogTarget()?.initialAction === "set-upstream"
      ) {
        consumedInitialAction = true;
        if (!result.isDetached && result.currentBranch) {
          const currentLocal = result.local.find((b) => b.name === result.currentBranch);
          selectedKey.set(`local:${result.currentBranch}`);
          inlineForm.set({
            kind: "set-upstream",
            localBranch: result.currentBranch,
            currentUpstream: currentLocal?.upstream ?? null,
          });
        }
      }
    } catch (err) {
      if (gen !== loadGen || activeRepoPath !== repoPath) return;
      statusFeedback.set({
        kind: "error",
        message: err instanceof Error ? err.message : "加载分支列表失败",
      });
    } finally {
      if (gen === loadGen && activeRepoPath === repoPath) {
        loading.set(false);
      }
    }
  };

  effect(() => {
    const target = props.detailStore.branchDialogTarget();
    const nextPath = target?.repoPath ?? null;
    if (!nextPath) {
      activeRepoPath = null;
      return;
    }

    activeRepoPath = nextPath;
    loadGen += 1;
    const gen = loadGen;
    consumedInitialAction = false;

    branchesData.set(null);
    query.set("");
    showAllRemote.set(false);
    selectedKey.set(null);
    statusFeedback.set(null);
    inlineForm.set(null);
    inlineInput.set("");
    busy.set(false);

    void refreshBranches(nextPath, gen);
  });

  const filteredLocal = computed<GitBranchItem[]>(() => {
    const list = branchesData()?.local ?? [];
    const q = query().trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        (b.upstream?.toLowerCase().includes(q) ?? false),
    );
  });

  const allFilteredRemote = computed<GitBranchItem[]>(() => {
    const list = branchesData()?.remote ?? [];
    const q = query().trim().toLowerCase();
    if (!q) return list;
    return list.filter((b) => b.name.toLowerCase().includes(q));
  });

  const visibleRemote = computed<GitBranchItem[]>(() => {
    const list = allFilteredRemote();
    const q = query().trim();
    if (q || showAllRemote() || list.length <= REMOTE_COLLAPSED_LIMIT) {
      return list;
    }
    return list.slice(0, REMOTE_COLLAPSED_LIMIT);
  });

  const hiddenRemoteCount = computed(() => {
    const total = allFilteredRemote().length;
    const shown = visibleRemote().length;
    return Math.max(0, total - shown);
  });

  const selectedBranch = computed<GitBranchItem | null>(() => {
    const data = branchesData();
    if (!data) return null;
    const key = selectedKey();
    const all = [...data.local, ...data.remote];
    if (key) {
      const found = all.find((b) => `${b.kind}:${b.name}` === key);
      if (found) return found;
    }
    return data.local.find((b) => b.isCurrent) ?? data.local[0] ?? data.remote[0] ?? null;
  });

  const currentBranchLabel = () => {
    const data = branchesData();
    if (!data) return "读取中…";
    return data.isDetached ? "HEAD (游离)" : data.currentBranch;
  };

  const runBranchAction = async (
    task: (repoPath: string) => Promise<string>,
    options?: { closeOnSuccess?: boolean },
  ): Promise<void> => {
    const target = props.detailStore.branchDialogTarget();
    if (!target || busy()) return;

    busy.set(true);
    statusFeedback.set(null);
    try {
      const msg = await task(target.repoPath);
      await props.detailStore.notifyRepoBranchChanged(target.projectId, target.repoPath);

      if (options?.closeOnSuccess) {
        props.detailStore.closeBranchDialog();
        return;
      }

      inlineForm.set(null);
      inlineInput.set("");
      statusFeedback.set({ kind: "success", message: msg });
      loadGen += 1;
      await refreshBranches(target.repoPath, loadGen);
    } catch (err) {
      statusFeedback.set({
        kind: "error",
        message: err instanceof Error ? err.message : "操作失败",
      });
    } finally {
      busy.set(false);
    }
  };

  const handleFetch = () =>
    runBranchAction((repoPath) => fetchRepoRemotes(repoPath));

  const handleCheckoutSelected = () => {
    const branch = selectedBranch();
    if (!branch || branch.isCurrent) return;
    if (branch.kind === "local") {
      void runBranchAction((repoPath) => checkoutLocalBranch(repoPath, branch.name), {
        closeOnSuccess: true,
      });
      return;
    }
    const existingLocalNames = (branchesData()?.local ?? []).map((b) => b.name);
    void runBranchAction(
      (repoPath) => checkoutRemoteBranch(repoPath, branch, existingLocalNames),
      { closeOnSuccess: true },
    );
  };

  const handleMergeSelected = () => {
    const branch = selectedBranch();
    if (!branch || branch.isCurrent) return;
    void runBranchAction((repoPath) => mergeBranchIntoCurrent(repoPath, branch.name));
  };

  const handleRebaseOntoSelected = () => {
    const branch = selectedBranch();
    if (!branch || branch.isCurrent || branch.kind !== "local") return;
    void runBranchAction((repoPath) => rebaseCurrentOntoBranch(repoPath, branch.name));
  };

  const handlePullCurrent = () => {
    const current = branchesData()?.currentBranch;
    void runBranchAction((repoPath) => pullChanges(repoPath, current));
  };

  const handlePushCurrent = () => {
    const current = branchesData()?.currentBranch;
    void runBranchAction((repoPath) => pushChanges(repoPath, current));
  };

  const handlePullSelectedRemote = () => {
    const branch = selectedBranch();
    if (!branch || branch.kind !== "remote") return;
    void runBranchAction((repoPath) =>
      pullFromRemoteBranch(repoPath, branch.remoteName ?? "origin", branch.shortName),
    );
  };

  const handleSetSelectedRemoteAsUpstream = () => {
    const branch = selectedBranch();
    const data = branchesData();
    if (!branch || branch.kind !== "remote" || !data || data.isDetached || !data.currentBranch) {
      return;
    }
    void runBranchAction((repoPath) =>
      setBranchUpstream(repoPath, data.currentBranch, branch.name),
    );
  };

  const handleConfirmDelete = async () => {
    const target = props.detailStore.branchDialogTarget();
    const branch = selectedBranch();
    if (!target || !branch || branch.isCurrent || busy()) return;

    const { action } = await AlertDialog.show({
      title:
        branch.kind === "local"
          ? `删除本地分支「${branch.name}」？`
          : `删除远程分支「${branch.name}」？`,
      description:
        branch.kind === "local"
          ? "删除后若该分支包含未合并提交，Git 默认会拦截删除并提示确认。"
          : `此操作将向远程 ${branch.remoteName ?? "origin"} 发起删除请求，影响团队共享引用。`,
      actions: [
        { id: "cancel", label: "取消", role: "cancel" },
        { id: "delete", label: "删除", role: "destructive" },
      ],
    });
    if (action !== "delete") return;

    if (branch.kind === "remote") {
      await runBranchAction((repoPath) =>
        deleteRemoteBranch(repoPath, branch.remoteName ?? "origin", branch.shortName),
      );
      return;
    }

    busy.set(true);
    statusFeedback.set(null);
    try {
      const msg = await deleteLocalBranch(target.repoPath, branch.name, false);
      await props.detailStore.notifyRepoBranchChanged(target.projectId, target.repoPath);
      statusFeedback.set({ kind: "success", message: msg });
      loadGen += 1;
      await refreshBranches(target.repoPath, loadGen);
    } catch (err) {
      const message = err instanceof Error ? err.message : "删除分支失败";
      if (message.toLowerCase().includes("not fully merged")) {
        busy.set(false);
        const forceConfirm = await AlertDialog.show({
          title: `分支「${branch.name}」尚未完全合并`,
          description: "是否强制删除该本地分支（git branch -D）？未合并的提交可能无法通过分支引用找回。",
          actions: [
            { id: "cancel", label: "取消", role: "cancel" },
            { id: "force", label: "强制删除", role: "destructive" },
          ],
        });
        if (forceConfirm.action === "force") {
          await runBranchAction((repoPath) => deleteLocalBranch(repoPath, branch.name, true));
        }
        return;
      }
      statusFeedback.set({ kind: "error", message });
    } finally {
      busy.set(false);
    }
  };

  const openCreateForm = (baseRef?: string) => {
    statusFeedback.set(null);
    inlineForm.set({ kind: "create", baseRef });
    inlineInput.set("");
  };

  const openRenameForm = (oldName: string) => {
    statusFeedback.set(null);
    inlineForm.set({ kind: "rename", oldName });
    inlineInput.set(oldName);
  };

  const openSetUpstreamForm = (localBranch: string, currentUpstream: string | null) => {
    statusFeedback.set(null);
    inlineForm.set({ kind: "set-upstream", localBranch, currentUpstream });
  };

  const submitInlineForm = () => {
    const form = inlineForm();
    if (!form) return;
    const nextName = inlineInput().trim();
    if (!nextName) {
      statusFeedback.set({ kind: "error", message: "分支名称不能为空" });
      return;
    }

    if (form.kind === "create") {
      void runBranchAction(
        (repoPath) => createAndCheckoutBranch(repoPath, nextName, form.baseRef),
        { closeOnSuccess: true },
      );
      return;
    }

    if (form.kind !== "rename") return;

    if (nextName === form.oldName) {
      inlineForm.set(null);
      return;
    }

    void runBranchAction(async (repoPath) => {
      const msg = await renameLocalBranch(repoPath, form.oldName, nextName);
      selectedKey.set(`local:${nextName}`);
      return msg;
    });
  };

  return (
    <Dialog
      testID="branch-manager-dialog"
      open={Boolean(props.detailStore.branchDialogTarget())}
      animation="fade"
      accessibilityLabel="Git 分支切换与管理"
      onOpenChange={(e) => {
        if (!e.open && !busy()) {
          props.detailStore.closeBranchDialog();
        }
      }}
      backdropClass="bg-black/45"
      class="flex-1 items-center justify-center p-6"
    >
      <View class="h-[500px] w-[680px] overflow-hidden rounded-2xl border border-zinc-200/90 bg-white font-sans shadow-2xl dark:border-zinc-800 dark:bg-[#16171B]">
        {/* 顶部栏 */}
        <View class="flex-row items-center justify-between gap-2 border-b border-zinc-200/90 px-4 py-3 dark:border-zinc-800/90">
          <View class="min-w-0 flex-1 flex-row items-center gap-2">
            <Text
              style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
              class="text-[13px] font-semibold text-zinc-900 dark:text-zinc-50"
            >
              {`Git 分支 · ${props.detailStore.branchDialogTarget()?.repoName ?? ""}`}
            </Text>
            <View class="flex-row items-center gap-1 rounded-md border border-zinc-200/80 bg-zinc-50 px-2 py-0.5 dark:border-zinc-700/80 dark:bg-zinc-900">
              <GitBranchIcon size={11} tone={() => (branchesData()?.isDetached ? "detached" : "selected")} />
              <Text
                style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                class="text-[11px] font-medium text-zinc-700 dark:text-zinc-300"
              >
                {currentBranchLabel()}
              </Text>
            </View>
          </View>

          <View class="flex-row items-center gap-1.5">
            <Button
              testID="branch-fetch-btn"
              disabled={busy() || loading()}
              onPress={() => {
                void handleFetch();
              }}
              class="rounded-md border border-zinc-200/90 bg-white px-2.5 py-1 hover:bg-zinc-50 active:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700"
            >
              <Text class="text-[11px] font-medium text-zinc-700 dark:text-zinc-200">
                {busy() ? "同步中…" : "↓ Fetch"}
              </Text>
            </Button>
            <Button
              testID="branch-refresh-btn"
              accessibilityLabel="刷新分支列表"
              disabled={busy() || loading()}
              onPress={() => {
                const target = props.detailStore.branchDialogTarget();
                if (target) {
                  loadGen += 1;
                  void refreshBranches(target.repoPath, loadGen);
                }
              }}
              class="size-7 items-center justify-center rounded-md hover:bg-zinc-100 active:bg-zinc-200 disabled:opacity-40 dark:hover:bg-zinc-800"
            >
              <Text class="text-[13px] text-zinc-600 dark:text-zinc-300">↻</Text>
            </Button>
            <Button
              testID="close-branch-dialog-btn"
              accessibilityLabel="关闭分支面板"
              disabled={busy()}
              onPress={() => props.detailStore.closeBranchDialog()}
              class="size-7 items-center justify-center rounded-md hover:bg-zinc-100 active:bg-zinc-200 disabled:opacity-40 dark:hover:bg-zinc-800"
            >
              <Text class="text-[14px] text-zinc-500 dark:text-zinc-400">×</Text>
            </Button>
          </View>
        </View>

        {/* 操作结果提示横幅 */}
        <If when={statusFeedback()}>
          {(fb) => (
            <View
              testID="branch-dialog-feedback"
              class="mx-3 mt-2 flex-row items-start justify-between gap-2 rounded-lg border px-3 py-1.5"
              classList={{
                "border-emerald-200 bg-emerald-50 dark:border-emerald-900/60 dark:bg-emerald-950/50":
                  fb().kind === "success",
                "border-rose-200 bg-rose-50 dark:border-rose-900/60 dark:bg-rose-950/50":
                  fb().kind === "error",
              }}
            >
              <Text
                style={{ numberOfLines: 3, textOverflow: "ellipsis" }}
                class="min-w-0 flex-1 text-[11px]"
                classList={{
                  "text-emerald-700 dark:text-emerald-300": fb().kind === "success",
                  "text-rose-600 dark:text-rose-400": fb().kind === "error",
                }}
              >
                {fb().message}
              </Text>
              <Button
                onPress={() => statusFeedback.set(null)}
                class="size-4 items-center justify-center rounded"
              >
                <Text class="text-[11px] text-zinc-400 dark:text-zinc-500">×</Text>
              </Button>
            </View>
          )}
        </If>

        {/* 主体双栏 */}
        <View class="min-h-0 flex-1 flex-row">
          {/* 左栏：搜索 + 新建分支 + 本地/远程分支列表 */}
          <View class="min-w-0 flex-1">
            <View class="gap-2 border-b border-zinc-200/80 p-2.5 dark:border-zinc-800/90">
              <View class="flex-row items-center rounded-lg border border-zinc-200/90 bg-[#F8F9FB] px-2.5 py-1.5 dark:border-zinc-700/80 dark:bg-[#111216]">
                <Input
                  testID="branch-search-input"
                  autoFocus
                  value={query()}
                  onChange={({ value }) => query.set(value)}
                  placeholder="筛选本地或远程分支…"
                  class="min-w-0 flex-1 text-[12px] text-zinc-900 placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                />
                <If when={query().length > 0}>
                  <Button
                    testID="clear-branch-search-btn"
                    onPress={() => query.set("")}
                    class="ml-1 size-4 items-center justify-center rounded-full bg-zinc-200 hover:bg-zinc-300 dark:bg-zinc-700"
                  >
                    <Text class="text-[10px] text-zinc-600 dark:text-zinc-200">×</Text>
                  </Button>
                </If>
              </View>

              <Button
                testID="new-branch-trigger-btn"
                disabled={busy()}
                onPress={() =>
                  openCreateForm(
                    branchesData()?.isDetached ? undefined : branchesData()?.currentBranch,
                  )
                }
                class="flex-row items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-zinc-100 active:bg-zinc-200 disabled:opacity-40 dark:hover:bg-zinc-800"
              >
                <Text class="text-[13px] font-semibold text-blue-600 dark:text-blue-400">+</Text>
                <Text class="text-[12px] font-medium text-zinc-800 dark:text-zinc-100">
                  新建分支…
                </Text>
              </Button>
            </View>

            <If
              when={loading() && !branchesData()}
              else={
                <Scroll testID="branch-list-scroll" class="min-h-0 flex-1" contentClass="p-2 pr-3.5 gap-2">
                  {/* 本地分支 */}
                  <View class="gap-0.5">
                    <Text class="px-2 py-1 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
                      {`本地分支 (${filteredLocal().length})`}
                    </Text>
                    <If
                      when={filteredLocal().length > 0}
                      else={
                        <Text class="px-2 py-1.5 text-[11px] text-zinc-400 dark:text-zinc-500">
                          无匹配的本地分支
                        </Text>
                      }
                    >
                      <Each of={filteredLocal()} key={(b) => b.name}>
                        {(branch) => {
                          const isSelected = () =>
                            selectedBranch()?.kind === "local" &&
                            selectedBranch()?.name === branch().name;
                          return (
                            <Button
                              testID={`branch-row-local-${branch().name}`}
                              selected={isSelected()}
                              onPress={() => {
                                selectedKey.set(`local:${branch().name}`);
                                inlineForm.set(null);
                              }}
                              class="w-full flex-row items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 hover:bg-zinc-100 active:bg-zinc-200 dark:hover:bg-zinc-800/80"
                              classList={{
                                "bg-blue-600 hover:bg-blue-600 dark:bg-blue-600 dark:hover:bg-blue-600":
                                  isSelected(),
                              }}
                            >
                              <View class="min-w-0 flex-1 flex-row items-center gap-2">
                                <GitBranchIcon
                                  size={12}
                                  tone={() =>
                                    isSelected()
                                      ? "selected"
                                      : branch().isCurrent
                                        ? "selected"
                                        : "default"
                                  }
                                />
                                <Text
                                  style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                                  class="min-w-0 flex-1 text-[12px] font-medium text-zinc-800 dark:text-zinc-100"
                                  classList={{
                                    "text-white dark:text-white font-semibold": isSelected(),
                                  }}
                                >
                                  {branch().name}
                                </Text>
                                <If when={branch().isCurrent}>
                                  <View
                                    class="rounded px-1.5 py-0.5"
                                    classList={{
                                      "bg-white/20": isSelected(),
                                      "bg-blue-500/15 dark:bg-blue-500/25": !isSelected(),
                                    }}
                                  >
                                    <Text
                                      class="text-[10px] font-semibold"
                                      classList={{
                                        "text-white": isSelected(),
                                        "text-blue-600 dark:text-blue-300": !isSelected(),
                                      }}
                                    >
                                      当前
                                    </Text>
                                  </View>
                                </If>
                              </View>

                              <View class="shrink-0 flex-row items-center gap-1.5">
                                <If when={branch().upstream}>
                                  <Text
                                    style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                                    class="max-w-[140px] text-[11px] text-zinc-400 dark:text-zinc-500"
                                    classList={{
                                      "text-blue-100 dark:text-blue-100": isSelected(),
                                    }}
                                  >
                                    {branch().upstream ?? ""}
                                  </Text>
                                </If>
                                <Text
                                  class="text-[12px] text-zinc-400 dark:text-zinc-500"
                                  classList={{
                                    "text-white": isSelected(),
                                  }}
                                >
                                  ›
                                </Text>
                              </View>
                            </Button>
                          );
                        }}
                      </Each>
                    </If>
                  </View>

                  {/* 远程分支 */}
                  <View class="gap-0.5">
                    <Text class="px-2 py-1 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
                      {`远程分支 (${allFilteredRemote().length})`}
                    </Text>
                    <If
                      when={allFilteredRemote().length > 0}
                      else={
                        <Text class="px-2 py-1.5 text-[11px] text-zinc-400 dark:text-zinc-500">
                          无匹配的远程分支
                        </Text>
                      }
                    >
                      <Each of={visibleRemote()} key={(b) => b.name}>
                        {(branch) => {
                          const isSelected = () =>
                            selectedBranch()?.kind === "remote" &&
                            selectedBranch()?.name === branch().name;
                          return (
                            <Button
                              testID={`branch-row-remote-${branch().name}`}
                              selected={isSelected()}
                              onPress={() => {
                                selectedKey.set(`remote:${branch().name}`);
                                inlineForm.set(null);
                              }}
                              class="w-full flex-row items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 hover:bg-zinc-100 active:bg-zinc-200 dark:hover:bg-zinc-800/80"
                              classList={{
                                "bg-blue-600 hover:bg-blue-600 dark:bg-blue-600 dark:hover:bg-blue-600":
                                  isSelected(),
                              }}
                            >
                              <View class="min-w-0 flex-1 flex-row items-center gap-2">
                                <GitBranchIcon
                                  size={12}
                                  tone={() => (isSelected() ? "selected" : "default")}
                                />
                                <Text
                                  style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                                  class="min-w-0 flex-1 text-[12px] font-normal text-zinc-700 dark:text-zinc-200"
                                  classList={{
                                    "text-white dark:text-white font-medium": isSelected(),
                                  }}
                                >
                                  {branch().name}
                                </Text>
                              </View>
                              <Text
                                class="text-[12px] text-zinc-400 dark:text-zinc-500"
                                classList={{
                                  "text-white": isSelected(),
                                }}
                              >
                                ›
                              </Text>
                            </Button>
                          );
                        }}
                      </Each>

                      <If when={hiddenRemoteCount() > 0}>
                        <Button
                          testID="show-more-remote-branches-btn"
                          onPress={() => showAllRemote.set(true)}
                          class="mt-0.5 rounded-lg px-2.5 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        >
                          <Text class="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                            {`展开其余 ${hiddenRemoteCount()} 个远程分支…`}
                          </Text>
                        </Button>
                      </If>
                    </If>
                  </View>
                </Scroll>
              }
            >
              <View class="flex-1 items-center justify-center">
                <Text class="text-[12px] text-zinc-400 dark:text-zinc-500">正在加载分支…</Text>
              </View>
            </If>
          </View>

          {/* 右栏：当前选中分支对应的 JetBrains 风格操作菜单 */}
          <View class="min-h-0 w-[232px] border-l border-zinc-200/90 bg-[#F8F9FB] p-3 dark:border-zinc-800/90 dark:bg-[#121316]">
            <If
              when={inlineForm()}
              else={
                <If
                  when={selectedBranch()}
                  else={
                    <View class="flex-1 items-center justify-center">
                      <Text class="text-center text-[12px] text-zinc-400 dark:text-zinc-500">
                        请在左侧选择一个分支
                      </Text>
                    </View>
                  }
                >
                  {(sel) => (
                    <View class="flex-1 gap-2">
                      <View class="gap-0.5 border-b border-zinc-200/80 pb-2 dark:border-zinc-800">
                        <Text class="text-[10px] font-semibold text-zinc-500 dark:text-zinc-400">
                          {sel().kind === "local"
                            ? sel().isCurrent
                              ? "当前本地分支"
                              : "本地分支"
                            : "远程分支"}
                        </Text>
                        <Text
                          style={{ numberOfLines: 2, textOverflow: "ellipsis" }}
                          class="text-[12px] font-semibold text-zinc-900 dark:text-zinc-50"
                        >
                          {sel().name}
                        </Text>
                      </View>

                      {/* 非当前分支：主操作为检出 */}
                      <If when={!sel().isCurrent}>
                        <Button
                          testID="branch-action-checkout"
                          disabled={busy()}
                          onPress={handleCheckoutSelected}
                          class="rounded-lg bg-blue-600 px-3 py-1.5 hover:bg-blue-500 active:bg-blue-700 disabled:opacity-40"
                        >
                          <Text class="text-[12px] font-semibold text-white">
                            {sel().kind === "remote" ? "检出为本地分支" : "检出 (Checkout)"}
                          </Text>
                        </Button>
                      </If>

                      {/* 基于选中分支新建分支 */}
                      <Button
                        testID="branch-action-new-from"
                        disabled={busy()}
                        onPress={() => openCreateForm(sel().name)}
                        class="rounded-lg px-2.5 py-1.5 hover:bg-zinc-200/70 active:bg-zinc-200 disabled:opacity-40 dark:hover:bg-zinc-800"
                      >
                        <Text
                          style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                          class="text-[12px] font-medium text-zinc-800 dark:text-zinc-200"
                        >
                          {`基于「${sel().shortName}」新建…`}
                        </Text>
                      </Button>

                      {/* 当前本地分支快捷 Pull / Push */}
                      <If when={sel().isCurrent}>
                        <Button
                          testID="branch-action-pull"
                          disabled={busy()}
                          onPress={handlePullCurrent}
                          class="rounded-lg px-2.5 py-1.5 hover:bg-zinc-200/70 active:bg-zinc-200 disabled:opacity-40 dark:hover:bg-zinc-800"
                        >
                          <Text class="text-[12px] font-medium text-zinc-800 dark:text-zinc-200">
                            拉取更新 (Pull)
                          </Text>
                        </Button>
                        <Button
                          testID="branch-action-push"
                          disabled={busy()}
                          onPress={handlePushCurrent}
                          class="rounded-lg px-2.5 py-1.5 hover:bg-zinc-200/70 active:bg-zinc-200 disabled:opacity-40 dark:hover:bg-zinc-800"
                        >
                          <Text class="text-[12px] font-medium text-zinc-800 dark:text-zinc-200">
                            推送分支 (Push)
                          </Text>
                        </Button>
                      </If>

                      {/* 非当前分支：合并与变基 */}
                      <If when={!sel().isCurrent && !branchesData()?.isDetached}>
                        <Button
                          testID="branch-action-merge"
                          disabled={busy()}
                          onPress={handleMergeSelected}
                          class="rounded-lg px-2.5 py-1.5 hover:bg-zinc-200/70 active:bg-zinc-200 disabled:opacity-40 dark:hover:bg-zinc-800"
                        >
                          <Text
                            style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                            class="text-[12px] font-medium text-zinc-800 dark:text-zinc-200"
                          >
                            {`合并到 ${currentBranchLabel()}`}
                          </Text>
                        </Button>
                        <If when={sel().kind === "local"}>
                          <Button
                            testID="branch-action-rebase"
                            disabled={busy()}
                            onPress={handleRebaseOntoSelected}
                            class="rounded-lg px-2.5 py-1.5 hover:bg-zinc-200/70 active:bg-zinc-200 disabled:opacity-40 dark:hover:bg-zinc-800"
                          >
                            <Text
                              style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                              class="text-[12px] font-medium text-zinc-800 dark:text-zinc-200"
                            >
                              {`变基到 ${sel().name}`}
                            </Text>
                          </Button>
                        </If>
                        <If when={sel().kind === "remote"}>
                          <Button
                            testID="branch-action-pull-remote"
                            disabled={busy()}
                            onPress={handlePullSelectedRemote}
                            class="rounded-lg px-2.5 py-1.5 hover:bg-zinc-200/70 active:bg-zinc-200 disabled:opacity-40 dark:hover:bg-zinc-800"
                          >
                            <Text
                              style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                              class="text-[12px] font-medium text-zinc-800 dark:text-zinc-200"
                            >
                              {`拉取并合并到 ${currentBranchLabel()}`}
                            </Text>
                          </Button>
                          <Button
                            testID="branch-action-set-as-upstream"
                            disabled={busy()}
                            onPress={handleSetSelectedRemoteAsUpstream}
                            class="rounded-lg px-2.5 py-1.5 hover:bg-zinc-200/70 active:bg-zinc-200 disabled:opacity-40 dark:hover:bg-zinc-800"
                          >
                            <Text
                              style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                              class="text-[12px] font-medium text-zinc-800 dark:text-zinc-200"
                            >
                              {`设为 ${currentBranchLabel()} 的上游`}
                            </Text>
                          </Button>
                        </If>
                      </If>

                      <View class="my-1 border-t border-zinc-200/80 dark:border-zinc-800" />

                      {/* 设置/更改本地分支上游 */}
                      <If when={sel().kind === "local"}>
                        <Button
                          testID="branch-action-set-upstream"
                          disabled={busy()}
                          onPress={() => openSetUpstreamForm(sel().name, sel().upstream)}
                          class="rounded-lg px-2.5 py-1.5 hover:bg-zinc-200/70 active:bg-zinc-200 disabled:opacity-40 dark:hover:bg-zinc-800"
                        >
                          <Text class="text-[12px] font-medium text-zinc-800 dark:text-zinc-200">
                            {sel().upstream ? "更改上游分支…" : "设置上游分支…"}
                          </Text>
                        </Button>
                        <Button
                          testID="branch-action-rename"
                          disabled={busy()}
                          onPress={() => openRenameForm(sel().name)}
                          class="rounded-lg px-2.5 py-1.5 hover:bg-zinc-200/70 active:bg-zinc-200 disabled:opacity-40 dark:hover:bg-zinc-800"
                        >
                          <Text class="text-[12px] font-medium text-zinc-800 dark:text-zinc-200">
                            重命名…
                          </Text>
                        </Button>
                      </If>

                      {/* 删除非当前分支 */}
                      <If when={!sel().isCurrent}>
                        <Button
                          testID="branch-action-delete"
                          disabled={busy()}
                          onPress={() => {
                            void handleConfirmDelete();
                          }}
                          class="rounded-lg px-2.5 py-1.5 hover:bg-rose-500/10 active:bg-rose-500/20 disabled:opacity-40"
                        >
                          <Text class="text-[12px] font-medium text-rose-600 dark:text-rose-400">
                            {sel().kind === "remote" ? "删除远程分支…" : "删除分支…"}
                          </Text>
                        </Button>
                      </If>
                    </View>
                  )}
                </If>
              }
            >
              {(form) => (
                <If
                  when={form().kind === "set-upstream"}
                  else={
                    <View class="flex-1 gap-3">
                      <View class="gap-1">
                        <Text class="text-[12px] font-semibold text-zinc-900 dark:text-zinc-50">
                          {form().kind === "create" ? "新建分支并检出" : "重命名本地分支"}
                        </Text>
                        <Text
                          style={{ numberOfLines: 2, textOverflow: "ellipsis" }}
                          class="text-[11px] text-zinc-500 dark:text-zinc-400"
                        >
                          {(() => {
                            const f = form();
                            if (f.kind === "create") {
                              return f.baseRef ? `基于 ${f.baseRef}` : "基于当前 HEAD";
                            }
                            if (f.kind === "rename") {
                              return `原分支：${f.oldName}`;
                            }
                            return "";
                          })()}
                        </Text>
                      </View>

                      <Input
                        testID="branch-inline-input"
                        autoFocus
                        value={inlineInput()}
                        onChange={({ value }) => inlineInput.set(value)}
                        onSubmit={submitInlineForm}
                        placeholder={
                          form().kind === "create" ? "例如 feat/new-ui" : "输入新分支名"
                        }
                        class="rounded-lg border border-zinc-200/90 bg-white px-2.5 py-2 text-[12px] text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-700/80 dark:bg-[#111216] dark:text-zinc-100"
                      />

                      <View class="flex-row items-center gap-2">
                        <Button
                          testID="branch-inline-confirm-btn"
                          disabled={busy()}
                          onPress={submitInlineForm}
                          class="flex-1 items-center justify-center rounded-lg bg-blue-600 px-3 py-1.5 hover:bg-blue-500 active:bg-blue-700 disabled:opacity-40"
                        >
                          <Text class="text-[12px] font-semibold text-white">
                            {form().kind === "create" ? "创建并切换" : "确认重命名"}
                          </Text>
                        </Button>
                        <Button
                          disabled={busy()}
                          onPress={() => inlineForm.set(null)}
                          class="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700"
                        >
                          <Text class="text-[12px] font-medium text-zinc-700 dark:text-zinc-300">
                            取消
                          </Text>
                        </Button>
                      </View>
                    </View>
                  }
                >
                  {(() => {
                    const currentForm = form();
                    if (currentForm.kind !== "set-upstream") return null;
                    const targetLocal = currentForm.localBranch;
                    const currentUpstream = currentForm.currentUpstream;
                    const remoteList = () => branchesData()?.remote ?? [];
                    return (
                      <View class="min-h-0 flex-1 gap-2.5">
                        <View class="gap-0.5 border-b border-zinc-200/80 pb-2 dark:border-zinc-800">
                          <Text class="text-[12px] font-semibold text-zinc-900 dark:text-zinc-50">
                            设置上游分支
                          </Text>
                          <Text
                            style={{ numberOfLines: 2, textOverflow: "ellipsis" }}
                            class="text-[11px] text-zinc-500 dark:text-zinc-400"
                          >
                            {currentUpstream
                              ? `${targetLocal} → ${currentUpstream}`
                              : `为 ${targetLocal} 选择要追踪的远程分支`}
                          </Text>
                        </View>

                        <If
                          when={remoteList().length > 0}
                          else={
                            <View class="flex-1 items-center justify-center px-2">
                              <Text class="text-center text-[11px] text-zinc-400 dark:text-zinc-500">
                                暂无远程分支，请先点击顶部 ↓ Fetch 或推送分支
                              </Text>
                            </View>
                          }
                        >
                          <Scroll class="min-h-0 flex-1" contentClass="gap-1 pr-2">
                            <Each of={remoteList()} key={(r) => r.name}>
                              {(remoteItem) => (
                                <Button
                                  testID={`upstream-option-${remoteItem().name}`}
                                  disabled={busy()}
                                  onPress={() => {
                                    void runBranchAction((repoPath) =>
                                      setBranchUpstream(
                                        repoPath,
                                        targetLocal,
                                        remoteItem().name,
                                      ),
                                    );
                                  }}
                                  class="w-full rounded-lg px-2 py-1.5 hover:bg-zinc-200/70 active:bg-zinc-200 disabled:opacity-40 dark:hover:bg-zinc-800"
                                  classList={{
                                    "bg-blue-500/15 dark:bg-blue-500/20":
                                      currentUpstream === remoteItem().name,
                                  }}
                                >
                                  <Text
                                    style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                                    class="text-[11px] font-medium text-zinc-800 dark:text-zinc-200"
                                    classList={{
                                      "text-blue-600 dark:text-blue-300 font-semibold":
                                        currentUpstream === remoteItem().name,
                                    }}
                                  >
                                    {remoteItem().name}
                                  </Text>
                                </Button>
                              )}
                            </Each>
                          </Scroll>
                        </If>

                        <View class="gap-1.5 border-t border-zinc-200/80 pt-2 dark:border-zinc-800">
                          <If when={currentUpstream}>
                            <Button
                              testID="branch-action-unset-upstream"
                              disabled={busy()}
                              onPress={() => {
                                void runBranchAction((repoPath) =>
                                  unsetBranchUpstream(repoPath, targetLocal),
                                );
                              }}
                              class="items-center justify-center rounded-lg px-2.5 py-1.5 hover:bg-rose-500/10 active:bg-rose-500/20 disabled:opacity-40"
                            >
                              <Text class="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                                取消关联上游
                              </Text>
                            </Button>
                          </If>
                          <Button
                            disabled={busy()}
                            onPress={() => inlineForm.set(null)}
                            class="items-center justify-center rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700"
                          >
                            <Text class="text-[12px] font-medium text-zinc-700 dark:text-zinc-300">
                              返回
                            </Text>
                          </Button>
                        </View>
                      </View>
                    );
                  })()}
                </If>
              )}
            </If>
          </View>
        </View>
      </View>
    </Dialog>
  );
}
