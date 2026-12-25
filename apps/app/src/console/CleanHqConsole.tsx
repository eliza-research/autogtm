import { useState } from "react";
import {
  type AccountRosterEntry,
  type CloudSyncInitResponse,
  type CloudSyncOpenResponse,
  type CloudSyncSealResponse,
  type ConsoleBootstrap,
  type ConsoleClient,
  type CreativeAsset,
  type CrmSummaryResponse,
  type DomainAuditItem,
  type GojiberryApprovalItem,
  type GojiberrySnapshot,
  type HqPlaybooksSnapshot,
  type InboxTriageItem,
  type LiveActivityItem,
  type LiveActivitySummary,
  type ProductDetail,
  type SyncedFounderMeeting,
  type TriageStatus,
  type UpsertAccountRosterInput,
} from "./types.ts";
import { HqAccountsView } from "./HqAccountsView.tsx";
import { HqAgentSyncView } from "./HqAgentSyncView.tsx";
import { HqBoardView } from "./HqBoardView.tsx";
import { HqCampaignsView } from "./HqCampaignsView.tsx";
import { HqInboxView } from "./HqInboxView.tsx";
import { HqNavRail } from "./HqNavRail.tsx";
import { HqPeopleView, type PeopleViewMode } from "./HqPeopleView.tsx";
import { HqTodayView } from "./HqTodayView.tsx";
import { HqTriageView } from "./HqTriageView.tsx";
import { buildBoardCards } from "./board-helpers.ts";
import {
  type ChannelKey,
  type HqThemeSetting,
  type NavSelection,
  applyThemePreference,
  buildInboxMessages,
  buildPipelineRows,
  nextTwoStateTheme,
  normalizeChannelKey,
  readInitialTheme,
  resolvePlaybooksForMode,
  resolveRenderedTheme,
  sortProductIds,
} from "./hq-helpers.ts";

function resolveReferenceTime(modeTime: number, detailAsOf: string, portfolioAsOf: string): number {
  const detailMs = Date.parse(detailAsOf);
  const portfolioMs = Date.parse(portfolioAsOf);
  return Math.max(
    Number.isFinite(modeTime) ? modeTime : 0,
    Number.isFinite(detailMs) ? detailMs : 0,
    Number.isFinite(portfolioMs) ? portfolioMs : 0,
  );
}

export type HqProduct = ProductDetail & { gojiberry: GojiberrySnapshot };

export interface CleanHqConsoleProps {
  bootstrap: ConsoleBootstrap;
  detail: HqProduct;
  playbooks: HqPlaybooksSnapshot | null;
  busyKey: string | null;
  notice: { tone: "ok" | "error"; text: string } | null;
  client: ConsoleClient;
  onSelectProduct: (productId: string) => void;
  onRefresh: () => Promise<boolean>;
  onApproveGojiberryItem: (item: GojiberryApprovalItem) => void;
  onSkipGojiberryItem: (item: GojiberryApprovalItem) => void;
  onUpdateAccounts: (accounts: AccountRosterEntry[]) => void;
  onUpdateTriageItems?: (items: InboxTriageItem[], projectId: string) => void;
  onUpdateLiveActivity?: (items: LiveActivityItem[], projectId: string) => void;
  onDismissNotice: () => void;
  onSetNotice: (notice: { tone: "ok" | "error"; text: string } | null) => void;
  onSetBusyKey: (value: string | null) => void;
  onOpenClassic: () => void;
}

function computeChannelCounts(
  messages: ReturnType<typeof buildInboxMessages>,
  liveActivity: readonly LiveActivityItem[],
  simulated: boolean,
): Record<ChannelKey, number> {
  const activeItems = messages.filter((m) => m.bucket === "review" || m.bucket === "staged");
  const countLive = (key: Exclude<ChannelKey, "all">) =>
    simulated ? 0 : liveActivity.filter((item) => normalizeChannelKey(item.channel) === key).length;
  return {
    all: activeItems.length + (simulated ? 0 : liveActivity.length),
    email: activeItems.filter((m) => m.channelKey === "email").length + countLive("email"),
    x: activeItems.filter((m) => m.channelKey === "x").length + countLive("x"),
    linkedin: activeItems.filter((m) => m.channelKey === "linkedin").length + countLive("linkedin"),
    messaging: activeItems.filter((m) => m.channelKey === "messaging").length + countLive("messaging"),
    social: activeItems.filter((m) => m.channelKey === "social").length + countLive("social"),
    reddit: activeItems.filter((m) => m.channelKey === "reddit").length + countLive("reddit"),
    luma: activeItems.filter((m) => m.channelKey === "luma").length + countLive("luma"),
    github: activeItems.filter((m) => m.channelKey === "github").length + countLive("github"),
  };
}

