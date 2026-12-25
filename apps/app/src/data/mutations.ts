// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import { DEFAULT_STAGES, deriveDontSay } from "./demo-data.ts";
import type {
  ApprovalDraft,
  ChannelKind,
  ClaimEntry,
  EngagerItem,
  ExtraModuleKey,
  InboxThread,
  MarketItem,
  MarketStatus,
  PipelineStatus,
  ProjectData,
  SignalItem,
  TrackData,
  WorkbookAccount,
} from "./types.ts";

export function toggleExtraModule(proj: ProjectData, moduleName: ExtraModuleKey): ProjectData {
  return {
    ...proj,
    extraModules: { ...proj.extraModules, [moduleName]: !proj.extraModules[moduleName] },
  };
}

export function markDraftApproved(proj: ProjectData, draft: ApprovalDraft): ProjectData {
  const wasPending = draft.status === "pending";
  return {
    ...proj,
    funnel: {
      ...proj.funnel,
      draftsPending: wasPending ? Math.max(0, proj.funnel.draftsPending - 1) : proj.funnel.draftsPending,
      draftsApproved: proj.funnel.draftsApproved + 1,
    },
    approvals: proj.approvals.map((item) =>
      item.id === draft.id ? { ...item, status: "approved", approvalToken: `sig_${draft.id}` } : item,
    ),
  };
}

export function updateDraftBody(proj: ProjectData, draftId: string, body: string, subject?: string | null): ProjectData {
  return {
    ...proj,
    approvals: proj.approvals.map((item) =>
      item.id === draftId
        ? { ...item, body, ...(subject !== undefined ? { subject } : {}), status: "pending", approvalToken: undefined }
        : item,
    ),
  };
}

export function setDraftStatus(proj: ProjectData, draftId: string, status: "held" | "skipped"): ProjectData {
  return {
    ...proj,
    approvals: proj.approvals.map((item) => (item.id === draftId ? { ...item, status } : item)),
  };
}

export function stageNewDraft(
  proj: ProjectData,
  draft: {
    readonly contact: string;
    readonly company: string;
    readonly pipeline: string;
    readonly subject: string;
    readonly body: string;
    readonly channel?: ChannelKind;
    readonly orgId?: string | null;
    readonly contactId?: string | null;
    readonly segmentId?: string | null;
  },
): ProjectData {
  const nextDraft: ApprovalDraft = {
    id: `ap-${Date.now()}`,
    channel: draft.channel ?? "Email",
    source: draft.channel ?? "Email",
    author: "Operator",
    contact: draft.contact,
    company: draft.company,
    pipeline: draft.pipeline,
    signal: draft.subject || "Manual outreach",
    subject: draft.subject,
    body: draft.body,
    status: "pending",
    orgId: draft.orgId ?? null,
    contactId: draft.contactId ?? null,
    segmentId: draft.segmentId ?? null,
  };
  return {
    ...proj,
    funnel: { ...proj.funnel, draftsPending: proj.funnel.draftsPending + 1 },
    approvals: [nextDraft, ...proj.approvals],
  };
}

export function stageSignalDraft(proj: ProjectData, signal: SignalItem): ProjectData {
  return {
    ...proj,
    funnel: { ...proj.funnel, draftsPending: proj.funnel.draftsPending + 1 },
    signals: proj.signals.map((item) => (item.id === signal.id ? { ...item, status: "promoted", drafted: true } : item)),
    approvals: [
      {
        id: `ap-${signal.id}`,
        channel: "Email",
        source: signal.source,
        author: "Operator",
        contact: signal.contact,
        company: signal.org,
        pipeline: signal.pipelineSlug || proj.tracks[0]?.slug || "default",
        signal: signal.text,
        subject: `Re: ${signal.text.slice(0, 60)}`,
        body: `${signal.contact} — saw ${signal.text.toLowerCase()}. Open to a quick 10-min compare?`,
        status: "pending",
      },
      ...proj.approvals,
    ],
  };
}

