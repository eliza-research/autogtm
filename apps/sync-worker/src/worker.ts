// spec/engine/index.md, "Story: Configure composable project modules"
import {
  DEFAULT_SYNC_HOST,
  extractBearerToken,
  isValidProjectId,
  isValidSha256Hex,
  sha256Hex,
  SYNC_PROTOCOL_VERSION,
  SYNC_SERVICE_NAME,
  type HealthResponse,
} from "./protocol.ts";
import type { DurableObjectStubLike, SyncWorkerEnv } from "./project-sync-do.ts";

const LOCAL_ORIGIN_PATTERN = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/u;

function resolveCorsOrigin(origin: string | null, allowedOrigin?: string): string | null {
  if (!origin) return null;
  if (LOCAL_ORIGIN_PATTERN.test(origin)) return origin;
  if (origin === DEFAULT_SYNC_HOST) return origin;
  if (allowedOrigin && origin === allowedOrigin) return origin;
  return null;
}

function buildCorsHeaders(origin: string | null, allowedOrigin?: string): Record<string, string> {
  const matched = resolveCorsOrigin(origin, allowedOrigin);
  if (!matched) return {};
  return {
    "access-control-allow-origin": matched,
    "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
    "access-control-allow-headers": "Authorization, Content-Type, X-Sync-Device, X-Sync-Edge-Hash, X-AutoGTM-Device, X-AutoGTM-Edge-Hash",
    "access-control-max-age": "86400",
    vary: "Origin",
  };
}

