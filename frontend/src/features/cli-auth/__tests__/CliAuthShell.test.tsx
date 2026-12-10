import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApiError, API_ERROR_CODES, spotwayApi } from "@/lib/api";
import { CliAuthShell } from "@/features/cli-auth/CliAuthShell";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

describe("CliAuthShell", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("short-circuits missing req query directly to CliInvalidView(missing) without API calls", async () => {
    const getMeSpy = vi.spyOn(spotwayApi, "getMe");
    const onNavigate = vi.fn();
    const user = userEvent.setup();

    render(<CliAuthShell reqIdOverride="" onNavigate={onNavigate} />);

    expect(
      screen.getByRole("heading", { name: "无效的授权链接" }),
    ).toBeInTheDocument();
    expect(getMeSpy).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "前往标点旅行" }));
    expect(onNavigate).toHaveBeenCalledWith("/");
  });

  it("renders LoginView when unauthenticated, strips only error param on pill dismiss, and forwards redirect=/cli-auth?req=... on OAuth click", async () => {
    window.history.replaceState(
      null,
      "",
      "/cli-auth?req=req_xyz_123&error=oauth_denied",
    );
    vi.spyOn(spotwayApi, "getMe").mockRejectedValueOnce(
      new ApiError(API_ERROR_CODES.UNAUTHORIZED, "authentication required", 401),
    );
    const onNavigate = vi.fn();
    const user = userEvent.setup();

    render(
      <CliAuthShell
        reqIdOverride="req_xyz_123"
        errorParamOverride="oauth_denied"
        onNavigate={onNavigate}
      />,
    );

    expect(
      await screen.findByRole("heading", { name: "登录账号" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("已取消登录授权");

    await user.click(screen.getByRole("button", { name: "关闭提示" }));
    expect(window.location.search).toBe("?req=req_xyz_123");

    await user.click(screen.getByRole("button", { name: "使用 GitHub 登录" }));
    await waitFor(() => {
      expect(onNavigate).toHaveBeenCalledTimes(1);
    });
    expect(onNavigate.mock.calls[0][0]).toContain(
      `redirect=${encodeURIComponent("/cli-auth?req=req_xyz_123")}`,
    );
  });

  it("unlocks waitlisted user in-place via WaitlistView and continues straight into CliAuthorizeView", async () => {
    vi.spyOn(spotwayApi, "getMe").mockResolvedValueOnce({
      id: "u1",
      display_name: "林屿",
      email: "linyu@spotway.app",
      avatar_url: "",
      access_status: "waitlisted",
    });
    const redeemSpy = vi
      .spyOn(spotwayApi, "redeemInviteCode")
      .mockResolvedValueOnce({ access_status: "active" });
    const getReqSpy = vi
      .spyOn(spotwayApi, "getCliAuthRequest")
      .mockResolvedValueOnce({
        status: "pending",
        user_code: "K7M2-P9QX",
        device_name: "MacBook-Pro.local",
        callback_host: "127.0.0.1:54321",
        expires_in_seconds: 582,
      });

    const user = userEvent.setup();
    render(<CliAuthShell reqIdOverride="req_wl" onNavigate={vi.fn()} />);

    expect(
      await screen.findByRole("heading", { name: "你已在排队名单中" }),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText("邀请码"), "SPOT-2026-BETA");
    await user.click(screen.getByRole("button", { name: "立即解锁进入" }));

    expect(redeemSpy).toHaveBeenCalledWith("SPOT-2026-BETA");
    expect(
      await screen.findByRole("heading", { name: "授权 SpotWay CLI" }),
    ).toBeInTheDocument();
    expect(getReqSpy).toHaveBeenCalledWith("req_wl");
    expect(screen.getByText("K7M2-P9QX")).toBeInTheDocument();
  });

  it("shows AuthErrorView with persistent network_bootstrap pill and recovers on retry", async () => {
    const getMeSpy = vi
      .spyOn(spotwayApi, "getMe")
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({
        id: "u1",
        display_name: "林屿",
        email: "linyu@spotway.app",
        avatar_url: "",
        access_status: "active",
      });
    vi.spyOn(spotwayApi, "getCliAuthRequest").mockResolvedValueOnce({
      status: "pending",
      user_code: "K7M2-P9QX",
      device_name: "MacBook-Pro.local",
      callback_host: "127.0.0.1:54321",
      expires_in_seconds: 582,
    });

    const user = userEvent.setup();
    render(<CliAuthShell reqIdOverride="req_net" onNavigate={vi.fn()} />);

    expect(
      await screen.findByRole("heading", { name: "暂时无法连接服务" }),
    ).toBeInTheDocument();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveClass("sw-pill-notice--persistent");
    expect(alert).toHaveTextContent("网络连接异常");
    expect(screen.queryByRole("button", { name: "关闭提示" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "重新加载" }));
    expect(getMeSpy).toHaveBeenCalledTimes(2);
    expect(
      await screen.findByRole("heading", { name: "授权 SpotWay CLI" }),
    ).toBeInTheDocument();
  });

  it.each([
    {
      name: "expired payload",
      mock: () =>
        vi
          .spyOn(spotwayApi, "getCliAuthRequest")
          .mockResolvedValueOnce({ status: "expired" }),
      wantHeading: "授权链接已过期",
    },
    {
      name: "used payload",
      mock: () =>
        vi
          .spyOn(spotwayApi, "getCliAuthRequest")
          .mockResolvedValueOnce({ status: "used" }),
      wantHeading: "该授权已处理",
    },
    {
      name: "404 not found",
      mock: () =>
        vi
          .spyOn(spotwayApi, "getCliAuthRequest")
          .mockRejectedValueOnce(
            new ApiError(API_ERROR_CODES.NOT_FOUND, "not found", 404),
          ),
      wantHeading: "无效的授权链接",
    },
  ])("maps active request load state: $name", async ({ mock, wantHeading }) => {
    vi.spyOn(spotwayApi, "getMe").mockResolvedValueOnce({
      id: "u1",
      display_name: "林屿",
      email: "linyu@spotway.app",
      avatar_url: "",
      access_status: "active",
    });
    mock();

    render(<CliAuthShell reqIdOverride="req_state" onNavigate={vi.fn()} />);
    expect(
      await screen.findByRole("heading", { name: wantHeading }),
    ).toBeInTheDocument();
  });

  it("handles approve 5xx (dismissible pill), approve 200 redirect, approve 410/409, deny 200, and switch account keeping req", async () => {
    const activeUser = {
      id: "u1",
      display_name: "林屿",
      email: "linyu@spotway.app",
      avatar_url: "",
      access_status: "active" as const,
    };
    const pendingReq = {
      status: "pending" as const,
      user_code: "K7M2-P9QX",
      device_name: "MacBook-Pro.local",
      callback_host: "127.0.0.1:54321",
      expires_in_seconds: 582,
    };

    vi.spyOn(spotwayApi, "getMe").mockResolvedValue(activeUser);
    vi.spyOn(spotwayApi, "getCliAuthRequest").mockResolvedValue(pendingReq);
    vi.spyOn(spotwayApi, "approveCliAuthRequest")
      .mockRejectedValueOnce(
        new ApiError(API_ERROR_CODES.INTERNAL_ERROR, "server error", 500),
      )
      .mockResolvedValueOnce({
        redirect_url: "http://127.0.0.1:54321/callback?code=c1&state=s1",
      });

    const onNavigate = vi.fn();
    const user = userEvent.setup();
    const { unmount } = render(
      <CliAuthShell reqIdOverride="req_ok" onNavigate={onNavigate} />,
    );

    expect(
      await screen.findByRole("heading", { name: "授权 SpotWay CLI" }),
    ).toBeInTheDocument();

    // 500 -> dismissible cli_approve_failed pill
    await user.click(screen.getByRole("button", { name: "确认授权" }));
    const errPill = await screen.findByRole("alert");
    expect(errPill).toHaveTextContent("授权未能提交");
    expect(errPill).toHaveTextContent("服务暂时无响应，请重试");
    await user.click(screen.getByRole("button", { name: "关闭提示" }));
    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });

    // Retry approve -> 200 redirects to loopback callback
    await user.click(screen.getByRole("button", { name: "确认授权" }));
    await waitFor(() => {
      expect(onNavigate).toHaveBeenCalledWith(
        "http://127.0.0.1:54321/callback?code=c1&state=s1",
      );
    });
    unmount();

    // Approve 410 -> expired
    vi.spyOn(spotwayApi, "approveCliAuthRequest").mockRejectedValueOnce(
      new ApiError(API_ERROR_CODES.CLI_AUTH_REQUEST_EXPIRED, "expired", 410),
    );
    const r2 = render(
      <CliAuthShell reqIdOverride="req_exp" onNavigate={vi.fn()} />,
    );
    await screen.findByRole("heading", { name: "授权 SpotWay CLI" });
    await user.click(screen.getByRole("button", { name: "确认授权" }));
    expect(
      await screen.findByRole("heading", { name: "授权链接已过期" }),
    ).toBeInTheDocument();
    r2.unmount();

    // Deny 200 -> CliDeniedView
    vi.spyOn(spotwayApi, "denyCliAuthRequest").mockResolvedValueOnce({
      status: "denied",
    });
    const r3 = render(
      <CliAuthShell reqIdOverride="req_deny" onNavigate={vi.fn()} />,
    );
    await screen.findByRole("heading", { name: "授权 SpotWay CLI" });
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(
      await screen.findByRole("heading", { name: "已取消授权" }),
    ).toBeInTheDocument();
    r3.unmount();

    // Switch account -> logout + stays in LoginView preserving req in OAuth redirect
    const logoutSpy = vi
      .spyOn(spotwayApi, "logout")
      .mockResolvedValueOnce({ logged_out: true });
    const navSwitch = vi.fn();
    render(<CliAuthShell reqIdOverride="req_keep" onNavigate={navSwitch} />);
    await screen.findByRole("heading", { name: "授权 SpotWay CLI" });
    await user.click(screen.getByRole("button", { name: "切换账号" }));
    expect(logoutSpy).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByRole("heading", { name: "登录账号" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "使用 Gitee 登录" }));
    expect(navSwitch.mock.calls[0][0]).toContain(
      `redirect=${encodeURIComponent("/cli-auth?req=req_keep")}`,
    );
  });

  it("recovers submittingProvider and approving states on bfcache pageshow restore", async () => {
    vi.spyOn(spotwayApi, "getMe").mockRejectedValueOnce(
      new ApiError(API_ERROR_CODES.UNAUTHORIZED, "authentication required", 401),
    );
    const user = userEvent.setup();
    const { unmount } = render(
      <CliAuthShell reqIdOverride="req_bf_login" onNavigate={vi.fn()} />,
    );

    await screen.findByRole("heading", { name: "登录账号" });
    await user.click(screen.getByRole("button", { name: "使用 GitHub 登录" }));
    expect(screen.getByRole("button", { name: "使用 Gitee 登录" })).toBeDisabled();

    // Simulate browser Back button restoring page from bfcache (persisted = true)
    const bfEvent = new Event("pageshow");
    Object.defineProperty(bfEvent, "persisted", { value: true });
    act(() => {
      window.dispatchEvent(bfEvent);
    });

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "使用 Gitee 登录" }),
      ).not.toBeDisabled();
    });
    expect(
      screen.getByRole("button", { name: "使用 GitHub 登录" }),
    ).not.toBeDisabled();
    unmount();

    // Also verify bfcache restore after approving refreshes live request state
    vi.spyOn(spotwayApi, "getMe").mockResolvedValueOnce({
      id: "u1",
      display_name: "林屿",
      email: "linyu@spotway.app",
      avatar_url: "",
      access_status: "active",
    });
    const getReqSpy = vi
      .spyOn(spotwayApi, "getCliAuthRequest")
      .mockResolvedValueOnce({
        status: "pending",
        user_code: "K7M2-P9QX",
        device_name: "MacBook-Pro.local",
        callback_host: "127.0.0.1:54321",
        expires_in_seconds: 582,
      })
      .mockResolvedValueOnce({ status: "used" });
    vi.spyOn(spotwayApi, "approveCliAuthRequest").mockResolvedValueOnce({
      redirect_url: "http://127.0.0.1:54321/callback?code=c1&state=s1",
    });

    render(<CliAuthShell reqIdOverride="req_bf_approve" onNavigate={vi.fn()} />);
    await screen.findByRole("heading", { name: "授权 SpotWay CLI" });
    await user.click(screen.getByRole("button", { name: "确认授权" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "取消" })).toBeDisabled();
    });

    const bfApproveEvent = new Event("pageshow");
    Object.defineProperty(bfApproveEvent, "persisted", { value: true });
    act(() => {
      window.dispatchEvent(bfApproveEvent);
    });

    expect(
      await screen.findByRole("heading", { name: "该授权已处理" }),
    ).toBeInTheDocument();
    expect(getReqSpy).toHaveBeenCalledTimes(2);
  });
});
