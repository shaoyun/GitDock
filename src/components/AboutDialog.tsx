import { appInfo, Image, Text, View } from "nsh";
import { Button, Dialog } from "nsh/base";
import { CloseIcon } from "./Icons";
import appIcon from "../../assets/icon.png";
import type { WorkspaceStore } from "../store/workspaceStore";

export interface AboutDialogProps {
  store: WorkspaceStore;
}

export function AboutDialog(props: AboutDialogProps) {
  const info = appInfo();
  const version = `v${info.version ?? "0.0.0"}`;
  const close = () => props.store.aboutDialogOpen.set(false);

  return (
    <Dialog
      testID="about-dialog"
      open={props.store.aboutDialogOpen()}
      animation="fade"
      accessibilityLabel="关于 GitDock"
      onOpenChange={(e) => {
        if (!e.open) close();
      }}
      backdropClass="bg-black/40"
      class="flex-1 items-center justify-center p-6"
    >
      <View class="w-[320px] items-center rounded-2xl border border-zinc-200/90 bg-white relative px-6 pb-7 pt-8 font-sans shadow-2xl dark:border-zinc-800 dark:bg-[#16171B]">
        <Button
          testID="about-close-btn"
          accessibilityLabel="关闭"
          onPress={close}
          class="absolute right-2.5 top-2.5 size-7 items-center justify-center rounded-md hover:bg-zinc-200/80 active:bg-zinc-300/80 dark:hover:bg-zinc-800"
        >
          <CloseIcon size={14} />
        </Button>
        <Image
          testID="about-icon"
          src={appIcon}
          style={{ width: 96, height: 96, objectFit: "contain" }}
        />
        <Text class="mt-3 text-[17px] font-semibold text-zinc-900 dark:text-zinc-50">
          GitDock
        </Text>
        <Text
          testID="about-version"
          class="mt-1 text-[12px] font-medium text-zinc-500 dark:text-zinc-400"
        >
          {`版本 ${version}`}
        </Text>
      </View>
    </Dialog>
  );
}
