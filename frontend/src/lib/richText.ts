/**
 * Rich-text inline HTML sanitizer, color tokens, and selection formatting helpers
 * for SpotWay's Notion-style document editor.
 */

export interface EditorColorOption {
  id: string;
  label: string;
  value: string; // '' means inherit / none
  swatch: string;
}

export const EDITOR_TEXT_COLORS: readonly EditorColorOption[] = [
  { id: 'default', label: '默认', value: '', swatch: '#171717' },
  { id: 'muted', label: '石板灰', value: '#6B7280', swatch: '#6B7280' },
  { id: 'coral', label: '赭陶红', value: '#C44225', swatch: '#C44225' },
  { id: 'amber', label: '琥珀棕', value: '#B45309', swatch: '#B45309' },
  { id: 'forest', label: '松林绿', value: '#15803D', swatch: '#15803D' },
  { id: 'cobalt', label: '靛海蓝', value: '#1D4ED8', swatch: '#1D4ED8' },
  { id: 'plum', label: '暮影紫', value: '#7E22CE', swatch: '#7E22CE' },
  { id: 'crimson', label: '莓果红', value: '#BE123C', swatch: '#BE123C' },
] as const;

export const EDITOR_BG_COLORS: readonly EditorColorOption[] = [
  { id: 'none', label: '无底色', value: '', swatch: 'transparent' },
  { id: 'neutral', label: '柔灰', value: '#F1F1F3', swatch: '#ECECEF' },
  { id: 'warm', label: '暖杏', value: '#FEF3C7', swatch: '#FDE68A' },
  { id: 'coral', label: '浅珊', value: '#FDECE8', swatch: '#FBCFC5' },
  { id: 'mint', label: '薄荷', value: '#DCFCE7', swatch: '#BBF7D0' },
  { id: 'sky', label: '雾蓝', value: '#DBEAFE', swatch: '#BFDBFE' },
  { id: 'lilac', label: '淡紫', value: '#F3E8FF', swatch: '#E9D5FF' },
] as const;

const ALLOWED_TEXT_COLOR_SET = new Set(
  EDITOR_TEXT_COLORS.map((c) => c.value.toLowerCase()).filter(Boolean),
);
const ALLOWED_BG_COLOR_SET = new Set(
  EDITOR_BG_COLORS.map((c) => c.value.toLowerCase()).filter(Boolean),
);

function rgbStringToHex(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.startsWith('#')) {
    if (trimmed.length === 4) {
      return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
    }
    return trimmed;
  }
  const match = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (!match) return '';
  const toHex = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0');
  return `#${toHex(match[1])}${toHex(match[2])}${toHex(match[3])}`;
}

export function escapeInlineText(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br>');
}

/**
 * Sanitizes inline contentEditable HTML down to safe semantic tags:
 * <strong>, <em>, <s>, <code>, <span style="color/background-color">, <br>.
 */
export function sanitizeInlineHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  if (typeof document === 'undefined') return escapeInlineText(rawHtml);

  const template = document.createElement('template');
  template.innerHTML = rawHtml;

  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.textContent || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    if (tag === 'br') return '<br>';

    const inner = Array.from(el.childNodes).map(walk).join('');
    if (!inner) return '';

    if (tag === 'strong' || tag === 'b') {
      return `<strong>${inner}</strong>`;
    }
    if (tag === 'em' || tag === 'i') {
      return `<em>${inner}</em>`;
    }
    if (tag === 's' || tag === 'strike' || tag === 'del') {
      return `<s>${inner}</s>`;
    }
    if (tag === 'code') {
      return `<code>${inner}</code>`;
    }
    if (tag === 'font') {
      const hex = rgbStringToHex(el.getAttribute('color') || '');
      if (hex && ALLOWED_TEXT_COLOR_SET.has(hex)) {
        return `<span style="color:${hex}">${inner}</span>`;
      }
      return inner;
    }
    if (tag === 'span' || tag === 'mark') {
      const styles: string[] = [];
      const fgHex = rgbStringToHex(el.style.color || '');
      const bgHex = rgbStringToHex(el.style.backgroundColor || '');
      if (fgHex && ALLOWED_TEXT_COLOR_SET.has(fgHex)) {
        styles.push(`color:${fgHex}`);
      }
      if (bgHex && ALLOWED_BG_COLOR_SET.has(bgHex)) {
        styles.push(`background-color:${bgHex};border-radius:3px;padding:0 2px`);
      }

      let out = inner;
      if (styles.length > 0) {
        out = `<span style="${styles.join(';')}">${out}</span>`;
      }
      const fw = el.style.fontWeight;
      if (fw === 'bold' || Number(fw) >= 600) {
        out = `<strong>${out}</strong>`;
      }
      if (el.style.fontStyle === 'italic') {
        out = `<em>${out}</em>`;
      }
      if ((el.style.textDecoration || el.style.textDecorationLine || '').includes('line-through')) {
        out = `<s>${out}</s>`;
      }
      return out;
    }
    if (tag === 'div' || tag === 'p') {
      return inner;
    }
    return inner;
  };

  const result = Array.from(template.content.childNodes).map(walk).join('');
  // Collapse browser-injected <br>-only residue when the block has no actual text
  if (/^(?:<br>)+$/.test(result)) return '';
  return result;
}

