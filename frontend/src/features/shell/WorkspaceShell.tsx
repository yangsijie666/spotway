"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { TooltipProvider } from "@/components/motion/tooltip";
import type {
  CurrencyCode,
  Day,
  FocusBeaconRequest,
  GuideCategory,
  GuideItem,
  GuideLayout,
  StoreData,
  TopView,
} from "@/domain/types";
import {
  computeTripBudgetAnalytics,
  getItemDisplayMediaEntries,
  getItemDisplayMediaIds,
  getNormalizedOpenSlots,
  getStaySpanInfo,
  getTransportSpanInfo,
  isItemActiveOnDay,
  normalizeClosedDays,
  normalizeRating,
  resolveTransportDurationMin,
  runWithViewTransition,
  setFxRatesToCny,
  supportsBackupLocations,
  supportsMultiDayRange,
  supportsRating,
  syncOpenHoursFields,
  syncStayBudgetForNights,
  uid,
} from "@/domain/helpers";
import { resolveTimezoneFromCoords } from "@/lib/timezone";
import {
  API_ERROR_CODES,
  ApiError,
  confirmedToApiLoc,
  domainBackupsToApi,
  generateUUIDv7,
  spotwayApi,
  type AuthUserDTO,
  type OAuthProvider,
  type PatchItemPayload,
  type TripItemDTO,
  type UpdateTripPayload,
} from "@/lib/api";
import {
  apiDayToDomain,
  apiItemToGuideItem,
  apiTripToDomain,
  applyAffectedItems,
  budgetToApiSpend,
  diffGuideItemToPatchPayload,
  guideItemToCreatePayload,
  tripAggregateToStore,
} from "@/lib/tripAdapters";
import { ItemMutationQueue } from "@/lib/itemMutationQueue";
import {
  AppTopBar,
  MobileKpiSummaryBar,
  type WorkspaceUser,
} from "./AppTopBar";
import { AuthSplitShell } from "../auth/AuthSplitShell";
import { AuthBootLoading } from "../auth/AuthBootLoading";
import { AuthErrorView } from "../auth/AuthErrorView";
import { LoginView } from "../auth/LoginView";
import { OAuthErrorPill } from "../auth/OAuthErrorPill";
import { WaitlistView } from "../auth/WaitlistView";
import {
  BOOTSTRAP_ERROR_STATES,
  resolveOAuthErrorNotice,
  type BootstrapErrorState,
} from "../auth/showcaseData";
import { TripEditModal } from "./TripEditModal";
import { ConfirmDialog, type ConfirmRequest } from "./ConfirmDialog";
import { UndoToastBar, type ToastMessage } from "./UndoToastBar";
import { GuidePage } from "../guide/GuidePage";
import { ShoppingDrawer } from "../guide/ShoppingDrawer";
import {
  PhotoLightboxModal,
  type LightboxState,
  type ViewerMode,
} from "../guide/PhotoLightboxModal";
import { SchedulePage } from "../schedule/SchedulePage";
import {
  MapPickerModal,
  type MapPickerRequest,
} from "../schedule/MapPickerModal";
import {
  LocationPreviewModal,
  type LocationPreviewState,
} from "@/components/LocationPreviewModal";

type AuthState =
  | "loading"
  | "authenticated"
  | "waitlisted"
  | "unauthenticated"
  | "error";

interface UndoAction {
  execute: () => Promise<void>;
}

export interface WorkspaceShellProps {
  initialView?: TopView;
  onNavigate?: (url: string) => void;
}

function formatBootstrapError(err: unknown): BootstrapErrorState {
  if (err instanceof ApiError) {
    if (err.code === API_ERROR_CODES.INTERNAL_ERROR || err.httpStatus >= 500) {
      return BOOTSTRAP_ERROR_STATES.service;
    }
    return BOOTSTRAP_ERROR_STATES.request;
  }
  return BOOTSTRAP_ERROR_STATES.network;
}

function stripOAuthErrorQueryParam(): void {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);
  if (!params.has("error")) return;
  params.delete("error");
  const nextSearch = params.toString();
  const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
  window.history.replaceState(window.history.state, "", nextUrl);
}

function authUserToWorkspaceUser(dto: AuthUserDTO): WorkspaceUser {
  const displayName =
    dto.display_name?.trim() || dto.email.split("@")[0]?.trim() || "SpotWay 用户";
  const initial = Array.from(displayName)[0]?.toUpperCase() || "S";
  return {
    name: displayName,
    email: dto.email,
    avatarInitial: initial,
    avatar: dto.avatar_url?.trim() || null,
  };
}

function resolveStayCheckoutForTarget(
  item: GuideItem,
  targetDayId: string,
  daysList: ReadonlyArray<Day>,
): string | null | undefined {
  if (item.category !== "stay") return undefined;
  const targetIdx = daysList.findIndex((d) => d.id === targetDayId);
  if (targetIdx < 0) return null;
  const prevSpan = getStaySpanInfo(item, daysList);
  const keepNights = prevSpan && prevSpan.nights > 0 ? prevSpan.nights : 1;
  const nextOutIdx = Math.min(daysList.length - 1, targetIdx + keepNights);
  return daysList[nextOutIdx]?.id ?? targetDayId;
}

function resolveTransportEndDayForTarget(
  item: GuideItem,
  targetDayId: string,
  daysList: ReadonlyArray<Day>,
): string | null | undefined {
  if (item.category !== "transport") return undefined;
  const targetIdx = daysList.findIndex((d) => d.id === targetDayId);
  if (targetIdx < 0) return null;
  const prevSpan = getTransportSpanInfo(item, daysList);
  if (!prevSpan || prevSpan.dayDiff <= 0) return null;
  const nextArrIdx = Math.min(daysList.length - 1, targetIdx + prevSpan.dayDiff);
  return nextArrIdx > targetIdx ? (daysList[nextArrIdx]?.id ?? null) : null;
}

