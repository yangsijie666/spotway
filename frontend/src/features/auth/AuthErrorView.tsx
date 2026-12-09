"use client";

import React from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/motion/button/base";
import { BeAlert } from "@/components/ui/BeAlert";

interface AuthErrorViewProps {
  message?: string | null;
  retrying?: boolean;
  onRetry: () => void;
}

export const AuthErrorView: React.FC<AuthErrorViewProps> = ({
  message = "网络连接异常，未能获取账号状态。",
  retrying = false,
  onRetry,
}) => {
  return (
    <section aria-labelledby="sw_auth_error_heading" className="flex flex-col">
      <h1
        id="sw_auth_error_heading"
        className="text-[26px] font-semibold tracking-[-0.022em] leading-[1.2] text-foreground"
      >
        暂时无法连接服务
      </h1>
      <p className="mt-2 text-[14px] leading-relaxed text-muted-foreground">
        请检查网络连接后重试加载你的行程数据。
      </p>

      <div className="mt-5">
        <BeAlert variant="destructive">
          {message || "网络连接异常，未能获取账号状态。"}
        </BeAlert>
      </div>

      <div className="mt-6">
        <Button
          variant="primary"
          size="lg"
          disabled={retrying}
          onClick={onRetry}
          className="w-full h-11 text-[14px] font-medium gap-2"
        >
          <RefreshCw
            className={`size-4 ${retrying ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          <span>{retrying ? "重新加载中…" : "重新加载"}</span>
        </Button>
      </div>
    </section>
  );
};
