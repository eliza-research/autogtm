// spec/engine/index.md, "Story: Enforce outreach safety"
import { isJsonObject, readNonEmptyString, readObject } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { emailAddressesIn, normalizeSuppressionTarget, readRecipient } from "../core/recipients.ts";
import type { OutreachTarget } from "../core/recipients.ts";
import type { ToolResponse } from "../core/types.ts";
import { contactTargets, isStopped, readStops } from "../db/suppressions.ts";
import type { HttpMethod } from "../homou/bridge.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, okResponse, resolveHomouBridge, resolveWorkspace } from "./context.ts";
import { checkSendGates, checkStagingGates, HOMOU_SEND_TOOLS } from "./gates.ts";
import type { OutgoingMessage } from "./gates.ts";
import { saveStagedDraft } from "./outreach.ts";
import { catchUpWithHomou } from "./stops.ts";

const RECORDS = "projects|segments|pipelines|companies|contacts|opportunities|tasks|notes|tags|fields|values|lists|knowledge|blocklist";
const ADDRESS_FIELDS = ["to", "email", "phone", "handle", "cc", "bcc"];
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

function textsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(textsIn);
  return isJsonObject(value) ? Object.values(value).flatMap(textsIn) : [];
}

function readAddresses(field: string, value: unknown): OutreachTarget[] | { error: string } {
  const targets: OutreachTarget[] = [];
  for (const text of textsIn(value).filter((item) => item.trim().length > 0)) {
    const emails = emailAddressesIn(text);
    if (field === "handle") targets.push(readRecipient(text));
    else if (field !== "phone" && emails.length > 0) targets.push(...emails.map((email) => ({ value: email, kind: "email" as const })));
    else if (!text.includes("@") && normalizeSuppressionTarget(text, "phone")) targets.push({ value: text, kind: "phone" });
    else return { error: `${field} "${text}" is not an address` };
  }
  return targets;
}

function readApproval(args: JsonObject, body: JsonObject): { message: OutgoingMessage; body: JsonObject } | { error: string } {
  if ("args" in body && "input" in body) return { error: "Send either args or input. Homou uses only one of them, so the other would go unchecked" };
  const key = "input" in body ? "input" : "args";
  const input = readObject(body, key);
  const contactIds = new Set(
    [args["contact_id"], body["contactId"], input["contactId"], input["contactIds"]].flatMap(textsIn).map((id) => id.trim()).filter(Boolean),
  );
  if (contactIds.size > 1) return { error: `One request writes to one contact, but this names ${[...contactIds].join(" and ")}` };
  const tool = readNonEmptyString(body, "tool") ?? "";
  const channel = Object.keys(HOMOU_SEND_TOOLS).find((name) => HOMOU_SEND_TOOLS[name] === tool);
  if (!channel) {
    return { error: `Only ${Object.values(HOMOU_SEND_TOOLS).join(" and ")} to one contact can wait for a yes here, not "${tool}"` };
  }
  const targets: OutreachTarget[] = [];
  for (const source of [input, { email: args["email"] }]) {
    for (const field of ADDRESS_FIELDS) {
      const found = readAddresses(field, source[field]);
      if ("error" in found) return found;
      targets.push(...found);
    }
  }
  return {
    message: {
      channel,
      segmentId: readNonEmptyString(args, "segment_id") ?? readNonEmptyString(body, "segment_id") ?? null,
      contactId: [...contactIds][0] ?? null,
      to: readNonEmptyString(input, "to") ?? readNonEmptyString(input, "email") ?? null,
      targets,
      subject: readNonEmptyString(input, "subject") ?? null,
      body: textsIn(input).join("\n"),
    },
    body: { ...body, [key]: input },
  };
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
      "This project has no Homou yet. Connect it with gtm_setup homou.connect and homou_url.",
    );
  }

  let body = readObject(args, "body");
  const contactId = /^\/contacts\/([^/]+)$/.exec(parsed.route)?.[1];
  const isSavingContact = method !== "GET" && (contactId !== undefined || parsed.route === "/contacts");
  if (isSavingContact && isStopped(readStops(ctx.db), contactTargets(body))) body = { ...body, dnd: { ...readObject(body, "dnd"), all: true } };
  if (contactId && "dnd" in body) {
    const dnd = readObject(body, "dnd");
    if (Object.values(dnd).some((on) => on !== true)) {
      return errResponse("homou_call", op, "Do not disturb can be switched on here, never off. A person switches it off in Homou.");
    }
    const contact = await bridge.getContact(contactId);
    if (!contact.ok || !isJsonObject(contact.data)) {
      return errResponse("homou_call", op, `Do not disturb was not changed, because the contact could not be read: ${contact.error ?? contact.status}`);
    }
    body = { ...body, dnd: { ...readObject(contact.data, "dnd"), ...dnd } };
  }
  let message: OutgoingMessage | undefined;
  if (method === "POST" && parsed.route === "/ai/approvals") {
    const approval = readApproval(args, body);
    const problem =
      "error" in approval
        ? approval.error
        : checkSendGates(ctx, ws, approval.message).draftReasons.join("; ") || (approval.message.contactId ? "" : "name the one contact this is for with contactId");
    if ("error" in approval || problem) return errResponse("homou_call", op, `Blocked before Homou approval staging: ${problem}`);
    ({ body, message } = approval);
    await catchUpWithHomou(ctx, [{ workspaceId: ws.id, bridge }]);
    const gates = await checkStagingGates(ctx, ws, bridge, message, readNonEmptyString(args, "owner_id"));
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
  const approvalId = isJsonObject(res.data) ? readNonEmptyString(res.data, "id") : undefined;
  const text = readNonEmptyString({ ...readObject(body, "args"), ...readObject(body, "input") }, "body");
  const saved =
    message && approvalId
      ? saveStagedDraft(ctx, ws, { ...message, body: text ?? message.body }, { id: approvalId, url: bridge.baseUrl })
      : undefined;
  if (approvalId && saved && "error" in saved) {
    const denied = await bridge.denyApproval(approvalId);
    return errResponse("homou_call", op, `${denied.ok ? "Taken back from Homou" : `Still waiting in Homou as ${approvalId}, say no there`}: ${saved.error}`);
  }
  return okResponse("homou_call", op, { status: res.status, result: res.data ?? null });
}
