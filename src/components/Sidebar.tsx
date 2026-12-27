import { signal, Text, View, Scroll } from "nsh";
import { AlertDialog, Button, Input, Tooltip } from "nsh/base";
import { currentWindow, Menu } from "nsh/desktop";
import { revealInFinder } from "../services/macosBridge";
import type { RepoDetailStore } from "../store/repoDetailStore";
import type { FilteredProjectGroup, WorkspaceStore } from "../store/workspaceStore";
import type { RepoInfo } from "../types";
import { FolderClosedIcon, FolderOpenIcon, GitBranchIcon } from "./Icons";

export interface SidebarProps {
  store: WorkspaceStore;
  detailStore: RepoDetailStore;
}

function fileUriToPath(uri: string): string | null {
  if (!uri.startsWith("file://")) return null;
  try {
    const parsed = new URL(uri);
    return decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }
}

function RepoBranchSyncBadges(props: { repo: () => RepoInfo | undefined }) {
  const syncInfo = () => {
    const r = props.repo();
    const s = r?.status;
    if (!r || !s || (s.ahead <= 0 && s.behind <= 0)) return null;
    const parts: string[] = [];
    if (s.behind > 0) parts.push(`落后 ${s.behind} 个提交`);
    if (s.ahead > 0) parts.push(`领先 ${s.ahead} 个提交`);
    const prefix = s.upstream ? `上游 ${s.upstream}：` : "分支同步：";
    return {
      repoName: r.name,
      ahead: s.ahead,
      behind: s.behind,
      tooltipText: `${prefix}${parts.join(" · ")}`,
    };
  };

  return (
    <If when={syncInfo()}>
      {(info) => (
        <View
          testID={`repo-branch-sync-${info().repoName}`}
          tooltip={
            <Tooltip class="rounded-md border border-zinc-200 bg-white px-2 py-1 shadow-sm dark:border-zinc-700 dark:bg-zinc-900">
              <Text class="text-[11px] text-zinc-700 dark:text-zinc-200">
                {info().tooltipText}
              </Text>
            </Tooltip>
          }
          class="shrink-0 flex-row items-center gap-1"
        >
          <If when={info().behind > 0}>
            <View
              testID={`repo-branch-behind-${info().repoName}`}
              class="flex-row items-center rounded-full bg-violet-500/12 px-1.5 py-0.5 dark:bg-violet-500/20"
            >
              <Text class="font-mono text-[10px] font-medium text-violet-700 dark:text-violet-300">
                {`↓${info().behind}`}
              </Text>
            </View>
          </If>
          <If when={info().ahead > 0}>
            <View
              testID={`repo-branch-ahead-${info().repoName}`}
              class="flex-row items-center rounded-full bg-blue-500/12 px-1.5 py-0.5 dark:bg-blue-500/20"
            >
              <Text class="font-mono text-[10px] font-medium text-blue-600 dark:text-blue-300">
                {`↑${info().ahead}`}
              </Text>
            </View>
          </If>
        </View>
      )}
    </If>
  );
}

