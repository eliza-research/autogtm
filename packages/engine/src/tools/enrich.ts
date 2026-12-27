// spec/engine/index.md, "Story: Run free-first enrichment within budget"
import { canRunPaidEnrich, isFreeTier, tierRank } from "../../gen/engine.ts";
import { parseJsonObject, readBoolean, readNonEmptyString, readNumber, readObject, readStringArray } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import type { EnrichTier, EnrichmentRunRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createUlid, isUlid } from "../core/ulid.ts";
import { findContact, parseSafetyConfig, queryAll, queryOne, upsertEntityLink } from "../db/database.ts";
import { queueRow } from "../sync/outbox.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, okResponse, resolveHomouBridge, resolveWorkspace } from "./context.ts";
import { contactReadiness, contactToHomou, isVerifiedEmail } from "./crm.ts";

const PROVIDER_COST_CENTS: Readonly<Record<string, number>> = {
  apollo: 15,
  hunter: 12,
  exa: 8,
  firecrawl: 6,
  pdl: 20,
};

const TIER_KEYS: Readonly<Record<EnrichTier, EnrichmentRunRow["waterfall_tier"]>> = {
  Cache: "0_cache",
  RepoCsv: "1_repo_csv",
  PublicDnsMx: "2_public_dns_mx",
  AgentResearch: "3_agent_research",
  ByokApi: "4_byok_api",
};
const TIERS = Object.keys(TIER_KEYS) as EnrichTier[];
const CONTACT_IDENTITY_FIELDS: ReadonlySet<string> = new Set([
  "id",
  "name",
  "org_id",
  "email",
  "inferred_email",
  "email_status",
  "catch_all",
  "holds",
  "readiness",
  "restriction",
]);

function parseTier(raw: string | undefined): EnrichTier | undefined {
  return raw === undefined ? "PublicDnsMx" : TIERS.find((tier) => tier === raw || TIER_KEYS[tier] === raw);
}

function getWorkspaceSpentCents(ctx: EngineContext, workspaceId: string): number {
  const row = queryOne<{ total: number | null }>(
    ctx.db,
    "SELECT SUM(cost_cents) as total FROM enrichment_runs WHERE workspace_id = ? AND status != 'dry_run'",
    workspaceId,
  );
  return row?.total ?? 0;
}

async function applyToContact(
  ctx: EngineContext,
  ws: WorkspaceRow,
  contactId: string,
  found: { fields: JsonObject; holds: readonly string[]; paid: boolean },
): Promise<{ contact: Record<string, unknown> | null; homouUpdated: boolean }> {
  const { fields, holds, paid } = found;
  const link = findContact(ctx.db, ws.id, contactId);
  const earlier = parseJsonObject(link?.metadata_json);
  if (earlier["restriction"] === "do_not_contact") return { contact: null, homouUpdated: false };

  const nextEmail = readNonEmptyString(fields, "email");
  const nextStatus = readNonEmptyString(fields, "email_status") ?? (nextEmail ? (paid ? "vendor_verified" : "published") : undefined);
  const guessOnly = nextStatus === "inferred_only";
  const knownEmail = readNonEmptyString(earlier, "email");
  const catchAll = readBoolean(fields, "catch_all");
  const keepsVerified = guessOnly && knownEmail !== undefined;
  const email = guessOnly
    ? (knownEmail ?? null)
    : (nextEmail ?? knownEmail ?? (isVerifiedEmail(nextStatus) ? readNonEmptyString(earlier, "inferred_email") : undefined) ?? null);
  const openHolds = readStringArray(earlier, "holds").filter(
    (hold) => !(email && (hold === "find_email" || hold === "verify_email")) && !(catchAll === false && hold === "validate_catch_all"),
  );
  const extras = Object.entries(fields).filter(([key]) => !CONTACT_IDENTITY_FIELDS.has(key));

  const merged: JsonObject = {
    ...earlier,
    ...Object.fromEntries(extras.filter(([key]) => earlier[key] === undefined || earlier[key] === null || earlier[key] === "")),
    email,
    inferred_email: guessOnly ? (nextEmail ?? earlier["inferred_email"] ?? null) : email ? null : (earlier["inferred_email"] ?? null),
    email_status: keepsVerified ? earlier["email_status"] : (nextStatus ?? earlier["email_status"] ?? "unknown"),
    catch_all: catchAll ?? earlier["catch_all"] ?? false,
    holds: [...new Set([...openHolds, ...holds])],
  };
  const readiness = contactReadiness({ ...merged, readiness: earlier["readiness"] === "replied" ? "replied" : undefined });
  const metadata: JsonObject = { ...merged, readiness };
  if (link) {
    upsertEntityLink(ctx.db, {
      workspaceId: ws.id,
      localKind: "contact",
      localKey: link.local_key,
      homouTable: "contacts",
      homouId: link.homou_id,
      metadata,
    });
    queueRow(ctx, ws.id, "entity_links", link.id);
  }
  const homouId = link?.homou_id ?? contactId;
  const bridge = resolveHomouBridge(ctx, ws);
  const { email: homouEmail, custom } = contactToHomou(link || nextStatus ? metadata : Object.fromEntries(extras));
  const updated =
    bridge && !isUlid(homouId) ? await bridge.updateContact(homouId, { ...(homouEmail ? { email: homouEmail } : {}), custom }) : undefined;
  return { contact: link ? { ...metadata, id: homouId } : null, homouUpdated: updated?.ok ?? false };
}

