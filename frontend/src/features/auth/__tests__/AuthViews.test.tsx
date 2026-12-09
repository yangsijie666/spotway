import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuthSplitShell } from "@/features/auth/AuthSplitShell";
import { LoginView } from "@/features/auth/LoginView";
import { WaitlistView } from "@/features/auth/WaitlistView";
import { AuthErrorView } from "@/features/auth/AuthErrorView";
import { OAUTH_ERROR_COPY } from "@/features/auth/showcaseData";

describe("AuthSplitShell & EditorialTripShowcase", () => {
  it("renders editorial slogan, 4 Kyoto stops, and syncs aria-selected when clicking stickers or rows", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <AuthSplitShell viewKey="login">
        <div>panel</div>
      </AuthSplitShell>,
    );

    // Scoped auth shell class for dark-mode isolation
    expect(container.querySelector(".sw-auth-shell")).not.toBeNull();
    // Finalized editorial slogan verbatim
    expect(
      screen.getByText("标出每一处向往，点亮每一程风景。"),
    ).toBeInTheDocument();

    // Default first stop selected
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(4);
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(options[1]).toHaveAttribute("aria-selected", "false");

    // Clicking perched ramen sticker selects 京都拉面小路 (stop 2)
    await user.click(screen.getByRole("button", { name: "拉面美食贴纸" }));
    expect(options[0]).toHaveAttribute("aria-selected", "false");
    expect(options[1]).toHaveAttribute("aria-selected", "true");

    // Clicking 4th stop row selects 四条河原町
    await user.click(options[3]);
    expect(options[3]).toHaveAttribute("aria-selected", "true");
  });
});

describe("LoginView", () => {
  it("renders finalized provider-neutral copy with zero waitlist/beta disclaimer and triggers GitHub login", async () => {
    const user = userEvent.setup();
    const onGitHubLogin = vi.fn();

    const { container } = render(<LoginView onGitHubLogin={onGitHubLogin} />);

    expect(
      screen.getByRole("heading", { name: "登录账号" }),
    ).toBeInTheDocument();
    expect(screen.getByText("从这里，继续你的下一程。")).toBeInTheDocument();
    // Strictly forbid pre-login waitlist / beta / invite deterrence copy
    expect(container.textContent).not.toMatch(/内测|排队|邀请码/);

    const loginBtn = screen.getByRole("button", { name: "使用 GitHub 登录" });
    await user.click(loginBtn);
    expect(onGitHubLogin).toHaveBeenCalledTimes(1);
  });

  it("renders provider-neutral OAuth error in BeAlert", () => {
    render(
      <LoginView
        oauthError={OAUTH_ERROR_COPY.oauth_verified_email_required}
        onGitHubLogin={vi.fn()}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "当前账号缺少已验证邮箱，请先完成邮箱验证后再登录",
    );
  });
});

describe("WaitlistView", () => {
  const sampleUser = {
    displayName: "林屿",
    email: "linyu@spotway.app",
    avatarUrl: "",
  };

  it("renders finalized waitlist copy with zero beta/position jargon and supports inline sign-out", async () => {
    const user = userEvent.setup();
    const onSignOut = vi.fn();

    const { container } = render(
      <WaitlistView
        user={sampleUser}
        onRedeem={vi.fn()}
        onSignOut={onSignOut}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "你已在排队名单中" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("名额开放后，我们会第一时间通过邮箱通知你。"),
    ).toBeInTheDocument();
    expect(screen.getByText("已有邀请码？")).toBeInTheDocument();
    expect(screen.getByText("林屿")).toBeInTheDocument();
    expect(screen.getByText("linyu@spotway.app")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/内测|第\s*\d+\s*位/);

    await user.click(screen.getByRole("button", { name: "退出登录" }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it("blocks empty submit with '请输入邀请码', auto-uppercases & trims on valid submit, and displays server errors", async () => {
    const user = userEvent.setup();
    const onRedeem = vi
      .fn<
        (
          code: string,
        ) => Promise<{ ok: true } | { ok: false; message: string }>
      >()
      .mockResolvedValueOnce({
        ok: false,
        message: "邀请码无效，请核对后重试",
      })
      .mockResolvedValueOnce({ ok: true });

    render(
      <WaitlistView
        user={sampleUser}
        onRedeem={onRedeem}
        onSignOut={vi.fn()}
      />,
    );

    const submitBtn = screen.getByRole("button", { name: "立即解锁进入" });
    await user.click(submitBtn);
    expect(screen.getByRole("alert")).toHaveTextContent("请输入邀请码");
    expect(onRedeem).not.toHaveBeenCalled();

    const input = screen.getByRole("textbox", { name: "邀请码" });
    await user.type(input, "  spot-wrong-99  ");
    expect(input).toHaveValue("  SPOT-WRONG-99  ");

    await user.click(submitBtn);
    await waitFor(() => {
      expect(onRedeem).toHaveBeenNthCalledWith(1, "SPOT-WRONG-99");
      expect(screen.getByRole("alert")).toHaveTextContent(
        "邀请码无效，请核对后重试",
      );
    });

    // Editing clears previous error and submitting valid code marks verified
    await user.clear(input);
    await user.type(input, "spot-2026-beta");
    await user.click(submitBtn);
    await waitFor(() => {
      expect(onRedeem).toHaveBeenNthCalledWith(2, "SPOT-2026-BETA");
      expect(screen.getByText("验证通过，正在进入…")).toBeInTheDocument();
    });
  });
});

describe("AuthErrorView", () => {
  it("renders service error alert and triggers retry callback", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();

    render(
      <AuthErrorView
        message="服务暂时不可用，请稍后重试"
        onRetry={onRetry}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "暂时无法连接服务" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "服务暂时不可用，请稍后重试",
    );

    await user.click(screen.getByRole("button", { name: "重新加载" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