interface CleanHqMainContentProps {
  selection: NavSelection;
  projectId: string;
  projectName: string;
  dbPath: string;
  simulated: boolean;
  messages: ReturnType<typeof buildInboxMessages>;
  liveActivity: LiveActivityItem[];
  liveActivitySummary: LiveActivitySummary | null;
  referenceTime: number;
  boardActivityItems: LiveActivityItem[];
  liveActivityLoading: boolean;
  accounts: AccountRosterEntry[];
  assets: readonly CreativeAsset[];
  totals: { sent: number; delivered: number; replies: number };
  portfolioPipeline: { open: number; achieved: number } | null;
  peopleInitialMode: PeopleViewMode;
  snapshot: GojiberrySnapshot;
  resolvedPlaybooks: HqPlaybooksSnapshot;
  domains: DomainAuditItem[] | null;
  domainsLoading: boolean;
  meetings: SyncedFounderMeeting[] | null;
  meetingsLoading: boolean;
  crmSummary: CrmSummaryResponse | null;
  crmLoading: boolean;
  onRefreshCrm: () => void;
  onRefreshToday: () => void;
  onOpenDeals: () => void;
  triageItems: InboxTriageItem[];
  todayTriageItems: InboxTriageItem[];
  triageLoading: boolean;
  triageScope: "project" | "all";
  busyKey: string | null;
  onApproveGojiberryItem: (item: GojiberryApprovalItem) => void;
  onSkipGojiberryItem: (item: GojiberryApprovalItem) => void;
  onOpenAccounts: () => void;
  onNavigate: (destination: NavSelection) => void;
  onRefreshLiveActivity: () => void;
  onMoveToNeedsReply: (item: LiveActivityItem) => Promise<boolean>;
  onChangeBoardScope: (scope: "project" | "all") => void;
  onRefreshBoard: () => void;
  onSaveAccount: (input: UpsertAccountRosterInput) => Promise<boolean>;
  onRefreshDomains: () => void;
  onCheckDomain: (domain: string) => Promise<DomainAuditItem | null>;
  onChangeTriageScope: (scope: "project" | "all") => void;
  onRefreshTriage: () => void;
  onSeedTriageDemo: () => void;
  onUpdateTriageItem: (
    item: InboxTriageItem,
    patch: { status?: TriageStatus; suggestedReply?: string | null },
  ) => Promise<boolean>;
  onExportJson: () => Promise<string | null>;
  onImportJson: (rawJson: string) => Promise<boolean>;
  onInitCloudSync?: (targetProjectId?: string) => Promise<CloudSyncInitResponse | null>;
  onSealCloudSync?: (input: { projectId: string; secretKey: string; version?: number }) => Promise<CloudSyncSealResponse | null>;
  onOpenCloudSync?: (input: {
    secretKey: string;
    envelope: unknown;
    dryRun?: boolean;
    expectedProjectId?: string;
  }) => Promise<CloudSyncOpenResponse | null>;
  onSetNotice?: (notice: { tone: "ok" | "error"; text: string } | null) => void;
}

