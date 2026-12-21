import { useState } from "react";
import { ApprovalQueuePanel } from "./ApprovalQueuePanel.tsx";
import { ConnectionsDrawer } from "./ConnectionsDrawer.tsx";
import { compactPath, formatTimestamp } from "./format.ts";
import { OverviewTasksPanel } from "./OverviewTasksPanel.tsx";
import {
  type ConsoleBootstrap,
  type ConsoleClient,
  type DraftAction,
  type PortfolioSummary,
  type ProductDetail,
} from "./types.ts";
import { VideoScreeningPanel } from "./VideoScreeningPanel.tsx";

const REVIEWERS = ["nubs-operator", "local-console-operator", "qa-reviewer"] as const;
const SAFETY_REASONS = [
  "Operator precautionary pause",
  "Emergency lockdown — hold all pending actions",
  "Hold during provider credential rotation",
  "Rehearsal safety check",
] as const;

type ConsoleTab = "approvals" | "video" | "overview";

export interface OperatorConsoleProps {
  initialBootstrap: ConsoleBootstrap;
  initialProduct: ProductDetail | null;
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
            <select
              aria-label="Operator reviewer"
              value={reviewer}
              onChange={(event) => onReviewerChange(event.target.value)}
              className="rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground"
            >
              {REVIEWERS.map((name) => (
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

function PortfolioSwitcher({
  portfolio,
  activeProductId,
  onSelectProduct,
}: {
  portfolio: PortfolioSummary;
  activeProductId: string | null;
  onSelectProduct: (productId: string) => void;
}) {
  return (
    <section aria-label="Portfolio switcher" className="space-y-3">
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
                  <span className="rounded-full border border-border bg-secondary px-2 py-0.5 font-mono text-xs text-secondary-foreground">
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
                <p className="mt-2 text-xs text-foreground">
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
  activeTab,
  pendingDraftCount,
  reviewer,
  busyKey,
  selectedDraftId,
  highlightedAssetId,
  onTabChange,
  onSelectDraft,
  onOpenAsset,
  onApprove,
  onReject,
}: {
  detail: ProductDetail;
  activeTab: ConsoleTab;
  pendingDraftCount: number;
  reviewer: string;
  busyKey: string | null;
  selectedDraftId: string | null;
  highlightedAssetId: string | null;
  onTabChange: (tab: ConsoleTab) => void;
  onSelectDraft: (draftId: string) => void;
  onOpenAsset: (assetId: string) => void;
  onApprove: (draft: DraftAction) => void;
  onReject: (draft: DraftAction, reason: string) => void;
}) {
  return (
    <div className="space-y-4">
      <nav
        aria-label="Console views"
        className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3"
      >
        <div className="flex flex-wrap items-center gap-2">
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
            Overview & Tasks ({detail.tasks.length})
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

export function OperatorConsole({
  initialBootstrap,
  initialProduct,
  client,
  onShowDemo,
}: OperatorConsoleProps) {
  const [bootstrap, setBootstrap] = useState<ConsoleBootstrap>(initialBootstrap);
  const [detail, setDetail] = useState<ProductDetail | null>(initialProduct);
  const [activeProductId, setActiveProductId] = useState<string | null>(
    initialProduct?.productId ?? initialBootstrap.defaultProductId,
  );
  const [activeTab, setActiveTab] = useState<ConsoleTab>(
    (initialProduct?.drafts.length ?? 0) > 0 ? "approvals" : "overview",
  );
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(
    initialProduct?.drafts[0]?.id ?? null,
  );
  const [highlightedAssetId, setHighlightedAssetId] = useState<string | null>(null);
  const [reviewer, setReviewer] = useState<string>(REVIEWERS[0]);
  const [safetyReason, setSafetyReason] = useState<string>(SAFETY_REASONS[0]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const isLocked = Boolean(bootstrap.lockdown?.locked);
  const isPaused = Boolean(detail?.paused);
  const isArmed = Boolean(detail?.armed);
  const pendingDraftCount = detail?.drafts.filter((draft) => draft.phase === "Draft").length ?? 0;
  const configuredProviders = bootstrap.connections.providers.filter((provider) =>
    provider.checks.some((check) => check.state === "configured"),
  ).length;

  const selectProduct = async (productId: string) => {
    setBusyKey(`product:${productId}`);
    setNotice(null);
    try {
      const nextDetail = await client.loadProduct(productId);
      setActiveProductId(productId);
      setDetail(nextDetail);
      setSelectedDraftId(nextDetail.drafts[0]?.id ?? null);
      setHighlightedAssetId(null);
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
      setBootstrap(nextBootstrap);
      const targetId = activeProductId ?? nextBootstrap.defaultProductId;
      if (targetId) {
        const nextDetail = await client.loadProduct(targetId);
        setActiveProductId(targetId);
        setDetail(nextDetail);
      }
      setNotice({ tone: "ok", text: "Ledger refreshed from SQLite" });
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to refresh ledger" });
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
    setDetail(result.detail);
    setBootstrap((prev) => ({
      ...prev,
      portfolio: result.portfolio,
      lockdown: result.lockdown,
      suppressions: result.detail.suppressions,
    }));
    setNotice({ tone: "ok", text: message });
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
      applyMutationResult(
        result,
        isPaused ? `Resumed ${activeProductId}` : `Paused ${activeProductId} in ledger`,
      );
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
        ? await client.unlockWorkspace(safetyReason, reviewer)
        : await client.lockdownWorkspace(safetyReason, reviewer);
      applyMutationResult(
        result,
        isLocked ? "Workspace lockdown lifted" : "Global workspace lockdown engaged",
      );
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "Failed to update workspace lockdown" });
    } finally {
      setBusyKey(null);
    }
  };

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
          portfolio={bootstrap.portfolio}
          activeProductId={activeProductId}
          onSelectProduct={(productId) => void selectProduct(productId)}
        />

        {detail ? (
          <ConsoleViewTabs
            detail={detail}
            activeTab={activeTab}
            pendingDraftCount={pendingDraftCount}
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
