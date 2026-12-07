import type { GitCommitItem } from "../types";

export const GRAPH_COLORS = [
  "#2563EB", // 蓝
  "#10B981", // 翡翠绿
  "#8B5CF6", // 柔紫
  "#F59E0B", // 琥珀
  "#EC4899", // 玫瑰
  "#06B6D4", // 青蓝
  "#F97316", // 暖橙
  "#6366F1", // 靛蓝
] as const;

export interface GraphEdge {
  fromCol: number;
  toCol: number;
  color: string;
  kind: "pass" | "in" | "out";
}

export interface CommitGraphRow {
  commit: GitCommitItem;
  col: number;
  color: string;
  isHead: boolean;
  isMerge: boolean;
  edges: GraphEdge[];
  lanesCount: number;
}

export interface CommitGraphLayout {
  rows: CommitGraphRow[];
  maxCols: number;
}

interface ActiveLane {
  hash: string;
  color: string;
}

function findFirstEmptySlot(lanes: Array<ActiveLane | null>): number {
  const emptyIdx = lanes.findIndex((lane) => lane === null);
  return emptyIdx !== -1 ? emptyIdx : lanes.length;
}

function findLaneForHash(lanes: Array<ActiveLane | null>, hash: string): number {
  return lanes.findIndex((lane) => lane?.hash === hash);
}

/**
 * 为按拓扑顺序排列的提交列表计算彩色多泳道 Git Graph 布局。
 */
export function buildCommitGraphLayout(commits: GitCommitItem[]): CommitGraphLayout {
  if (commits.length === 0) {
    return { rows: [], maxCols: 1 };
  }

  const activeLanes: Array<ActiveLane | null> = [];
  let nextColorIdx = 0;

  const allocColor = (avoidColor?: string): string => {
    for (let step = 0; step < GRAPH_COLORS.length; step++) {
      const candidate = GRAPH_COLORS[nextColorIdx % GRAPH_COLORS.length];
      nextColorIdx += 1;
      if (candidate !== avoidColor) {
        return candidate;
      }
    }
    const fallback = GRAPH_COLORS[nextColorIdx % GRAPH_COLORS.length];
    nextColorIdx += 1;
    return fallback;
  };

  const rows: CommitGraphRow[] = [];
  let maxCols = 1;

  for (const commit of commits) {
    const edges: GraphEdge[] = [];

    // 1. 查找所有正在等待当前提交的活跃泳道
    const matchingCols: number[] = [];
    for (let i = 0; i < activeLanes.length; i++) {
      if (activeLanes[i]?.hash === commit.hash) {
        matchingCols.push(i);
      }
    }

    let col: number;
    let nodeColor: string;

    if (matchingCols.length > 0) {
      col = matchingCols[0];
      nodeColor = activeLanes[col]!.color;
      // 每一条等待当前提交的入线都连接到 (col, cy)
      for (const mCol of matchingCols) {
        const inColor = activeLanes[mCol]?.color ?? nodeColor;
        edges.push({
          fromCol: mCol,
          toCol: col,
          color: inColor,
          kind: "in",
        });
        if (mCol !== col) {
          activeLanes[mCol] = null;
        }
      }
    } else {
      // 新分支顶端：找最左空槽或追加新列
      col = findFirstEmptySlot(activeLanes);
      nodeColor = allocColor();
      activeLanes[col] = { hash: commit.hash, color: nodeColor };
    }

    // 2. 记录其他不涉及当前提交的活跃贯穿泳道
    for (let i = 0; i < activeLanes.length; i++) {
      const lane = activeLanes[i];
      if (!lane || i === col) continue;
      edges.push({
        fromCol: i,
        toCol: i,
        color: lane.color,
        kind: "pass",
      });
    }

    // 3. 根据当前提交的 parents 更新下半部分的泳道与出边
    const parents = commit.parents;
    if (parents.length === 0) {
      activeLanes[col] = null;
    } else {
      const firstParent = parents[0];
      const existingFirstCol = findLaneForHash(activeLanes, firstParent);

      if (existingFirstCol !== -1 && existingFirstCol !== col) {
        // 第一个父提交已经在另一条泳道上等待：合入过去并释放当前列
        const targetColor = activeLanes[existingFirstCol]?.color ?? nodeColor;
        edges.push({
          fromCol: col,
          toCol: existingFirstCol,
          color: nodeColor,
          kind: "out",
        });
        // 若目标列颜色存在，保留目标列原有颜色
        activeLanes[existingFirstCol] = { hash: firstParent, color: targetColor };
        activeLanes[col] = null;
      } else {
        activeLanes[col] = { hash: firstParent, color: nodeColor };
        edges.push({
          fromCol: col,
          toCol: col,
          color: nodeColor,
          kind: "out",
        });
      }

      // 处理合并提交的其余父提交（分叉出额外的分支线）
      for (let pIdx = 1; pIdx < parents.length; pIdx++) {
        const parentHash = parents[pIdx];
        const existingCol = findLaneForHash(activeLanes, parentHash);
        if (existingCol !== -1) {
          const targetColor = activeLanes[existingCol]?.color ?? allocColor(nodeColor);
          edges.push({
            fromCol: col,
            toCol: existingCol,
            color: targetColor,
            kind: "out",
          });
        } else {
          const branchCol = findFirstEmptySlot(activeLanes);
          const branchColor = allocColor(nodeColor);
          activeLanes[branchCol] = { hash: parentHash, color: branchColor };
          edges.push({
            fromCol: col,
            toCol: branchCol,
            color: branchColor,
            kind: "out",
          });
        }
      }
    }

    // 4. 清理末尾连续空槽并统计本行所需列数
    while (activeLanes.length > 0 && activeLanes[activeLanes.length - 1] === null) {
      activeLanes.pop();
    }

    let rowMaxCol = col + 1;
    for (const edge of edges) {
      if (edge.fromCol + 1 > rowMaxCol) rowMaxCol = edge.fromCol + 1;
      if (edge.toCol + 1 > rowMaxCol) rowMaxCol = edge.toCol + 1;
    }
    rowMaxCol = Math.max(rowMaxCol, activeLanes.length);
    if (rowMaxCol > maxCols) {
      maxCols = rowMaxCol;
    }

    rows.push({
      commit,
      col,
      color: nodeColor,
      isHead: commit.refs.some((r) => r.kind === "head"),
      isMerge: parents.length > 1,
      edges,
      lanesCount: rowMaxCol,
    });
  }

  return { rows, maxCols };
}
