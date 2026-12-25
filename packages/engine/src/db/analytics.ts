// spec/engine/index.md, "Story: Configure composable project modules"
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { parseJsonObject, parseStringArray, readNumber } from "../core/json.ts";
import type {
  ClaimLeaseRow,
  ClaimRow,
  ContactRow,
  ContentItemRow,
  DashboardCounts,
  DashboardSnapshot,
  DeadlineItem,
  EnrichmentRunRow,
  EnrichmentSummary,
  FunnelMetrics,
  MarketStatus,
  MarketSummaryRow,
  MessageRow,
  OrgRow,
  OutreachDraftRow,
  PipelineEntryRow,
  ReadinessBreakdown,
  SegmentRow,
  SignalRow,
  SuppressionRow,
  SyncRecordRow,
  TrackSummary,
  WorkbookItem,
  WorkbookPipelineBadge,
  WorkbookQueryParams,
  WorkbookQueryResult,
  WorkspaceRow,
} from "../core/types.ts";
import { parseSafetyConfig, parseWorkspaceModules, queryAll, queryOne } from "./database.ts";

const SNAPSHOT_LIST_CAP = 100;
const SNAPSHOT_QUEUE_CAP = 50;

function resolveWorkspaceRow(db: DatabaseSync, workspaceId?: string): WorkspaceRow | undefined {
  if (workspaceId && workspaceId.trim().length > 0) {
    return queryOne<WorkspaceRow>(
      db,
      "SELECT * FROM workspaces WHERE (id = ? OR slug = ?) AND deleted_at IS NULL",
      workspaceId.trim(),
      workspaceId.trim(),
    );
  }
  return queryOne<WorkspaceRow>(db, "SELECT * FROM workspaces WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1");
}

function countQuery(db: DatabaseSync, sql: string, ...params: SQLInputValue[]): number {
  return queryOne<{ c: number }>(db, sql, ...params)?.c ?? 0;
}

interface ContactCounts {
  total: number;
  ready: number;
  enriching: number;
  held: number;
  fenced: number;
}

interface SqlScope {
  whereSql: string;
  params: SQLInputValue[];
}

interface EligibleContactsIndex {
  readyContactIds: Set<string>;
  heldContactIds: Set<string>;
  readyByOrg: Map<string, string[]>;
  heldByOrg: Map<string, string[]>;
}

interface WorkspaceEntryAggregates {
  trackOrgCounts: Map<string, number>;
  trackReadyCounts: Map<string, number>;
  marketOrgCounts: Map<string, number>;
  marketReadyCounts: Map<string, number>;
  marketHeldCounts: Map<string, number>;
}

function buildContactScope(workspaceId: string, pipelineSlug: string | null): SqlScope {
  if (!pipelineSlug) {
    return {
      whereSql: "contacts.workspace_id = ? AND contacts.deleted_at IS NULL",
      params: [workspaceId],
    };
  }
  return {
    whereSql: `contacts.workspace_id = ? AND contacts.deleted_at IS NULL AND (
      contacts.id IN (
        SELECT contact_id FROM pipeline_entries
        WHERE workspace_id = ? AND pipeline_slug = ? AND deleted_at IS NULL AND contact_id IS NOT NULL
      )
      OR (
        contacts.org_id IS NOT NULL AND contacts.org_id IN (
          SELECT org_id FROM pipeline_entries
          WHERE workspace_id = ? AND pipeline_slug = ? AND deleted_at IS NULL AND org_id IS NOT NULL
        )
      )
    )`,
    params: [workspaceId, workspaceId, pipelineSlug, workspaceId, pipelineSlug],
  };
}

function buildMessageScope(workspaceId: string, pipelineSlug: string | null): SqlScope {
  if (!pipelineSlug) {
    return {
      whereSql: "messages.workspace_id = ?",
      params: [workspaceId],
    };
  }
  return {
    whereSql: `messages.workspace_id = ? AND (
      (messages.draft_id IS NOT NULL AND messages.draft_id IN (
        SELECT id FROM outreach_drafts WHERE workspace_id = ? AND pipeline_slug = ?
      ))
      OR (messages.org_id IS NOT NULL AND messages.org_id IN (
        SELECT org_id FROM pipeline_entries
        WHERE workspace_id = ? AND pipeline_slug = ? AND deleted_at IS NULL AND org_id IS NOT NULL
      ))
    )`,
    params: [workspaceId, workspaceId, pipelineSlug, workspaceId, pipelineSlug],
  };
}

function queryContactCounts(db: DatabaseSync, workspaceId: string, pipelineSlug: string | null): ContactCounts {
  const { whereSql, params } = buildContactScope(workspaceId, pipelineSlug);
  const row = queryOne<{
    total: number;
    ready: number | null;
    enriching: number | null;
    held: number | null;
    fenced: number | null;
  }>(
    db,
    `SELECT
       COUNT(*) as total,
       SUM(CASE WHEN contacts.readiness = 'ready' AND contacts.restriction != 'do_not_contact' THEN 1 ELSE 0 END) as ready,
       SUM(CASE WHEN contacts.readiness = 'enriching' AND contacts.restriction != 'do_not_contact' THEN 1 ELSE 0 END) as enriching,
       SUM(CASE WHEN contacts.readiness = 'fenced' OR contacts.restriction = 'do_not_contact' THEN 1 ELSE 0 END) as fenced,
       SUM(CASE WHEN contacts.readiness NOT IN ('ready', 'replied', 'enriching', 'fenced') AND contacts.restriction != 'do_not_contact' THEN 1 ELSE 0 END) as held
     FROM contacts
     WHERE ${whereSql}`,
    ...params,
  );
  return {
    total: row?.total ?? 0,
    ready: row?.ready ?? 0,
    enriching: row?.enriching ?? 0,
    held: row?.held ?? 0,
    fenced: row?.fenced ?? 0,
  };
}

function addSetValue(map: Map<string, Set<string>>, key: string, value: string): void {
  let set = map.get(key);
  if (!set) {
    set = new Set<string>();
    map.set(key, set);
  }
  set.add(value);
}

