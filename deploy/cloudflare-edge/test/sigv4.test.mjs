import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { awsUriEncode, verifyPresignedS3Request } from "../src/sigv4.js";
import worker from "../src/worker.js";

const textEncoder = new TextEncoder();

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest("SHA-256", textEncoder.encode(str));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacRaw(key, msg) {
  const k = await crypto.subtle.importKey(
    "raw",
    typeof key === "string" ? textEncoder.encode(key) : key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, textEncoder.encode(msg)));
}

async function signTestUrl({
  baseEndpoint = "https://spotway.app/media",
  bucket = "spotway-media",
  key = "01950000-0000-7000-8000-000000000001/01950000-0000-7000-8000-000000000002.jpg",
  accessKeyId = "test-access-key",
  secretAccessKey = "test-secret-key-32-bytes-long-xyz",
  region = "auto",
  amzDate = "20261210T020000Z",
  expires = 21600,
}) {
  const dateStamp = amzDate.slice(0, 8);
  const url = new URL(`${baseEndpoint.replace(/\/+$/, "")}/${bucket}/${key}`);
  const params = new Map([
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${accessKeyId}/${dateStamp}/${region}/s3/aws4_request`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(expires)],
    ["X-Amz-SignedHeaders", "host"],
    ["x-id", "GetObject"],
  ]);

  const sortedQuery = [...params.entries()]
    .map(([k, v]) => [awsUriEncode(k), awsUriEncode(v)])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");

  const canonicalRequest = [
    "GET",
    url.pathname,
    sortedQuery,
    `host:${url.host}\n`,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    `${dateStamp}/${region}/s3/aws4_request`,
    await sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = await hmacRaw(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = await hmacRaw(kDate, region);
  const kService = await hmacRaw(kRegion, "s3");
  const kSigning = await hmacRaw(kService, "aws4_request");
  const sigBytes = await hmacRaw(kSigning, stringToSign);
  const signature = Array.from(sigBytes, (b) => b.toString(16).padStart(2, "0")).join("");

  return `${url.origin}${url.pathname}?${sortedQuery}&X-Amz-Signature=${signature}`;
}

describe("verifyPresignedS3Request", () => {
  const baseCfg = {
    accessKeyId: "test-access-key",
    secretAccessKey: "test-secret-key-32-bytes-long-xyz",
    region: "auto",
    bucket: "spotway-media",
    mediaPathPrefix: "/media",
    nowMs: Date.parse("2026-12-10T02:05:00Z"),
  };

  it("accepts a valid SigV4 presigned GET URL and returns the R2 object key", async () => {
    const signedUrl = await signTestUrl({});
    const req = new Request(signedUrl, { method: "GET" });
    const res = await verifyPresignedS3Request(req, baseCfg);
    assert.deepEqual(res, {
      ok: true,
      objectKey: "01950000-0000-7000-8000-000000000001/01950000-0000-7000-8000-000000000002.jpg",
    });
  });

  it("rejects tampered signature", async () => {
    const signedUrl = await signTestUrl({});
    const tampered = signedUrl.replace(/X-Amz-Signature=[0-9a-f]/, "X-Amz-Signature=0");
    const res = await verifyPresignedS3Request(new Request(tampered), baseCfg);
    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
  });

  it("rejects tampered object key", async () => {
    const signedUrl = await signTestUrl({});
    const tampered = signedUrl.replace(".jpg", ".png");
    const res = await verifyPresignedS3Request(new Request(tampered), baseCfg);
    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
  });

  it("rejects expired signature", async () => {
    const signedUrl = await signTestUrl({ expires: 60 });
    const res = await verifyPresignedS3Request(new Request(signedUrl), {
      ...baseCfg,
      nowMs: Date.parse("2026-12-10T02:02:00Z"),
    });
    assert.equal(res.ok, false);
    assert.equal(res.reason, "signature_expired");
  });

  it("rejects wrong bucket and path traversal", async () => {
    const signedUrl = await signTestUrl({ bucket: "other-bucket" });
    const res = await verifyPresignedS3Request(new Request(signedUrl), baseCfg);
    assert.equal(res.ok, false);
    assert.equal(res.reason, "invalid_bucket_or_key");

    const traversal = new Request(
      "https://spotway.app/media/spotway-media/..%2Fsecret.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256",
    );
    const travRes = await verifyPresignedS3Request(traversal, baseCfg);
    assert.equal(travRes.ok, false);
    assert.equal(travRes.reason, "invalid_bucket_or_key");
  });

  it("serves R2 object through worker on valid /media/* request", async () => {
    const signedUrl = await signTestUrl({
      amzDate: new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z",
    });
    const fakeBody = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const env = {
      S3_ACCESS_KEY_ID: baseCfg.accessKeyId,
      S3_SECRET_ACCESS_KEY: baseCfg.secretAccessKey,
      S3_REGION: "auto",
      S3_BUCKET: "spotway-media",
      MEDIA_PATH_PREFIX: "/media",
      MEDIA_BUCKET: {
        async get(key) {
          assert.equal(
            key,
            "01950000-0000-7000-8000-000000000001/01950000-0000-7000-8000-000000000002.jpg",
          );
          return {
            body: fakeBody,
            httpEtag: '"etag-123"',
            writeHttpMetadata(h) {
              h.set("content-type", "image/jpeg");
            },
          };
        },
      },
    };

    const resp = await worker.fetch(new Request(signedUrl), env);
    assert.equal(resp.status, 200);
    assert.equal(resp.headers.get("content-type"), "image/jpeg");
    assert.equal(resp.headers.get("etag"), '"etag-123"');
    assert.equal(resp.headers.get("x-content-type-options"), "nosniff");
    const bytes = new Uint8Array(await resp.arrayBuffer());
    assert.deepEqual(bytes, fakeBody);
  });

  it("accepts a real presigned URL emitted by SpotWay Go aws-sdk-go-v2 S3ObjectStore", async () => {
    const goGeneratedUrl =
      "https://spotway.app/media/spotway-media/trip-1/abc.webp?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAEXAMPLE%2F20261210%2Fauto%2Fs3%2Faws4_request&X-Amz-Date=20261210T023826Z&X-Amz-Expires=21600&X-Amz-SignedHeaders=host&x-id=GetObject&X-Amz-Signature=dedbf5eeeb5b3a735016f49d325326561cc0d0a5e99b3c04a7c3f769af56f3ea";
    const res = await verifyPresignedS3Request(new Request(goGeneratedUrl), {
      accessKeyId: "AKIAEXAMPLE",
      secretAccessKey: "SECRETEXAMPLE",
      region: "auto",
      bucket: "spotway-media",
      mediaPathPrefix: "/media",
      nowMs: Date.parse("2026-12-10T02:40:00Z"),
    });
    assert.deepEqual(res, { ok: true, objectKey: "trip-1/abc.webp" });
  });

  it("injects EDGE_SHARED_SECRET and strips forged client header on /api/* proxy", async () => {
    const originalFetch = globalThis.fetch;
    let capturedRequest = null;
    globalThis.fetch = async (req) => {
      capturedRequest = req;
      return new Response(null, {
        status: 302,
        headers: {
          location: "https://github.com/login/oauth/authorize",
          "set-cookie": "spotway_oauth_state=abc; Path=/api/v1/auth/github/callback; HttpOnly; Secure; SameSite=Lax",
        },
      });
    };

    try {
      const incoming = new Request("https://spotway.app/api/v1/auth/github/login?redirect=%2F", {
        method: "GET",
        headers: {
          "x-edge-secret": "attacker-forged-header",
        },
      });
      const resp = await worker.fetch(incoming, {
        API_ORIGIN: "https://spotway-api-x8k2.fly.dev",
        EDGE_SHARED_SECRET: "real-edge-secret-token",
      });

      assert.equal(resp.status, 302);
      assert.equal(resp.headers.get("location"), "https://github.com/login/oauth/authorize");
      assert.ok(resp.headers.get("set-cookie")?.includes("spotway_oauth_state=abc"));
      assert.equal(
        capturedRequest.url,
        "https://spotway-api-x8k2.fly.dev/api/v1/auth/github/login?redirect=%2F",
      );
      assert.equal(capturedRequest.headers.get("x-edge-secret"), "real-edge-secret-token");
      assert.equal(capturedRequest.headers.get("x-forwarded-host"), "spotway.app");
      assert.equal(capturedRequest.headers.get("x-forwarded-proto"), "https");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("overwrites forged X-Edge-Client-IP with CF-Connecting-IP and preserves Authorization on /api/* proxy", async () => {
    const originalFetch = globalThis.fetch;
    const capturedRequests = [];
    globalThis.fetch = async (req) => {
      capturedRequests.push(req);
      return new Response(JSON.stringify({ code: 0, msg: "", data: {} }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    try {
      const incoming = new Request("https://spotway.app/api/v1/auth/cli/sessions", {
        method: "GET",
        headers: {
          "x-edge-client-ip": "198.51.100.99",
          "cf-connecting-ip": "203.0.113.42",
          authorization: "Bearer spw_testtokenvalue",
        },
      });
      const resp = await worker.fetch(incoming, {
        API_ORIGIN: "https://spotway-api-x8k2.fly.dev",
        EDGE_SHARED_SECRET: "real-edge-secret-token",
      });

      assert.equal(resp.status, 200);
      assert.equal(capturedRequests.length, 1);
      assert.equal(capturedRequests[0].headers.get("x-edge-client-ip"), "203.0.113.42");
      assert.equal(capturedRequests[0].headers.get("authorization"), "Bearer spw_testtokenvalue");

      const withoutCfIp = new Request("https://spotway.app/api/v1/auth/cli/sessions", {
        method: "GET",
        headers: {
          "x-edge-client-ip": "198.51.100.99",
        },
      });
      await worker.fetch(withoutCfIp, {
        API_ORIGIN: "https://spotway-api-x8k2.fly.dev",
        EDGE_SHARED_SECRET: "real-edge-secret-token",
      });

      assert.equal(capturedRequests.length, 2);
      assert.equal(capturedRequests[1].headers.get("x-edge-client-ip"), null);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