export function dismissSignalItem(proj: ProjectData, signalId: string): ProjectData {
  return {
    ...proj,
    funnel: { ...proj.funnel, signalsNew: Math.max(0, proj.funnel.signalsNew - 1) },
    signals: proj.signals.map((s) => (s.id === signalId ? { ...s, status: "dismissed" } : s)),
  };
}

export function addSignalItem(
  proj: ProjectData,
  input: { readonly summary: string; readonly kind: string; readonly score: number; readonly source: ChannelKind; readonly pipelineSlug: string; readonly sourceUrl?: string },
): ProjectData {
  const sig: SignalItem = {
    id: `sig-${Date.now()}`,
    pipelineSlug: input.pipelineSlug,
    source: input.source,
    kind: input.kind,
    tier: input.score >= 85 ? "hot" : input.score >= 65 ? "warm" : "watch",
    score: input.score,
    org: proj.name,
    contact: "Signal Lead",
    text: input.summary,
    sourceUrl: input.sourceUrl ?? null,
    time: "now",
    status: "new",
    drafted: false,
  };
  return {
    ...proj,
    funnel: { ...proj.funnel, signalsNew: proj.funnel.signalsNew + 1 },
    signals: [sig, ...proj.signals],
  };
}

export function addStopTarget(proj: ProjectData, target: string): ProjectData {
  if (proj.stopFence.includes(target)) return proj;
  return {
    ...proj,
    stopFence: [target, ...proj.stopFence],
    suppressions: [
      { digest: `local-${Date.now()}`, kind: target.includes("@") ? "email" : "domain", reason: "stop", hint: target },
      ...proj.suppressions,
    ],
  };
}

export function ingestInboundReply(
  proj: ProjectData,
  input: { readonly fromAddr: string; readonly channel: ChannelKind; readonly subject: string; readonly body: string },
): ProjectData {
  const lower = `${input.subject} ${input.body}`.toLowerCase();
  const isStop = /\b(stop|unsubscribe|remove me|opt out|do not contact)\b/.test(lower);
  const isOoo = /\b(out of office|automatic reply|auto-reply|ooo|returning on)\b/.test(lower);
  const intent: InboxThread["intent"] = isStop ? "STOP" : isOoo ? "OOO" : "Interested";
  const resumeMatch = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(input.body);
  const domain = input.fromAddr.includes("@") ? (input.fromAddr.split("@")[1] ?? input.fromAddr) : input.fromAddr;
  const thread: InboxThread = {
    id: `th-${Date.now()}`,
    threadKey: `${input.channel.toLowerCase()}:${input.fromAddr.toLowerCase()}`,
    channel: input.channel,
    contact: input.fromAddr,
    company: domain,
    domain,
    lease: null,
    intent,
    oooResumeOn: resumeMatch?.[1] ?? null,
    time: "now",
    snippet: input.body.slice(0, 110),
    messages: [{ dir: "inbound", sender: input.fromAddr, time: "now", text: input.body }],
    draftReply: "",
  };
  const nextStop = isStop && !proj.stopFence.includes(input.fromAddr) ? [input.fromAddr, ...proj.stopFence] : proj.stopFence;
  return {
    ...proj,
    stopFence: nextStop,
    funnel: {
      ...proj.funnel,
      repliesTotal: proj.funnel.repliesTotal + 1,
      needsReply: intent === "Interested" ? proj.funnel.needsReply + 1 : proj.funnel.needsReply,
    },
    inbox: [thread, ...proj.inbox],
  };
}

