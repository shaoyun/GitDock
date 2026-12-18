import { Canvas, colorScheme, Scroll, Text, View } from "nsh";
import { AlertDialog, Button, Input, ResizablePanel, ResizablePanelGroup, Tooltip } from "nsh/base";
import { currentWindow, Menu } from "nsh/desktop";
import branchIcon from "../../assets/menu-branch.svg";
import cherryPickIcon from "../../assets/menu-cherry-pick.svg";
import tagIcon from "../../assets/menu-tag.svg";
import type { CommitGraphRow } from "../services/gitGraphLayout";
import { isImageFilePath, loadGitBranches } from "../services/gitRepoService";
import { MAX_COMMIT_DETAIL_HEIGHT, MIN_COMMIT_DETAIL_HEIGHT } from "../services/storage";
import type { RepoDetailStore } from "../store/repoDetailStore";
import type { WorkspaceStore } from "../store/workspaceStore";
import type { GitCommitFileStat, GitRefBadge } from "../types";
import { ChevronIcon, GitBranchIcon, SidebarRightIcon, TagIcon } from "./Icons";

export interface GitHistoryPaneProps {
  workspaceStore: WorkspaceStore;
  detailStore: RepoDetailStore;
}

const ROW_HEIGHT = 30;
const LANE_SPACING = 14;
const LANE_OFFSET_X = 12;
const MAX_INLINE_REF_BADGES = 3;

const REF_KIND_PRIORITY: Record<GitRefBadge["kind"], number> = {
  head: 0,
  tag: 1,
  branch: 2,
  remote: 3,
};

function orderRefBadges(refs: GitRefBadge[]): GitRefBadge[] {
  if (refs.length <= 1) return refs;
  return refs
    .map((badge, index) => ({ badge, index }))
    .sort((a, b) => {
      const diff = REF_KIND_PRIORITY[a.badge.kind] - REF_KIND_PRIORITY[b.badge.kind];
      return diff !== 0 ? diff : a.index - b.index;
    })
    .map((entry) => entry.badge);
}

function laneX(col: number): number {
  return LANE_OFFSET_X + col * LANE_SPACING;
}

function RefBadge(props: { badge: () => GitRefBadge; allowFullWidth?: boolean }) {
  return (
    <View
      tooltip={
        <Tooltip class="rounded-md border border-zinc-200 bg-white px-2 py-1 shadow-sm dark:border-zinc-700 dark:bg-zinc-900">
          <Text class="text-[11px] text-zinc-700 dark:text-zinc-200">
            {props.badge().name}
          </Text>
        </Tooltip>
      }
      class="shrink-0 flex-row items-center gap-1 overflow-hidden rounded-full border px-1.5 py-0.5"
      classList={{
        "max-w-[160px]": !props.allowFullWidth,
        "max-w-full": Boolean(props.allowFullWidth),
        "border-blue-600 bg-blue-600 dark:border-blue-500 dark:bg-blue-500":
          props.badge().kind === "head",
        "border-sky-200 bg-sky-50 dark:border-sky-800/70 dark:bg-sky-950/60":
          props.badge().kind === "branch",
        "border-violet-200 bg-violet-50 dark:border-violet-800/70 dark:bg-violet-950/60":
          props.badge().kind === "remote",
        "border-emerald-200 bg-emerald-50 dark:border-emerald-800/70 dark:bg-emerald-950/60":
          props.badge().kind === "tag",
      }}
    >
      <If when={props.badge().kind === "tag"}>
        <TagIcon size={10} />
      </If>
      <Text
        style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
        class="min-w-0 shrink text-[10px] font-medium leading-[12px]"
        classList={{
          "font-semibold text-white": props.badge().kind === "head",
          "text-sky-700 dark:text-sky-300": props.badge().kind === "branch",
          "text-violet-700 dark:text-violet-300": props.badge().kind === "remote",
          "text-emerald-700 dark:text-emerald-300": props.badge().kind === "tag",
        }}
      >
        {props.badge().name}
      </Text>
    </View>
  );
}

