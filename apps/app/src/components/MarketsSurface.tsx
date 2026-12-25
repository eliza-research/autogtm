// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import { Input } from "@autogtm/design-system";
import { useState } from "react";
import { DEFAULT_STAGES } from "../data/demo-data.ts";
import type {
  MarketItem,
  MarketStatus,
  ProjectData,
  WorkbookAccount,
  WorkbookFilterState,
  WorkbookPage,
} from "../data/types.ts";
import { EnrichmentRunsBar, RadialRing, ReadinessBar } from "./charts.tsx";
import { AvatarChip, ChannelBadge, OrgEmblem } from "./icons.tsx";

export interface MarketsSurfaceProps {
  readonly project: ProjectData;
  readonly multiPipelineOn: boolean;
  readonly workbookPage: WorkbookPage;
  readonly workbookFilter: WorkbookFilterState;
  readonly workbookLoading: boolean;
  readonly onUpdateWorkbookFilter: (patch: Partial<WorkbookFilterState>) => void;
  readonly onSelectAccount: (account: WorkbookAccount) => void;
  readonly onOpenEnrichModal: () => void;
  readonly onOpenClaimsDrawer: () => void;
  readonly onOpenAddTarget: () => void;
  readonly onAddMarket: (input: { readonly name: string; readonly pipeline: string; readonly status: MarketStatus; readonly icpSummary: string }) => void;
  readonly onSetMarketStatus: (segmentId: string, status: MarketStatus, reason?: string) => void;
}

function readinessTone(readiness: WorkbookAccount["readiness"]): string {
  if (readiness === "Ready") return "bg-ok-wash text-ok";
  if (readiness === "Enriching") return "bg-accent text-info";
  if (readiness === "Held") return "bg-warn-wash text-warn";
  return "bg-destructive-wash text-destructive";
}

function marketStatusTone(status: MarketStatus): string {
  if (status === "active") return "bg-ok-wash text-ok";
  if (status === "testing") return "bg-accent text-primary";
  if (status === "paused") return "bg-warn-wash text-warn";
  return "bg-muted text-muted-foreground";
}

interface MarketCardProps {
  readonly market: MarketItem;
  readonly selected: boolean;
  readonly ignoringId: string | null;
  readonly ignoreReason: string;
  readonly onToggleFilter: () => void;
  readonly onActivate: () => void;
  readonly onPause: () => void;
  readonly onStartIgnore: () => void;
  readonly onChangeReason: (val: string) => void;
  readonly onConfirmIgnore: () => void;
  readonly onCancelIgnore: () => void;
}

