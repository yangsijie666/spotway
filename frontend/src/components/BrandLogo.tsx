import { type CSSProperties, useId } from "react";
import Image from "next/image";
import { cn } from "@/lib/utils";

export type BrandLogoVariant = "horizontal" | "inline" | "vertical" | "mark";
export type BrandLogoTone = "auto" | "on-dark";

interface BrandLogoProps {
  /**
   * - `horizontal`: M1-C 标点轨迹线双行横标（默认主标，无裁切 viewBox 0 0 248 96）
   * - `inline`: M4 单行细线分隔横标（官网/紧凑顶栏）
   * - `vertical`: M5 居中竖排标准标（登录页/海报）
   * - `mark`: 独立无文字图形标
   */
  variant?: BrandLogoVariant;
  /**
   * - `auto`: 跟随当前浅/深色主题（默认）
   * - `on-dark`: 固定深底高亮字标（用于认证页左侧深色画板）
   */
  tone?: BrandLogoTone;
  className?: string;
  height?: number;
}

const IMAGE_VARIANT_SPEC: Record<
  Exclude<BrandLogoVariant, "horizontal">,
  { lightSrc: string; darkSrc: string; ratio: number }
> = {
  inline: {
    lightSrc: "/brand/logo-inline-light.svg",
    darkSrc: "/brand/logo-inline-dark.svg",
    ratio: 302 / 84,
  },
  vertical: {
    lightSrc: "/brand/logo-vertical-light.svg",
    darkSrc: "/brand/logo-vertical-dark.svg",
    ratio: 200 / 236,
  },
  mark: {
    lightSrc: "/brand/logo-mark-light.svg",
    darkSrc: "/brand/logo-mark-dark.svg",
    ratio: 1,
  },
};

/**
 * High-legibility M1-C bilingual lockup derived from docs/brand/README.md.
 * Full unclipped viewBox (0 0 248 96) enclosing the entire A2 pin crown (y≈1.25..94.1)
 * with optically tuned bilingual sizing so both "SpotWay" and "标点旅行" stay razor-sharp.
 */
function HorizontalWordmark({
  tone = "auto",
  height = 40,
  className,
}: {
  tone?: BrandLogoTone;
  height?: number;
  className?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const lightMaskId = `sw_m1c_light_${uid}`;
  const darkMaskId = `sw_m1c_dark_${uid}`;
  const width = Math.round(height * (248 / 96));

  const renderSvg = (
    isDarkSurface: boolean,
    maskId: string,
    extraClass?: string,
  ) => (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 248 96"
      width={width}
      height={height}
      role="img"
      aria-label="SpotWay 标点旅行"
      className={cn("h-full w-auto shrink-0", extraClass)}
    >
      <defs>
        <mask
          id={maskId}
          maskUnits="userSpaceOnUse"
          x="-90"
          y="-130"
          width="180"
          height="210"
        >
          <rect x="-90" y="-130" width="180" height="210" fill="#FFFFFF" />
          <circle cx="0" cy="-48" r="26.5" fill="#000000" />
          <path
            d="M -12,-24.5 C -28,-16 -32,-3 -19,6 C -9,13 6,12 3.5,19 C 1,25 -19,23 -47,29 L -22,55 C -1,41 23,35 23,16 C 23,-2 1,-4 -9,-12 C -15,-16.8 -8,-23 0,-23.5 Z"
            fill="#000000"
          />
        </mask>
      </defs>

      {/* A2 Pin Mark (crown at y=1.25, tip at y=94.13 — completely unclipped) */}
      <g transform="translate(39, 62) scale(0.54)">
        <g mask={`url(#${maskId})`}>
          <path
            d="M -59.5,-22.5 A 64.5,64.5 0 1,1 59.5,-22.5 C 46,10 21,37 6,53.5 Q 0,59.5 -6,53.5 C -21,37 -46,10 -59.5,-22.5 Z"
            fill={isDarkSurface ? "#FFFFFF" : "#1A1B1E"}
          />
        </g>
        <circle cx="0" cy="-48" r="15.2" fill="#E85D3F" />
      </g>

      {/* Stacked Bilingual Wordmark (optically centered with the pin) */}
      <g transform="translate(86, 45)">
        <text
          x="0"
          y="4"
          fontFamily="'SF Pro Rounded', 'Avenir Next', 'Helvetica Neue', -apple-system, BlinkMacSystemFont, sans-serif"
          fontSize="37"
          fontWeight="700"
          letterSpacing="0.4"
          fill={isDarkSurface ? "#FFFFFF" : "#1A1B1E"}
        >
          Spot
          <tspan fill="#E85D3F">Way</tspan>
        </text>
        <text
          x="1.5"
          y="33.5"
          fontFamily="'PingFang SC', 'Hiragino Sans GB', 'Noto Sans SC', 'Microsoft YaHei', sans-serif"
          fontSize="18.5"
          fontWeight="600"
          letterSpacing="4.2"
          fill={isDarkSurface ? "#D4D4D8" : "#3F3F46"}
        >
          标点旅行
        </text>
        <line
          x1="98"
          y1="27.5"
          x2="148"
          y2="27.5"
          stroke={isDarkSurface ? "#52525B" : "#C4C4CC"}
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <circle cx="154.5" cy="27.5" r="3.2" fill="#E85D3F" />
      </g>
    </svg>
  );

  const wordmarkStyle = {
    "--sw-brand-logo-h": `${height}px`,
  } as CSSProperties;

  if (tone === "on-dark") {
    return (
      <span
        className={cn("sw-brand-wordmark inline-flex items-center", className)}
        style={wordmarkStyle}
      >
        {renderSvg(true, darkMaskId)}
      </span>
    );
  }

  return (
    <span
      className={cn("sw-brand-wordmark inline-flex items-center", className)}
      style={wordmarkStyle}
    >
      {renderSvg(false, lightMaskId, "block dark:hidden")}
      {renderSvg(true, darkMaskId, "hidden dark:block")}
    </span>
  );
}

export function BrandLogo({
  variant = "horizontal",
  tone = "auto",
  className = "",
  height = 40,
}: BrandLogoProps) {
  if (variant === "horizontal") {
    return (
      <HorizontalWordmark tone={tone} height={height} className={className} />
    );
  }

  const { lightSrc, darkSrc, ratio } = IMAGE_VARIANT_SPEC[variant];
  const width = Math.round(height * ratio);

  if (tone === "on-dark") {
    return (
      <span className={cn("inline-flex items-center", className)}>
        <Image
          src={darkSrc}
          alt="SpotWay 标点旅行"
          width={width}
          height={height}
          className="block h-full w-auto"
          priority
        />
      </span>
    );
  }

  return (
    <span className={cn("inline-flex items-center", className)}>
      <Image
        src={lightSrc}
        alt="SpotWay 标点旅行"
        width={width}
        height={height}
        className="block h-full w-auto dark:hidden"
        priority
      />
      <Image
        src={darkSrc}
        alt="SpotWay 标点旅行"
        width={width}
        height={height}
        className="hidden h-full w-auto dark:block"
        priority
      />
    </span>
  );
}
