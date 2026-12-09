"use client";

import React from "react";

export interface LocationTooltipContentProps {
  name: string;
  address?: string | null;
}

function stripLeadingDuplicateName(name: string, address?: string | null): string {
  const cleanName = name.trim();
  const cleanAddr = (address || "").trim();
  if (!cleanAddr) return "";
  if (cleanAddr === cleanName) return "";

  const lowerName = cleanName.toLowerCase();
  const lowerAddr = cleanAddr.toLowerCase();
  if (lowerAddr.startsWith(lowerName)) {
    const remainder = cleanAddr
      .slice(cleanName.length)
      .replace(/^[\s,，、·•\-–—]+/, "")
      .trim();
    if (remainder) return remainder;
  }
  return cleanAddr;
}

/**
 * Two-tier dark-ink location readout for Tooltip surfaces:
 * Crisp place title above, quiet secondary street address below,
 * deduplicating redundant leading place-name prefixes.
 */
export const LocationTooltipContent: React.FC<LocationTooltipContentProps> = ({
  name,
  address,
}) => {
  const detail = stripLeadingDuplicateName(name, address);
  if (!detail) {
    return <span>{name}</span>;
  }
  return (
    <span className="flex flex-col gap-0.5 py-0.5">
      <span className="text-[12px] leading-[1.35] font-semibold text-white">{name}</span>
      <span className="text-[11px] leading-[1.45] font-normal text-white/70">{detail}</span>
    </span>
  );
};
