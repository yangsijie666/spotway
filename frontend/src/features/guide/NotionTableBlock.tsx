"use client";

import React, { useRef, useState } from 'react';
import {
  Columns3,
  Minus,
  MoreHorizontal,
  PanelLeft,
  PanelTop,
  Plus,
  Rows3,
  Trash2,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu';
import { Tooltip } from '@/components/motion/tooltip';
import type { DocBlock, TableCell } from '../../domain/types';
import { uid } from '../../domain/helpers';
import {
  RichEditableBlock,
  focusEditableElement,
  isCaretAtEnd,
  isCaretAtStart,
} from './RichEditableBlock';

type TableBlock = Extract<DocBlock, { type: 'table' }>;

interface Props {
  block: TableBlock;
  onChange: (next: TableBlock) => void;
  onDelete: () => void;
  onFocusBlock?: () => void;
}

export function createDefaultTableBlock(rowCount = 3, colCount = 3): TableBlock {
  const rows: TableCell[][] = Array.from({ length: rowCount }, (_, rIdx) =>
    Array.from({ length: colCount }, (_, cIdx) => ({
      id: uid('cell'),
      text: rIdx === 0 ? `列 ${cIdx + 1}` : '',
    })),
  );
  return {
    id: uid('blk'),
    type: 'table',
    hasHeaderRow: true,
    hasHeaderColumn: false,
    rows,
  };
}

export const NotionTableBlock: React.FC<Props> = ({
  block,
  onChange,
  onDelete,
  onFocusBlock,
}) => {
  const [activeCoord, setActiveCoord] = useState<{ row: number; col: number } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const cellRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const rows = block.rows;
  const rowCount = rows.length;
  const colCount = rows[0]?.length ?? 0;
  const hasHeaderRow = block.hasHeaderRow ?? true;
  const hasHeaderColumn = Boolean(block.hasHeaderColumn);

  const focusCell = (r: number, c: number, pos: 'start' | 'end' = 'end') => {
    window.requestAnimationFrame(() => {
      const targetRow = rows[r];
      const cell = targetRow?.[c];
      if (cell) {
        const el = cellRefs.current.get(cell.id);
        focusEditableElement(el, pos);
      }
    });
  };

  const focusCellById = (cellId: string) => {
    window.requestAnimationFrame(() => {
      const el = cellRefs.current.get(cellId);
      focusEditableElement(el, 'start');
    });
  };

  const updateCell = (rIdx: number, cIdx: number, next: { text: string; html: string }) => {
    const nextRows = rows.map((row, ri) =>
      ri !== rIdx
        ? row
        : row.map((cell, ci) =>
            ci !== cIdx
              ? cell
              : {
                  ...cell,
                  text: next.text,
                  html: next.html || undefined,
                },
          ),
    );
    onChange({ ...block, rows: nextRows });
  };

  const insertRowAt = (insertIdx: number) => {
    const newRow: TableCell[] = Array.from({ length: Math.max(1, colCount) }, () => ({
      id: uid('cell'),
      text: '',
    }));
    const nextRows = [...rows];
    nextRows.splice(insertIdx, 0, newRow);
    onChange({ ...block, rows: nextRows });
    setActiveCoord({ row: insertIdx, col: 0 });
    focusCellById(newRow[0].id);
  };

  const removeRowAt = (rIdx: number) => {
    if (rowCount <= 1) return;
    const nextRows = rows.filter((_, i) => i !== rIdx);
    onChange({ ...block, rows: nextRows });
    const nextR = Math.min(rIdx, nextRows.length - 1);
    setActiveCoord({ row: nextR, col: Math.min(activeCoord?.col ?? 0, colCount - 1) });
  };

  const insertColAt = (insertIdx: number) => {
    let focusId = '';
    const nextRows = rows.map((row, rIdx) => {
      const fresh: TableCell = { id: uid('cell'), text: '' };
      if (rIdx === 0) focusId = fresh.id;
      const copy = [...row];
      copy.splice(insertIdx, 0, fresh);
      return copy;
    });
    onChange({ ...block, rows: nextRows });
    setActiveCoord({ row: 0, col: insertIdx });
    if (focusId) focusCellById(focusId);
  };

  const removeColAt = (cIdx: number) => {
    if (colCount <= 1) return;
    const nextRows = rows.map((row) => row.filter((_, i) => i !== cIdx));
    onChange({ ...block, rows: nextRows });
    setActiveCoord({
      row: Math.min(activeCoord?.row ?? 0, nextRows.length - 1),
      col: Math.min(cIdx, colCount - 2),
    });
  };

  const handleCellKeyDown = (
    rIdx: number,
    cIdx: number,
    e: React.KeyboardEvent<HTMLDivElement>,
  ) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;

    if (e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) {
        if (cIdx > 0) {
          focusCell(rIdx, cIdx - 1, 'end');
        } else if (rIdx > 0) {
          focusCell(rIdx - 1, colCount - 1, 'end');
        }
      } else if (cIdx < colCount - 1) {
        focusCell(rIdx, cIdx + 1, 'start');
      } else if (rIdx < rowCount - 1) {
        focusCell(rIdx + 1, 0, 'start');
      } else {
        // Tab from very last cell appends a new row smoothly like Notion
        insertRowAt(rowCount);
      }
      return;
    }

    if (e.key === 'ArrowDown' && rIdx < rowCount - 1 && isCaretAtEnd(e.currentTarget)) {
      e.preventDefault();
      focusCell(rIdx + 1, cIdx, 'start');
    } else if (e.key === 'ArrowUp' && rIdx > 0 && isCaretAtStart(e.currentTarget)) {
      e.preventDefault();
      focusCell(rIdx - 1, cIdx, 'end');
    }
  };

  const curRow = activeCoord ? Math.min(activeCoord.row, rowCount - 1) : rowCount - 1;
  const curCol = activeCoord ? Math.min(activeCoord.col, colCount - 1) : colCount - 1;

  return (
    <div
      className="sw-doc-table-wrap"
      data-focused={activeCoord ? 'true' : undefined}
      data-menu-open={menuOpen ? 'true' : undefined}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setActiveCoord(null);
        }
      }}
    >
      {/* Floating Compact Top-Right Table Overlay Pill (occupies zero vertical layout height) */}
      <div className="sw-doc-table-toolbar" role="toolbar" aria-label="表格操作">
        <Tooltip content={hasHeaderRow ? '关闭首行表头' : '开启首行表头'} openOnTap={false}>
          <button
            type="button"
            className="sw-doc-tbl-tool-btn"
            data-active={hasHeaderRow ? 'true' : undefined}
            aria-pressed={hasHeaderRow}
            aria-label="切换首行表头"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChange({ ...block, hasHeaderRow: !hasHeaderRow })}
          >
            <PanelTop className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </Tooltip>

        <Tooltip content={hasHeaderColumn ? '关闭首列表头' : '开启首列表头'} openOnTap={false}>
          <button
            type="button"
            className="sw-doc-tbl-tool-btn"
            data-active={hasHeaderColumn ? 'true' : undefined}
            aria-pressed={hasHeaderColumn}
            aria-label="切换首列表头"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChange({ ...block, hasHeaderColumn: !hasHeaderColumn })}
          >
            <PanelLeft className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </Tooltip>

        <span className="sw-doc-tbl-tool-sep" aria-hidden="true" />

        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <Tooltip content="行列与表格操作" openOnTap={false}>
            <span className="inline-flex">
              <DropdownMenuTrigger>
                <button
                  type="button"
                  className="sw-doc-tbl-tool-btn"
                  aria-label="更多表格操作"
                  onMouseDown={(e) => e.preventDefault()}
                >
                  <MoreHorizontal className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
                </button>
              </DropdownMenuTrigger>
            </span>
          </Tooltip>
          <DropdownMenuContent align="end" sideOffset={6} className="min-w-40">
            <DropdownMenuItem onSelect={() => insertRowAt(curRow + 1)} className="gap-2">
              <Rows3 className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>在下方插入行</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => insertColAt(curCol + 1)} className="gap-2">
              <Columns3 className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>在右侧插入列</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={rowCount <= 1}
              onSelect={() => removeRowAt(curRow)}
              className="gap-2"
            >
              <Minus className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>删除当前行</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={colCount <= 1}
              onSelect={() => removeColAt(curCol)}
              className="gap-2"
            >
              <Minus className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>删除当前列</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={onDelete}
              className="gap-2 text-destructive focus:text-destructive"
            >
              <Trash2 className="size-3.5" aria-hidden="true" />
              <span>删除表格</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Main Grid + Notion Edge '+' Adders */}
      <div className="sw-doc-table-stage">
        <div className="sw-doc-table-scroll">
          <table className="sw-doc-table" aria-label="文档内嵌表格">
            <tbody>
              {rows.map((row, rIdx) => {
                const isHeaderRow = hasHeaderRow && rIdx === 0;
                return (
                  <tr key={row[0]?.id || rIdx} data-header={isHeaderRow ? 'true' : undefined}>
                    {row.map((cell, cIdx) => {
                      const isHeaderCol = hasHeaderColumn && cIdx === 0;
                      const isHeaderCell = isHeaderRow || isHeaderCol;
                      const CellTag = isHeaderCell ? 'th' : 'td';
                      const scopeAttr =
                        isHeaderRow && !isHeaderCol
                          ? 'col'
                          : isHeaderCol && !isHeaderRow
                            ? 'row'
                            : undefined;
                      const isActive =
                        activeCoord?.row === rIdx && activeCoord?.col === cIdx;
                      const cellPlaceholder =
                        isHeaderRow && isHeaderCol
                          ? '项目'
                          : isHeaderRow
                            ? `列 ${cIdx + 1}`
                            : isHeaderCol
                              ? `行 ${hasHeaderRow ? rIdx : rIdx + 1}`
                              : '';
                      return (
                        <CellTag
                          key={cell.id}
                          scope={scopeAttr}
                          className="sw-doc-table-cell"
                          data-header-row={isHeaderRow ? 'true' : undefined}
                          data-header-col={isHeaderCol ? 'true' : undefined}
                          data-active={isActive ? 'true' : undefined}
                        >
                          <RichEditableBlock
                            text={cell.text}
                            html={cell.html}
                            placeholder={cellPlaceholder}
                            className="sw-doc-table-cell-input"
                            ariaLabel={`第 ${rIdx + 1} 行第 ${cIdx + 1} 列`}
                            inputRef={(el) => {
                              if (el) cellRefs.current.set(cell.id, el);
                              else cellRefs.current.delete(cell.id);
                            }}
                            onFocus={() => {
                              setActiveCoord({ row: rIdx, col: cIdx });
                              onFocusBlock?.();
                            }}
                            onChange={(next) => updateCell(rIdx, cIdx, next)}
                            onKeyDown={(e) => handleCellKeyDown(rIdx, cIdx, e)}
                          />
                        </CellTag>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Notion Right-Edge '+' Column Adder */}
        <Tooltip content="右侧添加一列" openOnTap={false}>
          <button
            type="button"
            className="sw-doc-table-add-col"
            aria-label="添加一列"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insertColAt(colCount)}
          >
            <Plus className="size-3.5" aria-hidden="true" />
          </button>
        </Tooltip>
      </div>

      {/* Notion Bottom-Edge '+' Row Adder */}
      <Tooltip content="底部添加一行" openOnTap={false}>
        <button
          type="button"
          className="sw-doc-table-add-row"
          aria-label="添加一行"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => insertRowAt(rowCount)}
        >
          <Plus className="size-3.5" aria-hidden="true" />
        </button>
      </Tooltip>
    </div>
  );
};
