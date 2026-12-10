import { Canvas, colorScheme, effect, Image, Scroll, signal, Text, View } from "nsh";
import { Button, Dialog } from "nsh/base";
import { formatByteSize, formatByteSizeDelta } from "../services/gitRepoService";
import type { RepoDetailStore } from "../store/repoDetailStore";
import type { DiffImageSide } from "../types";

export interface DiffPreviewDialogProps {
  detailStore: RepoDetailStore;
}

interface ImageDims {
  width: number;
  height: number;
}

function CheckerboardBackdrop() {
  return (
    <Canvas
      class="absolute inset-0"
      draw={(cx, { width, height }) => {
        const dark = colorScheme() === "dark";
        const lightCell = dark ? "#1E1F24" : "#F4F4F5";
        const darkCell = dark ? "#27282E" : "#E4E4E7";
        const cellSize = 10;

        cx.fillStyle = lightCell;
        cx.fillRect(0, 0, width, height);

        cx.fillStyle = darkCell;
        const cols = Math.ceil(width / cellSize);
        const rows = Math.ceil(height / cellSize);
        for (let r = 0; r < rows; r++) {
          for (let c = r % 2; c < cols; c += 2) {
            cx.fillRect(c * cellSize, r * cellSize, cellSize, cellSize);
          }
        }
      }}
    />
  );
}

function ImagePreviewCard(props: {
  side: () => DiffImageSide;
  badgeText: string;
  badgeTone: "before" | "after";
  imageTestID: string;
  errorTestID: string;
  dims: () => ImageDims | null;
  decodeError: () => string | null;
  onImageLoad: (dims: ImageDims) => void;
  onImageError: (message: string) => void;
}) {
  const errorMessage = () =>
    props.side().error ??
    props.decodeError() ??
    (!props.side().url ? "无法加载该图片" : null);

  return (
    <View class="min-w-0 min-h-0 flex-1 gap-2">
      {/* 卡片顶部元信息条：变更侧徽标 + 像素尺寸 + 文件体积 */}
      <View class="flex-row items-center justify-between gap-2 px-0.5">
        <View
          class="rounded-full px-2 py-0.5"
          classList={{
            "bg-rose-500/12 dark:bg-rose-500/20": props.badgeTone === "before",
            "bg-emerald-500/12 dark:bg-emerald-500/20": props.badgeTone === "after",
          }}
        >
          <Text
            class="text-[11px] font-semibold"
            classList={{
              "text-rose-700 dark:text-rose-300": props.badgeTone === "before",
              "text-emerald-700 dark:text-emerald-300": props.badgeTone === "after",
            }}
          >
            {props.badgeText}
          </Text>
        </View>

        <View class="flex-row items-center gap-2">
          <If when={props.dims()}>
            {(d) => (
              <Text class="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                {`${d().width} × ${d().height} px`}
              </Text>
            )}
          </If>
          <If when={props.side().byteSize !== null}>
            <Text class="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
              {formatByteSize(props.side().byteSize!)}
            </Text>
          </If>
        </View>
      </View>

      {/* 图片画布区：带棋盘格透明底纹 */}
      <View class="relative min-h-0 flex-1 overflow-hidden rounded-xl border border-zinc-200/90 dark:border-zinc-800">
        <CheckerboardBackdrop />
        <If
          when={errorMessage()}
          else={
            <View class="min-h-0 flex-1 p-3">
              <Image
                testID={props.imageTestID}
                src={props.side().url!}
                style={{ width: "100%", height: "100%", objectFit: "scale-down" }}
                onLoad={({ size }) => {
                  props.onImageLoad({ width: size.width, height: size.height });
                }}
                onError={() => {
                  props.onImageError("图片无法解码（可能文件已损坏或为 Git LFS 指针）");
                }}
              />
            </View>
          }
        >
          {(msg) => (
            <View
              testID={props.errorTestID}
              class="min-h-0 flex-1 items-center justify-center p-4"
            >
              <View class="max-w-[300px] rounded-lg border border-zinc-200/90 bg-white/92 px-3.5 py-2.5 dark:border-zinc-700 dark:bg-zinc-900/92">
                <Text class="text-center text-[12px] text-zinc-600 dark:text-zinc-300">
                  {msg()}
                </Text>
              </View>
            </View>
          )}
        </If>
      </View>
    </View>
  );
}

