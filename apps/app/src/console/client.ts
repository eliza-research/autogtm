import { Schema as S } from "effect";
import {
  type AccountSummary,
  type AssetGate,
  type AudienceSummary,
  type ConnectionsReport,
  type ConsoleBootstrap,
  type ConsoleClient,
  type ConsoleMode,
  type ConsoleMutationResponse,
  type CreativeAsset,
  type DraftAction,
  type DraftPacket,
  type LockdownState,
  type MetaTriageMutationResponse,
  type PlanTask,
  type PortfolioRow,
  type PortfolioSummary,
  type ProductDetail,
  type ProductOptOut,
  type ProviderCheck,
  type ProviderConnection,
  type ProviderSetting,
  type SuppressionEntry,
  prospectingView,
  prospectSocialItem,
  prospectSocialQueue,
} from "./types.ts";
import {
  decodeAccountRosterEntry,
  decodeAccountRosterResponse,
  decodeCloudSyncInitResponse,
  decodeCloudSyncOpenResponse,
  decodeCloudSyncSealResponse,
  decodeCrmSummaryResponse,
  decodeDomainCheckResponse,
  decodeDomainsAuditResponse,
  decodeGojiberrySnapshot,
  decodeHqPlaybooksSnapshot,
  decodeInboxTriageListResponse,
  decodeInboxTriageMutationResponse,
  decodeLiveActivityListResponse,
  decodeLiveActivityMutationResponse,
  decodeSyncedMeetingsResponse,
} from "./gojiberry-client.ts";
import { decodeMetaCuaSnapshot, decodeMetaHandoffResponse } from "./meta-client.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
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

function decodeMode(raw: unknown): ConsoleMode {
  const doc = isRecord(raw) ? raw : {};
  if (typeof doc.simulated !== "boolean") throw new Error("Missing ledger mode.");
  return {
    simulated: doc.simulated,
    principal: str(doc.principal),
    time: num(doc.time),
  };
}

function decodeLockdown(raw: unknown): LockdownState | null {
  if (!isRecord(raw)) return null;
  return {
    locked: bool(raw.locked),
    reviewer: str(raw.reviewer),
    at: num(raw.at),
    reasonDigest: str(raw.reasonDigest),
  };
}

function decodePortfolioRow(raw: unknown): PortfolioRow | null {
  if (!isRecord(raw)) return null;
  const nextRaw = isRecord(raw.next) ? raw.next : null;
  const tasksRaw = isRecord(raw.tasks) ? raw.tasks : {};
  const pipelineRaw = isRecord(raw.pipeline) ? raw.pipeline : {};
  const outreachRaw = isRecord(raw.outreach) ? raw.outreach : {};
  const financeRaw = isRecord(raw.finance) ? raw.finance : {};
  return {
    product: str(raw.product),
    motion: str(raw.motion),
    paused: bool(raw.paused),
    locked: bool(raw.locked),
    priority: num(raw.priority),
    pending: num(raw.pending),
    safety: num(raw.safety),
    receipts: num(raw.receipts),
    next: nextRaw ? { group: str(nextRaw.group), summary: str(nextRaw.summary), reason: str(nextRaw.reason) } : null,
    tasks: { ready: num(tasksRaw.ready), total: num(tasksRaw.total) },
    pipeline: {
      open: num(pipelineRaw.open),
      achieved: num(pipelineRaw.achieved),
      lost: num(pipelineRaw.lost),
      incompleteHistory: num(pipelineRaw.incompleteHistory),
    },
    outreach: {
      delivered: num(outreachRaw.delivered),
      replies: num(outreachRaw.replies),
      measuredResponseBps: optNum(outreachRaw.measuredResponseBps),
      positive: num(outreachRaw.positive),
      ambiguousReplies: num(outreachRaw.ambiguousReplies),
    },
    finance: {
      measuredSpendCents: optNum(financeRaw.measuredSpendCents),
      unmeasuredPlacements: num(financeRaw.unmeasuredPlacements),
      budgetExposureCents: num(financeRaw.budgetExposureCents),
      revenueCents: num(financeRaw.revenueCents),
      committedCents: num(financeRaw.committedCents),
      fundedCents: num(financeRaw.fundedCents),
    },
  };
}

