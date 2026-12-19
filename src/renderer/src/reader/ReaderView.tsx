// 阅读区：沙箱 iframe 文档载体 + 文末参考 + 划词工具条 / 追问气泡 / 脚注备注浮层 / 批注叠加层
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Annotation, Anchor } from '@shared/types';
import { FONT_SCALES, NO_ENGINE_HINT } from '@shared/constants';
import { buildTextIndex, type TextIndex } from '@shared/textIndex';
import { buildAnchor, resolveAnchor } from '@shared/anchor';
import { HL, setHighlight } from './highlightRegistry';
import { buildThemeVars, resolveEffectiveTheme } from './readerTheme';
import { reconcileDocTheme } from './themeReconcile';
import {
  placeAboveOrBelow,
  placeBeside,
  computeMarkerLayouts,
  type MarkerLayout,
} from './overlayMath';
import { cleanCopyText, excerpt } from '../lib/excerpt';
import { answerMarkdownToHtml } from '../lib/answerMarkdown';
import { api } from '../api/bridge';
import { useAppStore } from '../store/appStore';
import { useUiStore } from '../store/uiStore';

interface VpRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface SelInfo {
  quote: string;
  rawText: string;
  anchor: Anchor;
  rects: VpRect[];
  bounds: VpRect;
}

interface PopoverState {
  annId: string;
  pinned: boolean;
  left: number;
  top: number;
}

const TOOLBAR_SIZE = { w: 136, h: 38 };
const BUBBLE_SIZE = { w: 344, h: 224 };
const POPOVER_SIZE = { w: 360, h: 340 };

function statusLabel(status: string): string {
  switch (status) {
    case 'queued':
      return '待发送';
    case 'running':
      return '生成中';
    case 'done':
      return '已完成';
    case 'error':
      return '失败';
    case 'cancelled':
      return '已取消';
    default:
      return status;
  }
}

