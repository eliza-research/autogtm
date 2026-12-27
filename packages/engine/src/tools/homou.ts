// spec/engine/index.md, "Story: Enforce outreach safety"
import { readNonEmptyString, readObject, readString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import type { ToolResponse, WorkspaceRow } from "../core/types.ts";
import type { HttpMethod } from "../homou/bridge.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, okResponse, resolveHomouBridge, resolveWorkspace } from "./context.ts";
import { checkSendGates } from "./gates.ts";

const RECORDS = "projects|segments|pipelines|companies|contacts|opportunities|tasks|notes|tags|fields|values|lists|knowledge|blocklist";
const ALLOWED_ROUTES: Readonly<Record<HttpMethod, RegExp>> = {
  GET: /^\//,
  POST: new RegExp(`^/(?:(?:${RECORDS})|locks/(?:acquire|renew|release)|ai/approvals|ai/approvals/[^/]+/deny)$`),
  PATCH: new RegExp(`^/(?:${RECORDS})/[^/]+$`),
};

function isHttpMethod(method: string): method is HttpMethod {
  return Object.hasOwn(ALLOWED_ROUTES, method);
}

function parseApiPath(path: string): { route: string; target: string } | null {
  try {
    const url = new URL(`http://homou.invalid/${path.replace(/^[/\\]+/, "")}`);
    const pathname = url.pathname.replace(/^\/api(?=\/|$)/, "").replaceAll(/\/{2,}/g, "/").replace(/\/+$/, "");
    return { route: decodeURIComponent(pathname), target: `${pathname}${url.search}` };
  } catch {
    return null;
  }
}

function checkApprovalGates(ctx: EngineContext, ws: WorkspaceRow, args: JsonObject, body: JsonObject) {
  const input = "input" in body ? readObject(body, "input") : readObject(body, "args");
  return checkSendGates(
    ctx,
    ws,
    {
      segmentId: readNonEmptyString(args, "segment_id") ?? readNonEmptyString(body, "segment_id") ?? null,
      contactId:
        readNonEmptyString(args, "contact_id") ??
        readNonEmptyString(body, "contactId") ??
        readNonEmptyString(input, "contactId") ??
        null,
      email: readNonEmptyString(input, "to") ?? readNonEmptyString(input, "email") ?? readNonEmptyString(args, "email") ?? null,
      handle: readNonEmptyString(input, "handle") ?? readNonEmptyString(args, "handle") ?? null,
      subject: readString(input, "subject") ?? null,
      body: [readString(input, "body"), readString(input, "html")].filter(Boolean).join("\n"),
    },
    readNonEmptyString(args, "owner_id"),
  );
}

export async function runHomouCallTool(ctx: EngineContext, args: JsonObject): Promise<ToolResponse> {
  const method = (readNonEmptyString(args, "method") ?? "GET").toUpperCase();
  const path = readNonEmptyString(args, "path") ?? "";
  const op = `${method} ${path}`;
  const parsed = path ? parseApiPath(path) : null;
  if (!parsed) {
    return errResponse("homou_call", op, "homou_call requires path (e.g. /contacts or /api/reports/today)");
  }
  if (!isHttpMethod(method) || !ALLOWED_ROUTES[method].test(parsed.route)) {
    return errResponse(
      "homou_call",
      op,
      `Zero Autonomous Sends guard: homou_call reads anything, but writes only plain CRM records, locks and new approvals. Stage a message with gtm_outreach draft.stage_homou; a person approves it in Homou /review. For the rest use Homou's own MCP or screen.`,
    );
  }
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) return errResponse("homou_call", op, "Workspace not found");
  const bridge = resolveHomouBridge(ctx, ws);
  if (!bridge) {
    return errResponse(
      "homou_call",
      op,
      "Homou URL not configured. Set homou_url on the workspace via gtm_setup homou.connect, or set AUTOGTM_HOMOU_URL.",
    );
  }

  const body = readObject(args, "body");
  if (method === "POST" && parsed.route === "/ai/approvals") {
    const gates = checkApprovalGates(ctx, ws, args, body);
    if (!gates.stageAllowed) {
      const { marketStatus, suppressed, claimsBlocked, leaseOwned, lint } = gates;
      return errResponse("homou_call", op, `Blocked before Homou approval staging: ${gates.reasons.join("; ")}`, {
        marketStatus,
        suppressed,
        claimsBlocked,
        leaseOwned,
        lint,
      });
    }
  }

  const res = await bridge.request({ method, path: parsed.target, ...(Object.keys(body).length > 0 ? { body } : {}) });
  if (!res.ok) {
    return errResponse("homou_call", op, res.error ?? `Homou HTTP ${res.status}`, {
      status: res.status,
      ...(res.data !== undefined ? { response: res.data } : {}),
    });
  }
  return okResponse("homou_call", op, { status: res.status, result: res.data ?? null });
}
