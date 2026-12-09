"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Bold,
  ChevronDown,
  Code,
  Italic,
  Strikethrough,
} from 'lucide-react';
import { Tooltip } from '@/components/motion/tooltip';
import {
  EDITOR_BG_COLORS,
  EDITOR_TEXT_COLORS,
  applyInlineFormat,
  applySelectionColor,
  blockHtmlOrEscapedText,
  extractPlainTextFromHtml,
  queryActiveFormatState,
  sanitizeInlineHtml,
  type ActiveFormatState,
} from '@/lib/richText';
import type { HeadingLevel, TextualDocBlock } from '../../domain/types';

/* ============================================================
   Caret & Rich HTML Range Helpers
   ============================================================ */

export function focusEditableElement(
  el: HTMLDivElement | null | undefined,
  position: 'start' | 'end' | number = 'end',
): void {
  if (!el) return;
  el.focus({ preventScroll: false });
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();

  if (position === 'start' || position === 0) {
    range.selectNodeContents(el);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    return;
  }

  if (position === 'end') {
    range.selectNodeContents(el);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
    return;
  }

  // Place caret at specific character offset across child text nodes
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let remaining = Math.max(0, position);
  let current = walker.nextNode();
  while (current) {
    const len = (current.textContent || '').length;
    if (remaining <= len) {
      range.setStart(current, remaining);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }
    remaining -= len;
    current = walker.nextNode();
  }
  range.selectNodeContents(el);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

export function isCaretAtStart(el: HTMLDivElement): boolean {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return false;
  const range = sel.getRangeAt(0);
  if (!el.contains(range.startContainer)) return false;
  const pre = document.createRange();
  pre.selectNodeContents(el);
  pre.setEnd(range.startContainer, range.startOffset);
  return pre.toString().length === 0;
}

export function isCaretAtEnd(el: HTMLDivElement): boolean {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return false;
  const range = sel.getRangeAt(0);
  if (!el.contains(range.endContainer)) return false;
  const post = document.createRange();
  post.selectNodeContents(el);
  post.setStart(range.endContainer, range.endOffset);
  return post.toString().length === 0;
}

export function splitEditableAtCaret(el: HTMLDivElement): {
  beforeText: string;
  beforeHtml: string;
  afterText: string;
  afterHtml: string;
} {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) {
    const html = sanitizeInlineHtml(el.innerHTML);
    const text = extractPlainTextFromHtml(html);
    return { beforeText: text, beforeHtml: html, afterText: '', afterHtml: '' };
  }

  const range = sel.getRangeAt(0);

  const beforeRange = document.createRange();
  beforeRange.selectNodeContents(el);
  beforeRange.setEnd(range.startContainer, range.startOffset);

  const afterRange = document.createRange();
  afterRange.selectNodeContents(el);
  afterRange.setStart(range.endContainer, range.endOffset);

  const beforeDiv = document.createElement('div');
  beforeDiv.appendChild(beforeRange.cloneContents());
  const beforeHtml = sanitizeInlineHtml(beforeDiv.innerHTML);
  const beforeText = extractPlainTextFromHtml(beforeHtml);

  const afterDiv = document.createElement('div');
  afterDiv.appendChild(afterRange.cloneContents());
  const afterHtml = sanitizeInlineHtml(afterDiv.innerHTML);
  const afterText = extractPlainTextFromHtml(afterHtml);

  return { beforeText, beforeHtml, afterText, afterHtml };
}

/* ============================================================
   RichEditableBlock — IME-Safe, Caret-Stable ContentEditable
   ============================================================ */

interface RichEditableBlockProps {
  blockId?: string;
  text: string;
  html?: string;
  placeholder?: string;
  className?: string;
  style?: React.CSSProperties;
  ariaLabel: string;
  singleLine?: boolean;
  preventParagraphInsert?: boolean;
  inputRef?: (el: HTMLDivElement | null) => void;
  onChange: (next: { text: string; html: string }) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  onFocus?: () => void;
  onBlur?: () => void;
}