export function stageInboxReply(proj: ProjectData, thread: InboxThread, replyText: string): ProjectData {
  return {
    ...proj,
    funnel: { ...proj.funnel, draftsPending: proj.funnel.draftsPending + 1 },
    approvals: [
      {
        id: `ap-reply-${thread.id}-${Date.now()}`,
        channel: thread.channel,
        source: thread.channel,
        author: "Operator",
        contact: thread.contact,
        company: thread.company,
        pipeline: proj.activeTrack ?? proj.tracks[0]?.slug ?? "default",
        signal: "Inbox reply",
        subject: `Re: ${thread.company}`,
        body: replyText,
        status: "pending",
      },
      ...proj.approvals,
    ],
  };
}

export function applyStopToThread(proj: ProjectData, thread: InboxThread): ProjectData {
  const nextStop = proj.stopFence.includes(thread.domain) ? proj.stopFence : [thread.domain, ...proj.stopFence];
  return {
    ...proj,
    stopFence: nextStop,
    inbox: proj.inbox.map((item) => (item.id === thread.id ? { ...item, intent: "STOP", draftReply: "" } : item)),
  };
}

export function saveCalendarPost(
  proj: ProjectData,
  slotId: string,
  platform: ChannelKind,
  title: string,
  body: string,
  firstReply: string,
): ProjectData {
  const exists = proj.calendar.some((slot) => slot.id === slotId);
  const nextCalendar = exists
    ? proj.calendar.map((slot) =>
        slot.id === slotId ? { ...slot, platform, title, body, firstReply, status: "Scheduled" as const } : slot,
      )
    : [
        {
          id: slotId,
          pipelineSlug: proj.activeTrack ?? proj.tracks[0]?.slug ?? "default",
          day: "New",
          date: "Post",
          platform,
          title,
          status: "Scheduled" as const,
          body,
          firstReply,
        },
        ...proj.calendar,
      ];
  return {
    ...proj,
    funnel: { ...proj.funnel, contentTotal: nextCalendar.filter((c) => c.title.length > 0).length },
    calendar: nextCalendar,
  };
}

export function promoteEngagerToSignal(proj: ProjectData, engager: EngagerItem): ProjectData {
  return {
    ...proj,
    funnel: { ...proj.funnel, signalsNew: proj.funnel.signalsNew + 1 },
    engagers: proj.engagers.map((e) => (e.id === engager.id ? { ...e, promoted: true } : e)),
    signals: [
      {
        id: `sig-${engager.id}-${Date.now()}`,
        pipelineSlug: proj.activeTrack ?? proj.tracks[0]?.slug ?? "default",
        source: engager.platform,
        kind: "content_engager",
        tier: engager.fit >= 85 ? "hot" : "warm",
        score: engager.fit,
        org: engager.company,
        contact: engager.name,
        text: engager.quote,
        sourceUrl: null,
        time: "now",
        status: "new",
        drafted: false,
      },
      ...proj.signals,
    ],
  };
}

export function releaseLease(proj: ProjectData, leaseId: string): ProjectData {
  return { ...proj, leases: proj.leases.filter((l) => l.id !== leaseId) };
}

export function upsertTrackLocal(
  proj: ProjectData,
  input: { readonly name: string; readonly goal?: string; readonly stages?: readonly string[] },
): ProjectData {
  const slug = input.name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replaceAll(/^-+|-+$/g, "") || "track";
  const exists = proj.tracks.some((t) => t.slug === slug);
  const track: TrackData = {
    slug,
    name: input.name,
    status: "active",
    goal: input.goal?.trim() || null,
    stages: input.stages && input.stages.length > 0 ? input.stages : DEFAULT_STAGES,
    marketsCount: 0,
    orgsCount: 0,
    contactsReady: 0,
    draftsPending: 0,
    signalsCount: 0,
  };
  return {
    ...proj,
    extraModules: { ...proj.extraModules, multiPipeline: proj.tracks.length >= 1 ? true : proj.extraModules.multiPipeline },
    tracks: exists ? proj.tracks.map((t) => (t.slug === slug ? { ...t, name: track.name, goal: track.goal, stages: track.stages } : t)) : [...proj.tracks, track],
  };
}

