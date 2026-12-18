import { cleanup, mount, View } from "nsh";
import { ResizablePanel, ResizablePanelGroup, Scrollbar } from "nsh/base";
import { isAvailable, Menu, Window } from "nsh/desktop";
import "./assets/fonts/GoogleSans-Regular.ttf";
import "./assets/fonts/GoogleSans-Medium.ttf";
import "./assets/fonts/GoogleSans-SemiBold.ttf";
import "./assets/fonts/GoogleSans-Bold.ttf";
import { AboutDialog } from "./src/components/AboutDialog";
import { AddProjectDialog } from "./src/components/AddProjectDialog";
import { BranchManagerDialog } from "./src/components/BranchManagerDialog";
import { CommitActionDialog } from "./src/components/CommitActionDialog";
import { DiffPreviewDialog } from "./src/components/DiffPreviewDialog";
import { GitChangesPane } from "./src/components/GitChangesPane";
import { GitHistoryPane } from "./src/components/GitHistoryPane";
import { Sidebar } from "./src/components/Sidebar";
import { createRepoMonitor } from "./src/services/repoMonitor";
import {
  MAX_CHANGES_WIDTH,
  MAX_SIDEBAR_WIDTH,
  MIN_CHANGES_WIDTH,
  MIN_SIDEBAR_WIDTH,
} from "./src/services/storage";
import { createRepoDetailStore } from "./src/store/repoDetailStore";
import { createWorkspaceStore } from "./src/store/workspaceStore";

function WorkspaceShell() {
  const store = createWorkspaceStore();
  const detailStore = createRepoDetailStore(store);
  const repoMonitor = createRepoMonitor(store, detailStore);
  cleanup(() => repoMonitor.dispose());
  void store.init();
  void detailStore.initLayout();

  if (isAvailable) {
    Menu.setApplicationMenu([
      {
        label: "GitDock",
        submenu: [
          { label: "关于 GitDock", onSelect: () => store.aboutDialogOpen.set(true) },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "showAll" },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      {
        label: "文件",
        submenu: [
          {
            label: "添加项目文件夹…",
            shortcut: "mod+o",
            onSelect: () => store.addDialogOpen.set(true),
          },
          {
            label: "刷新所有仓库",
            shortcut: "mod+r",
            onSelect: () => {
              void store.refreshAll();
              void detailStore.refreshCurrentRepo();
            },
          },
          {
            label: "刷新当前仓库视图",
            shortcut: "mod+shift+r",
            onSelect: () => {
              void detailStore.refreshCurrentRepo();
            },
          },
          { type: "separator" },
          { role: "close" },
        ],
      },
      {
        label: "编辑",
        submenu: [
          { role: "undo" },
          { role: "redo" },
          { type: "separator" },
          { role: "cut" },
          { role: "copy" },
          { role: "paste" },
          { role: "selectAll" },
        ],
      },
      {
        label: "窗口",
        submenu: [
          { role: "minimize" },
          { role: "zoom" },
          { type: "separator" },
          { role: "toggleFullScreen" },
        ],
      },
    ]);
  }

  return (
    <View class="flex-1 bg-white font-sans dark:bg-[#0D0E11]">
      <ResizablePanelGroup
        axis="horizontal"
        class="min-h-0 flex-1"
        handleClass="bg-zinc-200/90 dark:bg-zinc-800/90 group-hover:bg-blue-500/80 group-active:bg-blue-600"
        handleAccessibilityLabel="调整分栏宽度"
        onResize={({ sizes }) => {
          if (typeof sizes[0] === "number") {
            store.updateSidebarWidth(sizes[0]);
          }
          if (typeof sizes[2] === "number" && detailStore.changesPaneVisible()) {
            detailStore.updateChangesPaneWidth(sizes[2]);
          }
        }}
      >
        <ResizablePanel
          size={store.sidebarWidth()}
          minSize={MIN_SIDEBAR_WIDTH}
          maxSize={MAX_SIDEBAR_WIDTH}
          fixed
        >
          <Sidebar store={store} detailStore={detailStore} />
        </ResizablePanel>
        <ResizablePanel minSize={340}>
          <GitHistoryPane workspaceStore={store} detailStore={detailStore} />
        </ResizablePanel>
        <ResizablePanel
          size={detailStore.changesPaneWidth()}
          minSize={MIN_CHANGES_WIDTH}
          maxSize={MAX_CHANGES_WIDTH}
          fixed
          visible={detailStore.changesPaneVisible()}
        >
          <GitChangesPane workspaceStore={store} detailStore={detailStore} />
        </ResizablePanel>
      </ResizablePanelGroup>
      <AddProjectDialog store={store} />
      <AboutDialog store={store} />
      <DiffPreviewDialog detailStore={detailStore} />
      <BranchManagerDialog detailStore={detailStore} />
      <CommitActionDialog detailStore={detailStore} />
    </View>
  );
}

function App() {
  return (
    <Window
      id="main"
      title="GitDock"
      defaultSize={{ width: 1360, height: 800 }}
      minSize={{ width: 960, height: 540 }}
      titleBar={{ style: "hidden", height: 42 }}
    >
      <WorkspaceShell />
    </Window>
  );
}

Scrollbar.setTheme({
  mode: "always",
  minThumbLength: 36,
  vertical: {
    class: "absolute inset-y-0 right-0 w-3 items-end px-0.5 py-1",
    thumbClass:
      "w-1.5 rounded-full bg-zinc-400/55 hover:w-2 hover:bg-zinc-500/75 active:w-2 active:bg-zinc-600/85 dark:bg-zinc-500/50 dark:hover:bg-zinc-400/75 dark:active:bg-zinc-300/85",
  },
  horizontal: {
    class: "absolute inset-x-0 bottom-0 h-3 items-end px-1 py-0.5",
    thumbClass:
      "h-1.5 rounded-full bg-zinc-400/55 hover:h-2 hover:bg-zinc-500/75 active:h-2 active:bg-zinc-600/85 dark:bg-zinc-500/50 dark:hover:bg-zinc-400/75 dark:active:bg-zinc-300/85",
  },
});

mount(App);