function CommitGraphCell(props: {
  row: () => CommitGraphRow;
  graphWidth: () => number;
}) {
  return (
    <Canvas
      testID={`commit-graph-${props.row().commit.shortHash}`}
      style={{ width: props.graphWidth(), height: ROW_HEIGHT }}
      class="shrink-0 overflow-hidden"
      draw={(cx, { height }) => {
        const r = props.row();
        const cy = height / 2;
        const nodeX = laneX(r.col);
        const dark = colorScheme() === "dark";
        const bgColor = dark ? "#0D0E11" : "#ffffff";

        cx.lineWidth = 2;
        cx.lineCap = "round";
        cx.lineJoin = "round";

        // 1. 先绘制贯穿整行的非本节点泳道直线
        for (const edge of r.edges) {
          if (edge.kind !== "pass") continue;
          const x = laneX(edge.fromCol);
          cx.strokeStyle = edge.color;
          cx.beginPath();
          cx.moveTo(x, 0);
          cx.lineTo(x, height);
          cx.stroke();
        }

        // 2. 绘制来自上一行的入边（垂直线或平滑合入曲线）
        for (const edge of r.edges) {
          if (edge.kind !== "in") continue;
          const fromX = laneX(edge.fromCol);
          const toX = laneX(edge.toCol);
          cx.strokeStyle = edge.color;
          cx.beginPath();
          cx.moveTo(fromX, 0);
          if (fromX === toX) {
            cx.lineTo(toX, cy);
          } else {
            cx.bezierCurveTo(fromX, cy * 0.65, toX, cy * 0.35, toX, cy);
          }
          cx.stroke();
        }

        // 3. 绘制通往下一行的出边（垂直线或分叉平滑曲线）
        for (const edge of r.edges) {
          if (edge.kind !== "out") continue;
          const fromX = laneX(edge.fromCol);
          const toX = laneX(edge.toCol);
          cx.strokeStyle = edge.color;
          cx.beginPath();
          cx.moveTo(fromX, cy);
          if (fromX === toX) {
            cx.lineTo(toX, height);
          } else {
            cx.bezierCurveTo(fromX, cy + (height - cy) * 0.65, toX, cy + (height - cy) * 0.35, toX, height);
          }
          cx.stroke();
        }

        // 4. 最后绘制当前提交圆点（HEAD 双环 / Merge 空心彩点 / 普通实心彩点）
        if (r.isHead) {
          cx.fillStyle = bgColor;
          cx.strokeStyle = r.color;
          cx.lineWidth = 2.4;
          cx.beginPath();
          cx.arc(nodeX, cy, 4.5, 0, Math.PI * 2);
          cx.fill();
          cx.stroke();
        } else if (r.isMerge) {
          cx.fillStyle = r.color;
          cx.beginPath();
          cx.arc(nodeX, cy, 4.2, 0, Math.PI * 2);
          cx.fill();
          cx.fillStyle = bgColor;
          cx.beginPath();
          cx.arc(nodeX, cy, 1.8, 0, Math.PI * 2);
          cx.fill();
        } else {
          cx.fillStyle = r.color;
          cx.beginPath();
          cx.arc(nodeX, cy, 3.6, 0, Math.PI * 2);
          cx.fill();
        }
      }}
    />
  );
}

