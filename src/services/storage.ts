import { Storage } from "nsh";
import type { ProjectConfig } from "../types";

const PROJECTS_KEY = "gitdock.projects.v1";
const LEGACY_PROJECTS_KEY = "projectlabs.projects.v1";
const SIDEBAR_WIDTH_KEY = "gitdock.sidebarWidth.v1";
const CHANGES_WIDTH_KEY = "gitdock.changesWidth.v1";
const CHANGES_VISIBLE_KEY = "gitdock.changesVisible.v1";
const CHANGES_VIEW_MODE_KEY = "gitdock.changesViewMode.v1";
const COMMIT_DETAIL_HEIGHT_KEY = "gitdock.commitDetailHeight.v2";

export type ChangesViewMode = "tree" | "flat";

export const DEFAULT_SIDEBAR_WIDTH = 270;
export const MIN_SIDEBAR_WIDTH = 220;
export const MAX_SIDEBAR_WIDTH = 400;

export const DEFAULT_CHANGES_WIDTH = 380;
export const MIN_CHANGES_WIDTH = 300;
export const MAX_CHANGES_WIDTH = 560;

export const DEFAULT_COMMIT_DETAIL_HEIGHT = 340;
export const MIN_COMMIT_DETAIL_HEIGHT = 160;
export const MAX_COMMIT_DETAIL_HEIGHT = 620;

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_SIDEBAR_WIDTH;
  return Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, Math.round(width)));
}

export function clampChangesWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_CHANGES_WIDTH;
  return Math.min(MAX_CHANGES_WIDTH, Math.max(MIN_CHANGES_WIDTH, Math.round(width)));
}

export function clampCommitDetailHeight(height: number): number {
  if (!Number.isFinite(height)) return DEFAULT_COMMIT_DETAIL_HEIGHT;
  return Math.min(
    MAX_COMMIT_DETAIL_HEIGHT,
    Math.max(MIN_COMMIT_DETAIL_HEIGHT, Math.round(height)),
  );
}

export async function loadProjects(): Promise<ProjectConfig[]> {
  try {
    const raw =
      (await Storage.getItem(PROJECTS_KEY)) ||
      (await Storage.getItem(LEGACY_PROJECTS_KEY));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ProjectConfig =>
        Boolean(item) &&
        typeof item.id === "string" &&
        typeof item.name === "string" &&
        typeof item.path === "string" &&
        typeof item.collapsed === "boolean",
    );
  } catch {
    return [];
  }
}

export async function saveProjects(projects: ProjectConfig[]): Promise<void> {
  try {
    await Storage.setItem(PROJECTS_KEY, JSON.stringify(projects));
  } catch (err) {
    console.warn("保存项目列表失败:", err);
  }
}

export async function loadSidebarWidth(): Promise<number> {
  try {
    const raw = await Storage.getItem(SIDEBAR_WIDTH_KEY);
    if (!raw) return DEFAULT_SIDEBAR_WIDTH;
    return clampSidebarWidth(Number(raw));
  } catch {
    return DEFAULT_SIDEBAR_WIDTH;
  }
}

export async function saveSidebarWidth(width: number): Promise<void> {
  try {
    await Storage.setItem(SIDEBAR_WIDTH_KEY, String(clampSidebarWidth(width)));
  } catch (err) {
    console.warn("保存侧边栏宽度失败:", err);
  }
}

export async function loadChangesWidth(): Promise<number> {
  try {
    const raw = await Storage.getItem(CHANGES_WIDTH_KEY);
    if (!raw) return DEFAULT_CHANGES_WIDTH;
    return clampChangesWidth(Number(raw));
  } catch {
    return DEFAULT_CHANGES_WIDTH;
  }
}

export async function saveChangesWidth(width: number): Promise<void> {
  try {
    await Storage.setItem(CHANGES_WIDTH_KEY, String(clampChangesWidth(width)));
  } catch (err) {
    console.warn("保存变更栏宽度失败:", err);
  }
}

export async function loadChangesVisible(): Promise<boolean> {
  try {
    const raw = await Storage.getItem(CHANGES_VISIBLE_KEY);
    return raw !== "0";
  } catch {
    return true;
  }
}

export async function saveChangesVisible(visible: boolean): Promise<void> {
  try {
    await Storage.setItem(CHANGES_VISIBLE_KEY, visible ? "1" : "0");
  } catch (err) {
    console.warn("保存变更栏显示状态失败:", err);
  }
}

export async function loadChangesViewMode(): Promise<ChangesViewMode> {
  try {
    const raw = await Storage.getItem(CHANGES_VIEW_MODE_KEY);
    return raw === "flat" ? "flat" : "tree";
  } catch {
    return "tree";
  }
}

export async function saveChangesViewMode(mode: ChangesViewMode): Promise<void> {
  try {
    await Storage.setItem(CHANGES_VIEW_MODE_KEY, mode);
  } catch (err) {
    console.warn("保存变更视图模式失败:", err);
  }
}

export async function loadCommitDetailHeight(): Promise<number> {
  try {
    const raw = await Storage.getItem(COMMIT_DETAIL_HEIGHT_KEY);
    if (!raw) return DEFAULT_COMMIT_DETAIL_HEIGHT;
    return clampCommitDetailHeight(Number(raw));
  } catch {
    return DEFAULT_COMMIT_DETAIL_HEIGHT;
  }
}

export async function saveCommitDetailHeight(height: number): Promise<void> {
  try {
    await Storage.setItem(
      COMMIT_DETAIL_HEIGHT_KEY,
      String(clampCommitDetailHeight(height)),
    );
  } catch (err) {
    console.warn("保存提交详情高度失败:", err);
  }
}
