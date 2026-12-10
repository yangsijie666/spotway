"use client";

import React from "react";
import { XCircle } from "lucide-react";
import { Button } from "@/components/motion/button/base";

interface CliDeniedViewProps {
  onGoHome: () => void;
}

export const CliDeniedView: React.FC<CliDeniedViewProps> = ({ onGoHome }) => {
  return (
    <section aria-labelledby="sw_cli_denied_heading" className="flex flex-col">
      <div className="mb-5 flex items-center" aria-hidden="true">
        <div className="relative inline-flex size-11 items-center justify-center rounded-[14px] border border-border bg-card shadow-[0_6px_16px_-6px_rgba(0,0,0,0.12)] dark:shadow-[0_10px_22px_-8px_rgba(0,0,0,0.55)]">
          <XCircle
            className="size-[19px] text-muted-foreground"
            strokeWidth={1.9}
          />
        </div>
      </div>

      <h1
        id="sw_cli_denied_heading"
        className="text-[28px] font-semibold tracking-[-0.024em] leading-[1.2] text-foreground text-balance"
      >
        已取消授权
      </h1>
      <p className="mt-2.5 text-[14px] leading-relaxed text-muted-foreground text-pretty">
        未授权该设备访问，现在可以关闭此页面。
      </p>

      <div className="mt-8 flex flex-col gap-3">
        <Button
          variant="outline"
          size="lg"
          onClick={onGoHome}
          className="w-full h-11 text-[14px] font-medium focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          <span>前往标点旅行</span>
        </Button>
      </div>
    </section>
  );
};
