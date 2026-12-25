import {
  type AccountRosterEntry,
  type AccountRosterOwner,
  type AccountRosterResponse,
  type AccountRosterStatus,
  type ActivityAccountType,
  type ActivityChannel,
  type ActivityDirection,
  type ActivitySource,
  type ActivityStatus,
  type CloudSyncEnvelope,
  type CloudSyncInitResponse,
  type CloudSyncOpenResponse,
  type CloudSyncSealResponse,
  type CloudSyncSummary,
  type CrmSummaryResponse,
  type DomainAuditItem,
  type DomainCheckResponse,
  type DomainDeliverabilityFix,
  type DomainDeliverabilityGrade,
  type DomainDkimSelectorCheck,
  type DomainsAuditResponse,
  type GojiberryApprovalItem,
  type GojiberryApprovalKind,
  type GojiberryClipCampaign,
  type GojiberryCompanyWave,
  type GojiberryContentFormat,
  type GojiberryContentItem,
  type GojiberryCuaAction,
  type GojiberryPixelAlert,
  type GojiberrySignalItem,
  type GojiberrySignalTier,
  type GojiberrySnapshot,
  type GojiberryVariantMetric,
  type GojiberryWarmTouch,
  type GojiberryWaveSlot,
  type GojiberryWowTracker,
  type HqPlaybooksSnapshot,
  type InboxTriageItem,
  type InboxTriageListResponse,
  type InboxTriageMutationResponse,
  type InboxTriageSummary,
  type LiveActivityItem,
  type LiveActivityListResponse,
  type LiveActivityMetrics,
  type LiveActivityMutationResponse,
  type LiveActivitySummary,
  type OutboundScorecardResponse,
  type OutboundScorecardStatus,
  type OutboundWatchState,
  type ProviderDnsRecordBlueprint,
  type ProviderSetupBlueprint,
  type StaleActivityChannel,
  type SyncedFounderMeeting,
  type SyncedMeetingsResponse,
  type TriagePlatform,
  type TriagePriority,
  type TriageStatus,
  type TriageStopFenceHint,
} from "./gojiberry-types.ts";

function isRec(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function optStr(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function optNum(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function bool(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function optBool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function strList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function decodeTier(value: unknown): GojiberrySignalTier {
  if (value === "hot" || value === "warm") return value;
  return "watch";
}

function decodeWaveTier(value: unknown): 1 | 2 | 3 {
  if (value === 1 || value === 2) return value;
  return 3;
}

function decodeWaveStatus(value: unknown): GojiberryCompanyWave["status"] {
  if (value === "paused_replied" || value === "fenced_stopped" || value === "fenced_bounced") return value;
  return "active";
}

function decodeWarmStatus(value: unknown): GojiberryWarmTouch["status"] {
  if (value === "approved" || value === "completed" || value === "skipped") return value;
  return "staged";
}

function decodeContentPersona(value: unknown): GojiberryContentItem["persona"] {
  if (value === "cami-ai" || value === "astro-video" || value === "technical-blog") return value;
  return "official";
}

function decodeContentStatus(value: unknown): GojiberryContentItem["status"] {
  if (value === "approved" || value === "completed_by_human" || value === "skipped") return value;
  return "pending_approval";
}

function decodeApprovalKind(value: unknown): GojiberryApprovalKind {
  if (value === "warm_touch" || value === "content_item") return value;
  return "outreach_draft";
}

function decodeApprovalStatus(value: unknown): GojiberryApprovalItem["status"] {
  if (value === "approved" || value === "skipped") return value;
  return "pending";
}

function decodeSignals(raw: unknown): GojiberrySignalItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRec).map((item) => ({
    id: str(item.id),
    kind: str(item.kind),
    company: str(item.company),
    companyDomain: optStr(item.companyDomain),
    personName: optStr(item.personName),
    personTitle: optStr(item.personTitle),
    email: optStr(item.email),
    linkedin: optStr(item.linkedin),
    xHandle: optStr(item.xHandle),
    vertical: optStr(item.vertical),
    summary: str(item.summary),
    sourceUrl: optStr(item.sourceUrl),
    keywords: strList(item.keywords),
    employeeRange: optStr(item.employeeRange),
    foundedYear: optNum(item.foundedYear),
    activelyHiring: optBool(item.activelyHiring),
    geography: optStr(item.geography),
    observedAt: num(item.observedAt),
    relevance: num(item.relevance),
    authority: num(item.authority),
    intent: num(item.intent),
    compositeScore: num(item.compositeScore),
    tier: decodeTier(item.tier),
    excluded: bool(item.excluded),
    whySurfaced: strList(item.whySurfaced),
  }));
}

function decodeSlots(raw: unknown): GojiberryWaveSlot[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRec).map((item) => ({
    id: str(item.id),
    leadId: str(item.leadId),
    contactId: optStr(item.contactId),
    name: str(item.name),
    title: str(item.title),
    email: optStr(item.email),
    linkedin: optStr(item.linkedin),
    xHandle: optStr(item.xHandle),
    waveTier: decodeWaveTier(item.waveTier),
    status: str(item.status, "queued"),
    warmTouchId: optStr(item.warmTouchId),
    warmCompletedAt: optNum(item.warmCompletedAt),
    warmSkipped: bool(item.warmSkipped),
    lastContactedAt: optNum(item.lastContactedAt),
    actionId: optStr(item.actionId),
    copyVariant: optStr(item.copyVariant),
    signalScore: num(item.signalScore),
  }));
}

function decodeWaves(raw: unknown): GojiberryCompanyWave[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRec).map((item) => ({
    companyDomain: str(item.companyDomain),
    companyName: str(item.companyName),
    status: decodeWaveStatus(item.status),
    waveWindowDays: num(item.waveWindowDays, 7),
    minPersonCooldownDays: num(item.minPersonCooldownDays, 14),
    requireWarmTouch: bool(item.requireWarmTouch, true),
    warmDelayHours: num(item.warmDelayHours, 24),
    lastWaveSentAt: optNum(item.lastWaveSentAt),
    nextWaveUnlockAt: optNum(item.nextWaveUnlockAt),
    fenceReason: optStr(item.fenceReason),
    fencedAt: optNum(item.fencedAt),
    slots: decodeSlots(item.slots),
    updatedAt: num(item.updatedAt),
  }));
}

function decodeWarmTouches(raw: unknown): GojiberryWarmTouch[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRec).map((item) => ({
    id: str(item.id),
    companyDomain: str(item.companyDomain),
    slotId: str(item.slotId),
    name: str(item.name),
    platform: item.platform === "x" ? "x" : "linkedin",
    targetProfile: str(item.targetProfile),
    touchKind: item.touchKind === "like" ? "like" : "follow",
    status: decodeWarmStatus(item.status),
    dryRun: true,
    autoSend: false,
    skillPath: str(item.skillPath),
    browserProfileId: str(item.browserProfileId),
    contentFingerprint: str(item.contentFingerprint),
    reviewer: optStr(item.reviewer),
    stagedAt: num(item.stagedAt),
    completedAt: optNum(item.completedAt),
  }));
}

function decodeVariantMetrics(raw: unknown): GojiberryVariantMetric[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRec).map((item) => ({
    variant: str(item.variant, "A"),
    sent: num(item.sent),
    genuineOpens: num(item.genuineOpens),
    genuineClicks: num(item.genuineClicks),
    replies: num(item.replies),
    stopped: num(item.stopped),
    bounced: num(item.bounced),
    clickRateBps: optNum(item.clickRateBps),
    replyRateBps: optNum(item.replyRateBps),
    clickPct: optNum(item.clickPct),
    replyPct: optNum(item.replyPct),
  }));
}

