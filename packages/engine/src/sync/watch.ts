// spec/engine/index.md, "Story: Configure composable project modules"
import { isJsonObject, readNonEmptyString, readNumber, readObject } from "../core/json.ts";
import type { SuppressionRow, SyncWatchSummary } from "../core/types.ts";
import { wait } from "../core/wait.ts";

export interface SyncWebSocketLike {
  addEventListener(type: "open", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  addEventListener(type: "close", listener: () => void): void;
  addEventListener(type: "error", listener: () => void): void;
  close(): void;
}

export type SyncWebSocketFactory = (url: string, headers: Record<string, string>) => SyncWebSocketLike;

interface WatchedLease {
  ownerId: string;
  fencingToken: number;
  expiresAt: number;
}

type SyncWatchFrame =
  | { type: "head" }
  | { type: "suppress"; targetHashes: string[]; reason: SuppressionRow["reason"]; kind: SuppressionRow["kind"] }
  | { type: "lease"; targetKey: string; lease: WatchedLease | null };

const TRIES_WITHOUT_OPENING = 5;
const STEADY_MS = 30_000;

export interface SyncWatchOptions {
  syncUrl: string;
  projectId: string;
  authToken: string;
  deviceId: string;
  maxAttempts?: number;
  maxFrames?: number;
  webSocketFactory?: SyncWebSocketFactory;
  waitForRetry?: (delayMs: number) => Promise<void>;
  checkServer: () => Promise<void>;
  onHead: () => Promise<void>;
  onSuppress: (frame: { targetHash: string; reason: SuppressionRow["reason"]; kind: SuppressionRow["kind"] }) => Promise<void>;
  onLease: (frame: { targetKey: string; lease: WatchedLease | null }) => void;
}

function parseSyncWatchFrame(raw: unknown): SyncWatchFrame | null {
  let obj: unknown;
  try {
    obj = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
  if (!isJsonObject(obj)) return null;
  if (obj["type"] === "head") return { type: "head" };
  if (obj["type"] === "suppress") {
    const listed = Array.isArray(obj["targetHashes"]) ? obj["targetHashes"] : [];
    return {
      type: "suppress",
      targetHashes: listed.filter((item): item is string => typeof item === "string" && item.trim().length > 0),
      reason: (readNonEmptyString(obj, "reason") ?? "stop") as SuppressionRow["reason"],
      kind: (readNonEmptyString(obj, "kind") ?? "email") as SuppressionRow["kind"],
    };
  }
  const targetKey = readNonEmptyString(obj, "targetKey");
  if (obj["type"] !== "lease" || !targetKey) return null;
  const lease = readObject(obj, "lease");
  return {
    type: "lease",
    targetKey,
    lease: isJsonObject(obj["lease"])
      ? {
          ownerId: readNonEmptyString(lease, "ownerId") ?? "",
          fencingToken: readNumber(lease, "fencingToken") ?? 1,
          expiresAt: readNumber(lease, "expiresAt") ?? 0,
        }
      : null,
  };
}

const NodeWebSocket = WebSocket as unknown as new (url: string, init: { headers: Record<string, string> }) => WebSocket;

function defaultWebSocketFactory(url: string, headers: Record<string, string>): SyncWebSocketLike {
  const ws = new NodeWebSocket(url, { headers });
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
  const { maxAttempts, maxFrames } = options;
  const url = `${options.syncUrl.replace(/^http/, "ws")}/v2/workspaces/${encodeURIComponent(options.projectId)}/ws`;
  const openSocket = options.webSocketFactory ?? defaultWebSocketFactory;
  const waitForRetry = options.waitForRetry ?? wait;
  const summary = { url, opened: false, attempts: 0, framesReceived: 0, pullsTriggered: 0, suppressionsApplied: 0, leasesUpdated: 0 };
  const isDone = () => maxFrames !== undefined && summary.framesReceived >= maxFrames;
  const mayTry = () => summary.attempts < (maxAttempts ?? (summary.opened ? Number.POSITIVE_INFINITY : TRIES_WITHOUT_OPENING));

  const applyFrame = async (frame: SyncWatchFrame) => {
    if (frame.type === "head") {
      summary.pullsTriggered += 1;
      await options.onHead();
    } else if (frame.type === "suppress") {
      for (const targetHash of frame.targetHashes) {
        summary.suppressionsApplied += 1;
        await options.onSuppress({ targetHash, reason: frame.reason, kind: frame.kind });
      }
    } else {
      summary.leasesUpdated += 1;
      options.onLease({ targetKey: frame.targetKey, lease: frame.lease });
    }
  };

  let shortTries = 0;
  while (mayTry() && !isDone()) {
    if (summary.attempts > 0) await waitForRetry(Math.min(30_000, 500 * 2 ** Math.max(0, shortTries - 1)));
    summary.attempts += 1;
    const startedMs = Date.now();
    let isOpen = false;
    await new Promise<void>((resolve, reject) => {
      let pendingWork = Promise.resolve();
      const socket = openSocket(url, {
        authorization: `Bearer ${options.authToken}`,
        "x-autogtm-device": options.deviceId,
      });
      const finish = () => {
        pendingWork.then(resolve, reject);
      };
      const apply = (frame: SyncWatchFrame) => {
        isOpen = true;
        pendingWork = pendingWork.then(() => applyFrame(frame));
        pendingWork.then(
          () => {
            if (isDone()) socket.close();
          },
          (err: unknown) => {
            reject(err instanceof Error ? err : new Error(String(err)));
            socket.close();
          },
        );
      };
      socket.addEventListener("open", () => {
        apply({ type: "head" });
      });
      socket.addEventListener("message", (event) => {
        const frame = parseSyncWatchFrame(event.data);
        if (!frame) return;
        summary.framesReceived += 1;
        apply(frame);
      });
      socket.addEventListener("close", finish);
      socket.addEventListener("error", finish);
    });
    summary.opened ||= isOpen;
    shortTries = Date.now() - startedMs < STEADY_MS ? shortTries + 1 : 0;
    if (!isOpen) await options.checkServer();
  }
  return summary;
}
