"use client";

import React, { useEffect, useId, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Navigation,
} from 'lucide-react';
import { Button } from '@/components/motion/button/base';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu';
import { Tooltip } from '@/components/motion/tooltip';
import { buildExternalMapUrls, isInMainlandChinaOrMacauHK } from '../domain/helpers';

const GoogleMapsMiniIcon: React.FC = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
    <path
      d="M12 2.2C8.02 2.2 4.8 5.42 4.8 9.4c0 2.02.83 3.85 2.17 5.16l5.03-5.16V2.2Z"
      fill="#EA4335"
    />
    <path
      d="M12 2.2v7.2l5.03 5.16A7.18 7.18 0 0 0 19.2 9.4c0-3.98-3.22-7.2-7.2-7.2Z"
      fill="#4285F4"
    />
    <path
      d="M6.97 14.56c1.56 1.62 3.36 3.55 4.42 6.53a.65.65 0 0 0 1.22 0c1.06-2.98 2.86-4.91 4.42-6.53L12 9.4l-5.03 5.16Z"
      fill="#34A853"
    />
    <path
      d="M4.8 9.4c0 2.02.83 3.85 2.17 5.16L12 9.4H4.8Z"
      fill="#FBBC04"
    />
    <circle cx="12" cy="9.4" r="2.75" fill="#FFFFFF" />
  </svg>
);

const AppleMapsMiniIcon: React.FC = () => {
  const clipId = useId();
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
      <defs>
        <clipPath id={clipId}>
          <rect x="2" y="2" width="20" height="20" rx="5" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <rect x="2" y="2" width="20" height="20" fill="#F2EFE8" />
        <path d="M2 2H13L9.5 12H2V2Z" fill="#7AD169" />
        <path d="M13 2H22V10.5L15 12L13 2Z" fill="#F9D56E" />
        <path d="M2 14.5L22 9.5V13.5L2 18.5V14.5Z" fill="#FFFFFF" />
        <path d="M10.5 2H14.5L19.5 22H15.5L10.5 2Z" fill="#3B82F6" />
        <circle cx="14.2" cy="14.2" r="3.4" fill="#2563EB" stroke="#FFFFFF" strokeWidth="1.2" />
        <path d="M14.2 12.6L15.4 15.3L14.2 14.65L13 15.3L14.2 12.6Z" fill="#FFFFFF" />
      </g>
      <rect x="2.4" y="2.4" width="19.2" height="19.2" rx="4.6" stroke="rgba(24,24,27,0.1)" strokeWidth="0.8" />
    </svg>
  );
};

const AmapMiniIcon: React.FC = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
    <rect x="2" y="2" width="20" height="20" rx="5" fill="#1677FF" />
    <path d="M12 5.4L17.4 17.6L12 14.9L6.6 17.6L12 5.4Z" fill="#FFFFFF" />
    <path d="M12 5.4L17.4 17.6L12 14.9V5.4Z" fill="#CFE4FF" />
  </svg>
);

const BaiduMapsMiniIcon: React.FC = () => {
  const clipId = useId();
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
      <defs>
        <clipPath id={clipId}>
          <rect x="2" y="2" width="20" height="20" rx="5" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <rect x="2" y="2" width="20" height="20" fill="#F4F8FF" />
        <path d="M2 15.5L22 9.5V14.5L2 20.5V15.5Z" fill="#3385FF" fillOpacity="0.22" />
        <path d="M2 17.5L22 11.5" stroke="#3385FF" strokeWidth="2.4" strokeLinecap="round" />
        <path
          d="M12 4.6C9.24 4.6 7 6.84 7 9.6c0 3.35 3.92 7.2 4.66 7.9a.5.5 0 0 0 .68 0C13.08 16.8 17 12.95 17 9.6c0-2.76-2.24-5-5-5Z"
          fill="#E53935"
        />
        <circle cx="12" cy="9.5" r="2.1" fill="#FFFFFF" />
      </g>
      <rect x="2.4" y="2.4" width="19.2" height="19.2" rx="4.6" stroke="rgba(24,24,27,0.1)" strokeWidth="0.8" />
    </svg>
  );
};

export interface NavTargetLocation {
  name?: string;
  address?: string;
  lat?: number;
  lng?: number;
  provider?: 'google' | 'amap';
  placeId?: string;
}

interface Props {
  location?: NavTargetLocation | null;
  /** Optional second target (e.g. transport destination) shown as a crisp tab switch inside the menu */
  secondaryLocation?: {
    label: string;
    location?: NavTargetLocation | null;
  } | null;
  primaryLabel?: string;
  variant?: 'inline' | 'icon' | 'button' | 'pill';
  emphasis?: 'default' | 'primary';
  placement?: 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end';
  disabled?: boolean;
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback for file:// standalone bundles
  }

  try {
    const activeEl = document.activeElement as HTMLElement | null;
    const host = activeEl?.closest('[role="dialog"], [role="alertdialog"]') ?? document.body;
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    host.appendChild(ta);
    ta.focus({ preventScroll: true });
    ta.select();
    const ok = document.execCommand('copy');
    host.removeChild(ta);
    activeEl?.focus?.({ preventScroll: true });
    return ok;
  } catch {
    return false;
  }
}