const WorkspaceShellInner: React.FC<WorkspaceShellProps> = ({
  initialView = "schedule",
  onNavigate,
}) => {
  const [authState, setAuthState] = useState<AuthState>("loading");
  const [loadError, setLoadError] = useState<BootstrapErrorState | null>(null);
  const [oauthErrorKey, setOauthErrorKey] = useState<string | null>(null);
  const [submittingProvider, setSubmittingProvider] =
    useState<OAuthProvider | null>(null);
  const [retryingAuth, setRetryingAuth] = useState(false);
  const [signingOutWaitlist, setSigningOutWaitlist] = useState(false);
  const [currentUser, setCurrentUser] = useState<WorkspaceUser | null>(null);

  const [store, setStore] = useState<StoreData | null>(null);
  const [mediaMap, setMediaMap] = useState<Record<string, string>>({});

  const [activeView, setActiveView] = useState<TopView>(initialView);
  const [guideLayout, setGuideLayout] = useState<GuideLayout>("table");
  const [activeDayId, setActiveDayId] = useState<string>("");
  const [displayCurrency, setDisplayCurrency] = useState<CurrencyCode>("JPY");
  const [highlightedItemId, setHighlightedItemId] = useState<string | null>(null);
  const [focusBeacon, setFocusBeacon] = useState<FocusBeaconRequest | null>(null);

  const [tripModalOpen, setTripModalOpen] = useState(false);
  const [tripModalFocus, setTripModalFocus] = useState<"title" | "budgetCap">("title");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerDefaultDayId, setDrawerDefaultDayId] = useState<string | null>(null);
  const [drawerDefaultCategory, setDrawerDefaultCategory] =
    useState<GuideCategory>("shopping");
  const [editingItem, setEditingItem] = useState<GuideItem | null>(null);
  const [drawerSyncSeq, setDrawerSyncSeq] = useState(0);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);
  const [mapRequest, setMapRequest] = useState<MapPickerRequest | null>(null);
  const [previewLocation, setPreviewLocation] =
    useState<LocationPreviewState | null>(null);
  const [confirmReq, setConfirmReq] = useState<ConfirmRequest | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const storeRef = useRef<StoreData | null>(null);
  const activeDayIdRef = useRef<string>(activeDayId);
  activeDayIdRef.current = activeDayId;
  const editingItemRef = useRef<GuideItem | null>(editingItem);
  editingItemRef.current = editingItem;
  const undoStackRef = useRef<UndoAction[]>([]);
  const lastEnqueuedItemRef = useRef<Map<string, GuideItem>>(new Map());
  const mutationQueueRef = useRef<ItemMutationQueue<TripItemDTO>>(
    new ItemMutationQueue<TripItemDTO>((itemId, payload) =>
      spotwayApi.patchItem(itemId, payload),
    ),
  );

  useEffect(() => {
    storeRef.current = store;
  }, [store]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const errKey = params.get("error")?.trim();
    if (errKey) {
      setOauthErrorKey(errKey);
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setSubmittingProvider(null);
      }
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => {
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, []);

  const oauthNotice = useMemo(
    () => resolveOAuthErrorNotice(oauthErrorKey),
    [oauthErrorKey],
  );

  const handleDismissOAuthError = useCallback(() => {
    setOauthErrorKey(null);
    stripOAuthErrorQueryParam();
  }, []);

  const pushToast = useCallback((msg: Omit<ToastMessage, "id">) => {
    const id = uid("toast");
    setToasts((prev) => {
      const cleaned = msg.canUndo
        ? prev.map((f) => ({ ...f, canUndo: false }))
        : prev;
      return [{ ...msg, id }, ...cleaned.slice(0, 2)];
    });
  }, []);

  const handleDismissToast = useCallback((id: string | number) => {
    setToasts((prev) => prev.filter((t) => t.id !== String(id)));
  }, []);

  const resetClientSessionState = useCallback(() => {
    lastEnqueuedItemRef.current.clear();
    mutationQueueRef.current.reset();
    undoStackRef.current = [];
    storeRef.current = null;
    editingItemRef.current = null;
    setDrawerOpen(false);
    setEditingItem(null);
    setTripModalOpen(false);
    setMapRequest(null);
    setPreviewLocation(null);
    setLightbox(null);
    setCurrentUser(null);
    setStore(null);
    setMediaMap({});
  }, []);

  const hydrateWorkspace = useCallback(async () => {
    setLoadError(null);
    const [tripAgg, fxRes] = await Promise.all([
      spotwayApi.getTrip(),
      spotwayApi.getFxRates().catch(() => null),
    ]);
    if (fxRes?.rates_to_cny) {
      setFxRatesToCny(fxRes.rates_to_cny);
    }
    const { store: loaded, mediaMap: media } = tripAggregateToStore(tripAgg);
    mutationQueueRef.current.reset();
    lastEnqueuedItemRef.current.clear();
    for (const item of loaded.guideItems) {
      lastEnqueuedItemRef.current.set(item.id, item);
      if (item.version != null) {
        mutationQueueRef.current.syncVersion(item.id, item.version);
      }
    }
    storeRef.current = loaded;
    setStore(loaded);
    setMediaMap(media);
    setDisplayCurrency((prev) =>
      loaded.trip.defaultCurrency ? loaded.trip.defaultCurrency : prev,
    );
    setActiveDayId((prev) =>
      loaded.days.some((d) => d.id === prev) ? prev : (loaded.days[0]?.id ?? ""),
    );
    const currentEditing = editingItemRef.current;
    if (currentEditing) {
      const refreshed = loaded.guideItems.find((g) => g.id === currentEditing.id);
      if (refreshed) {
        editingItemRef.current = refreshed;
        setEditingItem(refreshed);
      } else {
        editingItemRef.current = null;
        setEditingItem(null);
        setDrawerOpen(false);
      }
    }
    setDrawerSyncSeq((s) => s + 1);
  }, []);

  const bootstrap = useCallback(
    async (isRetry = false) => {
      if (isRetry) {
        setRetryingAuth(true);
      } else {
        setAuthState("loading");
      }
      setLoadError(null);
      try {
        const me = await spotwayApi.getMe();
        setCurrentUser(authUserToWorkspaceUser(me));
        if (me.access_status !== "active") {
          setAuthState("waitlisted");
          return;
        }
        await hydrateWorkspace();
        setAuthState("authenticated");
      } catch (err) {
        if (err instanceof ApiError && err.isUnauthorized()) {
          resetClientSessionState();
          setAuthState("unauthenticated");
          return;
        }
        if (err instanceof ApiError && err.isInviteRequired()) {
          setAuthState("waitlisted");
          return;
        }
        setLoadError(formatBootstrapError(err));
        setAuthState("error");
      } finally {
        if (isRetry) {
          setRetryingAuth(false);
        }
      }
    },
    [hydrateWorkspace, resetClientSessionState],
  );

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  const handleOAuthLogin = useCallback(
    (provider: OAuthProvider) => {
      handleDismissOAuthError();
      setSubmittingProvider(provider);
      const loginUrl = spotwayApi.getOAuthLoginUrl(provider, "/");
      if (onNavigate) {
        onNavigate(loginUrl);
        return;
      }
      if (typeof window !== "undefined") {
        window.location.assign(loginUrl);
      }
    },
    [handleDismissOAuthError, onNavigate],
  );

  const handleGitHubLogin = useCallback(
    () => handleOAuthLogin("github"),
    [handleOAuthLogin],
  );

  const handleGiteeLogin = useCallback(
    () => handleOAuthLogin("gitee"),
    [handleOAuthLogin],
  );

  const handleRedeemInviteCode = useCallback(
    async (
      normalizedCode: string,
    ): Promise<{ ok: true } | { ok: false; message: string }> => {
      try {
        await spotwayApi.redeemInviteCode(normalizedCode);
      } catch (err) {
        if (err instanceof ApiError) {
          if (err.isUnauthorized()) {
            resetClientSessionState();
            setSubmittingProvider(null);
            setAuthState("unauthenticated");
            pushToast({ title: "登录状态已失效，请重新登录", tone: "error" });
            return { ok: false, message: "登录状态已失效，请重新登录" };
          }
          if (err.isInviteCodeInvalid()) {
            return { ok: false, message: "邀请码无效，请核对后重试" };
          }
          if (err.isInviteCodeUnavailable()) {
            return { ok: false, message: "该邀请码已过期或已用完" };
          }
          if (err.isRateLimited()) {
            return { ok: false, message: "尝试过于频繁，请稍后再试" };
          }
          return { ok: false, message: "服务暂时不可用，请稍后重试" };
        }
        return { ok: false, message: "网络连接异常，请稍后重试" };
      }

      void (async () => {
        try {
          await Promise.all([
            hydrateWorkspace(),
            new Promise((resolve) => window.setTimeout(resolve, 420)),
          ]);
          setAuthState("authenticated");
          pushToast({
            title: "邀请码验证通过，欢迎使用标点旅行",
            tone: "success",
          });
        } catch (err) {
          if (err instanceof ApiError && err.isUnauthorized()) {
            resetClientSessionState();
            setSubmittingProvider(null);
            setAuthState("unauthenticated");
            pushToast({ title: "登录状态已失效，请重新登录", tone: "error" });
            return;
          }
          setLoadError(formatBootstrapError(err));
          setAuthState("error");
        }
      })();
      return { ok: true };
    },
    [hydrateWorkspace, pushToast, resetClientSessionState],
  );

  const handleWaitlistSignOut = useCallback(() => {
    void (async () => {
      setSigningOutWaitlist(true);
      try {
        await spotwayApi.logout();
      } catch {
        // Complete local sign-out even if the session was already cleared server-side
      } finally {
        resetClientSessionState();
        setSubmittingProvider(null);
        setSigningOutWaitlist(false);
        setAuthState("unauthenticated");
        pushToast({ title: "已退出登录", tone: "normal" });
      }
    })();
  }, [pushToast, resetClientSessionState]);

  const handleApiError = useCallback(
    (err: unknown, fallbackTitle = "操作失败") => {
      if (err instanceof ApiError) {
        if (err.isUnauthorized()) {
          resetClientSessionState();
          setSubmittingProvider(null);
          setAuthState("unauthenticated");
          pushToast({ title: "登录状态已失效，请重新登录", tone: "error" });
          return;
        }
        if (err.isInviteRequired()) {
          setAuthState("waitlisted");
          return;
        }
        if (err.isVersionConflict()) {
          pushToast({
            title: "内容已被其他设备更新",
            description: "请刷新获取最新行程数据后再修改",
            tone: "error",
            actionLabel: "刷新",
            onAction: () => {
              void hydrateWorkspace().then(() => {
                pushToast({ title: "已同步最新行程", tone: "success" });
              });
            },
          });
          return;
        }
        pushToast({
          title: fallbackTitle,
          description: err.message,
          tone: "error",
        });
        return;
      }
      pushToast({
        title: fallbackTitle,
        description: err instanceof Error ? err.message : "请检查网络后重试",
        tone: "error",
      });
    },
    [hydrateWorkspace, pushToast, resetClientSessionState],
  );

  const syncAffectedIntoStore = useCallback(
    (
      affected: Parameters<typeof applyAffectedItems>[1],
      extra?: { trip?: StoreData["trip"]; days?: StoreData["days"] },
    ) => {
      for (const aff of affected) {
        mutationQueueRef.current.syncVersion(aff.id, aff.version);
      }
      const affectedIds = new Set(affected.map((a) => a.id));
      let updatedEditingItem: GuideItem | null = null;
      const prevSync = storeRef.current;
      if (prevSync) {
        const nextItems = applyAffectedItems(prevSync.guideItems, affected);
        for (const it of nextItems) {
          if (affectedIds.has(it.id)) {
            lastEnqueuedItemRef.current.set(it.id, it);
            if (editingItemRef.current?.id === it.id) {
              updatedEditingItem = it;
            }
          }
        }
        storeRef.current = {
          ...prevSync,
          ...(extra?.trip ? { trip: extra.trip } : {}),
          ...(extra?.days ? { days: extra.days } : {}),
          guideItems: nextItems,
        };
      }
      setStore((prev) => {
        if (!prev) return prev;
        const nextItems = applyAffectedItems(prev.guideItems, affected);
        for (const it of nextItems) {
          if (affectedIds.has(it.id)) {
            lastEnqueuedItemRef.current.set(it.id, it);
          }
        }
        const next: StoreData = {
          ...prev,
          ...(extra?.trip ? { trip: extra.trip } : {}),
          ...(extra?.days ? { days: extra.days } : {}),
          guideItems: nextItems,
        };
        storeRef.current = next;
        return next;
      });
      if (updatedEditingItem) {
        editingItemRef.current = updatedEditingItem;
        setEditingItem(updatedEditingItem);
        setDrawerSyncSeq((s) => s + 1);
      }
    },
    [],
  );

  const applyServerItem = useCallback((dto: TripItemDTO) => {
    const mapped = apiItemToGuideItem(dto);
    mutationQueueRef.current.syncVersion(mapped.id, dto.version);
    lastEnqueuedItemRef.current.set(mapped.id, mapped);
    const prevSync = storeRef.current;
    if (prevSync) {
      const exists = prevSync.guideItems.some((g) => g.id === mapped.id);
      const nextItems = exists
        ? prevSync.guideItems.map((g) => (g.id === mapped.id ? mapped : g))
        : [mapped, ...prevSync.guideItems];
      storeRef.current = { ...prevSync, guideItems: nextItems };
    }
    setStore((prev) => {
      if (!prev) return prev;
      const exists = prev.guideItems.some((g) => g.id === mapped.id);
      const nextItems = exists
        ? prev.guideItems.map((g) => (g.id === mapped.id ? mapped : g))
        : [mapped, ...prev.guideItems];
      const next = { ...prev, guideItems: nextItems };
      storeRef.current = next;
      return next;
    });
    setEditingItem((prev) => {
      if (prev && prev.id === mapped.id) {
        editingItemRef.current = mapped;
        return mapped;
      }
      return prev;
    });
    return mapped;
  }, []);

  const pushUndo = useCallback((action: UndoAction) => {
    undoStackRef.current = [...undoStackRef.current.slice(-9), action];
  }, []);

  const handleUndo = useCallback(
    async (toastId?: string) => {
      if (toastId) {
        setToasts((prev) =>
          prev
            .filter((t) => t.id !== toastId)
            .map((t) => ({ ...t, canUndo: false })),
        );
      } else {
        setToasts((prev) => prev.map((t) => ({ ...t, canUndo: false })));
      }
      const stack = undoStackRef.current;
      if (stack.length === 0) return;
      const action = stack[stack.length - 1];
      undoStackRef.current = stack.slice(0, -1);

      try {
        await action.execute();
        pushToast({ title: "已撤销", tone: "normal" });
      } catch (err) {
        handleApiError(err, "撤销失败");
      }
    },
    [handleApiError, pushToast],
  );

  // Global Cmd/Ctrl+Z undo shortcut when no input or modal is active
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      if (e.key.toLowerCase() !== "z") return;
      if (
        drawerOpen ||
        tripModalOpen ||
        Boolean(mapRequest) ||
        Boolean(confirmReq) ||
        Boolean(lightbox)
      ) {
        return;
      }
      const target = e.target as Element | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (undoStackRef.current.length === 0) return;
      e.preventDefault();
      void handleUndo();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen, tripModalOpen, mapRequest, confirmReq, lightbox, handleUndo]);

  const scheduledItems = useMemo(
    () => (store ? store.guideItems.filter((i) => Boolean(i.dayId)) : []),
    [store],
  );

  const defaultBiasCoords = useMemo(() => {
    const found = store?.guideItems.find((i) => i.mainLocation?.mode === "coords");
    if (found?.mainLocation?.mode === "coords") {
      return { lat: found.mainLocation.lat, lng: found.mainLocation.lng };
    }
    return { lat: 35.008, lng: 135.762 };
  }, [store]);

  const tripBudgetAnalytics = useMemo(() => {
    if (!store) return null;
    return computeTripBudgetAnalytics(
      store.guideItems,
      store.trip.defaultCurrency,
      store.trip.budgetCap ?? null,
      displayCurrency,
    );
  }, [store, displayCurrency]);

  const handleRequestSignOut = useCallback(() => {
    setConfirmReq({
      title: "退出登录？",
      message: "当前行程已保存，退出后需重新登录访问",
      confirmLabel: "退出登录",
      isDanger: true,
      onConfirm: () => {
        void (async () => {
          try {
            await spotwayApi.logout();
          } catch {
            // Even if session was already cleared server-side, complete local sign-out
          }
          resetClientSessionState();
          setSubmittingProvider(null);
          setAuthState("unauthenticated");
          pushToast({ title: "已退出登录", tone: "normal" });
        })();
      },
    });
  }, [pushToast, resetClientSessionState]);

  const handlePreviewLocation = useCallback(
    (item: GuideItem, initialFocusId?: string) => {
      const mainLoc =
        item.mainLocation?.mode === "coords"
          ? {
              name: item.mainLocation.name,
              address: item.mainLocation.address,
              lat: item.mainLocation.lat,
              lng: item.mainLocation.lng,
              provider: item.mainLocation.provider,
              placeId: item.mainLocation.placeId,
            }
          : null;
      const extraBackups =
        item.category === "transport" && item.destinationLocation?.mode === "coords"
          ? [
              {
                id: "dest",
                name: item.destinationLocation.name,
                address: item.destinationLocation.address,
                lat: item.destinationLocation.lat,
                lng: item.destinationLocation.lng,
                provider: item.destinationLocation.provider,
                placeId: item.destinationLocation.placeId,
              },
            ]
          : supportsBackupLocations(item.category)
            ? item.backupLocations
            : [];
      if (!mainLoc && extraBackups.length === 0) return;
      setPreviewLocation({
        itemTitle: item.name,
        mode: item.category === "transport" ? "transport" : "place",
        mainLocation: mainLoc,
        backupLocations: extraBackups,
        initialFocusId,
      });
    },
    [],
  );

  const handleOpenLightbox = useCallback(
    (item: GuideItem, startIdx = 0, mode: ViewerMode = "single") => {
      const entries = getItemDisplayMediaEntries(item, mediaMap);
      if (!entries.length) return;
      const safeIdx = Math.max(0, Math.min(startIdx, entries.length - 1));
      setLightbox({
        title: item.name,
        urls: entries.map((e) => e.url),
        mediaIds: entries.map((e) => e.id),
        captions: entries.map((e) => e.caption),
        coverFlags: entries.map((e) => e.isCover),
        index: safeIdx,
        initialMode: mode === "grid" && entries.length > 1 ? "grid" : "single",
      });
    },
    [mediaMap],
  );

  const handleOpenCustomLightbox = useCallback((state: LightboxState) => {
    if (!state.urls.length) return;
    setLightbox(state);
  }, []);

  const handleChangeView = useCallback(
    (nextView: TopView) => {
      if (nextView === activeView) return;
      runWithViewTransition(
        () => {
          setActiveView(nextView);
        },
        "workspace",
        flushSync,
      );
    },
    [activeView],
  );

  const handleChangeGuideLayout = useCallback(
    (nextLayout: GuideLayout) => {
      if (nextLayout === guideLayout) return;
      runWithViewTransition(
        () => {
          setGuideLayout(nextLayout);
        },
        "catalog",
        flushSync,
      );
    },
    [guideLayout],
  );

  const handleJumpToScheduleDay = useCallback((dayId: string, itemId: string) => {
    runWithViewTransition(
      () => {
        setActiveDayId(dayId);
        setHighlightedItemId(itemId);
        setActiveView("schedule");
        setFocusBeacon((prev) => ({
          dayId,
          itemId,
          seq: (prev?.seq ?? 0) + 1,
        }));
      },
      "workspace",
      flushSync,
    );
  }, []);

  const handleSaveTripSettings = useCallback(
    async (patch: {
      title: string;
      defaultCurrency: CurrencyCode;
      startDate: string;
      budgetCap: number | null;
      totalDays: number;
    }) => {
      const current = storeRef.current;
      if (!current) return;
      const currencyChanged = patch.defaultCurrency !== current.trip.defaultCurrency;
      const payload: UpdateTripPayload = {
        version: current.trip.version ?? 1,
        title: patch.title,
        budget_currency: patch.defaultCurrency,
        budget_amount: patch.budgetCap,
        start_date: patch.startDate.trim() ? patch.startDate.trim() : null,
        days_count: patch.totalDays,
      };
      try {
        const res = await spotwayApi.updateTrip(payload);
        const nextDays = [...res.days]
          .sort((a, b) => a.day_number - b.day_number)
          .map(apiDayToDomain);
        const nextTrip = apiTripToDomain(res.trip);
        syncAffectedIntoStore(res.affected_items, { trip: nextTrip, days: nextDays });
        if (!nextDays.some((d) => d.id === activeDayIdRef.current)) {
          const fallbackDay = nextDays[nextDays.length - 1]?.id ?? nextDays[0]?.id ?? "";
          setActiveDayId(fallbackDay);
        }
        if (currencyChanged) {
          setDisplayCurrency(patch.defaultCurrency);
        }
        pushToast({ title: "已保存旅行设置", tone: "success" });
      } catch (err) {
        handleApiError(err, "保存旅行设置失败");
      }
    },
    [handleApiError, pushToast, syncAffectedIntoStore],
  );

  const handleScheduleItemToDay = useCallback(
    async (item: GuideItem, targetDayId: string) => {
      const current = storeRef.current;
      if (!current || item.dayId === targetDayId) return;
      const latestSource =
        storeRef.current?.guideItems.find((g) => g.id === item.id) ?? item;
      const dIdx = current.days.findIndex((d) => d.id === targetDayId);
      const dayTitle = dIdx >= 0 ? `Day ${dIdx + 1}` : "计划";
      const isCrossDayMove = Boolean(latestSource.dayId && latestSource.dayId !== targetDayId);
      const needsMoreInfo =
        latestSource.mainLocation?.mode !== "coords" ||
        (latestSource.category !== "stay" && !latestSource.arrivalTime);
      const shouldOfferJump =
        activeView === "guide" || targetDayId !== activeDayIdRef.current;

      const prevDayId = latestSource.dayId ?? null;
      const prevCheckoutDayId = latestSource.checkoutDayId ?? null;
      const prevBudget = latestSource.budget;
      const prevDurationMin = latestSource.suggestedDurationMin ?? null;

      const nextCheckout = resolveStayCheckoutForTarget(
        latestSource,
        targetDayId,
        current.days,
      );
      const nextNights =
        latestSource.category === "stay"
          ? getStaySpanInfo(
              {
                category: "stay",
                dayId: targetDayId,
                checkoutDayId: nextCheckout ?? null,
              },
              current.days,
            )?.nights ?? 0
          : 0;
      const nextBudget =
        latestSource.category === "stay"
          ? syncStayBudgetForNights(latestSource.budget, nextNights)
          : latestSource.budget;

      const nextTransportEnd = resolveTransportEndDayForTarget(
        latestSource,
        targetDayId,
        current.days,
      );
      const nextTransportDurationMin =
        latestSource.category === "transport" &&
        latestSource.arrivalTime &&
        latestSource.departureTime
          ? resolveTransportDurationMin(
              {
                ...latestSource,
                dayId: targetDayId,
                checkoutDayId: nextTransportEnd ?? null,
              },
              current.days,
              current.trip.startDate,
            )
          : prevDurationMin;
      const transportDurationChanged =
        latestSource.category === "transport" &&
        nextTransportDurationMin !== prevDurationMin;

      const fields: Omit<PatchItemPayload, "version"> = {
        day_id: targetDayId,
        ...(latestSource.category === "stay"
          ? {
              checkout_day_id: nextCheckout ?? null,
              estimated_spend: budgetToApiSpend(nextBudget, true),
            }
          : latestSource.category === "transport"
            ? {
                checkout_day_id: nextTransportEnd ?? null,
                ...(transportDurationChanged
                  ? { suggested_duration_min: nextTransportDurationMin }
                  : {}),
              }
            : {}),
      };

      try {
        const updated = await mutationQueueRef.current.enqueue(
          latestSource.id,
          latestSource.version ?? 1,
          fields,
        );
        applyServerItem(updated);
        pushUndo({
          execute: async () => {
            const latest = storeRef.current?.guideItems.find(
              (g) => g.id === latestSource.id,
            );
            const revertFields: Omit<PatchItemPayload, "version"> = {
              day_id: prevDayId,
              ...(latestSource.category === "stay"
                ? {
                    checkout_day_id: prevCheckoutDayId,
                    estimated_spend: budgetToApiSpend(prevBudget, true),
                  }
                : latestSource.category === "transport"
                  ? {
                      checkout_day_id: prevCheckoutDayId,
                      ...(transportDurationChanged
                        ? { suggested_duration_min: prevDurationMin }
                        : {}),
                    }
                  : {}),
            };
            const reverted = await mutationQueueRef.current.enqueue(
              latestSource.id,
              latest?.version ?? updated.version,
              revertFields,
            );
            applyServerItem(reverted);
          },
        });
        pushToast({
          title: isCrossDayMove ? `已改期至 ${dayTitle}` : `已加入 ${dayTitle}`,
          description: needsMoreInfo ? `${latestSource.name} · 待补充信息` : latestSource.name,
          tone: "success",
          canUndo: true,
          actionLabel: shouldOfferJump ? "查看" : undefined,
          onAction: shouldOfferJump
            ? () => handleJumpToScheduleDay(targetDayId, latestSource.id)
            : undefined,
        });
      } catch (err) {
        handleApiError(err, "排期更新失败");
      }
    },
    [
      activeView,
      applyServerItem,
      handleApiError,
      handleJumpToScheduleDay,
      pushToast,
      pushUndo,
    ],
  );

  const handleScheduleItemRange = useCallback(
    async (item: GuideItem, startDayId: string | null, endDayId: string | null) => {
      const current = storeRef.current;
      if (!current) return;
      if (!startDayId) {
        if (!item.dayId) return;
        const prevDayId = item.dayId;
        const prevCheckoutDayId = item.checkoutDayId ?? null;
        const prevBudget = item.budget;
        const clearFields: Omit<PatchItemPayload, "version"> = {
          day_id: null,
          ...(supportsMultiDayRange(item.category) ? { checkout_day_id: null } : {}),
        };
        try {
          const updated = await mutationQueueRef.current.enqueue(
            item.id,
            item.version ?? 1,
            clearFields,
          );
          applyServerItem(updated);
          pushUndo({
            execute: async () => {
              const latest = storeRef.current?.guideItems.find((g) => g.id === item.id);
              const revertFields: Omit<PatchItemPayload, "version"> = {
                day_id: prevDayId,
                ...(item.category === "stay"
                  ? {
                      checkout_day_id: prevCheckoutDayId,
                      estimated_spend: budgetToApiSpend(prevBudget, true),
                    }
                  : item.category === "transport"
                    ? { checkout_day_id: prevCheckoutDayId }
                    : {}),
              };
              const reverted = await mutationQueueRef.current.enqueue(
                item.id,
                latest?.version ?? updated.version,
                revertFields,
              );
              applyServerItem(reverted);
            },
          });
          pushToast({
            title: "已移出计划",
            description: item.name,
            tone: "success",
            canUndo: true,
          });
        } catch (err) {
          handleApiError(err, "移出计划失败");
        }
        return;
      }

      if (!supportsMultiDayRange(item.category)) {
        await handleScheduleItemToDay(item, startDayId);
        return;
      }

      const normalizedEnd =
        item.category === "stay"
          ? endDayId ?? startDayId
          : endDayId && endDayId !== startDayId
            ? endDayId
            : null;

      if (
        item.dayId === startDayId &&
        (item.checkoutDayId ?? null) === normalizedEnd
      ) {
        return;
      }

      const prevDayId = item.dayId ?? null;
      const prevCheckoutDayId = item.checkoutDayId ?? null;
      const prevBudget = item.budget;
      const prevDurationMin = item.suggestedDurationMin ?? null;

      const staySpan =
        item.category === "stay"
          ? getStaySpanInfo(
              { category: "stay", dayId: startDayId, checkoutDayId: normalizedEnd },
              current.days,
            )
          : null;
      const transportSpan =
        item.category === "transport"
          ? getTransportSpanInfo(
              { category: "transport", dayId: startDayId, checkoutDayId: normalizedEnd },
              current.days,
            )
          : null;

      const nextBudget =
        item.category === "stay"
          ? syncStayBudgetForNights(item.budget, staySpan?.nights ?? 0)
          : item.budget;
      const nextDurationMin =
        item.category === "transport" && item.arrivalTime && item.departureTime
          ? resolveTransportDurationMin(
              { ...item, dayId: startDayId, checkoutDayId: normalizedEnd },
              current.days,
              current.trip.startDate,
            )
          : prevDurationMin;
      const durationChanged =
        item.category === "transport" && nextDurationMin !== prevDurationMin;

      const fields: Omit<PatchItemPayload, "version"> = {
        day_id: startDayId,
        checkout_day_id: normalizedEnd,
        ...(item.category === "stay"
          ? { estimated_spend: budgetToApiSpend(nextBudget, true) }
          : {}),
        ...(durationChanged ? { suggested_duration_min: nextDurationMin } : {}),
      };

      const rangeTitle = staySpan
        ? staySpan.nights > 0
          ? `${staySpan.label}（${staySpan.nightsLabel}）`
          : staySpan.label
        : transportSpan
          ? transportSpan.isCrossDay
            ? `${transportSpan.label}（${transportSpan.spanBadge}）`
            : transportSpan.label
          : "计划";

      const isEdit = Boolean(item.dayId);
      const shouldOfferJump =
        activeView === "guide" || startDayId !== activeDayIdRef.current;

      try {
        const updated = await mutationQueueRef.current.enqueue(
          item.id,
          item.version ?? 1,
          fields,
        );
        applyServerItem(updated);
        pushUndo({
          execute: async () => {
            const latest = storeRef.current?.guideItems.find((g) => g.id === item.id);
            const revertFields: Omit<PatchItemPayload, "version"> = {
              day_id: prevDayId,
              checkout_day_id: prevCheckoutDayId,
              ...(item.category === "stay"
                ? { estimated_spend: budgetToApiSpend(prevBudget, true) }
                : {}),
              ...(durationChanged ? { suggested_duration_min: prevDurationMin } : {}),
            };
            const reverted = await mutationQueueRef.current.enqueue(
              item.id,
              latest?.version ?? updated.version,
              revertFields,
            );
            applyServerItem(reverted);
          },
        });
        pushToast({
          title: isEdit ? `已调整至 ${rangeTitle}` : `已加入 ${rangeTitle}`,
          description: item.name,
          tone: "success",
          canUndo: true,
          actionLabel: shouldOfferJump ? "查看" : undefined,
          onAction: shouldOfferJump
            ? () => handleJumpToScheduleDay(startDayId, item.id)
            : undefined,
        });
      } catch (err) {
        handleApiError(err, "排期区间更新失败");
      }
    },
    [
      activeView,
      applyServerItem,
      handleApiError,
      handleJumpToScheduleDay,
      handleScheduleItemToDay,
      pushToast,
      pushUndo,
    ],
  );

  const handleUnscheduleItem = useCallback(
    async (item: GuideItem) => {
      if (!item.dayId) return;
      const prevDayId = item.dayId;
      const prevCheckoutDayId = item.checkoutDayId ?? null;
      const prevBudget = item.budget;

      const fields: Omit<PatchItemPayload, "version"> = {
        day_id: null,
        ...(supportsMultiDayRange(item.category) ? { checkout_day_id: null } : {}),
      };

      try {
        const updated = await mutationQueueRef.current.enqueue(
          item.id,
          item.version ?? 1,
          fields,
        );
        applyServerItem(updated);
        pushUndo({
          execute: async () => {
            const latest = storeRef.current?.guideItems.find((g) => g.id === item.id);
            const revertFields: Omit<PatchItemPayload, "version"> = {
              day_id: prevDayId,
              ...(item.category === "stay"
                ? {
                    checkout_day_id: prevCheckoutDayId,
                    estimated_spend: budgetToApiSpend(prevBudget, true),
                  }
                : item.category === "transport"
                  ? { checkout_day_id: prevCheckoutDayId }
                  : {}),
            };
            const reverted = await mutationQueueRef.current.enqueue(
              item.id,
              latest?.version ?? updated.version,
              revertFields,
            );
            applyServerItem(reverted);
          },
        });
        pushToast({
          title: "已移出计划",
          description: item.name,
          tone: "success",
          canUndo: true,
        });
      } catch (err) {
        handleApiError(err, "移出计划失败");
      }
    },
    [applyServerItem, handleApiError, pushToast, pushUndo],
  );

  const buildItemDeleteSubject = useCallback(
    (item: GuideItem) => {
      const days = storeRef.current?.days ?? [];
      const dIdx = item.dayId ? days.findIndex((d) => d.id === item.dayId) : -1;
      const dayTag = dIdx >= 0 ? `Day ${dIdx + 1}` : "待安排";
      const locName =
        item.mainLocation?.mode === "coords" ? item.mainLocation.name : "";
      const displayIds = getItemDisplayMediaIds(item);
      const thumbUrl = displayIds.map((id) => mediaMap[id]).find(Boolean);
      return {
        title: item.name,
        subtitle: [dayTag, locName].filter(Boolean).join(" · "),
        thumbUrl,
      };
    },
    [mediaMap],
  );

  const handleDeleteGuideItem = useCallback(
    (item: GuideItem) => {
      const days = storeRef.current?.days ?? [];
      const dIdx = item.dayId ? days.findIndex((d) => d.id === item.dayId) : -1;
      const dayTag = dIdx >= 0 ? `Day ${dIdx + 1}` : "当日";
      setConfirmReq({
        title: "删除清单项？",
        message: item.dayId ? `将同时移出 ${dayTag} 计划` : "",
        confirmLabel: "确认删除",
        isDanger: true,
        subject: buildItemDeleteSubject(item),
        onConfirm: () => {
          void (async () => {
            try {
              await spotwayApi.deleteItem(item.id);
              mutationQueueRef.current.clearItem(item.id);
              lastEnqueuedItemRef.current.delete(item.id);
              const prevSync = storeRef.current;
              if (prevSync) {
                storeRef.current = {
                  ...prevSync,
                  guideItems: prevSync.guideItems.filter((g) => g.id !== item.id),
                };
              }
              setStore((prev) => {
                if (!prev) return prev;
                const next = {
                  ...prev,
                  guideItems: prev.guideItems.filter((g) => g.id !== item.id),
                };
                storeRef.current = next;
                return next;
              });
              setEditingItem((prev) => {
                if (prev?.id === item.id) {
                  editingItemRef.current = null;
                  return null;
                }
                return prev;
              });
              pushUndo({
                execute: async () => {
                  const recreatePayload = guideItemToCreatePayload({
                    ...item,
                    id: item.id,
                  });
                  const recreated = await spotwayApi.createItem(recreatePayload);
                  applyServerItem(recreated);
                },
              });
              pushToast({
                title: `已删除「${item.name}」`,
                tone: "success",
                canUndo: true,
              });
            } catch (err) {
              handleApiError(err, "删除清单项失败");
            }
          })();
        },
      });
    },
    [applyServerItem, buildItemDeleteSubject, handleApiError, pushToast, pushUndo],
  );

  // Save/patch helper backing ShoppingDrawer & inline schedule edits
  const handlePersistItem = useCallback(
    async (
      itemData: Omit<GuideItem, "id" | "createdAt" | "updatedAt">,
      existingId?: string,
      options?: { silent?: boolean; recordUndo?: boolean },
    ): Promise<GuideItem | null> => {
      const silent = Boolean(options?.silent);
      try {
        if (existingId) {
          const prevItem =
            lastEnqueuedItemRef.current.get(existingId) ??
            storeRef.current?.guideItems.find((g) => g.id === existingId);
          if (!prevItem) return null;
          const patchPayload = diffGuideItemToPatchPayload(
            prevItem,
            itemData,
            prevItem.version ?? 1,
          );
          if (!patchPayload) return prevItem;
          const optimisticNext: GuideItem = {
            ...prevItem,
            ...itemData,
            id: existingId,
            category: prevItem.category,
          };
          lastEnqueuedItemRef.current.set(existingId, optimisticNext);
          const { version: knownVersion, ...fields } = patchPayload;
          try {
            const updatedDto = await mutationQueueRef.current.enqueue(
              existingId,
              knownVersion,
              fields,
            );
            const mapped = applyServerItem(updatedDto);
            if (!silent) {
              pushToast({ title: `已更新「${mapped.name}」`, tone: "success" });
            }
            return mapped;
          } catch (err) {
            const latestStoreItem = storeRef.current?.guideItems.find(
              (g) => g.id === existingId,
            );
            if (latestStoreItem) {
              lastEnqueuedItemRef.current.set(existingId, latestStoreItem);
            } else {
              lastEnqueuedItemRef.current.delete(existingId);
            }
            throw err;
          }
        }
        const newId = generateUUIDv7();
        const createdDto = await spotwayApi.createItem(
          guideItemToCreatePayload({ ...itemData, id: newId }),
        );
        const mapped = applyServerItem(createdDto);
        if (!silent) {
          pushToast({ title: `已添加「${mapped.name}」`, tone: "success" });
        }
        return mapped;
      } catch (err) {
        handleApiError(err, existingId ? "保存修改失败" : "新建清单项失败");
        return null;
      }
    },
    [applyServerItem, handleApiError, pushToast],
  );

  const handleAddDay = useCallback(async () => {
    const current = storeRef.current;
    if (!current) return;
    try {
      const res = await spotwayApi.updateTrip({
        version: current.trip.version ?? 1,
        days_count: current.days.length + 1,
      });
      const nextDays = [...res.days]
        .sort((a, b) => a.day_number - b.day_number)
        .map(apiDayToDomain);
      const nextTrip = apiTripToDomain(res.trip);
      syncAffectedIntoStore(res.affected_items, { trip: nextTrip, days: nextDays });
      const appended = nextDays[nextDays.length - 1];
      if (appended) setActiveDayId(appended.id);
      pushToast({ title: `已添加第 ${nextDays.length} 天`, tone: "success" });
    } catch (err) {
      handleApiError(err, "新增日程日失败");
    }
  }, [handleApiError, pushToast, syncAffectedIntoStore]);

  const handleUpdateDayTitle = useCallback(
    async (dayId: string, title: string) => {
      setStore((prev) => {
        if (!prev) return prev;
        const next = {
          ...prev,
          days: prev.days.map((d) => (d.id === dayId ? { ...d, title } : d)),
        };
        storeRef.current = next;
        return next;
      });
      try {
        const updated = await spotwayApi.updateDayTheme(dayId, title);
        const mapped = apiDayToDomain(updated);
        setStore((prev) => {
          if (!prev) return prev;
          const next = {
            ...prev,
            days: prev.days.map((d) => (d.id === dayId ? mapped : d)),
          };
          storeRef.current = next;
          return next;
        });
      } catch (err) {
        handleApiError(err, "保存日程主题失败");
      }
    },
    [handleApiError],
  );

  const handleDeleteDay = useCallback(
    (day: Day, idx: number) => {
      const current = storeRef.current;
      if (!current) return;
      const countOnDay = current.guideItems.filter((g) => g.dayId === day.id).length;
      setConfirmReq({
        title: "删除这一天？",
        message: countOnDay > 0 ? `当天的 ${countOnDay} 项行程将退回清单待排` : "",
        confirmLabel: "确认删除",
        isDanger: true,
        subject: {
          title: day.title.trim() || `Day ${idx + 1}`,
          subtitle: countOnDay > 0 ? `含 ${countOnDay} 项行程` : "暂无行程",
          badge: `D${idx + 1}`,
        },
        onConfirm: () => {
          void (async () => {
            try {
              const res = await spotwayApi.deleteDay(day.id);
              const nextDays = [...res.days]
                .sort((a, b) => a.day_number - b.day_number)
                .map(apiDayToDomain);
              syncAffectedIntoStore(res.affected_items, { days: nextDays });
              const nextActive =
                nextDays[Math.max(0, idx - 1)]?.id ?? nextDays[0]?.id ?? "";
              if (nextActive) setActiveDayId(nextActive);
              pushToast({ title: `已删除第 ${idx + 1} 天`, tone: "success" });
            } catch (err) {
              handleApiError(err, "删除日程日失败");
            }
          })();
        },
      });
    },
    [handleApiError, pushToast, syncAffectedIntoStore],
  );

  const handleClearDayStops = useCallback(
    (day: Day, idx: number) => {
      const current = storeRef.current;
      if (!current) return;
      const dayItems = current.guideItems.filter((g) => g.dayId === day.id);
      if (dayItems.length === 0) return;
      const itemIds = dayItems.map((g) => g.id);
      const snapshots = dayItems.map((g) => ({
        id: g.id,
        category: g.category,
        checkoutDayId: g.checkoutDayId ?? null,
        budget: g.budget,
        suggestedDurationMin: g.suggestedDurationMin ?? null,
      }));
      setConfirmReq({
        title: "清空当天行程？",
        message: `当天的 ${dayItems.length} 项行程将退回清单待排`,
        confirmLabel: "确认清空",
        isDanger: false,
        subject: {
          title: day.title.trim() || `Day ${idx + 1}`,
          subtitle: `${dayItems.length} 项行程`,
          badge: `D${idx + 1}`,
        },
        onConfirm: () => {
          void (async () => {
            try {
              const res = await spotwayApi.batchSchedule(null, itemIds);
              syncAffectedIntoStore(res.affected_items);
              pushUndo({
                execute: async () => {
                  const restored = await spotwayApi.batchSchedule(day.id, itemIds);
                  syncAffectedIntoStore(restored.affected_items);
                  const affectedById = new Map(
                    restored.affected_items.map((a) => [a.id, a]),
                  );
                  // Restore multi-day stay/transport end-day (including single-day stay null) & stay budget
                  for (const snap of snapshots) {
                    if (!supportsMultiDayRange(snap.category)) continue;
                    const aff = affectedById.get(snap.id);
                    const latest = storeRef.current?.guideItems.find(
                      (g) => g.id === snap.id,
                    );
                    const currentVersion = aff?.version ?? latest?.version ?? 1;
                    const currentCheckout =
                      aff !== undefined
                        ? aff.checkout_day_id
                        : (latest?.checkoutDayId ?? null);
                    if (snap.category === "stay") {
                      const expectedSpend = budgetToApiSpend(snap.budget, true);
                      const currentSpend =
                        aff !== undefined
                          ? aff.estimated_spend
                          : budgetToApiSpend(latest?.budget, true);
                      const spendDiffers =
                        JSON.stringify(currentSpend ?? null) !==
                        JSON.stringify(expectedSpend ?? null);
                      if (currentCheckout !== snap.checkoutDayId || spendDiffers) {
                        const updated = await mutationQueueRef.current.enqueue(
                          snap.id,
                          currentVersion,
                          {
                            checkout_day_id: snap.checkoutDayId,
                            estimated_spend: expectedSpend,
                          },
                        );
                        applyServerItem(updated);
                      }
                    } else if (snap.category === "transport") {
                      if (currentCheckout !== snap.checkoutDayId) {
                        const updated = await mutationQueueRef.current.enqueue(
                          snap.id,
                          currentVersion,
                          {
                            checkout_day_id: snap.checkoutDayId,
                            suggested_duration_min: snap.suggestedDurationMin,
                          },
                        );
                        applyServerItem(updated);
                      }
                    }
                  }
                },
              });
              pushToast({
                title: "已清空当天行程",
                description: `${dayItems.length} 项行程已退回清单`,
                tone: "success",
                canUndo: true,
              });
            } catch (err) {
              handleApiError(err, "清空当天行程失败");
            }
          })();
        },
      });
    },
    [applyServerItem, handleApiError, pushToast, pushUndo, syncAffectedIntoStore],
  );

  const handleBatchScheduleItemsToDay = useCallback(
    async (items: GuideItem[], targetDayId: string) => {
      const current = storeRef.current;
      if (!current) return;
      const eligibleItems = items.filter(
        (it) => !isItemActiveOnDay(it, current.days, targetDayId),
      );
      if (eligibleItems.length === 0) return;
      const eligibleIds = eligibleItems.map((it) => it.id);
      const prevSnapshots = eligibleItems.map((it) => ({
        id: it.id,
        category: it.category,
        dayId: it.dayId ?? null,
        checkoutDayId: it.checkoutDayId ?? null,
        budget: it.budget,
        suggestedDurationMin: it.suggestedDurationMin ?? null,
      }));
      const pendingInfoCount = eligibleItems.filter(
        (it) =>
          it.mainLocation?.mode !== "coords" ||
          (it.category !== "stay" && !it.arrivalTime),
      ).length;
      const dayIdx = current.days.findIndex((d) => d.id === targetDayId);
      const dayTitle = dayIdx >= 0 ? `Day ${dayIdx + 1}` : "目标日程";

      try {
        const res = await spotwayApi.batchSchedule(targetDayId, eligibleIds);
        syncAffectedIntoStore(res.affected_items);
        const affectedById = new Map(res.affected_items.map((a) => [a.id, a]));
        pushUndo({
          execute: async () => {
            const allWereUnscheduled = prevSnapshots.every((s) => s.dayId === null);
            if (allWereUnscheduled) {
              const reverted = await spotwayApi.batchSchedule(null, eligibleIds);
              syncAffectedIntoStore(reverted.affected_items);
              return;
            }
            for (const snap of prevSnapshots) {
              const latest = storeRef.current?.guideItems.find((g) => g.id === snap.id);
              const knownVersion =
                latest?.version ?? affectedById.get(snap.id)?.version ?? 1;
              const reverted = await mutationQueueRef.current.enqueue(
                snap.id,
                knownVersion,
                {
                  day_id: snap.dayId,
                  ...(snap.category === "stay"
                    ? {
                        checkout_day_id: snap.checkoutDayId,
                        estimated_spend: budgetToApiSpend(snap.budget, true),
                      }
                    : snap.category === "transport"
                      ? {
                          checkout_day_id: snap.checkoutDayId,
                          suggested_duration_min: snap.suggestedDurationMin,
                        }
                      : {}),
                },
              );
              applyServerItem(reverted);
            }
          },
        });
        pushToast({
          title: `已加入 ${dayTitle}`,
          description:
            pendingInfoCount > 0
              ? `共 ${eligibleIds.length} 个项目 · ${pendingInfoCount} 项待补充信息`
              : `共 ${eligibleIds.length} 个项目`,
          tone: "success",
          canUndo: true,
        });
      } catch (err) {
        handleApiError(err, "批量加入日程失败");
      }
    },
    [applyServerItem, handleApiError, pushToast, pushUndo, syncAffectedIntoStore],
  );

  const handleUpdateInlineItem = useCallback(
    async (itemId: string, patch: Partial<GuideItem>) => {
      const prevItem =
        lastEnqueuedItemRef.current.get(itemId) ??
        storeRef.current?.guideItems.find((g) => g.id === itemId);
      if (!prevItem) return;

      const isTimeEdit =
        patch.arrivalTime !== undefined ||
        patch.departureTime !== undefined ||
        patch.suggestedDurationMin !== undefined ||
        patch.checkInTime !== undefined ||
        patch.checkOutTime !== undefined ||
        patch.openStart !== undefined ||
        patch.openEnd !== undefined ||
        patch.openSlots !== undefined ||
        patch.closedDays !== undefined;

      const mergedNext: Omit<GuideItem, "id" | "createdAt" | "updatedAt"> = {
        ...prevItem,
        ...patch,
        category: prevItem.category,
      };
      const diffPayload = diffGuideItemToPatchPayload(
        prevItem,
        mergedNext,
        prevItem.version ?? 1,
      );
      if (!diffPayload) return;
      const revertDiff = diffGuideItemToPatchPayload(
        { ...prevItem, ...patch },
        prevItem,
        prevItem.version ?? 1,
      );

      const { version: knownVersion, ...fields } = diffPayload;
      try {
        const updatedDto = await mutationQueueRef.current.enqueue(
          itemId,
          knownVersion,
          fields,
        );
        const mapped = applyServerItem(updatedDto);
        if (revertDiff) {
          const { version: _rv, ...revertFields } = revertDiff;
          void _rv;
          pushUndo({
            execute: async () => {
              const latest = storeRef.current?.guideItems.find((g) => g.id === itemId);
              const reverted = await mutationQueueRef.current.enqueue(
                itemId,
                latest?.version ?? updatedDto.version,
                revertFields,
              );
              applyServerItem(reverted);
            },
          });
        }
        pushToast({
          title: isTimeEdit ? "已更新时段" : "已更新站点",
          description: mapped.name,
          tone: "success",
          canUndo: Boolean(revertDiff),
        });
      } catch (err) {
        handleApiError(err, "更新站点失败");
      }
    },
    [applyServerItem, handleApiError, pushToast, pushUndo],
  );

  const handleToggleTodoBlock = useCallback(
    async (itemId: string, blockId: string) => {
      const prevItem =
        lastEnqueuedItemRef.current.get(itemId) ??
        storeRef.current?.guideItems.find((g) => g.id === itemId);
      if (!prevItem || !prevItem.contentBlocks) return;
      const nextBlocks = prevItem.contentBlocks.map((b) =>
        b.id === blockId && b.type === "todo" ? { ...b, checked: !b.checked } : b,
      );
      try {
        const updatedDto = await mutationQueueRef.current.enqueue(
          itemId,
          prevItem.version ?? 1,
          { content_blocks: nextBlocks },
        );
        applyServerItem(updatedDto);
      } catch (err) {
        handleApiError(err, "更新待办状态失败");
      }
    },
    [applyServerItem, handleApiError],
  );

  const handleSwapBackupToMain = useCallback(
    async (item: GuideItem, backupId: string) => {
      if (!supportsBackupLocations(item.category)) return;
      if (item.mainLocation?.mode !== "coords") return;
      const targetBackup = item.backupLocations.find((b) => b.id === backupId);
      if (!targetBackup) return;

      const prevMain = item.mainLocation;
      const hasRating = supportsRating(item.category);
      const nextMain = {
        mode: "coords" as const,
        name: targetBackup.name,
        address: targetBackup.address,
        lat: targetBackup.lat,
        lng: targetBackup.lng,
        provider: targetBackup.provider,
        placeId: targetBackup.placeId,
        timezone:
          resolveTimezoneFromCoords(targetBackup.lat, targetBackup.lng) ||
          prevMain.timezone,
      };
      const mainOpenSynced = syncOpenHoursFields(getNormalizedOpenSlots(item));
      const backupOpenSynced = syncOpenHoursFields(getNormalizedOpenSlots(targetBackup));
      const demotedBackup = {
        id: uid("bk"),
        name: prevMain.name,
        address: prevMain.address,
        lat: prevMain.lat,
        lng: prevMain.lng,
        provider: prevMain.provider,
        placeId: prevMain.placeId,
        openStart: mainOpenSynced.openStart,
        openEnd: mainOpenSynced.openEnd,
        openSlots: mainOpenSynced.openSlots,
        closedDays: normalizeClosedDays(item.closedDays),
        ...(hasRating ? { rating: normalizeRating(item.rating) } : {}),
      };
      const nextBackups = [
        demotedBackup,
        ...item.backupLocations.filter((b) => b.id !== backupId),
      ];

      const swapFields: Omit<PatchItemPayload, "version"> = {
        main_location: confirmedToApiLoc(nextMain),
        open_slots: backupOpenSynced.openSlots,
        closed_days: normalizeClosedDays(targetBackup.closedDays),
        ...(hasRating ? { rating: normalizeRating(targetBackup.rating) } : {}),
        backup_locations: domainBackupsToApi(nextBackups, hasRating),
      };

      const revertFields: Omit<PatchItemPayload, "version"> = {
        main_location: confirmedToApiLoc(prevMain),
        open_slots: mainOpenSynced.openSlots,
        closed_days: normalizeClosedDays(item.closedDays),
        ...(hasRating ? { rating: normalizeRating(item.rating) } : {}),
        backup_locations: domainBackupsToApi(item.backupLocations, hasRating),
      };

      try {
        const updated = await mutationQueueRef.current.enqueue(
          item.id,
          item.version ?? 1,
          swapFields,
        );
        applyServerItem(updated);
        pushUndo({
          execute: async () => {
            const latest = storeRef.current?.guideItems.find((g) => g.id === item.id);
            const reverted = await mutationQueueRef.current.enqueue(
              item.id,
              latest?.version ?? updated.version,
              revertFields,
            );
            applyServerItem(reverted);
          },
        });
        pushToast({
          title: "已切换主地点",
          description: `${item.name} → ${targetBackup.name}`,
          tone: "success",
          canUndo: true,
        });
      } catch (err) {
        handleApiError(err, "切换主地点失败");
      }
    },
    [applyServerItem, handleApiError, pushToast, pushUndo],
  );

  const handleLocateItem = useCallback(
    (item: GuideItem) => {
      setMapRequest({
        title: `选定位置 · ${item.name}`,
        initialQuery: item.name,
        confirmLabel: "确认位置",
        biasLat: defaultBiasCoords.lat,
        biasLng: defaultBiasCoords.lng,
        onPicked: (picked) => {
          void (async () => {
            const prevLoc = item.mainLocation;
            const nextLoc = {
              mode: "coords" as const,
              name: picked.name,
              address: picked.address,
              lat: picked.lat,
              lng: picked.lng,
              provider: picked.provider,
              placeId: picked.placeId,
              timezone: picked.timezone,
            };
            try {
              const latest =
                storeRef.current?.guideItems.find((g) => g.id === item.id) ?? item;
              const updated = await mutationQueueRef.current.enqueue(
                item.id,
                latest.version ?? 1,
                { main_location: confirmedToApiLoc(nextLoc) },
              );
              applyServerItem(updated);
              pushUndo({
                execute: async () => {
                  const cur = storeRef.current?.guideItems.find((g) => g.id === item.id);
                  const reverted = await mutationQueueRef.current.enqueue(
                    item.id,
                    cur?.version ?? updated.version,
                    {
                      main_location:
                        prevLoc?.mode === "coords" ? confirmedToApiLoc(prevLoc) : null,
                    },
                  );
                  applyServerItem(reverted);
                },
              });
              pushToast({
                title: "已更新位置",
                description: `${item.name} · ${picked.name}`,
                tone: "success",
                canUndo: true,
              });
            } catch (err) {
              handleApiError(err, "更新位置失败");
            }
          })();
        },
      });
    },
    [applyServerItem, defaultBiasCoords, handleApiError, pushToast, pushUndo],
  );

  if (authState === "loading") {
    return <AuthBootLoading />;
  }

  if (
    authState === "error" ||
    authState === "waitlisted" ||
    authState === "unauthenticated" ||
    !store ||
    !currentUser ||
    !tripBudgetAnalytics
  ) {
    const activeViewKey =
      authState === "error"
        ? "error"
        : authState === "waitlisted" && currentUser
          ? "waitlisted"
          : "login";

    const activeBootstrapError = loadError ?? BOOTSTRAP_ERROR_STATES.network;

    const stageNotice =
      authState === "unauthenticated" && activeViewKey === "login" ? (
        <OAuthErrorPill
          notice={oauthNotice}
          onDismiss={handleDismissOAuthError}
        />
      ) : activeViewKey === "error" ? (
        <OAuthErrorPill
          notice={retryingAuth ? null : activeBootstrapError.notice}
        />
      ) : undefined;

    return (
      <>
        <AuthSplitShell viewKey={activeViewKey} stageNotice={stageNotice}>
          {activeViewKey === "error" ? (
            <AuthErrorView
              kind={activeBootstrapError.kind}
              subtitle={activeBootstrapError.subtitle}
              retrying={retryingAuth}
              onRetry={() => void bootstrap(true)}
            />
          ) : activeViewKey === "waitlisted" && currentUser ? (
            <WaitlistView
              user={{
                displayName: currentUser.name,
                email: currentUser.email,
                avatarUrl: currentUser.avatar,
              }}
              signingOut={signingOutWaitlist}
              onRedeem={handleRedeemInviteCode}
              onSignOut={handleWaitlistSignOut}
            />
          ) : (
            <LoginView
              submittingProvider={submittingProvider}
              onGitHubLogin={handleGitHubLogin}
              onGiteeLogin={handleGiteeLogin}
            />
          )}
        </AuthSplitShell>

        <UndoToastBar
          toasts={toasts}
          onDismiss={handleDismissToast}
          onUndo={(id) => void handleUndo(id)}
        />
      </>
    );
  }

  return (
    <div className="sw-app-shell">
      <AppTopBar
        trip={store.trip}
        user={currentUser}
        totalDays={store.days.length}
        budgetAnalytics={tripBudgetAnalytics}
        displayCurrency={displayCurrency}
        onChangeDisplayCurrency={setDisplayCurrency}
        guideCount={store.guideItems.length}
        scheduledCount={scheduledItems.length}
        activeView={activeView}
        onChangeView={handleChangeView}
        onEditTrip={() => {
          setTripModalFocus("title");
          setTripModalOpen(true);
        }}
        onSignOut={handleRequestSignOut}
      />

      <main className="sw-workspace">
        <MobileKpiSummaryBar
          totalDays={store.days.length}
          budgetAnalytics={tripBudgetAnalytics}
          displayCurrency={displayCurrency}
          onChangeDisplayCurrency={setDisplayCurrency}
        />

        <div className="sw-workspace-stage">
          {activeView === "guide" ? (
            <GuidePage
              items={store.guideItems}
              days={store.days}
              startDate={store.trip.startDate}
              budgetAnalytics={tripBudgetAnalytics}
              displayCurrency={displayCurrency}
              onChangeDisplayCurrency={setDisplayCurrency}
              mediaMap={mediaMap}
              layout={guideLayout}
              onChangeLayout={handleChangeGuideLayout}
              onOpenCreate={(category) => {
                setDrawerDefaultCategory(category ?? "shopping");
                setDrawerDefaultDayId(null);
                setEditingItem(null);
                setDrawerOpen(true);
              }}
              onOpenEdit={(item) => {
                setDrawerDefaultDayId(null);
                setEditingItem(item);
                setDrawerOpen(true);
              }}
              onOpenBudgetCapSetting={() => {
                setTripModalFocus("budgetCap");
                setTripModalOpen(true);
              }}
              onDeleteItem={handleDeleteGuideItem}
              onScheduleToDay={(item, dayId) =>
                void handleScheduleItemToDay(item, dayId)
              }
              onScheduleRange={(item, startDayId, endDayId) =>
                void handleScheduleItemRange(item, startDayId, endDayId)
              }
              onUnschedule={(item) => void handleUnscheduleItem(item)}
              onJumpToScheduleDay={handleJumpToScheduleDay}
              onOpenLightbox={handleOpenLightbox}
              onPreviewLocation={handlePreviewLocation}
            />
          ) : (
            <SchedulePage
              days={store.days}
              activeDayId={activeDayId}
              startDate={store.trip.startDate}
              defaultCurrency={store.trip.defaultCurrency}
              displayCurrency={displayCurrency}
              guideItems={store.guideItems}
              mediaMap={mediaMap}
              highlightedItemId={highlightedItemId}
              focusBeacon={focusBeacon}
              onSelectStop={setHighlightedItemId}
              onChangeActiveDay={setActiveDayId}
              onAddDay={() => void handleAddDay()}
              onDeleteDay={handleDeleteDay}
              onClearDayStops={handleClearDayStops}
              onUpdateDayTitle={(dayId, title) =>
                void handleUpdateDayTitle(dayId, title)
              }
              onScheduleItemToDay={(item, dayId) =>
                void handleScheduleItemToDay(item, dayId)
              }
              onBatchScheduleItemsToDay={(items, dayId) =>
                void handleBatchScheduleItemsToDay(items, dayId)
              }
              onUnscheduleItem={(item) => void handleUnscheduleItem(item)}
              onUpdateInlineItem={(itemId, patch) =>
                void handleUpdateInlineItem(itemId, patch)
              }
              onToggleTodoBlock={(itemId, blockId) =>
                void handleToggleTodoBlock(itemId, blockId)
              }
              onLocateItem={handleLocateItem}
              onSwapBackupToMain={(item, backupId) =>
                void handleSwapBackupToMain(item, backupId)
              }
              onOpenFullEdit={(item) => {
                setDrawerDefaultDayId(null);
                setEditingItem(item);
                setDrawerOpen(true);
              }}
              onOpenLightbox={handleOpenLightbox}
              onOpenDayGallery={handleOpenCustomLightbox}
              onPreviewLocation={handlePreviewLocation}
              onCreateStopInDay={(dayId) => {
                setDrawerDefaultCategory("shopping");
                setDrawerDefaultDayId(dayId);
                setEditingItem(null);
                setDrawerOpen(true);
              }}
            />
          )}
        </div>
      </main>

      <TripEditModal
        isOpen={tripModalOpen}
        initialFocusField={tripModalFocus}
        trip={store.trip}
        days={store.days}
        totalDays={store.days.length}
        guideItems={store.guideItems}
        onClose={() => setTripModalOpen(false)}
        onSave={(patch) => void handleSaveTripSettings(patch)}
      />

      <ShoppingDrawer
        isOpen={drawerOpen}
        hasSubModalOpen={Boolean(mapRequest || confirmReq)}
        editingItem={editingItem}
        syncSeq={drawerSyncSeq}
        getLatestItem={(id) =>
          storeRef.current?.guideItems.find((g) => g.id === id) ?? null
        }
        defaultDayId={drawerDefaultDayId}
        defaultCategory={drawerDefaultCategory}
        defaultCurrency={store.trip.defaultCurrency}
        days={store.days}
        startDate={store.trip.startDate}
        mediaMap={mediaMap}
        onRegisterMedia={(id, url) =>
          setMediaMap((prev) => ({ ...prev, [id]: url }))
        }
        onRequestMapPick={(opts) =>
          setMapRequest({
            ...opts,
            biasLat: defaultBiasCoords.lat,
            biasLng: defaultBiasCoords.lng,
          })
        }
        onRequestConfirm={setConfirmReq}
        onNotify={(title) => pushToast({ title, tone: "success" })}
        onDelete={(item) => {
          setDrawerOpen(false);
          setEditingItem(null);
          handleDeleteGuideItem(item);
        }}
        onClose={() => setDrawerOpen(false)}
        onSave={handlePersistItem}
      />

      <MapPickerModal request={mapRequest} onClose={() => setMapRequest(null)} />

      <LocationPreviewModal
        state={previewLocation}
        onClose={() => setPreviewLocation(null)}
      />

      <PhotoLightboxModal
        state={lightbox}
        onChangeIndex={(nextIdx) =>
          setLightbox((prev) => (prev ? { ...prev, index: nextIdx } : null))
        }
        onClose={() => setLightbox(null)}
      />

      <ConfirmDialog request={confirmReq} onClose={() => setConfirmReq(null)} />

      <UndoToastBar
        toasts={toasts}
        onDismiss={handleDismissToast}
        onUndo={(id) => void handleUndo(id)}
      />
    </div>
  );
};

export const WorkspaceShell: React.FC<WorkspaceShellProps> = (props) => (
  <TooltipProvider delay={160} closeDelay={0} skipDelay={250}>
    <WorkspaceShellInner {...props} />
  </TooltipProvider>
);
