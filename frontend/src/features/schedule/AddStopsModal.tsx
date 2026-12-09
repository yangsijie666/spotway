"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clock,
  MapPin,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { Button } from '@/components/motion/button/base';
import { BeModal } from '@/components/ui/BeModal';
import { CategoryGlyph, CategoryPill } from '@/components/CategoryBadge';
import { CurrencyAmount, PerCapitaBadge } from '@/components/CurrencyDisplay';
import type { Day, GuideCategory, GuideItem } from '@/domain/types';
import {
  GUIDE_CATEGORIES,
  formatDayDate,
  formatDuration,
  getCategoryMeta,
  getItemDisplayMediaIds,
  getStaySpanInfo,
  isItemActiveOnDay,
  supportsPerCapita,
} from '@/domain/helpers';

type PickerScope = 'unscheduled' | 'all';

interface AddStopsModalProps {
  open: boolean;
  day: Day | null;
  dayIndex: number;
  days: Day[];
  startDate: string;
  guideItems: GuideItem[];
  mediaMap: Record<string, string>;
  onClose: () => void;
  onScheduleSingle: (item: GuideItem, dayId: string) => void;
  onBatchSchedule: (items: GuideItem[], dayId: string) => void;
  onCreateNewInDay: (dayId: string) => void;
}

