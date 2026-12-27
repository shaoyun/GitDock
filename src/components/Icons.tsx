import { Canvas, colorScheme, type CanvasRenderingContext2D } from "nsh";

export interface VectorIconProps {
  size?: number;
  testID?: string;
  /** 覆盖默认描边色，用于主按钮上的浅色图标 */
  color?: string;
}

function defaultIconStroke(color?: string): string {
  if (color) return color;
  return colorScheme() === "dark" ? "#A1A1AA" : "#52525B";
}

function drawRoundedRect(
  cx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  cx.beginPath();
  cx.moveTo(x + radius, y);
  cx.lineTo(x + w - radius, y);
  cx.arcTo(x + w, y, x + w, y + radius, radius);
  cx.lineTo(x + w, y + h - radius);
  cx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  cx.lineTo(x + radius, y + h);
  cx.arcTo(x, y + h, x, y + h - radius, radius);
  cx.lineTo(x, y + radius);
  cx.arcTo(x, y, x + radius, y, radius);
  cx.closePath();
}

function drawFolderTabBack(
  cx: CanvasRenderingContext2D,
  x: number,
  yTop: number,
  earEndX: number,
  stepX: number,
  tabY: number,
  rightX: number,
  bottomY: number,
  r: number,
  color: string,
): void {
  cx.fillStyle = color;
  cx.beginPath();
  cx.moveTo(x, yTop + r);
  cx.arcTo(x, yTop, x + r, yTop, r);
  cx.lineTo(earEndX, yTop);
  cx.arcTo(earEndX + r * 0.6, yTop, stepX, tabY, r * 0.7);
  cx.lineTo(stepX, tabY);
  cx.lineTo(rightX - r, tabY);
  cx.arcTo(rightX, tabY, rightX, tabY + r, r);
  cx.lineTo(rightX, bottomY);
  cx.lineTo(x, bottomY);
  cx.closePath();
  cx.fill();
}

/**
 * 原生 Canvas 矢量绘制展开状态文件夹图标，保证 macOS Retina 首帧锐利渲染。
 */
export function FolderOpenIcon(props: VectorIconProps) {
  const size = () => props.size ?? 16;

  return (
    <Canvas
      testID={props.testID}
      style={{ width: size(), height: size() }}
      class="shrink-0"
      draw={(cx, { width, height }) => {
        cx.scale(width / 16, height / 16);

        // 1. 文件夹后盖与折耳 (#2563EB)
        drawFolderTabBack(cx, 1.75, 2.5, 6.1, 7.95, 3.75, 13.75, 6.5, 1.4, "#2563EB");

        // 2. 内部文件纸页 (#DBEAFE)
        drawRoundedRect(cx, 2.75, 4.9, 10, 2.2, 0.6);
        cx.fillStyle = "#DBEAFE";
        cx.fill();

        // 3. 微微前倾的打开前盖 (#60A5FA)
        cx.fillStyle = "#60A5FA";
        cx.beginPath();
        cx.moveTo(1.35, 7.55);
        cx.arcTo(1.22, 6.15, 2.52, 6.15, 1.35);
        cx.lineTo(13.75, 6.15);
        cx.arcTo(15.05, 6.15, 14.91, 7.6, 1.35);
        cx.lineTo(13.85, 12.18);
        cx.arcTo(13.69, 13.42, 12.31, 13.42, 1.4);
        cx.lineTo(3.48, 13.42);
        cx.arcTo(2.06, 13.42, 1.93, 12.13, 1.4);
        cx.closePath();
        cx.fill();

        // 4. 前盖顶部高光线 (#EFF6FF, opacity 0.9)
        cx.globalAlpha = 0.9;
        cx.strokeStyle = "#EFF6FF";
        cx.lineWidth = 0.75;
        cx.lineCap = "round";
        cx.beginPath();
        cx.moveTo(2.52, 6.15);
        cx.lineTo(13.75, 6.15);
        cx.stroke();
        cx.globalAlpha = 1;
      }}
    />
  );
}

/**
 * 原生 Canvas 矢量绘制收起状态文件夹图标，保证 macOS Retina 首帧锐利渲染。
 */