function decodePortfolio(raw: unknown): PortfolioSummary {
  const doc = isRecord(raw) ? raw : {};
  const counts = isRecord(doc.counts) ? doc.counts : {};
  const rows = Array.isArray(doc.rows)
    ? doc.rows.map(decodePortfolioRow).filter((row): row is PortfolioRow => row !== null)
    : [];
  return {
    asOf: str(doc.asOf),
    simulated: bool(doc.simulated),
    selection: str(doc.selection, "all"),
    counts: {
      products: num(counts.products, rows.length),
      paused: num(counts.paused),
      safety: num(counts.safety),
      receipts: num(counts.receipts),
    },
    rows,
  };
}

function decodeSettingState(value: unknown): ProviderSetting["state"] {
  if (value === "configured" || value === "check-setting") return value;
  return "missing";
}

function decodeConnections(raw: unknown): ConnectionsReport {
  const doc = isRecord(raw) ? raw : {};
  const providers: ProviderConnection[] = [];
  if (Array.isArray(doc.providers)) {
    for (const item of doc.providers) {
      if (!isRecord(item)) continue;
      const checks: ProviderCheck[] = [];
      if (Array.isArray(item.checks)) {
        for (const check of item.checks) {
          if (!isRecord(check)) continue;
          const settings: ProviderSetting[] = [];
          if (Array.isArray(check.settings)) {
            for (const setting of check.settings) {
              if (!isRecord(setting)) continue;
              settings.push({ key: str(setting.key), state: decodeSettingState(setting.state) });
            }
          }
          checks.push({
            use: str(check.use),
            state: decodeSettingState(check.state),
            settings,
            review: str(check.review),
          });
        }
      }
      providers.push({ provider: str(item.provider), checks });
    }
  }
  return {
    scope: str(doc.scope, "local-settings-only"),
    providerReads: num(doc.providerReads),
    workspaceOpened: bool(doc.workspaceOpened),
    authorizesRelease: bool(doc.authorizesRelease),
    limits: str(doc.limits),
    providers,
  };
}

function decodeSuppressions(raw: unknown): SuppressionEntry[] {
  if (!Array.isArray(raw)) return [];
  const list: SuppressionEntry[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    list.push({
      key: str(item.key),
      at: num(item.at),
      reason: str(item.reason),
      personalOnly: bool(item.personalOnly),
    });
  }
  return list;
}

function decodePhase(value: unknown): DraftAction["phase"] {
  switch (value) {
    case "Draft":
    case "Approved":
    case "Reserved":
    case "Uncertain":
    case "Confirmed":
    case "Cancelled":
      return value;
    default:
      return "Draft";
  }
}

function decodePacket(raw: unknown): DraftPacket {
  const doc = isRecord(raw) ? raw : {};
  return {
    id: str(doc.id),
    accountId: str(doc.accountId),
    channel: str(doc.channel),
    kind: str(doc.kind),
    body: str(doc.body),
    subject: optStr(doc.subject),
    target: str(doc.target),
    contactId: optStr(doc.contactId),
    source: str(doc.source),
    campaign: str(doc.campaign),
    rights: optStr(doc.rights),
    review: optStr(doc.review),
    asset: optStr(doc.asset),
    assetHash: optStr(doc.assetHash),
    videoUrl: optStr(doc.videoUrl),
    imageUrl: optStr(doc.imageUrl),
    privacy: optStr(doc.privacy),
    madeForKids: optBool(doc.madeForKids),
    synthetic: optBool(doc.synthetic),
    original: optBool(doc.original),
    provider: bool(doc.provider),
    sender: str(doc.sender),
    dueAt: optNum(doc.dueAt),
    amountCents: optNum(doc.amountCents),
  };
}

function decodeDrafts(raw: unknown): DraftAction[] {
  if (!Array.isArray(raw)) return [];
  const drafts: DraftAction[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const execRaw = isRecord(item.execution) ? item.execution : null;
    drafts.push({
      id: str(item.id),
      fingerprint: str(item.fingerprint),
      phase: decodePhase(item.phase),
      attempts: num(item.attempts),
      created: num(item.created),
      reviewedBy: optStr(item.reviewedBy),
      verifiedAt: optNum(item.verifiedAt),
      result: optStr(item.result),
      receipt: optStr(item.receipt),
      erased: bool(item.erased),
      packet: decodePacket(item.packet),
      execution: execRaw ? { method: str(execRaw.method), proof: str(execRaw.proof) } : null,
      channelRule: optStr(item.channelRule),
    });
  }
  return drafts;
}