export const NavigationDropdown: React.FC<Props> = ({
  location,
  secondaryLocation = null,
  primaryLabel = '出发地',
  variant = 'inline',
  emphasis = 'default',
  placement = 'bottom-start',
  disabled: disabledProp = false,
}) => {
  const [copyStatus, setCopyStatus] = useState<{ label: string; tone: 'ok' | 'error' } | null>(null);
  const [activeEndpoint, setActiveEndpoint] = useState<'primary' | 'secondary'>('primary');
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const hasValidSecondary = Boolean(
    secondaryLocation?.location &&
      Number.isFinite(Number(secondaryLocation.location.lat)) &&
      Number.isFinite(Number(secondaryLocation.location.lng)),
  );
  const activeLoc =
    hasValidSecondary && activeEndpoint === 'secondary'
      ? secondaryLocation!.location
      : location;

  const latNum = activeLoc?.lat !== undefined ? Number(activeLoc.lat) : NaN;
  const lngNum = activeLoc?.lng !== undefined ? Number(activeLoc.lng) : NaN;
  const hasValidCoords = Boolean(
    activeLoc &&
      Number.isFinite(latNum) &&
      Number.isFinite(lngNum) &&
      Math.abs(latNum) <= 90 &&
      Math.abs(lngNum) <= 180,
  );
  const disabled = disabledProp || !hasValidCoords;
  const targetLabel = activeLoc?.name ? `${activeLoc.name} ` : '';

  const showCopyFeedback = (label: string, tone: 'ok' | 'error') => {
    setCopyStatus({ label, tone });
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setCopyStatus(null);
      timerRef.current = null;
    }, 1600);
  };

  if (disabled) {
    return (
      <span className="sw-nav-dropdown-wrap" onClick={(e) => e.stopPropagation()}>
        <Tooltip content="暂无坐标，无法导航" openOnTap={false}>
          <span className="inline-flex">
            {variant === 'button' ? (
              <Button
                variant="outline"
                size="sm"
                disabled
                aria-label={`${targetLabel}暂无坐标，无法导航`}
              >
                <Navigation className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                <span>导航</span>
                <ChevronDown className="size-3.5 opacity-60" aria-hidden="true" />
              </Button>
            ) : variant === 'icon' ? (
              <button
                type="button"
                disabled
                className="sw-nav-inline-trigger sw-nav-icon-only"
                aria-label={`${targetLabel}暂无坐标，无法导航`}
              >
                <Navigation className="size-3" strokeWidth={1.6} aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                disabled
                className="sw-nav-inline-trigger"
                aria-label={`${targetLabel}暂无坐标，无法导航`}
              >
                <Navigation className="size-3" strokeWidth={1.6} aria-hidden="true" />
                <span>导航</span>
              </button>
            )}
          </span>
        </Tooltip>
      </span>
    );
  }

  const urls = buildExternalMapUrls({
    name: activeLoc?.name,
    address: activeLoc?.address,
    lat: latNum,
    lng: lngNum,
    provider: activeLoc?.provider,
    placeId: activeLoc?.placeId,
  });
  const copyableAddress = (activeLoc?.address || activeLoc?.name || '').trim();
  const isChinaRegion = isInMainlandChinaOrMacauHK(latNum, lngNum);

  const mapProviders: ReadonlyArray<{
    id: 'google' | 'apple' | 'amap' | 'baidu';
    label: string;
    url: string;
    icon: React.ReactNode;
  }> = isChinaRegion
    ? [
        { id: 'amap', label: '高德地图', url: urls.amap, icon: <AmapMiniIcon /> },
        { id: 'baidu', label: '百度地图', url: urls.baidu, icon: <BaiduMapsMiniIcon /> },
        { id: 'apple', label: 'Apple Maps', url: urls.apple, icon: <AppleMapsMiniIcon /> },
        { id: 'google', label: 'Google Maps', url: urls.google, icon: <GoogleMapsMiniIcon /> },
      ]
    : [
        { id: 'google', label: 'Google Maps', url: urls.google, icon: <GoogleMapsMiniIcon /> },
        { id: 'apple', label: 'Apple Maps', url: urls.apple, icon: <AppleMapsMiniIcon /> },
        { id: 'amap', label: '高德地图', url: urls.amap, icon: <AmapMiniIcon /> },
        { id: 'baidu', label: '百度地图', url: urls.baidu, icon: <BaiduMapsMiniIcon /> },
      ];

  const side = placement.startsWith('top') ? 'top' : 'bottom';
  const align = placement.endsWith('end') ? 'end' : 'start';

  const openExternal = (url: string) => {
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleCopyAddress = async () => {
    if (!copyableAddress) return;
    const ok = await copyTextWithFallback(copyableAddress);
    showCopyFeedback(ok ? '已复制地址' : '复制失败', ok ? 'ok' : 'error');
  };

  const copiedOk = copyStatus?.tone === 'ok';
  const copiedErr = copyStatus?.tone === 'error';

  return (
    <span className="sw-nav-dropdown-wrap" onClick={(e) => e.stopPropagation()}>
      <DropdownMenu>
        {variant === 'icon' ? (
          <Tooltip content={copyStatus?.label ?? '导航'} openOnTap={false}>
            <span className="inline-flex">
              <DropdownMenuTrigger>
                <button
                  type="button"
                  className="sw-nav-inline-trigger sw-nav-icon-only"
                  data-copied={copiedOk ? 'ok' : copiedErr ? 'error' : undefined}
                  aria-label={`${targetLabel}选择地图软件导航`}
                >
                  {copiedOk ? (
                    <Check className="size-3 text-emerald-600" strokeWidth={2.4} aria-hidden="true" />
                  ) : (
                    <Navigation className="size-3" strokeWidth={1.6} aria-hidden="true" />
                  )}
                </button>
              </DropdownMenuTrigger>
            </span>
          </Tooltip>
        ) : (
          <DropdownMenuTrigger>
            {variant === 'button' ? (
              <Button
                variant="outline"
                size="sm"
                className="data-[state=open]:border-foreground/25 data-[state=open]:bg-card [&[data-state=open]_svg:last-child]:rotate-180"
                aria-label={`${targetLabel}选择地图软件导航`}
              >
                {copiedOk ? (
                  <Check className="size-3.5 text-emerald-600" strokeWidth={2.2} aria-hidden="true" />
                ) : (
                  <Navigation className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                )}
                <span>{copyStatus?.label ?? '导航'}</span>
                <ChevronDown
                  className="size-3.5 text-muted-foreground transition-transform duration-150"
                  aria-hidden="true"
                />
              </Button>
            ) : variant === 'pill' ? (
              <button
                type="button"
                className="sw-nav-action-pill"
                data-emphasis={emphasis}
                data-copied={copiedOk ? 'ok' : copiedErr ? 'error' : undefined}
                aria-label={`${targetLabel}选择地图软件导航`}
              >
                {copiedOk ? (
                  <Check className="size-3.5 text-emerald-500" strokeWidth={2.4} aria-hidden="true" />
                ) : (
                  <Navigation className="size-3.5" strokeWidth={2} aria-hidden="true" />
                )}
                <span>{copyStatus?.label ?? '导航'}</span>
                <ChevronDown
                  className="sw-nav-pill-chevron size-3 transition-transform duration-150"
                  aria-hidden="true"
                />
              </button>
            ) : (
              <button
                type="button"
                className="sw-nav-inline-trigger"
                data-copied={copiedOk ? 'ok' : copiedErr ? 'error' : undefined}
                aria-label={`${targetLabel}选择地图软件导航`}
              >
                {copiedOk ? (
                  <Check className="size-3 text-emerald-600" strokeWidth={2.4} aria-hidden="true" />
                ) : (
                  <Navigation className="size-3" strokeWidth={1.6} aria-hidden="true" />
                )}
                <span>{copyStatus?.label ?? '导航'}</span>
              </button>
            )}
          </DropdownMenuTrigger>
        )}
        <DropdownMenuContent side={side} align={align} className="sw-nav-menu-content">
          {hasValidSecondary && secondaryLocation && (
            <div className="sw-nav-endpoint-tabs" role="tablist" aria-label="选择导航端">
              <button
                type="button"
                role="tab"
                aria-selected={activeEndpoint === 'primary'}
                className="sw-nav-endpoint-tab"
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveEndpoint('primary');
                }}
              >
                {primaryLabel}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeEndpoint === 'secondary'}
                className="sw-nav-endpoint-tab"
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveEndpoint('secondary');
                }}
              >
                {secondaryLocation.label}
              </button>
            </div>
          )}
          {mapProviders.map((provider) => (
            <DropdownMenuItem
              key={provider.id}
              onSelect={() => openExternal(provider.url)}
              className="sw-nav-menu-item"
            >
              <span className="sw-nav-menu-icon" aria-hidden="true">
                {provider.icon}
              </span>
              <span className="sw-nav-menu-label">{provider.label}</span>
              <ArrowUpRight className="sw-nav-menu-go size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </DropdownMenuItem>
          ))}
          {copyableAddress && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={handleCopyAddress} className="sw-nav-menu-item sw-nav-menu-item--action">
                <span className="sw-nav-menu-icon" aria-hidden="true">
                  <Copy className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                </span>
                <span className="sw-nav-menu-label">复制地址</span>
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="sr-only" role="status" aria-live="polite">
        {copyStatus?.label ?? ''}
      </span>
    </span>
  );
};