export function extractPlainTextFromHtml(html: string): string {
  if (!html) return '';
  if (typeof document === 'undefined') {
    return html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
  }
  const el = document.createElement('div');
  el.innerHTML = html.replace(/<br\s*\/?>/gi, '\n');
  return (el.textContent || '').replace(/\u00A0/g, ' ');
}

export function blockHtmlOrEscapedText(text: string, html?: string): string {
  if (html !== undefined && html !== '') {
    return sanitizeInlineHtml(html);
  }
  return escapeInlineText(text);
}

export interface ActiveFormatState {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
  textColor: string;
  bgColor: string;
}

export function queryActiveFormatState(): ActiveFormatState {
  const base: ActiveFormatState = {
    bold: false,
    italic: false,
    strike: false,
    code: false,
    textColor: '',
    bgColor: '',
  };
  if (typeof document === 'undefined') return base;

  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return base;

  try {
    base.bold = document.queryCommandState('bold');
    base.italic = document.queryCommandState('italic');
    base.strike = document.queryCommandState('strikeThrough');
  } catch {
    // ignore unsupported commandState errors
  }

  let node: Node | null = sel.anchorNode;
  if (node && node.nodeType === Node.TEXT_NODE) {
    node = node.parentElement;
  }
  while (node && node instanceof HTMLElement) {
    if (node.dataset.richEditable === 'true') break;
    const tag = node.tagName.toLowerCase();
    if (tag === 'code') base.code = true;
    if (tag === 'strong' || tag === 'b') base.bold = true;
    if (tag === 'em' || tag === 'i') base.italic = true;
    if (tag === 's' || tag === 'strike' || tag === 'del') base.strike = true;
    if (!base.textColor && node.style.color) {
      const hex = rgbStringToHex(node.style.color);
      if (ALLOWED_TEXT_COLOR_SET.has(hex)) {
        const match = EDITOR_TEXT_COLORS.find((c) => c.value.toLowerCase() === hex);
        if (match) base.textColor = match.value;
      }
    }
    if (!base.bgColor && node.style.backgroundColor) {
      const hex = rgbStringToHex(node.style.backgroundColor);
      if (ALLOWED_BG_COLOR_SET.has(hex)) {
        const match = EDITOR_BG_COLORS.find((c) => c.value.toLowerCase() === hex);
        if (match) base.bgColor = match.value;
      }
    }
    node = node.parentElement;
  }

  return base;
}

/**
 * Finds the nearest `[data-rich-editable="true"]` root enclosing the current selection
 * and dispatches a synthetic `input` event so React state syncs immediately after toolbar formatting.
 */