function decodeGateStage(value: unknown): AssetGate["stage"] {
  if (value === "VideoScript" || value === "VideoVoiceRender") return value;
  return "VideoQa";
}

function decodeAssets(raw: unknown): CreativeAsset[] {
  if (!Array.isArray(raw)) return [];
  const assets: CreativeAsset[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const gates: AssetGate[] = [];
    if (Array.isArray(item.gates)) {
      for (const gate of item.gates) {
        if (!isRecord(gate)) continue;
        gates.push({
          stage: decodeGateStage(gate.stage),
          label: str(gate.label),
          passed: bool(gate.passed),
          at: optNum(gate.at),
          evidence: optStr(gate.evidence),
        });
      }
    }
    assets.push({
      id: str(item.id),
      productId: str(item.productId),
      digest: str(item.digest),
      format: str(item.format),
      description: str(item.description),
      created: num(item.created),
      stage: str(item.stage),
      safetyLintPass: bool(item.safetyLintPass),
      qaApproved: bool(item.qaApproved),
      qaApprovedAt: optNum(item.qaApprovedAt),
      showsPerson: optBool(item.showsPerson),
      release: optStr(item.release),
      lintEvidence: optStr(item.lintEvidence),
      qaEvidence: optStr(item.qaEvidence),
      evidence: optStr(item.evidence),
      updated: num(item.updated),
      streamAvailable: bool(item.streamAvailable),
      fileBytes: optNum(item.fileBytes),
      streamUrl: str(item.streamUrl),
      gates,
      linkedDraftIds: strList(item.linkedDraftIds),
      studio: optStr(item.studio),
      aspect: optStr(item.aspect),
      firstReplyText: optStr(item.firstReplyText),
      soundOffCaptionedPath: optStr(item.soundOffCaptionedPath),
      srtPath: optStr(item.srtPath),
      posterPath: optStr(item.posterPath),
    });
  }
  return assets;
}

function decodeTasks(raw: unknown): PlanTask[] {
  if (!Array.isArray(raw)) return [];
  const list: PlanTask[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    list.push({
      id: str(item.id),
      audienceId: optStr(item.audienceId),
      campaign: optStr(item.campaign),
      role: str(item.role),
      title: str(item.title),
      channel: optStr(item.channel),
      dependsOn: strList(item.dependsOn),
      status: str(item.status),
      agent: optStr(item.agent),
      deliverables: strList(item.deliverables),
      metrics: strList(item.metrics),
    });
  }
  return list;
}

function decodeAudiences(raw: unknown): AudienceSummary[] {
  if (!Array.isArray(raw)) return [];
  const list: AudienceSummary[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    list.push({
      id: str(item.id),
      audience: str(item.audience),
      campaign: str(item.campaign),
      hypothesis: str(item.hypothesis),
      channels: strList(item.channels),
      successMetric: str(item.successMetric),
      goal: str(item.goal),
      successes: num(item.successes),
      delivered: num(item.delivered),
      replies: num(item.replies),
      positive: num(item.positive),
      bounced: num(item.bounced),
      ambiguousReplies: num(item.ambiguousReplies),
    });
  }
  return list;
}

function decodeAccounts(raw: unknown): AccountSummary[] {
  if (!Array.isArray(raw)) return [];
  const list: AccountSummary[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    list.push({
      id: str(item.id),
      channel: str(item.channel),
      sender: str(item.sender),
      status: str(item.status),
      dailyCap: num(item.dailyCap),
      warmupDay: num(item.warmupDay),
      risk: num(item.risk),
      linkFree: bool(item.linkFree),
      suspended: bool(item.suspended),
      takeover: bool(item.takeover),
      providerId: optStr(item.providerId),
    });
  }
  return list;
}

function decodeOptOuts(raw: unknown): ProductOptOut[] {
  if (!Array.isArray(raw)) return [];
  const list: ProductOptOut[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    list.push({ actionId: str(item.actionId), at: num(item.at) });
  }
  return list;
}

function decodeChannelRules(raw: unknown): Record<string, string> {
  if (!isRecord(raw)) return {};
  const map: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") map[key] = value;
  }
  return map;
}

