import { effect, signal, Text, View } from "nsh";
import { Button, Dialog, Input } from "nsh/base";
import { loadLatestTagForCommit, suggestNextTagName } from "../services/gitRepoService";
import type { RepoDetailStore } from "../store/repoDetailStore";

export interface CommitActionDialogProps {
  detailStore: RepoDetailStore;
}

export function CommitActionDialog(props: CommitActionDialogProps) {
  const nameInput = signal("");
  const tagMessage = signal("");
  const checkoutBranch = signal(true);
  const pushTagToRemote = signal(false);
  const lastTag = signal<string | null>(null);
  const errorMsg = signal<string | null>(null);
  const submitting = signal(false);

  let lookupGen = 0;
  let userEditedName = false;

  effect(() => {
    const target = props.detailStore.commitActionDialogTarget();
    lookupGen += 1;
    const gen = lookupGen;

    if (!target) {
      lastTag.set(null);
      userEditedName = false;
      return;
    }

    nameInput.set("");
    tagMessage.set("");
    checkoutBranch.set(true);
    pushTagToRemote.set(false);
    lastTag.set(null);
    errorMsg.set(null);
    submitting.set(false);
    userEditedName = false;

    if (target.kind === "new-tag") {
      void loadLatestTagForCommit(target.repoPath, target.commit.hash)
        .then((found) => {
          if (gen !== lookupGen) return;
          lastTag.set(found);
          if (found && !userEditedName && !nameInput()) {
            const suggested = suggestNextTagName(found);
            if (suggested) {
              nameInput.set(suggested);
            }
          }
        })
        .catch(() => {
          // 忽略最近标签查询失败，不影响手动输入创建标签
        });
    }
  });

  const target = () => props.detailStore.commitActionDialogTarget();
  const isNewBranch = () => target()?.kind === "new-branch";

  const close = () => {
    if (submitting()) return;
    props.detailStore.closeCommitActionDialog();
  };

  const handleConfirm = async () => {
    const current = target();
    if (!current || submitting()) return;

    const trimmed = nameInput().trim();
    if (!trimmed) {
      errorMsg.set(current.kind === "new-branch" ? "请输入分支名称" : "请输入标签名称");
      return;
    }

    submitting.set(true);
    errorMsg.set(null);
    try {
      if (current.kind === "new-branch") {
        await props.detailStore.createBranchFromCommit(current, trimmed, checkoutBranch());
      } else {
        await props.detailStore.createTagFromCommit(current, trimmed, tagMessage(), {
          pushToRemote: pushTagToRemote(),
        });
      }
      props.detailStore.closeCommitActionDialog();
    } catch (err) {
      errorMsg.set(
        err instanceof Error
          ? err.message
          : current.kind === "new-branch"
            ? "创建分支失败"
            : "创建标签失败",
      );
    } finally {
      submitting.set(false);
    }
  };

  return (
    <Dialog
      testID="commit-action-dialog"
      open={Boolean(target())}
      animation="fade"
      accessibilityLabel={isNewBranch() ? "从此提交新建分支" : "新建标签"}
      onOpenChange={(e) => {
        if (!e.open && !submitting()) {
          props.detailStore.closeCommitActionDialog();
        }
      }}
      backdropClass="bg-black/45"
      class="flex-1 items-center justify-center p-6"
    >
      <View class="w-[440px] rounded-2xl border border-zinc-200/90 bg-white p-5 font-sans shadow-2xl dark:border-zinc-800 dark:bg-[#16171B]">
        <View class="gap-1">
          <Text class="text-[15px] font-semibold text-zinc-900 dark:text-zinc-50">
            {isNewBranch() ? "从此提交新建分支" : "新建标签"}
          </Text>
          <Text class="text-[12px] text-zinc-500 dark:text-zinc-400">
            {target()?.repoName ? `仓库：${target()?.repoName}` : ""}
          </Text>
        </View>

        {/* 基点提交卡片 */}
        <If when={target()}>
          {(t) => (
            <View class="mt-3 flex-row items-center gap-2 rounded-lg border border-zinc-200/80 bg-[#F8F9FB] px-3 py-2 dark:border-zinc-800 dark:bg-[#111216]">
              <Text class="shrink-0 rounded bg-zinc-200/80 px-1.5 py-0.5 font-mono text-[11px] font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                {t().commit.shortHash}
              </Text>
              <Text
                style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                class="min-w-0 flex-1 text-[12px] text-zinc-700 dark:text-zinc-200"
              >
                {t().commit.subject || "(无提交标题)"}
              </Text>
            </View>
          )}
        </If>

        <View class="mt-3.5 gap-3">
          {/* 名称输入框 */}
          <View class="gap-1.5">
            <Text class="text-[12px] font-medium text-zinc-700 dark:text-zinc-300">
              {isNewBranch() ? "分支名称" : "标签名称"}
            </Text>
            <Input
              testID="commit-action-name-input"
              autoFocus
              value={nameInput()}
              onChange={({ value }) => {
                userEditedName = true;
                nameInput.set(value);
                if (errorMsg()) errorMsg.set(null);
              }}
              onSubmit={() => {
                void handleConfirm();
              }}
              placeholder={isNewBranch() ? "例如 feat/new-feature" : "例如 v1.0.0"}
              class="rounded-lg border border-zinc-200/90 bg-[#F8F9FB] px-3 py-2 text-[12px] text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-700/80 dark:bg-[#111216] dark:text-zinc-100 dark:placeholder:text-zinc-500"
            />
            <If when={!isNewBranch() && lastTag()}>
              {(tag) => (
                <View testID="commit-last-tag-hint" class="flex-row items-center gap-1 pt-0.5">
                  <Text class="shrink-0 text-[11px] text-zinc-500 dark:text-zinc-400">
                    最近标签：
                  </Text>
                  <Text
                    testID="commit-last-tag-value"
                    style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                    class="min-w-0 flex-1 font-mono text-[11px] text-zinc-600 dark:text-zinc-300"
                  >
                    {tag()}
                  </Text>
                </View>
              )}
            </If>
          </View>

          <If
            when={isNewBranch()}
            else={
              <View class="gap-3">
                <Button
                  testID="commit-tag-push-toggle"
                  disabled={submitting()}
                  onPress={() => pushTagToRemote.update((v) => !v)}
                  class="flex-row items-center gap-2 rounded-lg px-1 py-1 hover:bg-zinc-100/70 dark:hover:bg-zinc-800/60"
                >
                  <View
                    class="size-4 items-center justify-center rounded border"
                    classList={{
                      "border-blue-600 bg-blue-600": pushTagToRemote(),
                      "border-zinc-300 bg-white dark:border-zinc-600 dark:bg-zinc-900": !pushTagToRemote(),
                    }}
                  >
                    <If when={pushTagToRemote()}>
                      <Text class="text-[10px] font-bold text-white">✓</Text>
                    </If>
                  </View>
                  <Text class="text-[12px] text-zinc-700 dark:text-zinc-200">
                    创建后推送标签到远程
                  </Text>
                </Button>

                <View class="gap-1.5">
                  <Text class="text-[12px] font-medium text-zinc-700 dark:text-zinc-300">
                    标签说明（可选）
                  </Text>
                  <Input
                    testID="commit-tag-message-input"
                    multiline
                    value={tagMessage()}
                    onChange={({ value }) => tagMessage.set(value)}
                    placeholder="留空创建轻量标签，填写则创建附注标签"
                    class="h-16 rounded-lg border border-zinc-200/90 bg-[#F8F9FB] p-2.5 text-[12px] text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-700/80 dark:bg-[#111216] dark:text-zinc-100 dark:placeholder:text-zinc-500"
                  />
                </View>
              </View>
            }
          >
            <Button
              testID="commit-branch-checkout-toggle"
              disabled={submitting()}
              onPress={() => checkoutBranch.update((v) => !v)}
              class="flex-row items-center gap-2 rounded-lg px-1 py-1 hover:bg-zinc-100/70 dark:hover:bg-zinc-800/60"
            >
              <View
                class="size-4 items-center justify-center rounded border"
                classList={{
                  "border-blue-600 bg-blue-600": checkoutBranch(),
                  "border-zinc-300 bg-white dark:border-zinc-600 dark:bg-zinc-900": !checkoutBranch(),
                }}
              >
                <If when={checkoutBranch()}>
                  <Text class="text-[10px] font-bold text-white">✓</Text>
                </If>
              </View>
              <Text class="text-[12px] text-zinc-700 dark:text-zinc-200">
                创建后立即切换到该分支
              </Text>
            </Button>
          </If>

          {/* 错误提示 */}
          <If when={errorMsg()}>
            {(err) => (
              <View
                testID="commit-action-error"
                class="rounded-lg border border-red-200 bg-red-50 px-3 py-2 dark:border-red-900/60 dark:bg-red-950/50"
              >
                <Text class="text-[12px] text-red-600 dark:text-red-400">{err()}</Text>
              </View>
            )}
          </If>
        </View>

        <View class="mt-5 flex-row items-center justify-end gap-2">
          <Button
            testID="commit-action-cancel-btn"
            disabled={submitting()}
            onPress={close}
            class="rounded-lg border border-zinc-200 px-3.5 py-1.5 hover:bg-zinc-100 active:bg-zinc-200 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            <Text class="text-[12px] font-medium text-zinc-700 dark:text-zinc-300">取消</Text>
          </Button>
          <Button
            testID="commit-action-confirm-btn"
            disabled={submitting()}
            onPress={() => {
              void handleConfirm();
            }}
            class="rounded-lg bg-blue-600 px-4 py-1.5 hover:bg-blue-500 active:bg-blue-700 disabled:opacity-50"
          >
            <Text class="text-[12px] font-medium text-white">
              {submitting()
                ? "处理中…"
                : isNewBranch()
                  ? "创建分支"
                  : pushTagToRemote()
                    ? "创建并推送"
                    : "创建标签"}
            </Text>
          </Button>
        </View>
      </View>
    </Dialog>
  );
}