export function FolderClosedIcon(props: VectorIconProps) {
  const size = () => props.size ?? 16;

  return (
    <Canvas
      testID={props.testID}
      style={{ width: size(), height: size() }}
      class="shrink-0"
      draw={(cx, { width, height }) => {
        cx.scale(width / 16, height / 16);

        // 1. 后盖与折耳 (#3B82F6)
        drawFolderTabBack(cx, 1.75, 2.75, 6.1, 7.95, 4, 14.25, 6.5, 1.4, "#3B82F6");

        // 2. 前盖主体 (#60A5FA)
        drawRoundedRect(cx, 1.75, 5, 12.5, 8.25, 1.75);
        cx.fillStyle = "#60A5FA";
        cx.fill();

        // 3. 顶部高光弧线 (#93C5FD, opacity 0.75)
        cx.globalAlpha = 0.75;
        cx.strokeStyle = "#93C5FD";
        cx.lineWidth = 0.75;
        cx.beginPath();
        cx.moveTo(1.75, 6.5);
        cx.arcTo(1.75, 5, 3.25, 5, 1.5);
        cx.lineTo(12.75, 5);
        cx.arcTo(14.25, 5, 14.25, 6.5, 1.5);
        cx.stroke();
        cx.globalAlpha = 1;
      }}
    />
  );
}

/**
 * 原生 Canvas 矢量绘制单仓库分支图标，保证 macOS Retina 首帧锐利渲染。
 */
export function RepoIcon(props: VectorIconProps) {
  const size = () => props.size ?? 16;

  return (
    <Canvas
      testID={props.testID}
      style={{ width: size(), height: size() }}
      class="shrink-0"
      draw={(cx, { width, height }) => {
        cx.scale(width / 16, height / 16);

        // 1. 圆角蓝底卡片 (#3B82F6)
        drawRoundedRect(cx, 1.75, 2.25, 12.5, 11.5, 2.75);
        cx.fillStyle = "#3B82F6";
        cx.fill();

        // 2. 白色 Git 主干线与分叉曲线
        cx.strokeStyle = "#FFFFFF";
        cx.lineWidth = 1.35;
        cx.lineCap = "round";

        cx.beginPath();
        cx.moveTo(5.75, 5);
        cx.lineTo(5.75, 11);
        cx.stroke();

        cx.beginPath();
        cx.moveTo(5.75, 9.25);
        cx.bezierCurveTo(5.75, 7.5, 10.25, 8.25, 10.25, 6.25);
        cx.stroke();

        // 3. 三个白色提交节点
        cx.fillStyle = "#FFFFFF";
        const dots: Array<[number, number]> = [
          [5.75, 5],
          [5.75, 11],
          [10.25, 5.75],
        ];
        for (const [dx, dy] of dots) {
          cx.beginPath();
          cx.arc(dx, dy, 1.25, 0, Math.PI * 2);
          cx.fill();
        }
      }}
    />
  );
}

/**
 * 原生 Canvas 矢量绘制 Git 分支图标（替换副标题圆点），清晰表达当前所处分支或游离 HEAD。
 */
export function GitBranchIcon(props: {
  size?: number;
  testID?: string;
  tone?: () => "default" | "selected" | "detached";
}) {
  const size = () => props.size ?? 12;

  return (
    <Canvas
      testID={props.testID}
      style={{ width: size(), height: size() }}
      class="shrink-0"
      draw={(cx, { width, height }) => {
        cx.scale(width / 16, height / 16);

        const dark = colorScheme() === "dark";
        const tone = props.tone?.() ?? "default";
        const strokeColor =
          tone === "detached"
            ? dark
              ? "#FBBF24"
              : "#D97706"
            : tone === "selected"
              ? dark
                ? "#93C5FD"
                : "#2563EB"
              : dark
                ? "#A1A1AA"
                : "#71717A";

        cx.strokeStyle = strokeColor;
        cx.lineWidth = 1.5;
        cx.lineCap = "round";
        cx.lineJoin = "round";

        // 三个分支端点圆环
        const circles: Array<[number, number]> = [
          [4.75, 3.75],
          [4.75, 12.25],
          [11.25, 4.75],
        ];
        for (const [cxPos, cyPos] of circles) {
          cx.beginPath();
          cx.arc(cxPos, cyPos, 1.75, 0, Math.PI * 2);
          cx.stroke();
        }

        // 左侧主干线
        cx.beginPath();
        cx.moveTo(4.75, 5.5);
        cx.lineTo(4.75, 10.5);
        cx.stroke();

        // 分叉合入弧线
        cx.beginPath();
        cx.moveTo(11.25, 6.5);
        cx.bezierCurveTo(11.25, 9.2, 4.75, 8.2, 4.75, 10.5);
        cx.stroke();
      }}
    />
  );
}

