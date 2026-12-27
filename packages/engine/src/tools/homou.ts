// spec/engine/index.md, "Story: Enforce outreach safety"
import { canStageToHomou, claimsLintPassed, leaseOwnedBy } from "../../gen/engine.ts";
import { readNonEmptyString, readObject, readString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { lintCopyAgainstClaims } from "../core/safety.ts";
import type { SegmentRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { parseWorkspaceModules, queryOne } from "../db/database.ts";
import type { HttpMethod } from "../homou/bridge.ts";
import type { EngineContext } from "./context.ts";
import {
  errResponse,
  getActiveLease,
  getWorkspaceClaims,
  isTargetSuppressed,
  okResponse,
  resolveHomouBridge,
  resolveWorkspace,
} from "./context.ts";

function enforceApprovalStageGuards(
  ctx: EngineContext,
  ws: WorkspaceRow | undefined,
  args: JsonObject,
  body: JsonObject,
): { allowed: true } | { allowed: false; reason: string; details: Record<string, unknown> } {
  if (!ws) {
    return { allowed: true };
  }
  const modules = parseWorkspaceModules(ws.modules_json);
  const segmentId = readNonEmptyString(args, "segment_id") ?? readNonEmptyString(body, "segment_id");
  let marketStatus = "active";
  if (segmentId) {
    const seg = queryOne<SegmentRow>(
      ctx.db,
      "SELECT * FROM segments WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
      segmentId,
      ws.id,
    );
    if (seg) {
      marketStatus = seg.status;
    }
  }
  const approvalArgs = Object.keys(readObject(body, "input")).length > 0 ? readObject(body, "input") : readObject(body, "args");
  const email =
    readNonEmptyString(args, "email") ??
    readNonEmptyString(approvalArgs, "to") ??
    readNonEmptyString(approvalArgs, "email");
  const handle = readNonEmptyString(args, "handle") ?? readNonEmptyString(approvalArgs, "handle");
  const suppressed = isTargetSuppressed(ctx.db, ws.id, [
    { value: email, kind: "email" },
    { value: handle, kind: "handle" },
  ]);

  const subject = readString(args, "subject") ?? readString(approvalArgs, "subject") ?? "";
  const copyBody =
    readString(args, "body_text") ??
    readString(approvalArgs, "body") ??
    readString(approvalArgs, "html") ??
    "";
  const claims = getWorkspaceClaims(ctx.db, ws.id);
  const lint = lintCopyAgainstClaims(`${subject}\n${copyBody}`, claims, modules.enabled.claims);
  const claimsBlocked = !claimsLintPassed(modules.enabled.claims, lint.dontSayHits, lint.reviewPending);

  const contactId =
    readNonEmptyString(args, "contact_id") ??
    readNonEmptyString(body, "contactId") ??
    readNonEmptyString(approvalArgs, "contactId");
  const ownerId = readNonEmptyString(args, "owner_id") ?? ctx.actorId;
  let leaseOwned = !modules.enabled.sync;
  if (modules.enabled.sync && contactId) {
    const lease = getActiveLease(ctx.db, ws.id, `contact:${contactId}`);
    leaseOwned = lease !== null && leaseOwnedBy(lease.ownerId, ownerId, !lease.active);
  }

  if (!canStageToHomou(marketStatus, suppressed, modules.enabled.claims, claimsBlocked, modules.enabled.sync, leaseOwned)) {
    const reasons: string[] = [];
    if (marketStatus !== "active") reasons.push(`market status "${marketStatus}" is not active`);
    if (suppressed) reasons.push("recipient is under sticky global STOP suppression");
    if (modules.enabled.claims && claimsBlocked) reasons.push("copy blocked by Claims Truth Guard");
    if (modules.enabled.sync && !leaseOwned) reasons.push("active Contact Claim Lease required on synced project");
    return {
      allowed: false,
      reason: `Blocked before Homou approval staging: ${reasons.join("; ")}`,
      details: { marketStatus, suppressed, claimsBlocked, leaseOwned, lint },
    };
  }
  return { allowed: true };
}

export async function runHomouCallTool(ctx: EngineContext, args: JsonObject): Promise<ToolResponse> {
  const rawMethod = (readNonEmptyString(args, "method") ?? "GET").toUpperCase();
  const method: HttpMethod =
    rawMethod === "POST" || rawMethod === "PATCH" || rawMethod === "PUT" || rawMethod === "DELETE"
      ? rawMethod
      : "GET";
  const path = readNonEmptyString(args, "path");
  if (!path) {
    return errResponse("homou_call", "call", "homou_call requires path (e.g. /contacts or /api/reports/today)");
  }
  const ws = resolveWorkspace(ctx.db, args);
  const bridge = resolveHomouBridge(ctx, ws, args);
  if (!bridge) {
    return errResponse(
      "homou_call",
      `${method} ${path}`,
      "Homou URL not configured. Set homou_url on the workspace via gtm_setup homou.connect, pass --homou-url, or set AUTOGTM_HOMOU_URL.",
    );
  }

  const normalizedPath = path.startsWith("/api/") ? path.slice(4) : path;
  const body = Object.keys(readObject(args, "body")).length > 0 ? readObject(args, "body") : undefined;

  if (
    method === "POST" &&
    (normalizedPath === "/messages" || normalizedPath === "/contacts/message") &&
    !(body && readNonEmptyString(body, "approvalId"))
  ) {
    return errResponse(
      "homou_call",
      `${method} ${path}`,
      "Zero Autonomous Sends guard: direct POST to /messages or /contacts/message requires an approved approvalId; stage via POST /api/ai/approvals or gtm_outreach draft.stage_homou.",
    );
  }

  if (method === "POST" && normalizedPath === "/ai/approvals") {
    const guard = enforceApprovalStageGuards(ctx, ws, args, body ?? {});
    if (!guard.allowed) {
      return errResponse("homou_call", `${method} ${path}`, guard.reason, guard.details);
    }
  }

  const res = await bridge.request({ method, path, ...(body ? { body } : {}) });
  if (!res.ok) {
    return errResponse("homou_call", `${method} ${path}`, res.error ?? `Homou HTTP ${res.status}`, {
      status: res.status,
      ...(res.data !== undefined ? { response: res.data } : {}),
    });
  }
  return okResponse("homou_call", `${method} ${path}`, { status: res.status, result: res.data ?? null });
}
