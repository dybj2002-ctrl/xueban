import { describe, expect, it } from 'vitest';
import {
  clamp,
  placeAboveOrBelow,
  placeBeside,
  innerToViewport,
  innerToOverlay,
} from '../overlayMath';

describe('overlayMath', () => {
  it('innerToViewport 与 innerToOverlay 公式', () => {
    const iframeRect = { left: 100, top: 50 };
    expect(innerToViewport(iframeRect, 2, { x: 10, y: 20 })).toEqual({ x: 120, y: 90 });
    const stageRect = { left: 80, top: 40 };
    expect(innerToOverlay(iframeRect, stageRect, 1.5, { x: 10, y: 20 })).toEqual({ x: 35, y: 40 });
  });

  it('clamp 边界', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-3, 0, 10)).toBe(0);
    expect(clamp(30, 0, 10)).toBe(10);
    expect(clamp(5, 10, 0)).toBe(10);
  });

  it('placeAboveOrBelow 上方优先，贴顶时翻转到下方', () => {
    const anchor = { left: 300, top: 200, right: 360, bottom: 220 };
    const vp = { w: 1000, h: 800 };
    const above = placeAboveOrBelow(anchor, { w: 140, h: 40 }, vp, 8);
    expect(above.placement).toBe('above');
    expect(above.top).toBe(200 - 40 - 8);
    expect(above.left).toBe(300 + 30 - 70);

    const nearTop = { left: 300, top: 20, right: 360, bottom: 40 };
    const below = placeAboveOrBelow(nearTop, { w: 140, h: 40 }, vp, 8);
    expect(below.placement).toBe('below');
    expect(below.top).toBe(40 + 8);
  });

  it('placeAboveOrBelow 水平方向夹取到视口内', () => {
    const vp = { w: 500, h: 600 };
    const leftEdge = placeAboveOrBelow({ left: 0, top: 300, right: 20, bottom: 320 }, { w: 140, h: 40 }, vp);
    expect(leftEdge.left).toBe(8);
    const rightEdge = placeAboveOrBelow({ left: 480, top: 300, right: 500, bottom: 320 }, { w: 140, h: 40 }, vp);
    expect(rightEdge.left).toBe(500 - 140 - 8);
  });

  it('placeBeside 右侧优先，超出视口翻到左侧', () => {
    const vp = { w: 1000, h: 800 };
    const anchor = { left: 200, top: 150, right: 300, bottom: 170 };
    const right = placeBeside(anchor, { w: 340, h: 200 }, vp, 12);
    expect(right.side).toBe('right');
    expect(right.left).toBe(312);
    expect(right.top).toBe(150);

    const anchorNearRight = { left: 800, top: 150, right: 900, bottom: 170 };
    const left = placeBeside(anchorNearRight, { w: 340, h: 200 }, vp, 12);
    expect(left.side).toBe('left');
    expect(left.left).toBe(800 - 12 - 340);
  });

  it('placeBeside 两侧都放不下时贴右边界并垂直夹取', () => {
    const vp = { w: 500, h: 300 };
    const anchor = { left: 150, top: 280, right: 400, bottom: 295 };
    const pos = placeBeside(anchor, { w: 360, h: 200 }, vp, 12);
    expect(pos.left).toBe(Math.max(8, 500 - 360 - 8));
    expect(pos.top).toBeLessThanOrEqual(300 - 200 - 8);
    expect(pos.top).toBeGreaterThanOrEqual(8);
  });
});