/**
 * 原生 Canvas 矢量绘制分组折叠/展开箭头图标，大小适中且在浅/深色下都清晰易辨。
 */
export function ChevronIcon(props: {
  collapsed: () => boolean;
  size?: number;
  testID?: string;
}) {
  const size = () => props.size ?? 14;

  return (
    <Canvas
      testID={props.testID}
      style={{ width: size(), height: size() }}
      class="shrink-0"
      draw={(cx, { width, height }) => {
        cx.scale(width / 16, height / 16);

        const dark = colorScheme() === "dark";
        cx.strokeStyle = dark ? "#A1A1AA" : "#52525B";
        cx.lineWidth = 1.8;
        cx.lineCap = "round";
        cx.lineJoin = "round";

        cx.beginPath();
        if (props.collapsed()) {
          cx.moveTo(6, 4.25);
          cx.lineTo(10, 8);
          cx.lineTo(6, 11.75);
        } else {
          cx.moveTo(4.25, 6);
          cx.lineTo(8, 10);
          cx.lineTo(11.75, 6);
        }
        cx.stroke();
      }}
    />
  );
}

/**
 * 原生 Canvas 矢量绘制右侧边栏图标（外框 + 右侧栏分隔），用于打开右侧「变更与提交」栏。
 */
export function SidebarRightIcon(props: VectorIconProps) {
  const size = () => props.size ?? 16;

  return (
    <Canvas
      testID={props.testID}
      style={{ width: size(), height: size() }}
      class="shrink-0"
      draw={(cx, { width, height }) => {
        cx.scale(width / 16, height / 16);

        const dark = colorScheme() === "dark";
        const stroke = dark ? "#A1A1AA" : "#52525B";
        cx.strokeStyle = stroke;
        cx.fillStyle = stroke;
        cx.lineWidth = 1.4;
        cx.lineCap = "round";
        cx.lineJoin = "round";

        drawRoundedRect(cx, 2, 2.75, 12, 10.5, 2);
        cx.stroke();

        // 右侧栏分隔线
        cx.beginPath();
        cx.moveTo(9.75, 2.75);
        cx.lineTo(9.75, 13.25);
        cx.stroke();

        // 右侧栏填充块
        cx.globalAlpha = 0.35;
        cx.fillRect(10.2, 3.4, 3.2, 9.2);
        cx.globalAlpha = 1;
      }}
    />
  );
}

/**
 * 原生 Canvas 矢量绘制关闭（×）图标。
 */
export function CloseIcon(props: VectorIconProps) {
  const size = () => props.size ?? 14;

  return (
    <Canvas
      testID={props.testID}
      style={{ width: size(), height: size() }}
      class="shrink-0"
      draw={(cx, { width, height }) => {
        cx.scale(width / 16, height / 16);

        cx.strokeStyle = defaultIconStroke(props.color);
        cx.lineWidth = 1.7;
        cx.lineCap = "round";

        cx.beginPath();
        cx.moveTo(4, 4);
        cx.lineTo(12, 12);
        cx.moveTo(12, 4);
        cx.lineTo(4, 12);
        cx.stroke();
      }}
    />
  );
}

/**
 * 原生 Canvas 矢量绘制 Git 标签图标，避免系统 emoji 基线偏高导致徽标文字垂直不居中。
 */
