"use client";

import React, { useEffect, useId, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ChevronDown, LogOut } from 'lucide-react';
import { BrandLogo } from '@/components/BrandLogo';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu';
import { Tooltip } from '@/components/motion/tooltip';
import { SPRING_LAYOUT } from '@/lib/ease';
import type { CurrencyCode, TopView, Trip } from '../../domain/types';
import {
  formatMoneyForCurrency,
  getCurrencyMeta,
  type TripBudgetAnalytics,
} from '../../domain/helpers';
import {
  BudgetBreakdownPopover,
  CurrencyViewSwitcher,
} from '../../components/BudgetCurrencyControls';
import { CurrencyIcon } from '../../components/CurrencyDisplay';

export interface PrototypeUser {
  name: string;
  email: string;
  avatarInitial: string;
  /** 'portrait' for demo illustrated avatar, image URL for uploaded avatar, or null/undefined for initial fallback */
  avatar?: 'portrait' | string | null;
}

export type WorkspaceUser = PrototypeUser;

const UserAvatar: React.FC<{
  user: PrototypeUser;
  size?: number;
}> = ({ user, size = 32 }) => {
  const uidPrefix = `sw_user_avatar_${useId().replace(/:/g, '')}`;
  const clipId = `${uidPrefix}_clip`;
  const skyId = `${uidPrefix}_sky`;
  const fallbackBgId = `${uidPrefix}_fallback`;
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [user.avatar]);

  const isImageUrl = Boolean(user.avatar && user.avatar !== 'portrait' && !imgFailed);
  const initial = user.avatarInitial || Array.from(user.name.trim())[0]?.toUpperCase() || 'S';

  if (isImageUrl && user.avatar) {
    return (
      <span
        className="sw-user-avatar-photo-ring"
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <img
          className="sw-user-avatar-photo"
          src={user.avatar}
          alt=""
          onError={() => setImgFailed(true)}
        />
      </span>
    );
  }

  return (
    <svg
      className="sw-user-portrait-svg"
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <clipPath id={clipId}>
          <circle cx="20" cy="20" r="17.8" />
        </clipPath>
        <linearGradient id={skyId} x1="20" y1="2" x2="20" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E3ECE8" />
          <stop offset="100%" stopColor="#F5EFE6" />
        </linearGradient>
        <linearGradient id={fallbackBgId} x1="20" y1="2" x2="20" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FBF7F2" />
          <stop offset="100%" stopColor="#EFE7DC" />
        </linearGradient>
      </defs>

      {user.avatar === 'portrait' ? (
        <g clipPath={`url(#${clipId})`}>
          {/* Serene mist-to-linen backdrop */}
          <rect x="0" y="0" width="40" height="40" fill={`url(#${skyId})`} />
          <path
            d="M 0 30.5 Q 13 25.8 25 29 T 40 27.5 L 40 40 L 0 40 Z"
            fill="#CFE0D9"
            opacity="0.7"
          />

          {/* Back hair silhouette */}
          <path
            d="M 12.2 18.8 C 12.2 12.2 15.6 9.8 20 9.8 C 24.4 9.8 27.8 12.2 27.8 18.8 C 27.8 21.8 26.8 23.8 25.4 24.6 L 14.6 24.6 C 13.2 23.8 12.2 21.8 12.2 18.8 Z"
            fill="#2A2625"
          />

          {/* Pine-slate traveler coat & cream scarf collar */}
          <path
            d="M 8.2 40 C 8.4 31.6 13.4 27.8 20 27.8 C 26.6 27.8 31.6 31.6 31.8 40 Z"
            fill="#354F52"
          />
          <path
            d="M 16.3 28.2 L 20 33.4 L 23.7 28.2 C 22.3 27.8 17.7 27.8 16.3 28.2 Z"
            fill="#FAF6EF"
          />

          {/* Neck & warm face */}
          <rect x="17.8" y="24" width="4.4" height="5.2" rx="2.2" fill="#ECC7AC" />
          <circle cx="20" cy="18.2" r="6.7" fill="#F5D5BC" />

          {/* Swept dark-espresso bangs */}
          <path
            d="M 13.1 17.5 C 13.3 12.1 16.4 10.6 20.1 10.6 C 24.3 10.6 26.9 12.5 26.9 17.1 C 25 15.1 23.1 14.3 20.5 14.4 C 17.6 14.5 15.1 15.6 13.1 17.5 Z"
            fill="#2A2625"
          />

          {/* Minimalist round editorial glasses, calm eyes & gentle smile */}
          <circle cx="17.3" cy="18.6" r="2.05" stroke="#2A2625" strokeWidth="1" fill="rgba(255,255,255,0.22)" />
          <circle cx="22.7" cy="18.6" r="2.05" stroke="#2A2625" strokeWidth="1" fill="rgba(255,255,255,0.22)" />
          <path d="M 19.35 18.6 H 20.65" stroke="#2A2625" strokeWidth="1" />
          <circle cx="17.3" cy="18.7" r="0.68" fill="#2A2625" />
          <circle cx="22.7" cy="18.7" r="0.68" fill="#2A2625" />
          <path
            d="M 18.6 21.8 Q 20 22.7 21.4 21.8"
            stroke="#8C604C"
            strokeWidth="0.95"
            strokeLinecap="round"
          />
        </g>
      ) : (
        <g clipPath={`url(#${clipId})`}>
          {/* Clean warm-paper monogram fallback when user has no avatar */}
          <rect x="0" y="0" width="40" height="40" fill={`url(#${fallbackBgId})`} />
          <text
            x="20"
            y="20.6"
            textAnchor="middle"
            dominantBaseline="central"
            fontFamily="'PingFang SC', 'Hiragino Sans GB', 'Noto Sans SC', -apple-system, sans-serif"
            fontSize="16"
            fontWeight="600"
            fill="#1A1B1E"
          >
            {initial}
          </text>
        </g>
      )}

      {/* White inner breathing rim + SpotWay coral brand fine outer ring (#E85D3F) */}
      <circle cx="20" cy="20" r="18.35" stroke="#FFFFFF" strokeWidth="1.5" />
      <circle cx="20" cy="20" r="19.3" stroke="#E85D3F" strokeWidth="1.15" />
    </svg>
  );
};

