"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ChevronDown, Minus, Plus, X } from 'lucide-react';
import { Button } from '@/components/motion/button/base';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu';
import { BeModal } from '@/components/ui/BeModal';
import {
  CURRENCIES,
  computeTripBudgetAnalytics,
  convertCurrencyAmount,
  formatCurrencyAmountNumber,
  formatDayDate,
  formatMoneyForCurrency,
  getCurrencyMeta,
  roundMoneyForCurrency,
} from '../../domain/helpers';
import type { CurrencyCode, Day, GuideItem, Trip } from '../../domain/types';
import { CalendarDatePickerPopup } from '../../components/CalendarDatePickerPopup';
import { CurrencyIcon } from '../../components/CurrencyDisplay';

interface Props {
  isOpen: boolean;
  initialFocusField?: 'title' | 'budgetCap';
  trip: Trip;
  days: Day[];
  totalDays: number;
  guideItems: GuideItem[];
  onClose: () => void;
  onSave: (patch: {
    title: string;
    defaultCurrency: CurrencyCode;
    startDate: string;
    budgetCap: number | null;
    totalDays: number;
  }) => void;
}

export const TripEditModal: React.FC<Props> = ({
  isOpen,
  initialFocusField = 'title',
  trip,
  days,
  totalDays,
  guideItems,
  onClose,
  onSave,
}) => {
  const formId = useId();
  const [title, setTitle] = useState(trip.title);
  const [currency, setCurrency] = useState<CurrencyCode>(trip.defaultCurrency);
  const [startDate, setStartDate] = useState(trip.startDate);
  const [desiredDays, setDesiredDays] = useState(totalDays);
  const [budgetCapInput, setBudgetCapInput] = useState(
    trip.budgetCap != null && trip.budgetCap > 0 ? String(trip.budgetCap) : '',
  );
  const [fxPromptFrom, setFxPromptFrom] = useState<CurrencyCode | null>(null);
  const [titleErr, setTitleErr] = useState(false);
  const [budgetCapErr, setBudgetCapErr] = useState(false);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const budgetCapInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    setTitle(trip.title);
    setCurrency(trip.defaultCurrency);
    setStartDate(trip.startDate);
    setDesiredDays(totalDays);
    setBudgetCapInput(
      trip.budgetCap != null && trip.budgetCap > 0 ? String(trip.budgetCap) : '',
    );
    setFxPromptFrom(null);
    setTitleErr(false);
    setBudgetCapErr(false);

    if (initialFocusField === 'budgetCap') {
      const t = window.setTimeout(() => {
        budgetCapInputRef.current?.focus();
        budgetCapInputRef.current?.select();
      }, 60);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [isOpen, trip, totalDays, initialFocusField]);

  const curInfo = getCurrencyMeta(currency);
  const previewAnalytics = useMemo(() => {
    const raw = budgetCapInput.trim();
    const num = raw !== '' && Number.isFinite(Number(raw)) && Number(raw) > 0 ? Number(raw) : null;
    return computeTripBudgetAnalytics(guideItems, currency, num, currency);
  }, [guideItems, currency, budgetCapInput]);

  const dateRangePreview = useMemo(() => {
    if (!startDate) return '';
    const first = formatDayDate(startDate, 0);
    if (desiredDays <= 1) return first;
    const last = formatDayDate(startDate, desiredDays - 1);
    return first && last ? `${first} – ${last}` : first;
  }, [startDate, desiredDays]);

  const shrinkingDisplacedCount = useMemo(() => {
    if (desiredDays >= days.length) return 0;
    const removedIds = new Set(days.slice(desiredDays).map((d) => d.id));
    return guideItems.filter((g) => g.dayId && removedIds.has(g.dayId)).length;
  }, [desiredDays, days, guideItems]);

  const suggestedConvertedCap = useMemo(() => {
    if (!fxPromptFrom || fxPromptFrom === currency) return null;
    const raw = Number(budgetCapInput.trim());
    if (!Number.isFinite(raw) || raw <= 0) return null;
    return roundMoneyForCurrency(convertCurrencyAmount(raw, fxPromptFrom, currency), currency);
  }, [fxPromptFrom, currency, budgetCapInput]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setTitleErr(true);
      titleInputRef.current?.focus();
      return;
    }

    const rawCap = budgetCapInput.trim();
    let parsedCap: number | null = null;
    if (rawCap !== '') {
      const num = Number(rawCap);
      if (!Number.isFinite(num) || num <= 0) {
        setBudgetCapErr(true);
        budgetCapInputRef.current?.focus();
        return;
      }
      parsedCap = Math.round(num * 100) / 100;
    }

    onSave({
      title: title.trim(),
      defaultCurrency: currency,
      startDate,
      budgetCap: parsedCap,
      totalDays: Math.max(1, Math.min(30, desiredDays)),
    });
    onClose();
  };

  return (
    <BeModal
      open={isOpen}
      onClose={onClose}
      width="medium"
      zIndex={400}
      title="旅行设置"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" size="sm" type="submit" form={formId}>
            保存
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} noValidate>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, paddingBlock: 4 }}>
          <div>
            <label htmlFor="trip_title_input" className="sw-field-label">
              旅行名称 <span className="sw-required">*</span>
            </label>
            <input
              ref={titleInputRef}
              id="trip_title_input"
              type="text"
              className="sw-input"
              value={title}
              required
              aria-invalid={titleErr || undefined}
              aria-describedby={titleErr ? 'trip_title_err' : undefined}
              placeholder="如：京都秋日采买志"
              onChange={(e) => {
                setTitle(e.target.value);
                if (titleErr) setTitleErr(false);
              }}
            />
            {titleErr && (
              <div id="trip_title_err" className="sw-inline-error mt-1.5" role="alert">
                请填写旅行名称
              </div>
            )}
          </div>

          <div>
            <label htmlFor="trip_budget_cap_input" className="sw-field-label">
              预算
              <span className="sw-field-optional">选填</span>
            </label>
            <div className="sw-trip-budget-combo">
              <DropdownMenu>
                <DropdownMenuTrigger>
                  <Button
                    id="trip_currency_btn"
                    variant="outline"
                    size="md"
                    className="sw-trip-budget-cur-btn justify-between px-3"
                    aria-label={`预算币种：${curInfo.label}`}
                  >
                    <span className="sw-select-btn-inner sw-currency-option-inner">
                      <CurrencyIcon code={curInfo.code} size={15} />
                      <span>{curInfo.shortName}</span>
                    </span>
                    <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="min-w-48">
                  <DropdownMenuRadioGroup
                    value={currency}
                    onValueChange={(val) => {
                      const nextCur = val as CurrencyCode;
                      if (nextCur !== currency && budgetCapInput.trim() && Number(budgetCapInput) > 0) {
                        setFxPromptFrom((prev) => prev ?? currency);
                      } else {
                        setFxPromptFrom(null);
                      }
                      setCurrency(nextCur);
                    }}
                  >
                    {CURRENCIES.map((c) => (
                      <DropdownMenuRadioItem
                        key={c.code}
                        value={c.code}
                        closeOnSelect
                        className="gap-2"
                      >
                        <CurrencyIcon code={c.code} size={15} />
                        <span>
                          {c.label}（{c.symbol}）
                        </span>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>

              <div
                className="sw-trip-cap-input-wrap flex-1 min-w-0"
                data-invalid={budgetCapErr ? 'true' : undefined}
              >
                <span className="sw-trip-cap-sym" aria-hidden="true">
                  {curInfo.symbol}
                </span>
                <input
                  ref={budgetCapInputRef}
                  id="trip_budget_cap_input"
                  type="text"
                  inputMode="decimal"
                  className="sw-trip-cap-input tabular-nums"
                  value={budgetCapInput}
                  aria-invalid={budgetCapErr || undefined}
                  aria-describedby={budgetCapErr ? 'trip_budget_cap_err' : undefined}
                  placeholder="不设预算，例如 100000"
                  onChange={(e) => {
                    const cleaned = e.target.value.replace(/[^\d.]/g, '');
                    const parts = cleaned.split('.');
                    const normalized =
                      parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : cleaned;
                    setBudgetCapInput(normalized);
                    setFxPromptFrom(null);
                    if (budgetCapErr) setBudgetCapErr(false);
                  }}
                />
                {budgetCapInput && (
                  <button
                    type="button"
                    className="sw-trip-cap-clear"
                    aria-label="清空预算"
                    onClick={() => {
                      setBudgetCapInput('');
                      setBudgetCapErr(false);
                      budgetCapInputRef.current?.focus();
                    }}
                  >
                    <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
            {budgetCapErr && (
              <div id="trip_budget_cap_err" className="sw-inline-error mt-1.5" role="alert">
                请输入大于 0 的预算金额，或留空不设预算
              </div>
            )}
            {suggestedConvertedCap !== null && (
              <div className="sw-trip-fx-hint tabular-nums">
                <span>
                  按参考汇率可折合为{' '}
                  <strong>
                    {curInfo.symbol}
                    {formatMoneyForCurrency(suggestedConvertedCap, currency)}
                  </strong>
                </span>
                <button
                  type="button"
                  className="sw-trip-fx-apply-btn"
                  onClick={() => {
                    setBudgetCapInput(String(suggestedConvertedCap));
                    setFxPromptFrom(null);
                  }}
                >
                  一键折合
                </button>
              </div>
            )}
          </div>

          <div className="sw-form-row-2">
            <div>
              <label htmlFor="trip_startdate_btn" className="sw-field-label">
                出发日期
                <span className="sw-field-optional">选填</span>
              </label>
              <CalendarDatePickerPopup
                id="trip_startdate_btn"
                value={startDate}
                onChange={setStartDate}
              />
            </div>

            <div>
              <span className="sw-field-label">行程天数</span>
              <div className="sw-day-stepper" role="group" aria-label="行程总天数">
                <button
                  type="button"
                  className="sw-day-step-btn"
                  aria-label="减少一天"
                  disabled={desiredDays <= 1}
                  onClick={() => setDesiredDays((d) => Math.max(1, d - 1))}
                >
                  <Minus className="size-3.5" strokeWidth={2} />
                </button>
                <span className="sw-day-step-val tabular-nums">{desiredDays} 天</span>
                <button
                  type="button"
                  className="sw-day-step-btn"
                  aria-label="增加一天"
                  disabled={desiredDays >= 30}
                  onClick={() => setDesiredDays((d) => Math.min(30, d + 1))}
                >
                  <Plus className="size-3.5" strokeWidth={2} />
                </button>
              </div>
            </div>
          </div>

          {dateRangePreview && (
            <div className="sw-trip-date-preview tabular-nums">
              日期范围：{dateRangePreview}
            </div>
          )}

          {shrinkingDisplacedCount > 0 && (
            <div className="sw-doc-field-note sw-doc-field-note--tight" data-tone="warn" role="status">
              <AlertTriangle className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>
                缩短至 {desiredDays} 天后，原第 {desiredDays + 1}–{days.length} 天的{' '}
                {shrinkingDisplacedCount} 个项目会回到待安排清单
              </span>
            </div>
          )}

          <div className="sw-trip-summary-box">
            <div className="sw-trip-summary-stacked">
              <div className="sw-form-row-2">
                <div>
                  <div className="sw-trip-summary-label">总天数</div>
                  <strong className="sw-trip-summary-val tabular-nums">{desiredDays} 天</strong>
                </div>
                <div>
                  <div className="sw-trip-summary-label">
                    预计花费
                    {previewAnalytics.hasFxConversion ? '（参考汇率折合）' : ''}
                  </div>
                  {previewAnalytics.currencyBreakdown.length === 0 ? (
                    <strong className="sw-trip-summary-val" data-muted="true" aria-label="暂无花费">
                      —
                    </strong>
                  ) : (
                    <strong className="sw-trip-summary-val sw-trip-summary-money tabular-nums">
                      <CurrencyIcon code={currency} size={15} />
                      <span>
                        {curInfo.symbol}
                        {formatMoneyForCurrency(previewAnalytics.totalSpent, currency)}
                      </span>
                    </strong>
                  )}
                </div>
              </div>

              {previewAnalytics.currencyBreakdown.length > 1 && (
                <>
                  <div className="sw-trip-summary-divider" />
                  <div className="sw-trip-summary-ledger">
                    {previewAnalytics.currencyBreakdown.map((entry) => (
                      <div key={entry.code} className="sw-currency-ledger-row">
                        <span className="sw-currency-ledger-left">
                          <CurrencyIcon code={entry.code} size={14} />
                          <span>{entry.shortName}</span>
                          <span className="sw-currency-ledger-count tabular-nums">
                            {entry.count} 项
                          </span>
                        </span>
                        <strong className="sw-currency-ledger-val tabular-nums">
                          {entry.symbol}
                          {formatCurrencyAmountNumber(entry.amount)}
                        </strong>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </form>
    </BeModal>
  );
};