export function TagIcon(props: VectorIconProps) {
  const size = () => props.size ?? 10;

  return (
    <Canvas
      testID={props.testID}
      style={{ width: size(), height: size() }}
      class="shrink-0"
      draw={(cx, { width, height }) => {
        cx.scale(width / 16, height / 16);

        const dark = colorScheme() === "dark";
        const stroke = dark ? "#6EE7B7" : "#047857";
        cx.strokeStyle = stroke;
        cx.fillStyle = stroke;
        cx.lineWidth = 1.6;
        cx.lineCap = "round";
        cx.lineJoin = "round";

        // 简化标签外轮廓（左上孔洞 + 右下尖角）
        cx.beginPath();
        cx.moveTo(2.5, 2.5);
        cx.lineTo(7.4, 2.5);
        cx.lineTo(13.5, 8.6);
        cx.lineTo(8.6, 13.5);
        cx.lineTo(2.5, 7.4);
        cx.closePath();
        cx.stroke();

        // 标签孔洞圆点
        cx.beginPath();
        cx.arc(5.5, 5.5, 1.05, 0, Math.PI * 2);
        cx.fill();
      }}
    />
  );
}

function StrokeIcon(props: VectorIconProps & { draw: (cx: CanvasRenderingContext2D) => void }) {
  const size = () => props.size ?? 14;

  return (
    <Canvas
      testID={props.testID}
      style={{ width: size(), height: size() }}
      class="shrink-0"
      draw={(cx, { width, height }) => {
        cx.scale(width / 16, height / 16);
        cx.strokeStyle = defaultIconStroke(props.color);
        cx.fillStyle = defaultIconStroke(props.color);
        cx.lineWidth = 1.6;
        cx.lineCap = "round";
        cx.lineJoin = "round";
        props.draw(cx);
      }}
    />
  );
}

/** 刷新：圆弧箭头，语义明确，适合工具栏仅图标展示。 */
export function RefreshIcon(props: VectorIconProps) {
  return (
    <StrokeIcon
      {...props}
      draw={(cx) => {
        cx.beginPath();
        cx.arc(8, 8.2, 4.4, -0.9, Math.PI * 1.15);
        cx.stroke();
        cx.beginPath();
        cx.moveTo(11.6, 3.4);
        cx.lineTo(12.5, 6.5);
        cx.lineTo(9.4, 5.7);
        cx.stroke();
      }}
    />
  );
}

/** 拉取：向下箭头落入托盘。 */
export function PullIcon(props: VectorIconProps) {
  return (
    <StrokeIcon
      {...props}
      draw={(cx) => {
        cx.beginPath();
        cx.moveTo(8, 2.8);
        cx.lineTo(8, 9.4);
        cx.stroke();
        cx.beginPath();
        cx.moveTo(5.2, 7.1);
        cx.lineTo(8, 10.1);
        cx.lineTo(10.8, 7.1);
        cx.stroke();
        cx.beginPath();
        cx.moveTo(3.4, 12.4);
        cx.lineTo(12.6, 12.4);
        cx.stroke();
      }}
    />
  );
}

/** 推送：向上箭头离开托盘。 */
export function PushIcon(props: VectorIconProps) {
  return (
    <StrokeIcon
      {...props}
      draw={(cx) => {
        cx.beginPath();
        cx.moveTo(8, 10.2);
        cx.lineTo(8, 3.4);
        cx.stroke();
        cx.beginPath();
        cx.moveTo(5.2, 6.2);
        cx.lineTo(8, 3.2);
        cx.lineTo(10.8, 6.2);
        cx.stroke();
        cx.beginPath();
        cx.moveTo(3.4, 12.4);
        cx.lineTo(12.6, 12.4);
        cx.stroke();
      }}
    />
  );
}

/** 提交：对勾，表示确认写入提交。 */
export function CommitIcon(props: VectorIconProps) {
  return (
    <StrokeIcon
      {...props}
      draw={(cx) => {
        cx.beginPath();
        cx.moveTo(3.4, 8.3);
        cx.lineTo(6.6, 11.4);
        cx.lineTo(12.6, 4.6);
        cx.stroke();
      }}
    />
  );
}