export const SpotWayBrandLogo: React.FC<{ className?: string }> = ({
  className = 'sw-brand-horizontal-svg',
}) => <BrandLogo variant="horizontal" height={46} className={className} />;

interface Props {
  trip: Trip;
  user: PrototypeUser;
  totalDays: number;
  budgetAnalytics: TripBudgetAnalytics;
  displayCurrency: CurrencyCode;
  onChangeDisplayCurrency: (code: CurrencyCode) => void;
  guideCount: number;
  scheduledCount: number;
  activeView: TopView;
  onChangeView: (view: TopView) => void;
  onEditTrip: () => void;
  onSignOut: () => void;
}

export const MobileKpiSummaryBar: React.FC<{
  totalDays: number;
  budgetAnalytics: TripBudgetAnalytics;
  displayCurrency: CurrencyCode;
  onChangeDisplayCurrency: (code: CurrencyCode) => void;
}> = ({ totalDays, budgetAnalytics, displayCurrency, onChangeDisplayCurrency }) => {
  const curMeta = getCurrencyMeta(displayCurrency);
  const isOver = budgetAnalytics.status === 'over';

  return (
    <div className="sw-mobile-kpi-bar" role="group" aria-label="旅行汇总">
      <div className="sw-mobile-kpi-left">
        <span className="sw-kpi-seg" title="总天数">
          <strong className="tabular-nums">{totalDays} 天</strong>
        </span>
        <span
          aria-hidden="true"
          style={{ width: 1, height: 12, background: 'var(--border-strong)' }}
        />
        <BudgetBreakdownPopover
          analytics={budgetAnalytics}
          placement="bottom-start"
          trigger={({ toggle, triggerRef, ariaExpanded }) => (
            <button
              ref={triggerRef as React.RefCallback<HTMLButtonElement>}
              type="button"
              className="sw-kpi-summary-btn tabular-nums"
              aria-expanded={ariaExpanded}
              onClick={toggle}
            >
              <span className="sw-kpi-summary-label">预计花费</span>
              <CurrencyIcon code={displayCurrency} size={13} />
              <strong className="sw-kpi-summary-spent">
                {curMeta.symbol}
                {formatMoneyForCurrency(budgetAnalytics.totalSpent, displayCurrency)}
              </strong>
              {budgetAnalytics.budgetAmount !== null && (
                <span className="sw-kpi-cap-slash" data-over={isOver ? 'true' : undefined}>
                  / {curMeta.symbol}
                  {formatMoneyForCurrency(budgetAnalytics.budgetAmount, displayCurrency)}
                </span>
              )}
              <ChevronDown className="size-3 text-muted-foreground" strokeWidth={2} aria-hidden="true" />
            </button>
          )}
        />
      </div>

      <CurrencyViewSwitcher
        value={displayCurrency}
        budgetCurrency={budgetAnalytics.budgetCurrency}
        onChange={onChangeDisplayCurrency}
        size="xs"
        align="end"
      />
    </div>
  );
};