function decodePixelAlerts(raw: unknown): GojiberryPixelAlert[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRec).map((item) => ({
    actionId: str(item.actionId),
    companyDomain: optStr(item.companyDomain),
    contactName: optStr(item.contactName),
    contactTitle: optStr(item.contactTitle),
    genuineOpens: num(item.genuineOpens),
    genuineClicks: num(item.genuineClicks),
    filteredInstantScanners: num(item.filteredInstantScanners),
    filteredBotAgents: num(item.filteredBotAgents),
    hasHumanReply: bool(item.hasHumanReply),
    highIntentAlert: bool(item.highIntentAlert),
    alertReason: optStr(item.alertReason),
    lastGenuineAt: optNum(item.lastGenuineAt),
  }));
}

const CONTENT_FORMATS: readonly GojiberryContentFormat[] = [
  "spoof",
  "reaction_6s",
  "crt_demo",
  "ugc_pov",
  "whop_clip",
  "short_email",
  "reply_suggest",
];

function decodeContentFormat(value: unknown): GojiberryContentFormat | null {
  return typeof value === "string" && CONTENT_FORMATS.includes(value as GojiberryContentFormat)
    ? (value as GojiberryContentFormat)
    : null;
}

function decodeClipCampaign(value: unknown): GojiberryClipCampaign | null {
  if (!isRec(value)) return null;
  return {
    cpmCents: num(value.cpmCents),
    minViews: num(value.minViews),
    maxPayoutPerClipCents: num(value.maxPayoutPerClipCents),
    budgetCapCents: num(value.budgetCapCents),
  };
}

function decodeContentQueue(raw: unknown): GojiberryContentItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRec).map((item) => ({
    id: str(item.id),
    persona: decodeContentPersona(item.persona),
    channel: str(item.channel),
    title: str(item.title),
    body: str(item.body),
    ...(item.recipient !== undefined ? { recipient: optStr(item.recipient) } : {}),
    ...(item.subject !== undefined ? { subject: optStr(item.subject) } : {}),
    ...(item.mediaPath !== undefined ? { mediaPath: optStr(item.mediaPath) } : {}),
    ...(item.firstReply !== undefined ? { firstReply: optStr(item.firstReply) } : {}),
    ...(item.contentFormat !== undefined ? { contentFormat: decodeContentFormat(item.contentFormat) } : {}),
    ...(item.clipCampaign !== undefined ? { clipCampaign: decodeClipCampaign(item.clipCampaign) } : {}),
    aiDisclosed: bool(item.aiDisclosed),
    complianceChecked: bool(item.complianceChecked),
    status: decodeContentStatus(item.status),
    contentFingerprint: str(item.contentFingerprint),
    reviewer: optStr(item.reviewer),
    reviewedAt: optNum(item.reviewedAt),
    ...(item.completedAt !== undefined ? { completedAt: optNum(item.completedAt) } : {}),
    createdAt: num(item.createdAt),
  }));
}

function decodeWow(raw: unknown): GojiberryWowTracker | null {
  if (!isRec(raw)) return null;
  const milestones = Array.isArray(raw.milestones)
    ? raw.milestones.filter(isRec).map((m) => ({
        week: num(m.week),
        targetUsers: num(m.targetUsers),
        label: str(m.label),
      }))
    : [];
  return {
    productId: str(raw.productId),
    baselineUsers: num(raw.baselineUsers, 10),
    targetUsers: num(raw.targetUsers, 300),
    weeklyRateBps: num(raw.weeklyRateBps, 1000),
    currentWeek: num(raw.currentWeek),
    currentUsers: num(raw.currentUsers),
    lumaEventsPlanned: num(raw.lumaEventsPlanned),
    lumaEventsCompleted: num(raw.lumaEventsCompleted),
    milestones,
    updatedAt: num(raw.updatedAt),
  };
}

function decodeApprovalQueue(raw: unknown): GojiberryApprovalItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRec).map((item) => ({
    id: str(item.id),
    kind: decodeApprovalKind(item.kind),
    title: str(item.title),
    channel: str(item.channel),
    target: str(item.target),
    preview: str(item.preview),
    body: typeof item.body === "string" ? item.body : undefined,
    status: decodeApprovalStatus(item.status),
    rawStatus: str(item.rawStatus),
    fingerprint: str(item.fingerprint),
    createdAt: num(item.createdAt),
    autoSend: false,
  }));
}

function decodeCuaActions(raw: unknown): GojiberryCuaAction[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRec).map((item) => ({
    actionId: str(item.actionId),
    projectId: str(item.projectId),
    platform: str(item.platform),
    actionType: str(item.actionType),
    target: str(item.target),
    companyDomain: optStr(item.companyDomain),
    waveNumber: optNum(item.waveNumber),
    copyVariant: optStr(item.copyVariant),
    subject: optStr(item.subject),
    exactCopy: str(item.exactCopy),
    copySha256: str(item.copySha256),
    mediaPath: optStr(item.mediaPath),
    browserProfileId: str(item.browserProfileId),
    skillPath: str(item.skillPath),
    stopBeforeButton: str(item.stopBeforeButton, "Send"),
    status: str(item.status, "issued"),
    screenshotPath: optStr(item.screenshotPath),
    screenshotUrl: optStr(item.screenshotUrl),
    replyText: optStr(item.replyText),
    notes: optStr(item.notes),
    ...(item.bounced60sReason !== undefined ? { bounced60sReason: optStr(item.bounced60sReason) } : {}),
    reviewer: optStr(item.reviewer),
    issuedAt: num(item.issuedAt),
    recordedAt: optNum(item.recordedAt),
  }));
}

function decodeRosterOwner(value: unknown): AccountRosterOwner {
  return value === "shaw" ? "shaw" : "nubs";
}

function decodeRosterStatus(value: unknown): AccountRosterStatus {
  if (value === "ready" || value === "warm") return value;
  return "needs_login";
}

function decodeAccountTypeOptional(value: unknown): ActivityAccountType | undefined {
  if (
    value === "personal_gmail" ||
    value === "proton_mail" ||
    value === "google_workspace" ||
    value === "domain_email" ||
    value === "social"
  ) {
    return value;
  }
  return undefined;
}

export function decodeAccountRosterEntry(raw: unknown): AccountRosterEntry | null {
  if (!isRec(raw)) return null;
  const id = str(raw.id);
  const projectId = str(raw.projectId);
  if (!id || !projectId) return null;
  const loginStatus = decodeRosterStatus(raw.loginStatus ?? raw.status);
  const accountType = decodeAccountTypeOptional(raw.accountType);
  return {
    id,
    projectId,
    platform: str(raw.platform, "gmail"),
    label: str(raw.label, id),
    handleOrEmail: str(raw.handleOrEmail),
    ...(accountType ? { accountType } : {}),
    chromeProfile: str(raw.chromeProfile),
    owner: decodeRosterOwner(raw.owner),
    loginStatus,
    status: loginStatus,
    vaultRef: str(raw.vaultRef),
    notes: optStr(raw.notes),
    updatedAt: num(raw.updatedAt),
  };
}

export function decodeAccountRosterList(raw: unknown): AccountRosterEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(decodeAccountRosterEntry).filter((item): item is AccountRosterEntry => item !== null);
}

export function decodeAccountRosterResponse(raw: unknown): AccountRosterResponse {
  const doc = isRec(raw) ? raw : {};
  return {
    ok: true,
    armed: false,
    autoSend: false,
    liveSends: 0,
    zeroPasswordsVerified: true,
    projectId: optStr(doc.projectId),
    accounts: decodeAccountRosterList(doc.accounts),
  };
}

