"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Clock, MapPin } from "lucide-react";
import { BrandLogo } from "@/components/BrandLogo";
import { CategoryGlyph } from "@/components/CategoryBadge";
import { CategoryStickerGlyph } from "@/components/MagneticStickerAddButton";
import { getCategoryMeta } from "@/domain/helpers";
import type { GuideCategory } from "@/domain/types";
import { EASE_OUT, SPRING_LAYOUT, SPRING_PRESS } from "@/lib/ease";
import { cn } from "@/lib/utils";
import { SHOWCASE_TRIP, type ShowcaseStop } from "./showcaseData";

const ROUTE_PATH =
  "M 76 144 C 118 144, 138 70, 186 70 C 234 70, 240 130, 288 130 C 330 130, 340 64, 372 64";

const DISTANCE_LABELS: Array<{ x: number; y: number; text: string }> = [
  { x: 131, y: 100, text: "1.8 km" },
  { x: 236, y: 94, text: "2.1 km" },
  { x: 332, y: 94, text: "1.4 km" },
];

interface PerchedSticker {
  id: string;
  category: GuideCategory;
  stopId?: string;
  label: string;
  size: number;
  baseRotate: number;
  floatDelay: number;
  floatAmp: number;
  positionClass: string;
}

const PERCHED_STICKERS: PerchedSticker[] = [
  {
    id: "stk-boarding",
    category: "transport",
    label: "登机牌贴纸",
    size: 52,
    baseRotate: 12,
    floatDelay: 0.2,
    floatAmp: 5,
    positionClass: "-top-6 -right-5",
  },
  {
    id: "stk-torii",
    category: "attraction",
    stopId: "stop_kiyomizu",
    label: "清水寺景点贴纸",
    size: 48,
    baseRotate: -11,
    floatDelay: 0.8,
    floatAmp: 4.5,
    positionClass: "top-[26%] -left-7",
  },
  {
    id: "stk-ramen",
    category: "food",
    stopId: "stop_ramen",
    label: "拉面美食贴纸",
    size: 48,
    baseRotate: 9,
    floatDelay: 1.4,
    floatAmp: 5.5,
    positionClass: "top-[54%] -right-7",
  },
  {
    id: "stk-hotel",
    category: "stay",
    stopId: "stop_hotel",
    label: "酒店钥匙牌贴纸",
    size: 46,
    baseRotate: -10,
    floatDelay: 2.0,
    floatAmp: 4,
    positionClass: "-bottom-8 -left-4",
  },
  {
    id: "stk-bag",
    category: "shopping",
    stopId: "stop_kawaramachi",
    label: "购物袋贴纸",
    size: 44,
    baseRotate: 11,
    floatDelay: 2.6,
    floatAmp: 4.5,
    positionClass: "-bottom-8 -right-3",
  },
];

/**
 * Full-bleed animated cartographic atmosphere layer:
 * - Subtle dusk warmth glow so Dark Mode reads as a distinct framed artboard
 * - Slowly rotating surveyor compass rose
 * - Flowing geodesic flight arcs with animated luminous route comets
 * - Gentle cursor-reactive parallax on fine pointers
 */