function RepoChangeBadges(props: { repo: () => RepoInfo | undefined }) {
  const changeInfo = () => {
    const r = props.repo();
    const s = r?.status;
    if (!r || !s || s.totalChangedFiles <= 0) return null;
    const parts: string[] = [];
    if (s.conflictCount > 0) parts.push(`冲突 ${s.conflictCount}`);
    if (s.stagedCount > 0) parts.push(`已暂存 ${s.stagedCount}`);
    if (s.unstagedCount > 0) parts.push(`未暂存 ${s.unstagedCount}`);
    if (s.untrackedCount > 0) parts.push(`未跟踪 ${s.untrackedCount}`);
    return {
      repoName: r.name,
      conflictCount: s.conflictCount,
      stagedCount: s.stagedCount,
      unstagedCount: s.unstagedCount,
      untrackedCount: s.untrackedCount,
      tooltipText: `工作区变更：${parts.join(" · ")}`,
    };
  };

  return (
    <If when={changeInfo()}>
      {(info) => (
        <View
          testID={`repo-changes-badge-${info().repoName}`}
          tooltip={
            <Tooltip class="rounded-md border border-zinc-200 bg-white px-2 py-1 shadow-sm dark:border-zinc-700 dark:bg-zinc-900">
              <Text class="text-[11px] text-zinc-700 dark:text-zinc-200">
                {info().tooltipText}
              </Text>
            </Tooltip>
          }
          class="shrink-0 flex-row items-center gap-1"
        >
          <If when={info().conflictCount > 0}>
            <View
              testID={`repo-changes-conflict-${info().repoName}`}
              class="flex-row items-center rounded-full bg-rose-500/15 px-1.5 py-0.5 dark:bg-rose-500/22"
            >
              <Text class="font-mono text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                {`!${info().conflictCount}`}
              </Text>
            </View>
          </If>
          <If when={info().stagedCount > 0}>
            <View
              testID={`repo-changes-staged-${info().repoName}`}
              class="flex-row items-center gap-1 rounded-full bg-emerald-500/12 px-1.5 py-0.5 dark:bg-emerald-500/20"
            >
              <View class="size-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400" />
              <Text class="font-mono text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                {String(info().stagedCount)}
              </Text>
            </View>
          </If>
          <If when={info().unstagedCount > 0}>
            <View
              testID={`repo-changes-unstaged-${info().repoName}`}
              class="flex-row items-center gap-1 rounded-full bg-amber-500/12 px-1.5 py-0.5 dark:bg-amber-500/20"
            >
              <View class="size-1.5 rounded-full bg-amber-500 dark:bg-amber-400" />
              <Text class="font-mono text-[10px] font-medium text-amber-700 dark:text-amber-300">
                {String(info().unstagedCount)}
              </Text>
            </View>
          </If>
          <If when={info().untrackedCount > 0}>
            <View
              testID={`repo-changes-untracked-${info().repoName}`}
              class="flex-row items-center rounded-full bg-zinc-200/80 px-1.5 py-0.5 dark:bg-zinc-700/80"
            >
              <Text class="font-mono text-[10px] font-medium text-zinc-600 dark:text-zinc-300">
                {`?${info().untrackedCount}`}
              </Text>
            </View>
          </If>
        </View>
      )}
    </If>
  );
}

function RepoRow(props: {
  projectId: string;
  isRootRepo?: () => boolean;
  repo: () => RepoInfo;
  store: WorkspaceStore;
  detailStore: RepoDetailStore;
}) {
  const isSelected = () => {
    const sel = props.store.selectedRepo();
    return sel?.projectId === props.projectId && sel.repoPath === props.repo().path;
  };

  return (
    <Button
      testID={`repo-item-${props.repo().name}`}
      selected={isSelected()}
      onPress={() => props.store.selectRepo(props.projectId, props.repo().path)}
      onContextMenu={(e) => {
        const currentRepo = props.repo();
        Menu.popup(
          [
            {
              label: "切换分支…",
              onSelect: () => {
                props.detailStore.openBranchDialog({
                  projectId: props.projectId,
                  repoPath: currentRepo.path,
                  repoName: currentRepo.name,
                });
              },
            },
            { type: "separator" },
            {
              label: "在访达中显示",
              onSelect: () => {
                void revealInFinder(currentRepo.path);
              },
            },
            {
              label: "刷新该分组",
              onSelect: () => {
                void props.store.refreshProject(props.projectId);
              },
            },
          ],
          e.pagePosition,
        );
      }}
      class="w-full rounded-lg px-2.5 py-2 transition-colors hover:bg-zinc-200/60 dark:hover:bg-zinc-800/70 active:bg-zinc-200 dark:active:bg-zinc-800"
      classList={{
        "bg-blue-500/12 hover:bg-blue-500/16 dark:bg-blue-500/20 dark:hover:bg-blue-500/26":
          isSelected(),
      }}
    >
      <View class="min-w-0 flex-1 gap-0.5">
        {/* 主标题：仓库名称 + 右侧分支同步状态 */}
        <View class="flex-row items-center gap-1.5">
          <Text
            style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
            class="min-w-0 flex-1 text-[13px] font-medium text-zinc-800 dark:text-zinc-100"
            classList={{
              "font-semibold text-blue-600 dark:text-blue-400": isSelected(),
            }}
          >
            {props.repo().name}
          </Text>
          <If when={props.isRootRepo?.()}>
            <View class="shrink-0 rounded bg-zinc-200/75 px-1 py-0.5 dark:bg-zinc-800">
              <Text class="text-[10px] font-medium text-zinc-600 dark:text-zinc-300">
                根
              </Text>
            </View>
          </If>
          <RepoBranchSyncBadges repo={props.repo} />
        </View>
        {/* 副标题：当前 Git 分支 + 右侧工作区变更状态 */}
        <View class="flex-row items-center gap-1">
          <GitBranchIcon
            size={12}
            tone={() =>
              props.repo().isDetached
                ? "detached"
                : isSelected()
                  ? "selected"
                  : "default"
            }
          />
          <Text
            style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
            class="min-w-0 flex-1 text-[11px] font-normal text-zinc-500 dark:text-zinc-400"
            classList={{
              "text-amber-600 dark:text-amber-400": props.repo().isDetached,
              "text-blue-600/90 dark:text-blue-300/90": isSelected() && !props.repo().isDetached,
            }}
          >
            {props.repo().branch}
          </Text>
          <RepoChangeBadges repo={props.repo} />
        </View>
      </View>
    </Button>
  );
}