export function decodeHqPlaybooksSnapshot(raw: unknown): HqPlaybooksSnapshot {
  const doc = isRec(raw) ? raw : {};
  const agentPrompts = Array.isArray(doc.agentPrompts)
    ? doc.agentPrompts.filter(isRec).map((item) => ({
        id: str(item.id),
        client: str(item.client),
        command: str(item.command, "pnpm gtm mcp"),
        prompt: str(item.prompt),
      }))
    : [];
  const ng = isRec(doc.networkGuerrilla) ? doc.networkGuerrilla : {};
  const clubs = isRec(ng.irlClubs) ? ng.irlClubs : {};
  const rawProjects = isRec(doc.projectPlaybooks) ? doc.projectPlaybooks : {};
  const projectPlaybooks: HqPlaybooksSnapshot["projectPlaybooks"] = {};
  for (const [key, value] of Object.entries(rawProjects)) {
    if (!isRec(value)) continue;
    projectPlaybooks[key] = {
      headline: str(value.headline),
      northStar: str(value.northStar),
      campaigns: Array.isArray(value.campaigns)
        ? value.campaigns.filter(isRec).map((c) => ({
            id: str(c.id),
            name: str(c.name),
            status: str(c.status, "Ready"),
            channel: str(c.channel),
            summary: str(c.summary),
          }))
        : [],
      bullets: strList(value.bullets),
    };
  }
  return {
    agentPrompts,
    networkGuerrilla: {
      northStar: str(ng.northStar),
      venues: Array.isArray(ng.venues)
        ? ng.venues.filter(isRec).map((v) => ({
            name: str(v.name),
            location: str(v.location),
            angle: str(v.angle),
          }))
        : [],
      plays: Array.isArray(ng.plays)
        ? ng.plays.filter(isRec).map((p) => ({
            id: str(p.id),
            title: str(p.title),
            cadence: str(p.cadence),
            summary: str(p.summary),
          }))
        : [],
      irlClubs: {
        title: str(clubs.title),
        communities: strList(clubs.communities),
        feedbackLoop: str(clubs.feedbackLoop),
      },
      stickers: strList(ng.stickers),
    },
    projectPlaybooks,
  };
}

export function decodeGojiberrySnapshot(raw: unknown): GojiberrySnapshot | undefined {
  if (!isRec(raw)) return undefined;
  const pt = isRec(raw.pixelTotals) ? raw.pixelTotals : {};
  return {
    productId: str(raw.productId),
    hasData: bool(raw.hasData),
    armed: false,
    autoSend: false,
    sends: 0,
    crmPeople: Array.isArray(raw.crmPeople) ? raw.crmPeople.filter(isRec).map((item) => ({
      id: str(item.id), name: str(item.name), company: str(item.company), title: optStr(item.title),
      email: optStr(item.email), linkedin: optStr(item.linkedin), holds: strList(item.holds),
    })) : [],
    signals: decodeSignals(raw.signals),
    waves: decodeWaves(raw.waves),
    warmTouches: decodeWarmTouches(raw.warmTouches),
    variantMetrics: decodeVariantMetrics(raw.variantMetrics),
    pixelTotals: {
      rawHits: num(pt.rawHits),
      genuineOpens: num(pt.genuineOpens),
      genuineClicks: num(pt.genuineClicks),
      filteredInstantScanners: num(pt.filteredInstantScanners),
      filteredBotAgents: num(pt.filteredBotAgents),
      filteredOther: num(pt.filteredOther),
      highIntentAlerts: num(pt.highIntentAlerts),
    },
    pixelAlerts: decodePixelAlerts(raw.pixelAlerts),
    contentQueue: decodeContentQueue(raw.contentQueue),
    wow: decodeWow(raw.wow),
    approvalQueue: decodeApprovalQueue(raw.approvalQueue),
    cuaActions: decodeCuaActions(raw.cuaActions),
    accountRoster: decodeAccountRosterList(raw.accountRoster),
    triageItems: decodeInboxTriageList(raw.triageItems),
    liveActivity: decodeLiveActivityList(raw.liveActivity),
  };
}

function decodeDomainGrade(value: unknown): DomainDeliverabilityGrade {
  if (value === "A+" || value === "A" || value === "B" || value === "C" || value === "D") return value;
  return "F";
}

function decodeDomainOwner(value: unknown): DomainAuditItem["owner"] {
  if (value === "nubs" || value === "shaw") return value;
  return "custom";
}

function decodeBlueprintRecordType(value: unknown): ProviderDnsRecordBlueprint["type"] {
  if (value === "MX" || value === "CNAME") return value;
  return "TXT";
}

function decodeDomainFixType(value: unknown): DomainDeliverabilityFix["recordType"] {
  if (value === "MX" || value === "SPF" || value === "DMARC") return value;
  return "DKIM";
}

function decodeDomainFixSeverity(value: unknown): DomainDeliverabilityFix["severity"] {
  if (value === "critical" || value === "high" || value === "medium") return value;
  return "info";
}

function decodeProviderBlueprints(raw: unknown): ProviderSetupBlueprint[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRec).map((item) => ({
    id: item.id === "google-workspace-gmail" ? "google-workspace-gmail" : "cloudflare-resend",
    name: str(item.name),
    summary: str(item.summary),
    inboundPath: str(item.inboundPath),
    outboundPath: str(item.outboundPath),
    secretRefs: strList(item.secretRefs),
    notes: strList(item.notes),
    records: Array.isArray(item.records)
      ? item.records.filter(isRec).map((rec) => ({
          type: decodeBlueprintRecordType(rec.type),
          host: str(rec.host),
          value: str(rec.value),
          ...(typeof rec.priority === "number" && Number.isFinite(rec.priority) ? { priority: rec.priority } : {}),
          ttl: num(rec.ttl, 3600),
          purpose: str(rec.purpose),
        }))
      : [],
  }));
}

export function decodeDomainAuditItem(raw: unknown): DomainAuditItem | null {
  if (!isRec(raw)) return null;
  const domain = str(raw.domain);
  if (!domain) return null;
  const mxDoc = isRec(raw.mx) ? raw.mx : {};
  const spfDoc = isRec(raw.spf) ? raw.spf : {};
  const dmarcDoc = isRec(raw.dmarc) ? raw.dmarc : {};
  const dkimDoc = isRec(raw.dkim) ? raw.dkim : {};
  const dkimResults: DomainDkimSelectorCheck[] = Array.isArray(dkimDoc.results)
    ? dkimDoc.results.filter(isRec).map((row) => ({
        selector: str(row.selector),
        host: str(row.host),
        found: bool(row.found),
        valid: bool(row.valid),
        revoked: bool(row.revoked),
        record: optStr(row.record),
      }))
    : [];
  const fixes: DomainDeliverabilityFix[] = Array.isArray(raw.fixes)
    ? raw.fixes.filter(isRec).map((fix) => ({
        recordType: decodeDomainFixType(fix.recordType),
        severity: decodeDomainFixSeverity(fix.severity),
        host: str(fix.host),
        issue: str(fix.issue),
        suggestedRecord: str(fix.suggestedRecord),
      }))
    : [];

  return {
    domain,
    projectId: optStr(raw.projectId),
    projectLabel: str(raw.projectLabel, "Custom"),
    owner: decodeDomainOwner(raw.owner),
    custom: bool(raw.custom),
    checkedAt: num(raw.checkedAt),
    cached: bool(raw.cached),
    score: num(raw.score),
    grade: decodeDomainGrade(raw.grade),
    readyForColdEmail: bool(raw.readyForColdEmail),
    mx: {
      valid: bool(mxDoc.valid),
      nullMx: bool(mxDoc.nullMx),
      providerHint: optStr(mxDoc.providerHint),
      records: Array.isArray(mxDoc.records)
        ? mxDoc.records.filter(isRec).map((row) => ({
            exchange: str(row.exchange),
            priority: num(row.priority),
          }))
        : [],
    },
    spf: {
      present: bool(spfDoc.present),
      valid: bool(spfDoc.valid),
      duplicateRecords: bool(spfDoc.duplicateRecords),
      qualifier: optStr(spfDoc.qualifier),
      lookupCount: num(spfDoc.lookupCount),
      exceedsLookupLimit: bool(spfDoc.exceedsLookupLimit),
      record: optStr(spfDoc.record),
    },
    dmarc: {
      present: bool(dmarcDoc.present),
      valid: bool(dmarcDoc.valid),
      host: str(dmarcDoc.host, `_dmarc.${domain}`),
      policy: optStr(dmarcDoc.policy),
      subdomainPolicy: optStr(dmarcDoc.subdomainPolicy),
      pct: optNum(dmarcDoc.pct),
      rua: optStr(dmarcDoc.rua),
      record: optStr(dmarcDoc.record),
    },
    dkim: {
      checkedSelectors: strList(dkimDoc.checkedSelectors),
      verifiedSelectors: strList(dkimDoc.verifiedSelectors),
      valid: bool(dkimDoc.valid),
      results: dkimResults,
    },
    fixes,
    providerBlueprints: decodeProviderBlueprints(raw.providerBlueprints),
    armed: false,
    autoSend: false,
    sends: 0,
  };
}

