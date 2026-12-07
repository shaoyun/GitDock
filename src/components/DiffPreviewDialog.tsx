import { Scroll, Text, View } from "nsh";
import { Button, Dialog } from "nsh/base";
import type { RepoDetailStore } from "../store/repoDetailStore";

export interface DiffPreviewDialogProps {
  detailStore: RepoDetailStore;
}

export function DiffPreviewDialog(props: DiffPreviewDialogProps) {
  const preview = () => props.detailStore.diffPreview();
  const lines = () => {
    const content = preview()?.content ?? "";
    return content ? content.split(/\r?\n/) : [];
  };

  return (
    <Dialog
      testID="diff-preview-dialog"
      open={Boolean(preview())}
      animation="fade"
      accessibilityLabel="文件变更 Diff 预览"
      onOpenChange={(e) => {
        if (!e.open) {
          props.detailStore.closeFileDiff();
        }
      }}
      backdropClass="bg-black/45"
      class="flex-1 items-center justify-center p-8"
    >
      <View class="h-[540px] w-[760px] rounded-2xl border border-zinc-200/90 bg-white font-sans shadow-2xl dark:border-zinc-800 dark:bg-[#16171B]">
        <View class="flex-row items-center justify-between border-b border-zinc-200/90 px-4 py-3 dark:border-zinc-800/90">
          <View class="min-w-0 flex-1 gap-0.5">
            <Text
              style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
              class="text-[13px] font-semibold text-zinc-900 dark:text-zinc-50"
            >
              {preview()?.filePath ?? ""}
            </Text>
            <Text class="text-[11px] text-zinc-500 dark:text-zinc-400">
              {preview()?.sectionLabel ?? ""}
            </Text>
          </View>
          <Button
            testID="close-diff-dialog-btn"
            onPress={() => props.detailStore.closeFileDiff()}
            class="rounded-md border border-zinc-200 px-2.5 py-1 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            <Text class="text-[12px] text-zinc-600 dark:text-zinc-300">关闭</Text>
          </Button>
        </View>

        <If
          when={preview()?.loading}
          else={
            <Scroll testID="diff-scroll" class="min-h-0 flex-1" contentClass="p-3 pr-4">
              <Each of={lines()} key="index">
                {(line) => {
                  const text = line();
                  const isAdd = text.startsWith("+") && !text.startsWith("+++");
                  const isDel = text.startsWith("-") && !text.startsWith("---");
                  const isHunk = text.startsWith("@@");
                  const isHeader =
                    text.startsWith("diff ") ||
                    text.startsWith("index ") ||
                    text.startsWith("--- ") ||
                    text.startsWith("+++ ");
                  return (
                    <View
                      class="px-2 py-0.5"
                      classList={{
                        "bg-emerald-500/10 dark:bg-emerald-500/15": isAdd,
                        "bg-rose-500/10 dark:bg-rose-500/15": isDel,
                        "bg-blue-500/10 dark:bg-blue-500/15": isHunk,
                      }}
                    >
                      <Text
                        class="font-mono text-[11px]"
                        classList={{
                          "text-emerald-700 dark:text-emerald-300": isAdd,
                          "text-rose-700 dark:text-rose-300": isDel,
                          "text-blue-600 dark:text-blue-400": isHunk,
                          "font-semibold text-zinc-500 dark:text-zinc-400": isHeader,
                          "text-zinc-800 dark:text-zinc-200":
                            !isAdd && !isDel && !isHunk && !isHeader,
                        }}
                      >
                        {text || " "}
                      </Text>
                    </View>
                  );
                }}
              </Each>
            </Scroll>
          }
        >
          <View class="flex-1 items-center justify-center">
            <Text class="text-[12px] text-zinc-400 dark:text-zinc-500">正在加载对比…</Text>
          </View>
        </If>
      </View>
    </Dialog>
  );
}
