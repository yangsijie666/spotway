"use client";

import React, { useEffect, useId, useState } from 'react';
import { Tooltip } from '@/components/motion/tooltip';
import { BePopover } from '@/components/ui/BePopover';
import type { Budget, CurrencyCode, PerCapitaCost } from '../domain/types';
import {
  formatCurrencyAmountNumber,
  getCurrencyMeta,
  type CurrencyTotalEntry,
} from '../domain/helpers';

export const CurrencyIcon: React.FC<{
  code: CurrencyCode;
  size?: number;
}> = ({ code, size = 15 }) => {
  const reactId = useId();
  const uidPrefix = `cur_${code}_${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  switch (code) {
    case 'JPY':
      return (
        <svg
          className="sw-currency-icon"
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="8" cy="8" r="7.25" fill="#FFFFFF" stroke="#D4D4D8" strokeWidth="1" />
          <circle cx="8" cy="8" r="3.4" fill="#BC002D" />
        </svg>
      );
    case 'CNY':
      return (
        <svg
          className="sw-currency-icon"
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="8" cy="8" r="7.5" fill="#DE2910" />
          <path
            d="M8 4.2L8.92 6.62L11.5 6.72L9.48 8.32L10.18 10.8L8 9.36L5.82 10.8L6.52 8.32L4.5 6.72L7.08 6.62L8 4.2Z"
            fill="#FFDE00"
          />
        </svg>
      );
    case 'USD':
      return (
        <svg
          className="sw-currency-icon"
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <defs>
            <clipPath id={uidPrefix}>
              <circle cx="8" cy="8" r="7.25" />
            </clipPath>
          </defs>
          <g clipPath={`url(#${uidPrefix})`}>
            <rect x="0" y="0" width="16" height="16" fill="#FFFFFF" />
            <rect x="0" y="1.5" width="16" height="2" fill="#B22234" />
            <rect x="0" y="5.5" width="16" height="2" fill="#B22234" />
            <rect x="0" y="9.5" width="16" height="2" fill="#B22234" />
            <rect x="0" y="13.5" width="16" height="2" fill="#B22234" />
            <rect x="0" y="0" width="8.5" height="8.5" fill="#3C3B6E" />
            <circle cx="3.2" cy="3.2" r="0.8" fill="#FFFFFF" />
            <circle cx="6.2" cy="3.2" r="0.8" fill="#FFFFFF" />
            <circle cx="4.7" cy="5.8" r="0.8" fill="#FFFFFF" />
          </g>
          <circle cx="8" cy="8" r="7.25" stroke="rgba(26,27,30,0.14)" strokeWidth="0.9" />
        </svg>
      );
    case 'EUR':
      return (
        <svg
          className="sw-currency-icon"
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="8" cy="8" r="7.5" fill="#003399" />
          <circle cx="8" cy="3.7" r="0.85" fill="#FFCC00" />
          <circle cx="11.05" cy="4.95" r="0.85" fill="#FFCC00" />
          <circle cx="12.3" cy="8" r="0.85" fill="#FFCC00" />
          <circle cx="11.05" cy="11.05" r="0.85" fill="#FFCC00" />
          <circle cx="8" cy="12.3" r="0.85" fill="#FFCC00" />
          <circle cx="4.95" cy="11.05" r="0.85" fill="#FFCC00" />
          <circle cx="3.7" cy="8" r="0.85" fill="#FFCC00" />
          <circle cx="4.95" cy="4.95" r="0.85" fill="#FFCC00" />
        </svg>
      );
    case 'HKD':
      return (
        <svg
          className="sw-currency-icon"
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="8" cy="8" r="7.5" fill="#DE2910" />
          <circle cx="8" cy="5.3" r="1.5" fill="#FFFFFF" />
          <circle cx="10.55" cy="7.15" r="1.5" fill="#FFFFFF" />
          <circle cx="9.6" cy="10.15" r="1.5" fill="#FFFFFF" />
          <circle cx="6.4" cy="10.15" r="1.5" fill="#FFFFFF" />
          <circle cx="5.45" cy="7.15" r="1.5" fill="#FFFFFF" />
          <circle cx="8" cy="8" r="1.1" fill="#DE2910" />
        </svg>
      );
    case 'THB':
      return (
        <svg
          className="sw-currency-icon"
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <defs>
            <clipPath id={uidPrefix}>
              <circle cx="8" cy="8" r="7.25" />
            </clipPath>
          </defs>
          <g clipPath={`url(#${uidPrefix})`}>
            <rect x="0" y="0" width="16" height="16" fill="#FFFFFF" />
            <rect x="0" y="0" width="16" height="3" fill="#A51931" />
            <rect x="0" y="5.2" width="16" height="5.6" fill="#2D2A4A" />
            <rect x="0" y="13" width="16" height="3" fill="#A51931" />
          </g>
          <circle cx="8" cy="8" r="7.25" stroke="rgba(26,27,30,0.14)" strokeWidth="0.9" />
        </svg>
      );
    case 'KRW':
      return (
        <svg
          className="sw-currency-icon"
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="8" cy="8" r="7.25" fill="#FFFFFF" stroke="#D4D4D8" strokeWidth="1" />
          <path d="M4.2 8A3.8 3.8 0 0 1 11.8 8Z" fill="#CD2E3A" />
          <path d="M11.8 8A3.8 3.8 0 0 1 4.2 8Z" fill="#0047A0" />
          <circle cx="6.1" cy="8" r="1.9" fill="#CD2E3A" />
          <circle cx="9.9" cy="8" r="1.9" fill="#0047A0" />
        </svg>
      );
  }
};

