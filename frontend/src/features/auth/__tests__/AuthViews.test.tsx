import React from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuthSplitShell } from "@/features/auth/AuthSplitShell";
import { OAuthErrorPill } from "@/features/auth/OAuthErrorPill";
import { LoginView } from "@/features/auth/LoginView";
import { WaitlistView } from "@/features/auth/WaitlistView";
import { AuthErrorView } from "@/features/auth/AuthErrorView";
import { AuthBootLoading } from "@/features/auth/AuthBootLoading";
import {
  OAUTH_ERROR_COPY,
  OAUTH_ERROR_NOTICES,
  resolveOAuthErrorNotice,
} from "@/features/auth/showcaseData";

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
  it("renders finalized copy with dual GitHub & Gitee solid buttons, official Gitee mark, and zero waitlist/beta disclaimer", async () => {
    const user = userEvent.setup();
    const onGitHubLogin = vi.fn();
    const onGiteeLogin = vi.fn();

    const { container } = render(
      <LoginView onGitHubLogin={onGitHubLogin} onGiteeLogin={onGiteeLogin} />,
    );

    expect(
      screen.getByRole("heading", { name: "登录账号" }),
    ).toBeInTheDocument();
    expect(screen.getByText("从这里，继续你的下一程。")).toBeInTheDocument();
    // Strictly forbid pre-login waitlist / beta / invite deterrence copy and legacy inline alerts
    expect(container.textContent).not.toMatch(/内测|排队|邀请码/);
    expect(screen.queryByRole("alert")).toBeNull();

    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toHaveAccessibleName("使用 GitHub 登录");
    expect(buttons[1]).toHaveAccessibleName("使用 Gitee 登录");
    expect(buttons[1].querySelector('path[fill="#C71D23"]')).not.toBeNull();

    await user.click(buttons[0]);
    expect(onGitHubLogin).toHaveBeenCalledTimes(1);
    expect(onGiteeLogin).not.toHaveBeenCalled();

    await user.click(buttons[1]);
    expect(onGiteeLogin).toHaveBeenCalledTimes(1);
  });

  it("shows independent loading state on active provider and disables sibling button to prevent double submit", () => {
    const { rerender } = render(
      <LoginView
        submittingProvider="gitee"
        onGitHubLogin={vi.fn()}
        onGiteeLogin={vi.fn()}
      />,
    );

    const ghBtn = screen.getByRole("button", { name: "使用 GitHub 登录" });
    const giteeBtn = screen.getByRole("button", { name: "正在前往 Gitee 登录…" });
    expect(ghBtn).toBeDisabled();
    expect(giteeBtn).not.toBeDisabled();
    expect(giteeBtn).toHaveAttribute("aria-busy", "true");
    expect(giteeBtn).toHaveAttribute("data-loading", "true");

    rerender(
      <LoginView
        submittingProvider="github"
        onGitHubLogin={vi.fn()}
        onGiteeLogin={vi.fn()}
      />,
    );

    const ghLoadingBtn = screen.getByRole("button", {
      name: "正在前往 GitHub 登录…",
    });
    const giteeIdleBtn = screen.getByRole("button", { name: "使用 Gitee 登录" });
    expect(ghLoadingBtn).not.toBeDisabled();
    expect(ghLoadingBtn).toHaveAttribute("aria-busy", "true");
    expect(ghLoadingBtn).toHaveAttribute("data-loading", "true");
    expect(giteeIdleBtn).toBeDisabled();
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
  it("renders clean retry stage without legacy inline alert and triggers retry callback", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();

    const { rerender } = render(
      <AuthErrorView
        kind="service"
        subtitle="服务响应暂时异常，请稍后重试加载你的行程数据。"
        onRetry={onRetry}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "暂时无法连接服务" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("服务响应暂时异常，请稍后重试加载你的行程数据。"),
    ).toBeInTheDocument();
    // Error details float in AuthSplitShell.stageNotice via OAuthErrorPill rather than inline BeAlert
    expect(screen.queryByRole("alert")).toBeNull();

    await user.click(screen.getByRole("button", { name: "重新加载" }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(<AuthErrorView kind="network" retrying onRetry={onRetry} />);
    const retryingBtn = screen.getByRole("button", { name: "重新加载中…" });
    expect(retryingBtn).toBeDisabled();
  });
});

describe("AuthBootLoading", () => {
  it("renders branded SpotWay animated loading stage with accessible status semantics", () => {
    const { container } = render(<AuthBootLoading />);

    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveTextContent("SpotWay");
    expect(status).toHaveTextContent("标点旅行");
    expect(status).toHaveTextContent("加载中…");
    // Scoped auth shell keeps light/dark canvas seamless with AuthSplitShell
    expect(container.querySelector(".sw-auth-shell")).not.toBeNull();
    // Includes official SpotWay warm-coral pin dot accent
    expect(container.querySelector('circle[fill="#E85D3F"]')).not.toBeNull();
  });

  it("hydrates SSR HTML cleanly with zero mismatch when prefers-reduced-motion: reduce is active", async () => {
    const origMatchMedia = window.matchMedia;
    let reducedMatches = false;
    const changeListeners = new Set<() => void>();

    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        get matches() {
          return query.includes("prefers-reduced-motion") ? reducedMatches : false;
        },
        media: query,
        onchange: null,
        addListener: (cb: () => void) => changeListeners.add(cb),
        removeListener: (cb: () => void) => changeListeners.delete(cb),
        addEventListener: (_type: string, cb: () => void) =>
          changeListeners.add(cb),
        removeEventListener: (_type: string, cb: () => void) =>
          changeListeners.delete(cb),
        dispatchEvent: vi.fn(),
      })),
    });

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    try {
      // 1. Produce SSR static-export HTML (SSR has no prefers-reduced-motion match)
      const ssrHtml = renderToString(<AuthBootLoading />);

      // 2. Enable OS prefers-reduced-motion: reduce before client hydration
      reducedMatches = true;
      for (const listener of changeListeners) {
        listener();
      }

      const host = document.createElement("div");
      host.innerHTML = ssrHtml;
      document.body.appendChild(host);

      const onRecoverableError = vi.fn();
      let root: ReturnType<typeof hydrateRoot> | null = null;
      await act(async () => {
        root = hydrateRoot(host, <AuthBootLoading />, {
          onRecoverableError,
        });
      });

      expect(onRecoverableError).not.toHaveBeenCalled();
      expect(consoleErrorSpy).not.toHaveBeenCalled();

      await act(async () => {
        root?.unmount();
      });
      host.remove();
    } finally {
      consoleErrorSpy.mockRestore();
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        writable: true,
        value: origMatchMedia,
      });
    }
  });
});

