// spec/engine/index.md, "Story: Configure composable project modules"
import type { DatabaseSync } from "node:sqlite";
import type { JsonObject } from "./core/json.ts";
import type { ToolName, ToolResponse } from "./core/types.ts";
import type { SyncWebSocketFactory } from "./sync/watch.ts";
import type { EngineContext } from "./tools/context.ts";
import { defaultDeviceId } from "./tools/context.ts";
import { defaultSecretsPath } from "./sync/secrets.ts";
import { executeTool } from "./tools/registry.ts";

export interface EngineOptions {
  approvalSecret?: string;
  deviceId?: string;
  actorId?: string;
  fetchImpl?: typeof fetch;
  secretsPath?: string;
  webSocketFactory?: SyncWebSocketFactory;
}

export interface AutoGtmEngine {
  readonly db: DatabaseSync;
  execute(toolName: ToolName, args: JsonObject): Promise<ToolResponse>;
  close(): void;
}

export function createEngine(db: DatabaseSync, options: EngineOptions = {}): AutoGtmEngine {
  const approvalSecret = options.approvalSecret ?? process.env["AUTOGTM_APPROVAL_SECRET"];
  const context: EngineContext = {
    db,
    ...(approvalSecret ? { approvalSecret } : {}),
    deviceId: options.deviceId ?? defaultDeviceId(),
    actorId: options.actorId ?? process.env["AUTOGTM_ACTOR_ID"] ?? "operator",
    fetchImpl: options.fetchImpl ?? fetch,
    secretsPath: options.secretsPath ?? defaultSecretsPath(),
    ...(options.webSocketFactory ? { webSocketFactory: options.webSocketFactory } : {}),
  };
  return {
    db,
    execute: (toolName, args) => executeTool(context, toolName, args),
    close: () => {
      db.close();
    },
  };
}
