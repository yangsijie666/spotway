"use client";

import React, { useEffect, useId, useState } from "react";

interface TravelerAvatarProps {
  displayName: string;
  avatarUrl?: string | null;
  size?: number;
}

/**
 * Circular traveler avatar framed by the SpotWay warm coral fine ring (#E85D3F):
 * - Renders the real OAuth avatar photo when avatarUrl is present
 * - Automatically degrades to a warm-paper initial monogram when avatarUrl is empty or fails to load
 */
export const TravelerAvatar: React.FC<TravelerAvatarProps> = ({
  displayName,
  avatarUrl,
  size = 38,
}) => {
  const uidPrefix = `sw_auth_avatar_${useId().replace(/:/g, "")}`;
  const clipId = `${uidPrefix}_clip`;
  const fallbackBgId = `${uidPrefix}_fallback`;
  const [imgFailed, setImgFailed] = useState(false);

  const normalizedUrl = avatarUrl?.trim() ?? "";

  useEffect(() => {
    setImgFailed(false);
  }, [normalizedUrl]);

  const initial = Array.from(displayName.trim())[0]?.toUpperCase() || "S";
  const showPhoto = Boolean(normalizedUrl && !imgFailed);

  if (showPhoto) {
    return (
      <span
        className="relative inline-flex shrink-0 items-center justify-center rounded-full"
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <img
          src={normalizedUrl}
          alt=""
          onError={() => setImgFailed(true)}
          className="size-full rounded-full object-cover p-[2px]"
        />
        <svg
          width={size}
          height={size}
          viewBox="0 0 40 40"
          fill="none"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
        >
          <circle
            cx="20"
            cy="20"
            r="18.35"
            stroke="var(--background)"
            strokeWidth="1.5"
          />
          <circle cx="20" cy="20" r="19.3" stroke="#E85D3F" strokeWidth="1.15" />
        </svg>
      </span>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <defs>
        <clipPath id={clipId}>
          <circle cx="20" cy="20" r="17.8" />
        </clipPath>
        <linearGradient
          id={fallbackBgId}
          x1="20"
          y1="2"
          x2="20"
          y2="38"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FBF7F2" />
          <stop offset="100%" stopColor="#EFE7DC" />
        </linearGradient>
      </defs>

      <g clipPath={`url(#${clipId})`}>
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

      <circle
        cx="20"
        cy="20"
        r="18.35"
        stroke="var(--background)"
        strokeWidth="1.5"
      />
      <circle cx="20" cy="20" r="19.3" stroke="#E85D3F" strokeWidth="1.15" />
    </svg>
  );
};
