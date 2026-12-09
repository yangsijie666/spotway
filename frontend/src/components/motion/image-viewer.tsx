"use client";
// Adapted & enhanced from beui.dev/components/motion/image-viewer (morphing-lightbox)
// Fullscreen cinema viewer with directional EASE_DRAWER paging, continuous wheel/pinch
// cursor-anchored zoom (1x–4x), constrained drag-pan, swipe navigation, and spring rail.

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AnimatePresence,
  LayoutGroup,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  type Variants,
} from 'motion/react';
import {
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  ImageOff,
  LayoutGrid,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  X,
} from 'lucide-react';
import { EASE_DRAWER, EASE_OUT, SPRING_LAYOUT, SPRING_PRESS, SPRING_SWAP } from '@/lib/ease';
import { useModalScope } from '@/lib/hooks/use-modal-scope';
import { PresenceGate } from '@/lib/presence-gate';
import { useSound } from '@/lib/sound';
import { selectSound } from '@/lib/sounds/select';
import { cn } from '@/lib/utils';

export type ViewerMode = 'single' | 'grid';

export interface FullscreenViewerImage {
  id: string;
  src: string;
  fallbackSrc?: string;
  alt: string;
  caption?: string;
  isCover?: boolean;
}

export interface FullscreenImageViewerProps {
  open: boolean;
  title: string;
  images: FullscreenViewerImage[];
  index: number;
  initialMode?: ViewerMode;
  onChangeIndex: (nextIdx: number) => void;
  onClose: () => void;
}

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const CLICK_ZOOM_SCALE = 2.25;
const ZOOM_STEP = 0.5;
const DRAG_THRESHOLD_PX = 5;

type SlideCustom = { direction: -1 | 1; reduce: boolean };

const IMAGE_SLIDE_TRANSITION = {
  type: 'tween',
  duration: 0.28,
  ease: EASE_DRAWER,
} as const;

const WHEEL_SPRING = {
  type: 'spring',
  stiffness: 520,
  damping: 42,
  mass: 0.4,
} as const;