export function DiffPreviewDialog(props: DiffPreviewDialogProps) {
  const viewTab = signal<"image" | "text">("image");
  const compareMode = signal<"side-by-side" | "toggle">("side-by-side");
  const toggleSide = signal<"before" | "after">("after");
  const beforeDims = signal<ImageDims | null>(null);
  const afterDims = signal<ImageDims | null>(null);
  const beforeDecodeError = signal<string | null>(null);
  const afterDecodeError = signal<string | null>(null);

  effect(() => {
    // 每次切换文件或重新加载完成时重置图片预览交互态
    props.detailStore.diffPreview();
    viewTab.set("image");
    compareMode.set("side-by-side");
    toggleSide.set("after");
    beforeDims.set(null);
    afterDims.set(null);
    beforeDecodeError.set(null);
    afterDecodeError.set(null);
  });

  const preview = () => props.detailStore.diffPreview();
  const imagePreview = () => preview()?.image ?? null;
  const hasBothSides = () =>
    Boolean(imagePreview()?.before && imagePreview()?.after);
  const showImageView = () =>
    preview()?.kind === "image" &&
    Boolean(imagePreview()) &&
    viewTab() === "image";

  const lines = () => {
    const content = preview()?.content ?? "";
    return content ? content.split(/\r?\n/) : [];
  };

  const summaryDeltaText = () => {
    const img = imagePreview();
    if (!img?.before || !img?.after) return null;
    const parts: string[] = [];
    const bDims = beforeDims();
    const aDims = afterDims();
    if (bDims && aDims) {
      parts.push(
        `尺寸 ${bDims.width}×${bDims.height} → ${aDims.width}×${aDims.height} px`,
      );
    }
    const sizeDelta = formatByteSizeDelta(img.before.byteSize, img.after.byteSize);
    if (sizeDelta) {
      parts.push(`体积变化 ${sizeDelta}`);
    }
    return parts.length > 0 ? parts.join("  ·  ") : null;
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
      <View class="h-[560px] w-[820px] max-h-full max-w-full rounded-2xl border border-zinc-200/90 bg-white font-sans shadow-2xl dark:border-zinc-800 dark:bg-[#16171B]">
        <View class="flex-row items-center justify-between gap-3 border-b border-zinc-200/90 px-4 py-3 dark:border-zinc-800/90">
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

          <View class="shrink-0 flex-row items-center gap-2">
            {/* SVG 文本矢量图支持在图片预览与文本 Diff 间切换 */}
            <If
              when={
                preview()?.kind === "image" &&
                !preview()?.loading &&
                Boolean(imagePreview()?.textDiff)
              }
            >
              <View class="flex-row items-center rounded-lg border border-zinc-200/90 bg-zinc-100/80 p-0.5 dark:border-zinc-700/80 dark:bg-zinc-900">
                <Button
                  testID="diff-tab-image"
                  onPress={() => viewTab.set("image")}
                  class="rounded-md px-2.5 py-1"
                  classList={{
                    "bg-white shadow-xs dark:bg-zinc-800": viewTab() === "image",
                  }}
                >
                  <Text
                    class="text-[11px] font-medium"
                    classList={{
                      "text-zinc-900 dark:text-zinc-50": viewTab() === "image",
                      "text-zinc-500 dark:text-zinc-400": viewTab() !== "image",
                    }}
                  >
                    图片预览
                  </Text>
                </Button>
                <Button
                  testID="diff-tab-text"
                  onPress={() => viewTab.set("text")}
                  class="rounded-md px-2.5 py-1"
                  classList={{
                    "bg-white shadow-xs dark:bg-zinc-800": viewTab() === "text",
                  }}
                >
                  <Text
                    class="text-[11px] font-medium"
                    classList={{
                      "text-zinc-900 dark:text-zinc-50": viewTab() === "text",
                      "text-zinc-500 dark:text-zinc-400": viewTab() !== "text",
                    }}
                  >
                    文本 Diff
                  </Text>
                </Button>
              </View>
            </If>

            {/* 双图变更时支持切换「并排对比 / 切换对比」 */}
            <If when={!preview()?.loading && showImageView() && hasBothSides()}>
              <View class="flex-row items-center rounded-lg border border-zinc-200/90 bg-zinc-100/80 p-0.5 dark:border-zinc-700/80 dark:bg-zinc-900">
                <Button
                  testID="diff-compare-mode-side"
                  onPress={() => compareMode.set("side-by-side")}
                  class="rounded-md px-2.5 py-1"
                  classList={{
                    "bg-white shadow-xs dark:bg-zinc-800": compareMode() === "side-by-side",
                  }}
                >
                  <Text
                    class="text-[11px] font-medium"
                    classList={{
                      "text-zinc-900 dark:text-zinc-50": compareMode() === "side-by-side",
                      "text-zinc-500 dark:text-zinc-400": compareMode() !== "side-by-side",
                    }}
                  >
                    并排对比
                  </Text>
                </Button>
                <Button
                  testID="diff-compare-mode-toggle"
                  onPress={() => compareMode.set("toggle")}
                  class="rounded-md px-2.5 py-1"
                  classList={{
                    "bg-white shadow-xs dark:bg-zinc-800": compareMode() === "toggle",
                  }}
                >
                  <Text
                    class="text-[11px] font-medium"
                    classList={{
                      "text-zinc-900 dark:text-zinc-50": compareMode() === "toggle",
                      "text-zinc-500 dark:text-zinc-400": compareMode() !== "toggle",
                    }}
                  >
                    切换对比
                  </Text>
                </Button>
              </View>
            </If>

            <Button
              testID="close-diff-dialog-btn"
              onPress={() => props.detailStore.closeFileDiff()}
              class="rounded-md border border-zinc-200 px-2.5 py-1 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              <Text class="text-[12px] text-zinc-600 dark:text-zinc-300">关闭</Text>
            </Button>
          </View>
        </View>

        <If
          when={preview()?.loading}
          else={
            <If
              when={showImageView()}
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
              <View testID="diff-image-preview" class="min-h-0 flex-1 gap-3 p-4">
                <If
                  when={hasBothSides()}
                  else={
                    <If
                      when={imagePreview()?.after}
                      else={
                        <If
                          when={imagePreview()?.before}
                          else={
                            <View class="flex-1 items-center justify-center">
                              <Text class="text-[12px] text-zinc-400 dark:text-zinc-500">
                                无法读取该图片内容
                              </Text>
                            </View>
                          }
                        >
                          {(beforeSide) => (
                            <ImagePreviewCard
                              side={beforeSide}
                              badgeText="已删除"
                              badgeTone="before"
                              imageTestID="diff-image-before"
                              errorTestID="diff-image-before-error"
                              dims={beforeDims}
                              decodeError={beforeDecodeError}
                              onImageLoad={(d) => beforeDims.set(d)}
                              onImageError={(m) => beforeDecodeError.set(m)}
                            />
                          )}
                        </If>
                      }
                    >
                      {(afterSide) => (
                        <ImagePreviewCard
                          side={afterSide}
                          badgeText="新增"
                          badgeTone="after"
                          imageTestID="diff-image-after"
                          errorTestID="diff-image-after-error"
                          dims={afterDims}
                          decodeError={afterDecodeError}
                          onImageLoad={(d) => afterDims.set(d)}
                          onImageError={(m) => afterDecodeError.set(m)}
                        />
                      )}
                    </If>
                  }
                >
                  <If
                    when={compareMode() === "side-by-side"}
                    else={
                      <View class="min-h-0 flex-1 gap-2.5">
                        <View class="flex-row items-center justify-between gap-2">
                          <View class="flex-row items-center rounded-lg border border-zinc-200/90 bg-zinc-100/80 p-0.5 dark:border-zinc-700/80 dark:bg-zinc-900">
                            <Button
                              testID="diff-image-toggle-before"
                              onPress={() => toggleSide.set("before")}
                              class="rounded-md px-3 py-1"
                              classList={{
                                "bg-white shadow-xs dark:bg-zinc-800": toggleSide() === "before",
                              }}
                            >
                              <Text
                                class="text-[11px] font-medium"
                                classList={{
                                  "text-rose-700 dark:text-rose-300": toggleSide() === "before",
                                  "text-zinc-500 dark:text-zinc-400": toggleSide() !== "before",
                                }}
                              >
                                变更前
                              </Text>
                            </Button>
                            <Button
                              testID="diff-image-toggle-after"
                              onPress={() => toggleSide.set("after")}
                              class="rounded-md px-3 py-1"
                              classList={{
                                "bg-white shadow-xs dark:bg-zinc-800": toggleSide() === "after",
                              }}
                            >
                              <Text
                                class="text-[11px] font-medium"
                                classList={{
                                  "text-emerald-700 dark:text-emerald-300": toggleSide() === "after",
                                  "text-zinc-500 dark:text-zinc-400": toggleSide() !== "after",
                                }}
                              >
                                变更后
                              </Text>
                            </Button>
                          </View>

                          <If when={summaryDeltaText()}>
                            {(delta) => (
                              <Text class="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                                {delta()}
                              </Text>
                            )}
                          </If>
                        </View>

                        <If
                          when={toggleSide() === "before"}
                          else={
                            <ImagePreviewCard
                              side={() => imagePreview()!.after!}
                              badgeText="变更后"
                              badgeTone="after"
                              imageTestID="diff-image-after"
                              errorTestID="diff-image-after-error"
                              dims={afterDims}
                              decodeError={afterDecodeError}
                              onImageLoad={(d) => afterDims.set(d)}
                              onImageError={(m) => afterDecodeError.set(m)}
                            />
                          }
                        >
                          <ImagePreviewCard
                            side={() => imagePreview()!.before!}
                            badgeText="变更前"
                            badgeTone="before"
                            imageTestID="diff-image-before"
                            errorTestID="diff-image-before-error"
                            dims={beforeDims}
                            decodeError={beforeDecodeError}
                            onImageLoad={(d) => beforeDims.set(d)}
                            onImageError={(m) => beforeDecodeError.set(m)}
                          />
                        </If>
                      </View>
                    }
                  >
                    <View class="min-h-0 flex-1 gap-2.5">
                      <View class="min-h-0 flex-1 flex-row gap-3">
                        <ImagePreviewCard
                          side={() => imagePreview()!.before!}
                          badgeText="变更前"
                          badgeTone="before"
                          imageTestID="diff-image-before"
                          errorTestID="diff-image-before-error"
                          dims={beforeDims}
                          decodeError={beforeDecodeError}
                          onImageLoad={(d) => beforeDims.set(d)}
                          onImageError={(m) => beforeDecodeError.set(m)}
                        />
                        <ImagePreviewCard
                          side={() => imagePreview()!.after!}
                          badgeText="变更后"
                          badgeTone="after"
                          imageTestID="diff-image-after"
                          errorTestID="diff-image-after-error"
                          dims={afterDims}
                          decodeError={afterDecodeError}
                          onImageLoad={(d) => afterDims.set(d)}
                          onImageError={(m) => afterDecodeError.set(m)}
                        />
                      </View>

                      <If when={summaryDeltaText()}>
                        {(delta) => (
                          <View class="items-center justify-center rounded-lg bg-zinc-50 py-1.5 dark:bg-zinc-900/70">
                            <Text class="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                              {delta()}
                            </Text>
                          </View>
                        )}
                      </If>
                    </View>
                  </If>
                </If>
              </View>
            </If>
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