function decodeProductDetail(raw: unknown): ProductDetail {
  const doc = isRecord(raw) ? raw : {};
  const limitsDoc = isRecord(doc.limits) ? doc.limits : {};
  const totalsDoc = isRecord(doc.totals) ? doc.totals : {};
  return {
    productId: str(doc.productId),
    name: str(doc.name),
    url: str(doc.url),
    description: str(doc.description),
    audience: str(doc.audience),
    motion: str(doc.motion),
    goals: strList(doc.goals),
    markets: strList(doc.markets),
    channels: strList(doc.channels),
    exclusions: strList(doc.exclusions),
    paused: bool(doc.paused),
    armed: bool(doc.armed),
    limits: {
      turns: num(limitsDoc.turns),
      sends: num(limitsDoc.sends),
      perTask: num(limitsDoc.perTask),
      daily: num(limitsDoc.daily),
      monthly: num(limitsDoc.monthly),
      armed: bool(limitsDoc.armed),
    },
    lockdown: decodeLockdown(doc.lockdown),
    mode: decodeMode(doc.mode),
    asOf: str(doc.asOf),
    totals: {
      sent: num(totalsDoc.sent),
      delivered: num(totalsDoc.delivered),
      replies: num(totalsDoc.replies),
      positive: num(totalsDoc.positive),
      stopped: num(totalsDoc.stopped),
      revenueCents: num(totalsDoc.revenueCents),
      committedCents: num(totalsDoc.committedCents),
      fundedCents: num(totalsDoc.fundedCents),
      acquisitions: num(totalsDoc.acquisitions),
    },
    audiences: decodeAudiences(doc.audiences),
    tasks: decodeTasks(doc.tasks),
    drafts: decodeDrafts(doc.drafts),
    assets: decodeAssets(doc.assets),
    accounts: decodeAccounts(doc.accounts),
    alerts: strList(doc.alerts),
    optOuts: decodeOptOuts(doc.optOuts),
    suppressions: decodeSuppressions(doc.suppressions),
    channelRules: decodeChannelRules(doc.channelRules),
    metaCua: decodeMetaCuaSnapshot(doc.metaCua),
    gojiberry: decodeGojiberrySnapshot(doc.gojiberry),
  };
}

function decodeBootstrap(raw: unknown): ConsoleBootstrap {
  const doc = isRecord(raw) ? raw : {};
  return {
    enabled: true,
    dbPath: str(doc.dbPath),
    mediaDir: optStr(doc.mediaDir),
    mode: decodeMode(doc.mode),
    lockdown: decodeLockdown(doc.lockdown),
    portfolio: decodePortfolio(doc.portfolio),
    connections: decodeConnections(doc.connections),
    suppressions: decodeSuppressions(doc.suppressions),
    defaultProductId: optStr(doc.defaultProductId),
  };
}

function decodeMutation(raw: unknown): ConsoleMutationResponse {
  const doc = isRecord(raw) ? raw : {};
  return {
    ok: true,
    action: str(doc.action),
    productId: str(doc.productId),
    detail: decodeProductDetail(doc.detail),
    portfolio: decodePortfolio(doc.portfolio),
    lockdown: decodeLockdown(doc.lockdown),
  };
}

function decodeMetaTriageMutation(raw: unknown): MetaTriageMutationResponse {
  const doc = isRecord(raw) ? raw : {};
  const base = decodeMutation(raw);
  return {
    ...base,
    triageId: str(doc.triageId),
    autoSend: false,
    suppressed: typeof doc.suppressed === "boolean" ? doc.suppressed : undefined,
    createdActionId: optStr(doc.createdActionId),
  };
}

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, init);
  const raw: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = isRecord(raw) && typeof raw.error === "string"
      ? raw.error
      : `Request failed (${response.status})`;
    throw new Error(message);
  }
  return raw;
}

// spec/engine/index.md, "Story: Run a local prospecting pipeline"
function projection<T extends { productId: string }>(schema: S.Decoder<T>, productId: string, raw: unknown) {
  const decoded = S.decodeUnknownOption(schema)(raw);
  if (decoded._tag !== "Some" || decoded.value.productId !== productId) {
    throw new Error("Unexpected prospecting response. Check the selected project and refresh.");
  }
  return decoded.value;
}