function CleanHqMainContent({
  selection,
  projectId,
  projectName,
  dbPath,
  simulated,
  messages,
  liveActivity,
  liveActivitySummary,
  referenceTime,
  boardActivityItems,
  liveActivityLoading,
  accounts,
  assets,
  totals,
  portfolioPipeline,
  peopleInitialMode,
  snapshot,
  resolvedPlaybooks,
  domains,
  domainsLoading,
  meetings,
  meetingsLoading,
  crmSummary,
  crmLoading,
  onRefreshCrm,
  onRefreshToday,
  onOpenDeals,
  triageItems,
  todayTriageItems,
  triageLoading,
  triageScope,
  busyKey,
  onApproveGojiberryItem,
  onSkipGojiberryItem,
  onOpenAccounts,
  onNavigate,
  onRefreshLiveActivity,
  onMoveToNeedsReply,
  onChangeBoardScope,
  onRefreshBoard,
  onSaveAccount,
  onRefreshDomains,
  onCheckDomain,
  onChangeTriageScope,
  onRefreshTriage,
  onSeedTriageDemo,
  onUpdateTriageItem,
  onExportJson,
  onImportJson,
  onInitCloudSync,
  onSealCloudSync,
  onOpenCloudSync,
  onSetNotice,
}: CleanHqMainContentProps) {
  if (selection.kind === "channel") {
    return (
      <HqInboxView
        key={`${projectId}:${selection.channel}:${simulated ? "sim" : "live"}`}
        channel={selection.channel}
        simulated={simulated}
        messages={messages}
        liveActivity={liveActivity}
        liveActivitySummary={liveActivitySummary}
        referenceTime={referenceTime}
        liveActivityLoading={liveActivityLoading}
        accounts={accounts}
        variantMetrics={snapshot.variantMetrics}
        busyKey={busyKey}
        onApproveItem={onApproveGojiberryItem}
        onSkipItem={onSkipGojiberryItem}
        onOpenAccounts={onOpenAccounts}
        onRefreshLiveActivity={onRefreshLiveActivity}
        onMoveToNeedsReply={onMoveToNeedsReply}
      />
    );
  }
  if (selection.section === "today") {
    return (
      <HqTodayView
        key={projectId}
        projectId={projectId}
        projectName={projectName}
        simulated={simulated}
        snapshot={snapshot}
        crmSummary={crmSummary}
        crmLoading={crmLoading}
        messages={messages}
        triageItems={todayTriageItems}
        liveActivity={liveActivity}
        totals={totals}
        portfolioPipeline={portfolioPipeline}
        busyKey={busyKey}
        onApproveItem={onApproveGojiberryItem}
        onSkipItem={onSkipGojiberryItem}
        onNavigate={onNavigate}
        onOpenDeals={onOpenDeals}
        onRefresh={onRefreshToday}
      />
    );
  }
  if (selection.section === "triage") {
    return (
      <HqTriageView
        key={`${projectId}:${triageScope}`}
        projectId={projectId}
        simulated={simulated}
        items={triageItems}
        loading={triageLoading}
        scope={triageScope}
        busyKey={busyKey}
        onChangeScope={onChangeTriageScope}
        onRefresh={onRefreshTriage}
        onSeedDemo={onSeedTriageDemo}
        onUpdateItem={onUpdateTriageItem}
      />
    );
  }
  if (selection.section === "people") {
    return (
      <HqPeopleView
        key={`${projectId}:${peopleInitialMode}`}
        snapshot={snapshot}
        crmSummary={crmSummary}
        crmLoading={crmLoading}
        initialMode={peopleInitialMode}
        onRefreshCrm={onRefreshCrm}
      />
    );
  }
  if (selection.section === "board") {
    return (
      <HqBoardView
        key={`${projectId}:${triageScope}`}
        simulated={simulated}
        projectId={projectId}
        scope={triageScope}
        triageItems={triageItems}
        activityItems={boardActivityItems}
        snapshot={snapshot}
        assets={assets}
        loading={triageLoading || liveActivityLoading}
        busyKey={busyKey}
        onChangeScope={onChangeBoardScope}
        onRefresh={onRefreshBoard}
        onNavigate={onNavigate}
        onUpdateTriageItem={onUpdateTriageItem}
      />
    );
  }
  if (selection.section === "accounts") {
    return (
      <HqAccountsView
        key={projectId}
        simulated={simulated}
        projectId={projectId}
        accounts={accounts}
        domains={domains}
        domainsLoading={domainsLoading}
        busyKey={busyKey}
        onSaveAccount={onSaveAccount}
        onRefreshDomains={onRefreshDomains}
        onCheckDomain={onCheckDomain}
      />
    );
  }
  if (selection.section === "campaigns") {
    return (
      <HqCampaignsView
        key={projectId}
        projectId={projectId}
        playbooks={resolvedPlaybooks}
        variantMetrics={snapshot.variantMetrics}
        wow={snapshot.wow}
        assets={assets}
        snapshot={snapshot}
        busyKey={busyKey}
        onApproveItem={onApproveGojiberryItem}
        onSkipItem={onSkipGojiberryItem}
      />
    );
  }
  return (
    <HqAgentSyncView
      key={projectId}
      dbPath={dbPath}
      projectId={projectId}
      simulated={simulated}
      playbooks={resolvedPlaybooks}
      meetings={meetings}
      meetingsLoading={meetingsLoading}
      crmSummary={crmSummary}
      crmLoading={crmLoading}
      onRefreshCrm={onRefreshCrm}
      busyKey={busyKey}
      onExportJson={onExportJson}
      onImportJson={onImportJson}
      onInitCloudSync={onInitCloudSync}
      onSealCloudSync={onSealCloudSync}
      onOpenCloudSync={onOpenCloudSync}
      onNotify={onSetNotice}
    />
  );
}

function usePendingProjects() {
  const [pending, setPending] = useState<readonly string[]>([]);
  const track = async (projectId: string, work: () => Promise<void>): Promise<void> => {
    setPending((prev) => [...prev, projectId]);
    try {
      await work();
    } finally {
      setPending((prev) => prev.toSpliced(prev.indexOf(projectId), 1));
    }
  };
  return { pending, track };
}

function useHqLiveActivity({
  client,
  projectId,
  projectLiveActivity,
  onUpdateLiveActivity,
  onUpdateTriageItems,
  onSetNotice,
  onSetBusyKey,
}: {
  client: ConsoleClient;
  projectId: string;
  projectLiveActivity: LiveActivityItem[];
  onUpdateLiveActivity?: (items: LiveActivityItem[], projectId: string) => void;
  onUpdateTriageItems?: (items: InboxTriageItem[], projectId: string) => void;
  onSetNotice: (notice: { tone: "ok" | "error"; text: string } | null) => void;
  onSetBusyKey: (value: string | null) => void;
}) {
  const { pending, track } = usePendingProjects();
  const [allItems, setAllItems] = useState<LiveActivityItem[] | null>(null);
  const [summaries, setSummaries] = useState<Record<string, LiveActivitySummary>>({});

  const refresh = (targetScope: "project" | "all" = "project", targetProjectId = projectId): Promise<void> =>
    track(targetProjectId, async () => {
      if (!client.loadActivity) return;
      try {
        const res = await client.loadActivity(targetScope === "project" ? { projectId: targetProjectId } : undefined);
        setSummaries((prev) => ({ ...prev, [targetProjectId]: res.summary }));
        if (targetScope === "all") {
          setAllItems(res.items);
          onUpdateLiveActivity?.(res.items.filter((item) => item.projectId === targetProjectId), targetProjectId);
        } else {
          onUpdateLiveActivity?.(res.items, targetProjectId);
        }
      } catch (error) {
        onSetNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to load live activity" });
      }
    });

  const ensure = async (targetScope: "project" | "all", targetProjectId: string): Promise<void> => {
    if (!pending.includes(targetProjectId)) await refresh(targetScope, targetProjectId);
  };

  const itemsForScope = (scope: "project" | "all") =>
    scope === "all" && allItems !== null ? allItems : projectLiveActivity;

  const moveToNeedsReply = async (item: LiveActivityItem): Promise<boolean> => {
    if (!client.mutateTriage) {
      onSetNotice({ tone: "error", text: "Triage API is unavailable" });
      return false;
    }
    onSetBusyKey(`activity-triage:${item.id}`);
    onSetNotice(null);
    try {
      const senderHandle = item.fromAddr.trim() || item.accountLabel;
      const senderName = senderHandle.includes("@") && !senderHandle.startsWith("@")
        ? (senderHandle.split("@")[0] ?? senderHandle)
        : senderHandle;
      const firstLine = item.bodyPreview.split(/\r?\n/u).map((part) => part.trim()).find(Boolean) ?? item.bodyPreview;
      const subject = (item.subject ?? firstLine).slice(0, 320);
      const res = await client.mutateTriage({
        op: "upsert",
        projectId: item.projectId,
        platform: item.channel,
        threadKey: `activity:${item.channel}:${item.externalKey}`.slice(0, 320),
        senderName: senderName.slice(0, 320),
        senderHandle: senderHandle.slice(0, 320),
        subject,
        snippet: item.bodyPreview,
        status: "needs_reply",
        priority: "high",
        lastMessageAt: item.occurredAt,
        notes: `Moved from Live Feed (${item.accountLabel})`,
      });
      onUpdateTriageItems?.(res.items.filter((row) => row.projectId === projectId), projectId);
      onSetNotice({
        tone: "ok",
        text: `Moved "${subject.slice(0, 60)}" to Replies & Triage (Needs Reply · 0 live sends)`,
      });
      return true;
    } catch (error) {
      onSetNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to move item to triage" });
      return false;
    } finally {
      onSetBusyKey(null);
    }
  };

  return { pending, summary: summaries[projectId] ?? null, itemsForScope, refresh, ensure, moveToNeedsReply };
}