const AnimatedAtlasBackdrop: React.FC<{
  parallaxX: number;
  parallaxY: number;
  reduce: boolean;
}> = ({ parallaxX, parallaxY, reduce }) => {
  const uid = useId().replace(/:/g, "");
  const coralGradId = `sw_arc_coral_${uid}`;
  const coolGradId = `sw_arc_cool_${uid}`;
  const arc1Id = `sw_flight_arc_1_${uid}`;
  const arc2Id = `sw_flight_arc_2_${uid}`;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
    >
      {/* Warm horizon dusk glow */}
      <div
        className="absolute -top-24 -left-24 size-[460px] rounded-full opacity-45 dark:opacity-70 blur-3xl transition-opacity duration-500"
        style={{
          background:
            "radial-gradient(circle, rgba(232, 93, 63, 0.22) 0%, rgba(232, 93, 63, 0.06) 44%, transparent 72%)",
        }}
      />
      <div
        className="absolute -bottom-28 -right-20 size-[420px] rounded-full opacity-35 dark:opacity-60 blur-3xl"
        style={{
          background:
            "radial-gradient(circle, rgba(59, 130, 246, 0.16) 0%, rgba(124, 58, 237, 0.07) 45%, transparent 72%)",
        }}
      />

      {/* Fine cartographic survey grid */}
      <div
        className="absolute inset-0 opacity-[0.045] dark:opacity-[0.065]"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(255,255,255,0.75) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.75) 1px, transparent 1px)",
          backgroundSize: "48px 48px",
          transform: reduce
            ? undefined
            : `translate3d(${(parallaxX * 0.35).toFixed(1)}px, ${(parallaxY * 0.35).toFixed(1)}px, 0)`,
          transition: "transform 220ms cubic-bezier(0.16, 1, 0.3, 1)",
        }}
      />

      {/* Animated SVG topographic reliefs, rotating compass, and live geodesic flight arcs */}
      <svg
        viewBox="0 0 720 900"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 h-full w-full"
        style={{
          transform: reduce
            ? undefined
            : `translate3d(${parallaxX.toFixed(1)}px, ${parallaxY.toFixed(1)}px, 0) scale(1.03)`,
          transition: "transform 280ms cubic-bezier(0.16, 1, 0.3, 1)",
        }}
      >
        <defs>
          <linearGradient id={coralGradId} x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#E85D3F" stopOpacity="0" />
            <stop offset="45%" stopColor="#E85D3F" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#F59E0B" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={coolGradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#60A5FA" stopOpacity="0" />
            <stop offset="50%" stopColor="#93C5FD" stopOpacity="0.4" />
            <stop offset="100%" stopColor="#C4B5FD" stopOpacity="0" />
          </linearGradient>
          <path
            id={arc1Id}
            d="M -40 245 C 145 130, 380 115, 760 220"
          />
          <path
            id={arc2Id}
            d="M -30 740 C 180 615, 430 660, 755 520"
          />
        </defs>

        {/* Organic topographic contour rings */}
        <g fill="none" stroke="rgba(255,255,255,0.075)" strokeWidth="1">
          <path d="M -60 155 C 60 190, 170 165, 235 95 C 285 40, 275 -25, 240 -60" />
          <path d="M -40 115 C 62 146, 150 125, 200 70 C 238 28, 232 -22, 205 -52" />
          <path d="M 430 930 C 460 810, 545 725, 675 685 C 718 672, 748 675, 770 684" />
          <path d="M 485 930 C 512 835, 580 765, 688 730 C 724 718, 750 722, 770 730" />
        </g>

        {/* Surveyor crosshair marks */}
        <g stroke="rgba(255,255,255,0.16)" strokeWidth="1" strokeLinecap="round">
          <path d="M 92 144 H 100 M 96 140 V 148" />
          <path d="M 572 192 H 580 M 576 188 V 196" />
          <path d="M 140 720 H 148 M 144 716 V 724" />
          <path d="M 620 768 H 628 M 624 764 V 772" />
        </g>

        {/* Slowly rotating cartographic compass rose (upper-right) */}
        <g transform="translate(612, 148)">
          <g className={reduce ? undefined : "sw-compass-spin"}>
            <circle
              r="56"
              fill="none"
              stroke="rgba(255,255,255,0.08)"
              strokeWidth="1"
              strokeDasharray="3 5"
            />
            <circle
              r="38"
              fill="none"
              stroke="rgba(255,255,255,0.07)"
              strokeWidth="1"
            />
            <line
              x1="0"
              y1="-64"
              x2="0"
              y2="-46"
              stroke="rgba(232,93,63,0.55)"
              strokeWidth="1.4"
            />
            <line
              x1="0"
              y1="46"
              x2="0"
              y2="64"
              stroke="rgba(255,255,255,0.14)"
              strokeWidth="1"
            />
            <line
              x1="-64"
              y1="0"
              x2="-46"
              y2="0"
              stroke="rgba(255,255,255,0.14)"
              strokeWidth="1"
            />
            <line
              x1="46"
              y1="0"
              x2="64"
              y2="0"
              stroke="rgba(255,255,255,0.14)"
              strokeWidth="1"
            />
            <polygon points="0,-16 4,0 0,16 -4,0" fill="rgba(255,255,255,0.12)" />
            <polygon points="0,-16 3.5,0 0,-3 -3.5,0" fill="rgba(232,93,63,0.65)" />
          </g>
        </g>

        {/* Sweeping geodesic arcs */}
        <use
          href={`#${arc1Id}`}
          fill="none"
          stroke={`url(#${coralGradId})`}
          strokeWidth="1.4"
          strokeDasharray="6 7"
          className={reduce ? undefined : "sw-dash-flow"}
        />
        <use
          href={`#${arc2Id}`}
          fill="none"
          stroke={`url(#${coolGradId})`}
          strokeWidth="1.25"
          strokeDasharray="5 8"
          className={reduce ? undefined : "sw-dash-flow-slow"}
        />

        {/* Animated gliding paper-plane & beacon along the geodesic arcs */}
        {!reduce && (
          <>
            <g>
              <animateMotion dur="15s" repeatCount="indefinite" rotate="auto">
                <mpath href={`#${arc1Id}`} />
              </animateMotion>
              <circle r="7" fill="rgba(232,93,63,0.2)" />
              <path d="M -5 -3.5 L 7 0 L -5 3.5 L -2.6 0 Z" fill="#E85D3F" />
            </g>

            <g>
              <animateMotion
                dur="21s"
                begin="-7s"
                repeatCount="indefinite"
                rotate="auto"
              >
                <mpath href={`#${arc2Id}`} />
              </animateMotion>
              <circle r="6" fill="rgba(147,197,253,0.18)" />
              <circle r="2.6" fill="#93C5FD" />
            </g>
          </>
        )}
      </svg>
    </div>
  );
};

