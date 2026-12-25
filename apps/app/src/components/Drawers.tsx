// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import { Input, Textarea } from "@autogtm/design-system";
import { useState } from "react";
import { AGENT_SKILLS, DEFAULT_STAGES, DEFAULT_SYNC_URL, lintClaimsText } from "../data/demo-data.ts";
import type { ClaimEntry, ExtraModuleKey, ProjectData, SpecModuleKey, WorkbookAccount } from "../data/types.ts";
import { AvatarChip, ChannelBadge, OrgEmblem } from "./icons.tsx";

export interface ModulesDrawerProps {
  readonly open: boolean;
  readonly signalsOn: boolean;
  readonly contentOn: boolean;
  readonly claimsOn: boolean;
  readonly syncOn: boolean;
  readonly extraModules: Readonly<Record<ExtraModuleKey, boolean>>;
  readonly onToggleSpecModule: (moduleName: SpecModuleKey) => void;
  readonly onToggleExtraModule: (moduleName: ExtraModuleKey) => void;
  readonly onClose: () => void;
}

const SPEC_MODULE_ROWS: readonly { readonly key: SpecModuleKey; readonly label: string }[] = [
  { key: "signals", label: "Signals" },
  { key: "content", label: "Content Studio" },
  { key: "claims", label: "Claims Guard" },
  { key: "sync", label: "Team Sync" },
];

const EXTRA_MODULE_ROWS: readonly { readonly key: ExtraModuleKey; readonly label: string }[] = [
  { key: "events", label: "Events & Deadlines" },
  { key: "scoreboard", label: "Scoreboard" },
  { key: "multiPipeline", label: "Multi-Pipeline" },
];

