// spec/engine/index.md, "Story: Enforce outreach safety"
import {
  extractBearerToken,
  isRecord,
  isValidSha256Hex,
  parseEdgeEventRequest,
  parseEdgeRegisterRequest,
  parseLeaseAcquireRequest,
  parseLeaseReleaseRequest,
  parseLeaseRenewRequest,
  parsePushRequest,
  sha256Hex,
  type WsHeadNotification,
  type WsLeaseNotification,
  type WsSuppressNotification,
} from "./protocol.ts";
import { ProjectSyncStore, type SqlExecutor } from "./store.ts";

export interface HibernatedWebSocket {
  send(message: string | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
}

export interface DurableObjectStorageLike {
  readonly sql: SqlExecutor;
}

export interface DurableObjectStateLike {
  readonly storage: DurableObjectStorageLike;
  acceptWebSocket(ws: HibernatedWebSocket, tags?: readonly string[]): void;
  getWebSockets(tag?: string): readonly HibernatedWebSocket[];
  blockConcurrencyWhile?<T>(callback: () => Promise<T>): Promise<T>;
}

export interface DurableObjectStubLike {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStubLike;
}

export interface SyncWorkerEnv {
  readonly PROJECT_SYNC: DurableObjectNamespaceLike;
}

export interface WebSocketPairFactory {
  create(): readonly [HibernatedWebSocket, HibernatedWebSocket];
  upgradeResponse(client: HibernatedWebSocket): Response;
}

interface WorkersWebSocketPairCtor {
  new (): Record<number, HibernatedWebSocket>;
}

interface WorkersResponseInit extends ResponseInit {
  readonly webSocket?: HibernatedWebSocket;
}

function getWorkersWebSocketPair(): WebSocketPairFactory | null {
  const candidate = (globalThis as Record<string, unknown>).WebSocketPair;
  if (typeof candidate !== "function") return null;
  const Ctor = candidate as WorkersWebSocketPairCtor;
  return {
    create() {
      const pair = new Ctor();
      const client = pair[0];
      const server = pair[1];
      if (!client || !server) {
        throw new Error("WebSocketPair did not initialize endpoints");
      }
      return [client, server] as const;
    },
    upgradeResponse(client) {
      const init: WorkersResponseInit = { status: 101, webSocket: client };
      return new Response(null, init);
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function unauthorized(): Response {
  return jsonResponse({ ok: false, error: "unauthorized" }, 401);
}

async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return (await request.json()) as unknown;
  } catch {
    return null;
  }
}

export class ProjectSyncDO {
  readonly #state: DurableObjectStateLike;
  readonly #store: ProjectSyncStore;
  readonly #now: () => number;
  readonly #wsFactory: WebSocketPairFactory | null;

  constructor(
    state: DurableObjectStateLike,
    _env?: SyncWorkerEnv,
    options?: { readonly now?: () => number; readonly wsFactory?: WebSocketPairFactory },
  ) {
    this.#state = state;
    this.#store = new ProjectSyncStore(state.storage.sql);
    this.#now = options?.now ?? (() => Date.now());
    this.#wsFactory = options?.wsFactory ?? getWorkersWebSocketPair();
  }

  #broadcast(message: WsHeadNotification | WsLeaseNotification | WsSuppressNotification): void {
    const encoded = JSON.stringify(message);
    for (const socket of this.#state.getWebSockets()) {
      try {
        socket.send(encoded);
      } catch {
        socket.close(1011, "broadcast_failed");
      }
    }
  }

  async #readKey(request: Request): Promise<string | Response> {
    const token = extractBearerToken(request.headers.get("authorization"));
    const tokenHash = token ? await sha256Hex(token) : null;
    return tokenHash && this.#store.acceptsKey(tokenHash) ? tokenHash : unauthorized();
  }

  async #authenticateEdge(request: Request): Promise<Response | null> {
    const token = extractBearerToken(request.headers.get("authorization"));
    if (!token) return unauthorized();
    const tokenHash = await sha256Hex(token);
    if (!this.#store.verifyEdgeAuth(tokenHash)) return unauthorized();
    return null;
  }