export const EditorialTripShowcase: React.FC = () => {
  const reduce = useReducedMotion() ?? false;
  const containerRef = useRef<HTMLElement>(null);
  const [activeId, setActiveId] = useState<string>(SHOWCASE_TRIP.stops[0].id);
  const [userInteracted, setUserInteracted] = useState(false);
  const [parallax, setParallax] = useState({ x: 0, y: 0 });

  const activeStop: ShowcaseStop =
    SHOWCASE_TRIP.stops.find((s) => s.id === activeId) ?? SHOWCASE_TRIP.stops[0];

  // Calmly cycle stops every 4.5s until the visitor clicks one themselves
  useEffect(() => {
    if (reduce || userInteracted) return undefined;
    const timer = window.setInterval(() => {
      setActiveId((prev) => {
        const idx = SHOWCASE_TRIP.stops.findIndex((s) => s.id === prev);
        return SHOWCASE_TRIP.stops[(idx + 1) % SHOWCASE_TRIP.stops.length].id;
      });
    }, 4500);
    return () => window.clearInterval(timer);
  }, [reduce, userInteracted]);

  const handleSelectStop = (stopId: string) => {
    setUserInteracted(true);
    setActiveId(stopId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (reduce || e.pointerType === "touch" || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    setParallax({ x: -nx * 14, y: -ny * 12 });
  };

  const handlePointerLeave = () => {
    setParallax({ x: 0, y: 0 });
  };

  return (
    <aside
      ref={containerRef}
      aria-label="标点旅行行程示例预览"
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className="relative hidden lg:flex lg:flex-col lg:justify-between overflow-hidden rounded-[28px] bg-[#16171C] dark:bg-[#191C24] border border-black/[0.08] dark:border-white/[0.11] shadow-[0_24px_60px_-28px_rgba(0,0,0,0.35)] dark:shadow-[0_28px_70px_-24px_rgba(0,0,0,0.75)] text-white px-9 py-8 xl:px-12 xl:py-10 select-none"
    >
      <AnimatedAtlasBackdrop
        parallaxX={parallax.x}
        parallaxY={parallax.y}
        reduce={reduce}
      />

      {/* Top: Prominent Crisp Brand Lockup */}
      <div className="relative z-10 flex items-center justify-between gap-4">
        <BrandLogo tone="on-dark" height={60} />
        <span className="font-mono text-xs tracking-[0.05em] text-white/50 tabular-nums">
          {SHOWCASE_TRIP.dateLabel} · {SHOWCASE_TRIP.dayLabel}
        </span>
      </div>

      {/* Center: Interactive Itinerary Card + Perched SpotWay Die-Cut Travel Stickers */}
      <div className="relative z-10 my-auto py-8">
        <div className="relative mx-auto w-full max-w-[492px]">
          {/* Perched Die-Cut Travel Stickers (reused directly from MagneticStickerAddButton) */}
          {PERCHED_STICKERS.map((stk) => {
            const isMatchingStop = Boolean(
              stk.stopId && stk.stopId === activeStop.id,
            );
            return (
              <motion.button
                key={stk.id}
                type="button"
                aria-label={stk.label}
                onClick={() => {
                  if (stk.stopId) handleSelectStop(stk.stopId);
                }}
                initial={
                  reduce
                    ? { rotate: stk.baseRotate }
                    : { rotate: stk.baseRotate, y: 0 }
                }
                animate={
                  reduce
                    ? {
                        rotate: isMatchingStop
                          ? stk.baseRotate * 0.45
                          : stk.baseRotate,
                        scale: isMatchingStop ? 1.1 : 1,
                      }
                    : {
                        rotate: isMatchingStop
                          ? stk.baseRotate * 0.45
                          : stk.baseRotate,
                        scale: isMatchingStop ? 1.12 : 1,
                        y: [0, -stk.floatAmp, 0],
                      }
                }
                whileHover={
                  reduce
                    ? undefined
                    : { scale: 1.18, rotate: stk.baseRotate * 0.3, y: -6 }
                }
                whileTap={reduce ? undefined : { scale: 0.96 }}
                transition={{
                  y: {
                    duration: 4.8 + stk.floatDelay * 0.6,
                    delay: stk.floatDelay * 0.35,
                    repeat: Infinity,
                    ease: "easeInOut",
                  },
                  scale: SPRING_PRESS,
                  rotate: SPRING_LAYOUT,
                }}
                className={cn(
                  "absolute z-20 hidden xl:inline-flex items-center justify-center rounded-2xl p-1",
                  "drop-shadow-[0_10px_18px_rgba(0,0,0,0.42)]",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40",
                  stk.stopId ? "cursor-pointer" : "cursor-default",
                  stk.positionClass,
                )}
              >
                <CategoryStickerGlyph
                  category={stk.category}
                  size={stk.size}
                  className="pointer-events-none block"
                />
              </motion.button>
            );
          })}

          {/* Editorial Kyoto Day 1 Sheet */}
          <div className="relative z-10 rounded-2xl border border-white/[0.11] dark:border-white/[0.13] bg-[#1D1F26]/95 dark:bg-[#222631]/95 shadow-[0_28px_64px_-22px_rgba(0,0,0,0.68)] backdrop-blur-sm overflow-hidden">
            {/* Sheet Header */}
            <div className="flex items-baseline justify-between gap-4 border-b border-white/[0.08] px-5 py-4">
              <div className="flex items-baseline gap-2.5 min-w-0">
                <span className="text-[15px] font-semibold tracking-[-0.015em] text-white truncate">
                  {SHOWCASE_TRIP.title}
                </span>
                <span className="text-xs text-white/50 truncate">
                  {SHOWCASE_TRIP.dayLabel} · {SHOWCASE_TRIP.dayTheme}
                </span>
              </div>
              <span className="shrink-0 font-mono text-[11px] text-white/55 tabular-nums">
                4 站 · 5.3 km
              </span>
            </div>

            {/* Interactive Route Map Canvas */}
            <div className="relative border-b border-white/[0.08] bg-[#14161B] dark:bg-[#161922] px-4 pt-3 pb-2">
              <svg
                viewBox="0 0 440 202"
                className="w-full h-auto block"
                role="img"
                aria-label="京都 Day 1 路线标点轨迹"
              >
                <path
                  d="M -20 172 Q 110 128, 230 160 T 460 126"
                  fill="none"
                  stroke="rgba(255,255,255,0.05)"
                  strokeWidth="1"
                />
                <path
                  d="M -10 50 Q 150 26, 280 54 T 460 32"
                  fill="none"
                  stroke="rgba(255,255,255,0.045)"
                  strokeWidth="1"
                />

                {/* Route Path */}
                <path
                  d={ROUTE_PATH}
                  fill="none"
                  stroke="rgba(255,255,255,0.15)"
                  strokeWidth="2"
                  strokeDasharray="4 4"
                  strokeLinecap="round"
                />
                <motion.path
                  d={ROUTE_PATH}
                  fill="none"
                  stroke="#E85D3F"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  initial={reduce ? { pathLength: 1 } : { pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 1.05, ease: EASE_OUT }}
                />

                {/* Moving sparkle dot cruising along the day's route */}
                {!reduce && (
                  <circle r="3" fill="#FFF7ED" opacity="0.9">
                    <animateMotion
                      dur="7s"
                      repeatCount="indefinite"
                      path={ROUTE_PATH}
                    />
                  </circle>
                )}

                {/* Distance Callouts */}
                {DISTANCE_LABELS.map((item) => (
                  <g key={item.text} transform={`translate(${item.x}, ${item.y})`}>
                    <rect
                      x="-24"
                      y="-9"
                      width="48"
                      height="18"
                      rx="9"
                      fill="#1F222B"
                      stroke="rgba(255,255,255,0.12)"
                      strokeWidth="0.8"
                    />
                    <text
                      x="0"
                      y="3.5"
                      textAnchor="middle"
                      fill="rgba(255,255,255,0.68)"
                      fontSize="9.5"
                      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    >
                      {item.text}
                    </text>
                  </g>
                ))}

                {/* Waypoint Pins */}
                {SHOWCASE_TRIP.stops.map((stop) => {
                  const isSelected = stop.id === activeStop.id;
                  const catMeta = getCategoryMeta(stop.category);
                  return (
                    <g
                      key={stop.id}
                      transform={`translate(${stop.x}, ${stop.y})`}
                      className="cursor-pointer"
                      onClick={() => handleSelectStop(stop.id)}
                    >
                      {isSelected && (
                        <motion.circle
                          r="18"
                          fill="rgba(232, 93, 63, 0.18)"
                          stroke="rgba(232, 93, 63, 0.6)"
                          strokeWidth="1"
                          initial={reduce ? false : { scale: 0.72, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          transition={SPRING_LAYOUT}
                        />
                      )}
                      <circle
                        r={isSelected ? 11.5 : 9.5}
                        fill={isSelected ? "#E85D3F" : "#262934"}
                        stroke={isSelected ? "#FFFFFF" : catMeta.color}
                        strokeWidth={isSelected ? 2 : 1.5}
                      />
                      <text
                        x="0"
                        y="3.5"
                        textAnchor="middle"
                        fill="#FFFFFF"
                        fontSize="9"
                        fontWeight="600"
                        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                      >
                        {stop.indexLabel}
                      </text>
                      <text
                        x="0"
                        y={stop.y < 100 ? -17 : 25}
                        textAnchor="middle"
                        fill={isSelected ? "#FFFFFF" : "rgba(255,255,255,0.72)"}
                        fontSize="11"
                        fontWeight={isSelected ? "600" : "400"}
                        fontFamily="-apple-system, BlinkMacSystemFont, PingFang SC, sans-serif"
                      >
                        {stop.name}
                      </text>
                    </g>
                  );
                })}
              </svg>

              {/* Focused Stop Coordinate Bar */}
              <div className="mt-1 flex items-center justify-between text-[11px] text-white/55 px-1 pb-1">
                <span className="inline-flex items-center gap-1.5 text-white/80 truncate">
                  <MapPin
                    className="size-3 text-[#E85D3F] shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">{activeStop.area}</span>
                </span>
                <span className="font-mono tracking-[0.02em] text-white/50 tabular-nums shrink-0">
                  {activeStop.coordsLabel}
                </span>
              </div>
            </div>

            {/* Interactive Timeline Rows (zero dot-badges) */}
            <div
              className="divide-y divide-white/[0.06] px-2 py-1.5"
              role="listbox"
              aria-label="当日行程站点"
            >
              {SHOWCASE_TRIP.stops.map((stop) => {
                const isSelected = stop.id === activeStop.id;
                const catMeta = getCategoryMeta(stop.category);
                return (
                  <button
                    key={stop.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => handleSelectStop(stop.id)}
                    className={cn(
                      "group relative w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors duration-150 cursor-pointer",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30",
                      isSelected ? "bg-white/[0.09]" : "hover:bg-white/[0.045]",
                    )}
                  >
                    <span
                      className={cn(
                        "w-11 shrink-0 font-mono text-xs tabular-nums transition-colors",
                        isSelected
                          ? "text-[#E85D3F] font-semibold"
                          : "text-white/52",
                      )}
                    >
                      {stop.time}
                    </span>

                    <span
                      className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.09]"
                      style={{
                        backgroundColor: `${catMeta.color}24`,
                        color: catMeta.color,
                      }}
                    >
                      <CategoryGlyph
                        category={stop.category}
                        className="size-3.5"
                        strokeWidth={1.9}
                      />
                    </span>

                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="text-[13.5px] font-medium text-white truncate">
                          {stop.name}
                        </span>
                        <span className="text-[11px] text-white/45 shrink-0">
                          {catMeta.label}
                        </span>
                      </span>
                      <span className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-white/55 tabular-nums">
                        <Clock
                          className="size-3 shrink-0 opacity-70"
                          aria-hidden="true"
                        />
                        <span className="truncate">{stop.meta}</span>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom: Editorial Statement */}
      <div className="relative z-10 flex items-end justify-between gap-6 border-t border-white/[0.09] pt-5">
        <p className="max-w-[34ch] text-[15px] leading-relaxed font-medium tracking-[-0.01em] text-white/90">
          标出每一处向往，点亮每一程风景。
        </p>
        <span className="shrink-0 font-mono text-[11px] tracking-[0.06em] text-white/40 tabular-nums">
          35°00&apos;N · 135°46&apos;E
        </span>
      </div>
    </aside>
  );
};