export function decodeDomainsAuditResponse(raw: unknown): DomainsAuditResponse {
  const doc = isRec(raw) ? raw : {};
  const domains = Array.isArray(doc.domains)
    ? doc.domains.map(decodeDomainAuditItem).filter((item): item is DomainAuditItem => item !== null)
    : [];
  return {
    ok: true,
    armed: false,
    autoSend: false,
    liveSends: 0,
    checkedAt: num(doc.checkedAt),
    domains,
  };
}

export function decodeDomainCheckResponse(raw: unknown): DomainCheckResponse {
  const doc = isRec(raw) ? raw : {};
  const domains = Array.isArray(doc.domains)
    ? doc.domains.map(decodeDomainAuditItem).filter((item): item is DomainAuditItem => item !== null)
    : [];
  const item = decodeDomainAuditItem(doc.domain) ?? domains[domains.length - 1];
  if (!item) throw new Error("Domain check returned an empty payload");
  return {
    ok: true,
    armed: false,
    autoSend: false,
    liveSends: 0,
    domain: item,
    domains,
  };
}

export function decodeSyncedMeetingsResponse(raw: unknown): SyncedMeetingsResponse {
  const doc = isRec(raw) ? raw : {};
  const meetings: SyncedFounderMeeting[] = Array.isArray(doc.meetings)
    ? doc.meetings
        .filter(isRec)
        .map((item) => ({
          slug: str(item.slug),
          title: str(item.title),
          started: optStr(item.started),
          duration: optStr(item.duration),
          hexId: optStr(item.hexId),
          summary: str(item.summary),
          copyPrompt: str(item.copyPrompt),
        }))
        .filter((item) => item.slug.length > 0)
    : [];
  return {
    ok: true,
    armed: false,
    autoSend: false,
    liveSends: 0,
    meetings,
  };
}

function decodeTriagePlatform(value: unknown): TriagePlatform {
  if (
    value === "email" ||
    value === "x" ||
    value === "discord" ||
    value === "telegram" ||
    value === "imessage" ||
    value === "linkedin" ||
    value === "reddit" ||
    value === "github"
  ) {
    return value;
  }
  return "email";
}

function decodeTriageStatus(value: unknown): TriageStatus {
  if (
    value === "needs_reply" ||
    value === "open" ||
    value === "waiting_on_them" ||
    value === "hot_update" ||
    value === "seen" ||
    value === "resolved" ||
    value === "closed_stop"
  ) {
    return value;
  }
  return "open";
}

function decodeTriagePriority(value: unknown): TriagePriority {
  if (value === "urgent" || value === "high" || value === "low") return value;
  return "normal";
}

function decodeTriageStopFenceHint(raw: unknown): TriageStopFenceHint | null {
  if (!isRec(raw)) return null;
  const target = str(raw.target);
  const domain = str(raw.domain);
  const note = str(raw.note);
  if (!target || !domain || !note) return null;
  return {
    kind: raw.kind === "domain" ? "domain" : "email",
    target,
    domain,
    action: "suppress_and_fence",
    note,
  };
}

export function decodeInboxTriageItem(raw: unknown): InboxTriageItem | null {
  if (!isRec(raw)) return null;
  const id = str(raw.id);
  const projectId = str(raw.projectId);
  if (!id || !projectId) return null;
  return {
    id,
    projectId,
    platform: decodeTriagePlatform(raw.platform),
    threadKey: str(raw.threadKey, id),
    senderName: str(raw.senderName, "Unknown"),
    senderHandle: str(raw.senderHandle),
    subject: str(raw.subject, "(No subject)"),
    snippet: str(raw.snippet),
    status: decodeTriageStatus(raw.status),
    priority: decodeTriagePriority(raw.priority),
    lastMessageAt: num(raw.lastMessageAt),
    suggestedReply: optStr(raw.suggestedReply),
    notes: optStr(raw.notes),
    stopFenceHint: decodeTriageStopFenceHint(raw.stopFenceHint),
    ...(raw.replyBucket !== undefined ? { replyBucket: optStr(raw.replyBucket) } : {}),
    ...(raw.oooResumeHint !== undefined ? { oooResumeHint: optStr(raw.oooResumeHint) } : {}),
    ...(raw.crossChannelPausedDomain !== undefined ? { crossChannelPausedDomain: optStr(raw.crossChannelPausedDomain) } : {}),
    updatedAt: num(raw.updatedAt),
  };
}

export function decodeInboxTriageList(raw: unknown): InboxTriageItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(decodeInboxTriageItem).filter((item): item is InboxTriageItem => item !== null);
}

export function computeClientTriageSummary(items: readonly InboxTriageItem[]): InboxTriageSummary {
  const byStatus: Record<TriageStatus, number> = {
    needs_reply: 0,
    open: 0,
    waiting_on_them: 0,
    hot_update: 0,
    seen: 0,
    resolved: 0,
    closed_stop: 0,
  };
  const byPlatform: Record<TriagePlatform, number> = {
    email: 0,
    x: 0,
    discord: 0,
    telegram: 0,
    imessage: 0,
    linkedin: 0,
    reddit: 0,
    github: 0,
  };
  const byPriority: Record<TriagePriority, number> = {
    urgent: 0,
    high: 0,
    normal: 0,
    low: 0,
  };
  for (const item of items) {
    byStatus[item.status] += 1;
    byPlatform[item.platform] += 1;
    byPriority[item.priority] += 1;
  }
  return {
    total: items.length,
    needsReply: byStatus.needs_reply,
    open: byStatus.open,
    hotUpdate: byStatus.hot_update,
    waitingOnThem: byStatus.waiting_on_them,
    seen: byStatus.seen,
    resolved: byStatus.resolved,
    closedStop: byStatus.closed_stop,
    actionable: byStatus.needs_reply + byStatus.open + byStatus.hot_update,
    byStatus,
    byPlatform,
    byPriority,
  };
}