  #readDeviceHeader(request: Request): string | null {
    const neutral = request.headers.get("x-sync-device")?.trim();
    if (neutral && neutral.length > 0) return neutral;
    const legacy = request.headers.get("x-autogtm-device")?.trim();
    return legacy && legacy.length > 0 ? legacy : null;
  }

  #readEdgeHashHeader(request: Request): string | null {
    const neutral = request.headers.get("x-sync-edge-hash")?.trim();
    if (neutral && neutral.length > 0) return neutral;
    const legacy = request.headers.get("x-autogtm-edge-hash")?.trim();
    return legacy && legacy.length > 0 ? legacy : null;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const projectId = request.headers.get("x-autogtm-project") ?? url.searchParams.get("projectId") ?? "";

    if (pathname === "/push") {
      if (request.method !== "POST") {
        return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
      }
      const key = await this.#readKey(request);
      if (key instanceof Response) return key;
      const edgeHash = this.#readEdgeHashHeader(request);
      if (edgeHash && !isValidSha256Hex(edgeHash)) return jsonResponse({ ok: false, error: "invalid_edge_hash" }, 400);
      const body = await readJsonBody(request);
      const parsed = parsePushRequest(body, this.#readDeviceHeader(request));
      if (!parsed) {
        return jsonResponse({ ok: false, error: "invalid_push_payload" }, 400);
      }
      if (!this.#store.claimKey(key)) return unauthorized();
      if (edgeHash) this.#store.setEdgeAuthHash(edgeHash);
      const result = this.#store.pushOps(parsed.ops, this.#now());
      if (result.newSuppressions.length > 0) {
        this.#broadcast({
          type: "suppress",
          projectId,
          headSeq: result.response.headSeq,
          targetHashes: result.newSuppressions,
        });
      }
      if (result.response.accepted > 0) {
        this.#broadcast({ type: "head", headSeq: result.response.headSeq, projectId });
      }
      return jsonResponse(result.response, 200);
    }

    if (pathname === "/pull") {
      if (request.method !== "GET") {
        return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
      }
      const key = await this.#readKey(request);
      if (key instanceof Response) return key;
      const sinceParam = url.searchParams.get("since");
      const limitParam = url.searchParams.get("limit");
      const sinceSuppressionParam = url.searchParams.get("sinceSuppressionSeq");
      const since = sinceParam !== null ? Number.parseInt(sinceParam, 10) : 0;
      const limit = limitParam !== null ? Number.parseInt(limitParam, 10) : undefined;
      const sinceSuppressionSeq =
        sinceSuppressionParam !== null ? Number.parseInt(sinceSuppressionParam, 10) : undefined;
      return jsonResponse(
        this.#store.pull(projectId, since, limit, this.#now(), sinceSuppressionSeq),
        200,
      );
    }

    if (pathname === "/edge/register") {
      if (request.method !== "POST") {
        return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
      }
      const key = await this.#readKey(request);
      if (key instanceof Response) return key;
      const headerHash = this.#readEdgeHashHeader(request);
      if (headerHash && !isValidSha256Hex(headerHash)) return jsonResponse({ ok: false, error: "invalid_edge_hash" }, 400);
      const parsed = headerHash ? { edgeAuthHash: headerHash } : parseEdgeRegisterRequest(await readJsonBody(request));
      const resolvedHash = parsed?.edgeAuthHash ?? (parsed?.edgeToken ? await sha256Hex(parsed.edgeToken) : null);
      if (!resolvedHash) {
        return jsonResponse({ ok: false, error: "invalid_edge_register_payload" }, 400);
      }
      if (!this.#store.claimKey(key)) return unauthorized();
      this.#store.setEdgeAuthHash(resolvedHash);
      return jsonResponse({ ok: true, edgeRegistered: true }, 200);
    }

    if (pathname === "/edge/events") {
      if (request.method !== "POST") {
        return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
      }
      const authError = await this.#authenticateEdge(request);
      if (authError) return authError;
      const parsed = parseEdgeEventRequest(await readJsonBody(request));
      if (!parsed) {
        return jsonResponse({ ok: false, error: "invalid_edge_event" }, 400);
      }
      const result = this.#store.applyEdgeEvent(parsed, this.#now());
      if (result.newSuppressions.length > 0) {
        this.#broadcast({
          type: "suppress",
          projectId,
          headSeq: result.response.headSeq,
          targetHashes: result.newSuppressions,
        });
      }
      if (result.opAccepted) {
        this.#broadcast({ type: "head", headSeq: result.response.headSeq, projectId });
      }
      return jsonResponse(result.response, 200);
    }

    if (pathname === "/leases/acquire") {
      if (request.method !== "POST") {
        return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
      }
      const key = await this.#readKey(request);
      if (key instanceof Response) return key;
      const parsed = parseLeaseAcquireRequest(await readJsonBody(request));
      if (!parsed) {
        return jsonResponse({ ok: false, error: "invalid_lease_payload" }, 400);
      }
      if (!this.#store.claimKey(key)) return unauthorized();
      const result = this.#store.acquireLease(parsed, this.#now());
      if (result.ok) {
        this.#broadcast({
          type: "lease",
          projectId,
          targetKey: result.lease.targetKey,
          lease: result.lease,
        });
        return jsonResponse({ ok: true, lease: result.lease }, 200);
      }
      if (result.status === 403) {
        return jsonResponse({ ok: false, error: result.error, targetKey: result.targetKey }, 403);
      }
      return jsonResponse({ ok: false, error: result.error, lease: result.lease }, 409);
    }

    if (pathname === "/leases/renew") {
      if (request.method !== "POST") {
        return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
      }
      const key = await this.#readKey(request);
      if (key instanceof Response) return key;
      const parsed = parseLeaseRenewRequest(await readJsonBody(request));
      if (!parsed) {
        return jsonResponse({ ok: false, error: "invalid_lease_payload" }, 400);
      }
      const result = this.#store.renewLease(parsed, this.#now());
      if (result.ok) {
        return jsonResponse({ ok: true, lease: result.lease }, 200);
      }
      return jsonResponse({ ok: false, error: result.error, lease: result.lease }, 409);
    }

    if (pathname === "/leases/release") {
      if (request.method !== "POST") {
        return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
      }
      const key = await this.#readKey(request);
      if (key instanceof Response) return key;
      const parsed = parseLeaseReleaseRequest(await readJsonBody(request));
      if (!parsed) {
        return jsonResponse({ ok: false, error: "invalid_lease_payload" }, 400);
      }
      const result = this.#store.releaseLease(parsed);
      if (result.ok) {
        this.#broadcast({
          type: "lease",
          projectId,
          targetKey: parsed.targetKey,
          lease: null,
        });
        return jsonResponse({ ok: true }, 200);
      }
      return jsonResponse({ ok: false, error: result.error, lease: result.lease }, 409);
    }

    if (pathname === "/ws") {
      if (request.method !== "GET") {
        return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
      }
      const key = await this.#readKey(request);
      if (key instanceof Response) return key;
      if (!this.#store.hasKey()) return jsonResponse({ ok: false, error: "project_has_no_key_yet" }, 409);
      const upgradeHeader = request.headers.get("upgrade");
      if (!upgradeHeader || upgradeHeader.toLowerCase() !== "websocket") {
        return jsonResponse({ ok: false, error: "websocket_upgrade_required" }, 426);
      }
      if (!this.#wsFactory) {
        return jsonResponse({ ok: false, error: "websocket_unavailable" }, 501);
      }
      const [client, server] = this.#wsFactory.create();
      this.#state.acceptWebSocket(server);
      return this.#wsFactory.upgradeResponse(client);
    }

    return jsonResponse({ ok: false, error: "not_found" }, 404);
  }

  webSocketMessage(ws: HibernatedWebSocket, message: string | ArrayBuffer): void {
    if (typeof message !== "string") return;
    try {
      const parsed = JSON.parse(message) as unknown;
      if (isRecord(parsed) && parsed.type === "ping") {
        ws.send(JSON.stringify({ type: "pong", headSeq: this.#store.getHeadSeq() }));
      }
    } catch {
      ws.send(JSON.stringify({ type: "error", error: "invalid_json" }));
    }
  }

  webSocketClose(ws: HibernatedWebSocket, code: number, reason: string, _wasClean: boolean): void {
    ws.close(code, reason);
  }

  webSocketError(ws: HibernatedWebSocket, _error: unknown): void {
    ws.close(1011, "websocket_error");
  }
}
