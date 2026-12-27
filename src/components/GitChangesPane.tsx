import { signal, Scroll, Text, View } from "nsh";
import { AlertDialog, Button, Input, Tooltip } from "nsh/base";
import { currentWindow } from "nsh/desktop";
import { buildCompactChangeTree, type ChangeDirNode } from "../services/changeTree";
import { isImageFilePath } from "../services/gitRepoService";
import type { RepoDetailStore } from "../store/repoDetailStore";
import type { WorkspaceStore } from "../store/workspaceStore";
import type { GitFileChange } from "../types";
import {
  ChevronIcon,
  CloseIcon,
  CommitIcon,
  CommitPushIcon,
  FolderClosedIcon,
  FolderOpenIcon,
  ListViewIcon,
  MinusIcon,
  PlusIcon,
  PullIcon,
  PushIcon,
  RefreshIcon,
  TrashIcon,
  TreeViewIcon,
  UndoIcon,
} from "./Icons";

const HEADER_LABEL_MIN_WIDTH = 368;
const FOOTER_SECONDARY_LABEL_MIN_WIDTH = 348;

function HintTooltip(props: { text: string }) {
  return (
    <Tooltip class="rounded-md border border-zinc-200 bg-white px-2 py-1 shadow-sm dark:border-zinc-700 dark:bg-zinc-900">
      <Text class="text-[11px] text-zinc-700 dark:text-zinc-200">{props.text}</Text>
    </Tooltip>
  );
}

export interface GitChangesPaneProps {
  workspaceStore: WorkspaceStore;
  detailStore: RepoDetailStore;
}

function splitFilePath(fullPath: string): { fileName: string; dirName: string } {
  const idx = fullPath.lastIndexOf("/");
  if (idx === -1) {
    return { fileName: fullPath, dirName: "" };
  }
  return {
    fileName: fullPath.slice(idx + 1),
    dirName: fullPath.slice(0, idx),
  };
}

