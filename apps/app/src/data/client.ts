// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import type { DashboardSnapshot, WorkbookItem, WorkbookQueryResult } from "@autogtm/engine";
import { DEFAULT_SYNC_URL, DEMO_PROJECTS, deriveDontSay } from "./demo-data.ts";
import type {
  ApprovalDraft,
  CalendarSlot,
  ChannelKind,
  ClaimEntry,
  DeadlineEntry,
  EnrichPreviewResult,
  InboxThread,
  LeaseEntry,
  LiveApiSnapshot,
  MarketItem,
  ProjectData,
  SignalItem,
  StandingAnswer,
  SuppressionEntry,
  WorkbookAccount,
  WorkbookPage,
} from "./types.ts";

interface ApiHealthResponse {
  readonly ok?: boolean;
  readonly syncUrl?: string;
}

interface RawWorkspace {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly sync_url?: string;
}

interface RawSnapshotResponse {
  readonly ok?: boolean;
  readonly snapshot?: DashboardSnapshot;
}

interface RawWorkbookResponse extends WorkbookQueryResult {
  readonly ok?: boolean;
}

const SLUG_TO_UI_ID: Readonly<Record<string, string>> = {
  "alpha-compute": "autogtm",
  autogtm: "autogtm",
  "northstar-advisory": "northstar-ai",
  "northstar-ai": "northstar-ai",
  "grace-senior-care": "grace-senior",
  "grace-senior": "grace-senior",
};

const EMPTY_CALENDAR_DAYS: readonly { readonly day: string; readonly date: string }[] = [
  { day: "Mon", date: "D1" },
  { day: "Tue", date: "D2" },
  { day: "Wed", date: "D3" },
  { day: "Thu", date: "D4" },
  { day: "Fri", date: "D5" },
  { day: "Sat", date: "D6" },
  { day: "Sun", date: "D7" },
];

export function toChannel(raw: string): ChannelKind {
  const lower = raw.toLowerCase();
  if (lower.includes("linkedin")) return "LinkedIn";
  if (lower === "x" || lower.includes("twitter")) return "X";
  if (lower.includes("github") || lower.includes("pr_")) return "GitHub";
  if (lower.includes("reddit") || lower.includes("switching")) return "Reddit";
  if (lower.includes("telegram")) return "Telegram";
  if (lower.includes("hiring")) return "Hiring";
  if (lower.includes("event") || lower.includes("cfp") || lower.includes("grant")) return "Events";
  if (lower.includes("fund")) return "Funding";
  if (lower.includes("blog")) return "Blog";
  if (lower.includes("video")) return "Video";
  return "Email";
}

function toDraftStatus(raw: string): ApprovalDraft["status"] {
  if (raw === "approved" || raw === "sent") return "approved";
  if (raw === "skipped" || raw === "rejected") return "skipped";
  if (raw === "paused_gate") return "held";
  return "pending";
}

function toReadiness(readiness: string, restriction?: string | null): WorkbookAccount["readiness"] {
  if (restriction === "do_not_contact" || readiness === "fenced") return "STOP";
  if (readiness === "ready" || readiness === "replied") return "Ready";
  if (readiness === "enriching") return "Enriching";
  return "Held";
}

function toIntent(bucket: string | null): InboxThread["intent"] {
  if (bucket === "stop") return "STOP";
  if (bucket === "ooo_away") return "OOO";
  if (bucket === "more_info" || bucket === "question") return "Question";
  return "Interested";
}