function createHqAccountAndSyncActions({
  client,
  projectId,
  onUpdateAccounts,
  onRefresh,
  onSetNotice,
  onSetBusyKey,
}: {
  client: ConsoleClient;
  projectId: string;
  onUpdateAccounts: (accounts: AccountRosterEntry[]) => void;
  onRefresh: () => Promise<boolean>;
  onSetNotice: (notice: { tone: "ok" | "error"; text: string } | null) => void;
  onSetBusyKey: (value: string | null) => void;
}) {
  const handleSaveAccount = async (input: UpsertAccountRosterInput): Promise<boolean> => {
    if (!client.upsertAccount || input.projectId !== projectId) {
      onSetNotice({ tone: "error", text: "Accounts API is unavailable" });
      return false;
    }
    onSetBusyKey("account-save");
    onSetNotice(null);
    try {
      const res = await client.upsertAccount(input);
      onUpdateAccounts(res.accounts);
      onSetNotice({ tone: "ok", text: `Saved ${res.entry.label} (${res.entry.chromeProfile})` });
      return true;
    } catch (error) {
      onSetNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to save account" });
      return false;
    } finally {
      onSetBusyKey(null);
    }
  };

  const handleExportJson = async (): Promise<string | null> => {
    if (!client.exportSharedState) {
      onSetNotice({ tone: "error", text: "Export API is unavailable" });
      return null;
    }
    onSetBusyKey("export-json");
    onSetNotice(null);
    try {
      const data = await client.exportSharedState();
      const text = JSON.stringify(data, null, 2);
      onSetNotice({ tone: "ok", text: "Exported shared state JSON for Shaw" });
      return text;
    } catch (error) {
      onSetNotice({ tone: "error", text: error instanceof Error ? error.message : "Export failed" });
      return null;
    } finally {
      onSetBusyKey(null);
    }
  };

  const handleImportJson = async (rawJson: string): Promise<boolean> => {
    if (!client.importSharedState) {
      onSetNotice({ tone: "error", text: "Import API is unavailable" });
      return false;
    }
    onSetBusyKey("import-json");
    onSetNotice(null);
    try {
      const parsed: unknown = JSON.parse(rawJson);
      const res = await client.importSharedState(parsed);
      const summary = res.projectsCreated === 0
        ? "The snapshot matches this ledger. No projects changed."
        : `Created ${res.projectsCreated} ${res.projectsCreated === 1 ? "project" : "projects"} from the snapshot.`;
      if (await onRefresh()) {
        onSetNotice({ tone: "ok", text: summary });
      } else {
        onSetNotice({ tone: "error", text: summary + " Reload the console to refresh the ledger." });
      }
      return true;
    } catch (error) {
      onSetNotice({ tone: "error", text: error instanceof Error ? error.message : "Invalid snapshot JSON" });
      return false;
    } finally {
      onSetBusyKey(null);
    }
  };

  const handleInitCloudSync = async (targetProjectId?: string): Promise<CloudSyncInitResponse | null> => {
    if (!client.initCloudSync) {
      onSetNotice({ tone: "error", text: "Encrypted cloud sync API is unavailable" });
      return null;
    }
    onSetBusyKey("cloud-sync-init");
    onSetNotice(null);
    try {
      const res = await client.initCloudSync(targetProjectId ? { projectId: targetProjectId } : undefined);
      onSetNotice({
        tone: "ok",
        text: `Generated zero-knowledge sync key for ${res.projectId} (store secretKey in 1Password; nubs-personal excluded)`,
      });
      return res;
    } catch (error) {
      onSetNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to initialize sync key" });
      return null;
    } finally {
      onSetBusyKey(null);
    }
  };

  const handleSealCloudSync = async (input: {
    projectId: string;
    secretKey: string;
    version?: number;
  }): Promise<CloudSyncSealResponse | null> => {
    if (!client.sealCloudSync) {
      onSetNotice({ tone: "error", text: "Encrypted cloud sync API is unavailable" });
      return null;
    }
    onSetBusyKey("cloud-sync-seal");
    onSetNotice(null);
    try {
      const res = await client.sealCloudSync(input);
      onSetNotice({
        tone: "ok",
        text: `Sealed encrypted envelope v${res.version} for ${res.projectId} (${res.envelopeBytes} bytes · 0 live sends)`,
      });
      return res;
    } catch (error) {
      onSetNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to seal encrypted envelope" });
      return null;
    } finally {
      onSetBusyKey(null);
    }
  };

  const handleOpenCloudSync = async (input: {
    secretKey: string;
    envelope: unknown;
    dryRun?: boolean;
    expectedProjectId?: string;
  }): Promise<CloudSyncOpenResponse | null> => {
    if (!client.openCloudSync) {
      onSetNotice({ tone: "error", text: "Encrypted cloud sync API is unavailable" });
      return null;
    }
    onSetBusyKey(input.dryRun ? "cloud-sync-verify" : "cloud-sync-open");
    onSetNotice(null);
    try {
      const res = await client.openCloudSync(input);
      if (res.dryRun) {
        onSetNotice({
          tone: "ok",
          text: `Verified encrypted envelope v${res.version} for ${res.projectId} (${res.summary.signalsCount} signals · dry-run only)`,
        });
        return res;
      }
      const created = res.importResult?.projectsCreated ?? 0;
      const summary =
        created === 0
          ? `Verified encrypted envelope v${res.version} for ${res.projectId}; local ledger already matches.`
          : `Imported encrypted project ${res.projectId} v${res.version} (${res.importResult?.signalsImported ?? 0} signals · paused, 0 live sends).`;
      if (await onRefresh()) {
        onSetNotice({ tone: "ok", text: summary });
      } else {
        onSetNotice({ tone: "error", text: summary + " Reload the console to refresh the ledger." });
      }
      return res;
    } catch (error) {
      onSetNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to open encrypted envelope" });
      return null;
    } finally {
      onSetBusyKey(null);
    }
  };

  return {
    handleSaveAccount,
    handleExportJson,
    handleImportJson,
    handleInitCloudSync,
    handleSealCloudSync,
    handleOpenCloudSync,
  };
}

