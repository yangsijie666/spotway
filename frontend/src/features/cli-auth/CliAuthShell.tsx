"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  ApiError,
  type AuthUserDTO,
  type CliAuthRequestDTO,
  type OAuthProvider,
  spotwayApi,
} from "@/lib/api";
import { AuthBootLoading } from "@/features/auth/AuthBootLoading";
import { AuthErrorView } from "@/features/auth/AuthErrorView";
import { AuthSplitShell } from "@/features/auth/AuthSplitShell";
import { LoginView } from "@/features/auth/LoginView";
import { OAuthErrorPill } from "@/features/auth/OAuthErrorPill";
import { WaitlistView } from "@/features/auth/WaitlistView";
import {
  BOOTSTRAP_ERROR_STATES,
  type BootstrapErrorState,
  type OAuthErrorNotice,
  resolveOAuthErrorNotice,
} from "@/features/auth/showcaseData";
import { CliAuthorizeView } from "./CliAuthorizeView";
import { CliDeniedView } from "./CliDeniedView";
import { CliInvalidView, type CliInvalidReason } from "./CliInvalidView";

type CliAuthPhase =
  | "booting"
  | "unauthenticated"
  | "waitlisted"
  | "authorize"
  | "invalid"
  | "denied"
  | "error";

export interface CliAuthShellProps {
  reqIdOverride?: string | null;
  errorParamOverride?: string | null;
  onNavigate?: (url: string) => void;
}

const CLI_APPROVE_FAILED_NOTICE: OAuthErrorNotice = {
  icon: "alert",
  title: "授权未能提交",
  description: "服务暂时无响应，请重试",
};

const defaultNavigate = (url: string) => {
  window.location.assign(url);
};

function stripOAuthErrorQueryParam(): void {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);
  if (!params.has("error")) return;
  params.delete("error");
  const nextSearch = params.toString();
  const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
  window.history.replaceState(window.history.state, "", nextUrl);
}

function classifyBootstrapError(err: unknown): BootstrapErrorState {
  if (err instanceof ApiError) {
    if (err.httpStatus >= 500) {
      return BOOTSTRAP_ERROR_STATES.service;
    }
    return BOOTSTRAP_ERROR_STATES.request;
  }
  return BOOTSTRAP_ERROR_STATES.network;
}