const imageSwapVariants: Variants = {
  enter: ({ direction, reduce }: SlideCustom) => ({
    opacity: reduce ? 0 : 0.96,
    x: reduce ? 0 : `${direction * 100}%`,
  }),
  visible: ({ reduce }: SlideCustom) => ({
    opacity: 1,
    x: '0%',
    transition: reduce ? { duration: 0.1, ease: EASE_OUT } : IMAGE_SLIDE_TRANSITION,
  }),
  exit: ({ direction, reduce }: SlideCustom) => ({
    opacity: reduce ? 0 : 0.96,
    x: reduce ? 0 : `${direction * -100}%`,
    transition: reduce ? { duration: 0.1, ease: EASE_OUT } : IMAGE_SLIDE_TRANSITION,
  }),
};

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export const FullscreenImageViewer: React.FC<FullscreenImageViewerProps> = ({
  open,
  title,
  images,
  index,
  initialMode = 'single',
  onChangeIndex,
  onClose,
}) => {
  const reduce = useReducedMotion() ?? false;
  const playTick = useSound(selectSound, { volume: 0.42 });

  const [mounted, setMounted] = useState(false);
  const [viewMode, setViewMode] = useState<ViewerMode>(initialMode);
  const [highlightActiveInGrid, setHighlightActiveInGrid] = useState(false);
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});
  const [fallbackActive, setFallbackActive] = useState<Record<string, boolean>>({});
  const [loadedUrls, setLoadedUrls] = useState<Record<string, boolean>>({});
  const [retryTokens, setRetryTokens] = useState<Record<string, number>>({});
  const [zoomScale, setZoomScale] = useState(1);
  const [isDragging, setIsDragging] = useState(false);
  const [naturalAspect, setNaturalAspect] = useState<Record<string, number>>({});
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [stageNode, setStageNode] = useState<HTMLDivElement | null>(null);

  const portalRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const thumbRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const gridTileRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const bindStageRef = useCallback((el: HTMLDivElement | null) => {
    stageRef.current = el;
    setStageNode(el);
  }, []);

  // Continuous scale & pan motion values for butter-smooth wheel, pinch, swipe & swipe-down dismiss
  const scaleMV = useMotionValue(1);
  const panX = useMotionValue(0);
  const panY = useMotionValue(0);
  const dismissOpacityMV = useMotionValue(1);
  const scaleRef = useRef(1);

  const activeTouchesRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStateRef = useRef<{ dist: number; startScale: number } | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);

  const pointerStateRef = useRef<{
    pointerId: number;
    pointerType: string;
    mode: 'pan' | 'swipe';
    axis: 'none' | 'x' | 'y';
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const justDraggedRef = useRef(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useModalScope(mounted && open, portalRef, panelRef, onClose);

  const count = images.length;
  const safeIndex = count > 0 ? clamp(index, 0, count - 1) : 0;
  const current = count > 0 ? images[safeIndex] : undefined;
  const effectiveMode: ViewerMode = count > 1 ? viewMode : 'single';

  // Sync view mode when viewer opens
  useLayoutEffect(() => {
    if (!open) return;
    const startInGrid = count > 1 && initialMode === 'grid';
    setViewMode(startInGrid ? 'grid' : 'single');
    setHighlightActiveInGrid(false);
  }, [open, initialMode, count, title]);

  // Directional slide tracking (BeUI LightboxFrame pattern)
  const [navTrack, setNavTrack] = useState<{
    session: string;
    index: number;
    direction: -1 | 1;
  }>({ session: '', index: safeIndex, direction: 1 });

  const sessionKey = open && current ? `${title}_${safeIndex}_${current.id}_${current.src}` : '';
  const direction: -1 | 1 =
    navTrack.session !== sessionKey
      ? safeIndex < navTrack.index
        ? -1
        : 1
      : navTrack.direction;

  if (open && current && navTrack.session !== sessionKey) {
    setNavTrack({ session: sessionKey, index: safeIndex, direction });
  }

  const getPanLimits = useCallback((targetScale: number) => {
    const stage = stageRef.current;
    const img = imgRef.current;
    if (!stage || !img || targetScale <= 1.005) {
      return { maxX: 0, maxY: 0 };
    }
    const baseW = img.clientWidth || 0;
    const baseH = img.clientHeight || 0;
    const stageW = stage.clientWidth || 0;
    const stageH = stage.clientHeight || 0;
    return {
      maxX: Math.max(0, (baseW * targetScale - stageW) / 2),
      maxY: Math.max(0, (baseH * targetScale - stageH) / 2),
    };
  }, []);

  const applyTransform = useCallback(
    (
      nextScaleRaw: number,
      nextXRaw: number,
      nextYRaw: number,
      mode: 'spring' | 'wheel' | 'instant' = 'spring',
    ) => {
      const snappedScale = nextScaleRaw < 1.03 ? 1 : clamp(nextScaleRaw, MIN_SCALE, MAX_SCALE);
      const { maxX, maxY } = getPanLimits(snappedScale);
      const clampedX = snappedScale <= 1 ? 0 : clamp(nextXRaw, -maxX, maxX);
      const clampedY = snappedScale <= 1 ? 0 : clamp(nextYRaw, -maxY, maxY);

      scaleRef.current = snappedScale;
      setZoomScale(snappedScale);

      if (reduce || mode === 'instant') {
        scaleMV.set(snappedScale);
        panX.set(clampedX);
        panY.set(clampedY);
        return;
      }

      const transition = mode === 'wheel' ? WHEEL_SPRING : SPRING_LAYOUT;
      animate(scaleMV, snappedScale, transition);
      animate(panX, clampedX, transition);
      animate(panY, clampedY, transition);
    },
    [getPanLimits, panX, panY, reduce, scaleMV],
  );

  const zoomAtPoint = useCallback(
    (
      targetScaleRaw: number,
      clientX?: number,
      clientY?: number,
      mode: 'spring' | 'wheel' = 'spring',
    ) => {
      const prevScale = scaleRef.current;
      const nextScale = targetScaleRaw < 1.03 ? 1 : clamp(targetScaleRaw, MIN_SCALE, MAX_SCALE);
      if (Math.abs(nextScale - prevScale) < 0.004 && nextScale === prevScale) return;

      if (nextScale <= 1) {
        applyTransform(1, 0, 0, mode);
        return;
      }

      const ratio = nextScale / prevScale;
      let nextX = panX.get() * ratio;
      let nextY = panY.get() * ratio;

      if (clientX !== undefined && clientY !== undefined && stageRef.current) {
        const rect = stageRef.current.getBoundingClientRect();
        const relX = clientX - (rect.left + rect.width / 2);
        const relY = clientY - (rect.top + rect.height / 2);
        nextX = (panX.get() - relX) * ratio + relX;
        nextY = (panY.get() - relY) * ratio + relY;
      }

      applyTransform(nextScale, nextX, nextY, mode);
    },
    [applyTransform, panX, panY],
  );

  // Reset zoom & pan whenever image switches, mode toggles, or viewer opens/closes
  useLayoutEffect(() => {
    scaleRef.current = 1;
    setZoomScale(1);
    setIsDragging(false);
    scaleMV.set(1);
    panX.set(0);
    panY.set(0);
    dismissOpacityMV.set(1);
    pointerStateRef.current = null;
    activeTouchesRef.current.clear();
    pinchStateRef.current = null;
  }, [sessionKey, open, effectiveMode, panX, panY, scaleMV, dismissOpacityMV]);

  useEffect(() => {
    setFailedUrls({});
    setFallbackActive({});
    setLoadedUrls({});
    setRetryTokens({});
  }, [title, images]);

  const resolveImageSrc = useCallback(
    (img: FullscreenViewerImage): string =>
      fallbackActive[img.id] && img.fallbackSrc ? img.fallbackSrc : img.src,
    [fallbackActive],
  );

  const handleImageError = useCallback(
    (img: FullscreenViewerImage) => {
      if (img.fallbackSrc && !fallbackActive[img.id] && img.fallbackSrc !== img.src) {
        setFallbackActive((prev) => ({ ...prev, [img.id]: true }));
        return;
      }
      setFailedUrls((prev) => ({ ...prev, [img.id]: true }));
    },
    [fallbackActive],
  );

  // Measure stage dimensions & keep pan clamped on viewport resize
  useEffect(() => {
    if (!open || effectiveMode !== 'single' || !stageNode) return;
    const updateSize = () => {
      const cs = window.getComputedStyle(stageNode);
      const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      setStageSize({
        w: Math.max(120, stageNode.clientWidth - padX),
        h: Math.max(120, stageNode.clientHeight - padY),
      });
      if (scaleRef.current > 1) {
        const { maxX, maxY } = getPanLimits(scaleRef.current);
        panX.set(clamp(panX.get(), -maxX, maxX));
        panY.set(clamp(panY.get(), -maxY, maxY));
      }
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(stageNode);
    return () => observer.disconnect();
  }, [open, effectiveMode, stageNode, getPanLimits, panX, panY]);

  // Scroll active thumbnail into view in single mode
  useEffect(() => {
    if (!open || effectiveMode !== 'single' || count <= 1) return;
    const node = thumbRefs.current[safeIndex];
    node?.scrollIntoView?.({
      inline: 'nearest',
      block: 'nearest',
      behavior: reduce ? 'auto' : 'smooth',
    });
  }, [open, effectiveMode, safeIndex, count, reduce]);

  // When returning from single view to grid view, scroll the active tile cleanly into sight
  useEffect(() => {
    if (!open || effectiveMode !== 'grid' || !highlightActiveInGrid) return;
    const raf = window.requestAnimationFrame(() => {
      const node = gridTileRefs.current[safeIndex];
      node?.scrollIntoView?.({
        block: 'nearest',
        inline: 'nearest',
        behavior: reduce ? 'auto' : 'smooth',
      });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, effectiveMode, highlightActiveInGrid, safeIndex, reduce]);

  const navigate = useCallback(
    (nextIdx: number) => {
      if (count <= 1) return;
      const wrapped = ((nextIdx % count) + count) % count;
      if (wrapped === safeIndex) return;
      playTick();
      onChangeIndex(wrapped);
    },
    [count, onChangeIndex, playTick, safeIndex],
  );

  const switchToGrid = useCallback(() => {
    if (count <= 1) return;
    playTick();
    setHighlightActiveInGrid(true);
    setViewMode('grid');
  }, [count, playTick]);

  const switchToSingle = useCallback(
    (targetIdx?: number) => {
      playTick();
      if (typeof targetIdx === 'number' && targetIdx !== safeIndex) {
        onChangeIndex(clamp(targetIdx, 0, Math.max(0, count - 1)));
      }
      setViewMode('single');
    },
    [count, onChangeIndex, playTick, safeIndex],
  );

  // Non-passive wheel & trackpad-pinch listener on the fullscreen stage (single mode only)
  useEffect(() => {
    if (!open || effectiveMode !== 'single' || !stageNode) return;

    const onWheel = (event: WheelEvent) => {
      // Allow horizontal scrolling if pointer is inside thumbnail rail
      if (event.target instanceof Element && event.target.closest('.sw-iv-thumb-rail')) {
        return;
      }
      event.preventDefault();
      if (!current || failedUrls[current.id]) return;

      // Normalize deltaMode (lines vs pixels)
      const unitScale =
        event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight * 0.6 : 1;
      const dy = event.deltaY * unitScale;
      if (Math.abs(dy) < 0.01) return;

      // macOS trackpad pinch sets ctrlKey=true with smaller deltaY values
      const sensitivity = event.ctrlKey ? 0.012 : 0.0024;
      const factor = Math.exp(-dy * sensitivity);
      const nextScale = scaleRef.current * factor;
      zoomAtPoint(nextScale, event.clientX, event.clientY, 'wheel');
    };

    stageNode.addEventListener('wheel', onWheel, { passive: false });
    return () => stageNode.removeEventListener('wheel', onWheel);
  }, [open, effectiveMode, stageNode, current, failedUrls, zoomAtPoint]);

  // Keyboard shortcuts: G toggles grid/single; in single mode arrows/zoom/Home/End
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (
        e.target instanceof Element &&
        e.target.closest('input, textarea, select, [contenteditable="true"]')
      ) {
        return;
      }

      if ((e.key === 'g' || e.key === 'G') && count > 1) {
        e.preventDefault();
        if (effectiveMode === 'grid') {
          switchToSingle();
        } else {
          switchToGrid();
        }
        return;
      }

      if (effectiveMode !== 'single') return;

      const isZoomed = scaleRef.current > 1.02;
      if (isZoomed && !e.shiftKey) {
        const step = 64;
        const dx = e.key === 'ArrowLeft' ? step : e.key === 'ArrowRight' ? -step : 0;
        const dy = e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0;
        if (dx || dy) {
          e.preventDefault();
          applyTransform(scaleRef.current, panX.get() + dx, panY.get() + dy, 'wheel');
          return;
        }
      }

      if (count > 1) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          navigate(safeIndex - 1);
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          navigate(safeIndex + 1);
          return;
        }
        if (e.key === 'Home') {
          e.preventDefault();
          navigate(0);
          return;
        }
        if (e.key === 'End') {
          e.preventDefault();
          navigate(count - 1);
          return;
        }
      }

      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        playTick();
        zoomAtPoint(scaleRef.current + ZOOM_STEP, undefined, undefined, 'spring');
      } else if (e.key === '-') {
        e.preventDefault();
        playTick();
        zoomAtPoint(scaleRef.current - ZOOM_STEP, undefined, undefined, 'spring');
      } else if (e.key === '0') {
        e.preventDefault();
        playTick();
        applyTransform(1, 0, 0, 'spring');
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    open,
    effectiveMode,
    count,
    safeIndex,
    navigate,
    switchToGrid,
    switchToSingle,
    applyTransform,
    zoomAtPoint,
    panX,
    panY,
    playTick,
  ]);

  const currentResolvedSrc = current ? resolveImageSrc(current) : '';
  const isCurrentBroken = !current || Boolean(failedUrls[current.id]);
  const retryCount = current ? retryTokens[current.id] ?? 0 : 0;
  const isZoomed = zoomScale > 1.02;
  const zoomPct = Math.round(zoomScale * 100);

  // Fit-to-stage dimensions (BeUI ImageViewer full-bleed stage fitting so even compact images fill the viewport cleanly)
  const currentRatio = current ? naturalAspect[current.id] : undefined;
  let fittedBoxStyle: React.CSSProperties | undefined;
  if (stageSize.w > 0 && stageSize.h > 0 && currentRatio && Number.isFinite(currentRatio)) {
    const availW = stageSize.w * 0.96;
    const availH = stageSize.h * 0.96;
    const stageRatio = availW / availH;
    const fitW = currentRatio > stageRatio ? availW : availH * currentRatio;
    const fitH = currentRatio > stageRatio ? availW / currentRatio : availH;
    fittedBoxStyle = {
      width: `${Math.round(fitW)}px`,
      height: `${Math.round(fitH)}px`,
    };
  }

  const handleRetryCurrent = () => {
    if (!current) return;
    setFailedUrls((prev) => {
      const next = { ...prev };
      delete next[current.id];
      return next;
    });
    setRetryTokens((prev) => ({ ...prev, [current.id]: (prev[current.id] ?? 0) + 1 }));
  };

  if (!mounted) return null;

  return createPortal(
    <div ref={portalRef}>
      <AnimatePresence>
        {open && current && (
          <PresenceGate>
            {({ isPresent, gate }) => (
              <>
                {/* Fullscreen cinema backdrop */}
                <motion.div
                  {...gate}
                  aria-hidden="true"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  style={{ opacity: dismissOpacityMV }}
                  transition={{ duration: reduce ? 0.1 : 0.2, ease: EASE_OUT }}
                  className="sw-iv-backdrop"
                />

                <div inert={!isPresent} className="sw-iv-shell">
                  <motion.div
                    {...gate}
                    ref={panelRef}
                    role="dialog"
                    aria-modal="true"
                    aria-label={`${title} 图集全屏预览`}
                    tabIndex={-1}
                    initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.985 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.985 }}
                    transition={{ duration: reduce ? 0.1 : 0.2, ease: EASE_OUT }}
                    className="sw-iv-dialog"
                  >
                    <span className="sr-only" aria-live="polite" aria-atomic="true">
                      {effectiveMode === 'grid'
                        ? `${title} 图集网格总览，共 ${count} 张`
                        : `第 ${safeIndex + 1} 张${current.isCover ? '（封面）' : ''}，共 ${count} 张，缩放 ${zoomPct}%${
                            current.caption ? `，${current.caption}` : ''
                          }`}
                    </span>

                    {/* Top Fullscreen Chrome Bar */}
                    <header className="sw-iv-header" data-iv-chrome="true">
                      <div className="sw-iv-header-left">
                        <h2 className="sw-iv-title">{title}</h2>
                        {effectiveMode === 'single' && current.isCover && (
                          <span className="sw-iv-cover-pill">封面</span>
                        )}
                        {(effectiveMode === 'grid' || count > 1) && (
                          <span className="sw-iv-counter tabular-nums">
                            {effectiveMode === 'grid' ? `共 ${count} 张` : `${safeIndex + 1} / ${count}`}
                          </span>
                        )}
                      </div>

                      <div className="sw-iv-header-right">
                        {effectiveMode === 'single' && !isCurrentBroken && (
                          <div className="sw-iv-zoom-group" role="group" aria-label="缩放控制">
                            <motion.button
                              type="button"
                              className="sw-iv-zoom-step"
                              aria-label="缩小"
                              disabled={zoomScale <= MIN_SCALE + 0.01}
                              whileTap={reduce ? undefined : { scale: 0.9 }}
                              transition={SPRING_PRESS}
                              onClick={() => {
                                playTick();
                                zoomAtPoint(scaleRef.current - ZOOM_STEP, undefined, undefined, 'spring');
                              }}
                            >
                              <Minus className="size-3.5" strokeWidth={2} aria-hidden="true" />
                            </motion.button>

                            <button
                              type="button"
                              className="sw-iv-zoom-readout tabular-nums"
                              aria-label={isZoomed ? `当前缩放 ${zoomPct}%，点击还原 100%` : '当前缩放 100%'}
                              disabled={!isZoomed}
                              onClick={() => {
                                playTick();
                                applyTransform(1, 0, 0, 'spring');
                              }}
                            >
                              {zoomPct}%
                            </button>

                            <motion.button
                              type="button"
                              className="sw-iv-zoom-step"
                              aria-label="放大"
                              disabled={zoomScale >= MAX_SCALE - 0.01}
                              whileTap={reduce ? undefined : { scale: 0.9 }}
                              transition={SPRING_PRESS}
                              onClick={() => {
                                playTick();
                                zoomAtPoint(scaleRef.current + ZOOM_STEP, undefined, undefined, 'spring');
                              }}
                            >
                              <Plus className="size-3.5" strokeWidth={2} aria-hidden="true" />
                            </motion.button>

                            {isZoomed && (
                              <motion.button
                                type="button"
                                className="sw-iv-zoom-reset"
                                aria-label="重置缩放"
                                initial={{ opacity: 0, scale: 0.85 }}
                                animate={{ opacity: 1, scale: 1 }}
                                exit={{ opacity: 0, scale: 0.85 }}
                                whileTap={reduce ? undefined : { scale: 0.9 }}
                                transition={SPRING_PRESS}
                                onClick={() => {
                                  playTick();
                                  applyTransform(1, 0, 0, 'spring');
                                }}
                              >
                                <RotateCcw className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
                              </motion.button>
                            )}
                          </div>
                        )}

                        {count > 1 && (
                          <motion.button
                            type="button"
                            className="sw-iv-mode-btn"
                            data-active={effectiveMode === 'grid' ? 'true' : undefined}
                            aria-label={effectiveMode === 'grid' ? '返回单图预览' : '网格总览'}
                            aria-pressed={effectiveMode === 'grid'}
                            whileTap={reduce ? undefined : { scale: 0.94 }}
                            transition={SPRING_PRESS}
                            onClick={() => {
                              if (effectiveMode === 'grid') {
                                switchToSingle();
                              } else {
                                switchToGrid();
                              }
                            }}
                          >
                            {effectiveMode === 'grid' ? (
                              <>
                                <ImageIcon className="size-4" strokeWidth={1.75} aria-hidden="true" />
                                <span className="sw-iv-mode-label">单图</span>
                              </>
                            ) : (
                              <>
                                <LayoutGrid className="size-4" strokeWidth={1.75} aria-hidden="true" />
                                <span className="sw-iv-mode-label">全部</span>
                              </>
                            )}
                          </motion.button>
                        )}

                        <motion.button
                          type="button"
                          className="sw-iv-close-btn"
                          aria-label="关闭全屏预览"
                          whileTap={reduce ? undefined : { scale: 0.92 }}
                          transition={SPRING_PRESS}
                          onClick={onClose}
                        >
                          <X className="size-5" strokeWidth={1.75} aria-hidden="true" />
                        </motion.button>
                      </div>
                    </header>

                    <AnimatePresence mode="wait" initial={false}>
                      {effectiveMode === 'grid' ? (
                        <motion.div
                          key="iv-grid-view"
                          className="sw-iv-grid-stage"
                          initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.988 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.988 }}
                          transition={{ duration: reduce ? 0.08 : 0.16, ease: EASE_OUT }}
                          onClick={(e) => {
                            if (
                              e.target instanceof Element &&
                              !e.target.closest('button, img')
                            ) {
                              onClose();
                            }
                          }}
                        >
                          <div className="sw-iv-grid" role="list" aria-label={`${title} 全部图片`}>
                            {images.map((img, idx) => {
                              const broken = Boolean(failedUrls[img.id]);
                              const imgSrc = resolveImageSrc(img);
                              const isActiveTile = highlightActiveInGrid && idx === safeIndex;
                              return (
                                <motion.button
                                  key={`${img.id}_${idx}`}
                                  ref={(el) => {
                                    gridTileRefs.current[idx] = el;
                                  }}
                                  type="button"
                                  role="listitem"
                                  className="sw-iv-grid-tile"
                                  data-active={isActiveTile ? 'true' : undefined}
                                  data-broken={broken ? 'true' : undefined}
                                  aria-label={`查看大图：第 ${idx + 1} 张${
                                    img.isCover ? '（封面）' : ''
                                  }${img.caption ? `，${img.caption}` : ''}，共 ${count} 张`}
                                  whileTap={reduce ? undefined : { scale: 0.97 }}
                                  transition={SPRING_PRESS}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    switchToSingle(idx);
                                  }}
                                >
                                  {broken ? (
                                    <span className="sw-iv-grid-broken" aria-hidden="true">
                                      <ImageOff className="size-5" strokeWidth={1.5} />
                                    </span>
                                  ) : (
                                    <img
                                      src={imgSrc}
                                      alt=""
                                      loading="lazy"
                                      decoding="async"
                                      draggable={false}
                                      onError={() => handleImageError(img)}
                                    />
                                  )}
                                  {img.isCover && (
                                    <span className="sw-iv-grid-cover-badge">封面</span>
                                  )}
                                  {img.caption && (
                                    <span className="sw-iv-grid-cap-scrim" aria-hidden="true">
                                      <span className="sw-iv-grid-cap-text">{img.caption}</span>
                                    </span>
                                  )}
                                </motion.button>
                              );
                            })}
                          </div>
                        </motion.div>
                      ) : (
                        <motion.div
                          key="iv-single-view"
                          className="sw-iv-single-body"
                          initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.988 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.988 }}
                          transition={{ duration: reduce ? 0.08 : 0.16, ease: EASE_OUT }}
                        >
                          {/* Fullscreen Interactive Stage */}
                          <div
                            ref={bindStageRef}
                            className="sw-iv-stage"
                            data-zoomed={isZoomed ? 'true' : undefined}
                            data-dragging={isDragging ? 'true' : undefined}
                            onClick={(e) => {
                              // Clicking empty dark stage area closes viewer (ignore drags & buttons/image)
                              if (justDraggedRef.current) {
                                justDraggedRef.current = false;
                                return;
                              }
                              if (
                                e.target instanceof Element &&
                                !e.target.closest('img, button, [data-iv-chrome="true"], .sw-iv-fallback')
                              ) {
                                onClose();
                              }
                            }}
                          >
                            {isCurrentBroken ? (
                              <div className="sw-iv-fallback" role="status">
                                <ImageOff className="size-7 opacity-70" strokeWidth={1.5} aria-hidden="true" />
                                <span>图片加载失败</span>
                                <button
                                  type="button"
                                  className="sw-iv-retry-btn"
                                  onClick={handleRetryCurrent}
                                >
                                  <RotateCw className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                                  <span>重新加载</span>
                                </button>
                              </div>
                            ) : (
                              <div className="sw-iv-viewport">
                                <AnimatePresence initial={false} custom={{ direction, reduce }}>
                                  <motion.div
                                    key={`${current.id}_${safeIndex}_${retryCount}`}
                                    className="sw-iv-slide-layer"
                                    custom={{ direction, reduce }}
                                    variants={imageSwapVariants}
                                    initial="enter"
                                    animate="visible"
                                    exit="exit"
                                  >
                                    {!loadedUrls[current.id] && (
                                      <div className="sw-iv-img-shimmer" aria-hidden="true" />
                                    )}
                                    <motion.img
                                      ref={imgRef}
                                      src={currentResolvedSrc}
                                      alt={current.alt}
                                      draggable={false}
                                      className="sw-iv-img"
                                      data-loaded={loadedUrls[current.id] ? 'true' : 'false'}
                                      style={{
                                        ...fittedBoxStyle,
                                        scale: scaleMV,
                                        x: panX,
                                        y: panY,
                                        touchAction: 'none',
                                        cursor: isDragging
                                          ? 'grabbing'
                                          : isZoomed
                                            ? 'zoom-out'
                                            : 'zoom-in',
                                      }}
                                      onLoad={(e) => {
                                        const el = e.currentTarget;
                                        setLoadedUrls((prev) =>
                                          prev[current.id] ? prev : { ...prev, [current.id]: true },
                                        );
                                        if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                                          const ratio = el.naturalWidth / el.naturalHeight;
                                          setNaturalAspect((prev) =>
                                            prev[current.id] === ratio
                                              ? prev
                                              : { ...prev, [current.id]: ratio },
                                          );
                                        }
                                      }}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                      }}
                                      onPointerDown={(e) => {
                                        if (e.pointerType === 'mouse' && e.button !== 0) return;
                                        e.stopPropagation();
                                        try {
                                          e.currentTarget.setPointerCapture(e.pointerId);
                                        } catch {
                                          // ignore capture errors on synthetic events
                                        }

                                        if (e.pointerType === 'touch') {
                                          activeTouchesRef.current.set(e.pointerId, {
                                            x: e.clientX,
                                            y: e.clientY,
                                          });
                                          if (activeTouchesRef.current.size === 2) {
                                            const pts = [...activeTouchesRef.current.values()];
                                            pinchStateRef.current = {
                                              dist: Math.max(
                                                12,
                                                Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
                                              ),
                                              startScale: scaleRef.current,
                                            };
                                            pointerStateRef.current = null;
                                            return;
                                          }
                                        }

                                        if (!e.isPrimary) return;
                                        const zoomedNow = scaleRef.current > 1.02;
                                        pointerStateRef.current = {
                                          pointerId: e.pointerId,
                                          pointerType: e.pointerType,
                                          mode: zoomedNow ? 'pan' : 'swipe',
                                          axis: 'none',
                                          startX: e.clientX,
                                          startY: e.clientY,
                                          originX: panX.get(),
                                          originY: panY.get(),
                                          moved: false,
                                        };
                                      }}
                                      onPointerMove={(e) => {
                                        if (
                                          e.pointerType === 'touch' &&
                                          activeTouchesRef.current.has(e.pointerId)
                                        ) {
                                          activeTouchesRef.current.set(e.pointerId, {
                                            x: e.clientX,
                                            y: e.clientY,
                                          });
                                          if (
                                            activeTouchesRef.current.size === 2 &&
                                            pinchStateRef.current
                                          ) {
                                            const pts = [...activeTouchesRef.current.values()];
                                            const dist = Math.hypot(
                                              pts[0].x - pts[1].x,
                                              pts[0].y - pts[1].y,
                                            );
                                            const midX = (pts[0].x + pts[1].x) / 2;
                                            const midY = (pts[0].y + pts[1].y) / 2;
                                            const nextScale =
                                              pinchStateRef.current.startScale *
                                              (dist / pinchStateRef.current.dist);
                                            zoomAtPoint(nextScale, midX, midY, 'wheel');
                                            return;
                                          }
                                        }

                                        const ptr = pointerStateRef.current;
                                        if (!ptr || ptr.pointerId !== e.pointerId) return;
                                        const dx = e.clientX - ptr.startX;
                                        const dy = e.clientY - ptr.startY;
                                        if (!ptr.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
                                          ptr.moved = true;
                                          if (ptr.mode === 'pan') setIsDragging(true);
                                        }
                                        if (!ptr.moved) return;

                                        if (ptr.mode === 'pan') {
                                          const { maxX, maxY } = getPanLimits(scaleRef.current);
                                          panX.set(clamp(ptr.originX + dx, -maxX, maxX));
                                          panY.set(clamp(ptr.originY + dy, -maxY, maxY));
                                          return;
                                        }

                                        // Live drag-following swipe (horizontal paging or downward dismiss at 1x)
                                        if (ptr.axis === 'none' && Math.hypot(dx, dy) > 8) {
                                          if (Math.abs(dx) >= Math.abs(dy) && count > 1) {
                                            ptr.axis = 'x';
                                          } else if (dy > 0) {
                                            ptr.axis = 'y';
                                          }
                                        }
                                        if (ptr.axis === 'x') {
                                          panX.set(dx * 0.85);
                                        } else if (ptr.axis === 'y') {
                                          const clampedY = Math.max(0, dy * 0.88);
                                          panY.set(clampedY);
                                          dismissOpacityMV.set(clamp(1 - clampedY / 320, 0.35, 1));
                                        }
                                      }}
                                      onPointerUp={(e) => {
                                        if (e.pointerType === 'touch') {
                                          activeTouchesRef.current.delete(e.pointerId);
                                          if (pinchStateRef.current) {
                                            if (activeTouchesRef.current.size < 2) {
                                              pinchStateRef.current = null;
                                              if (scaleRef.current < 1.05) {
                                                applyTransform(1, 0, 0, 'spring');
                                              }
                                            }
                                            return;
                                          }
                                        }

                                        const ptr = pointerStateRef.current;
                                        if (!ptr || ptr.pointerId !== e.pointerId) return;
                                        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                                          e.currentTarget.releasePointerCapture(e.pointerId);
                                        }
                                        pointerStateRef.current = null;
                                        setIsDragging(false);

                                        const dx = e.clientX - ptr.startX;
                                        const dy = e.clientY - ptr.startY;

                                        if (ptr.mode === 'pan') {
                                          if (ptr.moved) {
                                            justDraggedRef.current = true;
                                            window.setTimeout(() => {
                                              justDraggedRef.current = false;
                                            }, 120);
                                          } else if (ptr.pointerType === 'touch') {
                                            const now = Date.now();
                                            const prev = lastTapRef.current;
                                            if (
                                              prev &&
                                              now - prev.time < 280 &&
                                              Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 32
                                            ) {
                                              lastTapRef.current = null;
                                              playTick();
                                              applyTransform(1, 0, 0, 'spring');
                                            } else {
                                              lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };
                                            }
                                          } else {
                                            playTick();
                                            applyTransform(1, 0, 0, 'spring');
                                          }
                                          return;
                                        }

                                        // mode === 'swipe' (at 100%)
                                        if (ptr.axis === 'y') {
                                          if (dy > 84) {
                                            dismissOpacityMV.set(1);
                                            onClose();
                                            return;
                                          }
                                          if (reduce) {
                                            panY.set(0);
                                            dismissOpacityMV.set(1);
                                          } else {
                                            animate(panY, 0, SPRING_LAYOUT);
                                            animate(dismissOpacityMV, 1, SPRING_LAYOUT);
                                          }
                                          return;
                                        }

                                        if (
                                          count > 1 &&
                                          Math.abs(dx) > 52 &&
                                          Math.abs(dx) > Math.abs(dy) * 1.25
                                        ) {
                                          panX.set(0);
                                          navigate(dx < 0 ? safeIndex + 1 : safeIndex - 1);
                                        } else if (ptr.axis === 'x') {
                                          if (reduce) panX.set(0);
                                          else animate(panX, 0, SPRING_LAYOUT);
                                        } else if (!ptr.moved) {
                                          if (ptr.pointerType === 'touch') {
                                            const now = Date.now();
                                            const prev = lastTapRef.current;
                                            if (
                                              prev &&
                                              now - prev.time < 280 &&
                                              Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 32
                                            ) {
                                              lastTapRef.current = null;
                                              playTick();
                                              zoomAtPoint(CLICK_ZOOM_SCALE, e.clientX, e.clientY, 'spring');
                                            } else {
                                              lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };
                                            }
                                          } else {
                                            playTick();
                                            zoomAtPoint(CLICK_ZOOM_SCALE, e.clientX, e.clientY, 'spring');
                                          }
                                        }
                                      }}
                                      onPointerCancel={(e) => {
                                        activeTouchesRef.current.delete(e.pointerId);
                                        pinchStateRef.current = null;
                                        pointerStateRef.current = null;
                                        setIsDragging(false);
                                        if (scaleRef.current <= 1.02) {
                                          panX.set(0);
                                          panY.set(0);
                                          dismissOpacityMV.set(1);
                                        }
                                      }}
                                      onError={() => handleImageError(current)}
                                    />
                                  </motion.div>
                                </AnimatePresence>
                              </div>
                            )}

                            {/* Generous Left / Right Full-Height Side Navigation Zones */}
                            {count > 1 && (
                              <>
                                <button
                                  type="button"
                                  className="sw-iv-nav-zone sw-iv-nav-zone--prev"
                                  aria-label="上一张"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    navigate(safeIndex - 1);
                                  }}
                                >
                                  <motion.span
                                    className="sw-iv-nav-circle"
                                    whileTap={reduce ? undefined : { scale: 0.9 }}
                                    transition={SPRING_PRESS}
                                    aria-hidden="true"
                                  >
                                    <ChevronLeft className="size-5" strokeWidth={1.85} />
                                  </motion.span>
                                </button>

                                <button
                                  type="button"
                                  className="sw-iv-nav-zone sw-iv-nav-zone--next"
                                  aria-label="下一张"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    navigate(safeIndex + 1);
                                  }}
                                >
                                  <motion.span
                                    className="sw-iv-nav-circle"
                                    whileTap={reduce ? undefined : { scale: 0.9 }}
                                    transition={SPRING_PRESS}
                                    aria-hidden="true"
                                  >
                                    <ChevronRight className="size-5" strokeWidth={1.85} />
                                  </motion.span>
                                </button>
                              </>
                            )}
                          </div>

                          {/* Bottom Caption + Spring Thumbnail Strip */}
                          {(current.caption || count > 1) && (
                            <footer className="sw-iv-footer" data-iv-chrome="true">
                              {current.caption && (
                                <div className="sw-iv-caption-row">
                                  <AnimatePresence mode="wait" initial={false}>
                                    <motion.p
                                      key={`cap_${safeIndex}_${current.caption}`}
                                      className="sw-iv-caption"
                                      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 4 }}
                                      animate={{ opacity: 1, y: 0 }}
                                      exit={reduce ? { opacity: 0 } : { opacity: 0, y: -3 }}
                                      transition={reduce ? { duration: 0.08 } : SPRING_SWAP}
                                    >
                                      {current.caption}
                                    </motion.p>
                                  </AnimatePresence>
                                </div>
                              )}

                              {count > 1 && (
                                <LayoutGroup id="sw-iv-thumbs">
                                  <div className="sw-iv-thumb-rail">
                                    <div className="sw-iv-thumb-track">
                                      {images.map((img, idx) => {
                                        const broken = Boolean(failedUrls[img.id]);
                                        const imgSrc = resolveImageSrc(img);
                                        const isActive = idx === safeIndex;
                                        return (
                                          <motion.button
                                            key={`${img.id}_${idx}`}
                                            ref={(el) => {
                                              thumbRefs.current[idx] = el;
                                            }}
                                            type="button"
                                            className={cn('sw-iv-thumb-btn')}
                                            data-broken={broken ? 'true' : undefined}
                                            aria-label={
                                              broken
                                                ? `切换到第 ${idx + 1} 张（加载失败）`
                                                : `切换到第 ${idx + 1} 张${img.isCover ? '（封面）' : ''}${
                                                    img.caption ? `：${img.caption}` : ''
                                                  }`
                                            }
                                            aria-pressed={isActive}
                                            whileTap={reduce ? undefined : { scale: 0.94 }}
                                            transition={SPRING_PRESS}
                                            onClick={() => navigate(idx)}
                                          >
                                            <span className="sw-iv-thumb-inner">
                                              {broken ? (
                                                <span className="sw-lightbox-thumb-broken" aria-hidden="true">
                                                  <ImageOff className="size-4" strokeWidth={1.6} />
                                                </span>
                                              ) : (
                                                <img
                                                  src={imgSrc}
                                                  alt=""
                                                  draggable={false}
                                                  onError={() => handleImageError(img)}
                                                />
                                              )}
                                              {img.isCover && (
                                                <span className="sw-lightbox-thumb-cover-dot" aria-hidden="true" />
                                              )}
                                            </span>
                                            {isActive && (
                                              <motion.span
                                                layoutId="sw-iv-thumb-ring"
                                                className="sw-iv-thumb-ring"
                                                transition={reduce ? { duration: 0 } : SPRING_LAYOUT}
                                                aria-hidden="true"
                                              />
                                            )}
                                          </motion.button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                </LayoutGroup>
                              )}
                            </footer>
                          )}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                </div>
              </>
            )}
          </PresenceGate>
        )}
      </AnimatePresence>
    </div>,
    document.body,
  );
};
