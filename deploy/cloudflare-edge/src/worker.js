import { verifyPresignedS3Request } from "./sigv4.js";

async function handleApiProxy(request, env) {
  const apiOrigin = (env.API_ORIGIN || "").replace(/\/+$/, "");
  if (!apiOrigin) {
    return new Response("API_ORIGIN is not configured", { status: 502 });
  }

  const incomingUrl = new URL(request.url);
  const upstreamUrl = new URL(incomingUrl.pathname + incomingUrl.search, apiOrigin);

  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.delete("x-edge-secret");
  headers.delete("x-edge-client-ip");
  const clientIp = request.headers.get("cf-connecting-ip");
  if (clientIp) {
    headers.set("x-edge-client-ip", clientIp);
  }
  headers.set("x-forwarded-host", incomingUrl.host);
  headers.set("x-forwarded-proto", incomingUrl.protocol.replace(/:$/, ""));
  if (env.EDGE_SHARED_SECRET) {
    headers.set("x-edge-secret", env.EDGE_SHARED_SECRET);
  }

  const method = request.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";

  const upstreamRequest = new Request(upstreamUrl.toString(), {
    method,
    headers,
    body: hasBody ? request.body : undefined,
    redirect: "manual",
  });

  const upstreamResponse = await fetch(upstreamRequest);
  return new Response(upstreamResponse.body, {
    status: upstreamResponse.status,
    statusText: upstreamResponse.statusText,
    headers: upstreamResponse.headers,
  });
}

async function handleMediaProxy(request, env) {
  const verification = await verifyPresignedS3Request(request, {
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    region: env.S3_REGION || "auto",
    bucket: env.S3_BUCKET || "spotway-media",
    mediaPathPrefix: env.MEDIA_PATH_PREFIX || "/media",
  });

  if (!verification.ok) {
    return new Response(`Forbidden (${verification.reason})`, {
      status: verification.status,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }

  if (!env.MEDIA_BUCKET) {
    return new Response("MEDIA_BUCKET R2 binding is not configured", { status: 500 });
  }

  const object = await env.MEDIA_BUCKET.get(verification.objectKey, {
    onlyIf: request.headers,
  });
  if (!object) {
    return new Response("Not Found", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  if (object.httpEtag) {
    headers.set("etag", object.httpEtag);
  }
  headers.set("cache-control", "private, max-age=3600");
  headers.set("x-content-type-options", "nosniff");
  headers.set("content-disposition", "inline");

  // Conditional request matched (R2 returns R2Object without body)
  if (!("body" in object) || object.body === null) {
    return new Response(null, { status: 304, headers });
  }

  return new Response(request.method.toUpperCase() === "HEAD" ? null : object.body, {
    status: 200,
    headers,
  });
}

const AMAP_PROXY_PREFIX = "/_AMapService";

function resolveAmapUpstreamOrigin(subPath) {
  if (subPath === "/v4/map/styles" || subPath.startsWith("/v4/map/styles/")) {
    return "https://webapi.amap.com";
  }
  if (subPath === "/v3/vectormap" || subPath.startsWith("/v3/vectormap/")) {
    return "https://fmap01.amap.com";
  }
  return "https://restapi.amap.com";
}

async function handleAmapServiceProxy(request, env) {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD" && method !== "POST") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { allow: "GET, HEAD, POST" },
    });
  }

  const securityCode = (env.AMAP_WEB_JS_SECURITY_CODE || "").trim();
  if (!securityCode) {
    return new Response("AMAP_WEB_JS_SECURITY_CODE is not configured", { status: 502 });
  }

  const incomingUrl = new URL(request.url);
  const subPath = incomingUrl.pathname.slice(AMAP_PROXY_PREFIX.length);
  if (!subPath.startsWith("/") || subPath === "/") {
    return new Response("Not Found", { status: 404 });
  }

  let decodedSubPath;
  try {
    decodedSubPath = decodeURIComponent(subPath);
  } catch {
    return new Response("Bad Request", { status: 400 });
  }
  if (decodedSubPath.includes("..") || decodedSubPath.includes("\\")) {
    return new Response("Bad Request", { status: 400 });
  }

  const upstreamOrigin = resolveAmapUpstreamOrigin(subPath);
  const upstreamUrl = new URL(subPath, upstreamOrigin);
  for (const [k, v] of incomingUrl.searchParams.entries()) {
    if (k.toLowerCase() === "jscode") continue;
    upstreamUrl.searchParams.append(k, v);
  }
  upstreamUrl.searchParams.set("jscode", securityCode);

  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.delete("cookie");
  headers.delete("authorization");
  headers.delete("x-edge-secret");
  headers.delete("x-edge-client-ip");

  const hasBody = method !== "GET" && method !== "HEAD";
  const upstreamRequest = new Request(upstreamUrl.toString(), {
    method,
    headers,
    body: hasBody ? request.body : undefined,
    redirect: "manual",
  });

  const upstreamResponse = await fetch(upstreamRequest);
  return new Response(upstreamResponse.body, {
    status: upstreamResponse.status,
    statusText: upstreamResponse.statusText,
    headers: upstreamResponse.headers,
  });
}

const worker = {
  async fetch(request, env) {
    const url = new URL(request.url);
    const mediaPrefix = (env.MEDIA_PATH_PREFIX || "/media").replace(/\/+$/, "");

    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      return handleApiProxy(request, env);
    }

    if (url.pathname.startsWith(`${AMAP_PROXY_PREFIX}/`)) {
      return handleAmapServiceProxy(request, env);
    }

    if (mediaPrefix && url.pathname.startsWith(`${mediaPrefix}/`)) {
      return handleMediaProxy(request, env);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response("Not Found", { status: 404 });
  },
};

export default worker;
