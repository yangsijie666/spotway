import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  ApiError,
  API_ERROR_CODES,
  generateUUIDv7,
  spotwayApi,
} from "./api";

describe("spotwayApi contract", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("unwraps standard code=0 envelope and sends credentials: include", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          code: 0,
          msg: "",
          data: {
            id: "0194e1a0-0000-7000-8000-000000000001",
            display_name: "林屿",
            email: "linyu@spotway.app",
            avatar_url: "",
            access_status: "active",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const me = await spotwayApi.getMe();
    expect(me.email).toBe("linyu@spotway.app");
    expect(me.access_status).toBe("active");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/v1\/auth\/me$/);
    expect(init.credentials).toBe("include");
  });

  it("throws typed ApiError on non-zero business code (20001 unauthorized)", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          code: 20001,
          msg: "authentication required",
          data: null,
        }),
        { status: 401, headers: { "Content-Type": "application/json" } },
      ),
    );

    try {
      await spotwayApi.getMe();
      expect.fail("expected ApiError");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      const apiErr = err as ApiError;
      expect(apiErr.code).toBe(API_ERROR_CODES.UNAUTHORIZED);
      expect(apiErr.httpStatus).toBe(401);
      expect(apiErr.isUnauthorized()).toBe(true);
    }
  });

  it("uploads multipart FormData without hard-setting Content-Type", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          code: 0,
          msg: "",
          data: {
            id: "0194e1a0-0000-7000-8000-000000000901",
            url: "https://cdn.example/img.jpg",
            mime_type: "image/jpeg",
            size_bytes: 1200,
          },
        }),
        { status: 201 },
      ),
    );

    const file = new Blob(["img"], { type: "image/jpeg" });
    const uploaded = await spotwayApi.uploadMedia(file, "cover.jpg");
    expect(uploaded.id).toBe("0194e1a0-0000-7000-8000-000000000901");

    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(init.body).toBeInstanceOf(FormData);
    const headers = new Headers(init.headers);
    expect(headers.has("Content-Type")).toBe(false);
  });

  it("preserves three-state PATCH semantics (omitted absent, explicit null sent)", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          code: 0,
          msg: "",
          data: {
            id: "item-1",
            category: "food",
            name: "猪一",
            day_id: null,
            checkout_day_id: null,
            main_location: null,
            destination_location: null,
            open_slots: [],
            closed_days: [],
            policy_check_in_time: "",
            policy_check_out_time: "",
            planned_start_time: "",
            planned_end_time: "",
            suggested_duration_min: null,
            rating: null,
            per_capita: null,
            estimated_spend: null,
            backup_locations: [],
            cover_media_id: null,
            content_blocks: [],
            version: 2,
            created_at: "2026-12-08T00:00:00Z",
            updated_at: "2026-12-08T00:00:00Z",
          },
        }),
        { status: 200 },
      ),
    );

    await spotwayApi.patchItem("item-1", {
      version: 1,
      name: "猪一",
      day_id: null,
    });

    const [, init] = fetchMock.mock.calls[0];
    const sent = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(sent).toEqual({ version: 1, name: "猪一", day_id: null });
    expect("content_blocks" in sent).toBe(false);
    expect("per_capita" in sent).toBe(false);
  });

  it("generates valid RFC 9562 UUIDv7 identifiers", () => {
    const id1 = generateUUIDv7();
    const id2 = generateUUIDv7();
    const v7Regex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    expect(id1).toMatch(v7Regex);
    expect(id2).toMatch(v7Regex);
    expect(id1).not.toBe(id2);
  });

  it("exposes invite error codes and ApiError predicate helpers", () => {
    expect(API_ERROR_CODES.INVITE_REQUIRED).toBe(20005);
    expect(API_ERROR_CODES.INVITE_CODE_INVALID).toBe(20006);
    expect(API_ERROR_CODES.INVITE_CODE_UNAVAILABLE).toBe(20007);

    const inviteReq = new ApiError(20005, "invite required", 403);
    expect(inviteReq.isInviteRequired()).toBe(true);
    expect(inviteReq.isInviteCodeInvalid()).toBe(false);

    const invalid = new ApiError(20006, "invalid", 400);
    expect(invalid.isInviteCodeInvalid()).toBe(true);

    const unavail = new ApiError(20007, "unavailable", 400);
    expect(unavail.isInviteCodeUnavailable()).toBe(true);

    const rateLimByCode = new ApiError(10002, "rate limited", 429);
    expect(rateLimByCode.isRateLimited()).toBe(true);
    const rateLimByStatus = new ApiError(10500, "too many", 429);
    expect(rateLimByStatus.isRateLimited()).toBe(true);
  });

  it("redeems invite code via POST /api/v1/auth/invite/redeem and parses access_status", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          code: 0,
          msg: "",
          data: { access_status: "active" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await spotwayApi.redeemInviteCode("SPOT-2026-BETA");
    expect(result).toEqual({ access_status: "active" });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/v1\/auth\/invite\/redeem$/);
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(JSON.parse(init.body as string)).toEqual({ code: "SPOT-2026-BETA" });
  });

  it("exposes OAUTH_PROVIDER_UNAVAILABLE (20008) and builds GitHub & Gitee OAuth login URLs", () => {
    expect(API_ERROR_CODES.OAUTH_PROVIDER_UNAVAILABLE).toBe(20008);
    expect(spotwayApi.getOAuthLoginUrl("github", "/")).toMatch(
      /\/api\/v1\/auth\/github\/login\?redirect=%2F$/,
    );
    expect(spotwayApi.getOAuthLoginUrl("gitee", "/plan?tab=1")).toMatch(
      /\/api\/v1\/auth\/gitee\/login\?redirect=%2Fplan%3Ftab%3D1$/,
    );
    expect(spotwayApi.getGiteeLoginUrl()).toMatch(
      /\/api\/v1\/auth\/gitee\/login\?redirect=%2F$/,
    );
    expect(spotwayApi.getGitHubLoginUrl("/schedule")).toMatch(
      /\/api\/v1\/auth\/github\/login\?redirect=%2Fschedule$/,
    );
  });

  it("exposes CLI auth error codes (20009/20010/20011) and calls CLI auth endpoints with credentials: include", async () => {
    expect(API_ERROR_CODES.CLI_AUTH_REQUEST_EXPIRED).toBe(20009);
    expect(API_ERROR_CODES.CLI_AUTH_REQUEST_ALREADY_HANDLED).toBe(20010);
    expect(API_ERROR_CODES.CLI_AUTH_GRANT_INVALID).toBe(20011);

    const expiredErr = new ApiError(20009, "cli authorization request expired", 410);
    expect(expiredErr.isCliAuthExpired()).toBe(true);
    const handledErr = new ApiError(20010, "cli authorization request already handled", 409);
    expect(handledErr.isCliAuthAlreadyHandled()).toBe(true);
    const notFoundErr = new ApiError(30001, "resource not found", 404);
    expect(notFoundErr.isNotFound()).toBe(true);

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          code: 0,
          msg: "",
          data: {
            status: "pending",
            user_code: "K7M2-P9QX",
            device_name: "MacBook-Pro.local",
            callback_host: "127.0.0.1:54321",
            expires_in_seconds: 582,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const reqInfo = await spotwayApi.getCliAuthRequest("req_abc");
    expect(reqInfo).toEqual({
      status: "pending",
      user_code: "K7M2-P9QX",
      device_name: "MacBook-Pro.local",
      callback_host: "127.0.0.1:54321",
      expires_in_seconds: 582,
    });
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/v1\/auth\/cli\/requests\/req_abc$/);
    expect(fetchMock.mock.calls[0][1].credentials).toBe("include");

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          code: 0,
          msg: "",
          data: { redirect_url: "http://127.0.0.1:54321/callback?code=c1&state=s1" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const approved = await spotwayApi.approveCliAuthRequest("req_abc");
    expect(approved.redirect_url).toBe("http://127.0.0.1:54321/callback?code=c1&state=s1");
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/api\/v1\/auth\/cli\/requests\/req_abc\/approve$/);
    expect(fetchMock.mock.calls[1][1].method).toBe("POST");
    expect(fetchMock.mock.calls[1][1].credentials).toBe("include");

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          code: 0,
          msg: "",
          data: { status: "denied" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const denied = await spotwayApi.denyCliAuthRequest("req_abc");
    expect(denied).toEqual({ status: "denied" });
    expect(fetchMock.mock.calls[2][0]).toMatch(/\/api\/v1\/auth\/cli\/requests\/req_abc\/deny$/);
    expect(fetchMock.mock.calls[2][1].method).toBe("POST");
    expect(fetchMock.mock.calls[2][1].credentials).toBe("include");
  });
});