export const AppTopBar: React.FC<Props> = ({
  trip,
  user,
  totalDays,
  budgetAnalytics,
  displayCurrency,
  onChangeDisplayCurrency,
  guideCount,
  scheduledCount,
  activeView,
  onChangeView,
  onEditTrip,
  onSignOut,
}) => {
  const displayTripTitle = trip.title.trim() || '未命名旅行';
  const reduce = useReducedMotion();
  const curMeta = getCurrencyMeta(displayCurrency);
  const isOver = budgetAnalytics.status === 'over';

  return (
    <header className="sw-topbar" role="banner">
      <div className="sw-topbar-inner">
        <div className="sw-topbar-left">
          {/* Official SpotWay（标点旅行）M1-C Horizontal Logo (logo-horizontal-light.svg) */}
          <div className="sw-brand-lockup" aria-label="SpotWay 标点旅行">
            <SpotWayBrandLogo />
          </div>

          <span className="sw-brand-slash" aria-hidden="true">/</span>

          <Tooltip content="旅行设置" side="bottom" openOnTap={false}>
            <button
              type="button"
              className="sw-trip-title-btn"
              onClick={onEditTrip}
              aria-label={`当前旅行：${displayTripTitle}，点击编辑旅行设置`}
            >
              <span className="sw-trip-title-text">{displayTripTitle}</span>
            </button>
          </Tooltip>

          <span className="sw-top-divider" aria-hidden="true" />
        </div>

        <nav className="sw-primary-nav" aria-label="主视图切换">
          {(
            [
              { id: 'schedule' as const, label: '计划', count: scheduledCount },
              { id: 'guide' as const, label: '清单', count: guideCount },
            ] as const
          ).map((tab) => {
            const isActive = activeView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                className="sw-primary-nav-btn relative isolate"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onChangeView(tab.id)}
              >
                {isActive && (
                  <motion.span
                    layoutId="spotway-primary-nav-pill"
                    aria-hidden="true"
                    transition={reduce ? { duration: 0 } : SPRING_LAYOUT}
                    className="absolute inset-0 -z-10 rounded-full bg-primary"
                  />
                )}
                <span>{tab.label}</span>
                <span
                  className="sw-nav-count tabular-nums"
                  data-active={isActive ? 'true' : 'false'}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </nav>

        <div className="sw-topbar-right">
          <div className="sw-kpi-pill" role="group" aria-label="旅行汇总">
            <span className="sw-kpi-seg" title="总天数">
              <strong className="tabular-nums">{totalDays} 天</strong>
            </span>

            <span
              aria-hidden="true"
              style={{ width: 1, height: 14, background: 'var(--border-strong)', flexShrink: 0 }}
            />

            <BudgetBreakdownPopover
              analytics={budgetAnalytics}
              placement="bottom-end"
              trigger={({ toggle, triggerRef, ariaExpanded }) => (
                <button
                  ref={triggerRef as React.RefCallback<HTMLButtonElement>}
                  type="button"
                  className="sw-kpi-summary-btn tabular-nums"
                  aria-expanded={ariaExpanded}
                  onClick={toggle}
                >
                  <span className="sw-kpi-summary-label">预计花费</span>
                  <CurrencyIcon code={displayCurrency} size={14} />
                  <strong className="sw-kpi-summary-spent">
                    {curMeta.symbol}
                    {formatMoneyForCurrency(budgetAnalytics.totalSpent, displayCurrency)}
                  </strong>
                  {budgetAnalytics.budgetAmount !== null && (
                    <span className="sw-kpi-cap-slash" data-over={isOver ? 'true' : undefined}>
                      / {curMeta.symbol}
                      {formatMoneyForCurrency(budgetAnalytics.budgetAmount, displayCurrency)}
                    </span>
                  )}
                  <ChevronDown
                    className="size-3 text-muted-foreground"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                </button>
              )}
            />

            <span
              aria-hidden="true"
              style={{ width: 1, height: 14, background: 'var(--border-strong)', flexShrink: 0 }}
            />

            <CurrencyViewSwitcher
              value={displayCurrency}
              budgetCurrency={budgetAnalytics.budgetCurrency}
              onChange={onChangeDisplayCurrency}
              size="xs"
              align="end"
            />
          </div>

          <span className="sw-topbar-account-sep" aria-hidden="true" />

          <DropdownMenu>
            <DropdownMenuTrigger>
              <button
                type="button"
                className="sw-user-menu-trigger"
                aria-label={`账号：${user.name}`}
              >
                <UserAvatar user={user} size={32} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="sw-user-menu-content">
              <div className="sw-user-menu-profile">
                <UserAvatar user={user} size={38} />
                <div className="sw-user-menu-identity">
                  <span className="sw-user-menu-name">{user.name}</span>
                  <span className="sw-user-menu-email">{user.email}</span>
                </div>
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                tone="destructive"
                className="gap-2"
                onSelect={onSignOut}
              >
                <LogOut className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
                <span>退出登录</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
};