export function ModulesDrawer({
  open,
  signalsOn,
  contentOn,
  claimsOn,
  syncOn,
  extraModules,
  onToggleSpecModule,
  onToggleExtraModule,
  onClose,
}: ModulesDrawerProps) {
  if (!open) return null;

  const specState: Readonly<Record<SpecModuleKey, boolean>> = {
    signals: signalsOn,
    content: contentOn,
    claims: claimsOn,
    sync: syncOn,
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-foreground/25" role="presentation">
      <aside
        aria-label="Modules"
        role="dialog"
        aria-modal="true"
        className="flex h-full w-full max-w-sm flex-col border-l border-border bg-card shadow-lg"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold">Modules</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-input px-2 py-1 text-xs font-medium hover:bg-secondary"
          >
            Close
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
          <div className="flex flex-col gap-1.5">
            <span className="font-mono text-[11px] font-semibold text-muted-foreground">Core · Always On</span>
            <div className="flex flex-wrap gap-1.5">
              {["Markets", "CRM", "Outreach & Inbox"].map((core) => (
                <span key={core} className="rounded-full bg-ok-wash px-2.5 py-1 text-xs font-semibold text-ok">
                  {core}
                </span>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="font-mono text-[11px] font-semibold text-muted-foreground">Composable Modules</span>
            {SPEC_MODULE_ROWS.map((row) => {
              const checked = specState[row.key];
              return (
                <div
                  key={row.key}
                  className="flex items-center justify-between rounded-lg border border-border bg-secondary px-3 py-2.5"
                >
                  <span className="text-xs font-semibold">{row.label}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={checked}
                    aria-label={`Toggle ${row.label}`}
                    data-story='spec/app/index.md, "Story: Navigate and operate the unified workspace"'
                    data-quint="toggleModule"
                    data-module={row.key}
                    onClick={() => onToggleSpecModule(row.key)}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                      checked ? "bg-primary" : "bg-border"
                    }`}
                  >
                    <span
                      className={`inline-block size-3.5 rounded-full bg-card transition-transform ${
                        checked ? "translate-x-4.5" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>
              );
            })}

            {EXTRA_MODULE_ROWS.map((row) => {
              const checked = extraModules[row.key];
              return (
                <div
                  key={row.key}
                  className="flex items-center justify-between rounded-lg border border-border bg-secondary px-3 py-2.5"
                >
                  <span className="text-xs font-semibold">{row.label}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={checked}
                    aria-label={`Toggle ${row.label}`}
                    onClick={() => onToggleExtraModule(row.key)}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                      checked ? "bg-primary" : "bg-border"
                    }`}
                  >
                    <span
                      className={`inline-block size-3.5 rounded-full bg-card transition-transform ${
                        checked ? "translate-x-4.5" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </aside>
    </div>
  );
}

export interface SyncDrawerProps {
  readonly open: boolean;
  readonly project: ProjectData;
  readonly syncOn: boolean;
  readonly syncUrl: string;
  readonly onChangeSyncUrl: (url: string) => void;
  readonly onSaveSyncUrl: (url: string) => void;
  readonly onReleaseLease: (leaseId: string) => void;
  readonly onClose: () => void;
}

export function SyncDrawer({
  open,
  project,
  syncOn,
  syncUrl,
  onChangeSyncUrl,
  onSaveSyncUrl,
  onReleaseLease,
  onClose,
}: SyncDrawerProps) {
  const [tab, setTab] = useState<"sync" | "agents">("sync");
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const maskedSecret = `${project.secretKey.slice(0, 12)}••••••${project.secretKey.slice(-4)}`;
  const joinCmd = `gtm sync join --project ${project.projectId} --key ${revealed ? project.secretKey : maskedSecret}${
    syncUrl !== DEFAULT_SYNC_URL ? ` --url ${syncUrl}` : ""
  }`;

  const copyCommand = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(joinCmd);
    }
    setCopied(true);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-foreground/25" role="presentation">
      <aside
        aria-label="Sync and Agent Pack"
        role="dialog"
        aria-modal="true"
        className="flex h-full w-full max-w-md flex-col border-l border-border bg-card shadow-lg"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">autogtm.xyz</h2>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${syncOn ? "bg-ok-wash text-ok" : "bg-muted text-muted-foreground"}`}>
              {syncOn ? "Synced · 12+1 tables" : "Local only"}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-input px-2 py-1 text-xs font-medium hover:bg-secondary"
          >
            Close
          </button>
        </div>

        <div className="flex gap-1 border-b border-border px-4 py-2">
          <button
            type="button"
            onClick={() => setTab("sync")}
            className={`rounded-md px-3 py-1 text-xs font-semibold ${
              tab === "sync" ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground"
            }`}
          >
            Sync & Leases
          </button>
          <button
            type="button"
            onClick={() => setTab("agents")}
            className={`rounded-md px-3 py-1 text-xs font-semibold ${
              tab === "agents" ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground"
            }`}
          >
            Agent Pack (9+9)
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto p-4">
          {tab === "sync" ? (
            <>
              <div className="flex flex-col gap-1">
                <label htmlFor="sync-worker-url" className="text-xs font-semibold text-muted-foreground">
                  Worker URL
                </label>
                <div className="flex gap-1.5">
                  <Input
                    id="sync-worker-url"
                    type="url"
                    value={syncUrl}
                    onChange={(e) => onChangeSyncUrl(e.target.value)}
                    onBlur={() => onSaveSyncUrl(syncUrl)}
                    className="min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-xs"
                  />
                  {syncUrl !== DEFAULT_SYNC_URL && (
                    <button
                      type="button"
                      onClick={() => {
                        onChangeSyncUrl(DEFAULT_SYNC_URL);
                        onSaveSyncUrl(DEFAULT_SYNC_URL);
                      }}
                      className="rounded-md border border-input px-2 py-1 text-xs font-medium"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-muted-foreground">Project ID</span>
                <div className="rounded-md border border-border bg-secondary px-2.5 py-1.5 font-mono text-xs">
                  {project.projectId}
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-muted-foreground">Secret Key</span>
                <div className="flex items-center gap-1.5">
                  <div className="min-w-0 flex-1 truncate rounded-md border border-border bg-secondary px-2.5 py-1.5 font-mono text-xs">
                    {revealed ? project.secretKey : maskedSecret}
                  </div>
                  <button
                    type="button"
                    onClick={() => setRevealed((v) => !v)}
                    className="rounded-md border border-input px-2.5 py-1.5 text-xs font-medium hover:bg-secondary"
                  >
                    {revealed ? "Hide" : "Reveal"}
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-muted-foreground">Join Command</span>
                <div className="flex items-center gap-1.5">
                  <code className="min-w-0 flex-1 overflow-x-auto rounded-md border border-border bg-secondary px-2.5 py-1.5 font-mono text-[11px] whitespace-nowrap">
                    {joinCmd}
                  </code>
                  <button
                    type="button"
                    onClick={copyCommand}
                    className="rounded-md bg-primary px-2.5 py-1.5 text-xs font-semibold text-primary-foreground"
                  >
                    {copied ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">Active Leases</span>
                  <span className="font-mono text-[11px] text-muted-foreground">{project.leases.length}</span>
                </div>
                {project.leases.length > 0 ? (
                  project.leases.map((lease) => (
                    <div
                      key={lease.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border bg-secondary p-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <AvatarChip name={lease.owner} />
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold">{lease.target}</div>
                          <div className="font-mono text-[10px] text-muted-foreground">
                            {lease.owner} · {lease.expiresIn}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onReleaseLease(lease.id)}
                        className="rounded-md border border-input bg-card px-2 py-1 text-xs font-medium hover:bg-accent"
                      >
                        Release
                      </button>
                    </div>
                  ))
                ) : (
                  <span className="text-xs text-muted-foreground">No active leases</span>
                )}
              </div>
            </>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="rounded-lg border border-border bg-secondary p-3">
                <div className="font-mono text-xs font-semibold">AGENTS.md</div>
                <div className="mt-1 font-mono text-[11px] text-muted-foreground">gtm setup connect --client all</div>
              </div>
              <div className="flex flex-col gap-1.5">
                {AGENT_SKILLS.map((skill) => (
                  <div
                    key={skill.id}
                    className="flex items-center justify-between rounded-lg border border-border bg-secondary px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="rounded-md bg-accent px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary">
                        {skill.step}
                      </span>
                      <span className="font-medium">{skill.id}</span>
                    </div>
                    <span className="font-mono text-[11px] text-muted-foreground">{skill.tool}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

export interface ClaimsDrawerProps {
  readonly open: boolean;
  readonly project: ProjectData;
  readonly onUpsertClaim: (claim: Omit<ClaimEntry, "id">) => void;
  readonly onDeleteClaim: (claim: ClaimEntry) => void;
  readonly onClose: () => void;
}

export function ClaimsDrawer({ open, project, onUpsertClaim, onDeleteClaim, onClose }: ClaimsDrawerProps) {
  const [filter, setFilter] = useState<"all" | ClaimEntry["polarity"]>("all");
  const [code, setCode] = useState("");
  const [polarity, setPolarity] = useState<ClaimEntry["polarity"]>("dont_say");
  const [category, setCategory] = useState("compliance");
  const [text, setText] = useState("");
  const [patternRegex, setPatternRegex] = useState("");

  if (!open) return null;

  const filtered = project.claims.filter((c) => filter === "all" || c.polarity === filter);

  const handleAdd = () => {
    if (!code.trim() || !text.trim()) return;
    onUpsertClaim({
      code: code.trim().toUpperCase(),
      polarity,
      category: category.trim() || "product",
      text: text.trim(),
      patternRegex: patternRegex.trim() || null,
    });
    setCode("");
    setText("");
    setPatternRegex("");
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-foreground/25" role="presentation">
      <aside
        aria-label="Claims Register"
        role="dialog"
        aria-modal="true"
        className="flex h-full w-full max-w-lg flex-col border-l border-border bg-card shadow-lg"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">Claims Register</h2>
            <span className="rounded-full bg-secondary px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
              {project.claims.length} rules
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-input px-2 py-1 text-xs font-medium hover:bg-secondary"
          >
            Close
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto p-4">
          <div className="flex flex-col gap-2 rounded-lg border border-border bg-secondary p-3">
            <span className="text-xs font-semibold">+ Add Say / Don&apos;t Say Rule</span>
            <div className="grid grid-cols-3 gap-2">
              <Input
                type="text"
                aria-label="Claim code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Code (D5 / S3)"
                className="rounded-md border border-input bg-card px-2 py-1 font-mono text-xs"
              />
              <select
                aria-label="Claim polarity"
                value={polarity}
                onChange={(e) => setPolarity(e.target.value as ClaimEntry["polarity"])}
                className="rounded-md border border-input bg-card px-2 py-1 text-xs"
              >
                <option value="dont_say">Don&apos;t Say</option>
                <option value="say">Say (Verified)</option>
                <option value="standing_answer">Standing Answer</option>
                <option value="lesson">Lesson</option>
              </select>
              <Input
                type="text"
                aria-label="Claim category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Category"
                className="rounded-md border border-input bg-card px-2 py-1 text-xs"
              />
            </div>
            <Input
              type="text"
              aria-label="Claim phrase or rule text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Forbidden phrase or verified claim statement"
              className="rounded-md border border-input bg-card px-2.5 py-1.5 text-xs"
            />
            <div className="flex gap-2">
              <Input
                type="text"
                aria-label="Optional regex pattern"
                value={patternRegex}
                onChange={(e) => setPatternRegex(e.target.value)}
                placeholder="Optional regex (e.g. hipaa\\s+certified)"
                className="min-w-0 flex-1 rounded-md border border-input bg-card px-2.5 py-1 font-mono text-xs"
              />
              <button
                type="button"
                disabled={code.trim().length === 0 || text.trim().length === 0}
                onClick={handleAdd}
                className="rounded-md bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground disabled:opacity-40"
              >
                Add Rule
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(["all", "dont_say", "say", "standing_answer", "lesson"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setFilter(p)}
                className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                  filter === p ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:bg-accent"
                }`}
              >
                {p === "all" ? "All" : p === "dont_say" ? "Don't Say" : p === "say" ? "Say" : p === "standing_answer" ? "Standing" : "Lessons"}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-2">
            {filtered.length > 0 ? (
              filtered.map((claim) => (
                <div
                  key={claim.id}
                  className="flex items-start justify-between gap-2 rounded-lg border border-border bg-secondary p-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                          claim.polarity === "dont_say"
                            ? "bg-destructive-wash text-destructive"
                            : claim.polarity === "say"
                              ? "bg-ok-wash text-ok"
                              : "bg-accent text-primary"
                        }`}
                      >
                        {claim.code} · {claim.polarity}
                      </span>
                      <span className="font-mono text-[10px] text-muted-foreground">{claim.category}</span>
                    </div>
                    <p className="mt-1 text-foreground">{claim.text}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteClaim(claim)}
                    className="shrink-0 rounded-md border border-input bg-card px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-destructive-wash hover:text-destructive"
                  >
                    Delete
                  </button>
                </div>
              ))
            ) : (
              <p className="text-xs text-muted-foreground">No claims rules in this filter.</p>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}

export interface AccountDrawerProps {
  readonly account: WorkbookAccount | null;
  readonly project: ProjectData;
  readonly claimsOn: boolean;
  readonly onSetStage: (account: WorkbookAccount, pipelineSlug: string, stage: string) => void;
  readonly onToggleLease: (account: WorkbookAccount) => void;
  readonly onStageDraft: (account: WorkbookAccount, pipelineSlug: string, subject: string, body: string) => void;
  readonly onClose: () => void;
}

export function AccountDrawer({
  account,
  project,
  claimsOn,
  onSetStage,
  onToggleLease,
  onStageDraft,
  onClose,
}: AccountDrawerProps) {
  const defaultPipe = account?.pipelines[0]?.pipelineSlug ?? project.activeTrack ?? project.tracks[0]?.slug ?? "default";
  const [selectedPipe, setSelectedPipe] = useState(defaultPipe);
  const [draftSubject, setDraftSubject] = useState("");
  const [draftBody, setDraftBody] = useState("");

  if (!account) return null;

  const activePipe = account.pipelines.some((p) => p.pipelineSlug === selectedPipe)
    ? selectedPipe
    : (account.pipelines[0]?.pipelineSlug ?? project.activeTrack ?? project.tracks[0]?.slug ?? "default");
  const trackObj = project.tracks.find((t) => t.slug === activePipe);
  const stages = trackObj && trackObj.stages.length > 0 ? trackObj.stages : DEFAULT_STAGES;
  const currentEntry = account.pipelines.find((p) => p.pipelineSlug === activePipe);
  const currentStage = currentEntry?.stage ?? account.stage ?? stages[0] ?? "research";
  const violations = lintClaimsText(`${draftSubject}\n${draftBody}`, project.dontSay, claimsOn);
  const isStopped = account.readiness === "STOP";
  const marketBlocked = account.segmentStatus !== null && account.segmentStatus !== "active";

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-foreground/25" role="presentation">
      <aside
        aria-label="Account Detail"
        role="dialog"
        aria-modal="true"
        className="flex h-full w-full max-w-md flex-col border-l border-border bg-card shadow-lg"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <OrgEmblem name={account.org} />
            <div>
              <h2 className="text-sm font-semibold">{account.org}</h2>
              <div className="font-mono text-[11px] text-muted-foreground">{account.domain}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-input px-2 py-1 text-xs font-medium hover:bg-secondary"
          >
            Close
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
          <div className="grid grid-cols-2 gap-2.5 rounded-lg border border-border bg-secondary p-3 text-xs">
            <div>
              <div className="text-[11px] text-muted-foreground">Primary Contact</div>
              <div className="font-semibold">{account.contact}</div>
              <div className="text-[11px] text-muted-foreground">{account.role}</div>
            </div>
            <div>
              <div className="text-[11px] text-muted-foreground">Channels</div>
              <div className="truncate font-mono text-[11px] font-semibold">{account.email ?? "No email"}</div>
              <div className="mt-1 flex gap-1">
                {account.socials.map((ch) => (
                  <ChannelBadge key={ch} kind={ch} size={15} />
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-2 rounded-lg border border-border bg-secondary p-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold">Pipeline Stage</span>
              {account.segmentName && (
                <span className="rounded-full bg-card px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                  {account.segmentName} ({account.segmentStatus ?? "active"})
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label="Account track"
                value={activePipe}
                onChange={(e) => setSelectedPipe(e.target.value)}
                className="rounded-md border border-input bg-card px-2 py-1.5 text-xs"
              >
                {project.tracks.length > 0 ? (
                  project.tracks.map((t) => (
                    <option key={t.slug} value={t.slug}>
                      {t.name}
                    </option>
                  ))
                ) : (
                  <option value={activePipe}>{activePipe}</option>
                )}
              </select>
              <select
                aria-label="Pipeline stage"
                value={currentStage}
                onChange={(e) => onSetStage(account, activePipe, e.target.value)}
                className="rounded-md border border-input bg-card px-2 py-1.5 text-xs font-semibold"
              >
                {stages.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            {account.pipelines.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-1">
                {account.pipelines.map((p) => (
                  <span key={p.entryId} className="rounded-full bg-accent px-2 py-0.5 font-mono text-[10px] font-semibold text-primary">
                    {p.pipelineSlug}: {p.stage}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border bg-secondary p-3 text-xs">
            <div>
              <div className="font-semibold">Contact Claim Lease</div>
              <div className="text-[11px] text-muted-foreground">
                {account.leaseOwner ? `Held by ${account.leaseOwner}` : "Unclaimed — open for outreach"}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onToggleLease(account)}
              className="rounded-md border border-input bg-card px-2.5 py-1 text-xs font-semibold hover:bg-accent"
            >
              {account.leaseOwner ? "Release Lease" : "Claim Lease"}
            </button>
          </div>

          {account.holdCodes.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold">Typed Hold Codes</span>
              <div className="flex flex-wrap gap-1.5">
                {account.holdCodes.map((h) => (
                  <span key={h} className="rounded-full bg-warn-wash px-2.5 py-0.5 font-mono text-[11px] font-semibold text-warn">
                    {h}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-2 rounded-lg border border-border bg-secondary p-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold">Stage Outreach Draft</span>
              {violations.length > 0 ? (
                <span className="rounded-full bg-destructive-wash px-2 py-0.5 text-[10px] font-semibold text-destructive">
                  Claims blocked
                </span>
              ) : (
                <span className="rounded-full bg-ok-wash px-2 py-0.5 text-[10px] font-semibold text-ok">
                  Disarmed · Needs OK
                </span>
              )}
            </div>
            {marketBlocked && (
              <p className="rounded-md bg-warn-wash px-2 py-1 text-[11px] text-warn">
                Market status is &ldquo;{account.segmentStatus}&rdquo;. Activate market before staging outreach.
              </p>
            )}
            <Input
              type="text"
              aria-label="Draft subject"
              disabled={isStopped || marketBlocked}
              value={draftSubject}
              onChange={(e) => setDraftSubject(e.target.value)}
              placeholder={`Subject for ${account.org}`}
              className="rounded-md border border-input bg-card px-2.5 py-1.5 text-xs"
            />
            <Textarea
              aria-label="Draft body"
              rows={3}
              disabled={isStopped || marketBlocked}
              value={draftBody}
              onChange={(e) => setDraftBody(e.target.value)}
              placeholder={isStopped ? "Blocked by global STOP fence" : "Write 3-line outreach note..."}
              className="rounded-md border border-input bg-card p-2 text-xs"
            />
            {violations.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {violations.map((v) => (
                  <span key={v.phrase} className="rounded-md bg-destructive-wash px-2 py-0.5 font-mono text-[10px] text-destructive">
                    {v.phrase} → {v.fix}
                  </span>
                ))}
              </div>
            )}
            <button
              type="button"
              disabled={isStopped || marketBlocked || violations.length > 0 || draftBody.trim().length === 0}
              onClick={() => {
                onStageDraft(account, activePipe, draftSubject.trim() || `Intro: ${account.org}`, draftBody.trim());
                setDraftSubject("");
                setDraftBody("");
              }}
              className="self-end rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-40"
            >
              Stage Draft
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