export function setTrackStatusLocal(proj: ProjectData, slug: string, status: PipelineStatus): ProjectData {
  return {
    ...proj,
    tracks: proj.tracks.map((t) => (t.slug === slug ? { ...t, status } : t)),
  };
}

function recountMarkets(markets: readonly MarketItem[], funnel: ProjectData["funnel"]): ProjectData["funnel"] {
  let active = 0;
  let testing = 0;
  let paused = 0;
  let ignored = 0;
  for (const m of markets) {
    if (m.status === "active") active += 1;
    else if (m.status === "testing") testing += 1;
    else if (m.status === "paused") paused += 1;
    else ignored += 1;
  }
  return { ...funnel, marketsActive: active, marketsTesting: testing, marketsPaused: paused, marketsIgnored: ignored };
}

export function addMarketLocal(
  proj: ProjectData,
  input: { readonly name: string; readonly pipeline: string; readonly status: MarketStatus; readonly icpSummary?: string },
): ProjectData {
  const slug = input.name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replaceAll(/^-+|-+$/g, "") || "market";
  const next: MarketItem = {
    id: `seg-${Date.now()}`,
    slug,
    name: input.name,
    pipeline: input.pipeline,
    status: input.status,
    ignoredReason: null,
    icpSummary: input.icpSummary?.trim() || null,
    orgsCount: 0,
    readyCount: 0,
    heldCount: 0,
    draftsCount: 0,
    demandScore: null,
    aeoScore: null,
  };
  const markets = [next, ...proj.markets];
  return { ...proj, markets, funnel: recountMarkets(markets, proj.funnel) };
}

export function setMarketStatusLocal(
  proj: ProjectData,
  segmentId: string,
  status: MarketStatus,
  reason?: string | null,
): ProjectData {
  const markets = proj.markets.map((m) =>
    m.id === segmentId ? { ...m, status, ignoredReason: status === "ignored" ? (reason?.trim() || null) : null } : m,
  );
  return { ...proj, markets, funnel: recountMarkets(markets, proj.funnel) };
}

export function upsertClaimLocal(proj: ProjectData, claim: Omit<ClaimEntry, "id">): ProjectData {
  const existing = proj.claims.find((c) => c.code === claim.code);
  const nextClaims: ClaimEntry[] = existing
    ? proj.claims.map((c) => (c.code === claim.code ? { ...c, ...claim } : c))
    : [{ id: `cl-${Date.now()}`, ...claim }, ...proj.claims];
  return {
    ...proj,
    claims: nextClaims,
    dontSay: deriveDontSay(nextClaims),
    standingAnswers: nextClaims
      .filter((c) => c.polarity === "standing_answer")
      .map((c) => ({ id: c.id, trigger: `${c.code} · ${c.category}`, reply: c.text })),
  };
}

export function deleteClaimLocal(proj: ProjectData, id: string): ProjectData {
  const nextClaims = proj.claims.filter((c) => c.id !== id);
  return {
    ...proj,
    claims: nextClaims,
    dontSay: deriveDontSay(nextClaims),
    standingAnswers: nextClaims
      .filter((c) => c.polarity === "standing_answer")
      .map((c) => ({ id: c.id, trigger: `${c.code} · ${c.category}`, reply: c.text })),
  };
}

