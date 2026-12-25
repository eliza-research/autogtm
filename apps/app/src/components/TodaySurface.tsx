// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import { Input, Textarea } from "@autogtm/design-system";
import { useState } from "react";
import { buildFunnelStages, formatDeadlineCountdown, lintClaimsText } from "../data/demo-data.ts";
import { toneWashClass } from "../data/tones.ts";
import type { ApprovalDraft, ClaimRule, ProjectData, SurfaceId } from "../data/types.ts";
import { FunnelChart, ReadinessBar } from "./charts.tsx";
import { ChannelBadge, OrgEmblem } from "./icons.tsx";

export interface TodaySurfaceProps {
  readonly project: ProjectData;
  readonly claimsOn: boolean;
  readonly signalsOn: boolean;
  readonly pendingApprovals: number;
  readonly approvedDrafts: number;
  readonly canApprove: boolean;
  readonly isLive: boolean;
  readonly onSelectTrack: (slug: string | null) => void;
  readonly onOpenSurface: (surface: SurfaceId) => void;
  readonly onJumpToReadiness: (readiness: "Ready" | "Enriching" | "Held" | "STOP") => void;
  readonly onApproveDraft: (draft: ApprovalDraft) => void;
  readonly onUpdateDraftBody: (draftId: string, body: string, subject?: string | null) => void;
  readonly onCommitDraftEdit: (draftId: string, body: string, subject?: string | null) => void;
  readonly onHoldDraft: (draftId: string) => void;
  readonly onSkipDraft: (draftId: string) => void;
}

interface ApprovalCardProps {
  readonly draft: ApprovalDraft;
  readonly dontSay: readonly ClaimRule[];
  readonly claimsOn: boolean;
  readonly canApprove: boolean;
  readonly isLive: boolean;
  readonly isEditing: boolean;
  readonly onToggleEdit: () => void;
  readonly onApprove: () => void;
  readonly onChange: (body: string, subject?: string | null) => void;
  readonly onCommit: () => void;
  readonly onHold: () => void;
  readonly onSkip: () => void;
}