function ChangeRow(props: {
  change: () => GitFileChange;
  detailStore: RepoDetailStore;
  compact?: boolean;
}) {
  const pathParts = () => splitFilePath(props.change().path);

  const confirmDiscard = async () => {
    const item = props.change();
    const isUntracked = item.section === "untracked";
    const { action } = await AlertDialog.show({
      title: isUntracked ? `删除未跟踪文件「${item.path}」？` : `放弃「${item.path}」的修改？`,
      description: isUntracked
        ? "此操作将从磁盘永久删除该未跟踪文件，无法撤销。"
        : "此操作将把文件恢复为最近一次提交的内容，未暂存的改动将丢失。",
      actions: [
        { id: "cancel", label: "取消", role: "cancel" },
        { id: "discard", label: isUntracked ? "删除文件" : "放弃修改", role: "destructive" },
      ],
    });
    if (action === "discard") {
      await props.detailStore.discardFile(item);
    }
  };

  const badgeTone = () => {
    const c = props.change();
    if (c.kind === "added" || c.kind === "untracked") return "green";
    if (c.kind === "deleted") return "red";
    if (c.kind === "conflict") return "purple";
    return "amber";
  };

  return (
    <View
      testID={`change-row-${props.change().section}-${props.change().path}`}
      class="group flex-row items-center gap-1.5 rounded-md px-2 py-1.5 hover:bg-zinc-200/60 dark:hover:bg-zinc-800/70"
    >
      {/* 主体点击区域：打开 Diff 预览 */}
      <Button
        testID={`diff-trigger-${props.change().section}-${props.change().path}`}
        onPress={() => {
          void props.detailStore.openFileDiff(props.change());
        }}
        class="min-w-0 flex-1 flex-row items-center gap-2"
      >
        {/* 状态徽标：M / A / D / U / R */}
        <View
          class="w-4 shrink-0 items-center justify-center rounded py-0.5"
          classList={{
            "bg-emerald-500/15 dark:bg-emerald-500/20": badgeTone() === "green",
            "bg-red-500/15 dark:bg-red-500/20": badgeTone() === "red",
            "bg-purple-500/15 dark:bg-purple-500/20": badgeTone() === "purple",
            "bg-amber-500/15 dark:bg-amber-500/20": badgeTone() === "amber",
          }}
        >
          <Text
            class="font-mono text-[10px] font-semibold"
            classList={{
              "text-emerald-700 dark:text-emerald-300": badgeTone() === "green",
              "text-red-700 dark:text-red-300": badgeTone() === "red",
              "text-purple-700 dark:text-purple-300": badgeTone() === "purple",
              "text-amber-700 dark:text-amber-300": badgeTone() === "amber",
            }}
          >
            {props.change().code}
          </Text>
        </View>

        {/* 文件名与目录路径 */}
        <View class="min-w-0 flex-1">
          <Text
            style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
            class="text-[12px] font-medium text-zinc-800 dark:text-zinc-100"
            classList={{
              "line-through text-zinc-400 dark:text-zinc-500": props.change().kind === "deleted",
            }}
          >
            {pathParts().fileName}
          </Text>
          <If when={(!props.compact && pathParts().dirName) || props.change().origPath}>
            <Text
              style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
              class="text-[11px] text-zinc-500 dark:text-zinc-400"
            >
              {props.change().origPath
                ? `自 ${props.change().origPath}`
                : pathParts().dirName}
            </Text>
          </If>
        </View>

        {/* 增删行数统计 */}
        <If
          when={props.change().isBinary}
          else={
            <View class="shrink-0 flex-row items-center gap-1">
              <If when={(props.change().added ?? 0) > 0}>
                <Text class="font-mono text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                  {`+${props.change().added}`}
                </Text>
              </If>
              <If when={(props.change().deleted ?? 0) > 0}>
                <Text class="font-mono text-[11px] font-medium text-rose-600 dark:text-rose-400">
                  {`-${props.change().deleted}`}
                </Text>
              </If>
            </View>
          }
        >
          <Text
            class="shrink-0 text-[10px]"
            classList={{
              "font-medium text-sky-600 dark:text-sky-400": isImageFilePath(props.change().path),
              "text-zinc-500 dark:text-zinc-400": !isImageFilePath(props.change().path),
            }}
          >
            {isImageFilePath(props.change().path) ? "图片" : "二进制"}
          </Text>
        </If>
      </Button>

      {/* 行内快捷操作：放弃 / 暂存 / 取消暂存 */}
      <View class="shrink-0 flex-row items-center gap-0.5">
        <If when={props.change().section !== "staged"}>
          <Button
            testID={`discard-file-${props.change().path}`}
            accessibilityLabel={`放弃 ${props.change().path} 的改动`}
            disabled={props.detailStore.actionBusy()}
            onPress={() => {
              void confirmDiscard();
            }}
            tooltip={
              <HintTooltip
                text={
                  props.change().section === "untracked"
                    ? `删除未跟踪文件 ${props.change().path}`
                    : `放弃 ${props.change().path} 的改动`
                }
              />
            }
            class="size-5 items-center justify-center rounded hover:bg-red-500/15 active:bg-red-500/25 disabled:opacity-40"
          >
            <If
              when={props.change().section === "untracked"}
              else={<UndoIcon size={12} />}
            >
              <TrashIcon size={12} />
            </If>
          </Button>
        </If>

        <If
          when={props.change().section === "staged"}
          else={
            <Button
              testID={`stage-file-${props.change().path}`}
              accessibilityLabel={`暂存 ${props.change().path}`}
              disabled={props.detailStore.actionBusy()}
              onPress={() => {
                void props.detailStore.stageFile(props.change().path);
              }}
              tooltip={<HintTooltip text={`暂存 ${props.change().path}`} />}
              class="size-5 items-center justify-center rounded hover:bg-zinc-300/80 active:bg-zinc-300 disabled:opacity-40 dark:hover:bg-zinc-700"
            >
              <PlusIcon size={12} />
            </Button>
          }
        >
          <Button
            testID={`unstage-file-${props.change().path}`}
            accessibilityLabel={`取消暂存 ${props.change().path}`}
            disabled={props.detailStore.actionBusy()}
            onPress={() => {
              void props.detailStore.unstageFile(props.change().path);
            }}
            tooltip={<HintTooltip text={`取消暂存 ${props.change().path}`} />}
            class="size-5 items-center justify-center rounded hover:bg-zinc-300/80 active:bg-zinc-300 disabled:opacity-40 dark:hover:bg-zinc-700"
          >
            <MinusIcon size={12} />
          </Button>
        </If>
      </View>
    </View>
  );
}