function useHqTriage({
  client,
  projectId,
  projectTriageItems,
  onUpdateTriageItems,
  onSetNotice,
  onSetBusyKey,
}: {
  client: ConsoleClient;
  projectId: string;
  projectTriageItems: InboxTriageItem[];
  onUpdateTriageItems?: (items: InboxTriageItem[], projectId: string) => void;
  onSetNotice: (notice: { tone: "ok" | "error"; text: string } | null) => void;
  onSetBusyKey: (value: string | null) => void;
}) {
  const [scope, setScope] = useState<"project" | "all">("project");
  const [allItems, setAllItems] = useState<InboxTriageItem[] | null>(null);
  const { pending, track } = usePendingProjects();

  const items = scope === "all" && allItems !== null ? allItems : projectTriageItems;

  const load = (targetScope: "project" | "all", targetProjectId = projectId): Promise<void> =>
    track(targetProjectId, async () => {
      if (!client.loadTriage) return;
      try {
        const res = await client.loadTriage(targetScope === "project" ? { projectId: targetProjectId } : undefined);
        if (targetScope === "all") {
          setAllItems(res.items);
          onUpdateTriageItems?.(res.items.filter((item) => item.projectId === targetProjectId), targetProjectId);
        } else {
          onUpdateTriageItems?.(res.items, targetProjectId);
        }
      } catch (error) {
        onSetNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to load triage threads" });
      }
    });

  const ensure = async (targetScope: "project" | "all", targetProjectId: string): Promise<void> => {
    if (!pending.includes(targetProjectId)) await load(targetScope, targetProjectId);
  };

  const updateItem = async (
    item: InboxTriageItem,
    patch: { status?: TriageStatus; suggestedReply?: string | null },
  ): Promise<boolean> => {
    if (!client.mutateTriage) {
      onSetNotice({ tone: "error", text: "Triage API is unavailable" });
      return false;
    }
    onSetBusyKey(`triage-update:${item.id}`);
    onSetNotice(null);
    try {
      const res = await client.mutateTriage({
        op: "update",
        id: item.id,
        ...(scope === "project" ? { projectId: item.projectId } : {}),
        ...patch,
      });
      if (scope === "all") {
        setAllItems(res.items);
        onUpdateTriageItems?.(res.items.filter((row) => row.projectId === projectId), projectId);
      } else {
        onUpdateTriageItems?.(res.items, projectId);
      }
      const note =
        patch.status === "closed_stop"
          ? res.fencedDomain
            ? `Marked ${item.senderName} STOP / Suppress — suppressed & fenced ${res.fencedDomain}`
            : res.suppressed
              ? `Marked ${item.senderName} STOP / Suppress — external sender suppressed`
              : res.stopFenceHint
                ? `Marked ${item.senderName} STOP / Suppress — fence hint ready for ${res.stopFenceHint.target}`
                : `Marked ${item.senderName} STOP / Suppress`
          : patch.status === "resolved"
            ? `Marked ${item.senderName} Done / Resolved (0 live sends)`
            : patch.status
              ? `Updated ${item.senderName} -> ${patch.status.replaceAll("_", " ")}`
              : `Saved suggested reply draft for ${item.senderName} (0 live sends)`;
      onSetNotice({ tone: "ok", text: note });
      return true;
    } catch (error) {
      onSetNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to update triage thread" });
      return false;
    } finally {
      onSetBusyKey(null);
    }
  };

  const seedDemo = async (): Promise<void> => {
    if (!client.mutateTriage) {
      onSetNotice({ tone: "error", text: "Triage API is unavailable" });
      return;
    }
    onSetBusyKey("triage-seed");
    onSetNotice(null);
    try {
      const res = await client.mutateTriage({
        op: "seed-demo",
        ...(scope === "project" ? { projectId } : {}),
      });
      if (scope === "all") {
        setAllItems(res.items);
        onUpdateTriageItems?.(res.items.filter((row) => row.projectId === projectId), projectId);
      } else {
        onUpdateTriageItems?.(res.items, projectId);
      }
      onSetNotice({ tone: "ok", text: `Loaded ${res.items.length} triage threads (0 live sends)` });
    } catch (error) {
      onSetNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to load demo triage threads" });
    } finally {
      onSetBusyKey(null);
    }
  };

  const changeScope = (nextScope: "project" | "all") => {
    setScope(nextScope);
    void load(nextScope, projectId);
  };

  return { scope, items, pending, load, ensure, updateItem, seedDemo, changeScope };
}