function ApprovalCard({
  draft,
  dontSay,
  claimsOn,
  canApprove,
  isLive,
  isEditing,
  onToggleEdit,
  onApprove,
  onChange,
  onCommit,
  onHold,
  onSkip,
}: ApprovalCardProps) {
  const violations = lintClaimsText(`${draft.subject ?? ""}\n${draft.body}`, dontSay, claimsOn);
  const isBlocked = violations.length > 0 || (claimsOn && draft.lintStatus === "blocked");
  const isApproved = draft.status === "approved";
  const isHeld = draft.status === "held";
  const approveDisabled = isBlocked || isApproved || (!canApprove && !isLive);

  return (
    <article className="flex flex-col gap-2.5 rounded-lg border border-border bg-secondary p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <ChannelBadge kind={draft.channel} size={18} />
          <OrgEmblem name={draft.company} size="sm" />
          <span className="truncate text-xs font-semibold">{draft.contact}</span>
          <span className="truncate text-xs text-muted-foreground">{draft.company}</span>
          <span className="rounded-full bg-card px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{draft.pipeline}</span>
        </div>
        <div className="flex items-center gap-1.5">
          {isBlocked ? (
            <span className="rounded-full bg-destructive-wash px-2 py-0.5 text-[11px] font-semibold text-destructive">Claims blocked</span>
          ) : isApproved ? (
            <span className="rounded-full bg-ok-wash px-2 py-0.5 font-mono text-[11px] font-semibold text-ok">Signed</span>
          ) : isHeld ? (
            <span className="rounded-full bg-warn-wash px-2 py-0.5 text-[11px] font-semibold text-warn">Held</span>
          ) : (
            <span className="rounded-full bg-ok-wash px-2 py-0.5 text-[11px] font-semibold text-ok">Claims clean</span>
          )}
        </div>
      </div>

      {draft.subject && !isEditing && (
        <div className="text-xs font-semibold text-foreground">{draft.subject}</div>
      )}

      {isEditing ? (
        <div className="flex flex-col gap-1.5">
          <Input
            type="text"
            aria-label={`Edit subject for ${draft.contact}`}
            value={draft.subject ?? ""}
            onChange={(e) => onChange(draft.body, e.target.value)}
            onBlur={onCommit}
            placeholder="Subject line"
            className="w-full rounded-md border border-input bg-card px-2 py-1 text-xs font-medium text-foreground"
          />
          <Textarea
            aria-label={`Edit draft for ${draft.contact}`}
            value={draft.body}
            onChange={(e) => onChange(e.target.value, draft.subject)}
            onBlur={onCommit}
            rows={3}
            className="w-full rounded-md border border-input bg-card p-2 text-xs text-foreground"
          />
          {violations.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {violations.map((v) => (
                <span key={v.phrase} className="rounded-md bg-destructive-wash px-2 py-0.5 font-mono text-[11px] text-destructive">
                  {v.phrase} → {v.fix}
                </span>
              ))}
            </div>
          )}
        </div>
      ) : (
        <p className="text-xs leading-relaxed text-foreground">{draft.body}</p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="truncate text-[11px] text-muted-foreground">
          {draft.author} · {draft.signal}
        </span>
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={onToggleEdit} className="rounded-md border border-input bg-card px-2.5 py-1 text-xs font-medium hover:bg-accent">
            {isEditing ? "Done" : "Edit"}
          </button>
          <button
            type="button"
            data-story='spec/app/index.md, "Story: Navigate and operate the unified workspace"'
            data-quint="approveDraft"
            disabled={approveDisabled}
            onClick={onApprove}
            className="rounded-md bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground disabled:opacity-40"
          >
            Approve
          </button>
          <button type="button" onClick={onHold} className="rounded-md border border-input bg-card px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-accent">
            Hold
          </button>
          <button type="button" onClick={onSkip} className="rounded-md border border-input bg-card px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-accent">
            Skip
          </button>
        </div>
      </div>
    </article>
  );
}

function TodayKpiStrip({
  project,
  signalsOn,
  totalPendingSql,
  totalApprovedSql,
  onOpenSurface,
  onJumpToReadiness,
}: {
  readonly project: ProjectData;
  readonly signalsOn: boolean;
  readonly totalPendingSql: number;
  readonly totalApprovedSql: number;
  readonly onOpenSurface: (surface: SurfaceId) => void;
  readonly onJumpToReadiness: (readiness: "Ready" | "Enriching" | "Held" | "STOP") => void;
}) {
  const readyPct = project.funnel.contactsTotal > 0
    ? Math.round((project.funnel.contactsReady / project.funnel.contactsTotal) * 100)
    : 0;

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <button
        type="button"
        onClick={() => onOpenSurface("markets")}
        className="flex flex-col gap-1.5 rounded-xl border border-border bg-card p-3.5 text-left shadow-sm transition-colors hover:bg-secondary"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">Active Markets</span>
          {project.funnel.marketsIgnored > 0 && (
            <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
              {project.funnel.marketsIgnored} ignored
            </span>
          )}
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-mono text-2xl font-bold tracking-tight tabular-nums">
            {project.funnel.marketsActive.toLocaleString()}
          </span>
          <span className="font-mono text-[11px] text-muted-foreground">
            {project.funnel.marketsTesting} testing · {project.funnel.marketsPaused} paused
          </span>
        </div>
      </button>

      <button
        type="button"
        onClick={() => onJumpToReadiness("Ready")}
        className="flex flex-col gap-1.5 rounded-xl border border-border bg-card p-3.5 text-left shadow-sm transition-colors hover:bg-secondary"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">Ready Contacts</span>
          <span className="rounded-full bg-ok-wash px-2 py-0.5 font-mono text-[10px] font-semibold text-ok">
            {readyPct}%
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-mono text-2xl font-bold tracking-tight tabular-nums">
            {project.funnel.contactsReady.toLocaleString()}
          </span>
          <span className="font-mono text-[11px] text-muted-foreground">
            of {project.funnel.contactsTotal.toLocaleString()} ({project.funnel.orgsTotal.toLocaleString()} orgs)
          </span>
        </div>
      </button>

      <section className="flex flex-col gap-1.5 rounded-xl border border-border bg-card p-3.5 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">Pending Approvals</span>
          {project.approvalsBlockedCount > 0 && (
            <span className="rounded-full bg-destructive-wash px-2 py-0.5 font-mono text-[10px] font-semibold text-destructive">
              {project.approvalsBlockedCount} blocked
            </span>
          )}
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-mono text-2xl font-bold tracking-tight tabular-nums">
            {totalPendingSql.toLocaleString()}
          </span>
          <span className="font-mono text-[11px] text-ok">
            {totalApprovedSql.toLocaleString()} approved
          </span>
        </div>
      </section>

      <div className="flex flex-col gap-1.5 rounded-xl border border-border bg-card p-3.5 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">Replies & Signals</span>
          <span className="font-mono text-[10px] text-muted-foreground">
            {project.funnel.deadlinesUpcoming} deadlines
          </span>
        </div>
        <div className="flex items-center gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => onOpenSurface("inbox")}
            className="flex flex-1 items-baseline justify-between rounded-lg bg-secondary px-2.5 py-1.5 hover:bg-accent"
          >
            <span className="text-[11px] text-muted-foreground">Replies</span>
            <span className="font-mono text-base font-bold tabular-nums">{project.funnel.repliesTotal.toLocaleString()}</span>
          </button>
          {signalsOn && (
            <button
              type="button"
              onClick={() => onOpenSurface("signals")}
              className="flex flex-1 items-baseline justify-between rounded-lg bg-secondary px-2.5 py-1.5 hover:bg-accent"
            >
              <span className="text-[11px] text-muted-foreground">Signals</span>
              <span className="font-mono text-base font-bold tabular-nums">{project.funnel.signalsNew.toLocaleString()}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function TodayRightRail({
  project,
  onOpenSurface,
}: {
  readonly project: ProjectData;
  readonly onOpenSurface: (surface: SurfaceId) => void;
}) {
  return (
    <div className="flex flex-col gap-4 lg:col-span-4">
      <section className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Upcoming Deadlines</h2>
          <span className="font-mono text-xs text-muted-foreground">{project.deadlines.length}</span>
        </div>
        {project.deadlines.length > 0 ? (
          project.deadlines.slice(0, 6).map((dl) => {
            const cd = formatDeadlineCountdown(dl.deadlineAt);
            return (
              <div key={dl.id} className="flex items-center justify-between gap-2 rounded-lg bg-secondary px-2.5 py-2">
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold">{dl.title}</div>
                  <div className="font-mono text-[10px] text-muted-foreground">
                    {dl.pipelineSlug}{dl.eligibilityVerdict ? ` · ${dl.eligibilityVerdict}` : ""}
                  </div>
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold ${toneWashClass(cd.tone)}`}>
                  {cd.label}
                </span>
              </div>
            );
          })
        ) : (
          <p className="text-xs text-muted-foreground">No upcoming CfP, grant, or event deadlines.</p>
        )}
      </section>

      <section className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Unread & Recent Replies</h2>
          <button
            type="button"
            onClick={() => onOpenSurface("inbox")}
            className="text-xs font-semibold text-primary hover:underline"
          >
            Open Inbox
          </button>
        </div>
        {project.inbox.length > 0 ? (
          project.inbox.slice(0, 4).map((th) => (
            <button
              key={th.id}
              type="button"
              onClick={() => onOpenSurface("inbox")}
              className="flex flex-col gap-1 rounded-lg border border-border bg-secondary p-2.5 text-left hover:bg-accent"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold">{th.contact}</span>
                <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{th.intent} · {th.time}</span>
              </div>
              <p className="line-clamp-2 text-[11px] text-muted-foreground">{th.snippet}</p>
            </button>
          ))
        ) : (
          <div className="flex flex-col gap-2 rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
            <span>No inbound replies logged yet.</span>
            <button
              type="button"
              onClick={() => onOpenSurface("inbox")}
              className="w-fit rounded-md border border-input bg-card px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-accent"
            >
              + Log Inbound Reply
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

export function TodaySurface({
  project,
  claimsOn,
  signalsOn,
  pendingApprovals,
  approvedDrafts,
  canApprove,
  isLive,
  onSelectTrack,
  onOpenSurface,
  onJumpToReadiness,
  onApproveDraft,
  onUpdateDraftBody,
  onCommitDraftEdit,
  onHoldDraft,
  onSkipDraft,
}: TodaySurfaceProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [queueFilter, setQueueFilter] = useState<"all" | "clean" | "blocked" | "approved">("all");
  const [visibleCount, setVisibleCount] = useState(12);

  const nonSkipped = project.approvals.filter((d) => d.status !== "skipped");
  const filteredDrafts = nonSkipped.filter((d) => {
    const violations = lintClaimsText(`${d.subject ?? ""}\n${d.body}`, project.dontSay, claimsOn);
    const blocked = violations.length > 0 || (claimsOn && d.lintStatus === "blocked");
    if (queueFilter === "clean") return d.status === "pending" && !blocked;
    if (queueFilter === "blocked") return blocked;
    if (queueFilter === "approved") return d.status === "approved";
    return true;
  });
  const shownDrafts = filteredDrafts.slice(0, visibleCount);
  const funnelStages = buildFunnelStages(project);
  const totalPendingSql = isLive ? project.funnel.draftsPending : pendingApprovals;
  const totalApprovedSql = isLive ? project.funnel.draftsApproved : approvedDrafts;

  return (
    <div className="flex flex-col gap-4">
      <TodayKpiStrip
        project={project}
        signalsOn={signalsOn}
        totalPendingSql={totalPendingSql}
        totalApprovedSql={totalApprovedSql}
        onOpenSurface={onOpenSurface}
        onJumpToReadiness={onJumpToReadiness}
      />

      {project.tracks.length > 0 && (
        <section className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Campaign Tracks</h2>
            <span className="font-mono text-xs text-muted-foreground">
              {project.tracks.filter((t) => t.status === "active").length} active · click to scope workspace
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
            {project.tracks.map((track) => {
              const isSelected = project.activeTrack === track.slug;
              return (
                <button
                  key={track.slug}
                  type="button"
                  onClick={() => onSelectTrack(isSelected ? null : track.slug)}
                  className={`flex flex-col gap-2 rounded-lg border p-3 text-left transition-colors ${
                    isSelected ? "border-primary bg-accent" : "border-border bg-secondary hover:bg-accent"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold">{track.name}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        track.status === "active" ? "bg-ok-wash text-ok" : "bg-warn-wash text-warn"
                      }`}
                    >
                      {track.status}
                    </span>
                  </div>
                  {track.goal && (
                    <p className="line-clamp-1 text-[11px] text-muted-foreground">{track.goal}</p>
                  )}
                  <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px] text-muted-foreground">
                    <span>{track.orgsCount.toLocaleString()} orgs</span>
                    <span className="text-ok">{track.contactsReady.toLocaleString()} ready</span>
                    <span>{track.draftsPending.toLocaleString()} drafts</span>
                    <span>{track.signalsCount.toLocaleString()} signals</span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-sm lg:col-span-6">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Real Pipeline Funnel</h2>
            <span className="font-mono text-xs text-muted-foreground">
              {project.activeTrack ? `track: ${project.activeTrack}` : "all tracks"}
            </span>
          </div>
          <FunnelChart stages={funnelStages} />
        </section>

        <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-sm lg:col-span-6">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Contact Readiness & Hold Reasons</h2>
            <span className="font-mono text-xs text-muted-foreground">
              {project.funnel.contactsHeld.toLocaleString()} held
            </span>
          </div>
          <ReadinessBar breakdown={project.readinessBreakdown} onSelectReadiness={onJumpToReadiness} />
        </section>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-sm lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold">Approval Queue</h2>
              <span className="rounded-full bg-accent px-2 py-0.5 font-mono text-[11px] font-semibold text-primary">
                {totalPendingSql.toLocaleString()} pending
              </span>
              <span className="rounded-full bg-ok-wash px-2 py-0.5 font-mono text-[11px] font-semibold text-ok">
                {totalApprovedSql.toLocaleString()} signed
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(["all", "clean", "blocked", "approved"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setQueueFilter(tab)}
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    queueFilter === tab ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:bg-accent"
                  }`}
                >
                  {tab === "all" ? "All" : tab === "clean" ? "Ready" : tab === "blocked" ? "Blocked" : "Signed"}
                </button>
              ))}
              <span className="font-mono text-[11px] text-muted-foreground">
                {claimsOn ? "Claims ON" : "Claims OFF"}
              </span>
            </div>
          </div>

          {totalPendingSql > project.approvals.length && (
            <p className="rounded-md bg-secondary px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground">
              Showing top {project.approvals.length} queued items out of {totalPendingSql.toLocaleString()} pending drafts in SQLite.
            </p>
          )}

          {shownDrafts.length > 0 ? (
            <div className="flex flex-col gap-2.5">
              {shownDrafts.map((draft) => {
                const isEditing = editingId === draft.id;
                return (
                  <ApprovalCard
                    key={draft.id}
                    draft={draft}
                    dontSay={project.dontSay}
                    claimsOn={claimsOn}
                    canApprove={canApprove}
                    isLive={isLive}
                    isEditing={isEditing}
                    onToggleEdit={() => {
                      if (isEditing) {
                        onCommitDraftEdit(draft.id, draft.body, draft.subject);
                        setEditingId(null);
                      } else {
                        setEditingId(draft.id);
                      }
                    }}
                    onApprove={() => onApproveDraft(draft)}
                    onChange={(body, subject) => onUpdateDraftBody(draft.id, body, subject)}
                    onCommit={() => onCommitDraftEdit(draft.id, draft.body, draft.subject)}
                    onHold={() => onHoldDraft(draft.id)}
                    onSkip={() => onSkipDraft(draft.id)}
                  />
                );
              })}
              {filteredDrafts.length > visibleCount && (
                <button
                  type="button"
                  onClick={() => setVisibleCount((n) => n + 15)}
                  className="self-center rounded-md border border-input bg-card px-3 py-1.5 text-xs font-medium hover:bg-secondary"
                >
                  Show more ({filteredDrafts.length - visibleCount} remaining in batch)
                </button>
              )}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
              No outreach drafts match this filter. Stage drafts from Markets or Signals when ready.
            </div>
          )}
        </section>

        <TodayRightRail project={project} onOpenSurface={onOpenSurface} />
      </div>
    </div>
  );
}
