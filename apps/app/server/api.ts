// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import type { IncomingMessage, ServerResponse } from "node:http";
import { type AutoGtmEngine, DEFAULT_SYNC_URL, isToolName, TOOL_DEFINITIONS } from "@autogtm/engine";

const MAX_BODY_BYTES = 1024 * 1024;

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(body);
}

function readOptionalParam(url: URL, ...names: readonly string[]): string | undefined {
  for (const name of names) {
    const raw = url.searchParams.get(name);
    if (raw !== null && raw.trim().length > 0) {
      return raw.trim();
    }
  }
  return undefined;
}

function readOptionalInt(url: URL, name: string): number | undefined {
  const raw = url.searchParams.get(name);
  if (raw === null || raw.trim().length === 0) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

async function readJsonBody(req: IncomingMessage): Promise<{ readonly ok: true; readonly value: Record<string, unknown> } | { readonly ok: false; readonly error: string }> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    total += buf.byteLength;
    if (total > MAX_BODY_BYTES) {
      return { ok: false, error: "Request body exceeds 1 MB limit" };
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (raw.length === 0) {
    return { ok: true, value: {} };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { ok: false, error: "JSON body must be an object" };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, error: "Malformed JSON body" };
  }
}

export function createApiHandler(engine: AutoGtmEngine) {
  return async function handleApiRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const method = (req.method ?? "GET").toUpperCase();
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;

    if (!pathname.startsWith("/api/")) {
      return false;
    }

    if (method === "GET" && pathname === "/api/health") {
      sendJson(res, 200, {
        ok: true,
        version: "2.0.0",
        syncUrl: DEFAULT_SYNC_URL,
        tools: TOOL_DEFINITIONS.map((t) => t.name),
      });
      return true;
    }

    if (method === "GET" && pathname === "/api/workspaces") {
      sendJson(res, 200, {
        ok: true,
        workspaces: engine.listWorkspaces(),
      });
      return true;
    }

    if (method === "GET" && pathname === "/api/snapshot") {
      const workspaceId = readOptionalParam(url, "workspace_id", "workspace");
      const pipelineSlug = readOptionalParam(url, "pipeline", "pipeline_slug");
      const snapshot = engine.getDashboardSnapshot(workspaceId, pipelineSlug);
      if (!snapshot) {
        sendJson(res, 404, { ok: false, error: "Workspace not found" });
        return true;
      }
      sendJson(res, 200, {
        ok: true,
        syncUrl: DEFAULT_SYNC_URL,
        snapshot,
      });
      return true;
    }

    if (method === "GET" && pathname === "/api/workbook") {
      const workspaceId = readOptionalParam(url, "workspace_id", "workspace");
      const pipelineSlug = readOptionalParam(url, "pipeline", "pipeline_slug");
      const segmentId = readOptionalParam(url, "segment_id");
      const readiness = readOptionalParam(url, "readiness");
      const stage = readOptionalParam(url, "stage");
      const q = readOptionalParam(url, "q", "query");
      const page = readOptionalInt(url, "page");
      const limit = readOptionalInt(url, "limit");
      const result = engine.queryWorkbook({
        ...(workspaceId ? { workspaceId } : {}),
        ...(pipelineSlug ? { pipelineSlug } : {}),
        ...(segmentId ? { segmentId } : {}),
        ...(readiness ? { readiness } : {}),
        ...(stage ? { stage } : {}),
        ...(q ? { q } : {}),
        ...(page !== undefined ? { page } : {}),
        ...(limit !== undefined ? { limit } : {}),
      });
      sendJson(res, 200, {
        ok: true,
        ...result,
      });
      return true;
    }

    if (method === "POST" && pathname.startsWith("/api/tool/")) {
      const rawName = decodeURIComponent(pathname.slice("/api/tool/".length));
      if (!isToolName(rawName)) {
        sendJson(res, 404, { ok: false, error: `Unknown tool: ${rawName}` });
        return true;
      }
      const parsed = await readJsonBody(req);
      if (!parsed.ok) {
        sendJson(res, 400, { ok: false, error: parsed.error });
        return true;
      }
      const result = await engine.execute(rawName, parsed.value);
      sendJson(res, result.ok ? 200 : 400, result);
      return true;
    }

    sendJson(res, 404, { ok: false, error: `Route not found: ${method} ${pathname}` });
    return true;
  };
}