export function addTargetLocal(
  proj: ProjectData,
  input: {
    readonly orgName: string;
    readonly domain: string;
    readonly contactName: string;
    readonly role: string;
    readonly email: string;
    readonly pipeline: string;
    readonly segmentId: string | null;
  },
): ProjectData {
  const orgId = `org-${Date.now()}`;
  const contactId = `cnt-${Date.now()}`;
  const entryId = `ent-${Date.now()}`;
  const hasEmail = input.email.trim().length > 0;
  const seg = input.segmentId ? proj.markets.find((m) => m.id === input.segmentId) : undefined;
  const nextAccount: WorkbookAccount = {
    id: orgId,
    orgId,
    contactId,
    primaryEntryId: entryId,
    org: input.orgName,
    domain: input.domain || "local.workspace",
    website: input.domain ? `https://${input.domain}` : null,
    pipelines: [{ entryId, pipelineSlug: input.pipeline, stage: "research", stageType: "open", priority: "P2", score: 75, segmentId: input.segmentId }],
    segmentId: input.segmentId,
    segmentName: seg?.name ?? null,
    segmentStatus: seg?.status ?? null,
    contact: input.contactName || "Primary Contact",
    role: input.role || "Decision Maker",
    email: hasEmail ? input.email.trim() : null,
    emailStatus: hasEmail ? "published" : "unknown",
    linkedinUrl: null,
    xHandle: null,
    socials: hasEmail ? ["Email"] : [],
    score: 75,
    stage: "research",
    readiness: hasEmail ? "Ready" : "Held",
    holdCodes: hasEmail ? [] : ["find_email"],
    holdCode: hasEmail ? null : "find_email",
    leaseOwner: null,
    trace: [{ step: "0_cache", cost: "$0.00", status: "hit", note: "Added manually" }],
  };
  return {
    ...proj,
    funnel: {
      ...proj.funnel,
      orgsTotal: proj.funnel.orgsTotal + 1,
      contactsTotal: proj.funnel.contactsTotal + 1,
      contactsReady: hasEmail ? proj.funnel.contactsReady + 1 : proj.funnel.contactsReady,
      contactsHeld: hasEmail ? proj.funnel.contactsHeld : proj.funnel.contactsHeld + 1,
    },
    workbook: [nextAccount, ...proj.workbook],
    workbookTotal: proj.workbookTotal + 1,
  };
}

export function setAccountStageLocal(proj: ProjectData, orgId: string, pipelineSlug: string, stage: string): ProjectData {
  return {
    ...proj,
    workbook: proj.workbook.map((row) => {
      if (row.orgId !== orgId && row.id !== orgId) return row;
      const updatedPipes = row.pipelines.some((p) => p.pipelineSlug === pipelineSlug)
        ? row.pipelines.map((p) => (p.pipelineSlug === pipelineSlug ? { ...p, stage } : p))
        : [...row.pipelines, { entryId: `ent-${Date.now()}`, pipelineSlug, stage, stageType: "open" as const, priority: "P2" as const, score: row.score, segmentId: row.segmentId }];
      return { ...row, stage, pipelines: updatedPipes };
    }),
  };
}

export function toggleAccountLeaseLocal(proj: ProjectData, account: WorkbookAccount, owner: string): ProjectData {
  const hasLease = Boolean(account.leaseOwner);
  const targetKey = account.contactId ? `contact:${account.contactId}` : `org:${account.orgId}`;
  return {
    ...proj,
    workbook: proj.workbook.map((row) =>
      row.id === account.id ? { ...row, leaseOwner: hasLease ? null : owner } : row,
    ),
    leases: hasLease
      ? proj.leases.filter((l) => l.targetKey !== targetKey && l.target !== targetKey)
      : [{ id: `lease-${Date.now()}`, target: `${account.org} · ${account.contact}`, targetKey, owner, expiresIn: "60m" }, ...proj.leases],
  };
}

export function confirmEnrichWaterfall(proj: ProjectData): ProjectData {
  return {
    ...proj,
    enrichmentSummary: {
      ...proj.enrichmentSummary,
      freeRuns: proj.enrichmentSummary.freeRuns + 1,
      totalRuns: proj.enrichmentSummary.totalRuns + 1,
    },
    workbook: proj.workbook.map((row) =>
      row.readiness === "Held" && row.holdCode === "find_email"
        ? {
            ...row,
            email: `${row.contact.split(" ")[0]?.toLowerCase() ?? "team"}@${row.domain}`,
            readiness: "Ready",
            holdCode: null,
            holdCodes: [],
          }
        : row,
    ),
  };
}
