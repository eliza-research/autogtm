import { useState } from "react";
import { dashboardLink, projectLink } from "./library.ts";
import { ApprovalQueuePanel } from "./ApprovalQueuePanel.tsx";
import { CleanHqConsole, type HqProduct } from "./CleanHqConsole.tsx";
import { ConnectionsDrawer } from "./ConnectionsDrawer.tsx";
import { compactPath, formatTimestamp } from "./format.ts";
import { GojiberryPipelinePanel } from "./GojiberryPipelinePanel.tsx";
import { MetaCuaPanel } from "./MetaCuaPanel.tsx";
import { OverviewTasksPanel } from "./OverviewTasksPanel.tsx";
import { ProspectingPanel } from "./ProspectingPanel.tsx";
import {
  type ConsoleBootstrap,
  type ConsoleClient,
  type DraftAction,
  type GenerateMetaHandoffInput,
  type GojiberryApprovalItem,
  type HqPlaybooksSnapshot,
  type MetaCuaSnapshot,
  type MetaHandoffLinkPreview,
  type MetaTriageItem,
  type PortfolioSummary,
  type ProductDetail,
  type ProspectingInput,
  type ProspectingView,
} from "./types.ts";
import { VideoScreeningPanel } from "./VideoScreeningPanel.tsx";

const REVIEWERS = ["nubs-operator", "local-console-operator", "qa-reviewer"] as const;
const SAFETY_REASONS = [
  "Operator precautionary pause",
  "Emergency lockdown — hold all pending actions",
  "Hold during provider credential rotation",
  "Rehearsal safety check",
] as const;

type ConsoleTab = "pipeline" | "approvals" | "video" | "overview" | "meta" | "prospecting";

// spec/engine/index.md, "Story: Run a local prospecting pipeline"
function useProspecting(client: ConsoleClient, setBusyKey: (value: string | null) => void) {
  const [view, setView] = useState<ProspectingView | null>(null);
  const [error, setError] = useState("");
  const sync = async (detail: ProductDetail, input?: ProspectingInput) => {
    setBusyKey("prospecting");
    setError("");
    try {
      const result = await (input ? client.updateProspecting?.(detail.productId, input) : client.loadProspecting?.(detail.productId));
      if (!result || result.productId !== detail.productId || result.simulated !== detail.mode.simulated) {
        throw new Error("Check the selected project and ledger mode.");
      }
      setView(result);
    } catch (reason) {
      if (!input) setView(null);
      setError(reason instanceof Error ? reason.message : "The local pipeline was unavailable.");
    } finally {
      setBusyKey(null);
    }
  };
  const socialBusy = (saving: boolean) => setBusyKey(saving ? "prospect-social" : null);
  return { client, view, error, sync, socialBusy };
}

function hqProductOf(bootstrap: ConsoleBootstrap, detail: ProductDetail | null): HqProduct | null {
  if (
    !detail ||
    bootstrap.mode.simulated !== detail.mode.simulated ||
    detail.gojiberry?.productId !== detail.productId
  ) {
    return null;
  }
  return { ...detail, gojiberry: detail.gojiberry };
}

function fallbackMetaSnapshot(productId: string): MetaCuaSnapshot {
  return {
    productId,
    autoSend: false,
    zeroPiiVerified: true,
    triageCounts: {
      total: 0,
      pendingApproval: 0,
      approved: 0,
      dismissed: 0,
      blockedSuppressed: 0,
      blockedMinor: 0,
      noReplyNeeded: 0,
    },
    triageItems: [],
    skills: [],
    cuaOutcomes: [],
    profileIsolation: {
      isolatedPerProduct: true,
      singleAccountRequired: true,
      isolationScope: "product-platform-account",
      profileRoot: "",
      boundCount: 0,
      missingPlatforms: [],
      source: "fallback",
    },
    supplyDeficits: null,
    scoutRuns: [],
    defaultHandoffPreview: null,
  };
}

export interface OperatorConsoleProps {
  initialBootstrap: ConsoleBootstrap;
  initialProduct: ProductDetail | null;
  initialPlaybooks?: HqPlaybooksSnapshot | null;
  defaultView?: "hq" | "classic";
  client: ConsoleClient;
  onShowDemo?: () => void;
}

interface ConsoleHeaderProps {
  bootstrap: ConsoleBootstrap;
  activeProductId: string | null;
  isArmed: boolean;
  isPaused: boolean;
  isLocked: boolean;
  configuredProviders: number;
  reviewer: string;
  safetyReason: string;
  busyKey: string | null;
  onReviewerChange: (name: string) => void;
  onSafetyReasonChange: (reason: string) => void;
  onTogglePause: () => void;
  onToggleLockdown: () => void;
  onOpenDrawer: () => void;
  onRefresh: () => void;
  onOpenCleanHq?: () => void;
  onShowDemo?: () => void;
}

