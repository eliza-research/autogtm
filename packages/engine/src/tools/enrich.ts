// spec/engine/index.md, "Story: Run free-first enrichment within budget"
import { canRunPaidEnrich, isFreeTier, tierRank } from "../../gen/engine.ts";
import { parseStringArray, readBoolean, readNonEmptyString, readNumber, readObject } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import type { ContactRow, EnrichTier, EnrichmentRunRow, ToolResponse } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { parseSafetyConfig, queryAll, queryOne } from "../db/database.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, okResponse, recordOutboxOp, resolveWorkspace } from "./context.ts";

const PROVIDER_COST_CENTS: Readonly<Record<string, number>> = {
  cache: 0,
  repo_csv: 0,
  public_dns_mx: 0,
  agent_research: 0,
  apollo: 15,
  hunter: 12,
  exa: 8,
  firecrawl: 6,
  pdl: 20,
};

function mapTierToDb(tier: EnrichTier): EnrichmentRunRow["waterfall_tier"] {
  if (tier === "Cache") return "0_cache";
  if (tier === "RepoCsv") return "1_repo_csv";
  if (tier === "PublicDnsMx") return "2_public_dns_mx";
  if (tier === "AgentResearch") return "3_agent_research";
  return "4_byok_api";
}

function parseTier(raw: string | undefined): EnrichTier {
  if (raw === "Cache" || raw === "0_cache") return "Cache";
  if (raw === "RepoCsv" || raw === "1_repo_csv") return "RepoCsv";
  if (raw === "PublicDnsMx" || raw === "2_public_dns_mx") return "PublicDnsMx";
  if (raw === "AgentResearch" || raw === "3_agent_research") return "AgentResearch";
  if (raw === "ByokApi" || raw === "4_byok_api") return "ByokApi";
  return "PublicDnsMx";
}

function getWorkspaceSpentCents(ctx: EngineContext, workspaceId: string): number {
  const row = queryOne<{ total: number | null }>(
    ctx.db,
    "SELECT SUM(cost_cents) as total FROM enrichment_runs WHERE workspace_id = ? AND status != 'dry_run'",
    workspaceId,
  );
  return row?.total ?? 0;
}