export const RichEditableBlock: React.FC<RichEditableBlockProps> = ({
  blockId,
  text,
  html,
  placeholder = '',
  className = '',
  style,
  ariaLabel,
  singleLine = false,
  preventParagraphInsert = false,
  inputRef,
  onChange,
  onKeyDown,
  onFocus,
  onBlur,
}) => {
  const elRef = useRef<HTMLDivElement | null>(null);
  const composingRef = useRef(false);
  const [isComposing, setIsComposing] = useState(false);
  const lastHtmlRef = useRef<string | null>(null);

  const desiredHtml = blockHtmlOrEscapedText(text, html);

  useLayoutEffect(() => {
    const el = elRef.current;
    if (!el) return;
    if (composingRef.current) return;
    if (lastHtmlRef.current === desiredHtml) return;
    // Sync DOM from external state changes (block conversions, merges, undo, initial mount)
    // Skip only if the user is actively typing matching DOM text to avoid caret jumps.
    const currentSanitized = sanitizeInlineHtml(el.innerHTML);
    if (currentSanitized !== desiredHtml) {
      el.innerHTML = desiredHtml;
    }
    lastHtmlRef.current = desiredHtml;
  }, [desiredHtml]);

  useEffect(() => {
    const el = elRef.current;
    if (!el || (!preventParagraphInsert && !singleLine)) return;
    const handleBeforeInput = (e: Event) => {
      const inputType = (e as InputEvent).inputType;
      if (
        inputType === 'insertParagraph' ||
        (singleLine && inputType === 'insertLineBreak')
      ) {
        e.preventDefault();
      }
    };
    el.addEventListener('beforeinput', handleBeforeInput);
    return () => el.removeEventListener('beforeinput', handleBeforeInput);
  }, [preventParagraphInsert, singleLine]);

  const emitChange = () => {
    const el = elRef.current;
    if (!el) return;
    const rawHtml = el.innerHTML;
    const cleanedHtml = sanitizeInlineHtml(rawHtml);
    const plain = extractPlainTextFromHtml(cleanedHtml);
    const finalText = singleLine ? plain.replace(/\r?\n/g, ' ') : plain;
    const finalHtml = cleanedHtml === '' ? '' : cleanedHtml;
    if (finalHtml === '' && rawHtml !== '' && !composingRef.current) {
      el.innerHTML = '';
    }
    if (finalText) {
      delete el.dataset.empty;
    } else {
      el.dataset.empty = 'true';
    }
    lastHtmlRef.current = finalHtml;
    onChange({ text: finalText, html: finalHtml });
  };

  const isEmpty = !text;

  return (
    <div
      ref={(node) => {
        elRef.current = node;
        inputRef?.(node);
      }}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-multiline={!singleLine}
      aria-label={ariaLabel}
      data-rich-editable="true"
      data-rich-block-id={blockId}
      data-placeholder={placeholder}
      data-empty={isEmpty ? 'true' : undefined}
      data-composing={isComposing ? 'true' : undefined}
      className={`sw-rich-editable ${className}`.trim()}
      style={style}
      onCompositionStart={() => {
        composingRef.current = true;
        if (elRef.current) {
          elRef.current.dataset.composing = 'true';
        }
        setIsComposing(true);
      }}
      onCompositionEnd={() => {
        composingRef.current = false;
        emitChange();
        if (elRef.current) {
          delete elRef.current.dataset.composing;
        }
        setIsComposing(false);
      }}
      onInput={(e) => {
        const nativeComposing = Boolean(
          (e.nativeEvent as InputEvent | undefined)?.isComposing,
        );
        if (composingRef.current || nativeComposing) {
          composingRef.current = true;
          if (elRef.current) {
            elRef.current.dataset.composing = 'true';
          }
          if (!isComposing) setIsComposing(true);
          return;
        }
        emitChange();
      }}
      onPaste={(e) => {
        e.preventDefault();
        const plain = e.clipboardData.getData('text/plain');
        if (!plain) return;
        const normalized = singleLine ? plain.replace(/\r?\n/g, ' ') : plain;
        document.execCommand('insertText', false, normalized);
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        const mod = e.metaKey || e.ctrlKey;
        if (mod && !e.altKey) {
          const lower = e.key.toLowerCase();
          if (lower === 'b' && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            applyInlineFormat('bold');
            return;
          }
          if (lower === 'i' && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            applyInlineFormat('italic');
            return;
          }
          if (lower === 's' && e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            applyInlineFormat('strike');
            return;
          }
          if (lower === 'e' && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            applyInlineFormat('code');
            return;
          }
        }
        onKeyDown?.(e);
      }}
      onFocus={onFocus}
      onBlur={() => {
        const el = elRef.current;
        if (composingRef.current) {
          composingRef.current = false;
          if (el) delete el.dataset.composing;
          setIsComposing(false);
          emitChange();
        } else if (el) {
          const clean = sanitizeInlineHtml(el.innerHTML);
          if (el.innerHTML !== clean) {
            el.innerHTML = clean;
          }
          lastHtmlRef.current = clean;
        }
        onBlur?.();
      }}
    />
  );
};

