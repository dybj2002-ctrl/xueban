// 浮层坐标换算与定位（纯函数，可单测）
export interface Pt {
  x: number;
  y: number;
}
export interface Size {
  w: number;
  h: number;
}
export interface RectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export interface VpSize {
  w: number;
  h: number;
}

/** 子文档内部坐标 → 父级视口坐标（fixed 浮层用） */
export function innerToViewport(iframeRect: { left: number; top: number }, scale: number, p: Pt): Pt {
  return { x: iframeRect.left + p.x * scale, y: iframeRect.top + p.y * scale };
}
/** 子文档内部坐标 → overlay-layer 局部坐标（doc-stage 内绝对定位的上标用） */
export function innerToOverlay(
  iframeRect: { left: number; top: number },
  stageRect: { left: number; top: number },
  scale: number,
  p: Pt,
): Pt {
  return {
    x: iframeRect.left - stageRect.left + p.x * scale,
    y: iframeRect.top - stageRect.top + p.y * scale,
  };
}

export function clamp(v: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, v));
}

/** 工具条：选区上方优先，贴顶自动翻转到下方，水平居中并夹取视口 */
export function placeAboveOrBelow(
  anchor: RectLike,
  size: Size,
  vp: VpSize,
  gap = 8,
): { left: number; top: number; placement: 'above' | 'below' } {
  let placement: 'above' | 'below' = 'above';
  let top = anchor.top - size.h - gap;
  if (top < 8) {
    placement = 'below';
    top = anchor.bottom + gap;
    if (top + size.h > vp.h - 8) top = Math.max(8, vp.h - size.h - 8);
  }
  const center = anchor.left + (anchor.right - anchor.left) / 2;
  const left = clamp(center - size.w / 2, 8, Math.max(8, vp.w - size.w - 8));
  return { left, top, placement };
}

/** 追问气泡：选区右侧优先，右侧放不下翻到左侧，仍放不下贴右边界并与选区顶部对齐 */
export function placeBeside(
  anchor: RectLike,
  size: Size,
  vp: VpSize,
  gap = 12,
): { left: number; top: number; side: 'right' | 'left' } {
  let side: 'right' | 'left' = 'right';
  let left = anchor.right + gap;
  if (left + size.w > vp.w - 8) {
    side = 'left';
    left = anchor.left - gap - size.w;
    if (left < 8) {
      left = Math.max(8, vp.w - size.w - 8);
    }
  }
  const top = clamp(anchor.top, 8, Math.max(8, vp.h - size.h - 8));
  return { left, top, side };
}

export interface MarkerItem {
  id: string;
  form: string;
  number: number;
  range: Range;
}
export interface MarkerLayout {
  id: string;
  form: string;
  number: number;
  x: number;
  y: number;
}

function lastClientRect(range: Range): RectLike | null {
  try {
    const rects = range.getClientRects();
    if (rects && rects.length > 0) {
      for (let i = rects.length - 1; i >= 0; i--) {
        const r = rects[i];
        if (r.width > 0 || r.height > 0) {
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        }
      }
    }
  } catch {
    // ignore
  }
  try {
    const r = range.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  } catch {
    return null;
  }
}

/** 脚注上标 / 批注标记 / 队列锚点：定位到选区结束处（行内右上角） */
export function computeMarkerLayouts(
  iframeRect: { left: number; top: number },
  stageRect: { left: number; top: number },
  scale: number,
  items: MarkerItem[],
): MarkerLayout[] {
  const out: MarkerLayout[] = [];
  for (const item of items) {
    const last = lastClientRect(item.range);
    if (!last) continue;
    const p = innerToOverlay(iframeRect, stageRect, scale, { x: last.right, y: last.top });
    out.push({ id: item.id, form: item.form, number: item.number, x: p.x + 2, y: p.y - 2 });
  }
  return out;
}
