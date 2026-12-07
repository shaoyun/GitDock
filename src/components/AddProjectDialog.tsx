import path from "path";
import { effect, signal, Text, View } from "nsh";
import { Button, Dialog, Input } from "nsh/base";
import { pickLocalFolder } from "../services/macosBridge";
import type { WorkspaceStore } from "../store/workspaceStore";

export interface AddProjectDialogProps {
  store: WorkspaceStore;
}

export function AddProjectDialog(props: AddProjectDialogProps) {
  const folderPath = signal("");
  const projectName = signal("");
  const errorMsg = signal<string | null>(null);
  const submitting = signal(false);
  const picking = signal(false);

  // 每次打开弹窗时清空上次输入和错误
  effect(() => {
    if (props.store.addDialogOpen()) {
      folderPath.set("");
      projectName.set("");
      errorMsg.set(null);
      submitting.set(false);
      picking.set(false);
    }
  });

  const close = () => {
    if (submitting()) return;
    props.store.addDialogOpen.set(false);
  };

  const handleBrowse = async () => {
    if (picking() || submitting()) return;
    picking.set(true);
    errorMsg.set(null);
    try {
      const picked = await pickLocalFolder();
      if (picked) {
        folderPath.set(picked);
        if (!projectName().trim()) {
          projectName.set(path.basename(picked) || "");
        }
      }
    } catch (err) {
      errorMsg.set(err instanceof Error ? err.message : "打开文件夹选择器失败");
    } finally {
      picking.set(false);
    }
  };

  const handleConfirm = async () => {
    if (submitting()) return;
    submitting.set(true);
    errorMsg.set(null);
    try {
      const result = await props.store.addProject(folderPath(), projectName());
      if (result.ok) {
        props.store.addDialogOpen.set(false);
      } else {
        errorMsg.set(result.error ?? "添加项目失败");
      }
    } finally {
      submitting.set(false);
    }
  };

  return (
    <Dialog
      testID="add-project-dialog"
      open={props.store.addDialogOpen()}
      animation="fade"
      accessibilityLabel="添加项目文件夹"
      accessibilityDescription="选择包含若干 Git 仓库的本地目录"
      onOpenChange={(e) => {
        if (!e.open) {
          props.store.addDialogOpen.set(false);
        }
      }}
      backdropClass="bg-black/40"
      class="flex-1 items-center justify-center p-6"
    >
      <View class="w-[460px] rounded-2xl border border-zinc-200/90 bg-white p-5 font-sans shadow-2xl dark:border-zinc-800 dark:bg-[#16171B]">
        <View class="gap-1">
          <Text class="text-[15px] font-semibold text-zinc-900 dark:text-zinc-50">
            添加项目文件夹
          </Text>
          <Text class="text-[12px] text-zinc-500 dark:text-zinc-400">
            选择本地 Git 仓库目录，或包含多个 Git 仓库的项目文件夹，应用会自动识别仓库与分支。
          </Text>
        </View>

        <View class="mt-4 gap-3.5">
          {/* 本地路径输入与浏览 */}
          <View class="gap-1.5">
            <Text class="text-[12px] font-medium text-zinc-700 dark:text-zinc-300">
              文件夹路径
            </Text>
            <View class="flex-row items-center gap-2">
              <Input
                testID="project-path-input"
                autoFocus
                value={folderPath()}
                onChange={({ value }) => {
                  folderPath.set(value);
                  if (errorMsg()) errorMsg.set(null);
                }}
                onSubmit={() => {
                  void handleConfirm();
                }}
                placeholder="/Users/name/works/my-project 或 ~/works/my-project"
                class="min-w-0 flex-1 rounded-lg border border-zinc-200/90 bg-[#F8F9FB] px-3 py-2 text-[12px] text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-700/80 dark:bg-[#111216] dark:text-zinc-100 dark:placeholder:text-zinc-500"
              />
              <Button
                testID="browse-folder-btn"
                disabled={picking() || submitting()}
                onPress={() => {
                  void handleBrowse();
                }}
                class="rounded-lg border border-zinc-300 bg-white px-3 py-2 hover:bg-zinc-50 active:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700"
              >
                <Text class="text-[12px] font-medium text-zinc-700 dark:text-zinc-200">
                  {picking() ? "打开中…" : "浏览…"}
                </Text>
              </Button>
            </View>
          </View>

          {/* 可选项目名称 */}
          <View class="gap-1.5">
            <Text class="text-[12px] font-medium text-zinc-700 dark:text-zinc-300">
              项目名称（可选）
            </Text>
            <Input
              testID="project-name-input"
              value={projectName()}
              onChange={({ value }) => projectName.set(value)}
              onSubmit={() => {
                void handleConfirm();
              }}
              placeholder="留空则默认使用文件夹名称"
              class="rounded-lg border border-zinc-200/90 bg-[#F8F9FB] px-3 py-2 text-[12px] text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-700/80 dark:bg-[#111216] dark:text-zinc-100 dark:placeholder:text-zinc-500"
            />
          </View>

          {/* 错误提示 */}
          <If when={errorMsg()}>
            {(err) => (
              <View class="rounded-lg border border-red-200 bg-red-50 px-3 py-2 dark:border-red-900/60 dark:bg-red-950/50">
                <Text class="text-[12px] text-red-600 dark:text-red-400">{err()}</Text>
              </View>
            )}
          </If>
        </View>

        {/* 操作按钮 */}
        <View class="mt-5 flex-row items-center justify-end gap-2">
          <Button
            testID="cancel-add-project-btn"
            disabled={submitting()}
            onPress={close}
            class="rounded-lg border border-zinc-200 px-3.5 py-1.5 hover:bg-zinc-100 active:bg-zinc-200 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            <Text class="text-[12px] font-medium text-zinc-700 dark:text-zinc-300">取消</Text>
          </Button>
          <Button
            testID="confirm-add-project-btn"
            disabled={submitting()}
            onPress={() => {
              void handleConfirm();
            }}
            class="rounded-lg bg-blue-600 px-4 py-1.5 hover:bg-blue-500 active:bg-blue-700 disabled:opacity-50"
          >
            <Text class="text-[12px] font-medium text-white">
              {submitting() ? "扫描中…" : "添加项目"}
            </Text>
          </Button>
        </View>
      </View>
    </Dialog>
  );
}