function decodeTriageSummary(raw: unknown, fallbackItems: readonly InboxTriageItem[]): InboxTriageSummary {
  const fallback = computeClientTriageSummary(fallbackItems);
  if (!isRec(raw)) return fallback;
  const rawStatus = isRec(raw.byStatus) ? raw.byStatus : {};
  const rawPlatform = isRec(raw.byPlatform) ? raw.byPlatform : {};
  const rawPriority = isRec(raw.byPriority) ? raw.byPriority : {};
  const byStatus: Record<TriageStatus, number> = {
    needs_reply: num(rawStatus.needs_reply, fallback.byStatus.needs_reply),
    open: num(rawStatus.open, fallback.byStatus.open),
    waiting_on_them: num(rawStatus.waiting_on_them, fallback.byStatus.waiting_on_them),
    hot_update: num(rawStatus.hot_update, fallback.byStatus.hot_update),
    seen: num(rawStatus.seen, fallback.byStatus.seen),
    resolved: num(rawStatus.resolved, fallback.byStatus.resolved),
    closed_stop: num(rawStatus.closed_stop, fallback.byStatus.closed_stop),
  };
  return {
    total: num(raw.total, fallback.total),
    needsReply: num(raw.needsReply, byStatus.needs_reply),
    open: num(raw.open, byStatus.open),
    hotUpdate: num(raw.hotUpdate, byStatus.hot_update),
    waitingOnThem: num(raw.waitingOnThem, byStatus.waiting_on_them),
    seen: num(raw.seen, byStatus.seen),
    resolved: num(raw.resolved, byStatus.resolved),
    closedStop: num(raw.closedStop, byStatus.closed_stop),
    actionable: num(raw.actionable, byStatus.needs_reply + byStatus.open + byStatus.hot_update),
    byStatus,
    byPlatform: {
      email: num(rawPlatform.email, fallback.byPlatform.email),
      x: num(rawPlatform.x, fallback.byPlatform.x),
      discord: num(rawPlatform.discord, fallback.byPlatform.discord),
      telegram: num(rawPlatform.telegram, fallback.byPlatform.telegram),
      imessage: num(rawPlatform.imessage, fallback.byPlatform.imessage),
      linkedin: num(rawPlatform.linkedin, fallback.byPlatform.linkedin),
      reddit: num(rawPlatform.reddit, fallback.byPlatform.reddit),
      github: num(rawPlatform.github, fallback.byPlatform.github),
    },
    byPriority: {
      urgent: num(rawPriority.urgent, fallback.byPriority.urgent),
      high: num(rawPriority.high, fallback.byPriority.high),
      normal: num(rawPriority.normal, fallback.byPriority.normal),
      low: num(rawPriority.low, fallback.byPriority.low),
    },
  };
}

export function decodeInboxTriageListResponse(raw: unknown): InboxTriageListResponse {
  const doc = isRec(raw) ? raw : {};
  const items = decodeInboxTriageList(doc.items);
  return {
    ok: true,
    armed: false,
    autoSend: false,
    liveSends: 0,
    sends: 0,
    zeroSecretsVerified: true,
    projectId: optStr(doc.projectId),
    summary: decodeTriageSummary(doc.summary, items),
    items,
  };
}

export function decodeInboxTriageMutationResponse(raw: unknown): InboxTriageMutationResponse {
  const doc = isRec(raw) ? raw : {};
  const items = decodeInboxTriageList(doc.items);
  const op = doc.op === "seed-demo" ? "seed-demo" : doc.op === "upsert" ? "upsert" : "update";
  return {
    ok: true,
    op,
    armed: false,
    autoSend: false,
    liveSends: 0,
    sends: 0,
    zeroSecretsVerified: true,
    projectId: optStr(doc.projectId),
    item: decodeInboxTriageItem(doc.item),
    stopFenceHint: decodeTriageStopFenceHint(doc.stopFenceHint),
    ...(typeof doc.suppressed === "boolean" ? { suppressed: doc.suppressed } : {}),
    ...(doc.fencedDomain !== undefined ? { fencedDomain: optStr(doc.fencedDomain) } : {}),
    ...(typeof doc.seededCount === "number" ? { seededCount: doc.seededCount } : {}),
    summary: decodeTriageSummary(doc.summary, items),
    items,
  };
}

function decodeActivityChannel(value: unknown): ActivityChannel {
  return decodeTriagePlatform(value);
}

function decodeActivityAccountType(value: unknown): ActivityAccountType {
  return decodeAccountTypeOptional(value) ?? "social";
}

function decodeActivityDirection(value: unknown): ActivityDirection {
  if (value === "inbound" || value === "outbound" || value === "published") return value;
  return "published";
}

function decodeActivityStatus(value: unknown): ActivityStatus {
  if (
    value === "sent" ||
    value === "received" ||
    value === "published" ||
    value === "replied" ||
    value === "needs_reply" ||
    value === "draft"
  ) {
    return value;
  }
  return "published";
}

function decodeActivitySource(value: unknown): ActivitySource {
  if (value === "chrome-live-sync" || value === "cli" || value === "manual") return value;
  return "cli";
}

function decodeActivityMetrics(raw: unknown): LiveActivityMetrics | null {
  if (!isRec(raw)) return null;
  const metrics: LiveActivityMetrics = {};
  if (typeof raw.views === "number" && Number.isFinite(raw.views)) metrics.views = raw.views;
  if (typeof raw.likes === "number" && Number.isFinite(raw.likes)) metrics.likes = raw.likes;
  if (typeof raw.reposts === "number" && Number.isFinite(raw.reposts)) metrics.reposts = raw.reposts;
  if (typeof raw.replies === "number" && Number.isFinite(raw.replies)) metrics.replies = raw.replies;
  if (typeof raw.bookmarks === "number" && Number.isFinite(raw.bookmarks)) metrics.bookmarks = raw.bookmarks;
  return Object.keys(metrics).length > 0 ? metrics : null;
}

function decodeSafePermalink(value: unknown): string | null {
  const raw = optStr(value)?.trim();
  if (!raw) return null;
  if (raw.startsWith("https://") || raw.startsWith("http://")) return raw;
  return null;
}

export function decodeLiveActivityItem(raw: unknown): LiveActivityItem | null {
  if (!isRec(raw)) return null;
  const id = str(raw.id);
  const projectId = str(raw.projectId);
  if (!id || !projectId) return null;
  return {
    id,
    projectId,
    channel: decodeActivityChannel(raw.channel),
    accountLabel: str(raw.accountLabel, "Unknown account"),
    accountType: decodeActivityAccountType(raw.accountType),
    direction: decodeActivityDirection(raw.direction),
    status: decodeActivityStatus(raw.status),
    externalKey: str(raw.externalKey, id),
    fromAddr: str(raw.fromAddr),
    toAddr: optStr(raw.toAddr),
    subject: optStr(raw.subject),
    bodyPreview: str(raw.bodyPreview),
    permalink: decodeSafePermalink(raw.permalink),
    metrics: decodeActivityMetrics(raw.metrics),
    occurredAt: num(raw.occurredAt),
    syncedAt: num(raw.syncedAt),
    source: decodeActivitySource(raw.source),
    updatedAt: num(raw.updatedAt),
  };
}

export function decodeLiveActivityList(raw: unknown): LiveActivityItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(decodeLiveActivityItem).filter((item): item is LiveActivityItem => item !== null);
}

export function computeClientActivitySummary(items: readonly LiveActivityItem[]): LiveActivitySummary {
  const byChannel: Record<ActivityChannel, number> = {
    email: 0,
    x: 0,
    discord: 0,
    telegram: 0,
    imessage: 0,
    linkedin: 0,
    reddit: 0,
    github: 0,
  };
  const byAccountType: Record<ActivityAccountType, number> = {
    personal_gmail: 0,
    proton_mail: 0,
    google_workspace: 0,
    domain_email: 0,
    social: 0,
  };
  const byDirection: Record<ActivityDirection, number> = {
    inbound: 0,
    outbound: 0,
    published: 0,
  };
  const byStatus: Record<ActivityStatus, number> = {
    sent: 0,
    received: 0,
    published: 0,
    replied: 0,
    needs_reply: 0,
    draft: 0,
  };
  const latestSyncedByChannel: Record<ActivityChannel, number | null> = {
    email: null,
    x: null,
    discord: null,
    telegram: null,
    imessage: null,
    linkedin: null,
    reddit: null,
    github: null,
  };
  const latestSyncedByAccountType: Record<ActivityAccountType, number | null> = {
    personal_gmail: null,
    proton_mail: null,
    google_workspace: null,
    domain_email: null,
    social: null,
  };
  let latestOccurredAt: number | null = null;
  let latestSyncedAt: number | null = null;
  for (const item of items) {
    byChannel[item.channel] += 1;
    byAccountType[item.accountType] += 1;
    byDirection[item.direction] += 1;
    byStatus[item.status] += 1;
    if (latestOccurredAt === null || item.occurredAt > latestOccurredAt) latestOccurredAt = item.occurredAt;
    if (latestSyncedAt === null || item.syncedAt > latestSyncedAt) latestSyncedAt = item.syncedAt;
    const prevCh = latestSyncedByChannel[item.channel];
    if (prevCh === null || item.syncedAt > prevCh) latestSyncedByChannel[item.channel] = item.syncedAt;
    const prevType = latestSyncedByAccountType[item.accountType];
    if (prevType === null || item.syncedAt > prevType) latestSyncedByAccountType[item.accountType] = item.syncedAt;
  }
  return {
    total: items.length,
    byChannel,
    byAccountType,
    byDirection,
    byStatus,
    latestOccurredAt,
    latestSyncedAt,
    latestSyncedByChannel,
    latestSyncedByAccountType,
    staleChannels: [],
  };
}