describe("OAUTH_ERROR_NOTICES & resolveOAuthErrorNotice", () => {
  it("resolves all 4 finalized OAuth error notices verbatim, provides fallback for unknown keys, and returns null for empty", () => {
    expect(OAUTH_ERROR_NOTICES.oauth_verified_email_required).toEqual({
      title: "需要已验证邮箱",
      description: "请先完成邮箱验证后再登录",
      icon: "mail",
    });
    expect(OAUTH_ERROR_NOTICES.oauth_denied).toEqual({
      title: "已取消登录授权",
      description: "可重新选择登录方式",
      icon: "cancel",
    });
    expect(OAUTH_ERROR_NOTICES.oauth_state_invalid).toEqual({
      title: "登录状态已失效",
      description: "请重新发起登录",
      icon: "shield",
    });
    expect(OAUTH_ERROR_NOTICES.oauth_upstream_failed).toEqual({
      title: "登录服务暂不可用",
      description: "第三方平台响应异常，请稍后重试",
      icon: "alert",
    });

    expect(resolveOAuthErrorNotice("oauth_verified_email_required")).toEqual(
      OAUTH_ERROR_NOTICES.oauth_verified_email_required,
    );
    expect(resolveOAuthErrorNotice("unknown_provider_err")).toEqual({
      title: "登录未完成",
      description: "请尝试重新登录",
      icon: "alert",
    });
    expect(resolveOAuthErrorNotice(null)).toBeNull();
    expect(resolveOAuthErrorNotice("   ")).toBeNull();
    expect(OAUTH_ERROR_COPY.oauth_denied).toBeTruthy();
  });
});

describe("OAuthErrorPill inside AuthSplitShell stageNotice", () => {
  it("renders floating alert pill with structured copy inside stageNotice slot and calls onDismiss on close", async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();

    render(
      <AuthSplitShell
        viewKey="login"
        stageNotice={
          <OAuthErrorPill
            notice={OAUTH_ERROR_NOTICES.oauth_verified_email_required}
            onDismiss={onDismiss}
          />
        }
      >
        <div>panel</div>
      </AuthSplitShell>,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("需要已验证邮箱");
    expect(alert).toHaveTextContent("请先完成邮箱验证后再登录");

    await user.click(screen.getByRole("button", { name: "关闭提示" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("renders persistent pill without close button when onDismiss is omitted", () => {
    render(
      <OAuthErrorPill
        notice={{
          icon: "wifi",
          title: "网络连接异常",
          description: "未能获取账号状态",
        }}
      />,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveClass("sw-pill-notice--persistent");
    expect(alert).toHaveTextContent("网络连接异常");
    expect(alert).toHaveTextContent("未能获取账号状态");
    expect(screen.queryByRole("button", { name: "关闭提示" })).toBeNull();
  });

  it("renders nothing when notice is null", () => {
    render(<OAuthErrorPill notice={null} onDismiss={vi.fn()} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