export function ReaderView() {
  const currentDoc = useAppStore((s) => s.currentDoc);
  const docHtml = useAppStore((s) => s.docHtml);
  const settings = useAppStore((s) => s.settings);
  const reading = useAppStore((s) => (s.currentDoc ? s.reading[s.currentDoc.docKey] : undefined));
  const annotationsAll = useAppStore((s) => s.annotations);
  const questionsAll = useAppStore((s) => s.questions);
  const engines = useAppStore((s) => s.engines);
  const locateRequest = useUiStore((s) => s.locateRequest);
  const focusAnnotationId = useUiStore((s) => s.focusAnnotationId);
  const toast = useUiStore((s) => s.toast);

  const [prefersDark, setPrefersDark] = useState<boolean>(() => {
    try {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const handler = (e: MediaQueryListEvent): void => setPrefersDark(e.matches);
      mq.addEventListener('change', handler);
      return () => mq.removeEventListener('change', handler);
    } catch {
      return undefined;
    }
  }, []);

  const scale = settings ? FONT_SCALES[settings.fontScaleLevel] : 1.08;
  const effectiveTheme = resolveEffectiveTheme(settings?.theme ?? 'light', prefersDark);
  const hasReadyEngine = !!engines.find((e) => e.id === settings?.activeEngineId && e.availability === 'ready');

  const annotations = useMemo(
    () => annotationsAll.filter((a) => a.docKey === currentDoc?.docKey),
    [annotationsAll, currentDoc?.docKey],
  );
  const queuedQuestions = useMemo(
    () => questionsAll.filter((q) => q.docKey === currentDoc?.docKey && q.status === 'queued'),
    [questionsAll, currentDoc?.docKey],
  );
  const referenceList = useMemo(
    () => annotations.filter((a) => a.form === 'reference').sort((a, b) => a.createdAt - b.createdAt),
    [annotations],
  );

  const scrollRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const blobUrlRef = useRef<string | null>(null);
  const indexRef = useRef<TextIndex | null>(null);
  const docKeyRef = useRef<string | null>(currentDoc?.docKey ?? null);
  const fingerprintRef = useRef<string>(currentDoc?.fingerprint ?? '');
  const cleanupRef = useRef<Array<() => void>>([]);
  const restoredRef = useRef<string | null>(null);
  const prevScaleRef = useRef<number>(scale);
  const scaleRef = useRef<number>(scale);
  scaleRef.current = scale;
  const scrollTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const selTimerRef = useRef<number | null>(null);
  const toolbarVisibleRef = useRef(false);
  const bubbleOpenRef = useRef(false);
  const openTimeoutRef = useRef<number | null>(null);
  const closeTimeoutRef = useRef<number | null>(null);
  /** Esc 关闭栈：父级 window 与子文档 iframe 共用（焦点在 iframe 内也能关闭浮层/工具条/气泡） */
  const escapeHandlerRef = useRef<() => void>(() => {});
  const popoverRef = useRef<PopoverState | null>(null);

  const [iframeReady, setIframeReady] = useState(0);
  const [loadedDocKey, setLoadedDocKey] = useState<string | null>(null);
  const [contentHeight, setContentHeight] = useState(200);
  const [markers, setMarkers] = useState<MarkerLayout[]>([]);
  const [sel, setSel] = useState<SelInfo | null>(null);
  const [toolbarVisible, setToolbarVisible] = useState(false);
  const [toolbarPos, setToolbarPos] = useState<{ left: number; top: number } | null>(null);
  const [bubbleOpen, setBubbleOpen] = useState(false);
  const [bubblePos, setBubblePos] = useState<{ left: number; top: number } | null>(null);
  const [draft, setDraft] = useState('');
  const [popover, setPopover] = useState<PopoverState | null>(null);
  const [expandedRefs, setExpandedRefs] = useState<Record<string, boolean>>({});
  const [bubbleSending, setBubbleSending] = useState(false);

  // 供 iframe 内 keydown 回调读取最新浮层状态
  popoverRef.current = popover;

  useEffect(() => {
    docKeyRef.current = currentDoc?.docKey ?? null;
    fingerprintRef.current = currentDoc?.fingerprint ?? '';
  }, [currentDoc?.docKey, currentDoc?.fingerprint]);

  const clearSelection = useCallback(() => {
    const doc = iframeRef.current?.contentDocument;
    if (doc) setHighlight(doc, HL.anchor, []);
    bubbleOpenRef.current = false;
    toolbarVisibleRef.current = false;
    setSel(null);
    setToolbarVisible(false);
    setToolbarPos(null);
    setBubbleOpen(false);
    setBubblePos(null);
    setDraft('');
    setBubbleSending(false);
  }, []);

  const measureHeight = useCallback(() => {
    const iframe = iframeRef.current;
    const doc = iframe?.contentDocument;
    if (!iframe || !doc) return;
    let h = 200;
    try {
      h = Math.max(doc.documentElement?.scrollHeight ?? 0, doc.body?.scrollHeight ?? 0);
    } catch {
      h = 200;
    }
    const next = Math.max(200, Math.ceil(h));
    setContentHeight((prev) => (Math.abs(prev - next) > 1 ? next : prev));
  }, []);

  const recomputeOverlays = useCallback(() => {
    const iframe = iframeRef.current;
    const stage = stageRef.current;
    const idx = indexRef.current;
    const docKey = docKeyRef.current;
    if (!iframe || !stage || !idx || !docKey) {
      setMarkers([]);
      return;
    }
    const doc = iframe.contentDocument;
    if (!doc) return;
    let iframeRect: DOMRect;
    let stageRect: DOMRect;
    try {
      iframeRect = iframe.getBoundingClientRect();
      stageRect = stage.getBoundingClientRect();
    } catch {
      return;
    }
    const st = useAppStore.getState();
    const annList = st.annotations.filter((a) => a.docKey === docKey);
    const queued = st.questions.filter((q) => q.docKey === docKey && q.status === 'queued');
    // 已写入原文档的批注：文件里已有角标（sup[data-xb-ann]），应用内不再叠加浮层角标，避免双标
    const embeddedIds = new Set<string>();
    try {
      doc.querySelectorAll('sup[data-xb-ann]').forEach((el) => {
        const id = el.getAttribute('data-xb-ann');
        if (id) embeddedIds.add(id);
      });
    } catch {
      // ignore
    }
    const items: Array<{ id: string; form: string; number: number; range: Range }> = [];
    const noteRanges: Range[] = [];
    for (const a of annList) {
      const res = resolveAnchor(idx, a.anchor);
      if (res.status === 'stale' || !res.range) {
        if (!a.stale) void st.markStale(a.id, true);
        continue;
      }
      if (a.stale) void st.markStale(a.id, false);
      noteRanges.push(res.range);
      if ((a.form === 'footnote' || a.form === 'margin') && !embeddedIds.has(a.id)) {
        items.push({ id: a.id, form: a.form, number: a.number, range: res.range });
      }
    }
    const queuedRanges: Range[] = [];
    for (const q of queued) {
      const res = resolveAnchor(idx, q.anchor);
      if (res.range) {
        queuedRanges.push(res.range);
        items.push({ id: q.id, form: 'queued', number: 0, range: res.range });
      }
    }
    setHighlight(doc, HL.note, noteRanges);
    setHighlight(doc, HL.queued, queuedRanges);
    setMarkers(computeMarkerLayouts(iframeRect, stageRect, scaleRef.current, items));
  }, []);

  const captureSelection = useCallback(
    (iframe: HTMLIFrameElement) => {
      const doc = iframe.contentDocument;
      const idx = indexRef.current;
      if (!doc || !idx) return;
      const selObj = doc.getSelection();
      if (!selObj || selObj.rangeCount === 0 || selObj.isCollapsed) {
        clearSelection();
        return;
      }
      let range: Range;
      try {
        range = selObj.getRangeAt(0);
      } catch {
        clearSelection();
        return;
      }
      if (!range || range.collapsed) {
        clearSelection();
        return;
      }
      const rawText = selObj.toString();
      if (!rawText || !rawText.trim()) {
        clearSelection();
        return;
      }
      try {
        if (!idx.rootEl.contains(range.commonAncestorContainer) && range.commonAncestorContainer !== idx.rootEl) {
          clearSelection();
          return;
        }
      } catch {
        clearSelection();
        return;
      }
      const anchor = buildAnchor(idx, range, fingerprintRef.current);
      if (!anchor) {
        clearSelection();
        return;
      }
      const scaleNow = scaleRef.current;
      const iframeRect = iframe.getBoundingClientRect();
      const rawRects: VpRect[] = [];
      try {
        const cr = range.getClientRects();
        for (let i = 0; i < cr.length; i++) {
          const r = cr[i];
          if (r.width > 0 || r.height > 0) rawRects.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
        }
      } catch {
        // ignore
      }
      if (rawRects.length === 0) {
        try {
          const r = range.getBoundingClientRect();
          if (r.width > 0 || r.height > 0) rawRects.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
        } catch {
          // ignore
        }
      }
      if (rawRects.length === 0) {
        clearSelection();
        return;
      }
      const rects: VpRect[] = rawRects.map((r) => ({
        left: iframeRect.left + r.left * scaleNow,
        top: iframeRect.top + r.top * scaleNow,
        right: iframeRect.left + r.right * scaleNow,
        bottom: iframeRect.top + r.bottom * scaleNow,
      }));
      const bounds: VpRect = { ...rects[0] };
      for (const r of rects) {
        bounds.left = Math.min(bounds.left, r.left);
        bounds.top = Math.min(bounds.top, r.top);
        bounds.right = Math.max(bounds.right, r.right);
        bounds.bottom = Math.max(bounds.bottom, r.bottom);
      }
      setSel({ quote: anchor.quote, rawText, anchor, rects, bounds });
      const pos = placeAboveOrBelow(bounds, TOOLBAR_SIZE, { w: window.innerWidth, h: window.innerHeight }, 10);
      setToolbarPos({ left: pos.left, top: pos.top });
      setToolbarVisible(true);
      toolbarVisibleRef.current = true;
      bubbleOpenRef.current = false;
      setBubbleOpen(false);
      setBubblePos(null);
      setPopover(null);
      try {
        setHighlight(doc, HL.anchor, [range.cloneRange()]);
      } catch {
        // ignore
      }
    },
    [clearSelection],
  );

  const handleIframeLoad = useCallback(
    (iframe: HTMLIFrameElement) => {
      const doc = iframe.contentDocument;
      const win = iframe.contentWindow;
      if (!doc || !win) {
        useUiStore.getState().toast('error', '文档渲染失败：无法访问沙箱文档');
        return;
      }
      const rootEl = doc.getElementById('xb-doc-root') || doc.body;
      let idx: TextIndex;
      try {
        idx = buildTextIndex(doc, rootEl);
      } catch {
        idx = buildTextIndex(doc, doc.body);
      }
      indexRef.current = idx;
      setLoadedDocKey(docKeyRef.current);
      setIframeReady((n) => n + 1);
      measureHeight();

      const onClick = (ev: MouseEvent): void => {
        const target = ev.target as Element | null;
        const a = target && typeof target.closest === 'function' ? (target.closest('a') as HTMLAnchorElement | null) : null;
        if (!a) return;
        ev.preventDefault();
        const href = a.getAttribute('href') || '';
        if (a.hasAttribute('data-xb-external')) {
          if (/^https?:\/\//i.test(href)) void api.shell.openExternal(href).catch(() => {});
          return;
        }
        if (a.hasAttribute('data-xb-internal')) {
          const st = useAppStore.getState();
          const cur = st.currentDoc;
          if (!cur) return;
          const clean = href.split('#')[0].split('?')[0].trim();
          if (!clean) return;
          let decoded = clean;
          try {
            decoded = decodeURIComponent(clean);
          } catch {
            // keep
          }
          const parts = cur.relPath.split('/').slice(0, -1);
          for (const seg of decoded.replace(/\\/g, '/').split('/')) {
            if (!seg || seg === '.') continue;
            if (seg === '..') {
              if (parts.length === 0) {
                useUiStore.getState().toast('info', '链接目标不在资料库内');
                return;
              }
              parts.pop();
            } else {
              parts.push(seg);
            }
          }
          const rel = parts.join('/');
          const scan = st.scans[cur.libraryId];
          if (scan && scan.docs.some((d) => d.relPath === rel)) {
            void st.openDoc(cur.libraryId, rel);
          } else {
            useUiStore.getState().toast('info', '链接目标不在资料库内，或不是支持的文档类型');
          }
        }
      };
      doc.addEventListener('click', onClick);
      cleanupRef.current.push(() => doc.removeEventListener('click', onClick));

      const onMouseDown = (): void => {
        clearSelection();
        setPopover(null);
      };
      doc.addEventListener('mousedown', onMouseDown);
      cleanupRef.current.push(() => doc.removeEventListener('mousedown', onMouseDown));

      // Esc：焦点在 iframe 文档内（真实划词/阅读后的常态）时也走同一关闭栈
      const onKeyDown = (ev: KeyboardEvent): void => {
        if (ev.key !== 'Escape' && ev.key !== 'Esc') return;
        ev.preventDefault();
        ev.stopPropagation();
        escapeHandlerRef.current();
      };
      doc.addEventListener('keydown', onKeyDown);
      cleanupRef.current.push(() => doc.removeEventListener('keydown', onKeyDown));

      const onSelectionChange = (): void => {
        if (selTimerRef.current) window.clearTimeout(selTimerRef.current);
        selTimerRef.current = window.setTimeout(() => captureSelection(iframe), 40);
      };
      doc.addEventListener('selectionchange', onSelectionChange);
      cleanupRef.current.push(() => {
        doc.removeEventListener('selectionchange', onSelectionChange);
        if (selTimerRef.current) {
          window.clearTimeout(selTimerRef.current);
          selTimerRef.current = null;
        }
      });

      let heightRaf = 0;
      const scheduleMeasure = (): void => {
        if (heightRaf) cancelAnimationFrame(heightRaf);
        heightRaf = requestAnimationFrame(() => {
          measureHeight();
        });
      };
      doc.querySelectorAll('img').forEach((img) => {
        img.addEventListener('load', scheduleMeasure);
        img.addEventListener('error', scheduleMeasure);
      });
      try {
        const RO = (win as unknown as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
        if (RO) {
          const ro = new RO(() => scheduleMeasure());
          ro.observe(doc.documentElement);
          if (doc.body) ro.observe(doc.body);
          cleanupRef.current.push(() => ro.disconnect());
        }
      } catch {
        // ignore
      }
      try {
        const fonts = (doc as unknown as { fonts?: { ready?: Promise<unknown> } }).fonts;
        if (fonts && fonts.ready) void fonts.ready.then(() => scheduleMeasure()).catch(() => {});
      } catch {
        // ignore
      }
      cleanupRef.current.push(() => {
        if (heightRaf) cancelAnimationFrame(heightRaf);
      });
    },
    [captureSelection, clearSelection, measureHeight],
  );

  // ---------- iframe 装载（blob: + sandbox=allow-same-origin，无脚本）----------
  useEffect(() => {
    const iframe = iframeRef.current;
    for (const fn of cleanupRef.current) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
    cleanupRef.current = [];
    indexRef.current = null;
    setIframeReady(0);
    setLoadedDocKey(null);
    setMarkers([]);
    setContentHeight(200);
    setSel(null);
    setToolbarVisible(false);
    setBubbleOpen(false);
    setBubblePos(null);
    setToolbarPos(null);
    setDraft('');
    setPopover(null);
    setExpandedRefs({});
    restoredRef.current = null;
    toolbarVisibleRef.current = false;
    bubbleOpenRef.current = false;
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    if (!iframe || !docHtml) return;
    const blob = new Blob([docHtml], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    blobUrlRef.current = url;
    iframe.setAttribute('sandbox', 'allow-same-origin');
    iframe.setAttribute('referrerpolicy', 'no-referrer');
    // sandbox 属性必须在设置 src 之前就位
    iframe.src = url;
    const onLoad = (): void => {
      handleIframeLoad(iframe);
    };
    iframe.addEventListener('load', onLoad);
    return () => {
      iframe.removeEventListener('load', onLoad);
      const doc = iframe.contentDocument;
      if (doc) {
        try {
          for (const name of Object.values(HL)) setHighlight(doc, name, []);
        } catch {
          // ignore
        }
      }
      for (const fn of cleanupRef.current) {
        try {
          fn();
        } catch {
          // ignore
        }
      }
      cleanupRef.current = [];
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
      try {
        iframe.removeAttribute('src');
      } catch {
        // ignore
      }
    };
  }, [docHtml, handleIframeLoad]);

  // ---------- 主题热更新（不重建 iframe）+ 作者浅色背景的深色对比度修正 ----------
  useEffect(() => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc || !loadedDocKey) return;
    try {
      const themeEl = doc.getElementById('xb-theme');
      if (themeEl) themeEl.textContent = buildThemeVars(effectiveTheme);
      const dark = effectiveTheme === 'dark';
      doc.documentElement.setAttribute('data-xb-dark', dark ? '1' : '0');
      reconcileDocTheme(doc, dark);
    } catch {
      // ignore
    }
  }, [effectiveTheme, loadedDocKey]);

  // ---------- 叠加层重算 ----------
  useEffect(() => {
    const raf = requestAnimationFrame(() => recomputeOverlays());
    return () => cancelAnimationFrame(raf);
  }, [iframeReady, annotations, queuedQuestions, scale, contentHeight, recomputeOverlays]);

  useEffect(() => {
    const onResize = (): void => {
      recomputeOverlays();
      setToolbarVisible(false);
      toolbarVisibleRef.current = false;
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [recomputeOverlays]);

  // ---------- 阅读区尺寸变化 → 浮层重算（ResizeObserver 兜底）----------
  // 右栏/左栏面板开合、maxLineWidth 变更、窗口分屏等只改变 .doc-stage / iframe 宽度，
  // 不触发 window resize；文字重排后锚点矩形变化而 markers 仍是旧坐标 → 徽标错位。
  // 此处观察 stage + iframe 元素，覆盖所有宽度变化来源；双 rAF 等 iframe 内部重排
  // 稳定后再测量，并用「上次宽高」守卫防止无变化时的冗余重算。
  useEffect(() => {
    const stage = stageRef.current;
    const iframe = iframeRef.current;
    if (!stage || !iframe || typeof ResizeObserver === 'undefined') return;
    let raf1 = 0;
    let raf2 = 0;
    let lastW = -1;
    let lastH = -1;
    const schedule = (): void => {
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          raf1 = 0;
          raf2 = 0;
          let w = -1;
          let h = -1;
          try {
            const rect = stage.getBoundingClientRect();
            w = Math.round(rect.width);
            h = Math.round(rect.height);
          } catch {
            return;
          }
          if (w === lastW && h === lastH) return;
          lastW = w;
          lastH = h;
          recomputeOverlays();
        });
      });
    };
    const ro = new ResizeObserver(schedule);
    ro.observe(stage);
    ro.observe(iframe);
    return () => {
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      ro.disconnect();
    };
  }, [recomputeOverlays]);

  // ---------- 字号缩放时保持阅读位置（按比例换算，不跳回顶部）----------
  useEffect(() => {
    const prev = prevScaleRef.current;
    prevScaleRef.current = scale;
    if (prev !== scale && Math.abs(prev - scale) > 1e-6) {
      const el = scrollRef.current;
      if (el && restoredRef.current && restoredRef.current === docKeyRef.current) {
        el.scrollTop = el.scrollTop * (scale / prev);
      }
    }
  }, [scale]);

  // ---------- 滚动位置恢复 ----------
  useEffect(() => {
    if (!currentDoc || !loadedDocKey || loadedDocKey !== currentDoc.docKey) return;
    if (restoredRef.current === currentDoc.docKey) return;
    const el = scrollRef.current;
    if (!el) return;
    const saved = reading?.scrollTop ?? 0;
    if (saved > 0 && contentHeight <= 200) return; // 等正文撑开
    restoredRef.current = currentDoc.docKey;
    const max = Math.max(0, el.scrollHeight - el.clientHeight);
    const target = Number.isFinite(saved) && saved > 0 ? Math.min(saved, max) : 0;
    el.scrollTop = target;
  }, [currentDoc, loadedDocKey, contentHeight, reading?.scrollTop]);

  // ---------- 滚动上报（400ms 去抖）+ 滚动隐藏工具条 ----------
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = (): void => {
      if (toolbarVisibleRef.current) {
        toolbarVisibleRef.current = false;
        setToolbarVisible(false);
      }
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = window.setTimeout(() => {
        const st = useAppStore.getState();
        const k = docKeyRef.current;
        const sc = scrollRef.current;
        if (k && sc && restoredRef.current === k) {
          st.updateReadingScroll(k, Math.round(sc.scrollTop));
        }
      }, 400);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
    };
  }, []);

  // ---------- 浮层关闭工具 ----------
  const cancelPopoverTimers = useCallback(() => {
    if (openTimeoutRef.current) {
      window.clearTimeout(openTimeoutRef.current);
      openTimeoutRef.current = null;
    }
    if (closeTimeoutRef.current) {
      window.clearTimeout(closeTimeoutRef.current);
      closeTimeoutRef.current = null;
    }
  }, []);

  const closePopover = useCallback(() => {
    cancelPopoverTimers();
    setPopover(null);
  }, [cancelPopoverTimers]);

  const computePopoverPos = useCallback((ann: Annotation): { left: number; top: number } => {
    const idx = indexRef.current;
    const iframe = iframeRef.current;
    if (idx && iframe) {
      try {
        const res = resolveAnchor(idx, ann.anchor);
        if (res.range) {
          const iframeRect = iframe.getBoundingClientRect();
          const sc = scaleRef.current;
          const r = res.range.getBoundingClientRect();
          const target = {
            left: iframeRect.left + r.left * sc,
            top: iframeRect.top + r.top * sc,
            right: iframeRect.left + r.right * sc,
            bottom: iframeRect.top + r.bottom * sc,
          };
          const pos = placeBeside(target, POPOVER_SIZE, { w: window.innerWidth, h: window.innerHeight }, 10);
          return { left: pos.left, top: pos.top };
        }
      } catch {
        // fallthrough
      }
    }
    return { left: Math.max(8, window.innerWidth - POPOVER_SIZE.w - 20), top: 120 };
  }, []);

  const openPopover = useCallback(
    (ann: Annotation, pinned: boolean) => {
      cancelPopoverTimers();
      const pos = computePopoverPos(ann);
      setPopover({ annId: ann.id, pinned, left: pos.left, top: pos.top });
    },
    [cancelPopoverTimers, computePopoverPos],
  );

  const scheduleHoverOpen = useCallback(
    (ann: Annotation) => {
      cancelPopoverTimers();
      openTimeoutRef.current = window.setTimeout(() => {
        openPopover(ann, false);
      }, 300);
    },
    [cancelPopoverTimers, openPopover],
  );

  const scheduleHoverClose = useCallback(() => {
    if (closeTimeoutRef.current) window.clearTimeout(closeTimeoutRef.current);
    closeTimeoutRef.current = window.setTimeout(() => {
      setPopover((p) => (p && !p.pinned ? null : p));
    }, 250);
  }, []);

  // popover 对应批注被删除时自动关闭
  useEffect(() => {
    if (popover && !annotations.some((a) => a.id === popover.annId)) setPopover(null);
  }, [popover, annotations]);

  // ---------- Esc 关闭栈（父级焦点与 iframe 内焦点共用同一处理）----------
  const handleEscape = useCallback(() => {
    if (popoverRef.current) {
      closePopover();
      return;
    }
    if (bubbleOpenRef.current) {
      clearSelection();
      return;
    }
    if (toolbarVisibleRef.current) {
      clearSelection();
    }
  }, [closePopover, clearSelection]);
  escapeHandlerRef.current = handleEscape;

  // ---------- Esc / 点击空白 ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      handleEscape();
    };
    const onMouseDown = (e: MouseEvent): void => {
      const t = e.target as Element | null;
      if (!t || typeof t.closest !== 'function') return;
      if (t.closest('.pinned-layer')) return;
      if (t.closest('[data-xb-marker]')) return;
      if (popover) closePopover();
      if (sel || toolbarVisibleRef.current || bubbleOpenRef.current) clearSelection();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onMouseDown, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onMouseDown, true);
    };
  }, [popover, sel, clearSelection, closePopover, handleEscape]);

  // ---------- 定位闪烁（点击批注卡片 / 跨文档「查看」回跳原文）----------
  useEffect(() => {
    if (!locateRequest) return;
    const st = useAppStore.getState();
    const ann = st.annotations.find((a) => a.id === locateRequest.id);
    if (!ann) return;
    if (!st.currentDoc || ann.docKey !== st.currentDoc.docKey) return;
    if (!loadedDocKey) return; // 等待目标文档 iframe 就绪后重试（依赖 loadedDocKey）
    const idx = indexRef.current;
    const iframe = iframeRef.current;
    const scrollEl = scrollRef.current;
    if (!idx || !iframe || !scrollEl) return;
    const doc = iframe.contentDocument;
    if (!doc) return;
    const res = resolveAnchor(idx, ann.anchor);
    if (res.status === 'stale' || !res.range) {
      toast('warn', '该备注无法定位到原文（锚点可能已失效）');
      return;
    }
    try {
      setHighlight(doc, HL.flash, [res.range]);
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = window.setTimeout(() => {
        const d = iframeRef.current?.contentDocument;
        if (d) setHighlight(d, HL.flash, []);
      }, 1500);
      const r = res.range.getBoundingClientRect();
      const iframeRect = iframe.getBoundingClientRect();
      const contRect = scrollEl.getBoundingClientRect();
      const sc = scaleRef.current;
      const vpY = iframeRect.top + r.top * sc;
      const target = scrollEl.scrollTop + (vpY - contRect.top) - contRect.height * 0.35;
      scrollEl.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
    } catch {
      // ignore
    }
  }, [locateRequest, loadedDocKey, toast]);

  // ---------- 跨文档「查看」→ 文末参考条目定位/展开/闪烁 ----------
  useEffect(() => {
    if (!focusAnnotationId || !loadedDocKey) return;
    const st = useAppStore.getState();
    const ann = st.annotations.find((a) => a.id === focusAnnotationId);
    if (!ann || ann.form !== 'reference' || ann.docKey !== docKeyRef.current) return;
    setExpandedRefs((m) => (m[ann.id] ? m : { ...m, [ann.id]: true }));
    const scrollT = window.setTimeout(() => {
      const el = document.querySelector(`[data-testid="reference-item-${ann.number}"]`);
      if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 100);
    const clearT = window.setTimeout(() => {
      if (useUiStore.getState().focusAnnotationId === focusAnnotationId) useUiStore.getState().setFocusAnnotation(null);
    }, 2200);
    return () => {
      window.clearTimeout(scrollT);
      window.clearTimeout(clearT);
    };
  }, [focusAnnotationId, loadedDocKey]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      cancelPopoverTimers();
    };
  }, [cancelPopoverTimers]);

  // ---------- 划词工具条 / 气泡动作 ----------
  const onCopySelection = async (): Promise<void> => {
    if (!sel) return;
    try {
      await api.clipboard.writeText(cleanCopyText(sel.rawText));
      toast('success', '已复制');
    } catch {
      toast('error', '复制失败');
    }
  };

  const onAskClick = (): void => {
    if (!sel) return;
    const lastRect = sel.rects[sel.rects.length - 1] ?? sel.bounds;
    const pos = placeBeside(lastRect, BUBBLE_SIZE, { w: window.innerWidth, h: window.innerHeight }, 10);
    setBubblePos({ left: pos.left, top: pos.top });
    setBubbleOpen(true);
    bubbleOpenRef.current = true;
    setToolbarVisible(false);
    toolbarVisibleRef.current = false;
  };

  const submitBubble = async (sendNow: boolean): Promise<void> => {
    const text = draft.trim();
    if (!text || !sel || !currentDoc || bubbleSending) return;
    const st = useAppStore.getState();
    if (sendNow && !st.hasReadyEngine()) {
      toast('warn', NO_ENGINE_HINT);
      return;
    }
    setBubbleSending(true);
    const item = await st.addQuestion({
      libraryId: currentDoc.libraryId,
      relPath: currentDoc.relPath,
      docKey: currentDoc.docKey,
      anchor: sel.anchor,
      question: text,
      sendNow,
    });
    setBubbleSending(false);
    if (item) clearSelection();
  };

  const popoverAnn = popover ? annotations.find((a) => a.id === popover.annId) ?? null : null;

  if (!currentDoc) return null;

  const markerEls = markers.map((m) => {
    if (m.form === 'queued') {
      return (
        <button
          key={`q-${m.id}`}
          type="button"
          className="queue-pin"
          data-testid={`selection-pin-${m.id}`}
          data-xb-marker="1"
          title="已加入队列（未发送）"
          style={{ transform: `translate(${m.x}px, ${m.y}px)` }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            const ui = useUiStore.getState();
            ui.setRightTab('queue');
            ui.setFocusQuestion(m.id);
          }}
        />
      );
    }
    const ann = annotations.find((a) => a.id === m.id);
    if (!ann) return null;
    if (m.form === 'footnote') {
      return (
        <button
          key={`f-${m.id}`}
          type="button"
          className="fn-marker"
          data-testid={`footnote-marker-${m.number}`}
          data-xb-marker="1"
          title="悬浮或点击查看备注"
          style={{ transform: `translate(${m.x}px, ${m.y}px) translateY(-0.45em)` }}
          onMouseDown={(e) => e.preventDefault()}
          onMouseEnter={() => scheduleHoverOpen(ann)}
          onMouseLeave={() => scheduleHoverClose()}
          onClick={(e) => {
            e.stopPropagation();
            if (popover && popover.annId === ann.id && popover.pinned) closePopover();
            else openPopover(ann, true);
          }}
        >
          [{m.number}]
        </button>
      );
    }
    if (m.form === 'margin') {
      return (
        <button
          key={`m-${m.id}`}
          type="button"
          className="margin-marker"
          data-testid={`margin-marker-${m.number}`}
          data-xb-marker="1"
          data-ann-id={ann.id}
          title="查看批注"
          aria-label={`查看批注 ${m.number}`}
          style={{ '--mx': `${m.x}px`, '--my': `${m.y}px` } as CSSProperties}
          onMouseDown={(e) => e.preventDefault()}
          onMouseEnter={() => scheduleHoverOpen(ann)}
          onMouseLeave={() => scheduleHoverClose()}
          onClick={(e) => {
            e.stopPropagation();
            // 点击标记：跳到右侧「批注」Tab 并滚动/高亮对应卡片（不打断原文位置）
            closePopover();
            const st = useAppStore.getState();
            if (!st.settings.showRightPanel) void st.updateSettings({ showRightPanel: true });
            const ui = useUiStore.getState();
            ui.setRightTab('annotation');
            ui.setFocusAnnotation(ann.id);
          }}
        >
          {m.number}
        </button>
      );
    }
    return null;
  });

  return (
    <div className="reader-scroll" ref={scrollRef} data-testid="reader-scroll">
      <div className="reader-column" style={{ maxWidth: settings.maxLineWidth }}>
        <div className="doc-stage" ref={stageRef} style={{ height: contentHeight * scale }}>
          <div
            className="doc-scale"
            style={{
              width: `${100 / scale}%`,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
            }}
          >
            <iframe
              ref={iframeRef}
              className="doc-iframe"
              data-testid="doc-frame"
              title={`${currentDoc.title} 阅读区`}
              style={{ height: contentHeight }}
            />
          </div>
          <div className="overlay-layer">{markerEls}</div>
        </div>

        {referenceList.length > 0 && (
          <section className="reference-section" data-testid="reference-section">
            <h2 className="ref-title">参考与备注</h2>
            {referenceList.map((ann) => {
              const open = !!expandedRefs[ann.id];
              return (
                <div
                  key={ann.id}
                  className={`reference-item${ann.stale ? ' stale' : ''}${focusAnnotationId === ann.id ? ' flash' : ''}`}
                  data-testid={`reference-item-${ann.number}`}
                  data-ann-id={ann.id}
                >
                  <div className="ref-head">
                    <span className="ref-num">[{ann.number}]</span>
                    <span className="ref-quote" data-testid={`reference-quote-${ann.number}`}>
                      {excerpt(ann.snapshot.quote, 80)}
                    </span>
                    {ann.stale && (
                      <span className="tag-stale" data-testid={`reference-stale-${ann.number}`}>
                        锚点已失效
                      </span>
                    )}
                  </div>
                  <div className="ref-question">{ann.snapshot.question}</div>
                  <button
                    type="button"
                    className="link-btn"
                    data-testid={`reference-toggle-${ann.number}`}
                    onClick={() => setExpandedRefs((m) => ({ ...m, [ann.id]: !m[ann.id] }))}
                  >
                    {open ? '收起回答' : '展开回答'}
                  </button>
                  {open && (
                    <div
                      className="ref-answer ans-body"
                      data-testid={`reference-answer-${ann.number}`}
                      dangerouslySetInnerHTML={{ __html: answerMarkdownToHtml(ann.snapshot.answerText) }}
                    />
                  )}
                  <div className="ref-foot">
                    <span className="ref-time">
                      {new Date(ann.createdAt).toLocaleString('zh-CN', { hour12: false })}
                    </span>
                    <button
                      type="button"
                      className="mini-btn"
                      data-testid={`reference-item-copy-${ann.number}`}
                      onClick={() => {
                        void api.clipboard
                          .writeText(cleanCopyText(ann.snapshot.answerText))
                          .then(() => toast('success', '已复制'))
                          .catch(() => toast('error', '复制失败'));
                      }}
                    >
                      复制
                    </button>
                    <button
                      type="button"
                      className="mini-btn danger"
                      data-testid={`reference-item-remove-${ann.number}`}
                      onClick={() => void useAppStore.getState().removeAnnotation(ann.id)}
                    >
                      移除
                    </button>
                  </div>
                </div>
              );
            })}
          </section>
        )}
      </div>

      <div className="pinned-layer">
        {sel && toolbarVisible && toolbarPos && !bubbleOpen && (
          <div
            className="selection-toolbar"
            data-testid="selection-toolbar"
            style={{ left: toolbarPos.left, top: toolbarPos.top }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <button
              type="button"
              className="tb-btn"
              data-testid="selection-copy"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void onCopySelection()}
            >
              复制
            </button>
            <span className="tb-sep" />
            <button
              type="button"
              className="tb-btn accent"
              data-testid="selection-ask"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onAskClick}
            >
              追问
            </button>
          </div>
        )}

        {sel && bubbleOpen && bubblePos && (
          <div
            className="ask-bubble"
            data-testid="ask-bubble"
            style={{ left: bubblePos.left, top: bubblePos.top }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="ask-bubble-quote" data-testid="ask-bubble-quote" title={sel.quote}>
              {excerpt(sel.quote, 60)}
            </div>
            <textarea
              className="ask-bubble-input"
              data-testid="ask-bubble-input"
              placeholder="输入你的问题…（Ctrl+Enter 加入队列）"
              rows={3}
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  clearSelection();
                } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void submitBubble(false);
                }
              }}
            />
            {!hasReadyEngine && (
              <div className="ask-bubble-warn" data-testid="ask-bubble-no-engine">
                <span>{NO_ENGINE_HINT}</span>
                <button
                  type="button"
                  className="link-btn"
                  data-testid="ask-open-settings"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => useUiStore.getState().openSettings('agent')}
                >
                  打开设置
                </button>
              </div>
            )}
            <div className="ask-bubble-actions">
              <div className="ask-bubble-tip">✓ 加入队列（暂不发送）</div>
              <button
                type="button"
                className="bubble-btn confirm"
                data-testid="ask-add-queue"
                title="加入队列，暂不发送（Ctrl+Enter）"
                disabled={!draft.trim() || bubbleSending}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void submitBubble(false)}
              >
                ✓
              </button>
              <button
                type="button"
                className="bubble-btn send"
                data-testid="ask-send-now"
                title={hasReadyEngine ? '立即发送' : NO_ENGINE_HINT}
                disabled={!draft.trim() || bubbleSending || !hasReadyEngine}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void submitBubble(true)}
              >
                ↑
              </button>
              <button
                type="button"
                className="bubble-btn close"
                data-testid="ask-bubble-close"
                title="关闭（Esc）"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => clearSelection()}
              >
                ×
              </button>
            </div>
          </div>
        )}

        {popover && popoverAnn && (
          <div
            className="footnote-popover"
            data-testid="footnote-popover"
            data-xb-popover="1"
            style={{ left: popover.left, top: popover.top }}
            onMouseEnter={() => {
              if (openTimeoutRef.current) {
                window.clearTimeout(openTimeoutRef.current);
                openTimeoutRef.current = null;
              }
              if (closeTimeoutRef.current) {
                window.clearTimeout(closeTimeoutRef.current);
                closeTimeoutRef.current = null;
              }
            }}
            onMouseLeave={() => scheduleHoverClose()}
          >
            <div className="fp-head">
              <span className="fp-num">[{popoverAnn.number}]</span>
              <span className="fp-quote">{excerpt(popoverAnn.snapshot.quote, 80)}</span>
            </div>
            <div className="fp-question">{popoverAnn.snapshot.question}</div>
            <div
              className="fp-answer ans-body"
              data-testid="footnote-popover-content"
              dangerouslySetInnerHTML={{ __html: answerMarkdownToHtml(popoverAnn.snapshot.answerText) }}
            />
            <div className="fp-actions">
              <button
                type="button"
                className="mini-btn"
                data-testid="footnote-popover-copy"
                onClick={() => {
                  void api.clipboard
                    .writeText(cleanCopyText(popoverAnn.snapshot.answerText))
                    .then(() => toast('success', '已复制'))
                    .catch(() => toast('error', '复制失败'));
                }}
              >
                复制
              </button>
              <button
                type="button"
                className="mini-btn danger"
                data-testid="footnote-popover-remove"
                onClick={() => {
                  const id = popoverAnn.id;
                  closePopover();
                  void useAppStore.getState().removeAnnotation(id);
                }}
              >
                移除
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export { statusLabel };