function addSetValues(map: Map<string, Set<string>>, key: string, values: readonly string[] | undefined): void {
  if (!values || values.length === 0) {
    return;
  }
  let set = map.get(key);
  if (!set) {
    set = new Set<string>();
    map.set(key, set);
  }
  for (const value of values) {
    set.add(value);
  }
}

function toCountMap(source: ReadonlyMap<string, ReadonlySet<string>>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const [key, set] of source) {
    counts.set(key, set.size);
  }
  return counts;
}

function indexEligibleContacts(db: DatabaseSync, workspaceId: string): EligibleContactsIndex {
  const rows = queryAll<{ id: string; org_id: string | null; readiness: string }>(
    db,
    "SELECT id, org_id, readiness FROM contacts WHERE workspace_id = ? AND deleted_at IS NULL AND restriction != 'do_not_contact'",
    workspaceId,
  );
  const readyContactIds = new Set<string>();
  const heldContactIds = new Set<string>();
  const readyByOrg = new Map<string, string[]>();
  const heldByOrg = new Map<string, string[]>();
  for (const row of rows) {
    if (row.readiness === "ready") {
      readyContactIds.add(row.id);
      if (row.org_id !== null) {
        const list = readyByOrg.get(row.org_id);
        if (list) {
          list.push(row.id);
        } else {
          readyByOrg.set(row.org_id, [row.id]);
        }
      }
    } else if (row.readiness !== "replied" && row.readiness !== "enriching" && row.readiness !== "fenced") {
      heldContactIds.add(row.id);
      if (row.org_id !== null) {
        const list = heldByOrg.get(row.org_id);
        if (list) {
          list.push(row.id);
        } else {
          heldByOrg.set(row.org_id, [row.id]);
        }
      }
    }
  }
  return { readyContactIds, heldContactIds, readyByOrg, heldByOrg };
}

function buildWorkspaceEntryAggregates(db: DatabaseSync, workspaceId: string): WorkspaceEntryAggregates {
  const contacts = indexEligibleContacts(db, workspaceId);
  const entries = queryAll<{
    pipeline_slug: string;
    segment_id: string | null;
    org_id: string | null;
    contact_id: string | null;
  }>(
    db,
    "SELECT pipeline_slug, segment_id, org_id, contact_id FROM pipeline_entries WHERE workspace_id = ? AND deleted_at IS NULL",
    workspaceId,
  );

  const trackOrgs = new Map<string, Set<string>>();
  const trackReady = new Map<string, Set<string>>();
  const marketOrgs = new Map<string, Set<string>>();
  const marketReady = new Map<string, Set<string>>();
  const marketHeld = new Map<string, Set<string>>();

  for (const entry of entries) {
    if (entry.org_id !== null) {
      addSetValue(trackOrgs, entry.pipeline_slug, entry.org_id);
      addSetValues(trackReady, entry.pipeline_slug, contacts.readyByOrg.get(entry.org_id));
    }
    if (entry.contact_id !== null && contacts.readyContactIds.has(entry.contact_id)) {
      addSetValue(trackReady, entry.pipeline_slug, entry.contact_id);
    }
    if (entry.segment_id !== null) {
      if (entry.org_id !== null) {
        addSetValue(marketOrgs, entry.segment_id, entry.org_id);
      }
      if (entry.contact_id !== null) {
        if (contacts.readyContactIds.has(entry.contact_id)) {
          addSetValue(marketReady, entry.segment_id, entry.contact_id);
        } else if (contacts.heldContactIds.has(entry.contact_id)) {
          addSetValue(marketHeld, entry.segment_id, entry.contact_id);
        }
      } else if (entry.org_id !== null) {
        addSetValues(marketReady, entry.segment_id, contacts.readyByOrg.get(entry.org_id));
        addSetValues(marketHeld, entry.segment_id, contacts.heldByOrg.get(entry.org_id));
      }
    }
  }

  return {
    trackOrgCounts: toCountMap(trackOrgs),
    trackReadyCounts: toCountMap(trackReady),
    marketOrgCounts: toCountMap(marketOrgs),
    marketReadyCounts: toCountMap(marketReady),
    marketHeldCounts: toCountMap(marketHeld),
  };
}

