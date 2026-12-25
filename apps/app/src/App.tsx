// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import type { ManagedRuntime } from "effect";
import { useRef, useState } from "react";
import type { Machine } from "../gen/app.effect.vibe";
import { useMachine } from "../gen/app.react.ts";
import { ContentSurface } from "./components/ContentSurface.tsx";
import { AccountDrawer, ClaimsDrawer, ModulesDrawer, SyncDrawer } from "./components/Drawers.tsx";
import { InboxSurface } from "./components/InboxSurface.tsx";
import { MarketsSurface } from "./components/MarketsSurface.tsx";
import { AddTargetModal, EnrichModal, NewProjectModal, NewTrackModal } from "./components/Modals.tsx";
import { type NavItem, SidebarRail, TopBar } from "./components/ShellChrome.tsx";
import { SignalsSurface } from "./components/SignalsSurface.tsx";
import { TodaySurface } from "./components/TodaySurface.tsx";
import {
  fetchEnrichPreview,
  fetchLiveSnapshot,
  fetchLiveWorkbook,
  invokeLiveTool,
  invokeLiveToolWithData,
  syncDraftApprove,
  syncDraftEdit,
  syncDraftStatus,
  syncLeaseRelease,
  syncModuleToggle,
  syncStopAdd,
  toChannel,
} from "./data/client.ts";
import { DEFAULT_PROJECT, DEFAULT_SYNC_URL, DEMO_PROJECTS, filterLocalWorkbook, lintClaimsText } from "./data/demo-data.ts";
import {
  addMarketLocal,
  addSignalItem,
  addStopTarget,
  addTargetLocal,
  applyStopToThread,
  confirmEnrichWaterfall,
  deleteClaimLocal,
  dismissSignalItem,
  ingestInboundReply,
  markDraftApproved,
  promoteEngagerToSignal,
  releaseLease,
  saveCalendarPost,
  setAccountStageLocal,
  setDraftStatus,
  setMarketStatusLocal,
  setTrackStatusLocal,
  stageInboxReply,
  stageNewDraft,
  stageSignalDraft,
  toggleAccountLeaseLocal,
  toggleExtraModule,
  updateDraftBody,
  upsertClaimLocal,
  upsertTrackLocal,
} from "./data/mutations.ts";
import type {
  ApprovalDraft,
  EnrichPreviewResult,
  LiveApiSnapshot,
  ProjectData,
  SpecModuleKey,
  SurfaceId,
  WorkbookAccount,
  WorkbookFilterState,
  WorkbookPage,
} from "./data/types.ts";

export interface AppProps {
  readonly runtime: ManagedRuntime.ManagedRuntime<Machine, unknown>;
  readonly initialLive?: LiveApiSnapshot;
}

const SURFACE_LABELS: Readonly<Record<SurfaceId, string>> = {
  today: "Today",
  markets: "Markets",
  signals: "Signals",
  inbox: "Inbox",
  content: "Content",
};

const INITIAL_WORKBOOK_FILTER: WorkbookFilterState = {
  segmentId: null,
  readiness: "all",
  stage: "all",
  q: "",
  page: 1,
  limit: 50,
};