function useHqDomainsAndMeetings({
  client,
  onSetNotice,
  onSetBusyKey,
}: {
  client: ConsoleClient;
  onSetNotice: (notice: { tone: "ok" | "error"; text: string } | null) => void;
  onSetBusyKey: (value: string | null) => void;
}) {
  const [domains, setDomains] = useState<DomainAuditItem[] | null>(null);
  const [domainsLoading, setDomainsLoading] = useState(false);
  const [meetings, setMeetings] = useState<SyncedFounderMeeting[] | null>(null);
  const [meetingsLoading, setMeetingsLoading] = useState(false);
  const [crmByProject, setCrmByProject] = useState<Record<string, CrmSummaryResponse>>({});
  const { pending: crmPending, track: trackCrm } = usePendingProjects();

  const loadDomains = async (refresh = false): Promise<void> => {
    if (!client.loadDomains) return;
    setDomainsLoading(true);
    try {
      const res = await client.loadDomains({ refresh });
      setDomains(res.domains);
    } catch (error) {
      onSetNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to audit domains" });
    } finally {
      setDomainsLoading(false);
    }
  };

  const loadMeetings = async (): Promise<void> => {
    if (!client.loadMeetings) return;
    setMeetingsLoading(true);
    try {
      const res = await client.loadMeetings();
      setMeetings(res.meetings);
    } catch (error) {
      onSetNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to load meeting notes" });
    } finally {
      setMeetingsLoading(false);
    }
  };

  const loadCrm = (targetProjectId: string): Promise<void> =>
    trackCrm(targetProjectId, async () => {
      if (!client.loadCrmSummary) return;
      try {
        const res = await client.loadCrmSummary(targetProjectId);
        setCrmByProject((prev) => ({ ...prev, [targetProjectId]: res }));
      } catch (error) {
        onSetNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to load CRM summary" });
      }
    });

  const ensureCrm = async (targetProjectId: string): Promise<void> => {
    if (!crmByProject[targetProjectId] && !crmPending.includes(targetProjectId)) await loadCrm(targetProjectId);
  };

  const resetCrm = (targetProjectId: string): Promise<void> => {
    setCrmByProject({});
    return loadCrm(targetProjectId);
  };

  const checkDomain = async (rawDomain: string): Promise<DomainAuditItem | null> => {
    if (!client.checkDomain) {
      onSetNotice({ tone: "error", text: "Domain DNS audit API is unavailable" });
      return null;
    }
    onSetBusyKey("domain-check");
    onSetNotice(null);
    try {
      const res = await client.checkDomain(rawDomain);
      setDomains(res.domains);
      onSetNotice({
        tone: "ok",
        text: `Audited ${res.domain.domain} — Grade ${res.domain.grade} (${res.domain.score}/100)`,
      });
      return res.domain;
    } catch (error) {
      onSetNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to check domain" });
      return null;
    } finally {
      onSetBusyKey(null);
    }
  };

  return {
    domains,
    domainsLoading,
    meetings,
    meetingsLoading,
    crmByProject,
    crmPending,
    loadDomains,
    loadMeetings,
    loadCrm,
    ensureCrm,
    resetCrm,
    checkDomain,
  };
}

// spec/app/index.md, "Story: Browse the workspace"
function initialSelection(projectId: string): NavSelection {
  const params = new URLSearchParams(window.location.search);
  const section = params.get("view");
  if (params.get("hq") === projectId && (section === "people" || section === "triage" || section === "campaigns")) {
    return { kind: "workspace", section };
  }
  return { kind: "channel", channel: "all" };
}

