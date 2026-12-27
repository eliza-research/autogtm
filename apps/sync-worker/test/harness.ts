import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import {
  DEFAULT_SYNC_HOST,
  handleSyncRequest,
  ProjectSyncDO,
  type DurableObjectNamespaceLike,
  type DurableObjectStateLike,
  type HibernatedWebSocket,
  type R2BucketLike,
  type R2ObjectBodyLike,
  type SqlExecutor,
  type SqlValue,
  type SyncWorkerEnv,
  type WebSocketPairFactory,
} from "../src/index.ts";

function createSqliteExecutor(): SqlExecutor {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query: string, ...bindings: readonly SqlValue[]) {
      const stmt = db.prepare(query);
      const args = bindings as SQLInputValue[];
      const normalized = query.trim().toUpperCase();
      if (normalized.startsWith("SELECT") || normalized.includes("RETURNING")) {
        const rows = stmt.all(...args) as Record<string, unknown>[];
        return {
          toArray() {
            return rows;
          },
        };
      }
      stmt.run(...args);
      return {
        toArray() {
          return [];
        },
      };
    },
  };
}

export interface MockSocket extends HibernatedWebSocket {
  readonly sent: string[];
  closed: boolean;
}

function createMockSocket(): MockSocket {
  const socket: MockSocket = {
    sent: [],
    closed: false,
    send(message: string | ArrayBuffer) {
      socket.sent.push(typeof message === "string" ? message : new TextDecoder().decode(message));
    },
    close() {
      socket.closed = true;
    },
  };
  return socket;
}

function createMockWsFactory(): {
  readonly factory: WebSocketPairFactory;
  readonly clients: MockSocket[];
  readonly servers: MockSocket[];
} {
  const clients: MockSocket[] = [];
  const servers: MockSocket[] = [];
  return {
    clients,
    servers,
    factory: {
      create() {
        const client = createMockSocket();
        const server = createMockSocket();
        clients.push(client);
        servers.push(server);
        return [client, server] as const;
      },
      upgradeResponse() {
        return new Response(null, { status: 200, headers: { "x-ws-upgraded": "1" } });
      },
    },
  };
}

function createMemoryR2(): R2BucketLike & { readonly objects: Map<string, { bytes: Uint8Array; contentType: string }> } {
  const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
  return {
    objects,
    async put(key, value, options) {
      let bytes: Uint8Array;
      if (typeof value === "string") {
        bytes = new TextEncoder().encode(value);
      } else if (value instanceof Uint8Array) {
        bytes = new Uint8Array(value);
      } else if (value instanceof ArrayBuffer) {
        bytes = new Uint8Array(value);
      } else {
        const chunks: Uint8Array[] = [];
        const reader = value.getReader();
        for (;;) {
          const step = await reader.read();
          if (step.done) break;
          chunks.push(step.value);
        }
        const total = chunks.reduce((sum, part) => sum + part.byteLength, 0);
        bytes = new Uint8Array(total);
        let offset = 0;
        for (const part of chunks) {
          bytes.set(part, offset);
          offset += part.byteLength;
        }
      }
      objects.set(key, {
        bytes,
        contentType: options?.httpMetadata?.contentType ?? "application/octet-stream",
      });
    },
    get(key): Promise<R2ObjectBodyLike | null> {
      const entry = objects.get(key);
      if (!entry) return Promise.resolve(null);
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(entry.bytes);
          controller.close();
        },
      });
      return Promise.resolve({
        body,
        size: entry.bytes.byteLength,
        httpMetadata: { contentType: entry.contentType },
      });
    },
  };
}

export interface TestHarness {
  readonly env: SyncWorkerEnv;
  readonly r2: ReturnType<typeof createMemoryR2>;
  readonly getDO: (projectId: string) => ProjectSyncDO;
  readonly getSockets: (projectId: string) => readonly MockSocket[];
  readonly advanceClock: (deltaMs: number) => void;
  readonly request: (path: string, init?: RequestInit) => Promise<Response>;
}

export function createHarness(initialTimeMs = 1_750_000_000_000): TestHarness {
  let nowMs = initialTimeMs;
  const r2 = createMemoryR2();
  const instances = new Map<string, ProjectSyncDO>();
  const socketsByProject = new Map<string, MockSocket[]>();

  function ensureProjectDO(projectId: string): ProjectSyncDO {
    const existing = instances.get(projectId);
    if (existing) return existing;
    const wsSockets: MockSocket[] = [];
    socketsByProject.set(projectId, wsSockets);
    const mockWs = createMockWsFactory();
    const state: DurableObjectStateLike = {
      storage: { sql: createSqliteExecutor() },
      acceptWebSocket(ws) {
        wsSockets.push(ws as MockSocket);
      },
      getWebSockets() {
        return wsSockets.filter((socket) => !socket.closed);
      },
    };
    const instance = new ProjectSyncDO(state, undefined, {
      now: () => nowMs,
      wsFactory: mockWs.factory,
    });
    instances.set(projectId, instance);
    return instance;
  }

  const namespace: DurableObjectNamespaceLike = {
    idFromName(name: string) {
      return name;
    },
    get(id: unknown) {
      const projectId = String(id);
      const instance = ensureProjectDO(projectId);
      return {
        fetch(input: Request | string, init?: RequestInit) {
          const req = typeof input === "string" ? new Request(input, init) : input;
          return instance.fetch(req);
        },
      };
    },
  };

  const env: SyncWorkerEnv = {
    PROJECT_SYNC: namespace,
    AUTOGTM_BLOBS: r2,
  };

  return {
    env,
    r2,
    getDO(projectId: string) {
      return ensureProjectDO(projectId);
    },
    getSockets(projectId: string) {
      return socketsByProject.get(projectId) ?? [];
    },
    advanceClock(deltaMs: number) {
      nowMs += deltaMs;
    },
    request(path: string, init?: RequestInit) {
      return handleSyncRequest(new Request(`${DEFAULT_SYNC_HOST}${path}`, init), env);
    },
  };
}
