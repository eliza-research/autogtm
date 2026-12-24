import { CuaSkillsGridSection } from "./CuaSkillsGridSection.tsx";
import { HandoffBuilderSection } from "./HandoffBuilderSection.tsx";
import { MetaTriageSection } from "./MetaTriageSection.tsx";
import {
  type AccountSummary,
  type GenerateMetaHandoffInput,
  type MetaCuaSnapshot,
  type MetaHandoffLinkPreview,
  type MetaTriageItem,
} from "./types.ts";

export interface MetaCuaPanelProps {
  snapshot: MetaCuaSnapshot;
  accounts: AccountSummary[];
  reviewer: string;
  busyKey: string | null;
  onApproveTriage: (
    item: MetaTriageItem,
    options: { createAction: boolean; accountId?: string },
  ) => void;
  onDismissTriage: (
    item: MetaTriageItem,
    options: { suppressAuthor: boolean; reason: string },
  ) => void;
  onGenerateHandoffLink: (input: GenerateMetaHandoffInput) => Promise<MetaHandoffLinkPreview | null>;
  onOpenAction: (actionId: string) => void;
}

// spec/app/index.md, "Story: Browse the workspace"
export function MetaCuaPanel({
  snapshot,
  accounts,
  reviewer,
  busyKey,
  onApproveTriage,
  onDismissTriage,
  onGenerateHandoffLink,
  onOpenAction,
}: MetaCuaPanelProps) {
  const blockedTotal = snapshot.triageCounts.blockedSuppressed + snapshot.triageCounts.blockedMinor;

  return (
    <div className="space-y-6 wrap-anywhere">
      <section aria-label="Meta and CUA summary" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-panel border border-border bg-card p-3.5 shadow-sm">
          <div className="text-xs font-medium text-muted-foreground">Pending Triage</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="font-mono text-lg font-semibold text-foreground">
              {snapshot.triageCounts.pendingApproval}
            </span>
            <span
              className={
                snapshot.triageCounts.pendingApproval > 0
                  ? "rounded-full border border-warn/30 bg-warn-wash px-2 py-0.5 text-xs font-medium text-warn"
                  : "rounded-full border border-ok/30 bg-ok-wash px-2 py-0.5 text-xs font-medium text-ok"
              }
            >
              {snapshot.triageCounts.approved} approved
            </span>
          </div>
        </div>

        <div className="rounded-panel border border-border bg-card p-3.5 shadow-sm">
          <div className="text-xs font-medium text-muted-foreground">Blocked STOP/Minor</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="font-mono text-lg font-semibold text-foreground">{blockedTotal}</span>
            <span className="rounded-full border border-destructive/30 bg-destructive-wash px-2 py-0.5 text-xs font-medium text-destructive">
              {snapshot.triageCounts.blockedSuppressed} STOP · {snapshot.triageCounts.blockedMinor} Minor
            </span>
          </div>
        </div>

        <div className="rounded-panel border border-border bg-card p-3.5 shadow-sm">
          <div className="text-xs font-medium text-muted-foreground">{snapshot.skills.length} CUA Skills</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="font-mono text-lg font-semibold text-foreground">
              {snapshot.skills.filter((skill) => skill.safetyGatesVerified).length}/{snapshot.skills.length}
            </span>
            <span className="rounded-full border border-ok/30 bg-ok-wash px-2 py-0.5 text-xs font-medium text-ok">
              Safety Gates Verified
            </span>
          </div>
        </div>

        <div className="rounded-panel border border-border bg-card p-3.5 shadow-sm">
          <div className="text-xs font-medium text-muted-foreground">
            Isolated Chrome Profile · 0 Auto-Sends
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="truncate font-mono text-sm font-semibold text-foreground" title={snapshot.productId}>
              {snapshot.productId}
            </span>
            <span className="rounded-full border border-ok/30 bg-ok-wash px-2 py-0.5 text-xs font-medium text-ok">
              1 Acct / Profile
            </span>
          </div>
        </div>
      </section>

      <MetaTriageSection
        items={snapshot.triageItems}
        counts={snapshot.triageCounts}
        accounts={accounts}
        reviewer={reviewer}
        busyKey={busyKey}
        onApproveTriage={onApproveTriage}
        onDismissTriage={onDismissTriage}
        onOpenAction={onOpenAction}
      />

      <CuaSkillsGridSection
        skills={snapshot.skills}
        outcomes={snapshot.cuaOutcomes}
        profileIsolation={snapshot.profileIsolation}
      />

      {snapshot.defaultHandoffPreview ? (
        <HandoffBuilderSection
          key={snapshot.defaultHandoffPreview.linkDigest}
          defaultPreview={snapshot.defaultHandoffPreview}
          supplyDeficits={snapshot.supplyDeficits}
          scoutRuns={snapshot.scoutRuns}
          busyKey={busyKey}
          onGenerateHandoffLink={onGenerateHandoffLink}
        />
      ) : null}
    </div>
  );
}