function withHeaders(response: Response, extraHeaders: Record<string, string>): Response {
  if (response.status === 101) return response;
  const headers = new Headers(response.headers);
  headers.set("x-content-type-options", "nosniff");
  for (const [key, value] of Object.entries(extraHeaders)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonError(status: number, error: string, corsHeaders: Record<string, string>): Response {
  return withHeaders(
    new Response(JSON.stringify({ ok: false, error }), {
      status,
      headers: { "content-type": "application/json; charset=utf-8" },
    }),
    corsHeaders,
  );
}

function getProjectStub(env: SyncWorkerEnv, projectId: string): DurableObjectStubLike {
  const id = env.PROJECT_SYNC.idFromName(projectId);
  return env.PROJECT_SYNC.get(id);
}

async function authorizeAgainstDO(
  stub: DurableObjectStubLike,
  request: Request,
  projectId: string,
  claim: boolean,
): Promise<boolean> {
  const token = extractBearerToken(request.headers.get("authorization"));
  if (!token) return false;
  const tokenHash = await sha256Hex(token);
  const authRes = await stub.fetch("https://sync.internal/internal/auth", {
    method: "POST",
    headers: {
      "content-type": "application/json; charset=utf-8",
      "x-autogtm-project": projectId,
    },
    body: JSON.stringify({ tokenHash, claim }),
  });
  return authRes.status === 200;
}

async function handleBlobRoute(
  request: Request,
  env: SyncWorkerEnv,
  projectId: string,
  rawSha256: string,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  if (!isValidSha256Hex(rawSha256)) {
    return jsonError(400, "invalid_sha256", corsHeaders);
  }
  const expectedSha256 = rawSha256.toLowerCase();
  const stub = getProjectStub(env, projectId);
  const blobKey = `ws/${projectId}/${expectedSha256}`;

  if (request.method === "PUT") {
    const authorized = await authorizeAgainstDO(stub, request, projectId, true);
    if (!authorized) {
      return jsonError(401, "unauthorized", corsHeaders);
    }
    const bytes = new Uint8Array(await request.arrayBuffer());
    const actualSha256 = await sha256Hex(bytes);
    if (actualSha256 !== expectedSha256) {
      return jsonError(400, "sha256_mismatch", corsHeaders);
    }
    const contentType = request.headers.get("content-type") ?? "application/octet-stream";
    await env.AUTOGTM_BLOBS.put(blobKey, bytes, { httpMetadata: { contentType } });
    return withHeaders(
      new Response(
        JSON.stringify({ ok: true, sha256: expectedSha256, sizeBytes: bytes.byteLength }),
        {
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8" },
        },
      ),
      corsHeaders,
    );
  }

  if (request.method === "GET") {
    const authorized = await authorizeAgainstDO(stub, request, projectId, false);
    if (!authorized) {
      return jsonError(401, "unauthorized", corsHeaders);
    }
    const object = await env.AUTOGTM_BLOBS.get(blobKey);
    if (!object) {
      return jsonError(404, "blob_not_found", corsHeaders);
    }
    return withHeaders(
      new Response(object.body, {
        status: 200,
        headers: {
          "content-type": object.httpMetadata?.contentType ?? "application/octet-stream",
          etag: `"${expectedSha256}"`,
          "cache-control": "private, max-age=31536000, immutable",
        },
      }),
      corsHeaders,
    );
  }

  return jsonError(405, "method_not_allowed", corsHeaders);
}

async function forwardToProjectDO(
  request: Request,
  env: SyncWorkerEnv,
  projectId: string,
  subPath: string,
  search: string,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const stub = getProjectStub(env, projectId);
  const headers = new Headers(request.headers);
  headers.set("x-autogtm-project", projectId);
  const targetUrl = `https://sync.internal${subPath}${search}`;
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const body = hasBody ? await request.arrayBuffer() : null;
  const forwarded = new Request(targetUrl, {
    method: request.method,
    headers,
    body,
  });
  const response = await stub.fetch(forwarded);
  return withHeaders(response, corsHeaders);
}

export async function handleSyncRequest(request: Request, env: SyncWorkerEnv): Promise<Response> {
  const origin = request.headers.get("origin");
  const corsHeaders = buildCorsHeaders(origin, env.ALLOWED_ORIGIN);

  if (request.method === "OPTIONS") {
    return withHeaders(new Response(null, { status: 204 }), corsHeaders);
  }

  const url = new URL(request.url);
  const pathname = url.pathname;

  if (pathname === "/health") {
    if (request.method !== "GET") {
      return jsonError(405, "method_not_allowed", corsHeaders);
    }
    const payload: HealthResponse = {
      ok: true,
      service: SYNC_SERVICE_NAME,
      version: SYNC_PROTOCOL_VERSION,
    };
    return withHeaders(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8" },
      }),
      corsHeaders,
    );
  }

  const segments = pathname.split("/").filter((part) => part.length > 0);
  if (segments[0] !== "v2" || segments[1] !== "workspaces") {
    return jsonError(404, "not_found", corsHeaders);
  }

  const rawProjectId = segments[2];
  if (!rawProjectId) {
    return jsonError(404, "not_found", corsHeaders);
  }
  const projectId = decodeURIComponent(rawProjectId);
  if (!isValidProjectId(projectId)) {
    return jsonError(400, "invalid_project_id", corsHeaders);
  }

  const action = segments[3];
  if (action === "push" && segments.length === 4) {
    return forwardToProjectDO(request, env, projectId, "/push", url.search, corsHeaders);
  }
  if (action === "pull" && segments.length === 4) {
    return forwardToProjectDO(request, env, projectId, "/pull", url.search, corsHeaders);
  }
  if (action === "ws" && segments.length === 4) {
    return forwardToProjectDO(request, env, projectId, "/ws", url.search, corsHeaders);
  }
  if (action === "leases" && segments.length === 5) {
    const leaseOp = segments[4];
    if (leaseOp === "acquire" || leaseOp === "renew" || leaseOp === "release") {
      return forwardToProjectDO(request, env, projectId, `/leases/${leaseOp}`, url.search, corsHeaders);
    }
  }
  if (action === "edge" && segments.length === 5) {
    const edgeOp = segments[4];
    if (edgeOp === "register" || edgeOp === "events") {
      return forwardToProjectDO(request, env, projectId, `/edge/${edgeOp}`, url.search, corsHeaders);
    }
  }
  if (action === "blobs" && segments.length === 5) {
    const sha256 = segments[4];
    if (sha256) {
      return handleBlobRoute(request, env, projectId, sha256, corsHeaders);
    }
  }

  return jsonError(404, "not_found", corsHeaders);
}

export const syncWorker = {
  fetch(request: Request, env: SyncWorkerEnv): Promise<Response> {
    return handleSyncRequest(request, env);
  },
};
