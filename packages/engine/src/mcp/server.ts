// spec/engine/index.md, "Story: Configure composable project modules"
import { createInterface } from "node:readline";
import { isJsonObject, readNonEmptyString, readObject } from "../core/json.ts";
import type { AutoGtmEngine } from "../engine.ts";
import { errResponse } from "../tools/context.ts";
import { isToolName, TOOL_DEFINITIONS } from "../tools/registry.ts";

const WATCH_NEEDS_A_TERMINAL =
  "watch goes on until somebody stops it, and nothing else would be answered here meanwhile. Fetch changes with gtm_sync pull, or run gtm sync watch in a terminal";

export interface McpJsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface McpJsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: Record<string, unknown>;
  error?: {
    code: number;
    message: string;
  };
}

export async function handleMcpRequest(
  engine: AutoGtmEngine,
  request: McpJsonRpcRequest,
): Promise<McpJsonRpcResponse | null> {
  if (request.id === undefined) {
    return null;
  }
  const id = request.id;

  if (request.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: {
          tools: {},
        },
        serverInfo: {
          name: "autogtm-v2",
          version: "0.2.0",
        },
      },
    };
  }

  if (request.method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (request.method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        tools: TOOL_DEFINITIONS.map((def) => ({
          name: def.name,
          description: def.description,
          inputSchema: def.inputSchema,
        })),
      },
    };
  }

  if (request.method === "tools/call") {
    const params = isJsonObject(request.params) ? request.params : {};
    const toolName = readNonEmptyString(params, "name") ?? "";
    const toolArgs = readObject(params, "arguments");
    if (!isToolName(toolName)) {
      return {
        jsonrpc: "2.0",
        id,
        error: {
          code: -32602,
          message: `Unknown tool "${toolName}"`,
        },
      };
    }
    const isWatch = toolName === "gtm_sync" && readNonEmptyString(toolArgs, "op") === "watch";
    const result = isWatch ? errResponse(toolName, "watch", WATCH_NEEDS_A_TERMINAL) : await engine.execute(toolName, toolArgs);
    return {
      jsonrpc: "2.0",
      id,
      result: {
        isError: !result.ok,
        content: [
          {
            type: "text",
            text: JSON.stringify(result, null, 2),
          },
        ],
        structuredContent: result,
      },
    };
  }

  return {
    jsonrpc: "2.0",
    id,
    error: {
      code: -32601,
      message: `Method not found: ${request.method}`,
    },
  };
}

export async function startMcpServer(
  engine: AutoGtmEngine,
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
): Promise<void> {
  const rl = createInterface({ input, crlfDelay: Infinity });
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      const parseErr: McpJsonRpcResponse = {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      };
      output.write(`${JSON.stringify(parseErr)}\n`);
      continue;
    }
    if (!isJsonObject(parsed) || typeof parsed["method"] !== "string") {
      const invalidErr: McpJsonRpcResponse = {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid Request" },
      };
      output.write(`${JSON.stringify(invalidErr)}\n`);
      continue;
    }
    const reqId =
      typeof parsed["id"] === "string" || typeof parsed["id"] === "number" || parsed["id"] === null
        ? parsed["id"]
        : undefined;
    const req: McpJsonRpcRequest = {
      method: parsed["method"],
      ...(reqId !== undefined ? { id: reqId } : {}),
      ...(isJsonObject(parsed["params"]) ? { params: parsed["params"] } : {}),
    };
    const response = await handleMcpRequest(engine, req);
    if (response) {
      output.write(`${JSON.stringify(response)}\n`);
    }
  }
}
