import type { GitFileChange } from "../types";

export interface ChangeDirNode {
  /** 完整目录路径，用作稳定 key（例如 "src/features/guidance"） */
  fullPath: string;
  /** 紧凑合并后的显示名称（例如 "src/features/guidance" 或 "[module]"） */
  displayName: string;
  dirs: ChangeDirNode[];
  files: GitFileChange[];
  fileCount: number;
  totalAdded: number;
  totalDeleted: number;
  allFilePaths: string[];
}

export interface ChangeTreeRoot {
  dirs: ChangeDirNode[];
  files: GitFileChange[];
}

interface MutableDirNode {
  segment: string;
  fullPath: string;
  children: Map<string, MutableDirNode>;
  files: GitFileChange[];
}

function createMutableNode(segment: string, fullPath: string): MutableDirNode {
  return {
    segment,
    fullPath,
    children: new Map(),
    files: [],
  };
}

function finalizeNode(node: MutableDirNode): ChangeDirNode {
  let dirs = Array.from(node.children.values()).map(finalizeNode);
  let files = [...node.files];
  let displayName = node.segment;
  let fullPath = node.fullPath;

  // 单链目录压缩（Compact Folders）：当前目录无直接文件且仅有唯一子目录时合并显示
  while (files.length === 0 && dirs.length === 1) {
    const onlyChild = dirs[0];
    displayName = `${displayName}/${onlyChild.displayName}`;
    fullPath = onlyChild.fullPath;
    dirs = onlyChild.dirs;
    files = onlyChild.files;
  }

  dirs.sort((a, b) =>
    a.displayName.localeCompare(b.displayName, undefined, { sensitivity: "base" }),
  );
  files.sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: "base" }));

  let fileCount = files.length;
  let totalAdded = 0;
  let totalDeleted = 0;
  const allFilePaths: string[] = [];

  for (const dir of dirs) {
    fileCount += dir.fileCount;
    totalAdded += dir.totalAdded;
    totalDeleted += dir.totalDeleted;
    allFilePaths.push(...dir.allFilePaths);
  }

  for (const file of files) {
    totalAdded += file.added ?? 0;
    totalDeleted += file.deleted ?? 0;
    allFilePaths.push(file.path);
  }

  return {
    fullPath,
    displayName,
    dirs,
    files,
    fileCount,
    totalAdded,
    totalDeleted,
    allFilePaths,
  };
}

/**
 * 将平铺的变更文件列表构造成支持单链压缩（Compact Folders）的目录树。
 */
export function buildCompactChangeTree(items: GitFileChange[]): ChangeTreeRoot {
  const rootChildren = new Map<string, MutableDirNode>();
  const rootFiles: GitFileChange[] = [];

  for (const item of items) {
    const segments = item.path.split("/").filter(Boolean);
    if (segments.length <= 1) {
      rootFiles.push(item);
      continue;
    }

    let currentMap = rootChildren;
    let currentFullPath = "";
    let targetNode: MutableDirNode | null = null;

    for (let i = 0; i < segments.length - 1; i++) {
      const seg = segments[i];
      currentFullPath = currentFullPath ? `${currentFullPath}/${seg}` : seg;
      let existing = currentMap.get(seg);
      if (!existing) {
        existing = createMutableNode(seg, currentFullPath);
        currentMap.set(seg, existing);
      }
      targetNode = existing;
      currentMap = existing.children;
    }

    if (targetNode) {
      targetNode.files.push(item);
    } else {
      rootFiles.push(item);
    }
  }

  const dirs = Array.from(rootChildren.values()).map(finalizeNode);
  dirs.sort((a, b) =>
    a.displayName.localeCompare(b.displayName, undefined, { sensitivity: "base" }),
  );
  rootFiles.sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: "base" }));

  return { dirs, files: rootFiles };
}