function CommitRow(props: {
  row: () => CommitGraphRow;
  graphWidth: () => number;
  workspaceStore: WorkspaceStore;
  detailStore: RepoDetailStore;
}) {
  const isSelected = () =>
    props.detailStore.selectedCommitHash() === props.row().commit.hash;
  const orderedRefs = () => orderRefBadges(props.row().commit.refs);
  const visibleRefs = () => orderedRefs().slice(0, MAX_INLINE_REF_BADGES);
  const hiddenRefs = () => orderedRefs().slice(MAX_INLINE_REF_BADGES);
  const hiddenRefCount = () => hiddenRefs().length;
  const hiddenRefsTooltip = () => hiddenRefs().map((b) => b.name).join(" · ");

  const confirmCherryPick = async () => {
    const commit = props.row().commit;
    const branchName = props.workspaceStore.selectedRepoDetail()?.repo.branch;
    const { action } = await AlertDialog.show({
      title: `Cherry-Pick 提交 ${commit.shortHash}？`,
      description: `将提交「${commit.subject || commit.shortHash}」的改动应用到当前分支${branchName ? `「${branchName}」` : ""}。${commit.parents.length > 1 ? "该提交为合并提交，将按主干父提交 (-m 1) 应用。" : ""}`,
      actions: [
        { id: "cancel", label: "取消", role: "cancel" },
        { id: "confirm", label: "Cherry-Pick", role: "default" },
      ],
    });
    if (action === "confirm") {
      await props.detailStore.cherryPickCommit(commit);
    }
  };

  return (
    <Button
      testID={`commit-item-${props.row().commit.shortHash}`}
      selected={isSelected()}
      onPress={() => {
        void props.detailStore.selectCommit(props.row().commit.hash);
      }}
      onContextMenu={(e) => {
        const commit = props.row().commit;
        const selectedRepo = props.workspaceStore.selectedRepoDetail();
        const busy = props.detailStore.actionBusy();
        void Menu.popup(
          [
            {
              label: "Cherry-Pick",
              icon: cherryPickIcon,
              disabled: busy,
              onSelect: () => {
                void confirmCherryPick();
              },
            },
            {
              label: "从此提交新建分支…",
              icon: branchIcon,
              disabled: busy,
              onSelect: () => {
                if (!selectedRepo) return;
                props.detailStore.openCommitActionDialog({
                  kind: "new-branch",
                  projectId: selectedRepo.project.id,
                  repoPath: selectedRepo.repo.path,
                  repoName: selectedRepo.repo.name,
                  commit,
                });
              },
            },
            { type: "separator" },
            {
              label: "新建标签…",
              icon: tagIcon,
              disabled: busy,
              onSelect: () => {
                if (!selectedRepo) return;
                props.detailStore.openCommitActionDialog({
                  kind: "new-tag",
                  projectId: selectedRepo.project.id,
                  repoPath: selectedRepo.repo.path,
                  repoName: selectedRepo.repo.name,
                  commit,
                });
              },
            },
          ],
          e.pagePosition,
        );
      }}
      style={{ height: ROW_HEIGHT }}
      class="w-full flex-row items-center overflow-hidden pr-4 transition-colors hover:bg-zinc-50 active:bg-zinc-100 dark:hover:bg-zinc-900/60 dark:active:bg-zinc-900"
      classList={{
        "bg-blue-500/10 hover:bg-blue-500/14 dark:bg-blue-500/18 dark:hover:bg-blue-500/24":
          isSelected(),
      }}
    >
      {/* 左侧彩色 Git Graph 拓扑列 */}
      <CommitGraphCell row={props.row} graphWidth={props.graphWidth} />

      {/* 中间：彩色分支/Tag 徽标 + 提交说明 */}
      <View
        testID={`commit-subject-cell-${props.row().commit.shortHash}`}
        class="mr-2 min-w-0 flex-1 flex-row items-center gap-1.5 overflow-hidden"
      >
        <If when={visibleRefs().length > 0}>
          <View class="shrink-0 flex-row items-center gap-1">
            <Each of={visibleRefs()} key={(b) => `${b.kind}:${b.name}`}>
              {(badge) => <RefBadge badge={badge} />}
            </Each>
            <If when={hiddenRefCount() > 0}>
              <View
                testID={`commit-refs-more-${props.row().commit.shortHash}`}
                tooltip={
                  <Tooltip class="rounded-md border border-zinc-200 bg-white px-2 py-1 shadow-sm dark:border-zinc-700 dark:bg-zinc-900">
                    <Text class="text-[11px] text-zinc-700 dark:text-zinc-200">
                      {hiddenRefsTooltip()}
                    </Text>
                  </Tooltip>
                }
                class="shrink-0 rounded-full border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 dark:border-zinc-700 dark:bg-zinc-800"
              >
                <Text class="text-[10px] font-medium leading-[12px] text-zinc-600 dark:text-zinc-300">
                  {`+${hiddenRefCount()}`}
                </Text>
              </View>
            </If>
          </View>
        </If>
        <Text
          style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
          class="min-w-0 flex-1 overflow-hidden text-[12px] font-normal text-zinc-800 dark:text-zinc-100"
          classList={{
            "font-medium text-blue-700 dark:text-blue-300": isSelected(),
            "text-zinc-500 dark:text-zinc-400": props.row().isMerge && !isSelected(),
          }}
        >
          {props.row().commit.subject || "(无提交标题)"}
        </Text>
      </View>

      {/* 右侧同列对齐：相对时间 · 提交人 · 短 Commit ID */}
      <View class="shrink-0 flex-row items-center gap-2.5 overflow-hidden">
        <Text
          testID={`commit-date-${props.row().commit.shortHash}`}
          style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
          class="w-[78px] shrink-0 overflow-hidden text-right text-[11px] font-normal text-zinc-500 dark:text-zinc-400"
        >
          {props.row().commit.relativeDate}
        </Text>
        <Text
          testID={`commit-author-${props.row().commit.shortHash}`}
          style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
          class="w-[84px] shrink-0 overflow-hidden text-[11px] font-normal text-zinc-600 dark:text-zinc-300"
        >
          {props.row().commit.authorName}
        </Text>
        <Text
          testID={`commit-hash-${props.row().commit.shortHash}`}
          style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
          class="w-[58px] shrink-0 overflow-hidden text-right font-mono text-[11px] text-zinc-500 dark:text-zinc-400"
        >
          {props.row().commit.shortHash}
        </Text>
      </View>
    </Button>
  );
}