export async function runEnrichTool(ctx: EngineContext, args: JsonObject): Promise<ToolResponse> {
  const op = readNonEmptyString(args, "op") ?? "preview";
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) {
    return errResponse("gtm_enrich", op, "Workspace not found");
  }
  const { budgetCapCents: savedCapCents } = parseSafetyConfig(ws.safety_json);
  const spentCents = getWorkspaceSpentCents(ctx, ws.id);
  const budgetCapCents = Math.min(savedCapCents, readNumber(args, "budget_cap_cents") ?? savedCapCents);

  if (op === "list") {
    const runs = queryAll<EnrichmentRunRow>(
      ctx.db,
      "SELECT * FROM enrichment_runs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 100",
      ws.id,
    );
    return okResponse("gtm_enrich", op, { runs, spentCents, budgetCapCents });
  }
  if (op !== "preview" && op !== "run") {
    return errResponse("gtm_enrich", op, `Unsupported gtm_enrich op "${op}"`);
  }

  const tier = parseTier(readNonEmptyString(args, "tier"));
  if (!tier) {
    return errResponse("gtm_enrich", op, `Unknown tier "${readNonEmptyString(args, "tier") ?? ""}"; expected ${TIERS.join(", ")}`);
  }
  const free = isFreeTier(tier);
  const provider = (readNonEmptyString(args, "provider") ?? (free ? TIER_KEYS[tier].slice(2) : "hunter")).toLowerCase();
  const unitCost = free ? 0 : (PROVIDER_COST_CENTS[provider] ?? 15);
  const freeExhausted = readBoolean(args, "free_exhausted") ?? false;

  if (op === "preview") {
    const count = Math.max(1, Math.trunc(readNumber(args, "count") ?? 1));
    const estimatedCents = unitCost * count;
    return okResponse("gtm_enrich", op, {
      tier,
      tierRank: tierRank(tier),
      freeTier: free,
      provider,
      count,
      estimatedCents,
      spentCents,
      budgetCapCents,
      remainingBudgetCents: Math.max(0, budgetCapCents - spentCents),
      permitted: free || canRunPaidEnrich(freeExhausted, true, estimatedCents, spentCents, budgetCapCents),
      waterfallOrder: TIERS,
    });
  }

  const contactId = readNonEmptyString(args, "homou_contact_id") ?? readNonEmptyString(args, "contact_id") ?? null;
  const companyId = readNonEmptyString(args, "homou_company_id") ?? readNonEmptyString(args, "org_id") ?? null;
  const previewed = readBoolean(args, "previewed") ?? false;
  const costCents = free ? 0 : Math.max(unitCost, readNumber(args, "estimated_cents") ?? 0);
  const permitted = free || canRunPaidEnrich(freeExhausted, previewed, costCents, spentCents, budgetCapCents);
  const fields = readObject(args, "fields");
  const holds = new Set(readStringArray(args, "holds"));
  if (permitted && readBoolean(fields, "catch_all") === true) holds.add("validate_catch_all");
  if (permitted && contactId && holds.size === 0 && !readNonEmptyString(fields, "email")) {
    const known = parseJsonObject(findContact(ctx.db, ws.id, contactId)?.metadata_json);
    const confirmsGuess = isVerifiedEmail(readNonEmptyString(fields, "email_status")) && Boolean(readNonEmptyString(known, "inferred_email"));
    if (!readNonEmptyString(known, "email") && !confirmsGuess) holds.add("find_email");
  }

  const runId = createUlid();
  ctx.db
    .prepare(
      `INSERT INTO enrichment_runs (
        id, workspace_id, homou_company_id, homou_contact_id, waterfall_tier, provider, status,
        fields_written_json, holds_json, credits_used, cost_cents, provenance_url, actor_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      runId,
      ws.id,
      companyId,
      contactId,
      TIER_KEYS[tier],
      provider,
      !permitted ? "budget_capped" : Object.keys(fields).length > 0 ? "hit" : "miss",
      permitted ? JSON.stringify(fields) : "{}",
      JSON.stringify([...holds]),
      free || !permitted ? 0 : Math.max(1, readNumber(args, "credits_used") ?? 1),
      permitted ? costCents : 0,
      readNonEmptyString(args, "provenance_url") ?? null,
      ctx.actorId,
      Date.now(),
    );
  queueRow(ctx, ws.id, "enrichment_runs", runId);
  if (!permitted) {
    const reason = !freeExhausted
      ? "Free tiers must be exhausted before calling paid BYOK enrichment"
      : !previewed
        ? "Paid BYOK enrichment requires an explicit cost preview first"
        : `Estimated cost (${costCents}c) exceeds remaining budget (${Math.max(0, budgetCapCents - spentCents)}c)`;
    return errResponse("gtm_enrich", op, reason, { runId, tier, spentCents, estimatedCents: costCents, budgetCapCents });
  }

  const applied = contactId
    ? await applyToContact(ctx, ws, contactId, { fields, holds: [...holds], paid: !free })
    : { contact: null, homouUpdated: false };
  return okResponse("gtm_enrich", op, {
    run: queryOne<EnrichmentRunRow>(ctx.db, "SELECT * FROM enrichment_runs WHERE id = ?", runId),
    ...applied,
    spentCents: spentCents + costCents,
    budgetCapCents,
  });
}