function buildFunnelMetrics(
  db: DatabaseSync,
  workspaceId: string,
  pipelineSlug: string | null,
  nowMs: number,
  contactCounts: ContactCounts,
): FunnelMetrics {
  const segRows = pipelineSlug
    ? queryAll<{ status: string; c: number }>(
        db,
        "SELECT status, COUNT(*) as c FROM segments WHERE workspace_id = ? AND pipeline_slug = ? AND deleted_at IS NULL GROUP BY status",
        workspaceId,
        pipelineSlug,
      )
    : queryAll<{ status: string; c: number }>(
        db,
        "SELECT status, COUNT(*) as c FROM segments WHERE workspace_id = ? AND deleted_at IS NULL GROUP BY status",
        workspaceId,
      );
  const segCounts = new Map(segRows.map((r) => [r.status, r.c]));

  const orgsTotal = pipelineSlug
    ? countQuery(
        db,
        "SELECT COUNT(DISTINCT org_id) as c FROM pipeline_entries WHERE workspace_id = ? AND pipeline_slug = ? AND org_id IS NOT NULL AND deleted_at IS NULL",
        workspaceId,
        pipelineSlug,
      )
    : countQuery(db, "SELECT COUNT(*) as c FROM orgs WHERE workspace_id = ? AND deleted_at IS NULL", workspaceId);

  const draftRows = pipelineSlug
    ? queryAll<{ status: string; c: number }>(
        db,
        "SELECT status, COUNT(*) as c FROM outreach_drafts WHERE workspace_id = ? AND pipeline_slug = ? AND deleted_at IS NULL GROUP BY status",
        workspaceId,
        pipelineSlug,
      )
    : queryAll<{ status: string; c: number }>(
        db,
        "SELECT status, COUNT(*) as c FROM outreach_drafts WHERE workspace_id = ? AND deleted_at IS NULL GROUP BY status",
        workspaceId,
      );
  const draftCounts = new Map(draftRows.map((r) => [r.status, r.c]));

  const msgScope = buildMessageScope(workspaceId, pipelineSlug);
  const msgStats = queryOne<{ replies_total: number | null; needs_reply: number | null }>(
    db,
    `SELECT
       SUM(CASE WHEN messages.direction = 'inbound' THEN 1 ELSE 0 END) as replies_total,
       SUM(CASE WHEN messages.thread_status IN ('hot', 'needs_reply') THEN 1 ELSE 0 END) as needs_reply
     FROM messages
     WHERE ${msgScope.whereSql}`,
    ...msgScope.params,
  );
  const repliesTotal = msgStats?.replies_total ?? 0;
  const needsReply = msgStats?.needs_reply ?? 0;

  const signalsNew = pipelineSlug
    ? countQuery(
        db,
        "SELECT COUNT(*) as c FROM signals WHERE workspace_id = ? AND pipeline_slug = ? AND status = 'new' AND deleted_at IS NULL",
        workspaceId,
        pipelineSlug,
      )
    : countQuery(
        db,
        "SELECT COUNT(*) as c FROM signals WHERE workspace_id = ? AND status = 'new' AND deleted_at IS NULL",
        workspaceId,
      );

  const entryDeadlines = pipelineSlug
    ? countQuery(
        db,
        "SELECT COUNT(*) as c FROM pipeline_entries WHERE workspace_id = ? AND pipeline_slug = ? AND deadline_at IS NOT NULL AND deadline_at >= ? AND stage_type = 'open' AND deleted_at IS NULL",
        workspaceId,
        pipelineSlug,
        nowMs,
      )
    : countQuery(
        db,
        "SELECT COUNT(*) as c FROM pipeline_entries WHERE workspace_id = ? AND deadline_at IS NOT NULL AND deadline_at >= ? AND stage_type = 'open' AND deleted_at IS NULL",
        workspaceId,
        nowMs,
      );
  const signalDeadlines = pipelineSlug
    ? countQuery(
        db,
        "SELECT COUNT(*) as c FROM signals WHERE workspace_id = ? AND pipeline_slug = ? AND kind = 'event_deadline' AND status NOT IN ('dismissed', 'expired') AND COALESCE(expires_at, observed_at) >= ? AND deleted_at IS NULL",
        workspaceId,
        pipelineSlug,
        nowMs,
      )
    : countQuery(
        db,
        "SELECT COUNT(*) as c FROM signals WHERE workspace_id = ? AND kind = 'event_deadline' AND status NOT IN ('dismissed', 'expired') AND COALESCE(expires_at, observed_at) >= ? AND deleted_at IS NULL",
        workspaceId,
        nowMs,
      );

  const contentTotal = pipelineSlug
    ? countQuery(
        db,
        "SELECT COUNT(*) as c FROM content_items WHERE workspace_id = ? AND pipeline_slug = ? AND deleted_at IS NULL",
        workspaceId,
        pipelineSlug,
      )
    : countQuery(
        db,
        "SELECT COUNT(*) as c FROM content_items WHERE workspace_id = ? AND deleted_at IS NULL",
        workspaceId,
      );

  return {
    marketsActive: segCounts.get("active") ?? 0,
    marketsTesting: segCounts.get("testing") ?? 0,
    marketsPaused: segCounts.get("paused") ?? 0,
    marketsIgnored: segCounts.get("ignored") ?? 0,
    orgsTotal,
    contactsTotal: contactCounts.total,
    contactsReady: contactCounts.ready,
    contactsHeld: contactCounts.held,
    contactsFenced: contactCounts.fenced,
    draftsPending: draftCounts.get("pending_approval") ?? 0,
    draftsApproved: draftCounts.get("approved") ?? 0,
    draftsSent: draftCounts.get("sent") ?? 0,
    repliesTotal,
    needsReply,
    signalsNew,
    deadlinesUpcoming: entryDeadlines + signalDeadlines,
    contentTotal,
  };
}

function buildReadinessBreakdown(
  db: DatabaseSync,
  workspaceId: string,
  pipelineSlug: string | null,
  contactCounts: ContactCounts,
): ReadinessBreakdown {
  const { whereSql, params } = buildContactScope(workspaceId, pipelineSlug);
  const holdRows = queryAll<{ hold_code: string; c: number }>(
    db,
    `SELECT CAST(j.value AS TEXT) as hold_code, COUNT(*) as c
     FROM contacts, json_each(contacts.holds_json) j
     WHERE ${whereSql} AND json_valid(contacts.holds_json)
     GROUP BY j.value
     ORDER BY c DESC
     LIMIT 20`,
    ...params,
  );
  const holdCodeCounts: Record<string, number> = {};
  for (const row of holdRows) {
    if (row.hold_code) {
      holdCodeCounts[row.hold_code] = row.c;
    }
  }

  return {
    ready: contactCounts.ready,
    enriching: contactCounts.enriching,
    held: contactCounts.held,
    fenced: contactCounts.fenced,
    holdCodeCounts,
  };
}

function buildEnrichmentSummary(db: DatabaseSync, workspaceId: string, budgetCapCents: number): EnrichmentSummary {
  const row = queryOne<{ free_runs: number | null; paid_runs: number | null; cost_cents: number | null }>(
    db,
    `SELECT
       SUM(CASE WHEN waterfall_tier != '4_byok_api' THEN 1 ELSE 0 END) as free_runs,
       SUM(CASE WHEN waterfall_tier = '4_byok_api' THEN 1 ELSE 0 END) as paid_runs,
       SUM(CASE WHEN status != 'dry_run' THEN cost_cents ELSE 0 END) as cost_cents
     FROM enrichment_runs
     WHERE workspace_id = ?`,
    workspaceId,
  );
  const freeRuns = row?.free_runs ?? 0;
  const paidRuns = row?.paid_runs ?? 0;
  return {
    freeRuns,
    paidRuns,
    totalRuns: freeRuns + paidRuns,
    costCents: row?.cost_cents ?? 0,
    budgetCapCents,
  };
}

