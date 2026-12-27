// spec/engine/index.md, "Story: Configure composable project modules"
import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { JsonObject } from "./core/json.ts";
import type { ToolName, ToolResponse } from "./core/types.ts";
import type { SyncWebSocketFactory } from "./sync/watch.ts";
import type { EngineContext } from "./tools/context.ts";
import { defaultDeviceId, resolveSecretsPath } from "./tools/context.ts";
import { executeTool } from "./tools/registry.ts";

export interface EngineOptions {
  approvalSecret?: string;
  deviceId?: string;
  actorId?: string;
  fetchImpl?: typeof fetch;
  secretsPath?: string;
  webSocketFactory?: SyncWebSocketFactory;
  homouUrl?: string;
  homouToken?: string;
}

export interface AutoGtmEngine {
  readonly db: DatabaseSync;
  execute(toolName: ToolName, args: JsonObject): Promise<ToolResponse>;
  close(): void;
}

function resolveApprovalSecret(explicit?: string): string {
  if (explicit && explicit.length > 0) {
    return explicit;
  }
  const fromEnv = process.env["AUTOGTM_APPROVAL_SECRET"];
  if (fromEnv && fromEnv.length > 0) {
    return fromEnv;
  }
  return randomBytes(32).toString("hex");
}

export function createEngine(db: DatabaseSync, options: EngineOptions = {}): AutoGtmEngine {
  const context: EngineContext = {
    db,
    approvalSecret: resolveApprovalSecret(options.approvalSecret),
    deviceId: options.deviceId ?? defaultDeviceId(),
    actorId: options.actorId ?? process.env["AUTOGTM_ACTOR_ID"] ?? "operator",
    fetchImpl: options.fetchImpl ?? fetch,
    secretsPath: resolveSecretsPath(options.secretsPath),
    ...(options.webSocketFactory ? { webSocketFactory: options.webSocketFactory } : {}),
    ...(options.homouUrl ? { homouUrl: options.homouUrl } : {}),
    ...(options.homouToken ? { homouToken: options.homouToken } : {}),
  };

  return {
    db,
    execute: (toolName, args) => executeTool(context, toolName, args),
    close: () => {
      db.close();
    },
  };
}
