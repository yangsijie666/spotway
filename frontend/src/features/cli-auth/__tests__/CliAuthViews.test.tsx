import React from "react";
import { describe, expect, it, vi, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CliInvalidView } from "@/features/cli-auth/CliInvalidView";
import { CliDeniedView } from "@/features/cli-auth/CliDeniedView";
import { CliAuthorizeView } from "@/features/cli-auth/CliAuthorizeView";
import { OAuthErrorPill } from "@/features/auth/OAuthErrorPill";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CliInvalidView", () => {
  it.each([
    {
      reason: "expired" as const,
      title: "授权链接已过期",
      sub: "该请求已超过 10 分钟有效期，请在终端重新发起。",
    },
    {
      reason: "used" as const,
      title: "该授权已处理",
      sub: "该授权链接已使用，如需再次登录请重新发起。",
    },
    {
      reason: "missing" as const,
      title: "无效的授权链接",
      sub: "缺少有效授权请求，请重新发起登录。",
    },
  ])("renders exact copy for reason=$reason", ({ reason, title, sub }) => {
    render(<CliInvalidView reason={reason} onGoHome={vi.fn()} />);
    expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    expect(screen.getByText(sub)).toBeInTheDocument();
    expect(screen.getByText("spotway auth login")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "前往标点旅行" }),
    ).toBeInTheDocument();
  });

  it("copies spotway auth login to clipboard and shows 已复制 feedback, and navigates home", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const onGoHome = vi.fn();

    render(<CliInvalidView reason="expired" onGoHome={onGoHome} />);
    await user.click(screen.getByRole("button", { name: "复制" }));
    expect(writeText).toHaveBeenCalledWith("spotway auth login");
    expect(screen.getByRole("button", { name: "已复制" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "前往标点旅行" }));
    expect(onGoHome).toHaveBeenCalledTimes(1);
  });
});

describe("CliDeniedView", () => {
  it("renders exact denied copy and invokes onGoHome", async () => {
    const user = userEvent.setup();
    const onGoHome = vi.fn();
    render(<CliDeniedView onGoHome={onGoHome} />);

    expect(
      screen.getByRole("heading", { name: "已取消授权" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("未授权该设备访问，现在可以关闭此页面。"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "前往标点旅行" }));
    expect(onGoHome).toHaveBeenCalledTimes(1);
  });
});

describe("CliAuthorizeView", () => {
  const baseProps = {
    user: {
      displayName: "林屿",
      email: "linyu@spotway.app",
      avatarUrl: null,
    },
    userCode: "K7M2-P9QX",
    deviceName: "MacBook-Pro.local",
    callbackHost: "127.0.0.1:54321",
    expiresInSeconds: 582,
    onApprove: vi.fn(),
    onDeny: vi.fn(),
    onSwitchAccount: vi.fn(),
    onExpired: vi.fn(),
  };

  it("renders exact copy, 4-row fact card without 访问范围, and toggles ? popover with click & Escape", async () => {
    const user = userEvent.setup();
    const { container } = render(<CliAuthorizeView {...baseProps} />);

    expect(
      screen.getByRole("heading", { name: "授权 SpotWay CLI" }),
    ).toBeInTheDocument();
    expect(screen.getByText("允许此设备访问你的行程数据。")).toBeInTheDocument();
    expect(screen.getByText("林屿")).toBeInTheDocument();
    expect(screen.getByText("linyu@spotway.app")).toBeInTheDocument();
    expect(screen.getByText("K7M2-P9QX")).toBeInTheDocument();
    expect(screen.getByText("MacBook-Pro.local")).toBeInTheDocument();
    expect(screen.getByText("127.0.0.1:54321")).toBeInTheDocument();
    expect(screen.getByText("09:42")).toBeInTheDocument();
    expect(container.textContent).not.toContain("访问范围");

    const helpBtn = screen.getByRole("button", { name: "什么是核对码" });
    expect(helpBtn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("dialog", { name: "核对码说明" })).toBeNull();

    await user.click(helpBtn);
    expect(helpBtn).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByText(
        "由本次登录一次性生成，请确认与终端显示的核对码一致后再授权。",
      ),
    ).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(helpBtn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("dialog", { name: "核对码说明" })).toBeNull();

    await user.click(helpBtn);
    expect(
      screen.getByRole("dialog", { name: "核对码说明" }),
    ).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog", { name: "核对码说明" })).toBeNull();
  });

  it("updates countdown urgency thresholds (normal -> warn <=120s -> critical <=60s) and triggers onExpired at 0", () => {
    vi.useFakeTimers();
    try {
      const onExpired = vi.fn();
      const { container } = render(
        <CliAuthorizeView
          {...baseProps}
          expiresInSeconds={121}
          onExpired={onExpired}
        />,
      );
      const badge = container.querySelector("[data-urgency]");
      expect(badge).toHaveAttribute("data-urgency", "normal");
      expect(screen.getByText("02:01")).toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(badge).toHaveAttribute("data-urgency", "warn");
      expect(screen.getByText("02:00")).toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(badge).toHaveAttribute("data-urgency", "critical");
      expect(screen.getByText("01:00")).toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(screen.getByText("00:00")).toBeInTheDocument();
      expect(onExpired).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows 正在授权终端… and disables 取消 and 切换账号 while approving", () => {
    render(<CliAuthorizeView {...baseProps} approving />);
    const approveBtn = screen.getByRole("button", { name: "正在授权终端…" });
    expect(approveBtn).toHaveAttribute("aria-busy", "true");
    expect(approveBtn).toHaveAttribute("data-loading", "true");
    expect(screen.getByRole("button", { name: "取消" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "切换账号" })).toBeDisabled();
  });
});

describe("OAuthErrorPill dismissible support", () => {
  it("hides close button and applies persistent class when dismissible=false", () => {
    const { container } = render(
      <OAuthErrorPill
        notice={{
          icon: "wifi",
          title: "网络连接异常",
          description: "未能获取账号状态",
        }}
        dismissible={false}
        onDismiss={vi.fn()}
      />,
    );
    expect(screen.getByRole("alert")).toHaveClass("sw-pill-notice--persistent");
    expect(screen.queryByRole("button", { name: "关闭提示" })).toBeNull();
    expect(container.textContent).toContain("网络连接异常");
  });
});
