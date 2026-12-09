import Image from "next/image";

export type BrandLogoVariant = "horizontal" | "inline" | "vertical" | "mark";

interface BrandLogoProps {
  /**
   * - `horizontal`: M1-C 标点轨迹线双行横标（默认主标）
   * - `inline`: M4 单行细线分隔横标（官网/紧凑顶栏）
   * - `vertical`: M5 居中竖排标准标（登录页/海报）
   * - `mark`: 独立无文字图形标
   */
  variant?: BrandLogoVariant;
  className?: string;
  height?: number;
}

const VARIANT_SPEC: Record<
  BrandLogoVariant,
  { lightSrc: string; darkSrc: string; ratio: number }
> = {
  horizontal: {
    lightSrc: "/brand/logo-horizontal-light.svg",
    darkSrc: "/brand/logo-horizontal-dark.svg",
    ratio: 238 / 98,
  },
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

export function BrandLogo({
  variant = "horizontal",
  className = "",
  height = 40,
}: BrandLogoProps) {
  const { lightSrc, darkSrc, ratio } = VARIANT_SPEC[variant];
  const width = Math.round(height * ratio);

  return (
    <span className={`inline-flex items-center ${className}`}>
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