function buildTrackSummaries(
  db: DatabaseSync,
  workspaceId: string,
  configured: ReadonlyArray<{ slug: string; name: string; status: "active" | "paused"; goal?: string; stages: string[] }>,
  entryAggregates: WorkspaceEntryAggregates,
): TrackSummary[] {
  const marketCounts = new Map(
    queryAll<{ pipeline_slug: string; c: number }>(
      db,
      "SELECT pipeline_slug, COUNT(*) as c FROM segments WHERE workspace_id = ? AND status != 'ignored' AND deleted_at IS NULL GROUP BY pipeline_slug",
      workspaceId,
    ).map((r) => [r.pipeline_slug, r.c]),
  );
  const orgCounts = entryAggregates.trackOrgCounts;
  const readyCounts = entryAggregates.trackReadyCounts;
  const draftCounts = new Map(
    queryAll<{ pipeline_slug: string; c: number }>(
      db,
      "SELECT pipeline_slug, COUNT(*) as c FROM outreach_drafts WHERE workspace_id = ? AND status = 'pending_approval' AND deleted_at IS NULL GROUP BY pipeline_slug",
      workspaceId,
    ).map((r) => [r.pipeline_slug, r.c]),
  );
  const signalCounts = new Map(
    queryAll<{ pipeline_slug: string; c: number }>(
      db,
      "SELECT pipeline_slug, COUNT(*) as c FROM signals WHERE workspace_id = ? AND status = 'new' AND deleted_at IS NULL GROUP BY pipeline_slug",
      workspaceId,
    ).map((r) => [r.pipeline_slug, r.c]),
  );

  const seen = new Set<string>();
  const result: TrackSummary[] = [];
  for (const pipe of configured) {
    seen.add(pipe.slug);
    result.push({
      slug: pipe.slug,
      name: pipe.name,
      status: pipe.status,
      goal: pipe.goal ?? null,
      stages: [...pipe.stages],
      marketsCount: marketCounts.get(pipe.slug) ?? 0,
      orgsCount: orgCounts.get(pipe.slug) ?? 0,
      contactsReady: readyCounts.get(pipe.slug) ?? 0,
      draftsPending: draftCounts.get(pipe.slug) ?? 0,
      signalsCount: signalCounts.get(pipe.slug) ?? 0,
    });
  }

  const discoveredSlugs = new Set<string>([
    ...marketCounts.keys(),
    ...orgCounts.keys(),
    ...draftCounts.keys(),
    ...signalCounts.keys(),
  ]);
  for (const slug of discoveredSlugs) {
    if (seen.has(slug)) {
      continue;
    }
    result.push({
      slug,
      name: slug,
      status: "active",
      goal: null,
      stages: ["research", "qualified", "outreach", "replied", "meeting", "won", "lost"],
      marketsCount: marketCounts.get(slug) ?? 0,
      orgsCount: orgCounts.get(slug) ?? 0,
      contactsReady: readyCounts.get(slug) ?? 0,
      draftsPending: draftCounts.get(slug) ?? 0,
      signalsCount: signalCounts.get(slug) ?? 0,
    });
  }

  return result;
}

function buildMarketSummaries(
  db: DatabaseSync,
  workspaceId: string,
  segments: readonly SegmentRow[],
  entryAggregates: WorkspaceEntryAggregates,
): MarketSummaryRow[] {
  const orgCounts = entryAggregates.marketOrgCounts;
  const readyCounts = entryAggregates.marketReadyCounts;
  const heldCounts = entryAggregates.marketHeldCounts;
  const draftCounts = new Map(
    queryAll<{ segment_id: string; c: number }>(
      db,
      "SELECT segment_id, COUNT(*) as c FROM outreach_drafts WHERE workspace_id = ? AND segment_id IS NOT NULL AND deleted_at IS NULL GROUP BY segment_id",
      workspaceId,
    ).map((r) => [r.segment_id, r.c]),
  );

  return segments.map((seg) => ({
    ...seg,
    orgsCount: orgCounts.get(seg.id) ?? 0,
    readyCount: readyCounts.get(seg.id) ?? 0,
    heldCount: heldCounts.get(seg.id) ?? 0,
    draftsCount: draftCounts.get(seg.id) ?? 0,
  }));
}

function buildDeadlines(db: DatabaseSync, workspaceId: string, pipelineSlug: string | null, nowMs: number): DeadlineItem[] {
  const entryRows = pipelineSlug
    ? queryAll<PipelineEntryRow>(
        db,
        "SELECT * FROM pipeline_entries WHERE workspace_id = ? AND pipeline_slug = ? AND deadline_at IS NOT NULL AND deadline_at >= ? AND stage_type = 'open' AND deleted_at IS NULL ORDER BY deadline_at ASC LIMIT ?",
        workspaceId,
        pipelineSlug,
        nowMs,
        SNAPSHOT_QUEUE_CAP,
      )
    : queryAll<PipelineEntryRow>(
        db,
        "SELECT * FROM pipeline_entries WHERE workspace_id = ? AND deadline_at IS NOT NULL AND deadline_at >= ? AND stage_type = 'open' AND deleted_at IS NULL ORDER BY deadline_at ASC LIMIT ?",
        workspaceId,
        nowMs,
        SNAPSHOT_QUEUE_CAP,
      );

  const signalRows = pipelineSlug
    ? queryAll<SignalRow>(
        db,
        "SELECT * FROM signals WHERE workspace_id = ? AND pipeline_slug = ? AND kind = 'event_deadline' AND status NOT IN ('dismissed', 'expired') AND COALESCE(expires_at, observed_at) >= ? AND deleted_at IS NULL ORDER BY COALESCE(expires_at, observed_at) ASC LIMIT ?",
        workspaceId,
        pipelineSlug,
        nowMs,
        SNAPSHOT_QUEUE_CAP,
      )
    : queryAll<SignalRow>(
        db,
        "SELECT * FROM signals WHERE workspace_id = ? AND kind = 'event_deadline' AND status NOT IN ('dismissed', 'expired') AND COALESCE(expires_at, observed_at) >= ? AND deleted_at IS NULL ORDER BY COALESCE(expires_at, observed_at) ASC LIMIT ?",
        workspaceId,
        nowMs,
        SNAPSHOT_QUEUE_CAP,
      );

  const combined: DeadlineItem[] = [
    ...entryRows.map((entry) => ({
      id: entry.id,
      source: "entry" as const,
      pipelineSlug: entry.pipeline_slug,
      orgId: entry.org_id,
      title: entry.title,
      deadlineAt: entry.deadline_at ?? nowMs,
      stage: entry.stage,
      eligibilityVerdict: entry.eligibility_verdict,
      sourceUrl: null,
    })),
    ...signalRows.map((sig) => ({
      id: sig.id,
      source: "signal" as const,
      pipelineSlug: sig.pipeline_slug,
      orgId: sig.org_id,
      title: sig.summary,
      deadlineAt: sig.expires_at ?? sig.observed_at,
      stage: sig.status,
      eligibilityVerdict: null,
      sourceUrl: sig.source_url,
    })),
  ];

  combined.sort((a, b) => a.deadlineAt - b.deadlineAt);
  return combined.slice(0, SNAPSHOT_QUEUE_CAP);
}