export function runEnrichTool(ctx: EngineContext, args: JsonObject): ToolResponse {
  const op = readNonEmptyString(args, "op") ?? "preview";
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) {
    return errResponse("gtm_enrich", op, "Workspace not found");
  }
  const safety = parseSafetyConfig(ws.safety_json);
  const spentCents = getWorkspaceSpentCents(ctx, ws.id);
  const budgetCapCents = readNumber(args, "budget_cap_cents") ?? safety.budgetCapCents;
  const nowMs = Date.now();

  if (op === "preview") {
    const tier = parseTier(readNonEmptyString(args, "tier"));
    const provider = (readNonEmptyString(args, "provider") ?? (tier === "ByokApi" ? "hunter" : "public_dns_mx")).toLowerCase();
    const count = Math.max(1, Math.trunc(readNumber(args, "count") ?? 1));
    const unitCost = isFreeTier(tier) ? 0 : (PROVIDER_COST_CENTS[provider] ?? 15);
    const estimatedCents = unitCost * count;
    const freeExhausted = readBoolean(args, "free_exhausted") ?? isFreeTier(tier);
    const permitted = isFreeTier(tier) || canRunPaidEnrich(freeExhausted, true, estimatedCents, spentCents, budgetCapCents);

    return okResponse("gtm_enrich", op, {
      tier,
      tierRank: tierRank(tier),
      freeTier: isFreeTier(tier),
      provider,
      count,
      estimatedCents,
      spentCents,
      budgetCapCents,
      remainingBudgetCents: Math.max(0, budgetCapCents - spentCents),
      permitted,
      waterfallOrder: ["Cache", "RepoCsv", "PublicDnsMx", "AgentResearch", "ByokApi"],
    });
  }

  if (op === "run") {
    const tier = parseTier(readNonEmptyString(args, "tier"));
    const provider = (readNonEmptyString(args, "provider") ?? (tier === "ByokApi" ? "hunter" : "public_dns_mx")).toLowerCase();
    const contactId = readNonEmptyString(args, "contact_id") ?? null;
    const orgId = readNonEmptyString(args, "org_id") ?? null;
    const freeExhausted = readBoolean(args, "free_exhausted") ?? false;
    const previewed = readBoolean(args, "previewed") ?? false;
    const unitCost = isFreeTier(tier) ? 0 : (PROVIDER_COST_CENTS[provider] ?? 15);
    const estimatedCents = readNumber(args, "estimated_cents") ?? unitCost;
    const runId = createUlid(nowMs);

    if (!isFreeTier(tier)) {
      if (!canRunPaidEnrich(freeExhausted, previewed, estimatedCents, spentCents, budgetCapCents)) {
        ctx.db
          .prepare(
            `INSERT INTO enrichment_runs (
              id, workspace_id, org_id, contact_id, waterfall_tier, provider, status,
              fields_written_json, credits_used, cost_cents, actor_id, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'budget_capped', '{}', 0, 0, ?, ?)`,
          )
          .run(runId, ws.id, orgId, contactId, mapTierToDb(tier), provider, ctx.actorId, nowMs);
        const reason = !freeExhausted
          ? "Free tiers must be exhausted before calling paid BYOK enrichment"
          : !previewed
            ? "Paid BYOK enrichment requires an explicit cost preview first"
            : `Estimated cost (${estimatedCents}c) exceeds remaining budget (${Math.max(0, budgetCapCents - spentCents)}c)`;
        return errResponse("gtm_enrich", op, reason, {
          runId,
          tier,
          spentCents,
          estimatedCents,
          budgetCapCents,
        });
      }
    }

    const fields = readObject(args, "fields");
    const creditsUsed = isFreeTier(tier) ? 0 : Math.max(1, readNumber(args, "credits_used") ?? 1);
    const costCents = isFreeTier(tier) ? 0 : estimatedCents;
    const provenanceUrl = readNonEmptyString(args, "provenance_url") ?? null;

    ctx.db
      .prepare(
        `INSERT INTO enrichment_runs (
          id, workspace_id, org_id, contact_id, waterfall_tier, provider, status,
          fields_written_json, credits_used, cost_cents, provenance_url, actor_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'hit', ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        runId,
        ws.id,
        orgId,
        contactId,
        mapTierToDb(tier),
        provider,
        JSON.stringify(fields),
        creditsUsed,
        costCents,
        provenanceUrl,
        ctx.actorId,
        nowMs,
      );

    let updatedContact: ContactRow | undefined;
    if (contactId) {
      const contact = queryOne<ContactRow>(
        ctx.db,
        "SELECT * FROM contacts WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
        contactId,
        ws.id,
      );
      if (contact && contact.restriction !== "do_not_contact") {
        const nextEmail = readNonEmptyString(fields, "email") ?? contact.email;
        const nextEmailStatus =
          readNonEmptyString(fields, "email_status") ??
          (isFreeTier(tier) ? (nextEmail ? "published" : contact.email_status) : "vendor_verified");
        const nextCatchAll =
          readBoolean(fields, "catch_all") !== undefined
            ? readBoolean(fields, "catch_all")
              ? 1
              : 0
            : contact.catch_all;
        const nextHolds = parseStringArray(contact.holds_json).filter(
          (hold) => hold !== "find_email" && hold !== "verify_email",
        );
        if (nextCatchAll === 1 && !nextHolds.includes("validate_catch_all")) {
          nextHolds.push("validate_catch_all");
        }
        const nextReadiness = nextEmail ? "ready" : contact.readiness;
        ctx.db
          .prepare(
            `UPDATE contacts
             SET email = ?, email_status = ?, catch_all = ?, readiness = ?, holds_json = ?,
                 source_observed_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(nextEmail, nextEmailStatus, nextCatchAll, nextReadiness, JSON.stringify(nextHolds), nowMs, nowMs, contact.id);
        updatedContact = queryOne<ContactRow>(ctx.db, "SELECT * FROM contacts WHERE id = ?", contact.id);
      }
    }

    const run = queryOne<EnrichmentRunRow>(ctx.db, "SELECT * FROM enrichment_runs WHERE id = ?", runId);
    recordOutboxOp(ctx, ws.id, "append", "enrichment_runs", runId, {
      waterfall_tier: mapTierToDb(tier),
      provider,
      cost_cents: costCents,
    });
    return okResponse("gtm_enrich", op, {
      run,
      contact: updatedContact ?? null,
      spentCents: spentCents + costCents,
      budgetCapCents,
    });
  }

  if (op === "list") {
    const runs = queryAll<EnrichmentRunRow>(
      ctx.db,
      "SELECT * FROM enrichment_runs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 100",
      ws.id,
    );
    return okResponse("gtm_enrich", op, { runs, spentCents, budgetCapCents });
  }

  return errResponse("gtm_enrich", op, `Unsupported gtm_enrich op "${op}"`);
}