export const CurrencyAmount: React.FC<{
  budget?: Budget | null;
  code?: CurrencyCode;
  amount?: number | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  muted?: boolean;
}> = ({ budget, code, amount, size = 'sm', muted = false }) => {
  const resolvedCode = code ?? budget?.currency ?? 'JPY';
  const resolvedAmount = amount !== undefined ? amount : budget?.amount ?? null;

  if (resolvedAmount === null || Number.isNaN(Number(resolvedAmount))) {
    return null;
  }

  const meta = getCurrencyMeta(resolvedCode);
  const iconSize = size === 'lg' ? 18 : size === 'md' ? 16 : size === 'xs' ? 13 : 15;
  const formatted = formatCurrencyAmountNumber(resolvedAmount);

  return (
    <Tooltip content={`${meta.label} · ${meta.symbol}${formatted}`} openOnTap={false}>
      <span
        className={`sw-currency-amount sw-currency-${size} tabular-nums`}
        data-muted={muted ? 'true' : undefined}
      >
        <CurrencyIcon code={resolvedCode} size={iconSize} />
        <span className="sr-only">{meta.shortName} </span>
        <span className="sw-currency-num">
          <span className="sw-currency-sym" aria-hidden="true">
            {meta.symbol}
          </span>
          {formatted}
        </span>
      </span>
    </Tooltip>
  );
};

export const PerCapitaBadge: React.FC<{
  perCapita?: PerCapitaCost | null;
}> = ({ perCapita }) => {
  if (!perCapita || perCapita.amount === null || !Number.isFinite(Number(perCapita.amount))) {
    return null;
  }
  const meta = getCurrencyMeta(perCapita.currency);
  const formatted = formatCurrencyAmountNumber(perCapita.amount);
  const isZero = Number(perCapita.amount) === 0;

  return (
    <Tooltip
      content={`人均参考 · ${meta.label} ${meta.symbol}${formatted} / 人`}
      openOnTap={false}
    >
      <span
        className="sw-per-capita-badge tabular-nums"
        data-muted={isZero ? 'true' : undefined}
        aria-label={`人均参考 ${meta.shortName} ${meta.symbol}${formatted} 每人`}
      >
        <span className="sw-per-capita-price">
          <CurrencyIcon code={perCapita.currency} size={11} />
          <span className="sw-per-capita-val">
            <span className="sw-per-capita-sym" aria-hidden="true">
              {meta.symbol}
            </span>
            {formatted}
          </span>
        </span>
        <span className="sw-per-capita-stub" aria-hidden="true">
          每人
        </span>
      </span>
    </Tooltip>
  );
};

export const MultiCurrencySummary: React.FC<{
  entries: CurrencyTotalEntry[];
  maxVisible?: number;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  emptyLabel?: string;
  placement?: 'bottom-start' | 'bottom-end';
  popoverHeading?: string;
}> = ({
  entries,
  maxVisible = 2,
  size = 'sm',
  emptyLabel = '—',
  placement = 'bottom-end',
  popoverHeading = '分币种汇总',
}) => {
  const [open, setOpen] = useState(false);

  const visible = entries.slice(0, maxVisible);
  const hiddenCount = Math.max(0, entries.length - visible.length);

  useEffect(() => {
    if (hiddenCount === 0 && open) {
      setOpen(false);
    }
  }, [hiddenCount, open]);

  if (entries.length === 0) {
    return (
      <span className="sw-currency-empty" data-size={size}>
        <span aria-hidden={emptyLabel === '—' ? 'true' : undefined}>{emptyLabel}</span>
        {emptyLabel === '—' && <span className="sr-only">暂无预算</span>}
      </span>
    );
  }

  return (
    <span className="sw-multi-currency-row" data-size={size}>
      {visible.map((entry) => (
        <CurrencyAmount key={entry.code} code={entry.code} amount={entry.amount} size={size} />
      ))}

      {hiddenCount > 0 && (
        <BePopover
          isOpen={open}
          onClose={() => setOpen(false)}
          placement={placement}
          zIndex={600}
          role="dialog"
          label={popoverHeading}
          content={() => (
            <div className="sw-currency-ledger-popup" onClick={(e) => e.stopPropagation()}>
              <div className="sw-currency-ledger-head">
                <span className="sw-popup-title">{popoverHeading}</span>
                <span className="sw-meta-muted tabular-nums">{entries.length} 种货币</span>
              </div>

              <div className="sw-currency-ledger-list" role="list">
                {entries.map((entry) => (
                  <div key={entry.code} className="sw-currency-ledger-row" role="listitem">
                    <span className="sw-currency-ledger-left">
                      <CurrencyIcon code={entry.code} size={16} />
                      <span className="sw-currency-ledger-name">{entry.shortName}</span>
                      <span className="sw-currency-ledger-code">{entry.code}</span>
                      <span className="sw-currency-ledger-count tabular-nums">
                        {entry.count} 项
                      </span>
                    </span>
                    <strong className="sw-currency-ledger-val tabular-nums">
                      <span className="sw-currency-sym">{entry.symbol}</span>
                      {formatCurrencyAmountNumber(entry.amount)}
                    </strong>
                  </div>
                ))}
              </div>
            </div>
          )}
          trigger={(triggerProps) => (
            <button
              {...triggerProps}
              type="button"
              className="sw-currency-more-pill tabular-nums"
              aria-label={`查看全部 ${entries.length} 种货币预算明细`}
              onClick={(e) => {
                e.stopPropagation();
                setOpen((prev) => !prev);
              }}
            >
              +{hiddenCount} 币种
            </button>
          )}
        />
      )}
    </span>
  );
};
