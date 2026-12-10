"use client";

import React from "react";
import { CheckCheck, Clock, Link2Off } from "lucide-react";
import { CopyButton } from "@/components/CopyButton";
import { Button } from "@/components/motion/button/base";

export type CliInvalidReason = "expired" | "used" | "missing";

interface CliInvalidViewProps {
  reason: CliInvalidReason;
  onGoHome: () => void;
}

const CLI_LOGIN_COMMAND = "spotway auth login";

const INVALID_SPECS: Record<
  CliInvalidReason,
  {
    title: string;
    subtitle: string;
    Icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  }
> = {
  expired: {
    title: "授权链接已过期",
    subtitle: "该请求已超过 10 分钟有效期，请在终端重新发起。",
    Icon: Clock,
  },
  used: {
    title: "该授权已处理",
    subtitle: "该授权链接已使用，如需再次登录请重新发起。",
    Icon: CheckCheck,
  },
  missing: {
    title: "无效的授权链接",
    subtitle: "缺少有效授权请求，请重新发起登录。",
    Icon: Link2Off,
  },
};

export const CliInvalidView: React.FC<CliInvalidViewProps> = ({
  reason,
  onGoHome,
}) => {
  const { title, subtitle, Icon } = INVALID_SPECS[reason];

  return (
    <section
      aria-labelledby="sw_cli_invalid_heading"
      className="flex flex-col"
    >
      <div className="mb-5 flex items-center" aria-hidden="true">
        <div className="relative inline-flex size-11 items-center justify-center rounded-[14px] border border-border bg-card shadow-[0_6px_16px_-6px_rgba(0,0,0,0.12)] dark:shadow-[0_10px_22px_-8px_rgba(0,0,0,0.55)]">
          <Icon
            className="size-[19px] text-[#E85D3F] dark:text-[#FF7B6D]"
            strokeWidth={1.9}
          />
        </div>
      </div>

      <h1
        id="sw_cli_invalid_heading"
        className="text-[28px] font-semibold tracking-[-0.024em] leading-[1.2] text-foreground text-balance"
      >
        {title}
      </h1>
      <p className="mt-2.5 text-[14px] leading-relaxed text-muted-foreground text-pretty">
        {subtitle}
      </p>

      <div
        aria-label="终端登录命令"
        className="mt-[22px] flex items-center justify-between gap-2.5 rounded-2xl border border-border bg-card py-2 pr-2 pl-3.5"
      >
        <code className="font-mono text-[13px] font-medium text-foreground truncate">
          <span className="mr-[7px] select-none text-muted-foreground">$</span>
          {CLI_LOGIN_COMMAND}
        </code>
        <CopyButton text={CLI_LOGIN_COMMAND} />
      </div>

      <div className="mt-6 flex flex-col gap-2.5">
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