/** 提交并推送：对勾后接向上箭头。 */
export function CommitPushIcon(props: VectorIconProps) {
  return (
    <StrokeIcon
      {...props}
      draw={(cx) => {
        cx.beginPath();
        cx.moveTo(2.6, 8.6);
        cx.lineTo(5.1, 11.1);
        cx.lineTo(9.2, 6.2);
        cx.stroke();
        cx.beginPath();
        cx.moveTo(11.4, 11.2);
        cx.lineTo(11.4, 4.4);
        cx.stroke();
        cx.beginPath();
        cx.moveTo(9.4, 6.3);
        cx.lineTo(11.4, 4.1);
        cx.lineTo(13.4, 6.3);
        cx.stroke();
      }}
    />
  );
}

/** 目录树视图。 */
export function TreeViewIcon(props: VectorIconProps) {
  return (
    <StrokeIcon
      {...props}
      draw={(cx) => {
        cx.beginPath();
        cx.moveTo(4.2, 3.4);
        cx.lineTo(4.2, 12.6);
        cx.stroke();
        cx.beginPath();
        cx.moveTo(4.2, 5.2);
        cx.lineTo(8.2, 5.2);
        cx.moveTo(4.2, 8.2);
        cx.lineTo(8.2, 8.2);
        cx.moveTo(4.2, 11.2);
        cx.lineTo(8.2, 11.2);
        cx.stroke();
        drawRoundedRect(cx, 8.4, 3.8, 4.4, 2.6, 0.6);
        cx.stroke();
        drawRoundedRect(cx, 8.4, 6.8, 4.4, 2.6, 0.6);
        cx.stroke();
        drawRoundedRect(cx, 8.4, 9.8, 4.4, 2.6, 0.6);
        cx.stroke();
      }}
    />
  );
}

/** 平铺列表视图。 */
export function ListViewIcon(props: VectorIconProps) {
  return (
    <StrokeIcon
      {...props}
      draw={(cx) => {
        const rows = [4.4, 8, 11.6];
        for (const y of rows) {
          cx.beginPath();
          cx.arc(4.2, y, 0.85, 0, Math.PI * 2);
          cx.fill();
          cx.beginPath();
          cx.moveTo(6.6, y);
          cx.lineTo(12.6, y);
          cx.stroke();
        }
      }}
    />
  );
}

/** 暂存：加号。 */
export function PlusIcon(props: VectorIconProps) {
  return (
    <StrokeIcon
      {...props}
      draw={(cx) => {
        cx.beginPath();
        cx.moveTo(8, 3.6);
        cx.lineTo(8, 12.4);
        cx.moveTo(3.6, 8);
        cx.lineTo(12.4, 8);
        cx.stroke();
      }}
    />
  );
}

/** 取消暂存：减号。 */
export function MinusIcon(props: VectorIconProps) {
  return (
    <StrokeIcon
      {...props}
      draw={(cx) => {
        cx.beginPath();
        cx.moveTo(3.6, 8);
        cx.lineTo(12.4, 8);
        cx.stroke();
      }}
    />
  );
}

/** 放弃修改：回退箭头。 */
export function UndoIcon(props: VectorIconProps) {
  return (
    <StrokeIcon
      {...props}
      draw={(cx) => {
        cx.beginPath();
        cx.moveTo(5.2, 6.2);
        cx.lineTo(3.2, 8.2);
        cx.lineTo(5.2, 10.2);
        cx.stroke();
        cx.beginPath();
        cx.moveTo(3.4, 8.2);
        cx.lineTo(9.2, 8.2);
        cx.arcTo(12.6, 8.2, 12.6, 11.4, 3.2);
        cx.stroke();
      }}
    />
  );
}

/** 删除未跟踪文件。 */
export function TrashIcon(props: VectorIconProps) {
  return (
    <StrokeIcon
      {...props}
      draw={(cx) => {
        cx.beginPath();
        cx.moveTo(3.6, 5.2);
        cx.lineTo(12.4, 5.2);
        cx.stroke();
        cx.beginPath();
        cx.moveTo(6.2, 5.2);
        cx.lineTo(6.2, 3.6);
        cx.lineTo(9.8, 3.6);
        cx.lineTo(9.8, 5.2);
        cx.stroke();
        cx.beginPath();
        cx.moveTo(5, 5.2);
        cx.lineTo(5.6, 12.6);
        cx.lineTo(10.4, 12.6);
        cx.lineTo(11, 5.2);
        cx.stroke();
      }}
    />
  );
}
