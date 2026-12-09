"use client";

import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu';
import { Tooltip } from '@/components/motion/tooltip';
import { BePopover, type BePopoverPlacement } from '@/components/ui/BePopover';
import type { CurrencyCode } from '../domain/types';
import {
  CURRENCIES,
  formatCurrencyAmountNumber,
  formatFxRateLabel,
  formatMoneyForCurrency,
  getCurrencyMeta,
  type TripBudgetAnalytics,
} from '../domain/helpers';
import { CurrencyIcon } from './CurrencyDisplay';

export interface CurrencyViewSwitcherProps {
  value: CurrencyCode;
  budgetCurrency: CurrencyCode;
  onChange: (next: CurrencyCode) => void;
  size?: 'xs' | 'sm';
  align?: 'start' | 'end';
}

export const CurrencyViewSwitcher: React.FC<CurrencyViewSwitcherProps> = ({
  value,
  budgetCurrency,
  onChange,
  size = 'sm',
  align = 'end',
}) => {
  const curMeta = getCurrencyMeta(value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger>
        <button
          type="button"
          className="sw-cur-switch-btn"
          data-size={size}
          aria-label={`切换展示币种，当前 ${curMeta.label}`}
        >
          <CurrencyIcon code={value} size={size === 'xs' ? 13 : 14} />
          <span className="sw-cur-switch-code">{value}</span>
          <ChevronDown className="size-3 text-muted-foreground" strokeWidth={2} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="min-w-48">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => onChange(next as CurrencyCode)}
        >
          {CURRENCIES.map((c) => (
            <DropdownMenuRadioItem
              key={c.code}
              value={c.code}
              closeOnSelect
              className="gap-2 justify-between"
            >
              <span className="sw-currency-option-inner">
                <CurrencyIcon code={c.code} size={14} />
                <span>{c.label}</span>
              </span>
              {c.code === budgetCurrency && (
                <span className="sw-cur-option-tag">预算币种</span>
              )}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export interface BudgetBreakdownPopoverProps {
  analytics: TripBudgetAnalytics;
  placement?: BePopoverPlacement;
  trigger: (args: {
    open: boolean;
    toggle: () => void;
    triggerRef: React.RefCallback<HTMLElement>;
    ariaExpanded: boolean;
  }) => React.ReactNode;
}

export const BudgetBreakdownPopover: React.FC<BudgetBreakdownPopoverProps> = ({
  analytics,
  placement = 'bottom-start',
  trigger,
}) => {
  const [open, setOpen] = useState(false);
  const displayMeta = getCurrencyMeta(analytics.displayCurrency);
  const hasConversionInItems = analytics.currencyBreakdown.some((e) => !e.isNative);

  return (
    <BePopover
      isOpen={open}
      onClose={() => setOpen(false)}
      placement={placement}
      sideOffset={8}
      zIndex={620}
      label="预计花费币种明细"
      panelClassName="sw-fx-popover-panel"
      trigger={(tp) =>
        trigger({
          open,
          toggle: () => setOpen((prev) => !prev),
          triggerRef: tp.ref,
          ariaExpanded: tp['aria-expanded'],
        })
      }
      content={() => (
        <div className="sw-fx-popover" onClick={(e) => e.stopPropagation()}>
          <div className="sw-fx-popover-head">
            <span className="sw-fx-popover-title">币种明细</span>
            {hasConversionInItems && (
              <span className="sw-fx-popover-note">参考汇率</span>
            )}
          </div>

          {analytics.currencyBreakdown.length === 0 ? (
            <div className="sw-fx-popover-empty">暂无</div>
          ) : (
            <div className="sw-fx-popover-list">
              {analytics.currencyBreakdown.map((entry) => {
                const rowContent = (
                  <div className="sw-fx-row tabular-nums">
                    <span className="sw-fx-row-left">
                      <CurrencyIcon code={entry.code} size={15} />
                      <strong className="sw-fx-row-orig">
                        {entry.symbol}
                        {formatCurrencyAmountNumber(entry.amount)}
                      </strong>
                      <span className="sw-fx-row-count">{entry.count} 项</span>
                    </span>
                    {hasConversionInItems && (
                      <span
                        className="sw-fx-row-conv"
                        data-native={entry.isNative ? 'true' : undefined}
                      >
                        {entry.isNative ? '' : '≈ '}
                        {displayMeta.symbol}
                        {formatMoneyForCurrency(entry.convertedAmount, analytics.displayCurrency)}
                      </span>
                    )}
                  </div>
                );

                if (entry.isNative) {
                  return <React.Fragment key={entry.code}>{rowContent}</React.Fragment>;
                }

                return (
                  <Tooltip
                    key={entry.code}
                    side="left"
                    sideOffset={10}
                    openOnTap={false}
                    content={
                      <span className="tabular-nums">
                        {entry.shortName} · {formatFxRateLabel(entry.code, analytics.displayCurrency)}
                      </span>
                    }
                  >
                    {rowContent}
                  </Tooltip>
                );
              })}
            </div>
          )}

          {analytics.currencyBreakdown.length > 0 && (
            <div className="sw-fx-popover-foot">
              <span className="sw-fx-foot-label">
                {hasConversionInItems ? `折合 ${displayMeta.code}` : '合计'}
              </span>
              <strong className="sw-fx-foot-total tabular-nums">
                {displayMeta.symbol}
                {formatMoneyForCurrency(analytics.totalSpent, analytics.displayCurrency)}
              </strong>
            </div>
          )}
        </div>
      )}
    />
  );
};