function readInitialScheme(): "light" | "dark" {
  return typeof document !== "undefined" && document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function applyScheme(next: "light" | "dark") {
  if (typeof document === "undefined") return;
  document.documentElement.classList.remove("light", "dark");
  document.documentElement.classList.add(next);
  document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", next);
  try {
    localStorage.setItem("color-scheme", next);
  } catch {
    return;
  }
}

function buildLocalProject(slug: string, name: string, domain: string): ProjectData {
  return {
    ...DEFAULT_PROJECT,
    id: slug,
    slug,
    projectId: `proj_${slug}`,
    name,
    domain: domain || null,
    activeTrack: null,
    tracks: [{ slug: "sales", name: "Sales", status: "active", goal: null, stages: ["research", "qualified", "outreach", "replied", "meeting", "won", "lost"], marketsCount: 0, orgsCount: 0, contactsReady: 0, draftsPending: 0, signalsCount: 0 }],
    funnel: { ...DEFAULT_PROJECT.funnel, marketsActive: 0, marketsTesting: 0, marketsPaused: 0, marketsIgnored: 0, orgsTotal: 0, contactsTotal: 0, contactsReady: 0, contactsHeld: 0, contactsFenced: 0, draftsPending: 0, draftsApproved: 0, draftsSent: 0, repliesTotal: 0, needsReply: 0, signalsNew: 0, deadlinesUpcoming: 0, contentTotal: 0 },
    readinessBreakdown: { ready: 0, enriching: 0, held: 0, fenced: 0, holdCodeCounts: {} },
    enrichmentSummary: { freeRuns: 0, paidRuns: 0, totalRuns: 0, costCents: 0, budgetCapCents: 2500 },
    markets: [],
    claims: [],
    dontSay: [],
    approvals: [],
    approvalsBlockedCount: 0,
    deadlines: [],
    workbook: [],
    workbookTotal: 0,
    signals: [],
    suppressions: [],
    stopFence: [],
    inbox: [],
    standingAnswers: [],
    engagers: [],
    leases: [],
  };
}

interface ActiveSurfaceContentProps {
  readonly activeSurface: SurfaceId;
  readonly project: ProjectData;
  readonly claimsOn: boolean;
  readonly signalsOn: boolean;
  readonly contentOn: boolean;
  readonly pendingApprovals: number;
  readonly approvedDrafts: number;
  readonly canApprove: boolean;
  readonly isLive: boolean;
  readonly liveWs: string | undefined;
  readonly workbookPage: WorkbookPage;
  readonly workbookFilter: WorkbookFilterState;
  readonly workbookLoading: boolean;
  readonly mutate: (fn: (proj: ProjectData) => ProjectData, note?: string) => void;
  readonly refreshLive: (wsId: string | undefined, trackSlug: string | null, nextFilter: WorkbookFilterState) => void;
  readonly onSelectTrack: (slug: string | null) => void;
  readonly onOpenSurface: (surface: SurfaceId) => void;
  readonly onJumpToReadiness: (readiness: "Ready" | "Enriching" | "Held" | "STOP") => void;
  readonly onUpdateWorkbookFilter: (patch: Partial<WorkbookFilterState>) => void;
  readonly onSelectAccount: (account: WorkbookAccount) => void;
  readonly onOpenEnrichModal: () => void;
  readonly onOpenClaimsDrawer: () => void;
  readonly onOpenAddTarget: () => void;
  readonly onApproveDraft: (draft: ApprovalDraft) => void;
}

function ActiveSurfaceContent({
  activeSurface,
  project,
  claimsOn,
  signalsOn,
  contentOn,
  pendingApprovals,
  approvedDrafts,
  canApprove,
  isLive,
  liveWs,
  workbookPage,
  workbookFilter,
  workbookLoading,
  mutate,
  refreshLive,
  onSelectTrack,
  onOpenSurface,
  onJumpToReadiness,
  onUpdateWorkbookFilter,
  onSelectAccount,
  onOpenEnrichModal,
  onOpenClaimsDrawer,
  onOpenAddTarget,
  onApproveDraft,
}: ActiveSurfaceContentProps) {
  const afterLive = (promise: Promise<unknown>) => {
    if (!liveWs) return;
    void promise.then(() => refreshLive(liveWs, project.activeTrack, workbookFilter));
  };

  if (activeSurface === "today") {
    return (
      <TodaySurface
        project={project}
        claimsOn={claimsOn}
        signalsOn={signalsOn}
        pendingApprovals={pendingApprovals}
        approvedDrafts={approvedDrafts}
        canApprove={canApprove}
        isLive={isLive}
        onSelectTrack={onSelectTrack}
        onOpenSurface={onOpenSurface}
        onJumpToReadiness={onJumpToReadiness}
        onApproveDraft={onApproveDraft}
        onUpdateDraftBody={(id, body, subject) => mutate((p) => updateDraftBody(p, id, body, subject))}
        onCommitDraftEdit={(id, body, subject) => afterLive(syncDraftEdit(liveWs, id, body, subject))}
        onHoldDraft={(id) => {
          mutate((p) => setDraftStatus(p, id, "held"), "Draft held");
          afterLive(syncDraftStatus(liveWs, id, "draft.hold"));
        }}
        onSkipDraft={(id) => {
          mutate((p) => setDraftStatus(p, id, "skipped"), "Draft skipped");
          afterLive(syncDraftStatus(liveWs, id, "draft.skip"));
        }}
      />
    );
  }

  if (activeSurface === "markets") {
    return (
      <MarketsSurface
        project={project}
        multiPipelineOn={project.extraModules.multiPipeline}
        workbookPage={workbookPage}
        workbookFilter={workbookFilter}
        workbookLoading={workbookLoading}
        onUpdateWorkbookFilter={onUpdateWorkbookFilter}
        onSelectAccount={onSelectAccount}
        onOpenEnrichModal={onOpenEnrichModal}
        onOpenClaimsDrawer={onOpenClaimsDrawer}
        onOpenAddTarget={onOpenAddTarget}
        onAddMarket={(input) => {
          mutate((p) => addMarketLocal(p, input), `Added market ${input.name}`);
          afterLive(
            invokeLiveTool("gtm_markets", {
              op: "segment.upsert",
              name: input.name,
              pipeline_slug: input.pipeline,
              status: input.status,
              icp_summary: input.icpSummary,
              workspace_id: liveWs,
            }),
          );
        }}
        onSetMarketStatus={(segmentId, status, reason) => {
          mutate((p) => setMarketStatusLocal(p, segmentId, status, reason), `Market set to ${status}`);
          afterLive(
            invokeLiveTool("gtm_markets", {
              op: "segment.set_status",
              id: segmentId,
              status,
              ...(reason ? { reason } : {}),
              workspace_id: liveWs,
            }),
          );
        }}
      />
    );
  }

  if (activeSurface === "signals" && signalsOn) {
    return (
      <SignalsSurface
        project={project}
        onAddSignal={(input) => {
          const pipe = project.activeTrack ?? project.tracks[0]?.slug ?? "default";
          mutate(
            (p) => addSignalItem(p, { ...input, source: toChannel(input.kind), pipelineSlug: pipe }),
            "Signal recorded",
          );
          afterLive(
            invokeLiveTool("gtm_signals", {
              op: "record",
              summary: input.summary,
              kind: input.kind,
              score: input.score,
              pipeline_slug: pipe,
              ...(input.sourceUrl ? { source_url: input.sourceUrl } : {}),
              workspace_id: liveWs,
            }),
          );
        }}
        onStageSignalDraft={(sig) => {
          mutate((p) => stageSignalDraft(p, sig), `Staged draft for ${sig.org}`);
          afterLive(invokeLiveTool("gtm_signals", { op: "stage_draft", signal_id: sig.id, workspace_id: liveWs }));
        }}
        onDismissSignal={(signalId) => {
          mutate((p) => dismissSignalItem(p, signalId), "Signal dismissed");
          afterLive(invokeLiveTool("gtm_signals", { op: "dismiss", id: signalId, workspace_id: liveWs }));
        }}
        onAddStopTarget={(target) => {
          mutate((p) => addStopTarget(p, target), `STOP added: ${target}`);
          afterLive(syncStopAdd(liveWs, target));
        }}
      />
    );
  }

  if (activeSurface === "inbox") {
    return (
      <InboxSurface
        project={project}
        claimsOn={claimsOn}
        onIngestReply={(input) => {
          mutate((p) => ingestInboundReply(p, input), `Logged reply from ${input.fromAddr}`);
          afterLive(
            invokeLiveTool("gtm_inbox", {
              op: "ingest",
              from_addr: input.fromAddr,
              channel: input.channel.toLowerCase(),
              ...(input.subject ? { subject: input.subject } : {}),
              body_text: input.body,
              workspace_id: liveWs,
            }),
          );
        }}
        onStageReply={(th, text) => {
          mutate((p) => stageInboxReply(p, th, text), `Reply staged for ${th.contact}`);
          afterLive(invokeLiveTool("gtm_inbox", { op: "reply.stage", thread_key: th.threadKey, body: text, workspace_id: liveWs }));
        }}
        onApplyStop={(th) => {
          mutate((p) => applyStopToThread(p, th), `STOP applied: ${th.domain}`);
          afterLive(syncStopAdd(liveWs, th.domain));
        }}
      />
    );
  }

  if (activeSurface === "content" && contentOn) {
    return (
      <ContentSurface
        project={project}
        claimsOn={claimsOn}
        onSavePost={(slotId, platform, title, body, firstReply) => {
          mutate((p) => saveCalendarPost(p, slotId, platform, title, body, firstReply), `Saved ${platform} post`);
          afterLive(
            invokeLiveTool("gtm_content", {
              op: "upsert",
              platform: platform.toLowerCase(),
              title,
              body_md: body || title,
              first_reply_md: firstReply,
              pipeline_slug: project.activeTrack ?? project.tracks[0]?.slug ?? "default",
              status: "scheduled",
              workspace_id: liveWs,
            }),
          );
        }}
        onPromoteEngager={(eng) => {
          mutate((p) => promoteEngagerToSignal(p, eng), `Promoted ${eng.name} to Signals`);
          afterLive(
            invokeLiveTool("gtm_content", {
              op: "engager.promote",
              handle: eng.name,
              summary: `${eng.name} (${eng.company}): ${eng.quote}`,
              score: eng.fit,
              pipeline_slug: project.activeTrack ?? project.tracks[0]?.slug ?? "default",
              workspace_id: liveWs,
            }),
          );
        }}
      />
    );
  }

  return null;
}

interface AppOverlaysProps {
  readonly activeProject: ProjectData;
  readonly isLive: boolean;
  readonly liveWs: string | undefined;
  readonly workbookPage: WorkbookPage;
  readonly workbookFilter: WorkbookFilterState;
  readonly signalsOn: boolean;
  readonly contentOn: boolean;
  readonly claimsOn: boolean;
  readonly syncOn: boolean;
  readonly syncUrl: string;
  readonly modulesOpen: boolean;
  readonly syncOpen: boolean;
  readonly claimsOpen: boolean;
  readonly enrichOpen: boolean;
  readonly enrichPreview: EnrichPreviewResult | null;
  readonly newProjectOpen: boolean;
  readonly newTrackOpen: boolean;
  readonly addTargetOpen: boolean;
  readonly selectedAccount: WorkbookAccount | null;
  readonly setSyncUrl: (url: string) => void;
  readonly setModulesOpen: (open: boolean) => void;
  readonly setSyncOpen: (open: boolean) => void;
  readonly setClaimsOpen: (open: boolean) => void;
  readonly setEnrichOpen: (open: boolean) => void;
  readonly setEnrichPreview: (p: EnrichPreviewResult | null) => void;
  readonly setNewProjectOpen: (open: boolean) => void;
  readonly setNewTrackOpen: (open: boolean) => void;
  readonly setAddTargetOpen: (open: boolean) => void;
  readonly setSelectedAccount: (fn: WorkbookAccount | null | ((prev: WorkbookAccount | null) => WorkbookAccount | null)) => void;
  readonly onToggleSpecModule: (m: SpecModuleKey) => void;
  readonly onCreateProject: (input: { readonly name: string; readonly domain: string; readonly preset: string }) => void;
  readonly mutate: (fn: (proj: ProjectData) => ProjectData, note?: string) => void;
  readonly refreshLive: (wsId: string | undefined, trackSlug: string | null, nextFilter: WorkbookFilterState) => void;
}

function AppOverlays({
  activeProject,
  liveWs,
  workbookPage,
  workbookFilter,
  signalsOn,
  contentOn,
  claimsOn,
  syncOn,
  syncUrl,
  modulesOpen,
  syncOpen,
  claimsOpen,
  enrichOpen,
  enrichPreview,
  newProjectOpen,
  newTrackOpen,
  addTargetOpen,
  selectedAccount,
  setSyncUrl,
  setModulesOpen,
  setSyncOpen,
  setClaimsOpen,
  setEnrichOpen,
  setEnrichPreview,
  setNewProjectOpen,
  setNewTrackOpen,
  setAddTargetOpen,
  setSelectedAccount,
  onToggleSpecModule,
  onCreateProject,
  mutate,
  refreshLive,
}: AppOverlaysProps) {
  const afterLive = (promise: Promise<unknown>) => {
    if (!liveWs) return;
    void promise.then(() => refreshLive(liveWs, activeProject.activeTrack, workbookFilter));
  };

  return (
    <>
      <ModulesDrawer
        open={modulesOpen}
        signalsOn={signalsOn}
        contentOn={contentOn}
        claimsOn={claimsOn}
        syncOn={syncOn}
        extraModules={activeProject.extraModules}
        onToggleSpecModule={onToggleSpecModule}
        onToggleExtraModule={(m) => {
          const next = !activeProject.extraModules[m];
          mutate((p) => toggleExtraModule(p, m));
          syncModuleToggle(liveWs, m, next);
        }}
        onClose={() => setModulesOpen(false)}
      />

      <SyncDrawer
        open={syncOpen}
        project={activeProject}
        syncOn={syncOn}
        syncUrl={syncUrl}
        onChangeSyncUrl={setSyncUrl}
        onSaveSyncUrl={(nextUrl) => {
          if (liveWs) void invokeLiveTool("gtm_sync", { op: "config", sync_url: nextUrl, workspace_id: liveWs });
        }}
        onReleaseLease={(id) => {
          const found = activeProject.leases.find((l) => l.id === id);
          mutate((p) => releaseLease(p, id), "Lease released");
          afterLive(syncLeaseRelease(liveWs, found));
        }}
        onClose={() => setSyncOpen(false)}
      />

      <ClaimsDrawer
        open={claimsOpen}
        project={activeProject}
        onUpsertClaim={(claim) => {
          mutate((p) => upsertClaimLocal(p, claim), `Saved rule ${claim.code}`);
          afterLive(
            invokeLiveTool("gtm_markets", {
              op: "claim.upsert",
              code: claim.code,
              polarity: claim.polarity,
              category: claim.category,
              text: claim.text,
              ...(claim.patternRegex ? { pattern_regex: claim.patternRegex } : {}),
              workspace_id: liveWs,
            }),
          );
        }}
        onDeleteClaim={(claim) => {
          mutate((p) => deleteClaimLocal(p, claim.id), `Deleted rule ${claim.code}`);
          afterLive(invokeLiveTool("gtm_markets", { op: "claim.delete", id: claim.id, code: claim.code, workspace_id: liveWs }));
        }}
        onClose={() => setClaimsOpen(false)}
      />

      <AccountDrawer
        account={selectedAccount}
        project={activeProject}
        claimsOn={claimsOn}
        onSetStage={(account, pipelineSlug, stage) => {
          mutate((p) => setAccountStageLocal(p, account.orgId, pipelineSlug, stage), `${account.org} → ${stage}`);
          setSelectedAccount((prev) =>
            prev && prev.id === account.id
              ? {
                  ...prev,
                  stage,
                  pipelines: prev.pipelines.some((p) => p.pipelineSlug === pipelineSlug)
                    ? prev.pipelines.map((p) => (p.pipelineSlug === pipelineSlug ? { ...p, stage } : p))
                    : prev.pipelines,
                }
              : prev,
          );
          afterLive(
            invokeLiveTool("gtm_crm", {
              op: "entry.set_stage",
              org_id: account.orgId,
              pipeline_slug: pipelineSlug,
              stage,
              ...(account.contactId ? { contact_id: account.contactId } : {}),
              ...(account.segmentId ? { segment_id: account.segmentId } : {}),
              workspace_id: liveWs,
            }),
          );
        }}
        onToggleLease={(account) => {
          const owner = "operator";
          const hadLease = Boolean(account.leaseOwner);
          mutate((p) => toggleAccountLeaseLocal(p, account, owner), hadLease ? "Lease released" : "Lease acquired");
          setSelectedAccount((prev) => (prev && prev.id === account.id ? { ...prev, leaseOwner: hadLease ? null : owner } : prev));
          const targetKey = account.contactId ? `contact:${account.contactId}` : `org:${account.orgId}`;
          afterLive(
            invokeLiveTool("gtm_sync", {
              op: hadLease ? "lease.release" : "lease.acquire",
              target_key: targetKey,
              owner_id: account.leaseOwner ?? owner,
              workspace_id: liveWs,
            }),
          );
        }}
        onStageDraft={(account, pipelineSlug, subject, body) => {
          mutate(
            (p) => stageNewDraft(p, { contact: account.contact, company: account.org, pipeline: pipelineSlug, subject, body, orgId: account.orgId, contactId: account.contactId, segmentId: account.segmentId }),
            `Staged draft for ${account.org}`,
          );
          afterLive(
            invokeLiveTool("gtm_outreach", {
              op: "draft.stage",
              org_id: account.orgId,
              ...(account.contactId ? { contact_id: account.contactId } : {}),
              ...(account.segmentId ? { segment_id: account.segmentId } : {}),
              pipeline_slug: pipelineSlug,
              subject,
              body,
              workspace_id: liveWs,
            }),
          );
        }}
        onClose={() => setSelectedAccount(null)}
      />

      <EnrichModal
        open={enrichOpen}
        project={activeProject}
        preview={enrichPreview}
        onRequestPreview={(tier, provider, count) => {
          if (liveWs) void fetchEnrichPreview(liveWs, tier, provider, count).then(setEnrichPreview);
        }}
        onConfirm={(tier, provider) => {
          mutate(confirmEnrichWaterfall, "Waterfall enrichment complete");
          setEnrichOpen(false);
          const targetContact = workbookPage.items.find((r) => r.readiness === "Held" && r.contactId)?.contactId;
          afterLive(
            invokeLiveTool("gtm_enrich", {
              op: "run",
              tier,
              provider,
              ...(targetContact ? { contact_id: targetContact } : {}),
              free_exhausted: tier === "ByokApi",
              previewed: true,
              workspace_id: liveWs,
            }),
          );
        }}
        onClose={() => setEnrichOpen(false)}
      />

      <NewProjectModal open={newProjectOpen} onCreate={onCreateProject} onClose={() => setNewProjectOpen(false)} />

      <NewTrackModal
        open={newTrackOpen}
        onCreate={(input) => {
          setNewTrackOpen(false);
          mutate((p) => upsertTrackLocal(p, input), `Added track ${input.name}`);
          afterLive(
            invokeLiveTool("gtm_setup", {
              op: "pipeline.upsert",
              name: input.name,
              ...(input.goal ? { goal: input.goal } : {}),
              stages: input.stages,
              workspace_id: liveWs,
            }),
          );
        }}
        onClose={() => setNewTrackOpen(false)}
      />

      <AddTargetModal
        open={addTargetOpen}
        project={activeProject}
        onAdd={(input) => {
          setAddTargetOpen(false);
          mutate((p) => addTargetLocal(p, input), `Added ${input.orgName}`);
          if (!liveWs) return;
          void invokeLiveToolWithData("gtm_crm", {
            op: "org.upsert",
            name: input.orgName,
            ...(input.domain ? { domain: input.domain } : {}),
            workspace_id: liveWs,
          }).then(async (orgRes) => {
            const orgId = (orgRes.data?.["org"] as { readonly id?: string } | undefined)?.id;
            let contactId: string | undefined;
            if (input.contactName) {
              const cRes = await invokeLiveToolWithData("gtm_crm", {
                op: "contact.upsert",
                ...(orgId ? { org_id: orgId } : {}),
                name: input.contactName,
                ...(input.role ? { title: input.role } : {}),
                ...(input.email ? { email: input.email } : {}),
                workspace_id: liveWs,
              });
              contactId = (cRes.data?.["contact"] as { readonly id?: string } | undefined)?.id;
            }
            await invokeLiveTool("gtm_crm", {
              op: "entry.upsert",
              title: input.orgName,
              pipeline_slug: input.pipeline,
              ...(orgId ? { org_id: orgId } : {}),
              ...(contactId ? { contact_id: contactId } : {}),
              ...(input.segmentId ? { segment_id: input.segmentId } : {}),
              stage: "research",
              workspace_id: liveWs,
            });
            refreshLive(liveWs, activeProject.activeTrack, workbookFilter);
          });
        }}
        onClose={() => setAddTargetOpen(false)}
      />
    </>
  );
}

function scrollPageToTop(): void {
  if (typeof window !== "undefined") {
    window.scrollTo(0, 0);
  }
}

function useLiveFetchGuards() {
  const snapSeqRef = useRef(0);
  const wbSeqRef = useRef(0);
  const snapAbortRef = useRef<AbortController | null>(null);
  const wbAbortRef = useRef<AbortController | null>(null);
  return {
    startSnapshot(): { readonly seq: number; readonly signal: AbortSignal } {
      snapAbortRef.current?.abort();
      const ctrl = new AbortController();
      snapAbortRef.current = ctrl;
      snapSeqRef.current += 1;
      return { seq: snapSeqRef.current, signal: ctrl.signal };
    },
    isCurrentSnapshot(seq: number): boolean {
      return snapSeqRef.current === seq;
    },
    startWorkbook(): { readonly seq: number; readonly signal: AbortSignal } {
      wbAbortRef.current?.abort();
      const ctrl = new AbortController();
      wbAbortRef.current = ctrl;
      wbSeqRef.current += 1;
      return { seq: wbSeqRef.current, signal: ctrl.signal };
    },
    isCurrentWorkbook(seq: number): boolean {
      return wbSeqRef.current === seq;
    },
  };
}

function countActiveModules(
  signalsOn: boolean,
  contentOn: boolean,
  claimsOn: boolean,
  syncOn: boolean,
  extra: ProjectData["extraModules"],
): number {
  return [signalsOn, contentOn, claimsOn, syncOn, extra.events, extra.scoreboard, extra.multiPipeline].filter(Boolean).length;
}

function CorruptViewAlert() {
  return (
    <main role="alert" className="mx-auto flex max-w-md flex-col gap-3 p-8">
      <h1 className="text-base font-semibold">Cannot read the saved view</h1>
      <button
        type="button"
        onClick={() => {
          try {
            localStorage.removeItem("view");
          } catch {
            return;
          }
          if (typeof location !== "undefined") location.reload();
        }}
        className="w-fit rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground"
      >
        Reset saved view
      </button>
    </main>
  );
}

function buildNavItems(
  activeProject: ProjectData,
  displayPendingCount: number,
  signalsOn: boolean,
  contentOn: boolean,
): readonly NavItem[] {
  return [
    { id: "today", label: "Today", badge: displayPendingCount, enabled: true },
    { id: "markets", label: "Markets", badge: activeProject.funnel.orgsTotal, enabled: true },
    { id: "signals", label: "Signals", badge: activeProject.funnel.signalsNew, enabled: signalsOn },
    { id: "inbox", label: "Inbox", badge: activeProject.funnel.repliesTotal, enabled: true },
    { id: "content", label: "Content", badge: activeProject.funnel.contentTotal, enabled: contentOn },
  ];
}

function slugifyProjectName(name: string): string {
  return name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replaceAll(/^-+|-+$/g, "") || `proj-${Date.now()}`;
}

function findNextCleanDraft(project: ProjectData, claimsOn: boolean): ApprovalDraft | undefined {
  return project.approvals.find(
    (d) => d.status === "pending" && lintClaimsText(`${d.subject ?? ""}\n${d.body}`, project.dontSay, claimsOn).length === 0,
  );
}

function countCleanPending(project: ProjectData, claimsOn: boolean): number {
  return project.approvals.filter(
    (d) => d.status === "pending" && lintClaimsText(`${d.subject ?? ""}\n${d.body}`, project.dontSay, claimsOn).length === 0,
  ).length;
}

function useOverlayState() {
  const [modulesOpen, setModulesOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [claimsOpen, setClaimsOpen] = useState(false);
  const [enrichOpen, setEnrichOpen] = useState(false);
  const [enrichPreview, setEnrichPreview] = useState<EnrichPreviewResult | null>(null);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newTrackOpen, setNewTrackOpen] = useState(false);
  const [addTargetOpen, setAddTargetOpen] = useState(false);
  const [selectedAccount, setSelectedAccount] = useState<WorkbookAccount | null>(null);
  return {
    modulesOpen,
    setModulesOpen,
    syncOpen,
    setSyncOpen,
    claimsOpen,
    setClaimsOpen,
    enrichOpen,
    setEnrichOpen,
    enrichPreview,
    setEnrichPreview,
    newProjectOpen,
    setNewProjectOpen,
    newTrackOpen,
    setNewTrackOpen,
    addTargetOpen,
    setAddTargetOpen,
    selectedAccount,
    setSelectedAccount,
  };
}

export function App({ runtime, initialLive }: AppProps) {
  const { state, cause, can, send } = useMachine(runtime);
  const [projects, setProjects] = useState<Readonly<Record<string, ProjectData>>>(() => initialLive?.projects ?? DEMO_PROJECTS);
  const [scheme, setScheme] = useState<"light" | "dark">(readInitialScheme);
  const ov = useOverlayState();
  const [workbookFilter, setWorkbookFilter] = useState<WorkbookFilterState>(INITIAL_WORKBOOK_FILTER);
  const [liveWorkbook, setLiveWorkbook] = useState<WorkbookPage | null>(() => initialLive?.initialWorkbook ?? null);
  const [workbookLoading, setWorkbookLoading] = useState(false);
  const [syncUrl, setSyncUrl] = useState(initialLive?.syncUrl ?? DEFAULT_SYNC_URL);
  const [statusNote, setStatusNote] = useState("");
  const guards = useLiveFetchGuards();

  if (cause !== undefined) return <CorruptViewAlert />;
  if (state === undefined) return <main className="p-6 text-xs text-muted-foreground">Loading…</main>;

  const projectList = Object.values(projects);
  const activeProject = projects[state.project] ?? projectList[0] ?? DEFAULT_PROJECT;
  const activeSurface = (state.surface as SurfaceId) in SURFACE_LABELS ? (state.surface as SurfaceId) : "today";
  const isLive = initialLive?.live === true;
  const liveWs = isLive ? activeProject.workspaceId : undefined;

  const mutate = (fn: (proj: ProjectData) => ProjectData, note?: string) => {
    setProjects((prev) => ({ ...prev, [activeProject.id]: fn(prev[activeProject.id] ?? activeProject) }));
    if (note) setStatusNote(note);
  };

  const queryWorkbookOnly = (wsId: string | undefined, trackSlug: string | null, f: WorkbookFilterState) => {
    if (!isLive || !wsId) return;
    const { seq, signal } = guards.startWorkbook();
    setWorkbookLoading(true);
    void fetchLiveWorkbook(
      { workspaceId: wsId, pipelineSlug: trackSlug, segmentId: f.segmentId, readiness: f.readiness, stage: f.stage, q: f.q, page: f.page, limit: f.limit },
      signal,
    ).then((wbRes) => {
      if (!guards.isCurrentWorkbook(seq)) return;
      if (wbRes) setLiveWorkbook(wbRes);
      setWorkbookLoading(false);
    });
  };

  const refreshLive = (wsId: string | undefined, trackSlug: string | null, nextFilter: WorkbookFilterState) => {
    if (!isLive || !wsId) return;
    const { seq, signal } = guards.startSnapshot();
    void fetchLiveSnapshot(wsId, trackSlug, signal).then((snapRes) => {
      if (!guards.isCurrentSnapshot(seq) || !snapRes) return;
      setProjects((prev) => ({ ...prev, [snapRes.uiId]: snapRes.project }));
    });
    queryWorkbookOnly(wsId, trackSlug, nextFilter);
  };

  const handleOpenSurface = (surface: SurfaceId) => {
    if (surface === "today") {
      if (!can({ type: "home" })) return;
      void send({ type: "home" });
      setStatusNote("Today");
      scrollPageToTop();
      return;
    }
    if (!can({ type: "open", surface })) return;
    void send({ type: "open", surface });
    setStatusNote(SURFACE_LABELS[surface]);
    scrollPageToTop();
    if (surface === "markets") queryWorkbookOnly(liveWs, activeProject.activeTrack, workbookFilter);
  };

  const handleSelectProject = (projectId: string) => {
    if (!can({ type: "selectProject", project: projectId })) return;
    void send({ type: "selectProject", project: projectId });
    const target = projects[projectId];
    setStatusNote(target?.name ?? projectId);
    ov.setSelectedAccount(null);
    setWorkbookFilter(INITIAL_WORKBOOK_FILTER);
    scrollPageToTop();
    refreshLive(target?.workspaceId, null, INITIAL_WORKBOOK_FILTER);
  };

  const handleSelectTrack = (trackSlug: string | null) => {
    setWorkbookFilter(INITIAL_WORKBOOK_FILTER);
    ov.setSelectedAccount(null);
    mutate((p) => ({ ...p, activeTrack: trackSlug }), trackSlug ? `Track: ${trackSlug}` : "All Tracks");
    refreshLive(liveWs, trackSlug, INITIAL_WORKBOOK_FILTER);
  };

  const handleUpdateWorkbookFilter = (patch: Partial<WorkbookFilterState>) => {
    const nextFilter: WorkbookFilterState = { ...workbookFilter, ...patch };
    setWorkbookFilter(nextFilter);
    queryWorkbookOnly(liveWs, activeProject.activeTrack, nextFilter);
  };

  const handleToggleSpecModule = (moduleName: SpecModuleKey) => {
    if (!can({ type: "toggleModule", moduleName })) return;
    const prev = moduleName === "signals" ? state.signalsOn : moduleName === "content" ? state.contentOn : moduleName === "claims" ? state.claimsOn : state.syncOn;
    void send({ type: "toggleModule", moduleName });
    setStatusNote(`Module ${moduleName} ${prev ? "disabled" : "enabled"}`);
    syncModuleToggle(liveWs, moduleName, !prev);
  };

  const handleApproveDraft = (draft: ApprovalDraft) => {
    if (!can({ type: "approveDraft" }) && !isLive) return;
    if (can({ type: "approveDraft" })) void send({ type: "approveDraft" });
    mutate((p) => markDraftApproved(p, draft), `Approved ${draft.contact}`);
    if (liveWs) void syncDraftApprove(liveWs, draft).then(() => refreshLive(liveWs, activeProject.activeTrack, workbookFilter));
  };

  const handleCreateProject = (input: { readonly name: string; readonly domain: string; readonly preset: string }) => {
    ov.setNewProjectOpen(false);
    const slug = slugifyProjectName(input.name);
    if (!isLive) {
      setProjects((prev) => ({ ...prev, [slug]: buildLocalProject(slug, input.name, input.domain) }));
      if (can({ type: "selectProject", project: slug })) void send({ type: "selectProject", project: slug });
      setStatusNote(`Created ${input.name}`);
      scrollPageToTop();
      return;
    }
    void invokeLiveToolWithData("gtm_setup", { op: "init", name: input.name, slug, ...(input.domain ? { domain: input.domain } : {}), preset: input.preset }).then((res) => {
      const wsObj = res.data?.["workspace"] as { readonly id?: string } | undefined;
      void fetchLiveSnapshot(wsObj?.id ?? slug).then((snap) => {
        if (!snap) return;
        setProjects((prev) => ({ ...prev, [snap.uiId]: snap.project }));
        if (can({ type: "selectProject", project: snap.uiId })) void send({ type: "selectProject", project: snap.uiId });
        setStatusNote(`Created ${snap.project.name}`);
        scrollPageToTop();
        refreshLive(snap.project.workspaceId, null, INITIAL_WORKBOOK_FILTER);
      });
    });
  };

  const workbookPage = isLive && liveWorkbook ? liveWorkbook : filterLocalWorkbook(activeProject.workbook, activeProject.activeTrack, workbookFilter);
  const navItems = buildNavItems(activeProject, isLive ? activeProject.funnel.draftsPending : state.pendingApprovals, state.signalsOn, state.contentOn);
  const cleanPendingCount = isLive ? countCleanPending(activeProject, state.claimsOn) : state.pendingApprovals;
  const activeModuleCount = countActiveModules(state.signalsOn, state.contentOn, state.claimsOn, state.syncOn, activeProject.extraModules);

  return (
    <div className="grid min-h-screen grid-cols-1 bg-background text-foreground md:grid-cols-[224px_minmax(0,1fr)]">
      <SidebarRail
        activeProject={activeProject}
        projectList={projectList}
        activeSurface={activeSurface}
        navItems={navItems}
        activeModuleCount={activeModuleCount}
        syncOn={state.syncOn}
        onHome={() => handleOpenSurface("today")}
        onSelectProject={handleSelectProject}
        onOpenNewProject={() => ov.setNewProjectOpen(true)}
        onOpenSurface={handleOpenSurface}
        onOpenModules={() => ov.setModulesOpen(true)}
        onOpenSync={() => ov.setSyncOpen(true)}
      />

      <div className="flex min-w-0 flex-col">
        <TopBar
          surfaceLabel={SURFACE_LABELS[activeSurface]}
          projectName={activeProject.name}
          tracks={activeProject.tracks}
          activeTrack={activeProject.activeTrack}
          totalOrgs={activeProject.funnel.orgsTotal}
          armed={state.armed}
          isLive={isLive}
          pendingApprovals={cleanPendingCount}
          canApprove={can({ type: "approveDraft" })}
          scheme={scheme}
          onSelectTrack={handleSelectTrack}
          onToggleTrackStatus={(slug, nextStatus) => {
            mutate((p) => setTrackStatusLocal(p, slug, nextStatus), `Track ${slug} ${nextStatus}`);
            if (liveWs) void invokeLiveTool("gtm_setup", { op: "pipeline.set_status", slug, status: nextStatus, workspace_id: liveWs }).then(() => refreshLive(liveWs, activeProject.activeTrack, workbookFilter));
          }}
          onOpenNewTrack={() => ov.setNewTrackOpen(true)}
          onQuickApprove={() => {
            const nextDraft = findNextCleanDraft(activeProject, state.claimsOn);
            if (nextDraft) handleApproveDraft(nextDraft);
            else if (can({ type: "approveDraft" })) {
              void send({ type: "approveDraft" });
              setStatusNote("Draft approved");
            }
          }}
          onToggleScheme={() => {
            const next = scheme === "light" ? "dark" : "light";
            setScheme(next);
            applyScheme(next);
          }}
        />

        <main aria-label={SURFACE_LABELS[activeSurface]} className="mx-auto w-full max-w-7xl flex-1 p-5">
          <ActiveSurfaceContent
            activeSurface={activeSurface}
            project={activeProject}
            claimsOn={state.claimsOn}
            signalsOn={state.signalsOn}
            contentOn={state.contentOn}
            pendingApprovals={state.pendingApprovals}
            approvedDrafts={state.approvedDrafts}
            canApprove={can({ type: "approveDraft" })}
            isLive={isLive}
            liveWs={liveWs}
            workbookPage={workbookPage}
            workbookFilter={workbookFilter}
            workbookLoading={workbookLoading}
            mutate={mutate}
            refreshLive={refreshLive}
            onSelectTrack={handleSelectTrack}
            onOpenSurface={handleOpenSurface}
            onJumpToReadiness={(readiness) => {
              const nextFilter: WorkbookFilterState = { ...INITIAL_WORKBOOK_FILTER, readiness };
              setWorkbookFilter(nextFilter);
              handleOpenSurface("markets");
              queryWorkbookOnly(liveWs, activeProject.activeTrack, nextFilter);
            }}
            onUpdateWorkbookFilter={handleUpdateWorkbookFilter}
            onSelectAccount={ov.setSelectedAccount}
            onOpenEnrichModal={() => {
              ov.setEnrichOpen(true);
              if (liveWs) void fetchEnrichPreview(liveWs, "PublicDnsMx", "public_dns_mx", Math.max(1, activeProject.readinessBreakdown.held + activeProject.readinessBreakdown.enriching)).then(ov.setEnrichPreview);
            }}
            onOpenClaimsDrawer={() => ov.setClaimsOpen(true)}
            onOpenAddTarget={() => ov.setAddTargetOpen(true)}
            onApproveDraft={handleApproveDraft}
          />
        </main>

        <div role="status" aria-live="polite" className="sr-only">
          {statusNote || `${SURFACE_LABELS[activeSurface]} · ${activeProject.name}`}
        </div>
      </div>

      <AppOverlays
        activeProject={activeProject}
        isLive={isLive}
        liveWs={liveWs}
        workbookPage={workbookPage}
        workbookFilter={workbookFilter}
        signalsOn={state.signalsOn}
        contentOn={state.contentOn}
        claimsOn={state.claimsOn}
        syncOn={state.syncOn}
        syncUrl={syncUrl}
        modulesOpen={ov.modulesOpen}
        syncOpen={ov.syncOpen}
        claimsOpen={ov.claimsOpen}
        enrichOpen={ov.enrichOpen}
        enrichPreview={ov.enrichPreview}
        newProjectOpen={ov.newProjectOpen}
        newTrackOpen={ov.newTrackOpen}
        addTargetOpen={ov.addTargetOpen}
        selectedAccount={ov.selectedAccount}
        setSyncUrl={setSyncUrl}
        setModulesOpen={ov.setModulesOpen}
        setSyncOpen={ov.setSyncOpen}
        setClaimsOpen={ov.setClaimsOpen}
        setEnrichOpen={ov.setEnrichOpen}
        setEnrichPreview={ov.setEnrichPreview}
        setNewProjectOpen={ov.setNewProjectOpen}
        setNewTrackOpen={ov.setNewTrackOpen}
        setAddTargetOpen={ov.setAddTargetOpen}
        setSelectedAccount={ov.setSelectedAccount}
        onToggleSpecModule={handleToggleSpecModule}
        onCreateProject={handleCreateProject}
        mutate={mutate}
        refreshLive={refreshLive}
      />
    </div>
  );
}