function ChangeDirBranch(props: {
  node: () => ChangeDirNode;
  sectionKey: string;
  depth: number;
  collapsedDirs: () => Record<string, boolean>;
  onToggleDir: (key: string) => void;
  detailStore: RepoDetailStore;
}) {
  const dirKey = () => `${props.sectionKey}:${props.node().fullPath}`;
  const isCollapsed = () => Boolean(props.collapsedDirs()[dirKey()]);
  const isStaged = () => props.sectionKey === "staged";

  return (
    <View>
      <View
        style={{ paddingLeft: props.depth * 12 }}
        class="group flex-row items-center gap-1 rounded-md pr-1.5 py-1 hover:bg-zinc-200/55 dark:hover:bg-zinc-800/65"
      >
        <Button
          testID={`change-dir-${props.sectionKey}-${props.node().fullPath}`}
          accessibilityLabel={`折叠或展开目录 ${props.node().displayName}`}
          onPress={() => props.onToggleDir(dirKey())}
          class="min-w-0 flex-1 flex-row items-center gap-1.5 px-1.5 py-0.5"
        >
          <If
            when={isCollapsed()}
            else={<FolderOpenIcon size={14} />}
          >
            <FolderClosedIcon size={14} />
          </If>
          <Text
            style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
            class="min-w-0 flex-1 text-[12px] font-medium text-zinc-600 dark:text-zinc-300"
          >
            {props.node().displayName}
          </Text>
          <View class="rounded-full bg-zinc-200/75 px-1.5 py-0.5 dark:bg-zinc-800">
            <Text class="text-[10px] font-medium text-zinc-600 dark:text-zinc-400">
              {String(props.node().fileCount)}
            </Text>
          </View>
        </Button>

        <Button
          testID={`dir-action-${props.sectionKey}-${props.node().fullPath}`}
          accessibilityLabel={
            isStaged()
              ? `取消暂存目录 ${props.node().displayName}`
              : `暂存目录 ${props.node().displayName}`
          }
          disabled={props.detailStore.actionBusy()}
          onPress={() => {
            const paths = props.node().allFilePaths;
            if (isStaged()) {
              void props.detailStore.unstageFiles(paths);
            } else {
              void props.detailStore.stageFiles(paths);
            }
          }}
          tooltip={
            <HintTooltip
              text={
                isStaged()
                  ? `取消暂存目录 ${props.node().displayName}`
                  : `暂存目录 ${props.node().displayName}`
              }
            />
          }
          class="size-5 shrink-0 items-center justify-center rounded hover:bg-zinc-300/80 active:bg-zinc-300 disabled:opacity-40 dark:hover:bg-zinc-700"
        >
          <If when={isStaged()} else={<PlusIcon size={12} />}>
            <MinusIcon size={12} />
          </If>
        </Button>
      </View>

      <If when={!isCollapsed()}>
        <View class="gap-0.5">
          <Each of={props.node().dirs} key={(d) => d.fullPath}>
            {(childDir) => (
              <ChangeDirBranch
                node={childDir}
                sectionKey={props.sectionKey}
                depth={props.depth + 1}
                collapsedDirs={props.collapsedDirs}
                onToggleDir={props.onToggleDir}
                detailStore={props.detailStore}
              />
            )}
          </Each>
          <Each of={props.node().files} key={(f) => f.id}>
            {(file) => (
              <View style={{ paddingLeft: (props.depth + 1) * 12 }}>
                <ChangeRow change={file} detailStore={props.detailStore} compact />
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}

function ChangeSection(props: {
  title: string;
  sectionKey: string;
  items: () => GitFileChange[];
  actionLabel: string;
  actionSymbol: string;
  actionTestID: string;
  onSectionAction: () => void;
  detailStore: RepoDetailStore;
}) {
  const collapsed = signal(false);
  const collapsedDirs = signal<Record<string, boolean>>({});

  const toggleDir = (key: string) => {
    collapsedDirs.update((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const tree = () => buildCompactChangeTree(props.items());

  return (
    <If when={props.items().length > 0}>
      <View class="mb-2">
        <View class="flex-row items-center justify-between px-1.5 py-1">
          <Button
            onPress={() => collapsed.update((v) => !v)}
            class="min-w-0 flex-1 flex-row items-center gap-1.5"
          >
            <ChevronIcon
              testID={`section-chevron-${props.sectionKey}`}
              collapsed={collapsed}
              size={14}
            />
            <Text class="text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
              {props.title}
            </Text>
            <View class="rounded-full bg-zinc-200/75 px-1.5 py-0.5 dark:bg-zinc-800">
              <Text class="text-[10px] font-medium text-zinc-600 dark:text-zinc-400">
                {String(props.items().length)}
              </Text>
            </View>
          </Button>

          <Button
            testID={props.actionTestID}
            accessibilityLabel={props.actionLabel}
            disabled={props.detailStore.actionBusy()}
            onPress={props.onSectionAction}
            tooltip={<HintTooltip text={props.actionLabel} />}
            class="size-5 items-center justify-center rounded hover:bg-zinc-200 active:bg-zinc-300 disabled:opacity-40 dark:hover:bg-zinc-800"
          >
            <If when={props.actionSymbol === "−"} else={<PlusIcon size={12} />}>
              <MinusIcon size={12} />
            </If>
          </Button>
        </View>

        <If when={!collapsed()}>
          <If
            when={props.detailStore.changesViewMode() === "tree"}
            else={
              <View class="gap-0.5">
                <Each of={props.items()} key={(c) => c.id}>
                  {(change) => (
                    <ChangeRow change={change} detailStore={props.detailStore} />
                  )}
                </Each>
              </View>
            }
          >
            <View class="gap-0.5">
              <Each of={tree().dirs} key={(d) => d.fullPath}>
                {(dir) => (
                  <ChangeDirBranch
                    node={dir}
                    sectionKey={props.sectionKey}
                    depth={0}
                    collapsedDirs={collapsedDirs}
                    onToggleDir={toggleDir}
                    detailStore={props.detailStore}
                  />
                )}
              </Each>
              <Each of={tree().files} key={(f) => f.id}>
                {(file) => (
                  <ChangeRow change={file} detailStore={props.detailStore} compact />
                )}
              </Each>
            </View>
          </If>
        </If>
      </View>
    </If>
  );
}

export function GitChangesPane(props: GitChangesPaneProps) {
  const win = currentWindow();
  const selectedRepo = () => props.workspaceStore.selectedRepoDetail();
  const summary = () => props.detailStore.changes();

  const stagedCount = () => summary()?.staged.length ?? 0;
  const unstagedAndUntrackedCount = () =>
    (summary()?.unstaged.length ?? 0) + (summary()?.untracked.length ?? 0);
  const totalChangesCount = () => stagedCount() + unstagedAndUntrackedCount();

  const canCommit = () =>
    Boolean(selectedRepo()) &&
    !props.detailStore.actionBusy() &&
    props.detailStore.commitMessage().trim().length > 0 &&
    totalChangesCount() > 0;

  const commitButtonLabel = () => {
    if (stagedCount() > 0) {
      return `提交 (${stagedCount()})`;
    }
    if (unstagedAndUntrackedCount() > 0) {
      return `全部暂存并提交 (${unstagedAndUntrackedCount()})`;
    }
    return "提交";
  };

  const pushButtonLabel = () => {
    const ahead = summary()?.ahead ?? 0;
    return ahead > 0 ? `推送 ↑${ahead}` : "推送";
  };

  const pullButtonLabel = () => {
    const behind = summary()?.behind ?? 0;
    return behind > 0 ? `拉取 ↓${behind}` : "拉取";
  };

  const showHeaderLabels = () =>
    props.detailStore.changesPaneWidth() >= HEADER_LABEL_MIN_WIDTH;
  const showFooterSecondaryLabels = () =>
    props.detailStore.changesPaneWidth() >= FOOTER_SECONDARY_LABEL_MIN_WIDTH;
  const viewModeLabel = () =>
    props.detailStore.changesViewMode() === "tree" ? "目录" : "平铺";

  const openSetUpstreamDialog = () => {
    const detail = selectedRepo();
    if (!detail) return;
    props.detailStore.openBranchDialog({
      projectId: detail.project.id,
      repoPath: detail.repo.path,
      repoName: detail.repo.name,
      initialAction: "set-upstream",
    });
  };

  return (
    <View
      testID="git-changes-pane"
      class="flex-1 bg-[#F8F9FB] dark:bg-[#141518]"
    >
      {/* 顶部标题栏 */}
      <View
        desktop={{ windowDrag: true }}
        style={{ height: win.titleBar().height || 42 }}
        class="flex-row items-center justify-between gap-2 border-b border-zinc-200/90 px-3 dark:border-zinc-800/90"
      >
        <View class="min-w-0 flex-1 flex-row items-center gap-2">
          <Text class="text-[13px] font-semibold text-zinc-900 dark:text-zinc-50">
            变更与提交
          </Text>
          <If when={summary()}>
            {(s) => (
              <View class="flex-row items-center gap-1.5">
                <View class="rounded-full bg-zinc-200/75 px-1.5 py-0.5 dark:bg-zinc-800">
                  <Text class="text-[10px] font-medium text-zinc-600 dark:text-zinc-300">
                    {String(s().totalFiles)}
                  </Text>
                </View>
                <If when={s().totalAdded > 0}>
                  <Text class="font-mono text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                    {`+${s().totalAdded}`}
                  </Text>
                </If>
                <If when={s().totalDeleted > 0}>
                  <Text class="font-mono text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    {`-${s().totalDeleted}`}
                  </Text>
                </If>
              </View>
            )}
          </If>
        </View>

        <If when={selectedRepo()}>
          <View class="flex-row items-center gap-1">
            <Button
              testID="toggle-changes-view-btn"
              accessibilityLabel={`当前为${viewModeLabel()}视图，点击切换`}
              tooltip={
                <HintTooltip
                  text={
                    props.detailStore.changesViewMode() === "tree"
                      ? "当前为目录视图，点击切换为平铺"
                      : "当前为平铺视图，点击切换为目录"
                  }
                />
              }
              onPress={() => props.detailStore.toggleChangesViewMode()}
              class="flex-row items-center justify-center gap-1 rounded-md border py-1 active:bg-zinc-200"
              classList={{
                "px-2": showHeaderLabels(),
                "size-7 px-0": !showHeaderLabels(),
                "border-zinc-300 bg-white hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700":
                  props.detailStore.changesViewMode() === "tree",
                "border-zinc-200/90 bg-transparent hover:bg-zinc-200/60 dark:border-zinc-800 dark:hover:bg-zinc-800":
                  props.detailStore.changesViewMode() !== "tree",
              }}
            >
              <If
                when={props.detailStore.changesViewMode() === "tree"}
                else={<ListViewIcon size={13} />}
              >
                <TreeViewIcon size={13} />
              </If>
              <If when={showHeaderLabels()}>
                <Text class="text-[11px] font-medium text-zinc-700 dark:text-zinc-200">
                  {viewModeLabel()}
                </Text>
              </If>
            </Button>
            <Button
              testID="pull-btn"
              accessibilityLabel={
                (summary()?.behind ?? 0) > 0
                  ? `拉取远程更新，落后 ${summary()?.behind} 个提交`
                  : "拉取远程更新"
              }
              tooltip={<HintTooltip text={pullButtonLabel()} />}
              disabled={props.detailStore.actionBusy()}
              onPress={() => {
                void props.detailStore.pull();
              }}
              class="flex-row items-center justify-center gap-1 rounded-md border border-zinc-200/90 bg-white py-1 hover:bg-zinc-50 active:bg-zinc-100 disabled:opacity-40 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:bg-zinc-800"
              classList={{
                "px-2": showHeaderLabels(),
                "h-7 min-w-7 px-1.5": !showHeaderLabels(),
              }}
            >
              <PullIcon size={13} />
              <If when={showHeaderLabels()}>
                <Text class="text-[11px] font-medium text-zinc-700 dark:text-zinc-200">
                  {pullButtonLabel()}
                </Text>
              </If>
              <If when={!showHeaderLabels() && (summary()?.behind ?? 0) > 0}>
                <Text class="font-mono text-[10px] font-medium text-amber-600 dark:text-amber-400">
                  {`↓${summary()?.behind}`}
                </Text>
              </If>
            </Button>
            <Button
              testID="refresh-changes-btn"
              accessibilityLabel="刷新变更状态"
              tooltip={<HintTooltip text="刷新变更状态" />}
              disabled={props.detailStore.changesLoading() || props.detailStore.actionBusy()}
              onPress={() => {
                void props.detailStore.refreshChangesOnly();
              }}
              class="size-7 items-center justify-center rounded-md hover:bg-zinc-200/80 active:bg-zinc-300/80 disabled:opacity-40 dark:hover:bg-zinc-800"
            >
              <RefreshIcon size={14} />
            </Button>
          </View>
        </If>
        <Button
          testID="close-changes-pane-btn"
          accessibilityLabel="关闭变更与提交侧边栏"
          tooltip={<HintTooltip text="关闭变更与提交侧边栏" />}
          onPress={() => props.detailStore.setChangesPaneVisible(false)}
          class="size-7 shrink-0 items-center justify-center rounded-md hover:bg-zinc-200/80 active:bg-zinc-300/80 dark:hover:bg-zinc-800"
        >
          <CloseIcon size={14} />
        </Button>
      </View>

      {/* 主体内容：上方为变更文件列表，底部为提交与推送区域 */}
      <If
        when={selectedRepo()}
        else={
          <View class="flex-1 items-center justify-center px-6">
            <Text class="text-center text-[12px] text-zinc-400 dark:text-zinc-500">
              选择仓库后，在此查看工作区变更、提交并推送到远端
            </Text>
          </View>
        }
      >
        <View class="min-h-0 flex-1">
          {/* 上方变更文件分组列表 */}
          <View testID="changes-list-area" class="min-h-0 flex-1">
            <If
              when={props.detailStore.changesLoading() && !summary()}
              else={
                <If
                  when={props.detailStore.changesError()}
                  else={
                    <If
                      when={totalChangesCount() > 0}
                      else={
                        <View class="flex-1 items-center justify-center px-6">
                          <View class="items-center gap-1.5">
                            <Text class="text-[13px] font-medium text-zinc-600 dark:text-zinc-300">
                              工作区干净
                            </Text>
                            <Text class="text-center text-[11px] text-zinc-400 dark:text-zinc-500">
                              当前没有未提交的修改、新增、删除或未跟踪文件
                            </Text>
                          </View>
                        </View>
                      }
                    >
                      <Scroll
                        testID="changes-scroll"
                        class="min-h-0 flex-1"
                        contentClass="p-2 pr-3.5"
                      >
                        <ChangeSection
                          title="已暂存的变更"
                          sectionKey="staged"
                          items={() => summary()?.staged ?? []}
                          actionLabel="全部取消暂存"
                          actionSymbol="−"
                          actionTestID="unstage-all-btn"
                          onSectionAction={() => {
                            void props.detailStore.unstageAll();
                          }}
                          detailStore={props.detailStore}
                        />
                        <ChangeSection
                          title="未暂存的变更"
                          sectionKey="unstaged"
                          items={() => summary()?.unstaged ?? []}
                          actionLabel="全部暂存"
                          actionSymbol="+"
                          actionTestID="stage-all-unstaged-btn"
                          onSectionAction={() => {
                            void props.detailStore.stageAll();
                          }}
                          detailStore={props.detailStore}
                        />
                        <ChangeSection
                          title="未跟踪的文件"
                          sectionKey="untracked"
                          items={() => summary()?.untracked ?? []}
                          actionLabel="全部暂存"
                          actionSymbol="+"
                          actionTestID="stage-all-untracked-btn"
                          onSectionAction={() => {
                            void props.detailStore.stageAll();
                          }}
                          detailStore={props.detailStore}
                        />
                      </Scroll>
                    </If>
                  }
                >
                  {(err) => (
                    <View class="flex-1 items-center justify-center px-6">
                      <Text class="text-center text-[12px] text-red-500 dark:text-red-400">
                        {err()}
                      </Text>
                    </View>
                  )}
                </If>
              }
            >
              <View class="flex-1 items-center justify-center">
                <Text class="text-[12px] text-zinc-400 dark:text-zinc-500">正在检查变更…</Text>
              </View>
            </If>
          </View>

          {/* 底部提交与推送操作区 */}
          <View
            testID="commit-composer"
            class="gap-2 border-t border-zinc-200/90 bg-white p-3 dark:border-zinc-800/90 dark:bg-[#18191D]"
          >
            {/* 操作执行反馈条 */}
            <If when={props.detailStore.actionStatus()}>
              {(st) => (
                <View
                  testID="action-status-banner"
                  class="flex-row items-start justify-between gap-2 rounded-md border px-2.5 py-1.5"
                  classList={{
                    "border-emerald-200 bg-emerald-50 dark:border-emerald-900/60 dark:bg-emerald-950/50":
                      st().kind === "success",
                    "border-rose-200 bg-rose-50 dark:border-rose-900/60 dark:bg-rose-950/50":
                      st().kind === "error",
                  }}
                >
                  <View class="min-w-0 flex-1 gap-1.5">
                    <Text
                      style={{ numberOfLines: 4, textOverflow: "ellipsis" }}
                      class="text-[11px]"
                      classList={{
                        "text-emerald-700 dark:text-emerald-300": st().kind === "success",
                        "text-rose-600 dark:text-rose-400": st().kind === "error",
                      }}
                    >
                      {st().message}
                    </Text>
                    <If when={st().kind === "error" && st().recovery === "missing-upstream"}>
                      <View class="flex-row items-center gap-1.5">
                        <Button
                          testID="banner-push-upstream-btn"
                          disabled={props.detailStore.actionBusy()}
                          onPress={() => {
                            void props.detailStore.push();
                          }}
                          class="rounded border border-rose-200 bg-white px-2 py-0.5 hover:bg-rose-50 active:bg-rose-100 disabled:opacity-40 dark:border-rose-800/70 dark:bg-zinc-900 dark:hover:bg-rose-950/60"
                        >
                          <Text class="text-[10px] font-medium text-rose-700 dark:text-rose-300">
                            推送并关联
                          </Text>
                        </Button>
                        <Button
                          testID="banner-set-upstream-btn"
                          disabled={props.detailStore.actionBusy()}
                          onPress={openSetUpstreamDialog}
                          class="rounded border border-zinc-200 bg-white px-2 py-0.5 hover:bg-zinc-50 active:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800"
                        >
                          <Text class="text-[10px] font-medium text-zinc-700 dark:text-zinc-200">
                            设置上游…
                          </Text>
                        </Button>
                      </View>
                    </If>
                  </View>
                  <Button
                    onPress={() => props.detailStore.clearActionStatus()}
                    class="size-4 items-center justify-center rounded"
                  >
                    <Text class="text-[11px] text-zinc-400 dark:text-zinc-500">×</Text>
                  </Button>
                </View>
              )}
            </If>

            <If when={summary()}>
              {(s) => (
                <View class="flex-row items-center justify-between gap-2">
                  <Text
                    style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                    class="min-w-0 flex-1 text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
                  >
                    {s().upstream ? `${s().branch} → ${s().upstream}` : `当前分支：${s().branch}`}
                  </Text>
                  <View class="flex-row items-center gap-1.5">
                    <If when={!s().upstream && Boolean(s().branch) && !s().branch.startsWith("HEAD")}>
                      <Button
                        testID="composer-set-upstream-btn"
                        disabled={props.detailStore.actionBusy()}
                        onPress={openSetUpstreamDialog}
                        class="rounded border border-zinc-200/90 bg-[#F8F9FB] px-1.5 py-0.5 hover:bg-zinc-100 active:bg-zinc-200 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700"
                      >
                        <Text class="text-[10px] font-medium text-blue-600 dark:text-blue-400">
                          设置上游
                        </Text>
                      </Button>
                    </If>
                    <If when={s().ahead > 0}>
                      <Text class="font-mono text-[11px] font-medium text-blue-600 dark:text-blue-400">
                        {`↑${s().ahead}`}
                      </Text>
                    </If>
                    <If when={s().behind > 0}>
                      <Text class="font-mono text-[11px] font-medium text-amber-600 dark:text-amber-400">
                        {`↓${s().behind}`}
                      </Text>
                    </If>
                  </View>
                </View>
              )}
            </If>

            <Input
              testID="commit-message-input"
              multiline
              value={props.detailStore.commitMessage()}
              onChange={({ value }) => props.detailStore.commitMessage.set(value)}
              placeholder="输入提交信息 (Commit Message)…"
              class="h-20 rounded-lg border border-zinc-200/90 bg-[#F8F9FB] p-2.5 text-[12px] text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-700/80 dark:bg-[#111216] dark:text-zinc-100 dark:placeholder:text-zinc-500"
            />

            <View class="flex-row items-center gap-1.5">
              <Button
                testID="commit-btn"
                accessibilityLabel={commitButtonLabel()}
                disabled={!canCommit()}
                onPress={() => {
                  void props.detailStore.commit({ stageAllIfEmpty: true });
                }}
                class="min-w-0 flex-1 flex-row items-center justify-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 hover:bg-blue-500 active:bg-blue-700 disabled:opacity-40"
              >
                <CommitIcon size={13} color="#FFFFFF" />
                <Text
                  style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                  class="text-[12px] font-semibold text-white"
                >
                  {commitButtonLabel()}
                </Text>
              </Button>
              <Button
                testID="commit-push-btn"
                accessibilityLabel="提交并推送"
                tooltip={<HintTooltip text="提交并推送" />}
                disabled={!canCommit()}
                onPress={() => {
                  void props.detailStore.commit({ stageAllIfEmpty: true, pushAfter: true });
                }}
                class="flex-row items-center justify-center gap-1 rounded-lg border border-zinc-200/90 bg-white py-1.5 hover:bg-zinc-50 active:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700/80 dark:bg-zinc-800/90 dark:hover:bg-zinc-700"
                classList={{
                  "px-2.5": showFooterSecondaryLabels(),
                  "size-8 px-0": !showFooterSecondaryLabels(),
                }}
              >
                <CommitPushIcon size={13} />
                <If when={showFooterSecondaryLabels()}>
                  <Text class="text-[12px] font-medium text-zinc-700 dark:text-zinc-200">
                    提交并推送
                  </Text>
                </If>
              </Button>
              <Button
                testID="push-btn"
                accessibilityLabel={pushButtonLabel()}
                tooltip={<HintTooltip text={pushButtonLabel()} />}
                disabled={props.detailStore.actionBusy()}
                onPress={() => {
                  void props.detailStore.push();
                }}
                class="flex-row items-center justify-center gap-1 rounded-lg border border-zinc-200/90 bg-white py-1.5 hover:bg-zinc-50 active:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700/80 dark:bg-zinc-800/90 dark:hover:bg-zinc-700"
                classList={{
                  "px-2.5": showFooterSecondaryLabels(),
                  "h-8 min-w-8 px-1.5": !showFooterSecondaryLabels(),
                }}
              >
                <PushIcon size={13} />
                <If when={showFooterSecondaryLabels()}>
                  <Text class="text-[12px] font-medium text-zinc-700 dark:text-zinc-200">
                    {pushButtonLabel()}
                  </Text>
                </If>
                <If when={!showFooterSecondaryLabels() && (summary()?.ahead ?? 0) > 0}>
                  <Text class="font-mono text-[10px] font-medium text-blue-600 dark:text-blue-400">
                    {`↑${summary()?.ahead}`}
                  </Text>
                </If>
              </Button>
            </View>
          </View>
        </View>
      </If>
    </View>
  );
}