function ConsoleHeader({
  bootstrap,
  activeProductId,
  isArmed,
  isPaused,
  isLocked,
  configuredProviders,
  reviewer,
  safetyReason,
  busyKey,
  onReviewerChange,
  onSafetyReasonChange,
  onTogglePause,
  onToggleLockdown,
  onOpenDrawer,
  onRefresh,
  onOpenCleanHq,
  onShowDemo,
}: ConsoleHeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-border bg-card/95 backdrop-blur">
      <div className="mx-auto max-w-7xl px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-sm font-bold tracking-tight text-foreground">AutoGTM</span>
            <span
              className={
                bootstrap.mode.simulated
                  ? "inline-flex items-center gap-1.5 rounded-full border border-ok/30 bg-ok-wash px-3 py-1 text-xs font-semibold text-ok"
                  : "inline-flex items-center gap-1.5 rounded-full border border-warn/30 bg-warn-wash px-3 py-1 text-xs font-semibold text-warn"
              }
            >
              <span
                aria-hidden="true"
                className={bootstrap.mode.simulated ? "size-2 rounded-full bg-ok" : "size-2 rounded-full bg-warn"}
              />
              {bootstrap.mode.simulated
                ? "SIMULATION — 0 LIVE SENDS"
                : "LIVE LEDGER — APPROVALS ONLY (0 UI SENDS)"}
            </span>
            {bootstrap.mode.simulated ? (
              <span className="rounded-full border border-warn/40 bg-warn-wash px-2.5 py-0.5 text-xs font-semibold text-warn">
                DEMO / REHEARSAL LEDGER — NOT LIVE
              </span>
            ) : null}
            <span
              className="rounded-md border border-border bg-muted px-2.5 py-1 font-mono text-xs text-muted-foreground"
              title={bootstrap.dbPath}
            >
              {compactPath(bootstrap.dbPath)}
            </span>
            <span
              className={
                isArmed
                  ? "rounded-full border border-warn/30 bg-warn-wash px-2.5 py-0.5 font-mono text-xs font-semibold text-warn"
                  : "rounded-full border border-border bg-secondary px-2.5 py-0.5 font-mono text-xs font-medium text-secondary-foreground"
              }
            >
              {isArmed ? "ARMED" : "DISARMED"}
            </span>
            {isLocked ? (
              <span className="rounded-full border border-destructive/30 bg-destructive-wash px-2.5 py-0.5 text-xs font-semibold text-destructive">
                GLOBAL LOCKDOWN
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a data-story='spec/app/index.md, "Story: Browse the workspace"' data-quint="open"
              className="rounded-md border border-input px-3 py-1.5 text-xs font-medium hover:bg-secondary"
              href={dashboardLink(activeProductId ?? "")}>Project library</a>
            <select
              aria-label="Operator reviewer"
              value={reviewer}
              onChange={(event) => onReviewerChange(event.target.value)}
              className="rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground"
            >
              {(bootstrap.mode.simulated ? REVIEWERS : ["local-console-operator"]).map((name) => (
                <option key={name} value={name}>
                  Reviewer: {name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!activeProductId || busyKey !== null}
              onClick={onTogglePause}
              className={
                isPaused
                  ? "rounded-md border border-ok bg-ok-wash px-3 py-1.5 text-xs font-semibold text-ok hover:opacity-90 disabled:opacity-45"
                  : "rounded-md border border-warn bg-warn-wash px-3 py-1.5 text-xs font-semibold text-warn hover:opacity-90 disabled:opacity-45"
              }
            >
              {isPaused ? "Resume Product" : "Pause Product"}
            </button>
            <button
              type="button"
              disabled={busyKey !== null}
              onClick={onToggleLockdown}
              className={
                isLocked
                  ? "rounded-md border border-ok bg-ok-wash px-3 py-1.5 text-xs font-semibold text-ok hover:opacity-90 disabled:opacity-45"
                  : "rounded-md bg-destructive px-3 py-1.5 text-xs font-semibold text-destructive-foreground shadow-sm hover:opacity-90 disabled:opacity-45"
              }
            >
              {isLocked ? "Lift Lockdown" : "Global Lockdown"}
            </button>
            <button
              type="button"
              onClick={onOpenDrawer}
              className="rounded-md border border-input bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
            >
              Connections ({configuredProviders}/{bootstrap.connections.providers.length}) · STOP ({bootstrap.suppressions.length})
            </button>
            <button
              type="button"
              disabled={busyKey !== null}
              onClick={onRefresh}
              className="rounded-md border border-border bg-secondary px-2.5 py-1.5 text-xs font-medium text-secondary-foreground hover:bg-accent disabled:opacity-45"
            >
              Refresh
            </button>
            {onOpenCleanHq ? (
              <button
                type="button"
                data-story='spec/app/index.md, "Story: Browse the workspace"'
                data-quint="open"
                disabled={busyKey !== null}
                onClick={onOpenCleanHq}
                className="rounded-md border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
              >
                Clean HQ
              </button>
            ) : null}
            {onShowDemo ? (
              <button
                type="button"
                onClick={onShowDemo}
                className="rounded-md border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                Static Demo
              </button>
            ) : null}
          </div>
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-xs text-muted-foreground">
          <div className="flex flex-wrap items-center gap-2">
            <span>Safety reason:</span>
            <select
              aria-label="Safety action reason"
              value={safetyReason}
              onChange={(event) => onSafetyReasonChange(event.target.value)}
              className="rounded border border-input bg-background px-2 py-0.5 text-xs text-foreground"
            >
              {SAFETY_REASONS.map((reason) => (
                <option key={reason} value={reason}>
                  {reason}
                </option>
              ))}
            </select>
          </div>
          <div className="font-mono">
            As of {bootstrap.portfolio.asOf ? formatTimestamp(Date.parse(bootstrap.portfolio.asOf)) : "live"}
          </div>
        </div>
      </div>
    </header>
  );
}

// spec/engine/index.md, "Story: Coordinate parallel agents"
function PortfolioSwitcher({
  busy,
  portfolio,
  activeProductId,
  onSelectProduct,
}: {
  busy: boolean;
  portfolio: PortfolioSummary;
  activeProductId: string | null;
  onSelectProduct: (productId: string) => void;
}) {
  return (
    <section aria-label="Portfolio switcher" className="space-y-3"
      data-story='spec/engine/index.md, "Story: Coordinate parallel agents"' data-quint="portfolioPriority">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          Portfolio ({portfolio.counts.products} products · {portfolio.counts.paused} paused · {portfolio.counts.safety} safety alerts)
        </h2>
        <span className="text-xs text-muted-foreground">
          Click a product to inspect audiences, tasks, approval queue, and video cuts
        </span>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {portfolio.rows.map((row) => {
          const selected = row.product === activeProductId;
          return (
            <button
              key={row.product}
              disabled={busy}
              type="button"
              onClick={() => onSelectProduct(row.product)}
              className={
                selected
                  ? "rounded-panel border-2 border-primary bg-card p-4 text-left shadow-md"
                  : "rounded-panel border border-border bg-card p-4 text-left shadow-sm hover:bg-accent/50"
              }
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-sm font-semibold text-foreground">{row.product}</span>
                <div className="flex items-center gap-1.5">
                  {row.locked ? (
                    <span className="rounded-full border border-destructive/30 bg-destructive-wash px-2 py-0.5 text-xs font-semibold text-destructive">
                      Locked
                    </span>
                  ) : row.paused ? (
                    <span className="rounded-full border border-warn/30 bg-warn-wash px-2 py-0.5 text-xs font-semibold text-warn">
                      Paused
                    </span>
                  ) : (
                    <span className="rounded-full border border-ok/30 bg-ok-wash px-2 py-0.5 text-xs font-semibold text-ok">
                      Active
                    </span>
                  )}
                  <span className="rounded-full border border-border bg-secondary px-2 py-0.5 font-mono text-xs text-secondary-foreground"
                    data-story='spec/engine/index.md, "Story: Coordinate parallel agents"' data-quint="assignable">
                    {row.tasks.ready}/{row.tasks.total} tasks
                  </span>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <span>{row.pending} pending checks</span>
                <span>·</span>
                <span>{row.outreach.delivered} delivered</span>
                <span>·</span>
                <span>motion: {row.motion}</span>
              </div>
              {row.next ? (
                <p className="mt-2 text-xs text-foreground"
                  data-story='spec/engine/index.md, "Story: Coordinate parallel agents"' data-quint="agendaPriority">
                  <span className="font-semibold uppercase text-primary">{row.next.group}:</span> {row.next.summary}
                </p>
              ) : null}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function ConsoleViewTabs({
  detail,
  gojiberry,
  prospecting,
  activeTab,
  pendingDraftCount,
  pendingTriageCount,
  reviewer,
  busyKey,
  selectedDraftId,
  highlightedAssetId,
  onTabChange,
  onSelectDraft,
  onOpenAsset,
  onApprove,
  onReject,
  onApproveMetaTriage,
  onDismissMetaTriage,
  onGenerateMetaHandoffLink,
  onApproveGojiberryItem,
  onSkipGojiberryItem,
}: {
  detail: ProductDetail;
  gojiberry: ProductDetail["gojiberry"];
  prospecting: ReturnType<typeof useProspecting>;
  activeTab: ConsoleTab;
  pendingDraftCount: number;
  pendingTriageCount: number;
  reviewer: string;
  busyKey: string | null;
  selectedDraftId: string | null;
  highlightedAssetId: string | null;
  onTabChange: (tab: ConsoleTab) => void;
  onSelectDraft: (draftId: string) => void;
  onOpenAsset: (assetId: string) => void;
  onApprove: (draft: DraftAction) => void;
  onReject: (draft: DraftAction, reason: string) => void;
  onApproveMetaTriage: (
    item: MetaTriageItem,
    options: { createAction: boolean; accountId?: string },
  ) => void;
  onDismissMetaTriage: (
    item: MetaTriageItem,
    options: { suppressAuthor: boolean; reason: string },
  ) => void;
  onGenerateMetaHandoffLink: (input: GenerateMetaHandoffInput) => Promise<MetaHandoffLinkPreview | null>;
  onApproveGojiberryItem: (item: GojiberryApprovalItem) => void;
  onSkipGojiberryItem: (item: GojiberryApprovalItem) => void;
}) {
  return (
    <div className="space-y-4">
      <nav
        aria-label="Console views"
        className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3"
      >
        <div className="flex flex-wrap items-center gap-2">
          {gojiberry ? (
            <button
              type="button"
              data-story='spec/app/index.md, "Story: Browse the workspace"'
              data-quint="open"
              onClick={() => onTabChange("pipeline")}
              className={
                activeTab === "pipeline"
                  ? "rounded-md bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground shadow-sm"
                  : "rounded-md border border-border bg-card px-4 py-2 text-xs font-medium text-foreground hover:bg-accent"
              }
            >
              GTM Pipeline ({gojiberry.signals.length} signals)
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => onTabChange("approvals")}
            className={
              activeTab === "approvals"
                ? "rounded-md bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground shadow-sm"
                : "rounded-md border border-border bg-card px-4 py-2 text-xs font-medium text-foreground hover:bg-accent"
            }
          >
            Approval Queue ({pendingDraftCount} pending / {detail.drafts.length} total)
          </button>
          <button
            type="button"
            onClick={() => onTabChange("video")}
            className={
              activeTab === "video"
                ? "rounded-md bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground shadow-sm"
                : "rounded-md border border-border bg-card px-4 py-2 text-xs font-medium text-foreground hover:bg-accent"
            }
          >
            Video Screening ({detail.assets.length})
          </button>
          <button
            type="button"
            onClick={() => onTabChange("overview")}
            className={
              activeTab === "overview"
                ? "rounded-md bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground shadow-sm"
                : "rounded-md border border-border bg-card px-4 py-2 text-xs font-medium text-foreground hover:bg-accent"
            }
          >
            Overview &amp; Tasks ({detail.tasks.length})
          </button>
          <button
            type="button"
            data-story='spec/engine/index.md, "Story: Run a local prospecting pipeline"'
            data-quint="prospectDecision"
            aria-pressed={activeTab === "prospecting"}
            disabled={busyKey !== null}
            onClick={() => { onTabChange("prospecting"); void prospecting.sync(detail); }}
            className={
              activeTab === "prospecting"
                ? "rounded-md bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground shadow-sm"
                : "rounded-md border border-border bg-card px-4 py-2 text-xs font-medium text-foreground hover:bg-accent"
            }
          >
            Prospecting
          </button>
          <button
            type="button"
            data-story='spec/app/index.md, "Story: Browse the workspace"'
            data-quint="open"
            onClick={() => onTabChange("meta")}
            className={
              activeTab === "meta"
                ? "rounded-md bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground shadow-sm"
                : "rounded-md border border-border bg-card px-4 py-2 text-xs font-medium text-foreground hover:bg-accent"
            }
          >
            Meta &amp; CUA ({pendingTriageCount} pending)
          </button>
        </div>
        {detail.alerts.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {detail.alerts.slice(0, 3).map((alertText) => (
              <span
                key={alertText}
                className="rounded-full border border-warn/30 bg-warn-wash px-2.5 py-0.5 text-xs font-medium text-warn"
              >
                {alertText}
              </span>
            ))}
          </div>
        ) : null}
      </nav>

      {activeTab === "pipeline" && gojiberry ? (
        <GojiberryPipelinePanel
          key={detail.productId}
          snapshot={gojiberry}
          reviewer={reviewer}
          busyKey={busyKey}
          onApproveItem={onApproveGojiberryItem}
          onSkipItem={onSkipGojiberryItem}
        />
      ) : null}

      {activeTab === "approvals" ? (
        <ApprovalQueuePanel
          drafts={detail.drafts}
          assets={detail.assets}
          reviewer={reviewer}
          busyKey={busyKey}
          selectedDraftId={selectedDraftId}
          onSelectDraft={onSelectDraft}
          onOpenAsset={onOpenAsset}
          onApprove={onApprove}
          onReject={onReject}
        />
      ) : null}

      {activeTab === "video" ? (
        <VideoScreeningPanel
          assets={detail.assets}
          highlightedAssetId={highlightedAssetId}
          onSelectDraft={(draftId) => {
            onSelectDraft(draftId);
            onTabChange("approvals");
          }}
        />
      ) : null}

      {activeTab === "overview" ? <OverviewTasksPanel detail={detail} /> : null}

      {activeTab === "prospecting" ? (
        <ProspectingPanel
          key={detail.productId}
          detail={detail}
          client={prospecting.client}
          reviewer={reviewer}
          view={prospecting.view?.productId === detail.productId ? prospecting.view : null}
          error={prospecting.error}
          busy={busyKey !== null}
          onSocialBusy={prospecting.socialBusy}
          onSync={(input) => void prospecting.sync(detail, input)}
        />
      ) : null}

      {activeTab === "meta" ? (
        <MetaCuaPanel
          key={detail.productId}
          snapshot={detail.metaCua?.productId === detail.productId ? detail.metaCua : fallbackMetaSnapshot(detail.productId)}
          accounts={detail.accounts}
          reviewer={reviewer}
          busyKey={busyKey}
          onApproveTriage={onApproveMetaTriage}
          onDismissTriage={onDismissMetaTriage}
          onGenerateHandoffLink={onGenerateMetaHandoffLink}
          onOpenAction={(actionId) => {
            onSelectDraft(actionId);
            onTabChange("approvals");
          }}
        />
      ) : null}
    </div>
  );
}

function ConsoleBanners({
  notice,
  lockdown,
  onDismiss,
}: {
  notice: { tone: "ok" | "error"; text: string } | null;
  lockdown: ConsoleBootstrap["lockdown"];
  onDismiss: () => void;
}) {
  return (
    <>
      {notice ? (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={
            notice.tone === "error"
              ? "flex items-center justify-between gap-3 rounded-lg border border-destructive bg-destructive-wash px-4 py-3 text-xs font-medium text-destructive"
              : "flex items-center justify-between gap-3 rounded-lg border border-ok/40 bg-ok-wash px-4 py-3 text-xs font-medium text-ok"
          }
        >
          <span>{notice.text}</span>
          <button type="button" onClick={onDismiss} className="rounded border border-current/25 px-2 py-0.5 text-xs">
            Dismiss
          </button>
        </div>
      ) : null}

      {lockdown?.locked ? (
        <div role="alert" className="rounded-lg border border-destructive bg-destructive-wash px-4 py-3 text-xs text-destructive">
          <strong className="font-semibold">Global workspace lockdown active.</strong> Locked by{" "}
          <span className="font-mono">{lockdown.reviewer}</span> at{" "}
          <span className="font-mono">{formatTimestamp(lockdown.at)}</span>. All outbound execution and campaign mutations are halted until unlocked.
        </div>
      ) : null}
    </>
  );
}

function createMetaCuaHandlers({
  activeProductId,
  reviewer,
  safetyReason,
  isPaused,
  isLocked,
  refreshProspecting,
  client,
  setBusyKey,
  setNotice,
  applyMutationResult,
}: {
  activeProductId: string | null;
  reviewer: string;
  safetyReason: string;
  isPaused: boolean;
  isLocked: boolean;
  refreshProspecting?: (detail: ProductDetail) => Promise<void>;
  client: ConsoleClient;
  setBusyKey: (value: string | null) => void;
  setNotice: (value: { tone: "ok" | "error"; text: string } | null) => void;
  applyMutationResult: (
    result: { detail: ProductDetail; portfolio: PortfolioSummary; lockdown: ConsoleBootstrap["lockdown"] },
    message: string,
  ) => void;
}) {
  const handleApproveMetaTriage = async (
    item: MetaTriageItem,
    options: { createAction: boolean; accountId?: string },
  ) => {
    if (!activeProductId || !item.draftFingerprint) return;
    setBusyKey(`meta-approve:${item.id}`);
    setNotice(null);
    try {
      const result = await client.approveMetaTriage(activeProductId, item.id, {
        draftFingerprint: item.draftFingerprint,
        reviewer,
        createAction: options.createAction,
        accountId: options.accountId,
      });
      const queuedNote = result.createdActionId ? ` · queued action ${result.createdActionId}` : "";
      applyMutationResult(result, `Approved triage ${item.id}${queuedNote} (fingerprint verified · 0 live sends)`);
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "Triage approval refused" });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDismissMetaTriage = async (
    item: MetaTriageItem,
    options: { suppressAuthor: boolean; reason: string },
  ) => {
    if (!activeProductId || !item.draftFingerprint) return;
    setBusyKey(options.suppressAuthor ? `meta-stop:${item.id}` : `meta-dismiss:${item.id}`);
    setNotice(null);
    try {
      const result = await client.dismissMetaTriage(activeProductId, item.id, {
        draftFingerprint: item.draftFingerprint,
        reviewer,
        reason: options.reason,
        suppressAuthor: options.suppressAuthor,
      });
      applyMutationResult(
        result,
        options.suppressAuthor
          ? `Dismissed ${item.id} and added author to global STOP`
          : `Dismissed triage ${item.id} in ledger`,
      );
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "Triage dismissal refused" });
    } finally {
      setBusyKey(null);
    }
  };

  const handleGenerateMetaHandoffLink = async (
    input: GenerateMetaHandoffInput,
  ): Promise<MetaHandoffLinkPreview | null> => {
    if (!activeProductId) return null;
    setBusyKey("meta-handoff");
    setNotice(null);
    try {
      const result = await client.generateMetaHandoffLink(activeProductId, input);
      setNotice({
        tone: "ok",
        text: `Generated zero-PII 1-tap handoff link for ${result.link.domain} (${result.link.city.toUpperCase()})`,
      });
      return result.link;
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to generate handoff link" });
      return null;
    } finally {
      setBusyKey(null);
    }
  };

  const handleApproveGojiberryItem = async (item: GojiberryApprovalItem) => {
    if (!activeProductId || !client.approveGojiberryItem) return;
    setBusyKey(`gojiberry-approve:${item.id}`);
    setNotice(null);
    try {
      const result = await client.approveGojiberryItem(activeProductId, item.kind, item.id, item.fingerprint, reviewer);
      applyMutationResult(result, `Approved ${item.title} (SHA-256 verified · 0 live sends)`);
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "Approval refused" });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSkipGojiberryItem = async (item: GojiberryApprovalItem) => {
    if (!activeProductId || !client.skipGojiberryItem) return;
    setBusyKey(`gojiberry-skip:${item.id}`);
    setNotice(null);
    try {
      const result = await client.skipGojiberryItem(
        activeProductId,
        item.kind,
        item.id,
        item.fingerprint,
        reviewer,
        "Skipped via Operator Console",
      );
      applyMutationResult(result, `Skipped ${item.title} in ledger`);
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "Skip refused" });
    } finally {
      setBusyKey(null);
    }
  };

  const handleApproveDraft = async (draft: DraftAction) => {
    if (!activeProductId) return;
    setBusyKey(`approve:${draft.id}`);
    setNotice(null);
    try {
      const result = await client.approveDraft(activeProductId, draft.id, draft.fingerprint, reviewer);
      applyMutationResult(result, `Approved ${draft.id} (fingerprint verified · 0 live sends)`);
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "Approval refused" });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRejectDraft = async (draft: DraftAction, reason: string) => {
    if (!activeProductId) return;
    setBusyKey(`reject:${draft.id}`);
    setNotice(null);
    try {
      const result = await client.rejectDraft(activeProductId, draft.id, draft.fingerprint, reviewer, reason);
      applyMutationResult(result, `Held / cancelled ${draft.id} in ledger`);
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "Rejection refused" });
    } finally {
      setBusyKey(null);
    }
  };

  const handleTogglePause = async () => {
    if (!activeProductId) return;
    const op = isPaused ? "resume" : "pause";
    setBusyKey(`product-${op}`);
    setNotice(null);
    try {
      const result = isPaused
        ? await client.resumeProduct(activeProductId, safetyReason)
        : await client.pauseProduct(activeProductId, safetyReason);
      applyMutationResult(result, isPaused ? `Resumed ${activeProductId}` : `Paused ${activeProductId} in ledger`);
      await refreshProspecting?.(result.detail);
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to change product pause state" });
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleLockdown = async () => {
    const op = isLocked ? "unlock" : "lockdown";
    setBusyKey(`workspace-${op}`);
    setNotice(null);
    try {
      const result = isLocked
        ? await client.unlockWorkspace(safetyReason, reviewer, activeProductId ?? undefined)
        : await client.lockdownWorkspace(safetyReason, reviewer, activeProductId ?? undefined);
      applyMutationResult(result, isLocked ? "Workspace lockdown lifted" : "Global workspace lockdown engaged");
      await refreshProspecting?.(result.detail);
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to update workspace lockdown" });
    } finally {
      setBusyKey(null);
    }
  };

  return {
    handleApproveMetaTriage,
    handleDismissMetaTriage,
    handleGenerateMetaHandoffLink,
    handleApproveGojiberryItem,
    handleSkipGojiberryItem,
    handleApproveDraft,
    handleRejectDraft,
    handleTogglePause,
    handleToggleLockdown,
  };
}

export function OperatorConsole({
  initialBootstrap,
  initialProduct,
  initialPlaybooks,
  defaultView,
  client,
  onShowDemo,
}: OperatorConsoleProps) {
  const [bootstrap, setBootstrap] = useState(initialBootstrap);
  const [detail, setDetail] = useState(initialProduct);
  const activeProductId = detail?.productId ?? null;
  const hqProduct = hqProductOf(bootstrap, detail);
  const [viewMode, setViewMode] = useState<"hq" | "classic">(
    defaultView ?? (hqProduct && (hqProduct.gojiberry.hasData || !bootstrap.mode.simulated) ? "hq" : "classic"),
  );
  const [activeTab, setActiveTab] = useState<ConsoleTab>(
    hqProduct?.gojiberry.hasData ? "pipeline" : initialProduct?.drafts.length ? "approvals" : "overview",
  );
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(
    initialProduct?.drafts[0]?.id ?? null,
  );
  const [highlightedAssetId, setHighlightedAssetId] = useState<string | null>(null);
  const [reviewer, setReviewer] = useState<string>(bootstrap.mode.simulated ? REVIEWERS[0] : "local-console-operator");
  const [safetyReason, setSafetyReason] = useState<string>(SAFETY_REASONS[0]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const prospecting = useProspecting(client, setBusyKey);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const isLocked = Boolean(bootstrap.lockdown?.locked);
  const isPaused = Boolean(detail?.paused);
  const isArmed = Boolean(detail?.armed);
  const pendingDraftCount = detail?.drafts.filter((draft) => draft.phase === "Draft").length ?? 0;
  const pendingTriageCount = detail && detail.metaCua?.productId === detail.productId
    ? detail.metaCua.triageCounts.pendingApproval : 0;
  const configuredProviders = bootstrap.connections.providers.filter((provider) =>
    provider.checks.some((check) => check.state === "configured"),
  ).length;

  const loadDetail = async (productId: string, ledger: ConsoleBootstrap) => {
    const next = await client.loadProduct(productId);
    if (next.productId !== productId || next.mode.simulated !== ledger.mode.simulated) {
      throw new Error("Check the selected project and ledger mode.");
    }
    return next;
  };

  const selectProduct = async (productId: string) => {
    setBusyKey(`product:${productId}`);
    setNotice(null);
    try {
      const nextDetail = await loadDetail(productId, bootstrap);
      if (productId !== detail?.productId && new URLSearchParams(location.search).has("hq")) {
        history.replaceState(history.state, "", projectLink(productId, {}, true));
      }
      setDetail(nextDetail);
      setSelectedDraftId(nextDetail.drafts[0]?.id ?? null);
      setHighlightedAssetId(null);
      if (activeTab === "prospecting") await prospecting.sync(nextDetail);
      if (
        (nextDetail.drafts.length === 0 && activeTab === "approvals") ||
        (nextDetail.assets.length === 0 && activeTab === "video")
      ) {
        setActiveTab("overview");
      }
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to load product" });
    } finally {
      setBusyKey(null);
    }
  };

  const refreshAll = async () => {
    setBusyKey("refresh");
    setNotice(null);
    try {
      const nextBootstrap = await client.loadBootstrap();
      const targetId = activeProductId ?? nextBootstrap.defaultProductId;
      const nextDetail = targetId ? await loadDetail(targetId, nextBootstrap) : null;
      setBootstrap(nextBootstrap);
      setDetail(nextDetail);
      if (nextDetail && activeTab === "prospecting") await prospecting.sync(nextDetail);
      setNotice({ tone: "ok", text: "Ledger refreshed from SQLite" });
      return true;
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to refresh ledger" });
      return false;
    } finally {
      setBusyKey(null);
    }
  };

  const refreshConnections = async () => {
    setBusyKey("connections");
    try {
      const data = await client.loadConnections();
      setBootstrap((prev) => ({
        ...prev,
        connections: data.connections,
        suppressions: data.suppressions,
      }));
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to inspect connections" });
    } finally {
      setBusyKey(null);
    }
  };

  const applyMutationResult = (
    result: { detail: ProductDetail; portfolio: PortfolioSummary; lockdown: ConsoleBootstrap["lockdown"] },
    message: string,
  ) => {
    if ((activeProductId && result.detail.productId !== activeProductId) || result.detail.mode.simulated !== bootstrap.mode.simulated) {
      throw new Error("The ledger changed. Refresh before continuing.");
    }
    setDetail(result.detail);
    setBootstrap((prev) => ({
      ...prev,
      portfolio: result.portfolio,
      lockdown: result.lockdown,
      suppressions: result.detail.suppressions,
    }));
    setNotice({ tone: "ok", text: message });
  };

  const {
    handleApproveMetaTriage,
    handleDismissMetaTriage,
    handleGenerateMetaHandoffLink,
    handleApproveGojiberryItem,
    handleSkipGojiberryItem,
    handleApproveDraft,
    handleRejectDraft,
    handleTogglePause,
    handleToggleLockdown,
  } = createMetaCuaHandlers({
    activeProductId,
    reviewer,
    safetyReason,
    isPaused,
    isLocked,
    refreshProspecting: activeTab === "prospecting" ? prospecting.sync : undefined,
    client,
    setBusyKey,
    setNotice,
    applyMutationResult,
  });

  if (viewMode === "hq" && hqProduct) {
    const patchGojiberry = (patch: Partial<HqProduct["gojiberry"]>, productId = hqProduct.productId) =>
      setDetail((prev) => (prev?.gojiberry && prev.productId === productId ? { ...prev, gojiberry: { ...prev.gojiberry, ...patch } } : prev));
    return (
      <CleanHqConsole
        bootstrap={bootstrap}
        detail={hqProduct}
        playbooks={initialPlaybooks ?? null}
        busyKey={busyKey}
        notice={notice}
        client={client}
        onSelectProduct={(productId) => void selectProduct(productId)}
        onRefresh={refreshAll}
        onApproveGojiberryItem={(item) => void handleApproveGojiberryItem(item)}
        onSkipGojiberryItem={(item) => void handleSkipGojiberryItem(item)}
        onUpdateAccounts={(accountRoster) => patchGojiberry({ accountRoster })}
        onUpdateTriageItems={(triageItems, id) => patchGojiberry({ triageItems }, id)}
        onUpdateLiveActivity={(liveActivity, id) => patchGojiberry({ liveActivity }, id)}
        onDismissNotice={() => setNotice(null)}
        onSetNotice={setNotice}
        onSetBusyKey={setBusyKey}
        onOpenClassic={() => setViewMode("classic")}
      />
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <ConsoleHeader
        bootstrap={bootstrap}
        activeProductId={activeProductId}
        isArmed={isArmed}
        isPaused={isPaused}
        isLocked={isLocked}
        configuredProviders={configuredProviders}
        reviewer={reviewer}
        safetyReason={safetyReason}
        busyKey={busyKey}
        onReviewerChange={setReviewer}
        onSafetyReasonChange={setSafetyReason}
        onTogglePause={() => void handleTogglePause()}
        onToggleLockdown={() => void handleToggleLockdown()}
        onOpenDrawer={() => setDrawerOpen(true)}
        onRefresh={() => void refreshAll()}
        onOpenCleanHq={hqProduct ? () => setViewMode("hq") : undefined}
        onShowDemo={onShowDemo}
      />

      <main aria-label="AutoGTM Operator Console" className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        <div className="sr-only">
          <h1>AutoGTM Operator Console</h1>
        </div>

        <ConsoleBanners
          notice={notice}
          lockdown={bootstrap.lockdown}
          onDismiss={() => setNotice(null)}
        />

        <PortfolioSwitcher
          busy={busyKey !== null}
          portfolio={bootstrap.portfolio}
          activeProductId={activeProductId}
          onSelectProduct={(productId) => void selectProduct(productId)}
        />

        {detail ? (
          <ConsoleViewTabs
            detail={detail}
            gojiberry={hqProduct?.gojiberry}
            prospecting={prospecting}
            activeTab={activeTab === "pipeline" && !hqProduct ? "overview" : activeTab}
            pendingDraftCount={pendingDraftCount}
            pendingTriageCount={pendingTriageCount}
            reviewer={reviewer}
            busyKey={busyKey}
            selectedDraftId={selectedDraftId}
            highlightedAssetId={highlightedAssetId}
            onTabChange={setActiveTab}
            onSelectDraft={setSelectedDraftId}
            onOpenAsset={(assetId) => {
              setHighlightedAssetId(assetId);
              setActiveTab("video");
            }}
            onApprove={(draft) => void handleApproveDraft(draft)}
            onReject={(draft, reason) => void handleRejectDraft(draft, reason)}
            onApproveMetaTriage={(item, opts) => void handleApproveMetaTriage(item, opts)}
            onDismissMetaTriage={(item, opts) => void handleDismissMetaTriage(item, opts)}
            onGenerateMetaHandoffLink={handleGenerateMetaHandoffLink}
            onApproveGojiberryItem={(item) => void handleApproveGojiberryItem(item)}
            onSkipGojiberryItem={(item) => void handleSkipGojiberryItem(item)}
          />
        ) : (
          <section className="rounded-panel border border-border bg-card p-8 text-center text-sm text-muted-foreground shadow-sm">
            Select a product above to inspect its ledger state.
          </section>
        )}
      </main>

      <ConnectionsDrawer
        open={drawerOpen}
        connections={bootstrap.connections}
        suppressions={bootstrap.suppressions}
        optOuts={detail?.optOuts ?? []}
        onClose={() => setDrawerOpen(false)}
        onRefresh={() => void refreshConnections()}
      />
    </div>
  );
}