// spec/app/index.md, "Story: Browse the workspace"
export function CleanHqConsole({
  bootstrap,
  detail,
  playbooks,
  busyKey,
  notice,
  client,
  onSelectProduct,
  onApproveGojiberryItem,
  onSkipGojiberryItem,
  onUpdateAccounts,
  onUpdateTriageItems,
  onUpdateLiveActivity,
  onRefresh,
  onDismissNotice,
  onSetNotice,
  onSetBusyKey,
  onOpenClassic,
}: CleanHqConsoleProps) {
  const [selection, setSelection] = useState(() => initialSelection(detail.productId));
  const [peopleInitialMode, setPeopleInitialMode] = useState<PeopleViewMode>("contacts");
  const [theme, setTheme] = useState<HqThemeSetting>(() => readInitialTheme());

  const simulated = bootstrap.mode.simulated;
  const resolvedPlaybooks = resolvePlaybooksForMode(playbooks, simulated, bootstrap.dbPath);
  const { productId: projectId, gojiberry: snapshot } = detail;
  const isArmed = detail.armed || snapshot.armed;
  const liveSends = snapshot.sends;
  const projectIds = sortProductIds(bootstrap.portfolio.rows.map((row) => row.product), simulated);
  const accounts = snapshot.accountRoster?.filter((account) => account.projectId === projectId) ?? [];
  const projectTriageItems = snapshot.triageItems?.filter((item) => item.projectId === projectId) ?? [];
  const projectLiveActivity = snapshot.liveActivity?.filter((item) => item.projectId === projectId) ?? [];
  const aux = useHqDomainsAndMeetings({ client, onSetNotice, onSetBusyKey });
  const triage = useHqTriage({
    client,
    projectId,
    projectTriageItems,
    onUpdateTriageItems,
    onSetNotice,
    onSetBusyKey,
  });
  const liveActivityState = useHqLiveActivity({
    client,
    projectId,
    projectLiveActivity,
    onUpdateLiveActivity,
    onUpdateTriageItems,
    onSetNotice,
    onSetBusyKey,
  });
  const syncActions = createHqAccountAndSyncActions({
    client,
    projectId,
    onUpdateAccounts,
    onRefresh,
    onSetNotice,
    onSetBusyKey,
  });
  const triageNeedsReplyCount = projectTriageItems.filter((item) => item.status === "needs_reply").length;
  const messages = buildInboxMessages(snapshot, resolvedPlaybooks, simulated);
  const pendingApprovalCount = messages.filter((msg) => msg.approvalItem?.status === "pending").length;
  const todayCount = pendingApprovalCount + triageNeedsReplyCount;
  const peopleCount = buildPipelineRows(snapshot).length;
  const portfolioRow = bootstrap.portfolio.rows.find((row) => row.product === projectId) ?? null;
  const boardActivityItems = liveActivityState.itemsForScope(triage.scope);
  const boardCount = buildBoardCards({
    projectId,
    simulated,
    triageItems: projectTriageItems,
    activityItems: projectLiveActivity,
    snapshot,
    assets: detail.assets,
  }).length;
  const campaignsCount = resolvedPlaybooks.projectPlaybooks[projectId]?.campaigns.length ?? 0;
  const renderedTheme = resolveRenderedTheme(theme);

  const channelCounts = computeChannelCounts(messages, projectLiveActivity, simulated);

  const handleToggleTheme = () => {
    const next = nextTwoStateTheme(theme);
    applyThemePreference(next);
    setTheme(next);
  };

  const handleSelectNav = (next: NavSelection) => {
    if (next.kind === "workspace" && next.section === "people") {
      setPeopleInitialMode("contacts");
    }
    setSelection(next);
    if (next.kind === "workspace" && next.section === "accounts" && aux.domains === null && !aux.domainsLoading) {
      void aux.loadDomains(false);
    }
    if (next.kind === "workspace" && (next.section === "today" || next.section === "people" || next.section === "agent")) {
      if (next.section === "agent" && aux.meetings === null && !aux.meetingsLoading) void aux.loadMeetings();
      void aux.ensureCrm(projectId);
    }
    if (next.kind === "workspace" && (next.section === "today" || next.section === "triage" || next.section === "board")) {
      void triage.ensure(next.section === "today" ? "project" : triage.scope, projectId);
    }
    if (next.kind === "workspace" && (next.section === "today" || next.section === "board")) {
      void liveActivityState.ensure(next.section === "today" ? "project" : triage.scope, projectId);
    }
  };

  const handleOpenDeals = () => {
    setPeopleInitialMode("deals");
    setSelection({ kind: "workspace", section: "people" });
    void aux.ensureCrm(projectId);
  };

  const handleRefreshToday = () => {
    void aux.loadCrm(projectId);
    void triage.load("project", projectId);
    void liveActivityState.refresh("project", projectId);
  };

  const isPending = (pending: readonly string[]) =>
    pending.includes(projectId) || (triage.scope === "all" && pending.length > 0);

  const updateTriageItem: typeof triage.updateItem = async (item, patch) => {
    const saved = await triage.updateItem(item, patch);
    if (saved && patch.status === "closed_stop") void aux.resetCrm(projectId);
    return saved;
  };

  const handleChangeBoardScope = (nextScope: "project" | "all") => {
    triage.changeScope(nextScope);
    void liveActivityState.refresh(nextScope, projectId);
  };

  const handleRefreshBoard = () => {
    void triage.load(triage.scope, projectId);
    void liveActivityState.refresh(triage.scope, projectId);
  };

  return (
    <div
      data-story='spec/app/index.md, "Story: Browse the workspace"'
      data-quint="open"
      data-hq-shell=""
      data-hq-theme={theme}
      className="flex min-h-screen flex-col bg-background text-foreground lg:h-screen lg:flex-row lg:overflow-hidden"
    >
      <HqNavRail
        projectIds={projectIds}
        selectedProjectId={projectId}
        selectedProjectName={detail.name}
        selection={selection}
        channelCounts={channelCounts}
        todayCount={todayCount}
        triageNeedsReplyCount={triageNeedsReplyCount}
        peopleCount={peopleCount}
        boardCount={boardCount}
        accountsCount={accounts.length}
        campaignsCount={campaignsCount}
        simulated={simulated}
        isArmed={isArmed}
        liveSends={liveSends}
        renderedTheme={renderedTheme}
        busyKey={busyKey}
        onSelectProject={(pid) => {
          onSelectProduct(pid);
          if (selection.kind === "channel") setSelection({ kind: "channel", channel: "all" });
          if (selection.kind === "workspace" && selection.section === "accounts" && aux.domains === null && !aux.domainsLoading) {
            void aux.loadDomains(false);
          }
          if (
            selection.kind === "workspace" &&
            (selection.section === "today" || selection.section === "people" || selection.section === "agent")
          ) {
            void aux.ensureCrm(pid);
          }
          if (selection.kind === "workspace" && selection.section === "today") {
            void triage.ensure("project", pid);
            void liveActivityState.ensure("project", pid);
          }
        }}
        onSelectNav={handleSelectNav}
        onToggleTheme={handleToggleTheme}
        onOpenClassic={onOpenClassic}
      />

      <main className="relative flex min-h-0 min-w-0 flex-1 flex-col lg:h-full">
        {notice ? (
          <div
            role={notice.tone === "error" ? "alert" : "status"}
            className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-card px-5 py-2 text-xs"
          >
            <span className={notice.tone === "error" ? "text-destructive" : "text-foreground"}>
              {notice.text}
            </span>
            <button
              type="button"
              onClick={onDismissNotice}
              className="text-muted-foreground hover:text-foreground"
            >
              Dismiss
            </button>
          </div>
        ) : null}

        <CleanHqMainContent
          selection={selection}
          projectId={projectId}
          projectName={detail.name}
          dbPath={bootstrap.dbPath}
          simulated={simulated}
          messages={messages}
          liveActivity={projectLiveActivity}
          liveActivitySummary={liveActivityState.summary}
          referenceTime={resolveReferenceTime(bootstrap.mode.time, detail.asOf, bootstrap.portfolio.asOf)}
          boardActivityItems={boardActivityItems}
          liveActivityLoading={isPending(liveActivityState.pending)}
          accounts={accounts}
          assets={detail.assets}
          totals={detail.totals}
          portfolioPipeline={portfolioRow ? portfolioRow.pipeline : null}
          peopleInitialMode={peopleInitialMode}
          snapshot={snapshot}
          resolvedPlaybooks={resolvedPlaybooks}
          domains={aux.domains}
          domainsLoading={aux.domainsLoading}
          meetings={aux.meetings}
          meetingsLoading={aux.meetingsLoading}
          crmSummary={aux.crmByProject[projectId] ?? null}
          crmLoading={aux.crmPending.includes(projectId)}
          onRefreshCrm={() => void aux.loadCrm(projectId)}
          onRefreshToday={handleRefreshToday}
          onOpenDeals={handleOpenDeals}
          triageItems={triage.items}
          todayTriageItems={projectTriageItems}
          triageLoading={isPending(triage.pending)}
          triageScope={triage.scope}
          busyKey={busyKey}
          onApproveGojiberryItem={onApproveGojiberryItem}
          onSkipGojiberryItem={onSkipGojiberryItem}
          onOpenAccounts={() => handleSelectNav({ kind: "workspace", section: "accounts" })}
          onNavigate={handleSelectNav}
          onRefreshLiveActivity={() => void liveActivityState.refresh("project", projectId)}
          onMoveToNeedsReply={liveActivityState.moveToNeedsReply}
          onChangeBoardScope={handleChangeBoardScope}
          onRefreshBoard={handleRefreshBoard}
          onSaveAccount={syncActions.handleSaveAccount}
          onRefreshDomains={() => void aux.loadDomains(true)}
          onCheckDomain={aux.checkDomain}
          onChangeTriageScope={triage.changeScope}
          onRefreshTriage={() => void triage.load(triage.scope, projectId)}
          onSeedTriageDemo={() => void triage.seedDemo()}
          onUpdateTriageItem={updateTriageItem}
          onExportJson={syncActions.handleExportJson}
          onImportJson={syncActions.handleImportJson}
          onInitCloudSync={syncActions.handleInitCloudSync}
          onSealCloudSync={syncActions.handleSealCloudSync}
          onOpenCloudSync={syncActions.handleOpenCloudSync}
          onSetNotice={onSetNotice}
        />
      </main>
    </div>
  );
}