function formatRelativeTime(tsMs: number): string {
  const deltaMin = Math.max(0, Math.round((Date.now() - tsMs) / 60_000));
  if (deltaMin < 2) return "just now";
  if (deltaMin < 60) return `${deltaMin}m`;
  const hours = Math.round(deltaMin / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

function extractIcpSummary(icpJson: string): string | null {
  try {
    const parsed = JSON.parse(icpJson) as Record<string, unknown>;
    if (typeof parsed["summary"] === "string" && parsed["summary"].trim().length > 0) return parsed["summary"].trim();
    if (typeof parsed["notes"] === "string" && parsed["notes"].trim().length > 0) return parsed["notes"].trim();
    if (typeof parsed["description"] === "string" && parsed["description"].trim().length > 0) return parsed["description"].trim();
  } catch {
    return null;
  }
  return null;
}

export function mapWorkbookItem(item: WorkbookItem): WorkbookAccount {
  const socials: ChannelKind[] = [
    ...(item.channels.email ? (["Email"] as const) : []),
    ...(item.channels.linkedinUrl ? (["LinkedIn"] as const) : []),
    ...(item.channels.xHandle ? (["X"] as const) : []),
  ];
  return {
    id: item.org.id,
    orgId: item.org.id,
    contactId: item.primaryContact?.id ?? null,
    primaryEntryId: item.primaryEntry?.id ?? null,
    org: item.org.name,
    domain: item.org.canonical_domain ?? "—",
    website: item.channels.website,
    pipelines: item.pipelines.map((p) => ({
      entryId: p.entryId,
      pipelineSlug: p.pipelineSlug,
      stage: p.stage,
      stageType: p.stageType,
      priority: p.priority,
      score: p.score,
      segmentId: p.segmentId,
    })),
    segmentId: item.segmentId,
    segmentName: item.segmentName,
    segmentStatus: item.segmentStatus,
    contact: item.primaryContact?.name ?? "No contact yet",
    role: item.primaryContact?.title ?? item.primaryContact?.role ?? "—",
    email: item.channels.email,
    emailStatus: item.channels.emailStatus,
    linkedinUrl: item.channels.linkedinUrl,
    xHandle: item.channels.xHandle,
    socials,
    score: item.fitScore,
    stage: item.stage,
    readiness: toReadiness(item.readiness, item.primaryContact?.restriction),
    holdCodes: item.holdCodes,
    holdCode: item.holdCode,
    leaseOwner: item.leaseOwner,
    trace: [{ step: "0_cache", cost: "$0.00", status: "hit", note: "SQLite record" }],
  };
}

function hydrateFallbackWorkbook(
  snap: DashboardSnapshot,
  markets: readonly MarketItem[],
  leaseByTarget: ReadonlyMap<string, DashboardSnapshot["leases"][number]>,
): WorkbookAccount[] {
  return snap.orgs.slice(0, 50).map((org) => {
    const contact = snap.contacts.find((c) => c.org_id === org.id);
    const orgEntries = snap.entries.filter((e) => e.org_id === org.id);
    const holds = (() => {
      if (!contact) return [];
      try {
        const parsed = JSON.parse(contact.holds_json) as unknown;
        return Array.isArray(parsed) ? parsed.filter((h): h is string => typeof h === "string") : [];
      } catch {
        return [];
      }
    })();
    const socials: ChannelKind[] = [
      ...(contact?.email ? (["Email"] as const) : []),
      ...(contact?.linkedin_url ? (["LinkedIn"] as const) : []),
      ...(contact?.x_handle ? (["X"] as const) : []),
    ];
    const primaryEntry = orgEntries[0] ?? null;
    const seg = primaryEntry?.segment_id ? markets.find((m) => m.id === primaryEntry.segment_id) : undefined;
    const lease = (contact ? leaseByTarget.get(`contact:${contact.id}`) : undefined) ?? leaseByTarget.get(`org:${org.id}`);
    return {
      id: org.id,
      orgId: org.id,
      contactId: contact?.id ?? null,
      primaryEntryId: primaryEntry?.id ?? null,
      org: org.name,
      domain: org.canonical_domain ?? "—",
      website: org.website,
      pipelines: orgEntries.map((e) => ({
        entryId: e.id,
        pipelineSlug: e.pipeline_slug,
        stage: e.stage,
        stageType: e.stage_type,
        priority: e.priority,
        score: e.score,
        segmentId: e.segment_id,
      })),
      segmentId: primaryEntry?.segment_id ?? null,
      segmentName: seg?.name ?? null,
      segmentStatus: seg?.status ?? null,
      contact: contact?.name ?? "No contact yet",
      role: contact?.title ?? contact?.role ?? "—",
      email: contact?.email ?? null,
      emailStatus: contact?.email_status ?? null,
      linkedinUrl: contact?.linkedin_url ?? null,
      xHandle: contact?.x_handle ?? null,
      socials,
      score: primaryEntry?.score ?? 0,
      stage: primaryEntry?.stage ?? null,
      readiness: contact ? toReadiness(contact.readiness, contact.restriction) : "Held",
      holdCodes: holds,
      holdCode: holds[0] ?? null,
      leaseOwner: lease?.ownerId ?? null,
      trace: [{ step: "0_cache", cost: "$0.00", status: "hit", note: "SQLite record" }],
    };
  });
}

export function hydrateProject(snap: DashboardSnapshot): { readonly uiId: string; readonly project: ProjectData } {
  const uiId = SLUG_TO_UI_ID[snap.workspace.slug] ?? snap.workspace.slug;
  const orgById = new Map(snap.orgs.map((o) => [o.id, o]));
  const contactById = new Map(snap.contacts.map((c) => [c.id, c]));
  const leaseByTarget = new Map(snap.leases.filter((l) => l.active).map((l) => [l.targetKey, l]));

  const claims: ClaimEntry[] = snap.claims.map((c) => ({
    id: c.id,
    code: c.code,
    polarity: c.polarity,
    category: c.category,
    text: c.text,
    patternRegex: c.pattern_regex,
  }));

  const standingAnswers: StandingAnswer[] = claims
    .filter((c) => c.polarity === "standing_answer")
    .map((c) => ({ id: c.id, trigger: `${c.code} · ${c.category}`, reply: c.text }));

  const markets: MarketItem[] = snap.markets.map((m) => ({
    id: m.id,
    slug: m.slug,
    name: m.name,
    pipeline: m.pipeline_slug,
    status: m.status,
    ignoredReason: m.ignored_reason,
    icpSummary: extractIcpSummary(m.icp_json),
    orgsCount: m.orgsCount,
    readyCount: m.readyCount,
    heldCount: m.heldCount,
    draftsCount: m.draftsCount,
    demandScore: m.demand_score,
    aeoScore: m.aeo_score,
  }));

  const approvalSource = snap.approvals.length > 0 ? snap.approvals : snap.drafts;
  const approvals: ApprovalDraft[] = approvalSource.map((d) => {
    const contact = d.contact_id ? contactById.get(d.contact_id) : undefined;
    const org = d.org_id ? orgById.get(d.org_id) : undefined;
    const lease = d.contact_id ? leaseByTarget.get(`contact:${d.contact_id}`) : undefined;
    return {
      id: d.id,
      channel: toChannel(d.channel),
      source: toChannel(d.channel),
      author: d.created_by || "Agent",
      contact: contact?.name ?? "Recipient",
      company: org?.name ?? snap.workspace.name,
      pipeline: d.pipeline_slug,
      signal: d.subject ?? "Staged outreach",
      subject: d.subject,
      body: d.body,
      status: toDraftStatus(d.status),
      approvalToken: d.approval_token_sig ?? undefined,
      leaseOwner: lease?.ownerId ?? null,
      orgId: d.org_id,
      contactId: d.contact_id,
      segmentId: d.segment_id,
      lintStatus: d.lint_status,
    };
  });

  const signals: SignalItem[] = snap.signals.map((s) => ({
    id: s.id,
    pipelineSlug: s.pipeline_slug,
    source: toChannel(s.kind),
    kind: s.kind,
    tier: s.tier,
    score: s.score,
    org: (s.org_id ? orgById.get(s.org_id)?.name : undefined) ?? snap.workspace.name,
    contact: (s.contact_id ? contactById.get(s.contact_id)?.name : undefined) ?? "Lead",
    text: s.summary,
    sourceUrl: s.source_url,
    time: formatRelativeTime(s.observed_at),
    status: s.status === "dismissed" ? "dismissed" : s.status === "promoted" || s.status === "actioned" ? "promoted" : "new",
    drafted: s.status === "promoted" || s.status === "actioned",
  }));

  const groupedThreads = new Map<string, InboxThread>();
  for (const m of snap.inbox) {
    const org = m.org_id ? orgById.get(m.org_id) : undefined;
    const contact = m.contact_id ? contactById.get(m.contact_id) : undefined;
    const lease = m.contact_id ? leaseByTarget.get(`contact:${m.contact_id}`) : undefined;
    const existing = groupedThreads.get(m.thread_key);
    const msgDir: "inbound" | "outbound" = m.direction === "outbound" ? "outbound" : "inbound";
    const msgEntry = {
      dir: msgDir,
      sender: contact?.name ?? m.from_addr,
      time: formatRelativeTime(m.occurred_at),
      text: m.body_text,
    };
    if (existing) {
      groupedThreads.set(m.thread_key, {
        ...existing,
        messages: [...existing.messages, msgEntry],
      });
    } else {
      groupedThreads.set(m.thread_key, {
        id: m.id,
        threadKey: m.thread_key,
        channel: toChannel(m.channel),
        contact: contact?.name ?? m.from_addr,
        company: org?.name ?? snap.workspace.name,
        domain: org?.canonical_domain ?? m.from_addr,
        lease: lease?.ownerId ?? null,
        intent: toIntent(m.triage_bucket),
        oooResumeOn: m.ooo_resume_on,
        time: formatRelativeTime(m.occurred_at),
        snippet: m.body_text,
        messages: [msgEntry],
        draftReply: "",
      });
    }
  }

  const calendar: CalendarSlot[] = EMPTY_CALENDAR_DAYS.map((slot, idx) => {
    const liveItem = snap.content[idx];
    if (!liveItem) {
      return {
        id: `slot-${idx + 1}`,
        pipelineSlug: snap.pipelineSlug ?? snap.tracks[0]?.slug ?? "default",
        day: slot.day,
        date: slot.date,
        platform: null,
        title: "",
        status: "",
        body: "",
        firstReply: "",
      };
    }
    return {
      id: liveItem.id,
      pipelineSlug: liveItem.pipeline_slug,
      day: slot.day,
      date: slot.date,
      platform: toChannel(liveItem.platform),
      title: liveItem.title ?? liveItem.body_md.slice(0, 48),
      status: liveItem.status === "published" ? "Published" : liveItem.status === "scheduled" || liveItem.status === "approved" ? "Scheduled" : "Draft",
      body: liveItem.body_md,
      firstReply: liveItem.first_reply_md ?? "",
    };
  });

  const suppressions: SuppressionEntry[] = snap.suppressions.map((s) => ({
    digest: s.digest,
    kind: s.kind,
    reason: s.reason,
    hint: s.value_hint ?? s.digest.slice(0, 12),
  }));

  const leases: LeaseEntry[] = snap.leases.map((l, idx) => ({
    id: `lease-${idx}-${l.targetKey}`,
    target: l.targetKey,
    targetKey: l.targetKey,
    owner: l.ownerId,
    expiresIn: `${Math.max(1, Math.round((l.expiresAt - Date.now()) / 60_000))}m`,
  }));

  const deadlines: DeadlineEntry[] = snap.deadlines.map((d) => ({
    id: d.id,
    source: d.source,
    pipelineSlug: d.pipelineSlug,
    orgId: d.orgId,
    title: d.title,
    deadlineAt: d.deadlineAt,
    stage: d.stage,
    eligibilityVerdict: d.eligibilityVerdict,
    sourceUrl: d.sourceUrl,
  }));

  const fallbackWorkbook = hydrateFallbackWorkbook(snap, markets, leaseByTarget);

  return {
    uiId,
    project: {
      id: uiId,
      slug: snap.workspace.slug,
      workspaceId: snap.workspace.id,
      projectId: snap.workspace.id,
      secretKey: `agtm_sec_${snap.workspace.id.slice(0, 12)}`,
      name: snap.workspace.name,
      domain: snap.workspace.domain,
      activeTrack: snap.pipelineSlug,
      tracks: snap.tracks,
      extraModules: {
        events: snap.modules.enabled.events,
        scoreboard: snap.modules.enabled.scoreboard,
        multiPipeline: snap.modules.enabled.multi_pipeline,
      },
      funnel: snap.funnel,
      readinessBreakdown: snap.readinessBreakdown,
      enrichmentSummary: snap.enrichmentSummary,
      markets,
      claims,
      dontSay: deriveDontSay(claims),
      approvals,
      approvalsBlockedCount: snap.counts.blockedDrafts,
      deadlines,
      workbook: fallbackWorkbook,
      workbookTotal: snap.funnel.orgsTotal,
      signals,
      suppressions,
      stopFence: suppressions.map((s) => s.hint),
      inbox: [...groupedThreads.values()],
      calendar,
      standingAnswers,
      engagers: [],
      leases,
    },
  };
}

export async function fetchLiveSnapshot(
  workspaceId: string,
  pipelineSlug?: string | null,
  signal?: AbortSignal,
): Promise<{ readonly uiId: string; readonly project: ProjectData } | null> {
  if (typeof fetch !== "function") return null;
  try {
    const params = new URLSearchParams({ workspace_id: workspaceId });
    if (pipelineSlug && pipelineSlug !== "all") {
      params.set("pipeline", pipelineSlug);
    }
    const res = await fetch(`/api/snapshot?${params.toString()}`, { headers: { accept: "application/json" }, signal });
    if (!res.ok) return null;
    const payload = (await res.json()) as RawSnapshotResponse;
    if (!payload.ok || !payload.snapshot) return null;
    return hydrateProject(payload.snapshot);
  } catch {
    return null;
  }
}

export async function fetchLiveWorkbook(
  params: {
    readonly workspaceId: string;
    readonly pipelineSlug?: string | null;
    readonly segmentId?: string | null;
    readonly readiness?: string | null;
    readonly stage?: string | null;
    readonly q?: string;
    readonly page?: number;
    readonly limit?: number;
  },
  signal?: AbortSignal,
): Promise<WorkbookPage | null> {
  if (typeof fetch !== "function") return null;
  try {
    const qs = new URLSearchParams({ workspace_id: params.workspaceId });
    if (params.pipelineSlug && params.pipelineSlug !== "all") qs.set("pipeline", params.pipelineSlug);
    if (params.segmentId) qs.set("segment_id", params.segmentId);
    if (params.readiness && params.readiness !== "all") {
      const mapped = params.readiness === "STOP" ? "fenced" : params.readiness.toLowerCase();
      qs.set("readiness", mapped);
    }
    if (params.stage && params.stage !== "all") qs.set("stage", params.stage);
    if (params.q && params.q.trim().length > 0) qs.set("q", params.q.trim());
    if (params.page !== undefined) qs.set("page", String(params.page));
    if (params.limit !== undefined) qs.set("limit", String(params.limit));
    const res = await fetch(`/api/workbook?${qs.toString()}`, { headers: { accept: "application/json" }, signal });
    if (!res.ok) return null;
    const payload = (await res.json()) as RawWorkbookResponse;
    if (!payload.ok) return null;
    return {
      items: payload.items.map(mapWorkbookItem),
      total: payload.total,
      page: payload.page,
      limit: payload.limit,
      totalPages: payload.totalPages,
    };
  } catch {
    return null;
  }
}

export async function probeLiveApi(): Promise<LiveApiSnapshot> {
  if (typeof fetch !== "function") {
    return { live: false, syncUrl: DEFAULT_SYNC_URL, workspaceCount: 0 };
  }
  try {
    const healthRes = await fetch("/api/health", { headers: { accept: "application/json" } });
    if (!healthRes.ok || !(healthRes.headers.get("content-type") ?? "").includes("application/json")) {
      return { live: false, syncUrl: DEFAULT_SYNC_URL, workspaceCount: 0 };
    }
    const health = (await healthRes.json()) as ApiHealthResponse;
    if (!health.ok) {
      return { live: false, syncUrl: DEFAULT_SYNC_URL, workspaceCount: 0 };
    }
    const wsRes = await fetch("/api/workspaces", { headers: { accept: "application/json" } });
    const wsPayload = wsRes.ok ? ((await wsRes.json()) as { readonly workspaces?: readonly RawWorkspace[] }) : {};
    const workspaces = wsPayload.workspaces ?? [];
    const hydrated: Record<string, ProjectData> = workspaces.length > 0 ? {} : { ...DEMO_PROJECTS };

    await Promise.all(
      workspaces.map(async (ws) => {
        const result = await fetchLiveSnapshot(ws.id);
        if (result) {
          hydrated[result.uiId] = result.project;
        }
      }),
    );

    const firstProject = hydrated["autogtm"] ?? Object.values(hydrated)[0];
    const initialWorkbook = firstProject?.workspaceId
      ? await fetchLiveWorkbook({ workspaceId: firstProject.workspaceId, page: 1, limit: 50 })
      : null;

    return {
      live: true,
      syncUrl: typeof health.syncUrl === "string" && health.syncUrl.length > 0 ? health.syncUrl : DEFAULT_SYNC_URL,
      workspaceCount: workspaces.length,
      projects: hydrated,
      initialWorkbook,
    };
  } catch {
    return { live: false, syncUrl: DEFAULT_SYNC_URL, workspaceCount: 0 };
  }
}

export async function invokeLiveToolWithData(
  toolName: string,
  args: Readonly<Record<string, unknown>>,
): Promise<{ readonly ok: boolean; readonly data?: Record<string, unknown>; readonly error?: string }> {
  if (typeof fetch !== "function") return { ok: false, error: "Offline" };
  try {
    const res = await fetch(`/api/tool/${encodeURIComponent(toolName)}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(args),
    });
    const body = (await res.json()) as { readonly ok?: boolean; readonly data?: Record<string, unknown>; readonly error?: string };
    return { ok: Boolean(res.ok && body.ok), data: body.data, error: body.error };
  } catch {
    return { ok: false, error: "Network error" };
  }
}

export async function invokeLiveTool(toolName: string, args: Readonly<Record<string, unknown>>): Promise<boolean> {
  const res = await invokeLiveToolWithData(toolName, args);
  return res.ok;
}

export async function fetchEnrichPreview(
  workspaceId: string,
  tier: string,
  provider: string,
  count: number,
): Promise<EnrichPreviewResult | null> {
  const res = await invokeLiveToolWithData("gtm_enrich", {
    op: "preview",
    workspace_id: workspaceId,
    tier,
    provider,
    count,
    free_exhausted: tier === "ByokApi",
  });
  if (!res.ok || !res.data) return null;
  const d = res.data;
  return {
    tier: typeof d["tier"] === "string" ? d["tier"] : tier,
    provider: typeof d["provider"] === "string" ? d["provider"] : provider,
    count: typeof d["count"] === "number" ? d["count"] : count,
    estimatedCents: typeof d["estimatedCents"] === "number" ? d["estimatedCents"] : 0,
    spentCents: typeof d["spentCents"] === "number" ? d["spentCents"] : 0,
    budgetCapCents: typeof d["budgetCapCents"] === "number" ? d["budgetCapCents"] : 2500,
    remainingBudgetCents: typeof d["remainingBudgetCents"] === "number" ? d["remainingBudgetCents"] : 2500,
    permitted: d["permitted"] !== false,
  };
}

export function syncModuleToggle(workspaceId: string | undefined, moduleName: string, enabled: boolean): void {
  if (!workspaceId) return;
  const engineMod = moduleName === "multiPipeline" ? "multi_pipeline" : moduleName;
  void invokeLiveTool("gtm_setup", {
    op: enabled ? "modules.enable" : "modules.disable",
    module: engineMod,
    workspace_id: workspaceId,
  });
}

export function syncDraftApprove(workspaceId: string | undefined, draft: ApprovalDraft): Promise<boolean> {
  if (!workspaceId) return Promise.resolve(false);
  return invokeLiveTool("gtm_outreach", {
    op: "draft.approve",
    id: draft.id,
    approved_by: draft.leaseOwner ?? "operator",
    workspace_id: workspaceId,
  });
}

export function syncDraftEdit(workspaceId: string | undefined, id: string, body: string, subject?: string | null): Promise<boolean> {
  if (!workspaceId) return Promise.resolve(false);
  return invokeLiveTool("gtm_outreach", {
    op: "draft.edit",
    id,
    body,
    ...(subject !== undefined ? { subject: subject ?? "" } : {}),
    workspace_id: workspaceId,
  });
}

export function syncDraftStatus(workspaceId: string | undefined, id: string, op: "draft.hold" | "draft.skip"): Promise<boolean> {
  if (!workspaceId) return Promise.resolve(false);
  return invokeLiveTool("gtm_outreach", { op, id, workspace_id: workspaceId });
}

export function syncStopAdd(workspaceId: string | undefined, target: string): Promise<boolean> {
  if (!workspaceId) return Promise.resolve(false);
  return invokeLiveTool("gtm_inbox", { op: "stop.add", target, workspace_id: workspaceId });
}

export function syncLeaseRelease(workspaceId: string | undefined, lease: LeaseEntry | undefined): Promise<boolean> {
  if (!workspaceId || !lease?.targetKey) return Promise.resolve(false);
  return invokeLiveTool("gtm_sync", {
    op: "lease.release",
    target_key: lease.targetKey,
    owner_id: lease.owner,
    workspace_id: workspaceId,
  });
}