function MarketCard({
  market,
  selected,
  ignoringId,
  ignoreReason,
  onToggleFilter,
  onActivate,
  onPause,
  onStartIgnore,
  onChangeReason,
  onConfirmIgnore,
  onCancelIgnore,
}: MarketCardProps) {
  const denom = Math.max(market.readyCount + market.heldCount, market.orgsCount, 1);
  const readyPct = Math.round((market.readyCount / denom) * 100);
  const heldPct = Math.min(100 - readyPct, Math.round((market.heldCount / denom) * 100));
  const isIgnoring = ignoringId === market.id;

  return (
    <article
      className={`flex flex-col gap-2.5 rounded-xl border p-3.5 shadow-sm transition-colors ${
        selected ? "border-primary bg-accent" : "border-border bg-card"
      }`}
    >
      <button type="button" onClick={onToggleFilter} className="flex flex-col gap-2 text-left">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold">{market.name}</div>
            <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">{market.pipeline}</div>
          </div>
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${marketStatusTone(market.status)}`}>
            {market.status}
          </span>
        </div>

        {market.icpSummary && (
          <p className="line-clamp-2 text-[11px] text-muted-foreground">{market.icpSummary}</p>
        )}

        <div className="flex h-2 overflow-hidden rounded-full bg-muted">
          {market.readyCount > 0 && <div style={{ width: `${readyPct}%`, background: "var(--ok)" }} />}
          {market.heldCount > 0 && <div style={{ width: `${heldPct}%`, background: "var(--warn)" }} />}
        </div>

        <div className="grid grid-cols-2 gap-1 font-mono text-[11px] text-muted-foreground">
          <span>{market.orgsCount.toLocaleString()} orgs</span>
          <span className="text-ok">{market.readyCount.toLocaleString()} ready</span>
          <span>{market.heldCount.toLocaleString()} held</span>
          <span>{market.draftsCount.toLocaleString()} drafts</span>
        </div>
      </button>

      {isIgnoring ? (
        <div className="flex flex-col gap-1.5 border-t border-border pt-2">
          <Input
            type="text"
            aria-label={`Reason for ignoring ${market.name}`}
            value={ignoreReason}
            onChange={(e) => onChangeReason(e.target.value)}
            placeholder="Reason (e.g. Low ACV / wrong buyer)"
            className="w-full rounded-md border border-input bg-background px-2 py-1 text-xs"
          />
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={onCancelIgnore}
              className="rounded-md border border-input bg-card px-2 py-0.5 text-[11px] font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onConfirmIgnore}
              className="rounded-md bg-destructive px-2 py-0.5 text-[11px] font-semibold text-destructive-foreground"
            >
              Confirm Ignore
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-border pt-2">
          {market.status !== "active" ? (
            <button
              type="button"
              onClick={onActivate}
              className="rounded-md bg-ok-wash px-2 py-0.5 text-[11px] font-semibold text-ok hover:opacity-85"
            >
              Activate
            </button>
          ) : (
            <button
              type="button"
              onClick={onPause}
              className="rounded-md bg-warn-wash px-2 py-0.5 text-[11px] font-semibold text-warn hover:opacity-85"
            >
              Pause
            </button>
          )}
          <button
            type="button"
            onClick={onStartIgnore}
            className="ml-auto rounded-md border border-input bg-card px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-destructive-wash hover:text-destructive"
          >
            Ignore
          </button>
        </div>
      )}
    </article>
  );
}

function WorkbookTableSection({
  project,
  multiPipelineOn,
  workbookPage,
  workbookFilter,
  workbookLoading,
  selectedMarket,
  onUpdateWorkbookFilter,
  onSelectAccount,
  onOpenAddTarget,
}: {
  readonly project: ProjectData;
  readonly multiPipelineOn: boolean;
  readonly workbookPage: WorkbookPage;
  readonly workbookFilter: WorkbookFilterState;
  readonly workbookLoading: boolean;
  readonly selectedMarket: MarketItem | null;
  readonly onUpdateWorkbookFilter: (patch: Partial<WorkbookFilterState>) => void;
  readonly onSelectAccount: (account: WorkbookAccount) => void;
  readonly onOpenAddTarget: () => void;
}) {
  const allStages = [...new Set([...DEFAULT_STAGES, ...project.tracks.flatMap((t) => t.stages)])];
  const rangeStart = workbookPage.total === 0 ? 0 : (workbookPage.page - 1) * workbookPage.limit + 1;
  const rangeEnd = Math.min(workbookPage.total, workbookPage.page * workbookPage.limit);

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold">Workbook</h2>
          <span className="rounded-full bg-secondary px-2 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground">
            {workbookPage.total.toLocaleString()}
          </span>
          {selectedMarket && (
            <button
              type="button"
              onClick={() => onUpdateWorkbookFilter({ segmentId: null, page: 1 })}
              className="inline-flex items-center gap-1 rounded-full bg-accent px-2.5 py-0.5 text-[11px] font-semibold text-primary"
            >
              <span>Market: {selectedMarket.name}</span>
              <span aria-hidden="true">×</span>
            </button>
          )}
          {workbookLoading && (
            <span className="font-mono text-[11px] text-muted-foreground">Querying SQLite…</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="search"
            aria-label="Filter workbook"
            value={workbookFilter.q}
            onChange={(e) => onUpdateWorkbookFilter({ q: e.target.value, page: 1 })}
            placeholder="Search org, domain, or contact"
            className="rounded-md border border-input bg-background px-2.5 py-1 text-xs"
          />
          <select
            aria-label="Filter by stage"
            value={workbookFilter.stage}
            onChange={(e) => onUpdateWorkbookFilter({ stage: e.target.value, page: 1 })}
            className="rounded-md border border-input bg-background px-2 py-1 text-xs"
          >
            <option value="all">All stages</option>
            {allStages.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
          {(["all", "Ready", "Held", "Enriching", "STOP"] as const).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => onUpdateWorkbookFilter({ readiness: status, page: 1 })}
              className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                workbookFilter.readiness === status
                  ? "bg-primary text-primary-foreground"
                  : "bg-secondary text-muted-foreground hover:bg-accent"
              }`}
            >
              {status === "all" ? "All" : status}
            </button>
          ))}
          <button
            type="button"
            onClick={onOpenAddTarget}
            className="rounded-md border border-input bg-card px-2.5 py-1 text-xs font-semibold hover:bg-accent"
          >
            + Add Target
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-border text-[11px] font-semibold text-muted-foreground">
              <th className="py-2 pr-3">Organization</th>
              <th className="py-2 pr-3">Contact</th>
              <th className="py-2 pr-3">{multiPipelineOn ? "Tracks & Stage" : "Stage"}</th>
              <th className="py-2 pr-3">Fit</th>
              <th className="py-2 pr-3">Channels</th>
              <th className="py-2 pr-3">Status</th>
              <th className="py-2">Lease</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {workbookPage.items.length > 0 ? (
              workbookPage.items.map((row) => (
                <tr
                  key={row.id}
                  onClick={() => onSelectAccount(row)}
                  className="cursor-pointer transition-colors hover:bg-secondary"
                >
                  <td className="py-2.5 pr-3">
                    <div className="flex items-center gap-2">
                      <OrgEmblem name={row.org} />
                      <div className="min-w-0">
                        <div className="truncate font-semibold">{row.org}</div>
                        <div className="truncate font-mono text-[11px] text-muted-foreground">{row.domain}</div>
                      </div>
                    </div>
                  </td>
                  <td className="py-2.5 pr-3">
                    <div className="font-medium">{row.contact}</div>
                    <div className="truncate text-[11px] text-muted-foreground">{row.email ?? row.role}</div>
                  </td>
                  <td className="py-2.5 pr-3">
                    <div className="flex flex-wrap gap-1">
                      {multiPipelineOn && row.pipelines.length > 0 ? (
                        row.pipelines.map((pipe) => (
                          <span key={pipe.entryId} className="rounded-full bg-accent px-2 py-0.5 text-[11px] font-medium text-primary">
                            {pipe.pipelineSlug} · {pipe.stage}
                          </span>
                        ))
                      ) : (
                        <span className="rounded-full bg-secondary px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                          {row.stage ?? "unassigned"}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-2.5 pr-3">
                    <RadialRing
                      value={row.score}
                      max={100}
                      tone={row.score >= 85 ? "ok" : row.score >= 65 ? "primary" : "warn"}
                      size={32}
                    />
                  </td>
                  <td className="py-2.5 pr-3">
                    <div className="flex items-center gap-1">
                      {row.socials.length > 0 ? (
                        row.socials.map((ch) => <ChannelBadge key={ch} kind={ch} size={17} />)
                      ) : (
                        <span className="text-[11px] text-muted-foreground">—</span>
                      )}
                    </div>
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${readinessTone(row.readiness)}`}>
                      {row.holdCode ? `${row.readiness} · ${row.holdCode}` : row.readiness}
                    </span>
                  </td>
                  <td className="py-2.5">
                    {row.leaseOwner ? (
                      <div className="inline-flex items-center gap-1.5">
                        <AvatarChip name={row.leaseOwner} />
                        <span className="text-[11px] text-muted-foreground">{row.leaseOwner}</span>
                      </div>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">Open</span>
                    )}
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={7} className="py-8 text-center text-xs text-muted-foreground">
                  No matching organizations found for these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs">
        <span className="font-mono text-muted-foreground">
          {workbookPage.total > 0
            ? `Showing ${rangeStart.toLocaleString()}–${rangeEnd.toLocaleString()} of ${workbookPage.total.toLocaleString()}`
            : "0 results"}
        </span>
        <div className="flex items-center gap-2">
          <span className="font-mono text-muted-foreground">
            Page {workbookPage.totalPages === 0 ? 0 : workbookPage.page} of {workbookPage.totalPages}
          </span>
          <button
            type="button"
            disabled={workbookPage.page <= 1}
            onClick={() => onUpdateWorkbookFilter({ page: Math.max(1, workbookPage.page - 1) })}
            className="rounded-md border border-input bg-card px-2.5 py-1 font-medium hover:bg-secondary disabled:opacity-40"
          >
            Prev
          </button>
          <button
            type="button"
            disabled={workbookPage.totalPages === 0 || workbookPage.page >= workbookPage.totalPages}
            onClick={() => onUpdateWorkbookFilter({ page: workbookPage.page + 1 })}
            className="rounded-md border border-input bg-card px-2.5 py-1 font-medium hover:bg-secondary disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>
    </section>
  );
}

export function MarketsSurface({
  project,
  multiPipelineOn,
  workbookPage,
  workbookFilter,
  workbookLoading,
  onUpdateWorkbookFilter,
  onSelectAccount,
  onOpenEnrichModal,
  onOpenClaimsDrawer,
  onOpenAddTarget,
  onAddMarket,
  onSetMarketStatus,
}: MarketsSurfaceProps) {
  const [showAddMarket, setShowAddMarket] = useState(false);
  const [showIgnored, setShowIgnored] = useState(false);
  const [ignoringId, setIgnoringId] = useState<string | null>(null);
  const [ignoreReason, setIgnoreReason] = useState("");
  const [newName, setNewName] = useState("");
  const [newPipeline, setNewPipeline] = useState(project.activeTrack ?? project.tracks[0]?.slug ?? "default");
  const [newStatus, setNewStatus] = useState<MarketStatus>("testing");
  const [newIcp, setNewIcp] = useState("");

  const activeMarkets = project.markets.filter((m) => m.status !== "ignored");
  const ignoredMarkets = project.markets.filter((m) => m.status === "ignored");
  const selectedMarket = workbookFilter.segmentId
    ? project.markets.find((m) => m.id === workbookFilter.segmentId) ?? null
    : null;

  const handleCreateMarket = () => {
    const clean = newName.trim();
    if (!clean) return;
    onAddMarket({
      name: clean,
      pipeline: newPipeline || project.tracks[0]?.slug || "default",
      status: newStatus,
      icpSummary: newIcp.trim(),
    });
    setNewName("");
    setNewIcp("");
    setShowAddMarket(false);
  };

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">Target Markets</h2>
            <span className="rounded-full bg-secondary px-2 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground">
              {activeMarkets.length} active/testing
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenClaimsDrawer}
              className="rounded-lg border border-input bg-card px-3 py-1.5 text-xs font-semibold hover:bg-secondary"
            >
              Claims Register ({project.claims.length})
            </button>
            <button
              type="button"
              onClick={() => setShowAddMarket((v) => !v)}
              className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground"
            >
              {showAddMarket ? "Cancel" : "+ Add Market"}
            </button>
          </div>
        </div>

        {showAddMarket && (
          <div className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-secondary p-3 md:grid-cols-12">
            <Input
              type="text"
              aria-label="Market name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Market name (e.g. Series B BioAI Labs)"
              className="rounded-md border border-input bg-card px-2.5 py-1.5 text-xs md:col-span-4"
            />
            <select
              aria-label="Market track"
              value={newPipeline}
              onChange={(e) => setNewPipeline(e.target.value)}
              className="rounded-md border border-input bg-card px-2 py-1.5 text-xs md:col-span-2"
            >
              {project.tracks.length > 0 ? (
                project.tracks.map((t) => (
                  <option key={t.slug} value={t.slug}>
                    {t.name}
                  </option>
                ))
              ) : (
                <option value="default">default</option>
              )}
            </select>
            <select
              aria-label="Market status"
              value={newStatus}
              onChange={(e) => setNewStatus(e.target.value as MarketStatus)}
              className="rounded-md border border-input bg-card px-2 py-1.5 text-xs md:col-span-2"
            >
              <option value="testing">Testing</option>
              <option value="active">Active</option>
              <option value="paused">Paused</option>
            </select>
            <Input
              type="text"
              aria-label="ICP summary"
              value={newIcp}
              onChange={(e) => setNewIcp(e.target.value)}
              placeholder="ICP buyer & pain summary"
              className="rounded-md border border-input bg-card px-2.5 py-1.5 text-xs md:col-span-3"
            />
            <button
              type="button"
              disabled={newName.trim().length === 0}
              onClick={handleCreateMarket}
              className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-40 md:col-span-1"
            >
              Save
            </button>
          </div>
        )}

        {activeMarkets.length > 0 ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            {activeMarkets.map((market) => (
              <MarketCard
                key={market.id}
                market={market}
                selected={workbookFilter.segmentId === market.id}
                ignoringId={ignoringId}
                ignoreReason={ignoreReason}
                onToggleFilter={() =>
                  onUpdateWorkbookFilter({
                    segmentId: workbookFilter.segmentId === market.id ? null : market.id,
                    page: 1,
                  })
                }
                onActivate={() => onSetMarketStatus(market.id, "active")}
                onPause={() => onSetMarketStatus(market.id, "paused")}
                onStartIgnore={() => {
                  setIgnoringId(market.id);
                  setIgnoreReason("");
                }}
                onChangeReason={setIgnoreReason}
                onConfirmIgnore={() => {
                  onSetMarketStatus(market.id, "ignored", ignoreReason.trim() || "Deprioritized");
                  if (workbookFilter.segmentId === market.id) {
                    onUpdateWorkbookFilter({ segmentId: null, page: 1 });
                  }
                  setIgnoringId(null);
                  setIgnoreReason("");
                }}
                onCancelIgnore={() => {
                  setIgnoringId(null);
                  setIgnoreReason("");
                }}
              />
            ))}
          </div>
        ) : (
          <p className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
            No active or testing markets in this track yet. Click + Add Market to define an ICP segment.
          </p>
        )}

        {ignoredMarkets.length > 0 && (
          <div className="flex flex-col gap-2 border-t border-border pt-2">
            <button
              type="button"
              onClick={() => setShowIgnored((v) => !v)}
              className="w-fit text-xs font-semibold text-muted-foreground hover:text-foreground"
            >
              {showIgnored ? "Hide" : "Show"} Ignored ({ignoredMarkets.length})
            </button>
            {showIgnored && (
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
                {ignoredMarkets.map((market) => (
                  <div
                    key={market.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border bg-secondary px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-muted-foreground line-through">{market.name}</div>
                      <div className="truncate text-[11px] text-muted-foreground">
                        {market.ignoredReason ?? "Ignored market"}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onSetMarketStatus(market.id, "testing")}
                      className="shrink-0 rounded-md border border-input bg-card px-2.5 py-1 text-[11px] font-semibold hover:bg-accent"
                    >
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      <section className="grid grid-cols-1 items-center gap-4 rounded-xl border border-border bg-card p-4 shadow-sm lg:grid-cols-12">
        <div className="lg:col-span-5">
          <EnrichmentRunsBar summary={project.enrichmentSummary} />
        </div>
        <div className="lg:col-span-5">
          <ReadinessBar
            breakdown={project.readinessBreakdown}
            onSelectReadiness={(r) => onUpdateWorkbookFilter({ readiness: r, page: 1 })}
          />
        </div>
        <div className="flex justify-end lg:col-span-2">
          <button
            type="button"
            onClick={onOpenEnrichModal}
            className="rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground shadow-sm"
          >
            Enrich Preview
          </button>
        </div>
      </section>

      <WorkbookTableSection
        project={project}
        multiPipelineOn={multiPipelineOn}
        workbookPage={workbookPage}
        workbookFilter={workbookFilter}
        workbookLoading={workbookLoading}
        selectedMarket={selectedMarket}
        onUpdateWorkbookFilter={onUpdateWorkbookFilter}
        onSelectAccount={onSelectAccount}
        onOpenAddTarget={onOpenAddTarget}
      />
    </div>
  );
}