function CommitFileRow(props: {
  commitHash: string;
  file: () => GitCommitFileStat;
  detailStore: RepoDetailStore;
}) {
  const status = () => props.file().status;
  return (
    <Button
      testID={`commit-file-${props.file().path}`}
      accessibilityLabel={`查看 ${props.file().path} 在此提交中的差异对比`}
      onPress={() => {
        void props.detailStore.openCommitFileDiff(props.commitHash, props.file());
      }}
      class="w-full flex-row items-center gap-2 rounded px-2 py-1 hover:bg-zinc-200/60 active:bg-zinc-200 dark:hover:bg-zinc-800/70 dark:active:bg-zinc-800"
    >
      <View
        class="w-4 shrink-0 items-center justify-center rounded py-0.5"
        classList={{
          "bg-emerald-500/15 dark:bg-emerald-500/20": status() === "A",
          "bg-amber-500/15 dark:bg-amber-500/20":
            status() === "M" || status() === "R" || status() === "C",
          "bg-red-500/15 dark:bg-red-500/20": status() === "D",
          "bg-zinc-200 dark:bg-zinc-800": status() === "T" || status() === "U",
        }}
      >
        <Text
          class="font-mono text-[10px] font-semibold"
          classList={{
            "text-emerald-700 dark:text-emerald-300": status() === "A",
            "text-amber-700 dark:text-amber-300":
              status() === "M" || status() === "R" || status() === "C",
            "text-red-700 dark:text-red-300": status() === "D",
            "text-zinc-600 dark:text-zinc-400": status() === "T" || status() === "U",
          }}
        >
          {status()}
        </Text>
      </View>

      <Text
        style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
        class="min-w-0 flex-1 text-[12px] font-normal text-zinc-800 dark:text-zinc-200"
      >
        {props.file().origPath
          ? `${props.file().origPath} → ${props.file().path}`
          : props.file().path}
      </Text>

      <If
        when={props.file().isBinary}
        else={
          <View class="shrink-0 flex-row items-center gap-1.5">
            <If when={(props.file().added ?? 0) > 0}>
              <Text class="font-mono text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                {`+${props.file().added}`}
              </Text>
            </If>
            <If when={(props.file().deleted ?? 0) > 0}>
              <Text class="font-mono text-[11px] font-medium text-rose-600 dark:text-rose-400">
                {`-${props.file().deleted}`}
              </Text>
            </If>
          </View>
        }
      >
        <Text
          class="shrink-0 text-[10px]"
          classList={{
            "font-medium text-sky-600 dark:text-sky-400": isImageFilePath(props.file().path),
            "text-zinc-500 dark:text-zinc-400": !isImageFilePath(props.file().path),
          }}
        >
          {isImageFilePath(props.file().path) ? "图片" : "二进制"}
        </Text>
      </If>
    </Button>
  );
}