export const AddStopsModal: React.FC<AddStopsModalProps> = ({
  open,
  day,
  dayIndex,
  days,
  startDate,
  guideItems,
  mediaMap,
  onClose,
  onScheduleSingle,
  onBatchSchedule,
  onCreateNewInDay,
}) => {
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<GuideCategory | 'all'>('all');
  const [scope, setScope] = useState<PickerScope>('unscheduled');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [sessionAddedCount, setSessionAddedCount] = useState(0);

  const dayLabel = `Day ${dayIndex + 1}`;
  const dayDate = formatDayDate(startDate, dayIndex);
  const targetDayId = day?.id ?? '';

  const dayIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    days.forEach((d, i) => map.set(d.id, i));
    return map;
  }, [days]);

  const unscheduledItems = useMemo(
    () => guideItems.filter((it) => !it.dayId),
    [guideItems],
  );

  // Reset picker state cleanly every time modal opens
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setCategory('all');
    setSelectedIds([]);
    setSessionAddedCount(0);
    // If all items are already scheduled, open straight onto 'all' so user sees available spots
    setScope(unscheduledItems.length > 0 ? 'unscheduled' : 'all');
  }, [open, targetDayId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Drop selected ids that are no longer selectable (e.g. just added to targetDayId)
  useEffect(() => {
    if (selectedIds.length === 0) return;
    const valid = new Set(
      guideItems
        .filter((it) => !isItemActiveOnDay(it, days, targetDayId))
        .map((it) => it.id),
    );
    setSelectedIds((prev) => {
      const next = prev.filter((id) => valid.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [guideItems, targetDayId, selectedIds.length]);

  const scopedItems = useMemo(() => {
    if (scope === 'unscheduled') return unscheduledItems;
    // In 'all' scope: unscheduled first, then other days, then already on current day
    return [...guideItems].sort((a, b) => {
      const rank = (it: GuideItem) => {
        if (!it.dayId) return 0;
        if (isItemActiveOnDay(it, days, targetDayId)) return 2;
        return 1;
      };
      return rank(a) - rank(b);
    });
  }, [scope, unscheduledItems, guideItems, targetDayId]);

  const categoryCounts = useMemo(() => {
    const map: Partial<Record<GuideCategory, number>> = {};
    for (const item of scopedItems) {
      map[item.category] = (map[item.category] ?? 0) + 1;
    }
    return map;
  }, [scopedItems]);

  // If active category becomes empty after switching scope/adding, fall back to 'all'
  useEffect(() => {
    if (category !== 'all' && !(categoryCounts[category] ?? 0)) {
      setCategory('all');
    }
  }, [category, categoryCounts]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return scopedItems.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (!q) return true;
      const locName = item.mainLocation?.mode === 'coords' ? item.mainLocation.name : '';
      const locAddr = item.mainLocation?.mode === 'coords' ? item.mainLocation.address : '';
      return (
        item.name.toLowerCase().includes(q) ||
        locName.toLowerCase().includes(q) ||
        locAddr.toLowerCase().includes(q) ||
        item.note.toLowerCase().includes(q)
      );
    });
  }, [scopedItems, category, query]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const toggleSelect = (itemId: string) => {
    setSelectedIds((prev) =>
      prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId],
    );
  };

  const handleConfirmBatch = () => {
    if (!targetDayId || selectedIds.length === 0) return;
    const picked = guideItems.filter((it) => selectedSet.has(it.id));
    if (picked.length === 0) return;
    onBatchSchedule(picked, targetDayId);
    onClose();
  };

  const otherDayCount = guideItems.filter(
    (it) => it.dayId && it.dayId !== targetDayId,
  ).length;

  return (
    <BeModal
      open={open && Boolean(day)}
      onClose={onClose}
      width={620}
      zIndex={620}
      initialFocusRef={searchInputRef}
      bodyClassName="sw-add-stops-body"
      title={
        <span className="sw-add-stops-title-row">
          <span>添加行程 · {dayLabel}</span>
          {dayDate && <span className="sw-add-stops-title-date tabular-nums">{dayDate}</span>}
        </span>
      }
      footer={
        <div className="sw-add-stops-footer">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (!targetDayId) return;
              onClose();
              onCreateNewInDay(targetDayId);
            }}
          >
            <Plus className="size-3.5" />
            <span>新建项目</span>
          </Button>

          <div className="sw-add-stops-footer-right">
            {sessionAddedCount > 0 && selectedIds.length === 0 && (
              <span className="sw-add-stops-session-tag tabular-nums">
                已加入 {sessionAddedCount} 项
              </span>
            )}
            {selectedIds.length > 0 ? (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedIds([])}
                >
                  清空已选
                </Button>
                <Button
                  size="sm"
                  onClick={handleConfirmBatch}
                >
                  加入 {dayLabel}（{selectedIds.length}）
                </Button>
              </>
            ) : (
              <Button variant="outline" size="sm" onClick={onClose}>
                完成
              </Button>
            )}
          </div>
        </div>
      }
    >
      {/* Fixed Search & Filter Bar */}
      <div className="sw-add-stops-controls">
        <div className="sw-add-stops-search-row">
          <div className="sw-add-stops-search">
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索项目名称或地点…"
              aria-label="搜索清单项目"
            />
            {query && (
              <button
                type="button"
                className="sw-add-stops-clear-btn"
                aria-label="清除搜索"
                onClick={() => {
                  setQuery('');
                  searchInputRef.current?.focus();
                }}
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>

          <div className="sw-add-stops-scope" role="group" aria-label="列表范围">
            <button
              type="button"
              className="sw-add-stops-scope-btn"
              aria-pressed={scope === 'unscheduled'}
              onClick={() => setScope('unscheduled')}
            >
              <span>待安排</span>
              <span className="sw-add-stops-scope-num tabular-nums">
                {unscheduledItems.length}
              </span>
            </button>
            <button
              type="button"
              className="sw-add-stops-scope-btn"
              aria-pressed={scope === 'all'}
              onClick={() => setScope('all')}
            >
              <span>全部</span>
              <span className="sw-add-stops-scope-num tabular-nums">
                {guideItems.length}
              </span>
            </button>
          </div>
        </div>

        {scopedItems.length > 0 && (
          <div className="sw-add-stops-cats" role="group" aria-label="按分类筛选">
            <button
              type="button"
              className="sw-add-stops-cat-pill"
              aria-pressed={category === 'all'}
              onClick={() => setCategory('all')}
            >
              <span>全部</span>
              <span className="tabular-nums opacity-70">{scopedItems.length}</span>
            </button>
            {GUIDE_CATEGORIES.filter((c) => (categoryCounts[c.id] ?? 0) > 0).map((cat) => (
              <button
                key={cat.id}
                type="button"
                className="sw-add-stops-cat-pill"
                aria-pressed={category === cat.id}
                onClick={() => setCategory(cat.id)}
              >
                <span>{cat.label}</span>
                <span className="tabular-nums opacity-70">{categoryCounts[cat.id]}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Scrollable Dense Scannable List */}
      <div className="sw-add-stops-list" role="list" aria-label="可添加清单项目">
        {guideItems.length === 0 ? (
          <div className="sw-add-stops-empty">
            <p className="sw-add-stops-empty-title">清单中还没有项目</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                if (!targetDayId) return;
                onClose();
                onCreateNewInDay(targetDayId);
              }}
            >
              <Plus className="size-3.5" />
              <span>新建并加入 {dayLabel}</span>
            </Button>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="sw-add-stops-empty">
            <p className="sw-add-stops-empty-title">
              {query.trim()
                ? '没有匹配的项目'
                : scope === 'unscheduled'
                  ? '暂无待安排项目'
                  : '该分类下暂无项目'}
            </p>
            <div className="sw-add-stops-empty-actions">
              {query.trim() && (
                <Button variant="outline" size="xs" onClick={() => setQuery('')}>
                  清除搜索
                </Button>
              )}
              {scope === 'unscheduled' && otherDayCount > 0 && !query.trim() && (
                <Button variant="outline" size="xs" onClick={() => setScope('all')}>
                  查看全部清单（{guideItems.length}）
                </Button>
              )}
            </div>
          </div>
        ) : (
          filteredItems.map((item) => {
            const hasCoords = item.mainLocation?.mode === 'coords';
            const isOnCurrentDay = isItemActiveOnDay(item, days, targetDayId);
            const staySpan = item.category === 'stay' ? getStaySpanInfo(item, days) : null;
            const otherDayIdx =
              item.dayId && !isOnCurrentDay
                ? (dayIndexMap.get(item.dayId) ?? -1)
                : -1;
            const canBatchSelect = !isOnCurrentDay;
            const isChecked = selectedSet.has(item.id);
            const coverId = getItemDisplayMediaIds(item)[0];
            const thumbUrl = coverId ? mediaMap[coverId] : '';
            const catMeta = getCategoryMeta(item.category);
            const durText = formatDuration(item.suggestedDurationMin);
            const hasBudget = Boolean(item.budget && item.budget.amount !== null);

            return (
              <div
                key={item.id}
                role="listitem"
                className="sw-add-stops-row"
                data-checked={isChecked ? 'true' : undefined}
                data-disabled={isOnCurrentDay ? 'true' : undefined}
                onClick={() => {
                  if (canBatchSelect) toggleSelect(item.id);
                }}
              >
                {/* Left selection control */}
                <div className="sw-add-stops-check-cell">
                  {canBatchSelect ? (
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isChecked}
                      aria-label={`选择 ${item.name}`}
                      className="sw-add-stops-checkbox"
                      data-checked={isChecked ? 'true' : undefined}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSelect(item.id);
                      }}
                    >
                      {isChecked && <Check className="size-3" strokeWidth={2.8} />}
                    </button>
                  ) : (
                    <span className="sw-add-stops-in-day-check" aria-hidden="true">
                      <Check className="size-3" strokeWidth={2.4} />
                    </span>
                  )}
                </div>

                {/* Compact visual thumb or category glyph */}
                <div
                  className="sw-add-stops-thumb"
                  style={
                    thumbUrl
                      ? undefined
                      : {
                          backgroundColor: catMeta.tintBg,
                          borderColor: catMeta.tintBorder,
                          color: catMeta.color,
                        }
                  }
                >
                  {thumbUrl ? (
                    <img src={thumbUrl} alt="" loading="lazy" />
                  ) : (
                    <CategoryGlyph category={item.category} className="size-4" strokeWidth={1.85} />
                  )}
                </div>

                {/* Primary title + structured metadata */}
                <div className="sw-add-stops-info">
                  <div className="sw-add-stops-name-row">
                    <span className="sw-add-stops-name truncate">{item.name}</span>
                    <CategoryPill category={item.category} size="sm" />
                    {supportsPerCapita(item.category) && (
                      <PerCapitaBadge perCapita={item.perCapita} />
                    )}
                    {otherDayIdx >= 0 && (
                      <span className="sw-add-stops-day-tag tabular-nums">
                        {staySpan ? staySpan.shortLabel : `Day ${otherDayIdx + 1}`}
                      </span>
                    )}
                  </div>

                  <div className="sw-add-stops-meta tabular-nums">
                    {hasCoords && item.mainLocation?.mode === 'coords' ? (
                      <span className="sw-add-stops-loc truncate">
                        <MapPin className="size-3 shrink-0 opacity-65" aria-hidden="true" />
                        <span className="truncate">{item.mainLocation.name}</span>
                      </span>
                    ) : (
                      <span className="sw-add-stops-unlocated-tag">待选地点</span>
                    )}

                    {durText && (
                      <>
                        <span className="sw-add-stops-dot" aria-hidden="true" />
                        <span className="inline-flex items-center gap-1 shrink-0">
                          <Clock className="size-3 opacity-60" aria-hidden="true" />
                          <span>{durText}</span>
                        </span>
                      </>
                    )}

                    {hasBudget && item.budget && (
                      <>
                        <span className="sw-add-stops-dot" aria-hidden="true" />
                        <CurrencyAmount
                          budget={item.budget}
                          size="sm"
                          muted={item.budget.amount === 0}
                        />
                      </>
                    )}
                  </div>
                </div>

                {/* Direct 1-click right action */}
                <div
                  className="sw-add-stops-action-cell"
                  onClick={(e) => e.stopPropagation()}
                >
                  {isOnCurrentDay ? (
                    <span className="sw-add-stops-already-tag">已在当天</span>
                  ) : (
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => {
                        if (!targetDayId) return;
                        setSelectedIds((prev) => prev.filter((id) => id !== item.id));
                        setSessionAddedCount((n) => n + 1);
                        onScheduleSingle(item, targetDayId);
                      }}
                    >
                      {otherDayIdx >= 0 ? `移至 ${dayLabel}` : '加入'}
                    </Button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </BeModal>
  );
};
