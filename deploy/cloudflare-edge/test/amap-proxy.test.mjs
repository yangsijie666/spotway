import assert from "node:assert/strict";
import { describe, it } from "node:test";
import worker from "../src/worker.js";

describe("Cloudflare Edge /_AMapService/* security proxy", () => {
  it("routes /_AMapService/v4/map/styles to webapi.amap.com and injects jscode while stripping cookies", async () => {
    const originalFetch = globalThis.fetch;
    let captured = null;
    globalThis.fetch = async (req) => {
      captured = req;
      return new Response(JSON.stringify({ status: "1" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    try {
      const req = new Request(
        "https://spotway.app/_AMapService/v4/map/styles?key=pub-key&jscode=forged&styleid=normal",
        {
          method: "GET",
          headers: {
            cookie: "spotway_session=secret-cookie",
            authorization: "Bearer spw_secret",
          },
        },
      );
      const resp = await worker.fetch(req, {
        AMAP_WEB_JS_SECURITY_CODE: "server-jscode-123",
      });

      assert.equal(resp.status, 200);
      const upstream = new URL(captured.url);
      assert.equal(upstream.origin, "https://webapi.amap.com");
      assert.equal(upstream.pathname, "/v4/map/styles");
      assert.equal(upstream.searchParams.get("key"), "pub-key");
      assert.equal(upstream.searchParams.get("styleid"), "normal");
      assert.equal(upstream.searchParams.get("jscode"), "server-jscode-123");
      assert.equal(captured.headers.get("cookie"), null);
      assert.equal(captured.headers.get("authorization"), null);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("routes /_AMapService/v3/vectormap to fmap01.amap.com", async () => {
    const originalFetch = globalThis.fetch;
    let captured = null;
    globalThis.fetch = async (req) => {
      captured = req;
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    };

    try {
      const req = new Request(
        "https://spotway.app/_AMapService/v3/vectormap?x=10&y=20&z=11",
        { method: "GET" },
      );
      const resp = await worker.fetch(req, {
        AMAP_WEB_JS_SECURITY_CODE: "server-jscode-123",
      });

      assert.equal(resp.status, 200);
      const upstream = new URL(captured.url);
      assert.equal(upstream.origin, "https://fmap01.amap.com");
      assert.equal(upstream.pathname, "/v3/vectormap");
      assert.equal(upstream.searchParams.get("jscode"), "server-jscode-123");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("routes generic /_AMapService/* endpoints to restapi.amap.com", async () => {
    const originalFetch = globalThis.fetch;
    let captured = null;
    globalThis.fetch = async (req) => {
      captured = req;
      return new Response("{}", { status: 200 });
    };

    try {
      const req = new Request(
        "https://spotway.app/_AMapService/v3/config/district?keywords=beijing",
        { method: "GET" },
      );
      const resp = await worker.fetch(req, {
        AMAP_WEB_JS_SECURITY_CODE: "server-jscode-123",
      });

      assert.equal(resp.status, 200);
      const upstream = new URL(captured.url);
      assert.equal(upstream.origin, "https://restapi.amap.com");
      assert.equal(upstream.pathname, "/v3/config/district");
      assert.equal(upstream.searchParams.get("keywords"), "beijing");
      assert.equal(upstream.searchParams.get("jscode"), "server-jscode-123");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("returns 502 when AMAP_WEB_JS_SECURITY_CODE is missing and 400 on path traversal", async () => {
    const missingSecretResp = await worker.fetch(
      new Request("https://spotway.app/_AMapService/v4/map/styles"),
      {},
    );
    assert.equal(missingSecretResp.status, 502);

    const traversalResp = await worker.fetch(
      new Request("https://spotway.app/_AMapService/v3/..%2Fsecret"),
      { AMAP_WEB_JS_SECURITY_CODE: "server-jscode-123" },
    );
    assert.equal(traversalResp.status, 400);

    const badMethodResp = await worker.fetch(
      new Request("https://spotway.app/_AMapService/v4/map/styles", { method: "DELETE" }),
      { AMAP_WEB_JS_SECURITY_CODE: "server-jscode-123" },
    );
    assert.equal(badMethodResp.status, 405);
  });
});
