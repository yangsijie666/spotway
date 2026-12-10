"use client";

import React, { useId } from "react";

const BOOT_ROUTE_PATH =
  "M 14 11 C 40 3, 52 19, 78 11 C 104 3, 116 19, 142 11";

const BOOT_WAYPOINTS = [
  { id: "wp-1", x: 14, y: 11, cls: "sw-boot-wp--1" },
  { id: "wp-2", x: 78, y: 11, cls: "sw-boot-wp--2" },
  { id: "wp-3", x: 142, y: 11, cls: "sw-boot-wp--3" },
] as const;

/**
 * Branded full-viewport boot loading stage (docs/brand/README.md):
 * - Official A2 rounded pin mark with playful map-tap hop, synced ground shadow,
 *   warm-coral (#E85D3F) landing ripple rings, and core dot heartbeat
 * - Official M5 bilingual vertical lockup (SpotWay / 标点旅行)
 * - Miniature 3-waypoint M1-C travel route sweeping stop-to-stop
 * - Scoped inside `.sw-auth-shell` so Light & Dark (#0B0C0F) hand off to
 *   AuthSplitShell with zero background flash
 */
export const AuthBootLoading: React.FC = () => {
  const uid = useId().replace(/:/g, "");
  const maskId = `sw_boot_pin_mask_${uid}`;

  return (
    <div
      className="sw-auth-shell sw-boot-loading relative min-h-dvh w-full overflow-hidden bg-background text-foreground"
      role="status"
      aria-live="polite"
    >
      {/* Subtle warm-coral ambient glow behind central mark */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 size-[380px] rounded-full opacity-55 dark:opacity-80 blur-3xl"
        style={{
          background:
            "radial-gradient(circle, rgba(232, 93, 63, 0.13) 0%, rgba(232, 93, 63, 0.03) 46%, transparent 72%)",
        }}
      />

      <div className="relative z-10 flex flex-col items-center justify-center px-6 py-10 text-center">
        {/* Living A2 Pin + Cartographic Compass Ring + Touchdown Ripples */}
        <svg
          viewBox="0 0 160 144"
          width="160"
          height="144"
          aria-hidden="true"
          className="block h-[132px] w-[146px] sm:h-[144px] sm:w-[160px] overflow-visible"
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

          {/* Subtle rotating cartographic compass ring */}
          <g transform="translate(80, 72)">
            <g className="sw-boot-compass">
              <circle
                r="56"
                fill="none"
                strokeWidth="1"
                strokeDasharray="3 6"
                className="stroke-[#1A1B1E]/[0.1] dark:stroke-white/[0.11]"
              />
              <circle
                r="44"
                fill="none"
                strokeWidth="0.9"
                className="stroke-[#1A1B1E]/[0.05] dark:stroke-white/[0.06]"
              />
              {/* Cardinal surveyor ticks (North highlighted in warm coral) */}
              <line
                x1="0"
                y1="-62"
                x2="0"
                y2="-51"
                stroke="#E85D3F"
                strokeOpacity="0.68"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
              <line
                x1="0"
                y1="51"
                x2="0"
                y2="62"
                strokeWidth="1"
                strokeLinecap="round"
                className="stroke-[#1A1B1E]/20 dark:stroke-white/20"
              />
              <line
                x1="-62"
                y1="0"
                x2="-51"
                y2="0"
                strokeWidth="1"
                strokeLinecap="round"
                className="stroke-[#1A1B1E]/20 dark:stroke-white/20"
              />
              <line
                x1="51"
                y1="0"
                x2="62"
                y2="0"
                strokeWidth="1"
                strokeLinecap="round"
                className="stroke-[#1A1B1E]/20 dark:stroke-white/20"
              />
            </g>
          </g>

          {/* Map touchdown anchor, synced shadow & expanding coral ripples */}
          <g transform="translate(80, 121)">
            <ellipse
              cx="0"
              cy="0"
              rx="22"
              ry="6.8"
              fill="none"
              stroke="#E85D3F"
              strokeWidth="1.7"
              className="sw-boot-ripple sw-boot-ripple--1"
            />
            <ellipse
              cx="0"
              cy="0"
              rx="22"
              ry="6.8"
              fill="none"
              stroke="#E85D3F"
              strokeWidth="1.15"
              className="sw-boot-ripple sw-boot-ripple--2"
            />

            <ellipse
              cx="0"
              cy="0"
              rx="18"
              ry="4.8"
              className="fill-[#1A1B1E]/20 dark:fill-black/55 sw-boot-shadow"
            />
            <circle cx="0" cy="0" r="2.1" fill="#E85D3F" fillOpacity="0.72" />
          </g>

          {/* Official SpotWay A2 Pin Mark */}
          <g transform="translate(80, 118)">
            <g className="sw-boot-pin">
              <g transform="translate(0, -31.5) scale(0.54)">
                <g mask={`url(#${maskId})`}>
                  <path
                    d="M -59.5,-22.5 A 64.5,64.5 0 1,1 59.5,-22.5 C 46,10 21,37 6,53.5 Q 0,59.5 -6,53.5 C -21,37 -46,10 -59.5,-22.5 Z"
                    className="fill-[#1A1B1E] dark:fill-white"
                  />
                </g>
                <g transform="translate(0, -48)">
                  <circle
                    cx="0"
                    cy="0"
                    r="15.2"
                    fill="#E85D3F"
                    className="sw-boot-core-dot"
                  />
                </g>
              </g>
            </g>
          </g>
        </svg>

        {/* Official M5 Bilingual Vertical Lockup */}
        <div
          className="mt-1.5 text-[27px] font-bold leading-none tracking-[0.018em] text-[#1A1B1E] dark:text-white select-none"
          style={{
            fontFamily:
              "'SF Pro Rounded', 'Avenir Next', 'Helvetica Neue', -apple-system, BlinkMacSystemFont, sans-serif",
          }}
        >
          Spot<span className="text-[#E85D3F]">Way</span>
        </div>
        <div className="mt-2 pl-[0.34em] text-[13px] font-semibold leading-none tracking-[0.34em] text-[#52525B] dark:text-[#A1A1AA] select-none">
          标点旅行
        </div>

        {/* Miniature 3-Stop M1-C Route Trajectory */}
        <svg
          viewBox="0 0 156 22"
          width="156"
          height="22"
          aria-hidden="true"
          className="mt-5 block h-[22px] w-[156px] overflow-visible"
        >
          <path
            d={BOOT_ROUTE_PATH}
            fill="none"
            strokeWidth="1.5"
            strokeDasharray="3 4"
            strokeLinecap="round"
            className="stroke-[#D4D4D8] dark:stroke-[#3F3F46]"
          />
          <path
            d={BOOT_ROUTE_PATH}
            pathLength={100}
            fill="none"
            stroke="#E85D3F"
            strokeWidth="2.1"
            strokeLinecap="round"
            className="sw-boot-route-trace"
          />
          {BOOT_WAYPOINTS.map((wp) => (
            <g key={wp.id} transform={`translate(${wp.x}, ${wp.y})`}>
              <circle
                cx="0"
                cy="0"
                r="5.5"
                fill="none"
                stroke="#E85D3F"
                strokeWidth="1.2"
                className={`sw-boot-wp-ring ${wp.cls}`}
              />
              <circle
                cx="0"
                cy="0"
                r="2.8"
                className={`sw-boot-wp-dot ${wp.cls}`}
              />
            </g>
          ))}
        </svg>

        <p className="mt-2.5 text-[13px] font-medium tracking-[0.02em] text-muted-foreground">
          加载中…
        </p>
      </div>
    </div>
  );
};