function decodeStaleChannels(raw: unknown): StaleActivityChannel[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRec).map((entry) => ({
    channel: decodeActivityChannel(entry.channel),
    latestSyncedAt: optNum(entry.latestSyncedAt),
    ageMs: optNum(entry.ageMs),
    reason: entry.reason === "never_synced" ? "never_synced" : "stale",
  }));
}

function decodeActivitySummary(raw: unknown, fallbackItems: readonly LiveActivityItem[]): LiveActivitySummary {
  const fallback = computeClientActivitySummary(fallbackItems);
  if (!isRec(raw)) return fallback;
  const rawChannel = isRec(raw.byChannel) ? raw.byChannel : {};
  const rawAccountType = isRec(raw.byAccountType) ? raw.byAccountType : {};
  const rawDirection = isRec(raw.byDirection) ? raw.byDirection : {};
  const rawStatus = isRec(raw.byStatus) ? raw.byStatus : {};
  const rawLatestCh = isRec(raw.latestSyncedByChannel) ? raw.latestSyncedByChannel : {};
  const rawLatestType = isRec(raw.latestSyncedByAccountType) ? raw.latestSyncedByAccountType : {};
  return {
    total: num(raw.total, fallback.total),
    byChannel: {
      email: num(rawChannel.email, fallback.byChannel.email),
      x: num(rawChannel.x, fallback.byChannel.x),
      discord: num(rawChannel.discord, fallback.byChannel.discord),
      telegram: num(rawChannel.telegram, fallback.byChannel.telegram),
      imessage: num(rawChannel.imessage, fallback.byChannel.imessage),
      linkedin: num(rawChannel.linkedin, fallback.byChannel.linkedin),
      reddit: num(rawChannel.reddit, fallback.byChannel.reddit),
      github: num(rawChannel.github, fallback.byChannel.github),
    },
    byAccountType: {
      personal_gmail: num(rawAccountType.personal_gmail, fallback.byAccountType.personal_gmail),
      proton_mail: num(rawAccountType.proton_mail, fallback.byAccountType.proton_mail),
      google_workspace: num(rawAccountType.google_workspace, fallback.byAccountType.google_workspace),
      domain_email: num(rawAccountType.domain_email, fallback.byAccountType.domain_email),
      social: num(rawAccountType.social, fallback.byAccountType.social),
    },
    byDirection: {
      inbound: num(rawDirection.inbound, fallback.byDirection.inbound),
      outbound: num(rawDirection.outbound, fallback.byDirection.outbound),
      published: num(rawDirection.published, fallback.byDirection.published),
    },
    byStatus: {
      sent: num(rawStatus.sent, fallback.byStatus.sent),
      received: num(rawStatus.received, fallback.byStatus.received),
      published: num(rawStatus.published, fallback.byStatus.published),
      replied: num(rawStatus.replied, fallback.byStatus.replied),
      needs_reply: num(rawStatus.needs_reply, fallback.byStatus.needs_reply),
      draft: num(rawStatus.draft, fallback.byStatus.draft),
    },
    latestOccurredAt: optNum(raw.latestOccurredAt) ?? fallback.latestOccurredAt,
    latestSyncedAt: optNum(raw.latestSyncedAt) ?? fallback.latestSyncedAt,
    latestSyncedByChannel: {
      email: optNum(rawLatestCh.email) ?? fallback.latestSyncedByChannel.email,
      x: optNum(rawLatestCh.x) ?? fallback.latestSyncedByChannel.x,
      discord: optNum(rawLatestCh.discord) ?? fallback.latestSyncedByChannel.discord,
      telegram: optNum(rawLatestCh.telegram) ?? fallback.latestSyncedByChannel.telegram,
      imessage: optNum(rawLatestCh.imessage) ?? fallback.latestSyncedByChannel.imessage,
      linkedin: optNum(rawLatestCh.linkedin) ?? fallback.latestSyncedByChannel.linkedin,
      reddit: optNum(rawLatestCh.reddit) ?? fallback.latestSyncedByChannel.reddit,
      github: optNum(rawLatestCh.github) ?? fallback.latestSyncedByChannel.github,
    },
    latestSyncedByAccountType: {
      personal_gmail: optNum(rawLatestType.personal_gmail) ?? fallback.latestSyncedByAccountType.personal_gmail,
      proton_mail: optNum(rawLatestType.proton_mail) ?? fallback.latestSyncedByAccountType.proton_mail,
      google_workspace: optNum(rawLatestType.google_workspace) ?? fallback.latestSyncedByAccountType.google_workspace,
      domain_email: optNum(rawLatestType.domain_email) ?? fallback.latestSyncedByAccountType.domain_email,
      social: optNum(rawLatestType.social) ?? fallback.latestSyncedByAccountType.social,
    },
    staleChannels: decodeStaleChannels(raw.staleChannels),
  };
}

