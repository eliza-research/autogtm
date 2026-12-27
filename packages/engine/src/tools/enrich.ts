// spec/engine/index.md, "Story: Run free-first enrichment within budget"
import { canRunPaidEnrich, isFreeTier, tierRank } from "../../gen/engine.ts";
import { parseJsonObject, parseStringArray, readBoolean, readNonEmptyString, readNumber, readObject, readStringArray } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import type { EnrichTier, EnrichmentRunRow, ToolResponse } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { findEntityLink, parseSafetyConfig, queryAll, queryOne, upsertEntityLink } from "../db/database.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, okResponse, recordOutboxOp, resolveHomouBridge, resolveWorkspace } from "./context.ts";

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

export async function runEnrichTool(ctx: EngineContext, args: JsonObject): Promise<ToolResponse> {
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
    const contactId = readNonEmptyString(args, "homou_contact_id") ?? readNonEmptyString(args, "contact_id") ?? null;
    const companyId = readNonEmptyString(args, "homou_company_id") ?? readNonEmptyString(args, "org_id") ?? null;
    const freeExhausted = readBoolean(args, "free_exhausted") ?? false;
    const previewed = readBoolean(args, "previewed") ?? false;
    const unitCost = isFreeTier(tier) ? 0 : (PROVIDER_COST_CENTS[provider] ?? 15);
    const estimatedCents = readNumber(args, "estimated_cents") ?? unitCost;
    const explicitHolds = readStringArray(args, "holds");
    const runId = createUlid(nowMs);

    if (!isFreeTier(tier)) {
      if (!canRunPaidEnrich(freeExhausted, previewed, estimatedCents, spentCents, budgetCapCents)) {
        ctx.db
          .prepare(
            `INSERT INTO enrichment_runs (
              id, workspace_id, homou_company_id, homou_contact_id, waterfall_tier, provider, status,
              fields_written_json, holds_json, credits_used, cost_cents, actor_id, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'budget_capped', '{}', ?, 0, 0, ?, ?)`,
          )
          .run(runId, ws.id, companyId, contactId, mapTierToDb(tier), provider, JSON.stringify(explicitHolds), ctx.actorId, nowMs);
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
    const nextEmail = readNonEmptyString(fields, "email");
    const nextCatchAll = readBoolean(fields, "catch_all");
    const computedHolds = new Set<string>(explicitHolds);
    if (!nextEmail && computedHolds.size === 0) {
      computedHolds.add("find_email");
    }
    if (nextCatchAll === true) {
      computedHolds.add("validate_catch_all");
    }
    const holdsArr = [...computedHolds];

    ctx.db
      .prepare(
        `INSERT INTO enrichment_runs (
          id, workspace_id, homou_company_id, homou_contact_id, waterfall_tier, provider, status,
          fields_written_json, holds_json, credits_used, cost_cents, provenance_url, actor_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'hit', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        runId,
        ws.id,
        companyId,
        contactId,
        mapTierToDb(tier),
        provider,
        JSON.stringify(fields),
        JSON.stringify(holdsArr),
        creditsUsed,
        costCents,
        provenanceUrl,
        ctx.actorId,
        nowMs,
      );

    let updatedContact: Record<string, unknown> | null = null;
    let homouUpdated = false;
    if (contactId) {
      const link = findEntityLink(ctx.db, ws.id, "contact", contactId);
      const prevMeta = link ? parseJsonObject(link.metadata_json) : {};
      const prevHolds = parseStringArray(JSON.stringify(prevMeta["holds"] ?? []));
      const mergedHolds = prevHolds.filter((h) => h !== "find_email" && h !== "verify_email");
      for (const h of holdsArr) {
        if (!mergedHolds.includes(h)) mergedHolds.push(h);
      }
      const resolvedEmail = nextEmail ?? readNonEmptyString(prevMeta, "email") ?? null;
      const emailStatus =
        readNonEmptyString(fields, "email_status") ??
        (isFreeTier(tier) ? (resolvedEmail ? "published" : "unknown") : "vendor_verified");
      const readiness = resolvedEmail ? "ready" : (readNonEmptyString(prevMeta, "readiness") ?? "needs_email");

      if (link && prevMeta["restriction"] !== "do_not_contact") {
        const nextMeta = {
          ...prevMeta,
          email: emailStatus === "inferred_only" ? null : resolvedEmail,
          ...(emailStatus === "inferred_only" && resolvedEmail ? { inferred_email: resolvedEmail } : {}),
          email_status: emailStatus,
          catch_all: nextCatchAll ?? prevMeta["catch_all"] ?? false,
          readiness,
          holds: mergedHolds,
        };
        const saved = upsertEntityLink(ctx.db, {
          workspaceId: ws.id,
          localKind: "contact",
          localKey: link.local_key,
          homouTable: "contacts",
          homouId: link.homou_id,
          metadata: nextMeta,
          nowMs,
        });
        updatedContact = { ...nextMeta, id: saved.homou_id };
      }

      const bridge = resolveHomouBridge(ctx, ws, args);
      if (bridge && prevMeta["restriction"] !== "do_not_contact") {
        const patch: Record<string, unknown> = {
          ...(resolvedEmail && emailStatus !== "inferred_only" ? { email: resolvedEmail } : {}),
          custom: {
            gtm_email_status: emailStatus,
            ...(resolvedEmail && emailStatus === "inferred_only" ? { gtm_inferred_email: resolvedEmail } : {}),
            gtm_readiness: readiness,
            gtm_holds: mergedHolds,
          },
        };
        const remoteRes = await bridge.updateContact(link?.homou_id ?? contactId, patch);
        homouUpdated = remoteRes.ok;
      }
    }

    const run = queryOne<EnrichmentRunRow>(ctx.db, "SELECT * FROM enrichment_runs WHERE id = ?", runId);
    recordOutboxOp(ctx, ws.id, "append", "enrichment_runs", runId, {
      homou_company_id: companyId,
      homou_contact_id: contactId,
      waterfall_tier: mapTierToDb(tier),
      provider,
      holds_json: JSON.stringify(holdsArr),
      cost_cents: costCents,
    });
    return okResponse("gtm_enrich", op, {
      run,
      contact: updatedContact,
      homouUpdated,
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
