"use client";

import React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { BrandLogo } from "@/components/BrandLogo";
import { EASE_OUT } from "@/lib/ease";
import { EditorialTripShowcase } from "./EditorialTripShowcase";

interface AuthSplitShellProps {
  /** Key identifying the active right-panel view for smooth transitions */
  viewKey: string;
  /** Optional floating notice overlay anchored to the right action stage (0px form shift) */
  stageNotice?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Unified inset-frame split-screen shell:
 * - Both Light and Dark modes share ONE unified outer canvas (`bg-background`)
 * - `.sw-auth-shell` scopes dark-mode obsidian ground (#0B0C0F) & card (#14161C)
 *   without touching workspace `.dark` (#151515)
 * - Left showcase is framed inside a sculpted `rounded-[28px]` artboard
 * - Mobile (< lg) renders a clean single-column view with prominent BrandLogo
 */
export const AuthSplitShell: React.FC<AuthSplitShellProps> = ({
  viewKey,
  stageNotice,
  children,
}) => {
  const reduce = useReducedMotion();

  return (
    <div className="sw-auth-shell min-h-dvh w-full bg-background text-foreground lg:grid lg:grid-cols-[minmax(0,1.16fr)_minmax(0,1fr)] lg:p-3.5 xl:p-4 lg:gap-4">
      {/* Left: Framed Animated Editorial Showcase (desktop) */}
      <EditorialTripShowcase />

      {/* Right: Focused Action Stage */}
      <div className="relative flex min-h-dvh lg:min-h-0 flex-col justify-between px-6 py-7 sm:px-10 lg:px-12 xl:px-16">
        {stageNotice !== undefined && stageNotice !== null ? (
          <div className="sw-stage-notice-region fixed left-1/2 bottom-[max(24px,env(safe-area-inset-bottom,0px))] -translate-x-1/2 z-50 w-max max-w-[calc(100vw-32px)] pointer-events-none lg:absolute lg:top-7 lg:bottom-auto lg:left-1/2 lg:-translate-x-1/2 lg:max-w-[calc(100%-48px)]">
            {stageNotice}
          </div>
        ) : null}

        {/* Mobile Brand Header (prominent, crisp Chinese + English lockup) */}
        <header className="flex items-center justify-between lg:invisible lg:pointer-events-none">
          <BrandLogo tone="auto" height={52} />
        </header>

        {/* Centered Main Panel */}
        <main className="mx-auto my-auto w-full max-w-[376px] py-10">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={viewKey}
              initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: EASE_OUT }}
            >
              {children}
            </motion.div>
          </AnimatePresence>
        </main>

        {/* Balanced bottom breathing spacer (no redundant brand repetition) */}
        <div aria-hidden="true" className="h-6" />
      </div>
    </div>
  );
};