function decodeNumRecord(raw: unknown): Record<string, number> {
  if (!isRec(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

export function decodeCrmSummaryResponse(raw: unknown): CrmSummaryResponse {
  const doc = isRec(raw) ? raw : {};
  const contacts = isRec(doc.contacts) ? doc.contacts : {};
  const opportunities = isRec(doc.opportunities) ? doc.opportunities : {};
  const pipe = isRec(doc.pipeline) ? doc.pipeline : {};
  const ag = isRec(doc.agenda) ? doc.agenda : {};
  const outc = isRec(doc.outcomes) ? doc.outcomes : {};
  const prosp = isRec(doc.prospecting) ? doc.prospecting : {};
  const supp = isRec(doc.suppressions) ? doc.suppressions : {};
  const rec = isRec(doc.reconciled) ? doc.reconciled : {};
  const recAppr = isRec(rec.approvalQueue) ? rec.approvalQueue : {};
  const recTri = isRec(rec.triage) ? rec.triage : {};
  const recWaves = isRec(rec.waves) ? rec.waves : {};

  return {
    op: "crm-summary",
    ok: true,
    productId: str(doc.productId),
    productName: str(doc.productName),
    motion: str(doc.motion, "product"),
    asOf: str(doc.asOf),
    simulated: bool(doc.simulated),
    paused: bool(doc.paused),
    armed: false,
    autoSend: false,
    liveSends: 0,
    sends: 0,
    contacts: {
      total: num(contacts.total),
      suppressed: num(contacts.suppressed),
      byRole: decodeNumRecord(contacts.byRole),
      byBasis: decodeNumRecord(contacts.byBasis),
      items: Array.isArray(contacts.items)
        ? contacts.items.filter(isRec).map((item) => ({
            id: str(item.id),
            name: str(item.name),
            company: str(item.company),
            role: str(item.role),
            basis: str(item.basis),
            suppressed: bool(item.suppressed),
            nextOn: optStr(item.nextOn),
          }))
        : [],
    },
    opportunities: {
      total: num(opportunities.total),
      open: num(opportunities.open),
      readyOpen: num(opportunities.readyOpen),
      achieved: num(opportunities.achieved),
      lost: num(opportunities.lost),
      items: Array.isArray(opportunities.items)
        ? opportunities.items.filter(isRec).map((item) => ({
            id: str(item.id),
            stage: str(item.stage),
            motion: str(item.motion),
            cents: num(item.cents),
            contactId: optStr(item.contactId),
            campaign: optStr(item.campaign),
            ready: bool(item.ready),
            updated: num(item.updated),
            suppressed: bool(item.suppressed),
            nextOn: optStr(item.nextOn),
            ...(typeof item.closed === "boolean" ? { closed: item.closed } : {}),
          }))
        : [],
    },
    pipeline: {
      motion: str(pipe.motion, "product"),
      goal: str(pipe.goal, "won"),
      total: num(pipe.total),
      open: num(pipe.open),
      readyOpen: num(pipe.readyOpen),
      closed: num(pipe.closed),
      achieved: num(pipe.achieved),
      lost: num(pipe.lost),
      incompleteHistory: num(pipe.incompleteHistory),
      closedWonCents: optNum(pipe.closedWonCents),
      committedCents: optNum(pipe.committedCents),
    },
    agenda: {
      total: num(ag.total),
      restricted: num(ag.restricted),
      optOutRequests: num(ag.optOutRequests),
      groups: decodeNumRecord(ag.groups),
      blockers: strList(ag.blockers),
      items: Array.isArray(ag.items)
        ? ag.items.filter(isRec).map((item) => ({
            contactId: optStr(item.contactId),
            opportunityId: optStr(item.opportunityId),
            reason: str(item.reason),
            group: str(item.group),
            summary: str(item.summary),
            blocked: bool(item.blocked),
            priority: num(item.priority),
            channel: optStr(item.channel),
            dueAt: optNum(item.dueAt),
            nextOn: optStr(item.nextOn),
          }))
        : [],
    },
    outcomes: {
      delivered: num(outc.delivered),
      responders: num(outc.responders),
      positiveResponders: num(outc.positiveResponders),
      humanReplies: num(outc.humanReplies),
      acquisitions: num(outc.acquisitions),
      salesCents: num(outc.salesCents),
      refundCents: num(outc.refundCents),
      revenueCents: num(outc.revenueCents),
      committedCents: num(outc.committedCents),
      fundedCents: num(outc.fundedCents),
    },
    prospecting: {
      enabled: bool(prosp.enabled),
      wavesCompatible: bool(prosp.wavesCompatible, true),
      segments: num(prosp.segments),
      companies: num(prosp.companies),
      buyers: num(prosp.buyers),
      signals: num(prosp.signals),
      openFollowups: num(prosp.openFollowups),
      totalFollowups: num(prosp.totalFollowups),
      note: str(prosp.note),
    },
    suppressions: {
      workspaceTotal: num(supp.workspaceTotal),
      productOptOuts: num(supp.productOptOuts),
    },
    reconciled: {
      approvalQueue: {
        total: num(recAppr.total),
        pending: num(recAppr.pending),
        approved: num(recAppr.approved),
        skipped: num(recAppr.skipped),
      },
      triage: {
        total: num(recTri.total),
        needsReply: num(recTri.needsReply),
        actionable: num(recTri.actionable),
        resolved: num(recTri.resolved),
        closedStop: num(recTri.closedStop),
      },
      waves: {
        total: num(recWaves.total),
        active: num(recWaves.active),
        pausedReplied: num(recWaves.pausedReplied),
        fencedStopped: num(recWaves.fencedStopped),
        fencedBounced: num(recWaves.fencedBounced),
      },
    },
  };
}

export function decodeLiveActivityListResponse(raw: unknown): LiveActivityListResponse {
  const doc = isRec(raw) ? raw : {};
  const items = decodeLiveActivityList(doc.items);
  return {
    ok: true,
    simulated: bool(doc.simulated),
    armed: false,
    autoSend: false,
    liveSends: 0,
    sends: 0,
    zeroSecretsVerified: true,
    projectId: optStr(doc.projectId),
    summary: decodeActivitySummary(doc.summary, items),
    items,
  };
}

export function decodeLiveActivityMutationResponse(raw: unknown): LiveActivityMutationResponse {
  const doc = isRec(raw) ? raw : {};
  const items = decodeLiveActivityList(doc.items);
  const op = doc.op === "upsert-batch" ? "upsert-batch" : doc.op === "remove" ? "remove" : "upsert";
  return {
    ok: true,
    op,
    simulated: bool(doc.simulated),
    armed: false,
    autoSend: false,
    liveSends: 0,
    sends: 0,
    zeroSecretsVerified: true,
    projectId: optStr(doc.projectId),
    item: decodeLiveActivityItem(doc.item),
    ...(typeof doc.removedId === "string" ? { removedId: doc.removedId } : {}),
    ...(typeof doc.createdCount === "number" ? { createdCount: doc.createdCount } : {}),
    ...(typeof doc.updatedCount === "number" ? { updatedCount: doc.updatedCount } : {}),
    ...(typeof doc.dedupedCount === "number" ? { dedupedCount: doc.dedupedCount } : {}),
    summary: decodeActivitySummary(doc.summary, items),
    items,
  };
}

function decodeBase64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const clean = value.trim();
  if (!/^[A-Za-z0-9_-]{43,44}$/u.test(clean)) {
    throw new Error("secretKey must be a valid 32-byte base64url key");
  }
  const rem = clean.length % 4;
  const padded = clean.replaceAll("-", "+").replaceAll("_", "/") + (rem === 0 ? "" : "=".repeat(4 - rem));
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  if (bytes.byteLength !== 32) {
    throw new Error("secretKey must decode to exactly 32 bytes");
  }
  return bytes;
}

function encodeBytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

export async function deriveCloudSyncAuthToken(projectId: string, secretKey: string): Promise<string> {
  const cleanId = projectId.trim();
  if (!cleanId || /^nubs[-_.]?personal$/iu.test(cleanId)) {
    throw new Error("nubs-personal is permanently excluded from encrypted cloud sync");
  }
  const keyBytes = decodeBase64UrlToBytes(secretKey);
  const encoder = new TextEncoder();
  const baseKey = await crypto.subtle.importKey("raw", keyBytes, "HKDF", false, ["deriveBits"]);
  const derived = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: encoder.encode(`autogtm-cf-e2e/v1:${cleanId}`),
      info: encoder.encode("auth-token"),
    },
    baseKey,
    256,
  );
  return encodeBytesToBase64Url(new Uint8Array(derived));
}

function decodeCloudSyncSummary(raw: unknown): CloudSyncSummary {
  const doc = isRec(raw) ? raw : {};
  return {
    projectsTotal: num(doc.projectsTotal),
    projectName: str(doc.projectName),
    signalsCount: num(doc.signalsCount),
    enrichmentsCount: num(doc.enrichmentsCount),
    wavesCount: num(doc.wavesCount),
    warmTouchesCount: num(doc.warmTouchesCount),
    contentQueueCount: num(doc.contentQueueCount),
    accountRosterCount: num(doc.accountRosterCount),
    suppressionsCount: num(doc.suppressionsCount),
  };
}

export function decodeCloudSyncEnvelope(raw: unknown): CloudSyncEnvelope {
  const doc = isRec(raw) ? raw : {};
  return {
    format: "autogtm-cf-e2e/v1",
    projectId: str(doc.projectId),
    schemaVersion: "autogtm-shared-state/v2",
    version: num(doc.version, 1),
    iv: str(doc.iv),
    ciphertext: str(doc.ciphertext),
    tag: str(doc.tag),
    sealedAt: num(doc.sealedAt),
    envelopeSha256: str(doc.envelopeSha256),
  };
}

export function decodeCloudSyncInitResponse(raw: unknown): CloudSyncInitResponse {
  const doc = isRec(raw) ? raw : {};
  return {
    op: "init",
    ok: true,
    format: "autogtm-cf-e2e/v1",
    projectId: str(doc.projectId),
    secretKey: str(doc.secretKey),
    authToken: str(doc.authToken),
    authTokenHash: str(doc.authTokenHash),
    armed: false,
    autoSend: false,
    liveSends: 0,
    sends: 0,
    zeroKnowledgeVerified: true,
    zeroSecretsVerified: true,
    nubsPersonalExcluded: true,
    warning: str(doc.warning),
  };
}

