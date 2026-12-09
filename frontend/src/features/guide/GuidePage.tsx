"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  Search,
  Table2,
  X,
} from 'lucide-react';
import { Button } from '@/components/motion/button/base';
import { Tooltip } from '@/components/motion/tooltip';
import { BeIconButton } from '@/components/ui/BeIconButton';
import { BeEmptyState } from '@/components/ui/BeEmptyState';
import type {
  CurrencyCode,
  Day,
  GuideCategory,
  GuideItem,
  GuideLayout,
  ScheduleFilter,
} from '../../domain/types';
import {
  GUIDE_CATEGORIES,
  formatMoneyForCurrency,
  getCategoryMeta,
  getCurrencyMeta,
  type TripBudgetAnalytics,
} from '../../domain/helpers';
import {
  CatalogDatumDiagram,
  FilterReticleDiagram,
} from '../../components/FieldGuideDiagrams';
import {
  BudgetBreakdownPopover,
  CurrencyViewSwitcher,
} from '../../components/BudgetCurrencyControls';
import { MagneticStickerAddButton } from '../../components/MagneticStickerAddButton';
import { CategoryGlyph } from '../../components/CategoryBadge';
import { GuideTableView } from './GuideTableView';
import { GuideGalleryView } from './GuideGalleryView';
import type { ViewerMode } from './PhotoLightboxModal';

interface Props {
  items: GuideItem[];
  days: Day[];
  startDate: string;
  budgetAnalytics: TripBudgetAnalytics;
  displayCurrency: CurrencyCode;
  onChangeDisplayCurrency: (code: CurrencyCode) => void;
  mediaMap: Record<string, string>;
  layout: GuideLayout;
  onChangeLayout: (layout: GuideLayout) => void;
  onOpenCreate: (category?: GuideCategory) => void;
  onOpenEdit: (item: GuideItem) => void;
  onOpenBudgetCapSetting: () => void;
  onDeleteItem: (item: GuideItem) => void;
  onScheduleToDay: (item: GuideItem, dayId: string) => void;
  onScheduleRange?: (
    item: GuideItem,
    startDayId: string | null,
    endDayId: string | null,
  ) => void;
  onUnschedule: (item: GuideItem) => void;
  onJumpToScheduleDay: (dayId: string, itemId: string) => void;
  onOpenLightbox: (item: GuideItem, startIdx?: number, mode?: ViewerMode) => void;
  onPreviewLocation: (item: GuideItem, initialFocusId?: string) => void;
}

const ROWS_PER_PAGE = 12;
const SEARCH_DEBOUNCE_MS = 450;

