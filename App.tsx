import { cleanup, mount, signal, View } from "nsh";
import { ResizablePanel, ResizablePanelGroup, Scrollbar } from "nsh/base";
import { Application, isAvailable, Menu, Window } from "nsh/desktop";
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
import { createRepoDetailStore, type RepoDetailStore } from "./src/store/repoDetailStore";
import { createWorkspaceStore, type WorkspaceStore } from "./src/store/workspaceStore";

function WorkspaceShell(props: { store: WorkspaceStore; detailStore: RepoDetailStore }) {
  const repoMonitor = createRepoMonitor(props.store, props.detailStore);
  cleanup(() => repoMonitor.dispose());

  return (
    <View class="flex-1 bg-white font-sans dark:bg-[#0D0E11]">
      <ResizablePanelGroup
        axis="horizontal"
        class="min-h-0 flex-1"
        handleClass="bg-zinc-200/90 dark:bg-zinc-800/90 group-hover:bg-blue-500/80 group-active:bg-blue-600"
        handleAccessibilityLabel="调整分栏宽度"
        onResize={({ sizes }) => {
          if (typeof sizes[0] === "number") {
            props.store.updateSidebarWidth(sizes[0]);
          }
          if (typeof sizes[2] === "number" && props.detailStore.changesPaneVisible()) {
            props.detailStore.updateChangesPaneWidth(sizes[2]);
          }
        }}
      >
        <ResizablePanel
          size={props.store.sidebarWidth()}
          minSize={MIN_SIDEBAR_WIDTH}
          maxSize={MAX_SIDEBAR_WIDTH}
          fixed
        >
          <Sidebar store={props.store} detailStore={props.detailStore} />
        </ResizablePanel>
        <ResizablePanel minSize={340}>
          <GitHistoryPane workspaceStore={props.store} detailStore={props.detailStore} />
        </ResizablePanel>
        <ResizablePanel
          size={props.detailStore.changesPaneWidth()}
          minSize={MIN_CHANGES_WIDTH}
          maxSize={MAX_CHANGES_WIDTH}
          fixed
          visible={props.detailStore.changesPaneVisible()}
        >
          <GitChangesPane workspaceStore={props.store} detailStore={props.detailStore} />
        </ResizablePanel>
      </ResizablePanelGroup>
      <AddProjectDialog store={props.store} />
      <AboutDialog store={props.store} />
      <DiffPreviewDialog detailStore={props.detailStore} />
      <BranchManagerDialog detailStore={props.detailStore} />
      <CommitActionDialog detailStore={props.detailStore} />
    </View>
  );
}

function App() {
  const store = createWorkspaceStore();
  const detailStore = createRepoDetailStore(store);
  void store.init();
  void detailStore.initLayout();

  const mainWindowOpen = signal(true);

  const showMainWindow = () => {
    if (!mainWindowOpen()) {
      mainWindowOpen.set(true);
    }
    const win = Window.get("main");
    if (win) {
      if (win.state()?.minimized) {
        win.restore();
      }
      win.focus();
    }
  };

  if (isAvailable) {
    cleanup(Application.on("reopen", showMainWindow));
    Menu.setApplicationMenu([
      {
        label: "GitDock",
        submenu: [
          {
            label: "关于 GitDock",
            onSelect: () => {
              showMainWindow();
              store.aboutDialogOpen.set(true);
            },
          },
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
            onSelect: () => {
              showMainWindow();
              store.addDialogOpen.set(true);
            },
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
          { type: "separator" },
          { label: "GitDock", onSelect: showMainWindow },
        ],
      },
    ]);
  }

  return (
    <Window
      id="main"
      title="GitDock"
      open={mainWindowOpen()}
      onOpenChange={({ open }) => mainWindowOpen.set(open)}
      defaultSize={{ width: 1360, height: 800 }}
      minSize={{ width: 960, height: 540 }}
      titleBar={{ style: "hidden", height: 42 }}
    >
      <WorkspaceShell store={store} detailStore={detailStore} />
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
