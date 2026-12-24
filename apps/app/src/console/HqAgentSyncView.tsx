import { CopyLinkButton } from "./CopyLinkButton.tsx";
import { type ChangeEvent, useState } from "react";
import {
  type CrmSummaryResponse,
  type HqPlaybooksSnapshot,
  type SyncedFounderMeeting,
} from "./gojiberry-types.ts";
import { Input, Textarea } from "@autogtm/design-system";

export interface HqAgentSyncViewProps {
  projectId: string;
  dbPath: string;
  simulated?: boolean;
  playbooks: HqPlaybooksSnapshot;
  meetings: SyncedFounderMeeting[] | null;
  meetingsLoading: boolean;
  crmSummary?: CrmSummaryResponse | null;
  crmLoading?: boolean;
  onRefreshCrm?: () => void;
  busyKey: string | null;
  onExportJson: () => Promise<string | null>;
  onImportJson: (rawJson: string) => Promise<boolean>;
}

function formatMeetingMeta(started: string | null, duration: string | null): string {
  const parts: string[] = [];
  if (started) {
    const parsed = Date.parse(started);
    if (Number.isFinite(parsed)) {
      parts.push(
        new Intl.DateTimeFormat("en-US", {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        }).format(new Date(parsed)),
      );
    } else {
      parts.push(started);
    }
  }
  if (duration) parts.push(duration);
  return parts.join(" · ");
}

function formatUsdCents(cents: number): string {
  const dollars = cents / 100;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(dollars);
}

interface CanonicalCrmSummarySectionProps {
  readonly crmSummary: CrmSummaryResponse | null;
  readonly crmLoading: boolean;
  readonly busyKey: string | null;
  readonly onRefreshCrm?: () => void;
}

function CanonicalCrmSummarySection({
  crmSummary,
  crmLoading,
  busyKey,
  onRefreshCrm,
}: CanonicalCrmSummarySectionProps) {
  return (
    <section aria-label="Canonical CRM and pipeline summary" className="space-y-3 border-b border-border pb-6">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Canonical CRM · Pipeline · Agenda · Outcomes
        </h2>
        {onRefreshCrm ? (
          <button
            type="button"
            disabled={crmLoading || busyKey !== null}
            onClick={onRefreshCrm}
            className="rounded-md border border-border bg-card px-2 py-0.5 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-45"
          >
            {crmLoading ? "Loading..." : "Refresh"}
          </button>
        ) : null}
      </div>

      {crmSummary ? (
        <div className="space-y-2.5">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <div className="rounded-md border border-border bg-card px-3 py-2">
              <div className="text-[11px] text-muted-foreground">Contacts</div>
              <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                {crmSummary.contacts.total}
                {crmSummary.contacts.suppressed > 0 ? ` (${crmSummary.contacts.suppressed} STOP)` : ""}
              </div>
            </div>
            <div className="rounded-md border border-border bg-card px-3 py-2">
              <div className="text-[11px] text-muted-foreground">Pipeline Deals</div>
              <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                {crmSummary.pipeline.open} open · {crmSummary.pipeline.achieved} won
              </div>
            </div>
            <div className="rounded-md border border-border bg-card px-3 py-2">
              <div className="text-[11px] text-muted-foreground">Agenda Next Steps</div>
              <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                {crmSummary.agenda.total}
                {crmSummary.agenda.blockers.length > 0 ? ` · ${crmSummary.agenda.blockers.length} blocked` : ""}
              </div>
            </div>
            <div className="rounded-md border border-border bg-card px-3 py-2">
              <div className="text-[11px] text-muted-foreground">Outcomes</div>
              <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                {crmSummary.outcomes.humanReplies} replies · {formatUsdCents(crmSummary.outcomes.revenueCents)}
              </div>
            </div>
            <div className="rounded-md border border-border bg-card px-3 py-2">
              <div className="text-[11px] text-muted-foreground">Approval Queue</div>
              <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                {crmSummary.reconciled.approvalQueue.pending} pending / {crmSummary.reconciled.approvalQueue.total}
              </div>
            </div>
            <div className="rounded-md border border-border bg-card px-3 py-2">
              <div className="text-[11px] text-muted-foreground">Suppressions</div>
              <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                {crmSummary.suppressions.workspaceTotal} global · {crmSummary.reconciled.waves.fencedStopped} fenced
              </div>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {crmSummary.prospecting.note}
          </p>
        </div>
      ) : (
        <p className="py-1 text-xs text-muted-foreground">
          {crmLoading
            ? "Reading canonical CRM, pipeline, agenda, and outcomes tables..."
            : "Read-only bridge to canonical engine contacts, opportunities, pipeline, agenda, and outcomes (gtm_crm_summary)."}
        </p>
      )}
    </section>
  );
}