export function decodeCloudSyncSealResponse(raw: unknown): CloudSyncSealResponse {
  const doc = isRec(raw) ? raw : {};
  return {
    op: "seal",
    ok: true,
    format: "autogtm-cf-e2e/v1",
    projectId: str(doc.projectId),
    version: num(doc.version, 1),
    simulated: bool(doc.simulated),
    armed: false,
    autoSend: false,
    liveSends: 0,
    sends: 0,
    zeroKnowledgeVerified: true,
    zeroSecretsVerified: true,
    nubsPersonalExcluded: true,
    authToken: str(doc.authToken),
    authTokenHash: str(doc.authTokenHash),
    snapshotDigest: str(doc.snapshotDigest),
    plaintextBytes: num(doc.plaintextBytes),
    envelopeBytes: num(doc.envelopeBytes),
    envelope: decodeCloudSyncEnvelope(doc.envelope),
  };
}

export function decodeCloudSyncOpenResponse(raw: unknown): CloudSyncOpenResponse {
  const doc = isRec(raw) ? raw : {};
  const importRes = isRec(doc.importResult) ? doc.importResult : null;
  return {
    op: "open",
    ok: true,
    dryRun: bool(doc.dryRun),
    imported: bool(doc.imported),
    ...(typeof doc.importable === "boolean" ? { importable: doc.importable } : {}),
    format: "autogtm-cf-e2e/v1",
    projectId: str(doc.projectId),
    schemaVersion: "autogtm-shared-state/v2",
    version: num(doc.version, 1),
    sealedAt: num(doc.sealedAt),
    exportedAt: num(doc.exportedAt),
    simulated: bool(doc.simulated),
    envelopeSha256: str(doc.envelopeSha256),
    snapshotDigest: str(doc.snapshotDigest),
    authTokenHash: str(doc.authTokenHash),
    armed: false,
    autoSend: false,
    liveSends: 0,
    sends: 0,
    zeroKnowledgeVerified: true,
    zeroSecretsVerified: true,
    nubsPersonalExcluded: true,
    summary: decodeCloudSyncSummary(doc.summary),
    ...(importRes
      ? {
          importResult: {
            projectsTotal: num(importRes.projectsTotal),
            projectsCreated: num(importRes.projectsCreated),
            signalsImported: num(importRes.signalsImported),
            enrichmentsImported: num(importRes.enrichmentsImported),
            wavesImported: num(importRes.wavesImported),
            warmTouchesImported: num(importRes.warmTouchesImported),
            contentImported: num(importRes.contentImported),
            suppressionsImported: num(importRes.suppressionsImported),
          },
        }
      : {}),
  };
}

function decodeWatchState(value: unknown): OutboundWatchState {
  if (value === "burning" || value === "watch") return value;
  return "green";
}

function decodeScorecardStatus(value: unknown): OutboundScorecardStatus {
  if (value === "pause_recommended" || value === "watch") return value;
  return "healthy";
}

function decodeLetterGrade(value: unknown): "A" | "B" | "C" | "D" | "F" {
  if (value === "A" || value === "B" || value === "C" || value === "D") return value;
  return "F";
}

export function decodeOutboundScorecardResponse(raw: unknown): OutboundScorecardResponse {
  const doc = isRec(raw) ? raw : {};
  const listQ = isRec(doc.listQuality) ? doc.listQuality : {};
  const breakdown = isRec(listQ.breakdown) ? listQ.breakdown : {};
  const watch = isRec(doc.deliverabilityWatch) ? doc.deliverabilityWatch : {};
  const funnel = isRec(doc.funnel) ? doc.funnel : {};
  const copyLint = isRec(doc.copyLint) ? doc.copyLint : {};
  const gepa = isRec(doc.gepaLeader) ? doc.gepaLeader : null;

  return {
    op: "scorecard",
    ok: true,
    productId: str(doc.productId),
    productName: str(doc.productName),
    ...(typeof doc.simulated === "boolean" ? { simulated: doc.simulated } : {}),
    evaluatedAt: num(doc.evaluatedAt),
    status: decodeScorecardStatus(doc.status),
    watchStatus: decodeWatchState(doc.watchStatus),
    pauseReasons: strList(doc.pauseReasons),
    warnings: strList(doc.warnings),
    recommendedActions: strList(doc.recommendedActions),
    listQuality: {
      score: num(listQ.score),
      grade: decodeLetterGrade(listQ.grade),
      verifyGatePassed: bool(listQ.verifyGatePassed),
      verifyGateReasons: strList(listQ.verifyGateReasons),
      totalLeads: num(listQ.totalLeads),
      eligibleLeads: num(listQ.eligibleLeads),
      withValidBusinessEmail: num(listQ.withValidBusinessEmail),
      riskyRoleOrDisposableCount: num(listQ.riskyRoleOrDisposableCount),
      invalidSyntaxCount: num(listQ.invalidSyntaxCount),
      suppressedOrExcludedCount: num(listQ.suppressedOrExcludedCount),
      atlCount: num(listQ.atlCount),
      btlCount: num(listQ.btlCount),
      signalBackedCompanyPct: num(listQ.signalBackedCompanyPct),
      warmRouteCoveragePct: num(listQ.warmRouteCoveragePct),
      breakdown: {
        verificationScore: num(breakdown.verificationScore),
        authorityFitScore: num(breakdown.authorityFitScore),
        signalCoverageScore: num(breakdown.signalCoverageScore),
        waveHygieneScore: num(breakdown.waveHygieneScore),
      },
    },
    deliverabilityWatch: {
      watchStatus: decodeWatchState(watch.watchStatus),
      domainsTracked: num(watch.domainsTracked),
      regressedDomains: strList(watch.regressedDomains),
      mailboxes: Array.isArray(watch.mailboxes)
        ? watch.mailboxes.filter(isRec).map((mb) => ({
            id: str(mb.id),
            label: str(mb.label),
            handleOrEmail: str(mb.handleOrEmail),
            loginStatus: decodeRosterStatus(mb.loginStatus),
            dailyCap: num(mb.dailyCap),
            sentLast24h: num(mb.sentLast24h),
            utilizationPct: num(mb.utilizationPct),
            capExceeded: bool(mb.capExceeded),
            watchState: decodeWatchState(mb.watchState),
          }))
        : [],
    },
    funnel: {
      sent: num(funnel.sent),
      delivered: num(funnel.delivered),
      bounced: num(funnel.bounced),
      bounceRateBps: num(funnel.bounceRateBps),
      stopped: num(funnel.stopped),
      stopRateBps: num(funnel.stopRateBps),
      genuineOpens: num(funnel.genuineOpens),
      genuineClicks: num(funnel.genuineClicks),
      filteredBotClicks: num(funnel.filteredBotClicks),
      humanReplies: num(funnel.humanReplies),
      positiveReplies: num(funnel.positiveReplies),
      oooReplies: num(funnel.oooReplies),
      meetings: num(funnel.meetings),
      fencedDomains: strList(funnel.fencedDomains),
      pausedRepliedDomains: strList(funnel.pausedRepliedDomains),
    },
    copyLint: {
      auditedDrafts: num(copyLint.auditedDrafts),
      avgScore: optNum(copyLint.avgScore),
      passingCount: num(copyLint.passingCount),
      failingCount: num(copyLint.failingCount),
    },
    gepaLeader: gepa
      ? {
          variant: str(gepa.variant),
          copyStyle: gepa.copyStyle === "reply_method_4step" ? "reply_method_4step" : "segment_3line",
          sampleSize: num(gepa.sampleSize),
          clickRateBps: optNum(gepa.clickRateBps),
          replyRateBps: optNum(gepa.replyRateBps),
          meetingRateBps: optNum(gepa.meetingRateBps),
        }
      : null,
    armed: false,
    autoSend: false,
    liveSends: 0,
    sends: 0,
  };
}