/* ============================================================
   Floating Graphite Rich-Text Selection Bubble Toolbar
   ============================================================ */

export type TurnIntoTarget =
  | { type: 'paragraph' }
  | { type: 'heading'; level: HeadingLevel }
  | { type: 'bullet' }
  | { type: 'numbered' }
  | { type: 'todo' }
  | { type: 'quote' }
  | { type: 'callout' };

const TURN_INTO_OPTIONS: Array<{
  key: string;
  label: string;
  short: string;
  target: TurnIntoTarget;
}> = [
  { key: 'paragraph', label: '正文', short: '正文', target: { type: 'paragraph' } },
  { key: 'h1', label: '一级标题', short: 'H1', target: { type: 'heading', level: 1 } },
  { key: 'h2', label: '二级标题', short: 'H2', target: { type: 'heading', level: 2 } },
  { key: 'h3', label: '三级标题', short: 'H3', target: { type: 'heading', level: 3 } },
  { key: 'h4', label: '四级标题', short: 'H4', target: { type: 'heading', level: 4 } },
  { key: 'h5', label: '五级标题', short: 'H5', target: { type: 'heading', level: 5 } },
  { key: 'h6', label: '六级标题', short: 'H6', target: { type: 'heading', level: 6 } },
  { key: 'bullet', label: '无序列表', short: '列表', target: { type: 'bullet' } },
  { key: 'numbered', label: '有序列表', short: '编号', target: { type: 'numbered' } },
  { key: 'todo', label: '待办清单', short: '待办', target: { type: 'todo' } },
  { key: 'quote', label: '引用', short: '引用', target: { type: 'quote' } },
  { key: 'callout', label: '提示框', short: '贴士', target: { type: 'callout' } },
];

function getBlockTypeShortLabel(block: TextualDocBlock | null): string {
  if (!block) return '正文';
  if (block.type === 'heading') return `H${block.level ?? 2}`;
  if (block.type === 'bullet') return '列表';
  if (block.type === 'numbered') return '编号';
  if (block.type === 'todo') return '待办';
  if (block.type === 'quote') return '引用';
  if (block.type === 'callout') return '贴士';
  return '正文';
}

interface BubbleToolbarProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
  disabled?: boolean;
  getBlockById: (id: string) => TextualDocBlock | null;
  onTurnInto: (blockId: string, target: TurnIntoTarget) => void;
}