function fetchSnapshotRows(
  db: DatabaseSync,
  workspaceId: string,
  activePipe: string | null,
  nowMs: number,
) {
  const segments = activePipe
    ? queryAll<SegmentRow>(
        db,
        "SELECT * FROM segments WHERE workspace_id = ? AND pipeline_slug = ? AND deleted_at IS NULL ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'testing' THEN 1 WHEN 'paused' THEN 2 ELSE 3 END, updated_at DESC LIMIT ?",
        workspaceId,
        activePipe,
        SNAPSHOT_LIST_CAP,
      )
    : queryAll<SegmentRow>(
        db,
        "SELECT * FROM segments WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'testing' THEN 1 WHEN 'paused' THEN 2 ELSE 3 END, updated_at DESC LIMIT ?",
        workspaceId,
        SNAPSHOT_LIST_CAP,
      );
  const claims = queryAll<ClaimRow>(
    db,
    "SELECT * FROM claims WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY code ASC LIMIT 200",
    workspaceId,
  );
  const orgs = activePipe
    ? queryAll<OrgRow>(
        db,
        `SELECT o.* FROM orgs o
         WHERE o.workspace_id = ? AND o.deleted_at IS NULL
           AND EXISTS (SELECT 1 FROM pipeline_entries pe WHERE pe.workspace_id = o.workspace_id AND pe.org_id = o.id AND pe.pipeline_slug = ? AND pe.deleted_at IS NULL)
         ORDER BY o.updated_at DESC LIMIT ?`,
        workspaceId,
        activePipe,
        SNAPSHOT_LIST_CAP,
      )
    : queryAll<OrgRow>(
        db,
        "SELECT * FROM orgs WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT ?",
        workspaceId,
        SNAPSHOT_LIST_CAP,
      );
  const contactScope = buildContactScope(workspaceId, activePipe);
  const contacts = queryAll<ContactRow>(
    db,
    `SELECT contacts.* FROM contacts
     WHERE ${contactScope.whereSql}
     ORDER BY contacts.updated_at DESC LIMIT ?`,
    ...contactScope.params,
    SNAPSHOT_LIST_CAP,
  );
  const entries = activePipe
    ? queryAll<PipelineEntryRow>(
        db,
        "SELECT * FROM pipeline_entries WHERE workspace_id = ? AND pipeline_slug = ? AND deleted_at IS NULL ORDER BY score DESC, updated_at DESC LIMIT ?",
        workspaceId,
        activePipe,
        SNAPSHOT_LIST_CAP,
      )
    : queryAll<PipelineEntryRow>(
        db,
        "SELECT * FROM pipeline_entries WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY score DESC, updated_at DESC LIMIT ?",
        workspaceId,
        SNAPSHOT_LIST_CAP,
      );
  const signals = activePipe
    ? queryAll<SignalRow>(
        db,
        "SELECT * FROM signals WHERE workspace_id = ? AND pipeline_slug = ? AND deleted_at IS NULL ORDER BY observed_at DESC LIMIT ?",
        workspaceId,
        activePipe,
        SNAPSHOT_QUEUE_CAP,
      )
    : queryAll<SignalRow>(
        db,
        "SELECT * FROM signals WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY observed_at DESC LIMIT ?",
        workspaceId,
        SNAPSHOT_QUEUE_CAP,
      );
  const enrichmentRuns = queryAll<EnrichmentRunRow>(
    db,
    "SELECT * FROM enrichment_runs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?",
    workspaceId,
    SNAPSHOT_QUEUE_CAP,
  );
  const drafts = activePipe
    ? queryAll<OutreachDraftRow>(
        db,
        "SELECT * FROM outreach_drafts WHERE workspace_id = ? AND pipeline_slug = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT ?",
        workspaceId,
        activePipe,
        SNAPSHOT_QUEUE_CAP,
      )
    : queryAll<OutreachDraftRow>(
        db,
        "SELECT * FROM outreach_drafts WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT ?",
        workspaceId,
        SNAPSHOT_QUEUE_CAP,
      );
  const approvals = activePipe
    ? queryAll<OutreachDraftRow>(
        db,
        "SELECT * FROM outreach_drafts WHERE workspace_id = ? AND pipeline_slug = ? AND status IN ('pending_approval', 'paused_gate', 'approved') AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT ?",
        workspaceId,
        activePipe,
        SNAPSHOT_QUEUE_CAP,
      )
    : queryAll<OutreachDraftRow>(
        db,
        "SELECT * FROM outreach_drafts WHERE workspace_id = ? AND status IN ('pending_approval', 'paused_gate', 'approved') AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT ?",
        workspaceId,
        SNAPSHOT_QUEUE_CAP,
      );
  const msgScope = buildMessageScope(workspaceId, activePipe);
  const messages = queryAll<MessageRow>(
    db,
    `SELECT messages.* FROM messages
     WHERE ${msgScope.whereSql}
     ORDER BY messages.occurred_at DESC LIMIT ?`,
    ...msgScope.params,
    SNAPSHOT_QUEUE_CAP,
  );
  const contentItems = activePipe
    ? queryAll<ContentItemRow>(
        db,
        "SELECT * FROM content_items WHERE workspace_id = ? AND pipeline_slug = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT ?",
        workspaceId,
        activePipe,
        SNAPSHOT_QUEUE_CAP,
      )
    : queryAll<ContentItemRow>(
        db,
        "SELECT * FROM content_items WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT ?",
        workspaceId,
        SNAPSHOT_QUEUE_CAP,
      );
  const suppressions = queryAll<SuppressionRow>(
    db,
    "SELECT * FROM suppressions WHERE scope = 'global' OR scope = ? ORDER BY created_at DESC LIMIT ?",
    workspaceId,
    SNAPSHOT_LIST_CAP,
  );
  const leaseRows = queryAll<SyncRecordRow>(
    db,
    "SELECT * FROM _sync WHERE workspace_id = ? AND record_kind = 'lease_cache' AND status = 'active' AND expires_at > ? ORDER BY expires_at ASC LIMIT ?",
    workspaceId,
    nowMs,
    SNAPSHOT_LIST_CAP,
  );
  const leases: ClaimLeaseRow[] = leaseRows.map((row) => ({
    targetKey: row.record_key,
    ownerId: row.holder_id ?? "",
    fencingToken: row.fencing_token ?? 0,
    expiresAt: row.expires_at ?? 0,
    active: (row.expires_at ?? 0) > nowMs,
  }));

  return {
    segments,
    claims,
    orgs,
    contacts,
    entries,
    signals,
    enrichmentRuns,
    drafts,
    approvals,
    messages,
    contentItems,
    suppressions,
    leases,
  };
}