function notifyEnclosingEditable(): void {
  const sel = window.getSelection();
  const anchor = sel?.anchorNode;
  const el =
    anchor instanceof HTMLElement
      ? anchor.closest<HTMLElement>('[data-rich-editable="true"]')
      : anchor?.parentElement?.closest<HTMLElement>('[data-rich-editable="true"]');
  if (el) {
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

export function applyInlineFormat(kind: 'bold' | 'italic' | 'strike' | 'code'): void {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;

  if (kind === 'bold' || kind === 'italic' || kind === 'strike') {
    const cmd =
      kind === 'bold' ? 'bold' : kind === 'italic' ? 'italic' : 'strikeThrough';
    try {
      document.execCommand('styleWithCSS', false, 'false');
    } catch {
      // ignore
    }
    document.execCommand(cmd, false);
    notifyEnclosingEditable();
    return;
  }

  // Toggle inline <code> cleanly around selection
  const range = sel.getRangeAt(0);
  const startEl =
    range.startContainer instanceof HTMLElement
      ? range.startContainer
      : range.startContainer.parentElement;
  const existingCode = startEl?.closest('code');
  if (existingCode && existingCode.contains(range.endContainer)) {
    const textNode = document.createTextNode(existingCode.textContent || '');
    existingCode.replaceWith(textNode);
    const nextRange = document.createRange();
    nextRange.selectNodeContents(textNode);
    sel.removeAllRanges();
    sel.addRange(nextRange);
    notifyEnclosingEditable();
    return;
  }

  const fragment = range.extractContents();
  const codeEl = document.createElement('code');
  codeEl.appendChild(fragment);
  range.insertNode(codeEl);
  const nextRange = document.createRange();
  nextRange.selectNodeContents(codeEl);
  sel.removeAllRanges();
  sel.addRange(nextRange);
  notifyEnclosingEditable();
}

export function applySelectionColor(
  channel: 'text' | 'bg',
  colorValue: string,
): void {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;

  const range = sel.getRangeAt(0);
  const editableRoot =
    (range.commonAncestorContainer instanceof HTMLElement
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement
    )?.closest<HTMLElement>('[data-rich-editable="true"]');
  if (!editableRoot) return;

  // Extract selected fragment, strip existing inline style for this channel, wrap if non-empty
  const fragment = range.extractContents();
  const prop = channel === 'text' ? 'color' : 'backgroundColor';

  const stripChannel = (root: DocumentFragment | HTMLElement) => {
    const spans = root.querySelectorAll<HTMLElement>('span, font');
    spans.forEach((s) => {
      if (channel === 'text') {
        s.style.color = '';
        s.removeAttribute('color');
      } else {
        s.style.backgroundColor = '';
        s.style.borderRadius = '';
        s.style.padding = '';
      }
      if (!s.getAttribute('style')?.trim() && s.tagName.toLowerCase() === 'span') {
        s.replaceWith(...Array.from(s.childNodes));
      }
    });
  };
  stripChannel(fragment);

  let insertTarget: Node;
  if (colorValue) {
    const span = document.createElement('span');
    span.style[prop] = colorValue;
    if (channel === 'bg') {
      span.style.borderRadius = '3px';
      span.style.padding = '0 2px';
    }
    span.appendChild(fragment);
    insertTarget = span;
  } else {
    // Also clear style if selection was strictly inside a single colored span
    const parentSpan =
      range.startContainer instanceof HTMLElement
        ? range.startContainer.closest('span')
        : range.startContainer.parentElement?.closest('span');
    if (parentSpan && editableRoot.contains(parentSpan) && parentSpan.style[prop]) {
      parentSpan.style[prop] = '';
      if (channel === 'bg') {
        parentSpan.style.borderRadius = '';
        parentSpan.style.padding = '';
      }
    }
    insertTarget = fragment;
  }

  // Keep a marker reference to re-select formatted text cleanly
  const firstChild =
    insertTarget instanceof DocumentFragment ? insertTarget.firstChild : insertTarget;
  const lastChild =
    insertTarget instanceof DocumentFragment ? insertTarget.lastChild : insertTarget;

  range.insertNode(insertTarget);

  if (firstChild && lastChild) {
    const nextRange = document.createRange();
    nextRange.setStartBefore(firstChild);
    nextRange.setEndAfter(lastChild);
    sel.removeAllRanges();
    sel.addRange(nextRange);
  }

  notifyEnclosingEditable();
}
