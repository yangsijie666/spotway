"use client";

import dynamic from "next/dynamic";
import type { ScheduleRouteMapProps } from "./ScheduleRouteMapInner";

export type { ScheduleRouteMapProps };

export const ScheduleRouteMap = dynamic(
  () => import("./ScheduleRouteMapInner").then((mod) => mod.ScheduleRouteMapInner),
  { ssr: false },
);