export const RichTextBubbleToolbar: React.FC<BubbleToolbarProps> = ({
  containerRef,
  disabled = false,
  getBlockById,
  onTurnInto,
}) => {
  const [pos, setPos] = useState<{
    x: number;
    y: number;
    flipped: boolean;
    blockId: string | null;
  } | null>(null);
  const [formats, setFormats] = useState<ActiveFormatState>({
    bold: false,
    italic: false,
    strike: false,
    code: false,
    textColor: '',
    bgColor: '',
  });
  const [openPanel, setOpenPanel] = useState<'none' | 'turnInto' | 'color'>('none');
  const toolbarRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (disabled) {
      setPos(null);
      setOpenPanel('none');
      return undefined;
    }

    const syncSelection = () => {
      const container = containerRef.current;
      if (!container) {
        setPos(null);
        return;
      }
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
        setPos(null);
        setOpenPanel('none');
        return;
      }
      const text = sel.toString();
      if (!text.trim()) {
        setPos(null);
        setOpenPanel('none');
        return;
      }

      const range = sel.getRangeAt(0);
      const commonEl =
        range.commonAncestorContainer instanceof HTMLElement
          ? range.commonAncestorContainer
          : range.commonAncestorContainer.parentElement;
      const editableRoot = commonEl?.closest<HTMLElement>('[data-rich-editable="true"]');
      if (!editableRoot || !container.contains(editableRoot)) {
        setPos(null);
        setOpenPanel('none');
        return;
      }

      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setPos(null);
        return;
      }

      const centerX = rect.left + rect.width / 2;
      const clampedX = Math.max(150, Math.min(window.innerWidth - 150, centerX));
      const flipped = rect.top < 78;
      const y = flipped ? rect.bottom + 10 : rect.top - 10;

      setPos({
        x: clampedX,
        y,
        flipped,
        blockId: editableRoot.dataset.richBlockId || null,
      });
      setFormats(queryActiveFormatState());
    };

    document.addEventListener('selectionchange', syncSelection);
    window.addEventListener('resize', syncSelection);
    const scrollEl = containerRef.current;
    scrollEl?.addEventListener('scroll', syncSelection, { passive: true });
    return () => {
      document.removeEventListener('selectionchange', syncSelection);
      window.removeEventListener('resize', syncSelection);
      scrollEl?.removeEventListener('scroll', syncSelection);
    };
  }, [containerRef, disabled]);

  if (!pos) return null;

  const activeBlock = pos.blockId ? getBlockById(pos.blockId) : null;
  const activeColorDot = formats.textColor || '#FAFAFA';

  const runFormat = (kind: 'bold' | 'italic' | 'strike' | 'code') => {
    applyInlineFormat(kind);
    setFormats(queryActiveFormatState());
  };

  const runColor = (channel: 'text' | 'bg', colorVal: string) => {
    applySelectionColor(channel, colorVal);
    setFormats(queryActiveFormatState());
    setOpenPanel('none');
  };

  return (
    <div
      ref={toolbarRef}
      className="sw-rich-bubble"
      data-flipped={pos.flipped ? 'true' : undefined}
      style={{ left: pos.x, top: pos.y }}
      role="toolbar"
      aria-label="文字格式工具栏"
      onMouseDown={(e) => e.preventDefault()}
    >
      {activeBlock && (
        <>
          <div className="sw-rich-bubble-group">
            <button
              type="button"
              className="sw-rich-bubble-btn sw-rich-bubble-select"
              data-active={openPanel === 'turnInto' ? 'true' : undefined}
              aria-expanded={openPanel === 'turnInto'}
              aria-label="切换块类型"
              onClick={() =>
                setOpenPanel((p) => (p === 'turnInto' ? 'none' : 'turnInto'))
              }
            >
              <span>{getBlockTypeShortLabel(activeBlock)}</span>
              <ChevronDown className="size-3 opacity-75" aria-hidden="true" />
            </button>

            {openPanel === 'turnInto' && pos.blockId && (
              <div className="sw-rich-bubble-pop sw-rich-bubble-pop--turn" role="menu">
                <div className="sw-rich-bubble-pop-title">转换为</div>
                <div className="sw-rich-turn-grid">
                  {TURN_INTO_OPTIONS.map((opt) => {
                    const isCur =
                      opt.target.type === 'heading'
                        ? activeBlock.type === 'heading' &&
                          (activeBlock.level ?? 2) === opt.target.level
                        : activeBlock.type === opt.target.type;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        role="menuitem"
                        className="sw-rich-turn-item"
                        data-active={isCur ? 'true' : undefined}
                        onClick={() => {
                          onTurnInto(pos.blockId!, opt.target);
                          setOpenPanel('none');
                        }}
                      >
                        <span className="sw-rich-turn-badge">{opt.short}</span>
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
          <span className="sw-rich-bubble-sep" aria-hidden="true" />
        </>
      )}

      <button
        type="button"
        className="sw-rich-bubble-btn"
        data-active={formats.bold ? 'true' : undefined}
        aria-label="加粗 (Cmd+B)"
        aria-pressed={formats.bold}
        onClick={() => runFormat('bold')}
      >
        <Bold className="size-3.5" strokeWidth={2.4} aria-hidden="true" />
      </button>

      <button
        type="button"
        className="sw-rich-bubble-btn"
        data-active={formats.italic ? 'true' : undefined}
        aria-label="斜体 (Cmd+I)"
        aria-pressed={formats.italic}
        onClick={() => runFormat('italic')}
      >
        <Italic className="size-3.5" strokeWidth={2} aria-hidden="true" />
      </button>

      <button
        type="button"
        className="sw-rich-bubble-btn"
        data-active={formats.strike ? 'true' : undefined}
        aria-label="删除线 (Cmd+Shift+S)"
        aria-pressed={formats.strike}
        onClick={() => runFormat('strike')}
      >
        <Strikethrough className="size-3.5" strokeWidth={2} aria-hidden="true" />
      </button>

      <button
        type="button"
        className="sw-rich-bubble-btn"
        data-active={formats.code ? 'true' : undefined}
        aria-label="行内代码 (Cmd+E)"
        aria-pressed={formats.code}
        onClick={() => runFormat('code')}
      >
        <Code className="size-3.5" strokeWidth={2} aria-hidden="true" />
      </button>

      <span className="sw-rich-bubble-sep" aria-hidden="true" />

      <div className="sw-rich-bubble-group">
        <button
          type="button"
          className="sw-rich-bubble-btn sw-rich-bubble-color-trigger"
          data-active={
            openPanel === 'color' || Boolean(formats.textColor || formats.bgColor)
              ? 'true'
              : undefined
          }
          aria-expanded={openPanel === 'color'}
          aria-label="文字颜色与高亮"
          onClick={() => setOpenPanel((p) => (p === 'color' ? 'none' : 'color'))}
        >
          <span
            className="sw-rich-color-letter"
            style={{
              color: formats.textColor ? activeColorDot : undefined,
              backgroundColor: formats.bgColor || undefined,
              ...(formats.bgColor && !formats.textColor ? { color: '#171717' } : {}),
            }}
          >
            A
          </span>
          <ChevronDown className="size-3 opacity-75" aria-hidden="true" />
        </button>

        {openPanel === 'color' && (
          <div className="sw-rich-bubble-pop sw-rich-bubble-pop--color" role="menu">
            <div className="sw-rich-bubble-pop-title">文字颜色</div>
            <div className="sw-rich-swatch-grid">
              {EDITOR_TEXT_COLORS.map((c) => {
                const isCur = formats.textColor.toLowerCase() === c.value.toLowerCase();
                return (
                  <Tooltip key={c.id} content={c.label} openOnTap={false}>
                    <button
                      type="button"
                      role="menuitem"
                      className="sw-rich-swatch-btn"
                      data-active={isCur ? 'true' : undefined}
                      aria-label={`文字颜色：${c.label}`}
                      onClick={() => runColor('text', c.value)}
                    >
                      <span
                        className="sw-rich-swatch-glyph"
                        style={{ color: c.swatch }}
                      >
                        A
                      </span>
                    </button>
                  </Tooltip>
                );
              })}
            </div>

            <div className="sw-rich-bubble-pop-title sw-rich-bubble-pop-title--spaced">
              高亮底色
            </div>
            <div className="sw-rich-swatch-grid">
              {EDITOR_BG_COLORS.map((c) => {
                const isCur = formats.bgColor.toLowerCase() === c.value.toLowerCase();
                return (
                  <Tooltip key={c.id} content={c.label} openOnTap={false}>
                    <button
                      type="button"
                      role="menuitem"
                      className="sw-rich-swatch-btn"
                      data-active={isCur ? 'true' : undefined}
                      data-clear={!c.value ? 'true' : undefined}
                      aria-label={`高亮底色：${c.label}`}
                      onClick={() => runColor('bg', c.value)}
                    >
                      <span
                        className="sw-rich-swatch-chip"
                        style={{ backgroundColor: c.value || '#FFFFFF' }}
                      />
                    </button>
                  </Tooltip>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