export function GitHistoryPane(props: GitHistoryPaneProps) {
  const win = currentWindow();
  const selectedRepo = () => props.workspaceStore.selectedRepoDetail();

  const scopeLabel = () => {
    const ref = props.detailStore.historyBranchRef();
    if (ref) return ref;
    return props.detailStore.showAllBranches() ? "全部分支" : "当前分支";
  };
  const scopeHighlighted = () =>
    Boolean(props.detailStore.historyBranchRef()) || props.detailStore.showAllBranches();

  // 下拉选择要查看历史的分支：只切换 git log 的范围，不执行 checkout
  const openHistoryScopeMenu = async () => {
    const detail = selectedRepo();
    if (!detail) return;
    const store = props.detailStore;
    const activeRef = store.historyBranchRef();
    const allMode = store.showAllBranches();

    let local: string[] = [];
    let remote: string[] = [];
    try {
      const result = await loadGitBranches(detail.repo.path);
      local = result.local.map((b) => b.name);
      remote = result.remote.map((b) => b.name);
    } catch {
      // 读取分支失败时仍提供「当前分支 / 全部分支」两项
    }

    void Menu.popup([
      {
        label: "当前分支",
        checked: !activeRef && !allMode,
        onSelect: () => store.setHistoryScope({ kind: "current" }),
      },
      {
        label: "全部分支",
        checked: !activeRef && allMode,
        onSelect: () => store.setHistoryScope({ kind: "all" }),
      },
      local.length > 0 && { type: "separator" as const },
      ...local.map((name) => ({
        label: name,
        checked: activeRef === name,
        onSelect: () => store.setHistoryScope({ kind: "branch", name }),
      })),
      remote.length > 0 && { type: "separator" as const },
      remote.length > 0 && {
        label: "远程分支",
        submenu: remote.map((name) => ({
          label: name,
          checked: activeRef === name,
          onSelect: () => store.setHistoryScope({ kind: "branch", name }),
        })),
      },
    ]);
  };

  const graphWidth = () =>
    Math.max(54, Math.min(props.detailStore.graphLayout().maxCols, 10) * LANE_SPACING + 16);

  const selectedCommitItem = () => {
    const hash = props.detailStore.selectedCommitHash();
    if (!hash) return null;
    return props.detailStore.commits().find((c) => c.hash === hash) ?? null;
  };

  return (
    <View
      testID="git-history-pane"
      class="flex-1 bg-white dark:bg-[#0D0E11]"
    >
      {/* 顶部可拖动标题栏 */}
      <View
        desktop={{ windowDrag: true }}
        style={{ height: win.titleBar().height || 42 }}
        class="flex-row items-center justify-between gap-2.5 border-b border-zinc-200/90 px-3.5 dark:border-zinc-800/90"
      >
        <If
          when={selectedRepo()}
          else={
            <Text class="text-[13px] font-semibold text-zinc-500 dark:text-zinc-400">
              Git Graph
            </Text>
          }
        >
          {(detail) => (
            <View class="min-w-0 flex-1 flex-row items-center gap-2">
              <Text
                style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                class="text-[13px] font-semibold text-zinc-900 dark:text-zinc-50"
              >
                {detail().repo.name}
              </Text>
              <Button
                testID="history-branch-switcher-btn"
                accessibilityLabel="打开分支切换与管理面板"
                onPress={() => {
                  const d = detail();
                  props.detailStore.openBranchDialog({
                    projectId: d.project.id,
                    repoPath: d.repo.path,
                    repoName: d.repo.name,
                  });
                }}
                class="flex-row items-center gap-1 rounded-md border border-zinc-200/80 bg-zinc-50 px-2 py-0.5 hover:bg-zinc-100 active:bg-zinc-200 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:bg-zinc-800"
              >
                <GitBranchIcon
                  size={11}
                  tone={() => (detail().repo.isDetached ? "detached" : "selected")}
                />
                <Text
                  style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                  class="text-[11px] font-medium text-zinc-600 dark:text-zinc-300"
                >
                  {detail().repo.branch}
                </Text>
              </Button>
            </View>
          )}
        </If>

        <View class="ml-auto flex-row items-center gap-1.5">
        <If when={selectedRepo()}>
          <View class="flex-row items-center gap-1.5">
            <Button
              testID="history-scope-btn"
              accessibilityLabel="选择要查看历史的分支（不会切换分支）"
              onPress={() => {
                void openHistoryScopeMenu();
              }}
              class="max-w-[180px] flex-row items-center gap-1 rounded-md border px-2 py-1 active:bg-zinc-200"
              classList={{
                "border-blue-200 bg-blue-50 hover:bg-blue-100/70 dark:border-blue-800/70 dark:bg-blue-950/60 dark:hover:bg-blue-900/50":
                  scopeHighlighted(),
                "border-zinc-200/90 bg-white hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:bg-zinc-800":
                  !scopeHighlighted(),
              }}
            >
              <Text
                testID="history-scope-label"
                style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                class="min-w-0 shrink text-[11px] font-medium"
                classList={{
                  "text-blue-700 dark:text-blue-300": scopeHighlighted(),
                  "text-zinc-700 dark:text-zinc-200": !scopeHighlighted(),
                }}
              >
                {scopeLabel()}
              </Text>
              <ChevronIcon testID="history-scope-chevron" collapsed={() => false} size={14} />
            </Button>

            <View class="w-40 flex-row items-center rounded-md border border-zinc-200/90 bg-zinc-50/90 px-2 py-1 dark:border-zinc-800 dark:bg-[#17181C]">
              <Input
                testID="history-search"
                value={props.detailStore.historyQuery()}
                onChange={({ value }) => props.detailStore.historyQuery.set(value)}
                placeholder="筛选提交、作者或 Hash…"
                class="min-w-0 flex-1 text-[11px] text-zinc-900 placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-500"
              />
              <If when={props.detailStore.historyQuery().length > 0}>
                <Button
                  testID="clear-history-search-btn"
                  accessibilityLabel="清除历史筛选"
                  onPress={() => props.detailStore.historyQuery.set("")}
                  class="ml-1 size-4 items-center justify-center rounded-full bg-zinc-200 hover:bg-zinc-300 dark:bg-zinc-700"
                >
                  <Text class="text-[10px] text-zinc-600 dark:text-zinc-200">×</Text>
                </Button>
              </If>
            </View>
            <Button
              testID="refresh-history-btn"
              accessibilityLabel="刷新提交历史"
              disabled={props.detailStore.commitsLoading()}
              onPress={() => {
                void props.detailStore.refreshHistoryOnly();
              }}
              class="size-7 items-center justify-center rounded-md hover:bg-zinc-100 active:bg-zinc-200 disabled:opacity-40 dark:hover:bg-zinc-800 dark:active:bg-zinc-700"
            >
              <Text class="text-[14px] text-zinc-600 dark:text-zinc-300">↻</Text>
            </Button>
          </View>
        </If>
        <If when={!props.detailStore.changesPaneVisible()}>
          <Button
            testID="open-changes-pane-btn"
            accessibilityLabel="打开变更与提交侧边栏"
            onPress={() => props.detailStore.setChangesPaneVisible(true)}
            class="size-7 shrink-0 items-center justify-center rounded-md hover:bg-zinc-100 active:bg-zinc-200 dark:hover:bg-zinc-800 dark:active:bg-zinc-700"
          >
            <SidebarRightIcon size={16} />
          </Button>
        </If>
        </View>
      </View>

      {/* 历史操作反馈横幅 */}
      <If when={props.detailStore.historyActionStatus()}>
        {(st) => (
          <View
            testID="history-action-status"
            class="mx-3 mt-2 flex-row items-start justify-between gap-2 rounded-lg border px-3 py-1.5"
            classList={{
              "border-emerald-200 bg-emerald-50 dark:border-emerald-900/60 dark:bg-emerald-950/50":
                st().kind === "success",
              "border-rose-200 bg-rose-50 dark:border-rose-900/60 dark:bg-rose-950/50":
                st().kind === "error",
            }}
          >
            <Text
              style={{ numberOfLines: 3, textOverflow: "ellipsis" }}
              class="min-w-0 flex-1 text-[11px]"
              classList={{
                "text-emerald-700 dark:text-emerald-300": st().kind === "success",
                "text-rose-600 dark:text-rose-400": st().kind === "error",
              }}
            >
              {st().message}
            </Text>
            <Button
              testID="close-history-action-status-btn"
              accessibilityLabel="关闭历史操作提示"
              onPress={() => props.detailStore.clearHistoryActionStatus()}
              class="size-4 items-center justify-center rounded"
            >
              <Text class="text-[11px] text-zinc-400 dark:text-zinc-500">×</Text>
            </Button>
          </View>
        )}
      </If>

      {/* 主体区域 */}
      <If
        when={selectedRepo()}
        else={
          <View class="flex-1 items-center justify-center px-8">
            <View class="items-center gap-2">
              <Text class="text-[14px] font-medium text-zinc-600 dark:text-zinc-300">
                未选择 Git 仓库
              </Text>
              <Text class="text-center text-[12px] text-zinc-400 dark:text-zinc-500">
                在左侧项目列表中点击任意仓库，即可查看其彩色分支历史与工作区变更
              </Text>
            </View>
          </View>
        }
      >
        <ResizablePanelGroup
          axis="vertical"
          class="min-h-0 flex-1"
          handleClass="bg-zinc-200/90 dark:bg-zinc-800/90 group-hover:bg-blue-500/80 group-active:bg-blue-600"
          handleAccessibilityLabel="调整提交详情面板高度"
          onResize={({ sizes }) => {
            if (props.detailStore.selectedCommitHash() && typeof sizes[1] === "number") {
              props.detailStore.updateCommitDetailHeight(sizes[1]);
            }
          }}
        >
          {/* 上方：表头 + 彩色 Git Graph 提交列表 */}
          <ResizablePanel minSize={160} class="min-h-0 flex-1">
            <View class="min-h-0 flex-1">
              {/* 表头栏 */}
              <View class="h-7 flex-row items-center overflow-hidden border-b border-zinc-200/80 bg-[#FAFAFB] pr-4 dark:border-zinc-800/90 dark:bg-[#131418]">
                <View
                  testID="history-header-graph"
                  style={{ width: graphWidth() }}
                  class="shrink-0 overflow-hidden pl-3"
                >
                  <Text
                    testID="history-header-graph-text"
                    style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                    class="text-[11px] font-medium text-zinc-500 dark:text-zinc-400"
                  >
                    Graph
                  </Text>
                </View>
                <Text
                  style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                  class="mr-2 min-w-0 flex-1 overflow-hidden text-[11px] font-medium text-zinc-500 dark:text-zinc-400"
                >
                  提交说明
                </Text>
                <View class="shrink-0 flex-row items-center gap-2.5 overflow-hidden">
                  <Text
                    style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                    class="w-[78px] shrink-0 overflow-hidden text-right text-[11px] font-medium text-zinc-500 dark:text-zinc-400"
                  >
                    时间
                  </Text>
                  <Text
                    style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                    class="w-[84px] shrink-0 overflow-hidden text-[11px] font-medium text-zinc-500 dark:text-zinc-400"
                  >
                    作者
                  </Text>
                  <Text
                    style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                    class="w-[58px] shrink-0 overflow-hidden text-right text-[11px] font-medium text-zinc-500 dark:text-zinc-400"
                  >
                    Commit
                  </Text>
                </View>
              </View>

              <If
                when={props.detailStore.commitsLoading() && props.detailStore.commits().length === 0}
                else={
                  <If
                    when={props.detailStore.commitsError()}
                    else={
                      <If
                        when={props.detailStore.filteredGraphRows().length > 0}
                        else={
                          <View class="flex-1 items-center justify-center px-6">
                            <Text class="text-[12px] text-zinc-400 dark:text-zinc-500">
                              {props.detailStore.historyQuery().trim()
                                ? `没有匹配「${props.detailStore.historyQuery().trim()}」的提交记录`
                                : "当前仓库暂无提交记录"}
                            </Text>
                          </View>
                        }
                      >
                        <Scroll testID="history-scroll" class="min-h-0 flex-1">
                          <Each
                            of={props.detailStore.filteredGraphRows()}
                            key={(r) => r.commit.hash}
                          >
                            {(row) => (
                              <CommitRow
                                row={row}
                                graphWidth={graphWidth}
                                workspaceStore={props.workspaceStore}
                                detailStore={props.detailStore}
                              />
                            )}
                          </Each>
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
                  <Text class="text-[12px] text-zinc-400 dark:text-zinc-500">
                    正在加载提交历史…
                  </Text>
                </View>
              </If>
            </View>
          </ResizablePanel>

          {/* 下方：可上下拖拽调节高度的提交详情面板 */}
          <ResizablePanel
            size={props.detailStore.commitDetailHeight()}
            minSize={MIN_COMMIT_DETAIL_HEIGHT}
            maxSize={MAX_COMMIT_DETAIL_HEIGHT}
            fixed
            visible={Boolean(props.detailStore.selectedCommitHash())}
            class="min-h-0"
          >
            <If when={props.detailStore.selectedCommitHash()}>
              <View
                testID="commit-detail-panel"
                class="min-h-0 flex-1 bg-[#FAFAFB] dark:bg-[#121316]"
              >
                <View class="flex-row items-center justify-between border-b border-zinc-200/80 bg-[#F5F6F8] px-3.5 py-2 dark:border-zinc-800/90 dark:bg-[#17181C]">
                  <View class="flex-row items-center gap-2">
                    <Text class="text-[12px] font-semibold text-zinc-800 dark:text-zinc-100">
                      提交详情
                    </Text>
                    <If when={selectedCommitItem()}>
                      {(item) => (
                        <Text class="font-mono text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                          {item().shortHash}
                        </Text>
                      )}
                    </If>
                  </View>
                  <Button
                    testID="close-commit-detail-btn"
                    accessibilityLabel="关闭提交详情"
                    onPress={() => props.detailStore.clearCommitSelection()}
                    class="size-5 items-center justify-center rounded hover:bg-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <Text class="text-[12px] text-zinc-500 dark:text-zinc-400">×</Text>
                  </Button>
                </View>

                <If
                  when={props.detailStore.commitDetailLoading()}
                  else={
                    <If
                      when={props.detailStore.commitDetailError()}
                      else={
                        <If when={props.detailStore.selectedCommitDetail()}>
                          {(detail) => (
                            <Scroll
                              testID="commit-detail-scroll"
                              class="min-h-0 flex-1"
                              contentClass="p-3.5 pr-4 gap-3"
                            >
                              <View class="gap-1.5">
                                <Text class="text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
                                  {detail().fullMessage}
                                </Text>
                                <If when={selectedCommitItem()}>
                                  {(item) => (
                                    <View class="gap-1.5">
                                      <Text class="text-[11px] text-zinc-500 dark:text-zinc-400">
                                        {`${item().authorName} <${item().authorEmail}> · ${item().relativeDate}`}
                                      </Text>
                                      <If when={item().refs.length > 0}>
                                        <View
                                          testID="commit-detail-refs"
                                          class="flex-row flex-wrap items-center gap-1"
                                        >
                                          <Each
                                            of={orderRefBadges(item().refs)}
                                            key={(b) => `${b.kind}:${b.name}`}
                                          >
                                            {(badge) => <RefBadge badge={badge} allowFullWidth />}
                                          </Each>
                                        </View>
                                      </If>
                                    </View>
                                  )}
                                </If>
                              </View>

                              <View class="gap-1">
                                <View class="flex-row items-center justify-between">
                                  <View class="flex-row items-center gap-2">
                                    <Text class="text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
                                      {`改动文件 (${detail().files.length})`}
                                    </Text>
                                    <Text class="text-[11px] text-zinc-400 dark:text-zinc-500">
                                      点击文件查看对比
                                    </Text>
                                  </View>
                                  <View class="flex-row items-center gap-2">
                                    <Text class="font-mono text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                                      {`+${detail().totalAdded}`}
                                    </Text>
                                    <Text class="font-mono text-[11px] font-medium text-rose-600 dark:text-rose-400">
                                      {`-${detail().totalDeleted}`}
                                    </Text>
                                  </View>
                                </View>
                                <View class="gap-0.5 pt-0.5">
                                  <Each
                                    of={detail().files}
                                    key={(f) => `${f.status}:${f.path}`}
                                  >
                                    {(file) => (
                                      <CommitFileRow
                                        commitHash={detail().hash}
                                        file={file}
                                        detailStore={props.detailStore}
                                      />
                                    )}
                                  </Each>
                                </View>
                              </View>
                            </Scroll>
                          )}
                        </If>
                      }
                    >
                      {(err) => (
                        <View class="p-4">
                          <Text class="text-[12px] text-red-500 dark:text-red-400">{err()}</Text>
                        </View>
                      )}
                    </If>
                  }
                >
                  <View class="flex-1 items-center justify-center">
                    <Text class="text-[12px] text-zinc-400 dark:text-zinc-500">正在加载详情…</Text>
                  </View>
                </If>
              </View>
            </If>
          </ResizablePanel>
        </ResizablePanelGroup>
      </If>
    </View>
  );
}