export function createHttpConsoleClient(baseUrl = ""): ConsoleClient {
  const product = (productId: string) => `/api/console/products/${encodeURIComponent(productId)}`;
  const post = (path: string, body: Record<string, unknown>) =>
    fetchJson(baseUrl + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  return {
    async loadBootstrap() {
      return decodeBootstrap(await fetchJson(`${baseUrl}/api/console/bootstrap`));
    },
    async loadProduct(productId) {
      const detail = decodeProductDetail(await fetchJson(baseUrl + product(productId)));
      if (detail.productId !== productId) throw new Error("The ledger returned a different project.");
      return detail;
    },
    async loadProspecting(productId) {
      return projection(prospectingView, productId, await fetchJson(baseUrl + product(productId) + "/prospecting"));
    },
    async updateProspecting(productId, input) {
      return projection(prospectingView, productId, await post(product(productId) + "/prospecting", input));
    },
    async loadProspectSocial(productId) {
      return projection(prospectSocialQueue, productId, await fetchJson(baseUrl + product(productId) + "/prospect-social"));
    },
    async updateProspectSocial(productId, input) {
      const result = await post(product(productId) + "/prospect-social", input);
      return projection(S.Struct({ productId: S.String, item: prospectSocialItem }), productId, result).item;
    },
    async loadConnections() {
      const raw = await fetchJson(`${baseUrl}/api/console/connections`);
      const doc = isRecord(raw) ? raw : {};
      return {
        connections: decodeConnections(doc.connections),
        suppressions: decodeSuppressions(doc.suppressions),
      };
    },
    async approveDraft(productId, actionId, fingerprint, reviewer) {
      const path = `/api/console/products/${encodeURIComponent(productId)}/drafts/${encodeURIComponent(actionId)}/approve`;
      return decodeMutation(await post(path, { fingerprint, reviewer }));
    },
    async rejectDraft(productId, actionId, fingerprint, reviewer, reason) {
      const path = `/api/console/products/${encodeURIComponent(productId)}/drafts/${encodeURIComponent(actionId)}/reject`;
      return decodeMutation(await post(path, { fingerprint, reviewer, reason }));
    },
    async pauseProduct(productId, reason) {
      const path = `/api/console/products/${encodeURIComponent(productId)}/pause`;
      return decodeMutation(await post(path, { reason }));
    },
    async resumeProduct(productId, reason) {
      const path = `/api/console/products/${encodeURIComponent(productId)}/resume`;
      return decodeMutation(await post(path, { reason }));
    },
    async lockdownWorkspace(reason, reviewer, productId) {
      return decodeMutation(await post("/api/console/lockdown", { reason, reviewer, productId }));
    },
    async unlockWorkspace(reason, reviewer, productId) {
      return decodeMutation(await post("/api/console/unlock", { reason, reviewer, productId }));
    },
    async approveMetaTriage(productId, triageId, input) {
      const path = `/api/console/products/${encodeURIComponent(productId)}/meta/triage/${encodeURIComponent(triageId)}/approve`;
      return decodeMetaTriageMutation(await post(path, { ...input }));
    },
    async dismissMetaTriage(productId, triageId, input) {
      const path = `/api/console/products/${encodeURIComponent(productId)}/meta/triage/${encodeURIComponent(triageId)}/dismiss`;
      return decodeMetaTriageMutation(await post(path, { ...input }));
    },
    async generateMetaHandoffLink(productId, input) {
      const path = `/api/console/products/${encodeURIComponent(productId)}/meta/handoff-link`;
      return decodeMetaHandoffResponse(await post(path, { ...input }));
    },
    async approveGojiberryItem(productId, kind, itemId, fingerprint, reviewer) {
      const path = `/api/console/products/${encodeURIComponent(productId)}/gojiberry/approval/${encodeURIComponent(kind)}/${encodeURIComponent(itemId)}/approve`;
      return decodeMutation(await post(path, { fingerprint, reviewer }));
    },
    async skipGojiberryItem(productId, kind, itemId, fingerprint, reviewer, reason) {
      const path = `/api/console/products/${encodeURIComponent(productId)}/gojiberry/approval/${encodeURIComponent(kind)}/${encodeURIComponent(itemId)}/skip`;
      return decodeMutation(await post(path, { fingerprint, reviewer, ...(reason ? { reason } : {}) }));
    },
    async loadAccounts(projectId) {
      const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
      return decodeAccountRosterResponse(await fetchJson(`${baseUrl}/api/console/accounts${query}`));
    },
    async upsertAccount(input) {
      const raw = await post("/api/console/accounts", { op: "upsert", ...input });
      const base = decodeAccountRosterResponse(raw);
      const doc = isRecord(raw) ? raw : {};
      const entry = decodeAccountRosterEntry(doc.entry);
      if (!entry || entry.projectId !== input.projectId || base.projectId !== input.projectId ||
          !base.accounts.some((account) => account.projectId === input.projectId && account.id === entry.id)) {
        throw new Error("The ledger did not confirm this account for the selected project.");
      }
      return { ...base, entry };
    },
    async loadDomains(options) {
      const query = options?.refresh ? "?refresh=1" : "";
      return decodeDomainsAuditResponse(await fetchJson(`${baseUrl}/api/console/domains${query}`));
    },
    async checkDomain(domain) {
      return decodeDomainCheckResponse(await post("/api/console/domains/check", { domain }));
    },
    async loadMeetings() {
      return decodeSyncedMeetingsResponse(await fetchJson(`${baseUrl}/api/console/meetings`));
    },
    async loadCrmSummary(productId) {
      return decodeCrmSummaryResponse(await fetchJson(`${baseUrl}${product(productId)}/crm`));
    },
    async loadTriage(options) {
      const params = new URLSearchParams();
      if (options?.projectId) params.set("projectId", options.projectId);
      if (options?.platform) params.set("platform", options.platform);
      if (options?.status) params.set("status", options.status);
      if (options?.priority) params.set("priority", options.priority);
      if (options?.query) params.set("q", options.query);
      const qs = params.toString();
      return decodeInboxTriageListResponse(await fetchJson(`${baseUrl}/api/console/triage${qs ? `?${qs}` : ""}`));
    },
    async mutateTriage(input) {
      return decodeInboxTriageMutationResponse(await post("/api/console/triage", { ...input }));
    },
    async loadActivity(options) {
      const params = new URLSearchParams();
      if (options?.projectId) params.set("projectId", options.projectId);
      if (options?.channel) params.set("channel", options.channel);
      if (options?.accountType) params.set("accountType", options.accountType);
      if (options?.direction) params.set("direction", options.direction);
      if (options?.status) params.set("status", options.status);
      if (options?.query) params.set("q", options.query);
      const qs = params.toString();
      return decodeLiveActivityListResponse(await fetchJson(`${baseUrl}/api/console/activity${qs ? `?${qs}` : ""}`));
    },
    async mutateActivity(input) {
      return decodeLiveActivityMutationResponse(await post("/api/console/activity", { ...input }));
    },
    async loadPlaybooks() {
      return decodeHqPlaybooksSnapshot(await fetchJson(`${baseUrl}/api/console/playbooks`));
    },
    async exportSharedState() {
      const raw = await fetchJson(`${baseUrl}/api/console/gojiberry/export`);
      return isRecord(raw) ? raw : {};
    },
    async importSharedState(snapshot) {
      const raw = await post("/api/console/gojiberry/import", { snapshot });
      const doc = isRecord(raw) ? raw : {};
      return {
        ok: true,
        armed: false,
        autoSend: false,
        liveSends: 0,
        projectsTotal: num(doc.projectsTotal),
        projectsCreated: num(doc.projectsCreated),
        signalsImported: num(doc.signalsImported),
        portfolio: decodePortfolio(doc.portfolio),
      };
    },
    async initCloudSync(input) {
      const payload: Record<string, unknown> = input?.projectId ? { projectId: input.projectId } : {};
      return decodeCloudSyncInitResponse(await post("/api/console/cloud-sync/init", payload));
    },
    async sealCloudSync(input) {
      const payload: Record<string, unknown> = {
        projectId: input.projectId,
        secretKey: input.secretKey,
        ...(input.version !== undefined ? { version: input.version } : {}),
      };
      return decodeCloudSyncSealResponse(await post("/api/console/cloud-sync/seal", payload));
    },
    async openCloudSync(input) {
      const payload: Record<string, unknown> = {
        secretKey: input.secretKey,
        envelope: input.envelope,
        ...(input.dryRun !== undefined ? { dryRun: input.dryRun } : {}),
        ...(input.expectedProjectId ? { expectedProjectId: input.expectedProjectId } : {}),
      };
      return decodeCloudSyncOpenResponse(await post("/api/console/cloud-sync/open", payload));
    },
  };
}