export const CliAuthShell: React.FC<CliAuthShellProps> = ({
  reqIdOverride,
  errorParamOverride,
  onNavigate = defaultNavigate,
}) => {
  const searchParams = useSearchParams();

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const root = document.documentElement;
    const hadDarkInitially = root.classList.contains("dark");
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = (matches: boolean) => {
      if (matches) {
        root.classList.add("dark");
      } else if (!hadDarkInitially) {
        root.classList.remove("dark");
      }
    };
    sync(mq.matches);
    const onChange = (e: MediaQueryListEvent) => sync(e.matches);
    mq.addEventListener?.("change", onChange);
    return () => {
      mq.removeEventListener?.("change", onChange);
      if (!hadDarkInitially) {
        root.classList.remove("dark");
      }
    };
  }, []);

  const rawReq =
    reqIdOverride !== undefined ? reqIdOverride : searchParams.get("req");
  const reqId = (rawReq ?? "").trim();

  const rawErr =
    errorParamOverride !== undefined
      ? errorParamOverride
      : searchParams.get("error");

  const dismissedErrRef = useRef<string | null>(null);
  const [phase, setPhase] = useState<CliAuthPhase>(
    reqId ? "booting" : "invalid",
  );
  const [user, setUser] = useState<AuthUserDTO | null>(null);
  const [cliRequest, setCliRequest] = useState<CliAuthRequestDTO | null>(null);
  const [invalidReason, setInvalidReason] = useState<CliInvalidReason>(
    reqId ? "expired" : "missing",
  );
  const [bootstrapError, setBootstrapError] = useState<BootstrapErrorState>(
    BOOTSTRAP_ERROR_STATES.network,
  );
  const [retrying, setRetrying] = useState(false);
  const [submittingProvider, setSubmittingProvider] =
    useState<OAuthProvider | null>(null);
  const [oauthNotice, setOauthNotice] = useState<OAuthErrorNotice | null>(() =>
    resolveOAuthErrorNotice(rawErr),
  );

  // Sync OAuth error query param after static-export hydration (useSearchParams starts empty on first tick)
  useEffect(() => {
    const resolvedErr =
      errorParamOverride !== undefined
        ? errorParamOverride
        : (rawErr ??
          (typeof window !== "undefined"
            ? new URLSearchParams(window.location.search).get("error")
            : null));
    if (!resolvedErr) {
      dismissedErrRef.current = null;
      return;
    }
    if (dismissedErrRef.current === resolvedErr) {
      return;
    }
    setOauthNotice(resolveOAuthErrorNotice(resolvedErr));
  }, [errorParamOverride, rawErr]);
  const [actionNotice, setActionNotice] = useState<OAuthErrorNotice | null>(
    null,
  );
  const [approving, setApproving] = useState(false);
  const [denying, setDenying] = useState(false);
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const phaseRef = useRef<CliAuthPhase>(phase);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const loadCliRequest = useCallback(async (id: string) => {
    try {
      const data = await spotwayApi.getCliAuthRequest(id);
      if (data.status === "pending") {
        setCliRequest(data);
        setActionNotice(null);
        setPhase("authorize");
        return;
      }
      setInvalidReason(data.status === "used" ? "used" : "expired");
      setPhase("invalid");
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.isUnauthorized()) {
          setUser(null);
          setPhase("unauthenticated");
          return;
        }
        if (err.isInviteRequired()) {
          setPhase("waitlisted");
          return;
        }
        if (err.isNotFound()) {
          setInvalidReason("missing");
          setPhase("invalid");
          return;
        }
        if (err.isCliAuthExpired()) {
          setInvalidReason("expired");
          setPhase("invalid");
          return;
        }
        if (err.isCliAuthAlreadyHandled()) {
          setInvalidReason("used");
          setPhase("invalid");
          return;
        }
      }
      setBootstrapError(classifyBootstrapError(err));
      setPhase("error");
    }
  }, []);

  const bootstrap = useCallback(
    async (isRetry = false) => {
      if (!reqId) {
        setInvalidReason("missing");
        setPhase("invalid");
        return;
      }
      if (isRetry) {
        setRetrying(true);
      } else {
        setPhase("booting");
      }
      try {
        const me = await spotwayApi.getMe();
        setUser(me);
        if (me.access_status === "waitlisted") {
          setPhase("waitlisted");
          return;
        }
        await loadCliRequest(reqId);
      } catch (err) {
        if (err instanceof ApiError && err.isUnauthorized()) {
          setUser(null);
          setPhase("unauthenticated");
          return;
        }
        setBootstrapError(classifyBootstrapError(err));
        setPhase("error");
      } finally {
        if (isRetry) {
          setRetrying(false);
        }
      }
    },
    [loadCliRequest, reqId],
  );

  useEffect(() => {
    void bootstrap(false);
  }, [bootstrap]);

  // Recover transient button/loading states when restored from browser bfcache (Back from OAuth or local callback)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handlePageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setSubmittingProvider(null);
      setApproving(false);
      setDenying(false);
      setSwitchingAccount(false);
      if (phaseRef.current === "authorize" && reqId) {
        void loadCliRequest(reqId);
      }
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => {
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, [loadCliRequest, reqId]);

  const goHome = useCallback(() => {
    onNavigate("/");
  }, [onNavigate]);

  const handleOAuthLogin = useCallback(
    (provider: OAuthProvider) => {
      setSubmittingProvider(provider);
      setOauthNotice(null);
      stripOAuthErrorQueryParam();
      const redirectPath = `/cli-auth?req=${encodeURIComponent(reqId)}`;
      onNavigate(spotwayApi.getOAuthLoginUrl(provider, redirectPath));
    },
    [onNavigate, reqId],
  );

  const handleDismissOAuthNotice = useCallback(() => {
    const currentErr =
      errorParamOverride !== undefined
        ? errorParamOverride
        : (rawErr ??
          (typeof window !== "undefined"
            ? new URLSearchParams(window.location.search).get("error")
            : null));
    if (currentErr) {
      dismissedErrRef.current = currentErr;
    }
    setOauthNotice(null);
    stripOAuthErrorQueryParam();
  }, [errorParamOverride, rawErr]);

  const handleRedeemInvite = useCallback(
    async (
      normalizedCode: string,
    ): Promise<{ ok: true } | { ok: false; message: string }> => {
      try {
        await spotwayApi.redeemInviteCode(normalizedCode);
        setUser((prev) =>
          prev ? { ...prev, access_status: "active" } : prev,
        );
        await loadCliRequest(reqId);
        return { ok: true };
      } catch (err) {
        if (err instanceof ApiError) {
          if (err.isInviteCodeInvalid()) {
            return { ok: false, message: "邀请码无效，请检查后重试" };
          }
          if (err.isInviteCodeUnavailable()) {
            return { ok: false, message: "该邀请码已过期或已被使用" };
          }
          if (err.isRateLimited()) {
            return { ok: false, message: "操作过于频繁，请稍后再试" };
          }
        }
        return { ok: false, message: "验证失败，请稍后重试" };
      }
    },
    [loadCliRequest, reqId],
  );

  const handleSwitchAccount = useCallback(async () => {
    setSwitchingAccount(true);
    setActionNotice(null);
    try {
      await spotwayApi.logout();
    } catch {
      // Proceed to login even if cookie already cleared or backend unreachable
    } finally {
      setSwitchingAccount(false);
      setUser(null);
      setCliRequest(null);
      setSubmittingProvider(null);
      setPhase("unauthenticated");
    }
  }, []);

  const handleApprove = useCallback(async () => {
    if (!reqId || approving || denying) return;
    setActionNotice(null);
    setApproving(true);
    try {
      const res = await spotwayApi.approveCliAuthRequest(reqId);
      onNavigate(res.redirect_url);
    } catch (err) {
      setApproving(false);
      if (err instanceof ApiError) {
        if (err.isCliAuthExpired()) {
          setInvalidReason("expired");
          setPhase("invalid");
          return;
        }
        if (err.isCliAuthAlreadyHandled()) {
          setInvalidReason("used");
          setPhase("invalid");
          return;
        }
        if (err.isNotFound()) {
          setInvalidReason("missing");
          setPhase("invalid");
          return;
        }
        if (err.isUnauthorized()) {
          setUser(null);
          setPhase("unauthenticated");
          return;
        }
      }
      setActionNotice(CLI_APPROVE_FAILED_NOTICE);
    }
  }, [approving, denying, onNavigate, reqId]);

  const handleDeny = useCallback(async () => {
    if (!reqId || approving || denying) return;
    setActionNotice(null);
    setDenying(true);
    try {
      await spotwayApi.denyCliAuthRequest(reqId);
      setPhase("denied");
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.isCliAuthAlreadyHandled()) {
          setInvalidReason("used");
          setPhase("invalid");
          return;
        }
        if (err.isNotFound()) {
          setInvalidReason("missing");
          setPhase("invalid");
          return;
        }
        if (err.isUnauthorized()) {
          setUser(null);
          setPhase("unauthenticated");
          return;
        }
      }
      setActionNotice(CLI_APPROVE_FAILED_NOTICE);
    } finally {
      setDenying(false);
    }
  }, [approving, denying, reqId]);

  const handleCountdownExpired = useCallback(() => {
    setActionNotice(null);
    setInvalidReason("expired");
    setPhase("invalid");
  }, []);

  if (phase === "booting") {
    return <AuthBootLoading />;
  }

  if (phase === "error") {
    return (
      <AuthSplitShell
        viewKey="error"
        stageNotice={
          <OAuthErrorPill
            notice={retrying ? null : bootstrapError.notice}
            dismissible={false}
          />
        }
      >
        <AuthErrorView
          kind={bootstrapError.kind}
          subtitle={bootstrapError.subtitle}
          retrying={retrying}
          onRetry={() => void bootstrap(true)}
        />
      </AuthSplitShell>
    );
  }

  if (phase === "unauthenticated") {
    return (
      <AuthSplitShell
        viewKey="login"
        stageNotice={
          <OAuthErrorPill
            notice={oauthNotice}
            onDismiss={handleDismissOAuthNotice}
          />
        }
      >
        <LoginView
          submittingProvider={submittingProvider}
          onGitHubLogin={() => handleOAuthLogin("github")}
          onGiteeLogin={() => handleOAuthLogin("gitee")}
        />
      </AuthSplitShell>
    );
  }

  if (phase === "waitlisted" && user) {
    return (
      <AuthSplitShell viewKey="waitlisted">
        <WaitlistView
          user={{
            displayName: user.display_name,
            email: user.email,
            avatarUrl: user.avatar_url || null,
          }}
          signingOut={switchingAccount}
          onRedeem={handleRedeemInvite}
          onSignOut={() => void handleSwitchAccount()}
        />
      </AuthSplitShell>
    );
  }

  if (phase === "authorize" && user && cliRequest) {
    return (
      <AuthSplitShell
        viewKey="authorize"
        stageNotice={
          <OAuthErrorPill
            notice={actionNotice}
            onDismiss={() => setActionNotice(null)}
          />
        }
      >
        <CliAuthorizeView
          user={{
            displayName: user.display_name,
            email: user.email,
            avatarUrl: user.avatar_url || null,
          }}
          userCode={cliRequest.user_code ?? ""}
          deviceName={cliRequest.device_name ?? ""}
          callbackHost={cliRequest.callback_host ?? ""}
          expiresInSeconds={cliRequest.expires_in_seconds ?? 0}
          approving={approving}
          denying={denying}
          switchingAccount={switchingAccount}
          onApprove={() => void handleApprove()}
          onDeny={() => void handleDeny()}
          onSwitchAccount={() => void handleSwitchAccount()}
          onExpired={handleCountdownExpired}
        />
      </AuthSplitShell>
    );
  }

  if (phase === "denied") {
    return (
      <AuthSplitShell viewKey="denied">
        <CliDeniedView onGoHome={goHome} />
      </AuthSplitShell>
    );
  }

  return (
    <AuthSplitShell viewKey={`invalid-${invalidReason}`}>
      <CliInvalidView reason={invalidReason} onGoHome={goHome} />
    </AuthSplitShell>
  );
};
