"use client";

import React, { useState } from 'react';
import { ArrowUpRight, Calendar, Check, X } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu';
import type { Day } from '../domain/types';
import { formatDayDate } from '../domain/helpers';

export interface DaySelectMenuProps {
  /** Controlled trigger element (must be a single interactive button element). */
  trigger: React.ReactElement<React.HTMLAttributes<HTMLElement>>;
  days: Day[];
  startDate: string;
  selectedDayId: string | null;
  /** Optional quick-jump action shown at the top when already scheduled (Table & Gallery views). */
  onJumpToDay?: (dayId: string) => void;
  onSelectDay: (dayId: string) => void;
  onClearDay: () => void;
  /** Label for the top-right clear micro-action (default "清空"). */
  clearLabel?: string;
  /** Optional custom menu header label (defaults to "选择日程日" / "切换日程日"). */
  headerLabel?: string;
  /** Optional set of day IDs that should appear disabled (e.g. checkout days before check-in). */
  disabledDayIds?: ReadonlySet<string>;
  /** Hide header clear action when parent renders an explicit clear control. */
  hideClear?: boolean;
  align?: 'start' | 'center' | 'end';
  dismissBehavior?: 'consume' | 'pass-through';
  contentClassName?: string;
}

/**
 * Unified clearable Day picker dropdown:
 * - Zero fake "unassigned" radio row — lists ONLY real trip days.
 * - Contextual right-aligned `清空` action in the menu header (shown only when a day is selected).
 */
export const DaySelectMenu: React.FC<DaySelectMenuProps> = ({
  trigger,
  days,
  startDate,
  selectedDayId,
  onJumpToDay,
  onSelectDay,
  onClearDay,
  clearLabel = '清空',
  headerLabel,
  disabledDayIds,
  hideClear = false,
  align = 'start',
  dismissBehavior = 'consume',
  contentClassName = 'min-w-60 max-w-72',
}) => {
  const [open, setOpen] = useState(false);

  const selectedIdx = selectedDayId ? days.findIndex((d) => d.id === selectedDayId) : -1;
  const selectedDayLabel = selectedIdx >= 0 ? `Day ${selectedIdx + 1}` : null;

  const showMenuHeader = Boolean(headerLabel || selectedDayId);
  const headerTitle = headerLabel || (selectedDayId ? '切换日程日' : '选择日程日');

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        dismissBehavior={dismissBehavior}
        className={contentClassName}
      >
        {selectedDayId && selectedDayLabel && onJumpToDay && (
          <>
            <DropdownMenuItem
              onSelect={() => onJumpToDay(selectedDayId)}
              className="justify-between gap-2"
            >
              <span className="inline-flex items-center gap-2">
                <Calendar
                  className="size-3.5 text-muted-foreground"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
                <span>查看 {selectedDayLabel} 计划</span>
              </span>
              <ArrowUpRight
                className="size-3.5 text-muted-foreground"
                strokeWidth={1.6}
                aria-hidden="true"
              />
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}

        {days.length > 0 && showMenuHeader && (
          <div className="sw-day-menu-head">
            <span className="sw-day-menu-head-label">{headerTitle}</span>
            {selectedDayId && !hideClear && (
              <button
                type="button"
                className="sw-day-menu-clear-btn"
                aria-label={`${clearLabel}已选日程`}
                onClick={() => {
                  onClearDay();
                  setOpen(false);
                }}
              >
                <X className="size-3" strokeWidth={2.2} aria-hidden="true" />
                <span>{clearLabel}</span>
              </button>
            )}
          </div>
        )}

        {days.length === 0 ? (
          <DropdownMenuItem disabled className="whitespace-normal leading-snug">
            暂无日程日，请先在「计划」页新增 Day 1
          </DropdownMenuItem>
        ) : (
          <div className="sw-day-menu-list" role="group" aria-label="日程日列表">
            {days.map((d, i) => {
              const sub = formatDayDate(startDate, i);
              const isSelected = selectedDayId === d.id;
              const isDisabled = Boolean(disabledDayIds?.has(d.id));
              return (
                <DropdownMenuItem
                  key={d.id}
                  disabled={isDisabled}
                  closeOnSelect
                  textValue={`Day ${i + 1} ${sub || ''} ${d.title || ''}`.trim()}
                  className="sw-day-opt-row"
                  onSelect={() => {
                    if (!isSelected && !isDisabled) {
                      onSelectDay(d.id);
                    }
                  }}
                >
                  <span
                    className="sw-day-opt-badge tabular-nums"
                    data-active={isSelected ? 'true' : undefined}
                    aria-hidden="true"
                  >
                    D{i + 1}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="flex items-baseline gap-1.5 tabular-nums">
                      <span className="font-medium text-foreground">Day {i + 1}</span>
                      {sub && <span className="text-xs text-muted-foreground">{sub}</span>}
                    </span>
                    {d.title && (
                      <span className="truncate text-xs text-muted-foreground">{d.title}</span>
                    )}
                  </span>
                  {isSelected && (
                    <span className="sw-day-opt-check" aria-hidden="true">
                      <Check className="size-3.5 text-foreground" strokeWidth={2.4} />
                    </span>
                  )}
                </DropdownMenuItem>
              );
            })}
          </div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