export function buildDashboardSnapshot(
  db: DatabaseSync,
  workspaceId?: string,
  pipelineSlug?: string,
): DashboardSnapshot | null {
  const workspace = resolveWorkspaceRow(db, workspaceId);
  if (!workspace) {
    return null;
  }
  const activePipe = pipelineSlug && pipelineSlug.trim().length > 0 && pipelineSlug !== "all" ? pipelineSlug.trim() : null;
  const nowMs = Date.now();
  const modules = parseWorkspaceModules(workspace.modules_json);
  const safety = parseSafetyConfig(workspace.safety_json);

  const contactCounts = queryContactCounts(db, workspace.id, activePipe);
  const entryAggregates = buildWorkspaceEntryAggregates(db, workspace.id);
  const funnel = buildFunnelMetrics(db, workspace.id, activePipe, nowMs, contactCounts);
  const readinessBreakdown = buildReadinessBreakdown(db, workspace.id, activePipe, contactCounts);
  const enrichmentSummary = buildEnrichmentSummary(db, workspace.id, safety.budgetCapCents);
  const tracks = buildTrackSummaries(db, workspace.id, modules.pipelines, entryAggregates);
  const rows = fetchSnapshotRows(db, workspace.id, activePipe, nowMs);
  const markets = buildMarketSummaries(db, workspace.id, rows.segments, entryAggregates);

  const openEntriesCount = activePipe
    ? countQuery(
        db,
        "SELECT COUNT(*) as c FROM pipeline_entries WHERE workspace_id = ? AND pipeline_slug = ? AND stage_type = 'open' AND deleted_at IS NULL",
        workspace.id,
        activePipe,
      )
    : countQuery(
        db,
        "SELECT COUNT(*) as c FROM pipeline_entries WHERE workspace_id = ? AND stage_type = 'open' AND deleted_at IS NULL",
        workspace.id,
      );
  const blockedDraftsCount = activePipe
    ? countQuery(
        db,
        "SELECT COUNT(*) as c FROM outreach_drafts WHERE workspace_id = ? AND pipeline_slug = ? AND lint_status = 'blocked' AND deleted_at IS NULL",
        workspace.id,
        activePipe,
      )
    : countQuery(
        db,
        "SELECT COUNT(*) as c FROM outreach_drafts WHERE workspace_id = ? AND lint_status = 'blocked' AND deleted_at IS NULL",
        workspace.id,
      );
  const suppressionsCount = countQuery(
    db,
    "SELECT COUNT(*) as c FROM suppressions WHERE scope = 'global' OR scope = ?",
    workspace.id,
  );
  const activeLeasesCount = countQuery(
    db,
    "SELECT COUNT(*) as c FROM _sync WHERE workspace_id = ? AND record_kind = 'lease_cache' AND status = 'active' AND expires_at > ?",
    workspace.id,
    nowMs,
  );

  const counts: DashboardCounts = {
    segments: funnel.marketsActive + funnel.marketsTesting + funnel.marketsPaused + funnel.marketsIgnored,
    orgs: funnel.orgsTotal,
    contacts: funnel.contactsTotal,
    readyContacts: funnel.contactsReady,
    openEntries: openEntriesCount,
    pendingDrafts: funnel.draftsPending,
    approvedDrafts: funnel.draftsApproved,
    blockedDrafts: blockedDraftsCount,
    hotReplies: funnel.needsReply,
    newSignals: funnel.signalsNew,
    contentItems: funnel.contentTotal,
    suppressions: suppressionsCount,
    activeLeases: activeLeasesCount,
    freeEnrichRuns: enrichmentSummary.freeRuns,
    paidEnrichRuns: enrichmentSummary.paidRuns,
    enrichSpendCents: enrichmentSummary.costCents,
  };

  const deadlines = buildDeadlines(db, workspace.id, activePipe, nowMs);

  return {
    workspace,
    pipelineSlug: activePipe,
    modules,
    safety,
    counts,
    funnel,
    tracks,
    readinessBreakdown,
    enrichmentSummary,
    markets,
    approvals: rows.approvals,
    deadlines,
    inbox: rows.messages,
    content: rows.contentItems,
    segments: rows.segments,
    claims: rows.claims,
    orgs: rows.orgs,
    contacts: rows.contacts,
    entries: rows.entries,
    signals: rows.signals,
    enrichmentRuns: rows.enrichmentRuns,
    drafts: rows.drafts,
    messages: rows.messages,
    contentItems: rows.contentItems,
    suppressions: rows.suppressions,
    leases: rows.leases,
  };
}