export function HqAgentSyncView({
  projectId,
  dbPath,
  simulated = true,
  playbooks,
  meetings,
  meetingsLoading,
  crmSummary = null,
  crmLoading = false,
  onRefreshCrm,
  busyKey,
  onExportJson,
  onImportJson,
}: HqAgentSyncViewProps) {
  const [exportedText, setExportedText] = useState<string | null>(null);
  const [importText, setImportText] = useState("");
  const meetingList = meetings ?? [];
  const escapedDbPath = dbPath.replaceAll("'", "'\\''");
  const mcpCommand = simulated
    ? `pnpm -s gtm --db '${escapedDbPath}' mcp`
    : `pnpm -s gtm --live --db '${escapedDbPath}' mcp`;

  const handleExport = async () => {
    const jsonText = await onExportJson();
    if (!jsonText) return;
    setExportedText(jsonText);
    try {
      const blob = new Blob([jsonText], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "autogtm-shared-state-all-projects.json";
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      return;
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    void file.text().then((content) => setImportText(content));
  };

  const handleImport = async () => {
    if (!importText.trim()) return;
    const ok = await onImportJson(importText);
    if (ok) setImportText("");
  };

  return (
    <section aria-label="Agent and sync settings" className="flex min-h-0 min-w-0 flex-1 flex-col bg-background lg:h-full">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-border px-6">
        <h1 className="font-medium text-foreground">Agent &amp; Sync</h1>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-ok" />
          {simulated ? "Simulation" : "Live workspace"}
        </span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="max-w-2xl space-y-8 px-6 py-7">
        <div className="space-y-2 border-b border-border pb-6">
          <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            MCP Connection
          </h2>
          <div className="flex items-center justify-between gap-4 py-1">
            <div>
              <div className="wrap-anywhere font-mono text-xs text-foreground">{mcpCommand}</div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {simulated
                  ? "Use this console’s simulation ledger. Keep drafts and evidence in the local rehearsal."
                  : "Connect agents to this live zero-mock workspace ledger (armed: false, 0 auto-sends)."}
              </p>
            </div>
            <CopyLinkButton
              value={mcpCommand}
              label="Copy"
              className="shrink-0 rounded-md border border-border bg-card px-2.5 py-1 text-xs text-foreground hover:bg-secondary"
            />
          </div>
        </div>

        <CanonicalCrmSummarySection
          crmSummary={crmSummary}
          crmLoading={crmLoading}
          busyKey={busyKey}
          onRefreshCrm={onRefreshCrm}
        />

        <section aria-label="Synced Founder Calls" className="space-y-2 border-b border-border pb-6">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Synced Founder Calls
            </h2>
            <span className="text-xs tabular-nums text-muted-foreground">
              {meetingsLoading && meetingList.length === 0
                ? "Loading..."
                : `${meetingList.length} synced`}
            </span>
          </div>

          {meetingList.length === 0 ? (
            <p className="py-1 text-xs text-muted-foreground">
              {meetingsLoading
                ? "Reading local founder call notes..."
                : "No local founder calls found in ~/.autogtm/local-meetings/. Call transcripts stay strictly local on this machine (never pushed via sync.sh)."}
            </p>
          ) : (
            <div className="divide-y divide-border">
              {meetingList.map((meeting) => {
                const meta = formatMeetingMeta(meeting.started, meeting.duration);
                return (
                  <div key={meeting.slug} className="flex items-start justify-between gap-4 py-3 first:pt-1">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className="text-xs font-medium text-foreground">{meeting.title}</span>
                        {meta ? (
                          <span className="text-xs tabular-nums text-muted-foreground">{meta}</span>
                        ) : null}
                      </div>
                      <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                        {meeting.summary}
                      </p>
                    </div>
                    <CopyLinkButton
                      value={meeting.copyPrompt}
                      label="Copy for Agent"
                      className="shrink-0 rounded-md border border-border bg-card px-2.5 py-1 text-xs text-foreground hover:bg-secondary"
                    />
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <div className="space-y-2 border-b border-border pb-6">
          <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Agent Prompts
          </h2>
          <div className="divide-y divide-border">
            {playbooks.agentPrompts.map((item) => {
              const promptText = item.prompt.replaceAll("{{project}}", projectId);
              return (
                <div key={item.id} className="flex items-start justify-between gap-4 py-3 first:pt-1">
                  <div className="min-w-0 space-y-1">
                    <div className="text-xs font-medium text-foreground">{item.client}</div>
                    <p className="text-xs leading-relaxed text-muted-foreground">{promptText}</p>
                  </div>
                  <CopyLinkButton
                    value={promptText}
                    label="Copy"
                    className="shrink-0 rounded-md border border-border bg-card px-2.5 py-1 text-xs text-foreground hover:bg-secondary"
                  />
                </div>
              );
            })}
          </div>
        </div>

        <div className="space-y-5">
          <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Share State with Shaw
          </h2>

          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-5">
            <div>
              <div className="text-xs font-medium text-foreground">Export JSON</div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Excludes nubs-personal by default; includes shared projects, signals, waves, suppressions, and vault references. Review the file before sharing.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleExport()}
                className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-45"
              >
                {busyKey === "export-json" ? "Exporting..." : "Export JSON for Shaw"}
              </button>
              {exportedText ? (
                <CopyLinkButton
                  value={exportedText}
                  label="Copy JSON"
                  className="rounded-md border border-border bg-card px-3 py-1.5 text-xs text-foreground hover:bg-secondary"
                />
              ) : null}
            </div>
          </div>

          <div className="space-y-2.5">
            <div>
              <div className="text-xs font-medium text-foreground">Import JSON</div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {simulated
                  ? "Select or paste a simulation snapshot to check it against this ledger. Import changes into a fresh simulation using the CLI."
                  : "Select or paste a live snapshot to check it against this ledger. Import changes into a fresh live ledger using the CLI."}
              </p>
            </div>
            <Input
              type="file"
              accept=".json,application/json"
              aria-label="Choose shared state JSON file"
              onChange={handleFileChange}
              className="block w-full text-xs text-muted-foreground file:mr-2.5 file:rounded-md file:border file:border-border file:bg-secondary file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-foreground"
            />
            <Textarea
              aria-label="Shared state JSON payload"
              rows={3}
              value={importText}
              onChange={(event) => setImportText(event.target.value)}
              placeholder="Paste exported JSON snapshot..."
              className="w-full rounded-md border border-input bg-card p-2.5 font-mono text-xs text-foreground placeholder:text-muted-foreground"
            />
            <button
              type="button"
              disabled={busyKey !== null || !importText.trim()}
              onClick={() => void handleImport()}
              className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-45"
            >
              {busyKey === "import-json" ? "Importing..." : "Import JSON"}
            </button>
          </div>
        </div>
      </div>
      </div>
    </section>
  );
}
