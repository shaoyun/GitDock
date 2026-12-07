import os from "os";
import path from "path";
import process from "process";

/**
 * 展开以 ~ 开头的用户主目录路径，并规范化末尾斜杠。
 */
export function expandHomePath(inputPath: string): string {
  const trimmed = inputPath.trim();
  if (!trimmed) return "";

  let expanded = trimmed;
  if (trimmed === "~" || trimmed.startsWith("~/")) {
    try {
      const home = os.homedir();
      expanded = trimmed === "~" ? home : path.join(home, trimmed.slice(2));
    } catch {
      expanded = trimmed;
    }
  }

  if (expanded.length > 1 && expanded.endsWith("/")) {
    return expanded.replace(/\/+$/, "") || "/";
  }
  return expanded;
}

/**
 * 弹出原生 macOS 文件夹选择对话框，用户取消时返回 null。
 */
export async function pickLocalFolder(): Promise<string | null> {
  const script = 'POSIX path of (choose folder with prompt "选择包含 Git 仓库的项目文件夹")';
  const res = await process.run("/usr/bin/osascript", ["-e", script], { timeoutMs: 120_000 });

  if (res.code !== 0) {
    const errText = res.stderr || "";
    if (errText.includes("-128") || errText.includes("User canceled")) {
      return null;
    }
    throw new Error(errText.trim() || "无法打开系统文件夹选择器");
  }

  const chosen = res.stdout.trim();
  if (!chosen) return null;
  if (chosen.length > 1 && chosen.endsWith("/")) {
    return chosen.replace(/\/+$/, "") || "/";
  }
  return chosen;
}

/**
 * 在 macOS 访达（Finder）中打开指定目录。
 */
export async function revealInFinder(targetPath: string): Promise<void> {
  await process.run("/usr/bin/open", [targetPath], { timeoutMs: 5000 });
}