export const GuidePage: React.FC<Props> = ({
  items,
  days,
  startDate,
  budgetAnalytics,
  displayCurrency,
  onChangeDisplayCurrency,
  mediaMap,
  layout,
  onChangeLayout,
  onOpenCreate,
  onOpenEdit,
  onOpenBudgetCapSetting,
  onDeleteItem,
  onScheduleToDay,
  onScheduleRange,
  onUnschedule,
  onJumpToScheduleDay,
  onOpenLightbox,
  onPreviewLocation,
}) => {
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [schedFilter, setSchedFilter] = useState<ScheduleFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | GuideCategory>('all');
  const [page, setPage] = useState(1);
  const [hoveredCategory, setHoveredCategory] = useState<GuideCategory | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchDebounceTimerRef = useRef<number | null>(null);
  const isSearchComposingRef = useRef(false);

  const cancelPendingSearchDebounce = () => {
    if (searchDebounceTimerRef.current !== null) {
      window.clearTimeout(searchDebounceTimerRef.current);
      searchDebounceTimerRef.current = null;
    }
  };

  const scheduleSearchDebounce = (nextVal: string) => {
    cancelPendingSearchDebounce();
    if (!nextVal.trim()) {
      setDebouncedSearch('');
      setPage(1);
      return;
    }
    searchDebounceTimerRef.current = window.setTimeout(() => {
      searchDebounceTimerRef.current = null;
      setDebouncedSearch(nextVal);
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
  };

  const commitSearchImmediately = (nextVal: string) => {
    cancelPendingSearchDebounce();
    setSearch(nextVal);
    setDebouncedSearch(nextVal);
    setPage(1);
  };

  useEffect(() => () => cancelPendingSearchDebounce(), []);

  const isSearchPending = search.trim() !== debouncedSearch.trim();

  const displayCurMeta = useMemo(() => getCurrencyMeta(displayCurrency), [displayCurrency]);

  const categoryCounts = useMemo(() => {
    const counts: Partial<Record<GuideCategory, number>> = {};
    for (const item of items) {
      const cat = item.category || 'shopping';
      counts[cat] = (counts[cat] || 0) + 1;
    }
    return GUIDE_CATEGORIES.filter((cat) => (counts[cat.id] || 0) > 0).map((cat) => ({
      ...cat,
      count: counts[cat.id] || 0,
    }));
  }, [items]);

  const categoryScopedItems = useMemo(() => {
    if (categoryFilter === 'all') return items;
    return items.filter((item) => (item.category || 'shopping') === categoryFilter);
  }, [items, categoryFilter]);

  const filterCounts = useMemo(() => {
    let scheduled = 0;
    for (const item of categoryScopedItems) {
      if (item.dayId) scheduled += 1;
    }
    const all = categoryScopedItems.length;
    return {
      all,
      scheduled,
      unscheduled: Math.max(0, all - scheduled),
    };
  }, [categoryScopedItems]);

  const budgetFillPct =
    budgetAnalytics.usedPct !== null ? Math.min(100, Math.max(0, budgetAnalytics.usedPct)) : 0;
  const currencyCount = budgetAnalytics.currencyBreakdown.length;
  const breakdownTriggerLabel =
    currencyCount > 1
      ? `含 ${currencyCount} 种货币`
      : budgetAnalytics.hasFxConversion
        ? '参考汇率折算'
        : '明细';

  // Multi-segment donut chart geometry for Category Breakdown (Zone 2)
  const donutRadius = 26;
  const donutCircumference = 2 * Math.PI * donutRadius;
  const donutSegments = useMemo(() => {
    const active = budgetAnalytics.activeCategories;
    const total = active.reduce((sum, c) => sum + c.amount, 0);
    if (total <= 0) return [];
    const gapPx = active.length > 1 ? 2.5 : 0;
    let offset = 0;
    return active.map((cat) => {
      const rawLen = (cat.amount / total) * donutCircumference;
      const drawLen = Math.max(2, rawLen - gapPx);
      const seg = {
        ...cat,
        dashArray: `${drawLen} ${donutCircumference - drawLen}`,
        dashOffset: -offset,
      };
      offset += rawLen;
      return seg;
    });
  }, [budgetAnalytics.activeCategories, donutCircumference]);

  const activeHighlightCat: GuideCategory | null =
    hoveredCategory ?? (categoryFilter !== 'all' ? categoryFilter : null);

  const focusedCat =
    (activeHighlightCat
      ? budgetAnalytics.activeCategories.find((c) => c.id === activeHighlightCat)
      : null) ?? budgetAnalytics.activeCategories[0] ?? null;

  const toggleCategoryFilter = (cat: GuideCategory) => {
    setCategoryFilter((prev) => (prev === cat ? 'all' : cat));
    setPage(1);
  };

  const filteredItems = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return categoryScopedItems.filter((item) => {
      if (schedFilter === 'unscheduled' && item.dayId) return false;
      if (schedFilter === 'scheduled' && !item.dayId) return false;
      if (q) {
        const hay = `${item.name} ${item.note || ''} ${item.mainLocation?.name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [categoryScopedItems, debouncedSearch, schedFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / ROWS_PER_PAGE));

  useEffect(() => {
    if (items.length === 0) {
      if (search || debouncedSearch) {
        cancelPendingSearchDebounce();
        setSearch('');
        setDebouncedSearch('');
      }
      if (schedFilter !== 'all') setSchedFilter('all');
      if (categoryFilter !== 'all') setCategoryFilter('all');
      if (page !== 1) setPage(1);
    } else if (
      categoryFilter !== 'all' &&
      !items.some((item) => (item.category || 'shopping') === categoryFilter)
    ) {
      setCategoryFilter('all');
      setPage(1);
    }
  }, [items, search, debouncedSearch, schedFilter, categoryFilter, page]);

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const safePage = Math.min(page, totalPages);
  const pageStartIdx = (safePage - 1) * ROWS_PER_PAGE;
  const pageItems = filteredItems.slice(pageStartIdx, pageStartIdx + ROWS_PER_PAGE);
  const rangeStart = filteredItems.length === 0 ? 0 : pageStartIdx + 1;
  const rangeEnd = Math.min(pageStartIdx + pageItems.length, filteredItems.length);

  const emptyFilterCopy = useMemo(() => {
    const trimmed = debouncedSearch.trim();
    const catScope =
      categoryFilter !== 'all' ? `「${getCategoryMeta(categoryFilter).label}」` : '';
    const hasExtraFilters = schedFilter !== 'all' || categoryFilter !== 'all';
    if (trimmed) {
      const displayQuery = trimmed.length > 24 ? `${trimmed.slice(0, 24)}…` : trimmed;
      const schedHint =
        schedFilter === 'unscheduled'
          ? '待安排'
          : schedFilter === 'scheduled'
            ? '已安排'
            : '';
      const scopeHint = [catScope, schedHint ? `「${schedHint}」` : ''].filter(Boolean).join('');
      return {
        header: '无匹配结果',
        description: `在${scopeHint ? `${scopeHint}中` : '当前清单中'}未找到包含「${displayQuery}」的项目，可更换关键词或${
          !hasExtraFilters ? '清空搜索' : '重置筛选'
        }。`,
        actionLabel: !hasExtraFilters ? '清空搜索' : '重置筛选',
        focusSearchAfterReset: !hasExtraFilters,
      };
    }
    if (schedFilter === 'unscheduled') {
      return {
        header: `${catScope || '当前'}已全部加入计划`,
        description: `当前${catScope || '所有'}清单项都已安排日程日`,
        actionLabel: '查看全部',
        focusSearchAfterReset: false,
      };
    }
    return {
      header: `暂无已安排${catScope ? `${getCategoryMeta(categoryFilter as GuideCategory).label}项` : '项目'}`,
      description: '在列表中点击「加入计划」即可安排到日程',
      actionLabel: '查看全部',
      focusSearchAfterReset: false,
    };
  }, [debouncedSearch, schedFilter, categoryFilter]);

  return (
    <section className="sw-page-stack" aria-labelledby="guide_page_heading">
      <h1 id="guide_page_heading" className="sr-only">
        清单
      </h1>

      <header className="sw-ledger-ticket" aria-label="预算进度与分类占比">
        {/* Zone 1: Budget Execution (Spending vs. Trip Budget) */}
        <div className="sw-ledger-zone sw-ledger-zone--budget">
          <div className="sw-zone-head">
            <span className="sw-zone-title">预计花费</span>
            <CurrencyViewSwitcher
              value={displayCurrency}
              budgetCurrency={budgetAnalytics.budgetCurrency}
              onChange={onChangeDisplayCurrency}
              size="xs"
              align="end"
            />
          </div>

          <div className="sw-budget-figure-row">
            <div className="sw-budget-figure-main tabular-nums">
              <strong
                className="sw-budget-spent-num"
                data-empty={budgetAnalytics.totalSpent === 0 ? 'true' : undefined}
              >
                {displayCurMeta.symbol}
                {formatMoneyForCurrency(budgetAnalytics.totalSpent, displayCurrency)}
              </strong>

              {budgetAnalytics.budgetAmount !== null ? (
                <span className="sw-budget-goal-group">
                  <span className="sw-budget-goal-slash" aria-hidden="true">
                    /
                  </span>
                  <Tooltip content="调整预算" openOnTap={false}>
                    <button
                      type="button"
                      className="sw-budget-goal-btn tabular-nums"
                      onClick={onOpenBudgetCapSetting}
                      aria-label={`预算 ${displayCurMeta.symbol}${formatMoneyForCurrency(budgetAnalytics.budgetAmount, displayCurrency)}，点击调整`}
                    >
                      <span className="sw-budget-goal-val">
                        {displayCurMeta.symbol}
                        {formatMoneyForCurrency(budgetAnalytics.budgetAmount, displayCurrency)}
                      </span>
                    </button>
                  </Tooltip>
                </span>
              ) : (
                <span className="sw-budget-goal-group">
                  <span className="sw-budget-goal-slash" aria-hidden="true">
                    /
                  </span>
                  <Tooltip content="设置预算上限" openOnTap={false}>
                    <button
                      type="button"
                      className="sw-budget-goal-btn sw-budget-goal-btn--infinity"
                      onClick={onOpenBudgetCapSetting}
                      aria-label="预算无上限，点击设置预算上限"
                    >
                      <svg
                        className="sw-budget-infinity-svg"
                        width="20"
                        height="11"
                        viewBox="0 0 24 12"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M7.1 2.2C4.65 2.2 2.8 3.9 2.8 6C2.8 8.1 4.65 9.8 7.1 9.8C10.1 9.8 11.4 6 12 6C12.6 6 13.9 2.2 16.9 2.2C19.35 2.2 21.2 3.9 21.2 6C21.2 8.1 19.35 9.8 16.9 9.8C13.9 9.8 12.6 6 12 6C11.4 6 10.1 2.2 7.1 2.2Z"
                          stroke="currentColor"
                          strokeWidth="1.7"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                  </Tooltip>
                </span>
              )}
            </div>

            {budgetAnalytics.usedPct !== null ? (
              <span
                className="sw-budget-pct-readout tabular-nums"
                data-status={budgetAnalytics.status}
              >
                {budgetAnalytics.usedPct}%
              </span>
            ) : (
              <span className="sw-budget-pct-readout sw-budget-pct-readout--unlimited">
                无上限
              </span>
            )}
          </div>

          <div
            className="sw-budget-progress-track"
            data-status={budgetAnalytics.status}
            role="progressbar"
            aria-label="预算进度"
            aria-valuemin={0}
            aria-valuemax={budgetAnalytics.budgetAmount ?? Math.max(1, budgetAnalytics.totalSpent)}
            aria-valuenow={budgetAnalytics.totalSpent}
            aria-valuetext={
              budgetAnalytics.budgetAmount !== null
                ? `预计花费 ${displayCurMeta.symbol}${formatMoneyForCurrency(budgetAnalytics.totalSpent, displayCurrency)}，预算 ${displayCurMeta.symbol}${formatMoneyForCurrency(budgetAnalytics.budgetAmount, displayCurrency)}（${budgetAnalytics.usedPct}%）`
                : `预计花费 ${displayCurMeta.symbol}${formatMoneyForCurrency(budgetAnalytics.totalSpent, displayCurrency)}，预算无上限`
            }
          >
            {budgetAnalytics.budgetAmount !== null && budgetFillPct > 0 && (
              <div
                className="sw-budget-progress-fill"
                data-status={budgetAnalytics.status}
                style={{ width: `${budgetFillPct}%` }}
              />
            )}
            {budgetAnalytics.budgetAmount === null && (
              <div
                className="sw-budget-unlimited-ribbon"
                data-active={budgetAnalytics.totalSpent > 0 ? 'true' : undefined}
                aria-hidden="true"
              />
            )}
            {budgetAnalytics.overCapMarkerPct !== null && (
              <span
                className="sw-budget-cap-marker"
                style={{ left: `${budgetAnalytics.overCapMarkerPct}%` }}
                aria-hidden="true"
              />
            )}
          </div>

          <div className="sw-budget-foot-row">
            <span
              className="sw-budget-status-text tabular-nums"
              data-status={budgetAnalytics.status}
            >
              {budgetAnalytics.remaining !== null ? (
                budgetAnalytics.remaining >= 0 ? (
                  <>
                    {budgetAnalytics.status === 'warn' && (
                      <span className="sw-status-dot" data-status="warn" aria-hidden="true" />
                    )}
                    <span>剩余</span>
                    <strong>
                      {displayCurMeta.symbol}
                      {formatMoneyForCurrency(budgetAnalytics.remaining, displayCurrency)}
                    </strong>
                  </>
                ) : (
                  <>
                    <span className="sw-status-dot" data-status="over" aria-hidden="true" />
                    <span>超支</span>
                    <strong>
                      {displayCurMeta.symbol}
                      {formatMoneyForCurrency(Math.abs(budgetAnalytics.remaining), displayCurrency)}
                    </strong>
                  </>
                )
              ) : (
                <button
                  type="button"
                  className="sw-budget-set-ghost"
                  onClick={onOpenBudgetCapSetting}
                >
                  设置上限
                </button>
              )}
            </span>

            {currencyCount > 0 && (
              <BudgetBreakdownPopover
                analytics={budgetAnalytics}
                placement="bottom-end"
                trigger={({ toggle, triggerRef, ariaExpanded }) => (
                  <button
                    ref={triggerRef as React.RefCallback<HTMLButtonElement>}
                    type="button"
                    className="sw-budget-detail-btn"
                    data-multi={currencyCount > 1 || budgetAnalytics.hasFxConversion ? 'true' : undefined}
                    aria-expanded={ariaExpanded}
                    onClick={toggle}
                  >
                    <span>{breakdownTriggerLabel}</span>
                    <ChevronDown className="size-3" strokeWidth={2} aria-hidden="true" />
                  </button>
                )}
              />
            )}
          </div>
        </div>

        {/* Zone 2: Category Share Breakdown (Donut Ring + Active Categories Only) */}
        <div className="sw-ledger-zone sw-ledger-zone--cats">
          <div className="sw-zone-head">
            <span className="sw-zone-title">分类占比</span>
          </div>

          {budgetAnalytics.activeCategories.length > 0 ? (
            <div className="sw-cat-body">
              <div className="sw-cat-donut">
                <svg
                  className="sw-cat-donut-svg"
                  width="68"
                  height="68"
                  viewBox="0 0 68 68"
                  fill="none"
                  role="img"
                  aria-label="分类预算占比环形图"
                >
                  <circle
                    className="sw-cat-donut-track"
                    cx="34"
                    cy="34"
                    r={donutRadius}
                    strokeWidth="7.5"
                  />
                  {donutSegments.map((seg) => {
                    const isDimmed = activeHighlightCat !== null && activeHighlightCat !== seg.id;
                    const isHighlighted = activeHighlightCat === seg.id;
                    return (
                      <circle
                        key={seg.id}
                        className="sw-cat-donut-seg"
                        cx="34"
                        cy="34"
                        r={donutRadius}
                        stroke={seg.color}
                        strokeWidth={isHighlighted ? 9 : 7.5}
                        strokeDasharray={seg.dashArray}
                        strokeDashoffset={seg.dashOffset}
                        strokeLinecap="butt"
                        transform="rotate(-90 34 34)"
                        data-dimmed={isDimmed ? 'true' : undefined}
                        onPointerEnter={() => setHoveredCategory(seg.id)}
                        onPointerLeave={() => setHoveredCategory(null)}
                        onClick={() => toggleCategoryFilter(seg.id)}
                      />
                    );
                  })}
                </svg>
                {focusedCat && (
                  <div className="sw-cat-donut-center tabular-nums">
                    <span className="sw-cat-donut-pct">{focusedCat.spendPct}%</span>
                    <span className="sw-cat-donut-sub">{focusedCat.label}</span>
                  </div>
                )}
              </div>

              <div
                className="sw-cat-rows"
                data-cols={budgetAnalytics.activeCategories.length >= 4 ? '2' : '1'}
                role="list"
                aria-label="分类预计花费占比"
              >
                {budgetAnalytics.activeCategories.map((cat) => {
                  const isSelected = categoryFilter === cat.id;
                  const isHighlighted = activeHighlightCat === cat.id;
                  const isDimmed = activeHighlightCat !== null && activeHighlightCat !== cat.id;
                  return (
                    <Tooltip
                      key={cat.id}
                      side="top"
                      sideOffset={6}
                      openOnTap={false}
                      content={
                        <span className="tabular-nums">
                          {cat.label} · {cat.count} 项 · {displayCurMeta.symbol}
                          {formatMoneyForCurrency(cat.amount, displayCurrency)}（{cat.spendPct}%）
                        </span>
                      }
                    >
                      <button
                        type="button"
                        role="listitem"
                        className="sw-cat-row tabular-nums"
                        aria-pressed={isSelected}
                        data-selected={isSelected ? 'true' : undefined}
                        data-highlighted={isHighlighted ? 'true' : undefined}
                        data-dimmed={isDimmed ? 'true' : undefined}
                        onPointerEnter={() => setHoveredCategory(cat.id)}
                        onPointerLeave={() => setHoveredCategory(null)}
                        onClick={() => toggleCategoryFilter(cat.id)}
                      >
                        <span className="sw-cat-row-left">
                          <span
                            className="sw-cat-row-dot"
                            style={{ backgroundColor: cat.color }}
                            aria-hidden="true"
                          />
                          <span className="sw-cat-row-name">{cat.label}</span>
                          <span className="sw-cat-row-count">{cat.count} 项</span>
                        </span>
                        <span className="sw-cat-row-bar" aria-hidden="true">
                          <span
                            className="sw-cat-row-bar-fill"
                            style={{
                              width: `${Math.max(cat.spendPct, 3)}%`,
                              backgroundColor: cat.color,
                            }}
                          />
                        </span>
                        <span className="sw-cat-row-right">
                          <span className="sw-cat-row-amt">
                            {displayCurMeta.symbol}
                            {formatMoneyForCurrency(cat.amount, displayCurrency)}
                          </span>
                          <span className="sw-cat-row-pct">{cat.spendPct}%</span>
                        </span>
                      </button>
                    </Tooltip>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="sw-cat-body sw-cat-body--empty">
              <div className="sw-cat-donut" aria-hidden="true">
                <svg
                  className="sw-cat-donut-svg"
                  width="68"
                  height="68"
                  viewBox="0 0 68 68"
                  fill="none"
                >
                  <circle
                    className="sw-cat-donut-track"
                    cx="34"
                    cy="34"
                    r={donutRadius}
                    strokeWidth="7.5"
                  />
                </svg>
                <div className="sw-cat-donut-center">
                  <span className="sw-cat-donut-pct sw-cat-donut-pct--muted">—</span>
                </div>
              </div>
              <span className="sw-cat-empty-note">暂无</span>
            </div>
          )}
        </div>
      </header>

      <div className="sw-catalog-section">
        {items.length > 0 && (
          <div className="sw-toolbar">
            <div className="sw-search-box">
              <div className="sw-search-wrap">
                <span
                  className="sw-search-icon"
                  data-pending={isSearchPending ? 'true' : undefined}
                  aria-hidden="true"
                >
                  <Search className="size-3.5" strokeWidth={1.6} />
                </span>
                <input
                  ref={searchInputRef}
                  type="search"
                  className="sw-search-input"
                  aria-label="搜索清单"
                  placeholder="搜索清单…"
                  value={search}
                  onCompositionStart={() => {
                    isSearchComposingRef.current = true;
                  }}
                  onCompositionEnd={(e) => {
                    isSearchComposingRef.current = false;
                    scheduleSearchDebounce((e.target as HTMLInputElement).value);
                  }}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setSearch(nextVal);
                    if (!isSearchComposingRef.current) {
                      scheduleSearchDebounce(nextVal);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitSearchImmediately(search);
                    } else if (e.key === 'Escape' && search) {
                      e.preventDefault();
                      commitSearchImmediately('');
                    }
                  }}
                />
                {search && (
                  <span className="sw-search-clear">
                    <BeIconButton
                      icon={<X className="size-3.5" strokeWidth={1.75} />}
                      label="清空搜索词"
                      showTooltip
                      variant="ghost"
                      compact
                      onClick={() => {
                        commitSearchImmediately('');
                        requestAnimationFrame(() => searchInputRef.current?.focus());
                      }}
                    />
                  </span>
                )}
              </div>
            </div>

            <div className="sw-toolbar-controls">
              <div className="sw-segmented-bar" role="group" aria-label="计划状态筛选">
                <button
                  type="button"
                  className="sw-seg-item"
                  aria-pressed={schedFilter === 'all'}
                  onClick={() => {
                    setSchedFilter('all');
                    setPage(1);
                  }}
                >
                  <span>全部</span>
                  <span
                    className="sw-nav-count tabular-nums"
                    data-active={schedFilter === 'all' ? 'true' : 'false'}
                  >
                    {filterCounts.all}
                  </span>
                </button>
                <button
                  type="button"
                  className="sw-seg-item"
                  aria-pressed={schedFilter === 'unscheduled'}
                  onClick={() => {
                    setSchedFilter('unscheduled');
                    setPage(1);
                  }}
                >
                  <span>待安排</span>
                  <span
                    className="sw-nav-count tabular-nums"
                    data-active={schedFilter === 'unscheduled' ? 'true' : 'false'}
                  >
                    {filterCounts.unscheduled}
                  </span>
                </button>
                <button
                  type="button"
                  className="sw-seg-item"
                  aria-pressed={schedFilter === 'scheduled'}
                  onClick={() => {
                    setSchedFilter('scheduled');
                    setPage(1);
                  }}
                >
                  <span>已安排</span>
                  <span
                    className="sw-nav-count tabular-nums"
                    data-active={schedFilter === 'scheduled' ? 'true' : 'false'}
                  >
                    {filterCounts.scheduled}
                  </span>
                </button>
              </div>

              <div className="sw-toolbar-right">
                <div className="sw-segmented-bar sw-view-toggle-bar" role="group" aria-label="展示视图切换">
                  <Tooltip content="表格视图" asLabel openOnTap={false}>
                    <button
                      type="button"
                      className="sw-seg-item sw-seg-icon-only"
                      aria-pressed={layout === 'table'}
                      onClick={() => onChangeLayout('table')}
                    >
                      <Table2 className="size-4" strokeWidth={1.6} aria-hidden="true" />
                    </button>
                  </Tooltip>
                  <Tooltip content="画廊视图" asLabel openOnTap={false}>
                    <button
                      type="button"
                      className="sw-seg-item sw-seg-icon-only"
                      aria-pressed={layout === 'gallery'}
                      onClick={() => onChangeLayout('gallery')}
                    >
                      <LayoutGrid className="size-4" strokeWidth={1.6} aria-hidden="true" />
                    </button>
                  </Tooltip>
                </div>

                <MagneticStickerAddButton onSelectCategory={(cat) => onOpenCreate(cat)} />
              </div>
            </div>
          </div>
        )}

        {items.length > 0 && categoryCounts.length > 1 && (
          <div className="sw-cat-filter-strip" role="group" aria-label="按分类筛选清单">
            <button
              type="button"
              className="sw-cat-filter-pill"
              aria-pressed={categoryFilter === 'all'}
              onClick={() => {
                setCategoryFilter('all');
                setPage(1);
              }}
            >
              <span>全部分类</span>
              <span className="sw-cat-filter-num tabular-nums">{items.length}</span>
            </button>
            {categoryCounts.map((cat) => {
              const isSelected = categoryFilter === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  className="sw-cat-filter-pill"
                  aria-pressed={isSelected}
                  onClick={() => toggleCategoryFilter(cat.id)}
                >
                  <span
                    className="sw-cat-filter-glyph"
                    style={{ color: isSelected ? '#FFFFFF' : cat.color }}
                    aria-hidden="true"
                  >
                    <CategoryGlyph category={cat.id} className="size-3.5" strokeWidth={1.9} />
                  </span>
                  <span>{cat.label}</span>
                  <span className="sw-cat-filter-num tabular-nums">{cat.count}</span>
                </button>
              );
            })}
          </div>
        )}

        <div className="sw-catalog-stage">
          {filteredItems.length === 0 ? (
            <div
              className={
                items.length === 0
                  ? 'sw-empty-surface sw-empty-surface--radial'
                  : 'sw-empty-surface'
              }
            >
              {items.length === 0 ? (
                <BeEmptyState
                  title="暂无清单项"
                  description="记录想去的地点、好物与灵感参考"
                  illustration={() => <CatalogDatumDiagram />}
                  action={
                    <MagneticStickerAddButton
                      menuLayout="radial"
                      onSelectCategory={(cat) => onOpenCreate(cat)}
                    />
                  }
                />
              ) : (
                <BeEmptyState
                  title={emptyFilterCopy.header}
                  description={emptyFilterCopy.description}
                  illustration={() => <FilterReticleDiagram />}
                  action={
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        commitSearchImmediately('');
                        setSchedFilter('all');
                        setCategoryFilter('all');
                        if (emptyFilterCopy.focusSearchAfterReset) {
                          requestAnimationFrame(() => searchInputRef.current?.focus());
                        }
                      }}
                    >
                      {emptyFilterCopy.actionLabel}
                    </Button>
                  }
                />
              )}
            </div>
          ) : (
            <div className="sw-catalog-content">
              {layout === 'table' ? (
                <GuideTableView
                  items={pageItems}
                  days={days}
                  startDate={startDate}
                  mediaMap={mediaMap}
                  onScheduleToDay={onScheduleToDay}
                  onScheduleRange={onScheduleRange}
                  onUnschedule={onUnschedule}
                  onJumpToScheduleDay={onJumpToScheduleDay}
                  onEdit={onOpenEdit}
                  onDelete={onDeleteItem}
                  onOpenLightbox={onOpenLightbox}
                  onPreviewLocation={onPreviewLocation}
                />
              ) : (
                <GuideGalleryView
                  items={pageItems}
                  days={days}
                  startDate={startDate}
                  mediaMap={mediaMap}
                  onScheduleToDay={onScheduleToDay}
                  onScheduleRange={onScheduleRange}
                  onUnschedule={onUnschedule}
                  onJumpToScheduleDay={onJumpToScheduleDay}
                  onEdit={onOpenEdit}
                  onDelete={onDeleteItem}
                  onOpenLightbox={onOpenLightbox}
                  onPreviewLocation={onPreviewLocation}
                />
              )}

              {totalPages > 1 && (
                <nav
                  className="sw-pagination-bar"
                  aria-label={layout === 'table' ? '清单表格分页' : '清单画廊分页'}
                >
                  <span className="sw-meta-text tabular-nums">
                    第 {rangeStart}–{rangeEnd} 项，共 {filteredItems.length} 项 · {safePage} / {totalPages} 页
                  </span>
                  <div className="sw-pagination-actions">
                    <BeIconButton
                      icon={<ChevronLeft className="size-4" strokeWidth={1.6} />}
                      label="上一页"
                      showTooltip
                      variant="outline"
                      compact
                      className="max-[680px]:h-8 max-[680px]:w-8"
                      disabled={safePage <= 1}
                      onClick={() => setPage(Math.max(1, safePage - 1))}
                    />
                    <BeIconButton
                      icon={<ChevronRight className="size-4" strokeWidth={1.6} />}
                      label="下一页"
                      showTooltip
                      variant="outline"
                      compact
                      className="max-[680px]:h-8 max-[680px]:w-8"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage(Math.min(totalPages, safePage + 1))}
                    />
                  </div>
                </nav>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
