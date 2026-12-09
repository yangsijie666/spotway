"use client";

import dynamic from "next/dynamic";
import type { LocationPreviewState, PreviewPoint } from "./LocationPreviewModalInner";

export type { LocationPreviewState, PreviewPoint };

export const LocationPreviewModal = dynamic(
  () =>
    import("./LocationPreviewModalInner").then((mod) => ({
      default: mod.LocationPreviewModal,
    })),
  { ssr: false },
);
