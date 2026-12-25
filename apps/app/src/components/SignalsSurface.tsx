// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import { Input } from "@autogtm/design-system";
import { useState } from "react";
import { computeSignalVolumes, formatDeadlineCountdown } from "../data/demo-data.ts";
import { toneWashClass } from "../data/tones.ts";
import type { ChannelKind, ProjectData, SignalItem } from "../data/types.ts";
import { RadialRing, SourceVolumeChart } from "./charts.tsx";
import { ChannelBadge, OrgEmblem } from "./icons.tsx";

export interface SignalsSurfaceProps {
  readonly project: ProjectData;
  readonly onAddSignal: (input: { readonly summary: string; readonly kind: string; readonly score: number; readonly sourceUrl?: string }) => void;
  readonly onStageSignalDraft: (signal: SignalItem) => void;
  readonly onDismissSignal: (signalId: string) => void;
  readonly onAddStopTarget: (target: string) => void;
}

const SOURCE_FILTERS: readonly ("all" | ChannelKind)[] = ["all", "Reddit", "GitHub", "Hiring", "Events", "Funding", "X", "LinkedIn"];

export function SignalsSurface({
  project,
  onAddSignal,
  onStageSignalDraft,
  onDismissSignal,
  onAddStopTarget,
}: SignalsSurfaceProps) {
  const [sourceFilter, setSourceFilter] = useState<"all" | ChannelKind>("all");
  const [stopInput, setStopInput] = useState("");
  const [showAddSignal, setShowAddSignal] = useState(false);
  const [summaryInput, setSummaryInput] = useState("");
  const [kindInput, setKindInput] = useState("switching_pain");
  const [scoreInput, setScoreInput] = useState("85");
  const [urlInput, setUrlInput] = useState("");

  const activeSignals = project.signals.filter((s) => s.status !== "dismissed");
  const volumes = computeSignalVolumes(activeSignals);
  const filtered = activeSignals.filter((sig) => sourceFilter === "all" || sig.source === sourceFilter);

  const handleAddStop = () => {
    const clean = stopInput.trim().toLowerCase();
    if (!clean) return;
    onAddStopTarget(clean);
    setStopInput("");
  };

  const handleCreateSignal = () => {
    const clean = summaryInput.trim();
    if (!clean) return;
    const parsedScore = Math.min(100, Math.max(1, Number.parseInt(scoreInput, 10) || 80));
    onAddSignal({
      summary: clean,
      kind: kindInput,
      score: parsedScore,
      ...(urlInput.trim().length > 0 ? { sourceUrl: urlInput.trim() } : {}),
    });
    setSummaryInput("");
    setUrlInput("");
    setShowAddSignal(false);
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <div className="flex flex-col gap-4 lg:col-span-8">
        <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Signals by Source</h2>
            <span className="font-mono text-xs text-muted-foreground">{activeSignals.length} active</span>
          </div>
          <SourceVolumeChart volumes={volumes} />
        </section>

        <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold">Signal Stream</h2>
              <button
                type="button"
                onClick={() => setShowAddSignal((v) => !v)}
                className="rounded-md bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground"
              >
                {showAddSignal ? "Cancel" : "+ Add Signal"}
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {SOURCE_FILTERS.map((src) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => setSourceFilter(src)}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${
                    sourceFilter === src
                      ? "bg-primary text-primary-foreground"
                      : "bg-secondary text-muted-foreground hover:bg-accent"
                  }`}
                >
                  {src !== "all" && <ChannelBadge kind={src} size={14} />}
                  <span>{src === "all" ? "All" : src}</span>
                </button>
              ))}
            </div>
          </div>

          {showAddSignal && (
            <div className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-secondary p-3 md:grid-cols-12">
              <Input
                type="text"
                aria-label="Signal summary"
                value={summaryInput}
                onChange={(e) => setSummaryInput(e.target.value)}
                placeholder="Buying trigger or switching pain summary"
                className="rounded-md border border-input bg-card px-2.5 py-1.5 text-xs md:col-span-5"
              />
              <select
                aria-label="Signal kind"
                value={kindInput}
                onChange={(e) => setKindInput(e.target.value)}
                className="rounded-md border border-input bg-card px-2 py-1.5 text-xs md:col-span-2"
              >
                <option value="switching_pain">Reddit / Pain</option>
                <option value="hiring_signal">Hiring</option>
                <option value="github_pr">GitHub</option>
                <option value="funding_round">Funding</option>
                <option value="event_deadline">Event / CfP</option>
                <option value="linkedin_post">LinkedIn</option>
              </select>
              <Input
                type="number"
                aria-label="Signal score"
                value={scoreInput}
                onChange={(e) => setScoreInput(e.target.value)}
                min={1}
                max={100}
                className="rounded-md border border-input bg-card px-2 py-1.5 font-mono text-xs md:col-span-1"
              />
              <Input
                type="url"
                aria-label="Source URL"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="Source URL (optional)"
                className="rounded-md border border-input bg-card px-2.5 py-1.5 text-xs md:col-span-3"
              />
              <button
                type="button"
                disabled={summaryInput.trim().length === 0}
                onClick={handleCreateSignal}
                className="rounded-md bg-primary px-2.5 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-40 md:col-span-1"
              >
                Save
              </button>
            </div>
          )}

          {filtered.length > 0 ? (
            <div className="flex flex-col gap-2">
              {filtered.map((sig) => (
                <article
                  key={sig.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-secondary p-3"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <ChannelBadge kind={sig.source} size={20} />
                    <OrgEmblem name={sig.org} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-xs font-semibold">{sig.org}</span>
                        <span className="truncate text-xs text-muted-foreground">{sig.contact}</span>
                        <span className="rounded-full bg-card px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">{sig.pipelineSlug}</span>
                        <span className="font-mono text-[11px] text-muted-foreground">{sig.time}</span>
                      </div>
                      <p className="text-xs text-foreground">{sig.text}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <RadialRing value={sig.score} max={100} tone={sig.score >= 85 ? "ok" : "primary"} size={32} />
                    <button
                      type="button"
                      disabled={sig.drafted}
                      onClick={() => onStageSignalDraft(sig)}
                      className="rounded-md bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground disabled:opacity-45"
                    >
                      {sig.drafted ? "Staged" : "+ Draft"}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDismissSignal(sig.id)}
                      className="rounded-md border border-input bg-card px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-accent"
                    >
                      Dismiss
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <p className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
              No signals match this filter. Click + Add Signal to log a buying trigger or event.
            </p>
          )}
        </section>
      </div>

      <div className="flex flex-col gap-4 lg:col-span-4">
        <section className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Upcoming Deadlines</h2>
            <span className="font-mono text-xs text-muted-foreground">{project.deadlines.length}</span>
          </div>
          {project.deadlines.length > 0 ? (
            project.deadlines.map((dl) => {
              const cd = formatDeadlineCountdown(dl.deadlineAt);
              return (
                <div key={dl.id} className="flex items-center justify-between gap-2 rounded-lg bg-secondary p-2.5">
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

        <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Global Sticky STOP Fence</h2>
            <span className="rounded-full bg-destructive-wash px-2 py-0.5 font-mono text-[11px] font-semibold text-destructive">
              {project.suppressions.length}
            </span>
          </div>
          {project.suppressions.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {project.suppressions.map((sup) => (
                <span
                  key={sup.digest}
                  className="rounded-full bg-destructive-wash px-2.5 py-1 font-mono text-[11px] font-semibold text-destructive"
                  title={`${sup.kind} · ${sup.reason}`}
                >
                  {sup.hint}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">No suppressed domains or emails.</p>
          )}
          <div className="flex gap-1.5">
            <Input
              type="text"
              aria-label="Add domain or email to STOP fence"
              value={stopInput}
              onChange={(e) => setStopInput(e.target.value)}
              placeholder="domain.com or email"
              className="min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 py-1 text-xs"
            />
            <button
              type="button"
              onClick={handleAddStop}
              className="rounded-md bg-destructive px-2.5 py-1 text-xs font-semibold text-destructive-foreground"
            >
              STOP
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
