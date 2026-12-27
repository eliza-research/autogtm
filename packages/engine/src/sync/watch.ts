// spec/engine/index.md, "Story: Configure composable project modules"
import { isJsonObject, readNonEmptyString, readNumber } from "../core/json.ts";
import type { SyncWatchFrame, SyncWatchSummary } from "../core/types.ts";

export interface SyncWebSocketLike {
  addEventListener(type: "open", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  addEventListener(type: "close", listener: () => void): void;
  addEventListener(type: "error", listener: () => void): void;
  close(): void;
}

export type SyncWebSocketFactory = (url: string, headers: Record<string, string>) => SyncWebSocketLike;

export interface SyncWatchOptions {
  syncUrl: string;
  projectId: string;
  authToken: string;
  deviceId: string;
  maxAttempts?: number;
  maxFrames?: number;
  signal?: AbortSignal;
  webSocketFactory?: SyncWebSocketFactory;
  waitForRetry?: (delayMs: number, attempt: number) => Promise<void>;
  onHead: (headSeq: number) => Promise<void>;
  onSuppress: (frame: { targetHash: string; reason: string; kind: string }) => Promise<void>;
  onLease?: (frame: {
    targetKey: string;
    lease: { ownerId: string; fencingToken: number; expiresAt: number } | null;
  }) => Promise<void>;
}

export function buildSyncWsUrl(syncUrl: string, projectId: string, authToken: string): string {
  const base = syncUrl.trim().replace(/\/+$/, "");
  const wsBase = base.startsWith("https://")
    ? `wss://${base.slice("https://".length)}`
    : base.startsWith("http://")
      ? `ws://${base.slice("http://".length)}`
      : base;
  return `${wsBase}/v2/workspaces/${encodeURIComponent(projectId)}/ws?token=${encodeURIComponent(authToken)}`;
}

export function parseSyncWatchFrame(raw: unknown): SyncWatchFrame | null {
  let obj: unknown = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!isJsonObject(obj)) {
    return null;
  }
  const type = readNonEmptyString(obj, "type");
  if (type === "head") {
    const headSeq = readNumber(obj, "headSeq");
    const projectId = readNonEmptyString(obj, "projectId");
    return {
      type: "head",
      ...(projectId ? { projectId } : {}),
      ...(headSeq !== undefined ? { headSeq } : {}),
    };
  }
  if (type === "suppress") {
    const rawHashes = Array.isArray(obj["targetHashes"])
      ? obj["targetHashes"].filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [];
    const singleHash = readNonEmptyString(obj, "targetHash") ?? readNonEmptyString(obj, "digest");
    const targetHash = singleHash ?? rawHashes[0];
    if (!targetHash) return null;
    const projectId = readNonEmptyString(obj, "projectId");
    const reason = readNonEmptyString(obj, "reason") ?? "stop";
    const kind = readNonEmptyString(obj, "kind") ?? "email";
    return {
      type: "suppress",
      ...(projectId ? { projectId } : {}),
      targetHash,
      ...(rawHashes.length > 0 ? { targetHashes: rawHashes } : { targetHashes: [targetHash] }),
      reason,
      kind,
    };
  }
  if (type === "lease") {
    const targetKey = readNonEmptyString(obj, "targetKey");
    if (!targetKey) return null;
    const rawLease = isJsonObject(obj["lease"]) ? obj["lease"] : null;
    const lease = rawLease
      ? {
          ownerId: readNonEmptyString(rawLease, "ownerId") ?? "",
          fencingToken: readNumber(rawLease, "fencingToken") ?? 1,
          expiresAt: readNumber(rawLease, "expiresAt") ?? 0,
        }
      : null;
    const projectId = readNonEmptyString(obj, "projectId");
    return {
      type: "lease",
      ...(projectId ? { projectId } : {}),
      targetKey,
      lease,
    };
  }
  return null;
}

export function computeReconnectDelayMs(attempt: number): number {
  const capped = Math.min(Math.max(1, attempt), 6);
  return Math.min(30_000, 500 * 2 ** (capped - 1));
}

function defaultWebSocketFactory(url: string): SyncWebSocketLike {
  const ws = new WebSocket(url);
  return {
    addEventListener(type, listener) {
      if (type === "message") {
        ws.addEventListener("message", (ev) => {
          listener({ data: ev.data });
        });
      } else {
        ws.addEventListener(type, () => {
          (listener as () => void)();
        });
      }
    },
    close() {
      ws.close();
    },
  };
}

export async function runSyncWatch(options: SyncWatchOptions): Promise<SyncWatchSummary> {
  const wsUrl = buildSyncWsUrl(options.syncUrl, options.projectId, options.authToken);
  const maxAttempts = Math.max(1, options.maxAttempts ?? 1);
  const maxFrames = options.maxFrames;
  const factory = options.webSocketFactory ?? ((url: string) => defaultWebSocketFactory(url));
  const waitForRetry = options.waitForRetry ?? (() => Promise.resolve());

  let attempts = 0;
  let framesReceived = 0;
  let pullsTriggered = 0;
  let suppressionsApplied = 0;
  let leasesUpdated = 0;

  while (attempts < maxAttempts && !options.signal?.aborted) {
    attempts += 1;
    let pendingWork = Promise.resolve();

    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        void pendingWork.finally(resolve);
      };

      const socket = factory(wsUrl, {
        authorization: `Bearer ${options.authToken}`,
        "x-autogtm-device": options.deviceId,
      });

      const onAbort = () => {
        socket.close();
        finish();
      };
      if (options.signal) {
        if (options.signal.aborted) {
          onAbort();
          return;
        }
        options.signal.addEventListener("abort", onAbort, { once: true });
      }

      socket.addEventListener("message", (event) => {
        const frame = parseSyncWatchFrame(event.data);
        if (!frame) return;
        framesReceived += 1;

        pendingWork = pendingWork.then(async () => {
          if (frame.type === "head") {
            pullsTriggered += 1;
            await options.onHead(frame.headSeq ?? 0);
          } else if (frame.type === "suppress" && frame.targetHash) {
            const hashes = frame.targetHashes && frame.targetHashes.length > 0 ? frame.targetHashes : [frame.targetHash];
            for (const hash of hashes) {
              suppressionsApplied += 1;
              await options.onSuppress({
                targetHash: hash,
                reason: frame.reason ?? "stop",
                kind: frame.kind ?? "email",
              });
            }
          } else if (frame.type === "lease" && frame.targetKey && options.onLease) {
            leasesUpdated += 1;
            await options.onLease({ targetKey: frame.targetKey, lease: frame.lease ?? null });
          }
          if (maxFrames !== undefined && framesReceived >= maxFrames) {
            socket.close();
            finish();
          }
        });
      });

      socket.addEventListener("close", finish);
      socket.addEventListener("error", finish);
    });

    if (maxFrames !== undefined && framesReceived >= maxFrames) {
      break;
    }
    if (attempts < maxAttempts && !options.signal?.aborted) {
      await waitForRetry(computeReconnectDelayMs(attempts), attempts);
    }
  }

  return {
    url: wsUrl.replace(/\?token=[^&]+/, "?token=***"),
    attempts,
    framesReceived,
    pullsTriggered,
    suppressionsApplied,
    leasesUpdated,
  };
}
