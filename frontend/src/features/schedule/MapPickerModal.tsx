"use client";

import dynamic from "next/dynamic";
import type { MapPickerRequest } from "./MapPickerModalInner";

export type { MapPickerRequest };

export const MapPickerModal = dynamic(
  () => import("./MapPickerModalInner").then((mod) => mod.MapPickerModalInner),
  { ssr: false },
);