function buildFtsMatchExpression(rawQuery: string): string | null {
  const tokens = rawQuery
    .replaceAll(/[^a-zA-Z0-9._@-]+/g, " ")
    .trim()
    .split(/\s+/)
    .map((t) => t.replaceAll(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, ""))
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) {
    return null;
  }
  return tokens.map((tok) => `"${tok}"*`).join(" AND ");
}

function contactRank(c: ContactRow): number {
  let score = 0;
  if (c.restriction === "do_not_contact" || c.readiness === "fenced") {
    score -= 100;
  } else if (c.readiness === "ready") {
    score += 50;
  } else if (c.readiness === "replied") {
    score += 40;
  } else if (c.readiness === "enriching") {
    score += 20;
  }
  if (c.line_level === "atl") score += 15;
  if (c.email) score += 10;
  return score;
}

export function queryWorkbookRecords(db: DatabaseSync, params: WorkbookQueryParams): WorkbookQueryResult {
  const workspace = resolveWorkspaceRow(db, params.workspaceId);
  const page = Math.max(1, Math.trunc(params.page ?? 1));
  const limit = Math.min(200, Math.max(1, Math.trunc(params.limit ?? 50)));
  if (!workspace) {
    return { items: [], total: 0, page, limit, totalPages: 0 };
  }

  const whereClauses: string[] = ["o.workspace_id = ?", "o.deleted_at IS NULL"];
  const sqlParams: SQLInputValue[] = [workspace.id];

  const activePipe =
    params.pipelineSlug && params.pipelineSlug.trim().length > 0 && params.pipelineSlug !== "all"
      ? params.pipelineSlug.trim()
      : null;

  if (activePipe) {
    whereClauses.push(
      "EXISTS (SELECT 1 FROM pipeline_entries pe WHERE pe.workspace_id = o.workspace_id AND pe.org_id = o.id AND pe.pipeline_slug = ? AND pe.deleted_at IS NULL)",
    );
    sqlParams.push(activePipe);
  }
  if (params.segmentId && params.segmentId.trim().length > 0) {
    whereClauses.push(
      "EXISTS (SELECT 1 FROM pipeline_entries pe WHERE pe.workspace_id = o.workspace_id AND pe.org_id = o.id AND pe.segment_id = ? AND pe.deleted_at IS NULL)",
    );
    sqlParams.push(params.segmentId.trim());
  }
  if (params.stage && params.stage.trim().length > 0) {
    if (activePipe) {
      whereClauses.push(
        "EXISTS (SELECT 1 FROM pipeline_entries pe WHERE pe.workspace_id = o.workspace_id AND pe.org_id = o.id AND pe.pipeline_slug = ? AND pe.stage = ? AND pe.deleted_at IS NULL)",
      );
      sqlParams.push(activePipe, params.stage.trim());
    } else {
      whereClauses.push(
        "EXISTS (SELECT 1 FROM pipeline_entries pe WHERE pe.workspace_id = o.workspace_id AND pe.org_id = o.id AND pe.stage = ? AND pe.deleted_at IS NULL)",
      );
      sqlParams.push(params.stage.trim());
    }
  }
  if (params.readiness && params.readiness.trim().length > 0 && params.readiness !== "all") {
    const r = params.readiness.trim();
    if (r === "held") {
      whereClauses.push(
        "EXISTS (SELECT 1 FROM contacts c WHERE c.workspace_id = o.workspace_id AND c.org_id = o.id AND c.deleted_at IS NULL AND c.readiness NOT IN ('ready', 'replied', 'enriching', 'fenced') AND c.restriction != 'do_not_contact')",
      );
    } else if (r === "fenced") {
      whereClauses.push(
        "EXISTS (SELECT 1 FROM contacts c WHERE c.workspace_id = o.workspace_id AND c.org_id = o.id AND c.deleted_at IS NULL AND (c.readiness = 'fenced' OR c.restriction = 'do_not_contact'))",
      );
    } else if (r === "ready") {
      whereClauses.push(
        "EXISTS (SELECT 1 FROM contacts c WHERE c.workspace_id = o.workspace_id AND c.org_id = o.id AND c.deleted_at IS NULL AND c.readiness = 'ready' AND c.restriction != 'do_not_contact')",
      );
    } else {
      whereClauses.push(
        "EXISTS (SELECT 1 FROM contacts c WHERE c.workspace_id = o.workspace_id AND c.org_id = o.id AND c.deleted_at IS NULL AND c.readiness = ?)",
      );
      sqlParams.push(r);
    }
  }
  if (params.q && params.q.trim().length > 0) {
    const rawQ = params.q.trim();
    const likePattern = `%${rawQ.toLowerCase()}%`;
    const ftsExpr = buildFtsMatchExpression(rawQ);
    if (ftsExpr) {
      whereClauses.push(
        `(
          o.id IN (SELECT entity_id FROM fts_entities WHERE workspace_id = ? AND entity_type = 'org' AND fts_entities MATCH ?)
          OR EXISTS (
            SELECT 1 FROM contacts c
            WHERE c.workspace_id = o.workspace_id AND c.org_id = o.id AND c.deleted_at IS NULL
              AND (
                c.id IN (SELECT entity_id FROM fts_entities WHERE workspace_id = ? AND entity_type = 'contact' AND fts_entities MATCH ?)
                OR lower(COALESCE(c.email, '')) LIKE ?
                OR lower(c.name) LIKE ?
              )
          )
          OR lower(o.name) LIKE ?
          OR lower(COALESCE(o.canonical_domain, '')) LIKE ?
        )`,
      );
      sqlParams.push(workspace.id, ftsExpr, workspace.id, ftsExpr, likePattern, likePattern, likePattern, likePattern);
    } else {
      whereClauses.push(
        "(lower(o.name) LIKE ? OR lower(COALESCE(o.canonical_domain, '')) LIKE ?)",
      );
      sqlParams.push(likePattern, likePattern);
    }
  }

  const whereSql = whereClauses.join(" AND ");
  const total = countQuery(db, `SELECT COUNT(*) as c FROM orgs o WHERE ${whereSql}`, ...sqlParams);
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  const offset = (page - 1) * limit;

  const pageOrgs = queryAll<OrgRow>(
    db,
    `SELECT o.*
     FROM orgs o
     WHERE ${whereSql}
     ORDER BY COALESCE(
       (SELECT MAX(pe.score) FROM pipeline_entries pe WHERE pe.workspace_id = o.workspace_id AND pe.org_id = o.id AND pe.deleted_at IS NULL),
       0
     ) DESC, o.updated_at DESC
     LIMIT ? OFFSET ?`,
    ...sqlParams,
    limit,
    offset,
  );

  if (pageOrgs.length === 0) {
    return { items: [], total, page, limit, totalPages };
  }

  const orgIds = pageOrgs.map((o) => o.id);
  const placeholders = orgIds.map(() => "?").join(", ");
  const nowMs = Date.now();

  const entries = queryAll<PipelineEntryRow>(
    db,
    `SELECT * FROM pipeline_entries WHERE workspace_id = ? AND org_id IN (${placeholders}) AND deleted_at IS NULL ORDER BY score DESC, updated_at DESC`,
    workspace.id,
    ...orgIds,
  );
  const contacts = queryAll<ContactRow>(
    db,
    `SELECT * FROM contacts WHERE workspace_id = ? AND org_id IN (${placeholders}) AND deleted_at IS NULL ORDER BY updated_at DESC`,
    workspace.id,
    ...orgIds,
  );
  const segments = queryAll<SegmentRow>(
    db,
    "SELECT * FROM segments WHERE workspace_id = ? AND deleted_at IS NULL",
    workspace.id,
  );
  const segmentMap = new Map(segments.map((s) => [s.id, s]));

  const leaseRows = queryAll<SyncRecordRow>(
    db,
    "SELECT * FROM _sync WHERE workspace_id = ? AND record_kind = 'lease_cache' AND status = 'active' AND expires_at > ?",
    workspace.id,
    nowMs,
  );
  const leaseByKey = new Map(leaseRows.map((row) => [row.record_key, row.holder_id ?? null]));

  const entriesByOrg = new Map<string, PipelineEntryRow[]>();
  for (const entry of entries) {
    if (!entry.org_id) continue;
    const list = entriesByOrg.get(entry.org_id) ?? [];
    list.push(entry);
    entriesByOrg.set(entry.org_id, list);
  }

  const contactsByOrg = new Map<string, ContactRow[]>();
  for (const contact of contacts) {
    if (!contact.org_id) continue;
    const list = contactsByOrg.get(contact.org_id) ?? [];
    list.push(contact);
    contactsByOrg.set(contact.org_id, list);
  }

  const items: WorkbookItem[] = pageOrgs.map((org) => {
    const orgEntries = entriesByOrg.get(org.id) ?? [];
    const orgContacts = [...(contactsByOrg.get(org.id) ?? [])].sort(
      (a, b) => contactRank(b) - contactRank(a) || b.updated_at - a.updated_at,
    );
    const primaryEntry =
      (activePipe ? orgEntries.find((e) => e.pipeline_slug === activePipe) : undefined) ?? orgEntries[0] ?? null;
    const primaryContact =
      (primaryEntry?.contact_id ? orgContacts.find((c) => c.id === primaryEntry.contact_id) : undefined) ??
      orgContacts[0] ??
      null;

    const segmentId = primaryEntry?.segment_id ?? orgEntries.find((e) => e.segment_id)?.segment_id ?? null;
    const segment = segmentId ? (segmentMap.get(segmentId) ?? null) : null;
    const holdCodes = primaryContact ? parseStringArray(primaryContact.holds_json) : [];
    const customObj = parseJsonObject(org.custom_json);
    const fitScore = primaryEntry?.score ?? readNumber(customObj, "fit_score") ?? 0;

    const pipelines: WorkbookPipelineBadge[] = orgEntries.map((entry) => ({
      entryId: entry.id,
      pipelineSlug: entry.pipeline_slug,
      stage: entry.stage,
      stageType: entry.stage_type,
      priority: entry.priority,
      score: entry.score,
      segmentId: entry.segment_id,
    }));

    const leaseOwner =
      (primaryContact ? leaseByKey.get(`contact:${primaryContact.id}`) : undefined) ??
      leaseByKey.get(`org:${org.id}`) ??
      null;

    const lastActivityAt = Math.max(
      org.updated_at,
      primaryContact?.updated_at ?? 0,
      primaryEntry?.updated_at ?? 0,
    );

    const readiness = primaryContact
      ? primaryContact.restriction === "do_not_contact"
        ? "fenced"
        : primaryContact.readiness
      : "unverified";

    const segmentStatus: MarketStatus | null = segment ? segment.status : null;

    return {
      org,
      primaryContact,
      primaryEntry,
      pipelines,
      segmentId,
      segmentName: segment?.name ?? null,
      segmentStatus,
      readiness,
      holdCodes,
      holdCode: holdCodes[0] ?? null,
      stage: primaryEntry?.stage ?? null,
      fitScore,
      channels: {
        email: primaryContact?.email ?? null,
        emailStatus: primaryContact?.email_status ?? null,
        linkedinUrl: primaryContact?.linkedin_url ?? null,
        xHandle: primaryContact?.x_handle ?? null,
        website: org.website,
      },
      leaseOwner,
      lastActivityAt,
    };
  });

  return { items, total, page, limit, totalPages };
}