function asProjectId(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function ProjectDragPreview(props: { name: string }) {
  return (
    <View class="rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 shadow-sm dark:border-zinc-700 dark:bg-zinc-800">
      <Text class="text-[12px] font-medium text-zinc-800 dark:text-zinc-100">{props.name}</Text>
    </View>
  );
}

function ProjectGroup(props: {
  group: () => FilteredProjectGroup;
  store: WorkspaceStore;
  detailStore: RepoDetailStore;
}) {
  const dropLine = signal<"before" | "after" | null>(null);
  const projectId = () => props.group().project.id;
  const canReorder = () => props.store.projects().length > 1;

  const confirmRemoveProject = async (projectId: string, projectName: string) => {
    const { action } = await AlertDialog.show({
      title: `移除项目「${projectName}」？`,
      description: "仅从侧边栏列表中移除该项目分组，不会删除本地磁盘上的任何文件。",
      actions: [
        { id: "cancel", label: "取消", role: "cancel" },
        { id: "remove", label: "移除", role: "destructive" },
      ],
    });
    if (action === "remove") {
      await props.store.removeProject(projectId);
    }
  };

  const openProjectContextMenu = (pagePosition: { x: number; y: number }, isStandalone: boolean) => {
    const proj = props.group().project;
    const standaloneRepo = props.group().repos[0];
    const list = props.store.projects();
    const index = list.findIndex((item) => item.id === proj.id);
    Menu.popup(
      [
        ...(isStandalone && standaloneRepo
          ? [
              {
                label: "切换分支…",
                onSelect: () => {
                  props.detailStore.openBranchDialog({
                    projectId: proj.id,
                    repoPath: standaloneRepo.path,
                    repoName: proj.name,
                  });
                },
              },
              { type: "separator" as const },
            ]
          : []),
        {
          label: isStandalone ? "刷新分支状态" : "刷新仓库列表",
          onSelect: () => {
            void props.store.refreshProject(proj.id);
          },
        },
        {
          label: "在访达中显示",
          onSelect: () => {
            void revealInFinder(proj.path);
          },
        },
        ...(list.length > 1
          ? [
              { type: "separator" as const },
              {
                label: "上移",
                disabled: index <= 0,
                onSelect: () => {
                  void props.store.moveProjectBy(proj.id, -1);
                },
              },
              {
                label: "下移",
                disabled: index < 0 || index >= list.length - 1,
                onSelect: () => {
                  void props.store.moveProjectBy(proj.id, 1);
                },
              },
            ]
          : []),
        { type: "separator" },
        {
          label: "删除项目…",
          destructive: true,
          onSelect: () => {
            void confirmRemoveProject(proj.id, proj.name);
          },
        },
      ],
      pagePosition,
    );
  };

  const isStandaloneSelected = () => {
    const sel = props.store.selectedRepo();
    const firstRepo = props.group().repos[0];
    return Boolean(
      firstRepo &&
        sel?.projectId === props.group().project.id &&
        sel.repoPath === firstRepo.path,
    );
  };

  return (
    <View
      testID={`project-group-${props.group().project.name}`}
      class="relative mb-2 data-dragging:opacity-40"
      dragValue={canReorder() ? projectId() : undefined}
      dragPreview={<ProjectDragPreview name={props.group().project.name} />}
      canDrop={(value) => {
        const fromId = asProjectId(value);
        return Boolean(fromId && fromId !== projectId());
      }}
      onDragOver={({ y, height }) => {
        dropLine.set(y > height / 2 ? "after" : "before");
      }}
      onDragLeave={() => dropLine.set(null)}
      onDrop={({ value, y, height }) => {
        dropLine.set(null);
        const fromId = asProjectId(value);
        if (!fromId) return;
        void props.store.reorderProjects(fromId, projectId(), y > height / 2);
      }}
    >
      <If when={dropLine() === "before"}>
        <View class="absolute left-1 right-1 top-0 z-10 h-0.5 rounded-full bg-blue-500" />
      </If>
      <If when={dropLine() === "after"}>
        <View class="absolute bottom-0 left-1 right-1 z-10 h-0.5 rounded-full bg-blue-500" />
      </If>
      <If
        when={props.group().isStandaloneRepo}
        else={
          <View>
            {/* 多仓库项目分组头 */}
            <View
              testID={`project-header-${props.group().project.name}`}
              class="group flex-row items-center gap-1 rounded-md px-1.5 py-1 hover:bg-zinc-200/50 dark:hover:bg-zinc-800/60"
              onContextMenu={(e) => openProjectContextMenu(e.pagePosition, false)}
            >
              <Button
                testID={`project-toggle-${props.group().project.name}`}
                accessibilityLabel={`切换项目分组 ${props.group().project.name}`}
                onPress={() => {
                  void props.store.toggleProjectCollapsed(props.group().project.id);
                }}
                class="min-w-0 flex-1 flex-row items-center gap-2.5 rounded px-1 py-0.5"
              >
                <If
                  when={props.group().effectiveCollapsed}
                  else={
                    <FolderOpenIcon
                      testID={`project-icon-open-${props.group().project.name}`}
                      size={16}
                    />
                  }
                >
                  <FolderClosedIcon
                    testID={`project-icon-closed-${props.group().project.name}`}
                    size={16}
                  />
                </If>
                <Text
                  style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                  class="min-w-0 flex-1 text-[13px] font-medium text-zinc-800 dark:text-zinc-100"
                >
                  {props.group().project.name}
                </Text>
                <View class="rounded-full bg-zinc-200/75 px-1.5 py-0.5 dark:bg-zinc-800">
                  <Text class="text-[10px] font-medium text-zinc-600 dark:text-zinc-400">
                    {String(props.group().totalCount)}
                  </Text>
                </View>
              </Button>

              {/* 分组快捷刷新 */}
              <Button
                testID={`project-refresh-${props.group().project.name}`}
                accessibilityLabel={`刷新项目 ${props.group().project.name}`}
                onPress={() => {
                  void props.store.refreshProject(props.group().project.id);
                }}
                class="size-5 items-center justify-center rounded text-zinc-400 hover:bg-zinc-200 active:bg-zinc-300 dark:hover:bg-zinc-700 dark:active:bg-zinc-600"
              >
                <Text class="text-[12px] text-zinc-500 dark:text-zinc-400">↻</Text>
              </Button>
            </View>

            {/* 分组下的 Git 仓库列表 */}
            <If when={!props.group().effectiveCollapsed}>
              <View class="mt-0.5 pl-5">
                <If
                  when={props.group().loading && props.group().repos.length === 0}
                  else={
                    <If
                      when={props.group().error}
                      else={
                        <If
                          when={props.group().repos.length > 0}
                          else={
                            <View class="px-2.5 py-2">
                              <Text class="text-[12px] text-zinc-400 dark:text-zinc-500">
                                {props.store.searchQuery().trim()
                                  ? "没有匹配的仓库"
                                  : "该文件夹下暂无 Git 仓库"}
                              </Text>
                            </View>
                          }
                        >
                          <View class="gap-0.5">
                            <Each
                              of={props.group().repos}
                              key={(repo) => repo.path}
                            >
                              {(repo) => (
                                <RepoRow
                                  projectId={props.group().project.id}
                                  isRootRepo={() => repo().path === props.group().project.path}
                                  repo={repo}
                                  store={props.store}
                                  detailStore={props.detailStore}
                                />
                              )}
                            </Each>
                          </View>
                        </If>
                      }
                    >
                      {(errText) => (
                        <View class="px-2.5 py-2">
                          <Text class="text-[12px] text-red-500 dark:text-red-400">
                            {errText()}
                          </Text>
                        </View>
                      )}
                    </If>
                  }
                >
                  <View class="px-2.5 py-2">
                    <Text class="text-[12px] text-zinc-400 dark:text-zinc-500">正在扫描仓库…</Text>
                  </View>
                </If>
              </View>
            </If>
          </View>
        }
      >
        {/* 单仓库项目：直接合并为单层可点击项目行，避免外层分组头重复显示 */}
        <View
          testID={`project-header-${props.group().project.name}`}
          onContextMenu={(e) => openProjectContextMenu(e.pagePosition, true)}
          class="group flex-row items-center rounded-lg pr-1.5 transition-colors hover:bg-zinc-200/60 dark:hover:bg-zinc-800/70"
          classList={{
            "bg-blue-500/12 hover:bg-blue-500/16 dark:bg-blue-500/20 dark:hover:bg-blue-500/26":
              isStandaloneSelected(),
          }}
        >
          <Button
            testID={`standalone-repo-${props.group().project.name}`}
            selected={isStandaloneSelected()}
            accessibilityLabel={`选择仓库 ${props.group().project.name}`}
            onPress={() => {
              const firstRepo = props.group().repos[0];
              if (firstRepo) {
                props.store.selectRepo(props.group().project.id, firstRepo.path);
              }
            }}
            class="min-w-0 flex-1 flex-row items-center gap-2.5 px-2.5 py-2"
          >
            <If
              when={isStandaloneSelected()}
              else={
                <FolderClosedIcon
                  testID={`project-icon-repo-${props.group().project.name}`}
                  size={16}
                />
              }
            >
              <FolderOpenIcon
                testID={`project-icon-repo-${props.group().project.name}`}
                size={16}
              />
            </If>
            <View class="min-w-0 flex-1 gap-0.5">
              <View class="flex-row items-center gap-1.5">
                <Text
                  style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                  class="min-w-0 flex-1 text-[13px] font-medium text-zinc-800 dark:text-zinc-100"
                  classList={{
                    "font-semibold text-blue-600 dark:text-blue-400": isStandaloneSelected(),
                  }}
                >
                  {props.group().project.name}
                </Text>
                <RepoBranchSyncBadges repo={() => props.group().repos[0]} />
              </View>
              <View class="flex-row items-center gap-1">
                <GitBranchIcon
                  size={12}
                  tone={() =>
                    props.group().repos[0]?.isDetached
                      ? "detached"
                      : isStandaloneSelected()
                        ? "selected"
                        : "default"
                  }
                />
                <Text
                  style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                  class="min-w-0 flex-1 text-[11px] font-normal text-zinc-500 dark:text-zinc-400"
                  classList={{
                    "text-amber-600 dark:text-amber-400": Boolean(props.group().repos[0]?.isDetached),
                    "text-blue-600/90 dark:text-blue-300/90":
                      isStandaloneSelected() && !props.group().repos[0]?.isDetached,
                  }}
                >
                  {props.group().repos[0]?.branch ?? ""}
                </Text>
                <RepoChangeBadges repo={() => props.group().repos[0]} />
              </View>
            </View>
          </Button>

          <Button
            testID={`project-refresh-${props.group().project.name}`}
            accessibilityLabel={`刷新项目 ${props.group().project.name}`}
            onPress={() => {
              void props.store.refreshProject(props.group().project.id);
            }}
            class="size-5 items-center justify-center rounded text-zinc-400 hover:bg-zinc-200/80 active:bg-zinc-300 dark:hover:bg-zinc-700 dark:active:bg-zinc-600"
          >
            <Text class="text-[12px] text-zinc-500 dark:text-zinc-400">↻</Text>
          </Button>
        </View>
      </If>
    </View>
  );
}

export function Sidebar(props: SidebarProps) {
  const win = currentWindow();

  const handleFileDrop = (uris: string[]) => {
    for (const uri of uris) {
      const localPath = fileUriToPath(uri);
      if (localPath) {
        void props.store.addProject(localPath);
      }
    }
  };

  return (
    <View
      testID="sidebar-root"
      onFileDrop={(e) => handleFileDrop(e.uris)}
      class="flex-1 bg-[#F6F7F9] dark:bg-[#141518]"
    >
      {/* 顶部标题栏：避让 macOS 红黄绿交通灯并支持拖动窗口 */}
      <View
        desktop={{ windowDrag: true }}
        style={{
          height: win.titleBar().height || 42,
          paddingLeft: Math.max(win.titleBar().left + 8, 12),
          paddingRight: 10,
        }}
        class="flex-row items-center justify-between border-b border-zinc-200/90 dark:border-zinc-800/90"
      >
        <Text
          style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
          class="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100"
        >
          项目
        </Text>
        <View class="flex-row items-center gap-1">
          <Button
            testID="refresh-all-btn"
            accessibilityLabel="刷新全部项目"
            disabled={props.store.isRefreshingAll() || props.store.projects().length === 0}
            onPress={() => {
              void props.store.refreshAll();
            }}
            class="size-7 items-center justify-center rounded-md hover:bg-zinc-200/80 active:bg-zinc-300/80 disabled:opacity-40 dark:hover:bg-zinc-800 dark:active:bg-zinc-700"
          >
            <Text class="text-[14px] text-zinc-600 dark:text-zinc-300">↻</Text>
          </Button>
          <Button
            testID="add-project-btn"
            accessibilityLabel="添加项目文件夹"
            onPress={() => props.store.addDialogOpen.set(true)}
            class="size-7 items-center justify-center rounded-md hover:bg-zinc-200/80 active:bg-zinc-300/80 dark:hover:bg-zinc-800 dark:active:bg-zinc-700"
          >
            <Text class="text-[16px] font-medium text-zinc-600 dark:text-zinc-300">+</Text>
          </Button>
        </View>
      </View>

      {/* 搜索过滤栏 */}
      <View class="px-2.5 pt-2.5 pb-1.5">
        <View class="flex-row items-center rounded-lg border border-zinc-200/90 bg-white px-2.5 py-1.5 dark:border-zinc-800 dark:bg-[#1B1D22]">
          <Input
            testID="sidebar-search"
            value={props.store.searchQuery()}
            onChange={({ value }) => props.store.searchQuery.set(value)}
            placeholder="筛选项目、仓库或分支…"
            class="min-w-0 flex-1 text-[12px] text-zinc-800 placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />
          <If when={props.store.searchQuery().length > 0}>
            <Button
              testID="clear-search-btn"
              accessibilityLabel="清除筛选"
              onPress={() => props.store.searchQuery.set("")}
              class="ml-1 size-4 items-center justify-center rounded-full bg-zinc-200 hover:bg-zinc-300 dark:bg-zinc-700 dark:hover:bg-zinc-600"
            >
              <Text class="text-[10px] text-zinc-600 dark:text-zinc-200">×</Text>
            </Button>
          </If>
        </View>
      </View>

      {/* 项目分组列表区域 */}
      <If
        when={props.store.projects().length > 0}
        else={
          <View class="flex-1 items-center justify-center px-6 pb-8">
            <View class="items-center gap-3">
              <View class="size-11 items-center justify-center rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-800/80">
                <Text class="text-[18px] text-zinc-400 dark:text-zinc-500">□</Text>
              </View>
              <View class="items-center gap-1">
                <Text class="text-center text-[13px] font-medium text-zinc-700 dark:text-zinc-200">
                  尚未添加项目文件夹
                </Text>
                <Text class="text-center text-[12px] text-zinc-500 dark:text-zinc-400">
                  添加一个本地目录，自动扫描其中的 Git 仓库与分支
                </Text>
              </View>
              <Button
                testID="empty-add-project-btn"
                onPress={() => props.store.addDialogOpen.set(true)}
                class="mt-1 rounded-lg bg-blue-600 px-3.5 py-1.5 hover:bg-blue-500 active:bg-blue-700"
              >
                <Text class="text-[12px] font-medium text-white">添加项目文件夹</Text>
              </Button>
            </View>
          </View>
        }
      >
        <Scroll
          testID="sidebar-scroll"
          class="min-h-0 flex-1"
          contentClass="px-2 py-1.5 pr-3"
        >
          <If
            when={props.store.filteredProjects().length > 0}
            else={
              <View class="items-center py-8 px-4">
                <Text class="text-center text-[12px] text-zinc-400 dark:text-zinc-500">
                  没有符合「{props.store.searchQuery().trim()}」的项目或仓库
                </Text>
              </View>
            }
          >
            <Each
              of={props.store.filteredProjects()}
              key={(item) => item.project.id}
            >
              {(group) => (
                <ProjectGroup
                  group={group}
                  store={props.store}
                  detailStore={props.detailStore}
                />
              )}
            </Each>
          </If>
        </Scroll>
      </If>

      {/* 底部状态栏 */}
      <View class="h-7 flex-row items-center justify-between border-t border-zinc-200/90 px-3 dark:border-zinc-800/90">
        <Text class="text-[11px] text-zinc-500 dark:text-zinc-400">
          {`${props.store.projects().length} 个项目 · ${props.store.totalRepoCount()} 个仓库`}
        </Text>
      </View>
    </View>
  );
}
