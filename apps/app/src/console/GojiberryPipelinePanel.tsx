import { useState } from "react";
import {
  type GojiberryApprovalItem,
  type GojiberryCompanyWave,
  type GojiberryCuaAction,
  type GojiberryPixelAlert,
  type GojiberryPixelTotals,
  type GojiberrySignalItem,
  type GojiberrySnapshot,
  type GojiberryVariantMetric,
  type GojiberryWowTracker,
} from "./gojiberry-types.ts";

export interface GojiberryPipelinePanelProps {
  snapshot: GojiberrySnapshot;
  reviewer: string;
  busyKey: string | null;
  onApproveItem: (item: GojiberryApprovalItem) => void;
  onSkipItem: (item: GojiberryApprovalItem) => void;
}

type SignalFilter = "all" | "hot" | "hiring" | "startup" | "enterprise";
type QueueFilter = "pending" | "all" | "content_item" | "warm_touch" | "outreach_draft";

function tierPillClass(tier: GojiberrySignalItem["tier"]): string {
  if (tier === "hot") return "rounded-full border border-destructive/30 bg-destructive-wash px-2 py-0.5 font-mono text-xs font-semibold text-destructive";
  if (tier === "warm") return "rounded-full border border-warn/30 bg-warn-wash px-2 py-0.5 font-mono text-xs font-semibold text-warn";
  return "rounded-full border border-border bg-secondary px-2 py-0.5 font-mono text-xs font-medium text-secondary-foreground";
}

function waveBadge(status: GojiberryCompanyWave["status"]): { label: string; className: string } {
  if (status === "fenced_stopped") {
    return {
      label: "COMPANY FENCED (STOP)",
      className: "rounded-full border border-destructive/40 bg-destructive-wash px-2.5 py-0.5 text-xs font-bold text-destructive",
    };
  }
  if (status === "fenced_bounced") {
    return {
      label: "COMPANY FENCED (BOUNCE)",
      className: "rounded-full border border-destructive/40 bg-destructive-wash px-2.5 py-0.5 text-xs font-bold text-destructive",
    };
  }
  if (status === "paused_replied") {
    return {
      label: "PAUSED (HUMAN REPLIED)",
      className: "rounded-full border border-warn/40 bg-warn-wash px-2.5 py-0.5 text-xs font-bold text-warn",
    };
  }
  return {
    label: "ACTIVE WAVE",
    className: "rounded-full border border-ok/30 bg-ok-wash px-2.5 py-0.5 text-xs font-semibold text-ok",
  };
}

function slotStatusPill(status: string): string {
  if (status === "replied") return "rounded-full border border-ok/30 bg-ok-wash px-2 py-0.5 font-mono text-xs font-semibold text-ok";
  if (status === "stopped" || status === "bounced") {
    return "rounded-full border border-destructive/30 bg-destructive-wash px-2 py-0.5 font-mono text-xs font-semibold text-destructive";
  }
  if (status === "sent" || status === "warm_completed") {
    return "rounded-full border border-primary/30 bg-accent px-2 py-0.5 font-mono text-xs font-medium text-primary";
  }
  if (status === "warm_staged") {
    return "rounded-full border border-warn/30 bg-warn-wash px-2 py-0.5 font-mono text-xs font-medium text-warn";
  }
  return "rounded-full border border-border bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground";
}

function VariantPerformanceStrip({ metrics }: { metrics: GojiberryVariantMetric[] }) {
  if (metrics.length === 0) return null;
  return (
    <section aria-label="Low-volume copy variant performance" className="rounded-panel border border-border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Low-Volume Copy Variant Proof (Cold Email Channel)</h3>
          <p className="text-xs text-muted-foreground">
            Measure genuine click % and reply % per copy variant on small batches before scaling — zero blind AI blasts.
          </p>
        </div>
        <span className="rounded-full border border-border bg-secondary px-2.5 py-0.5 font-mono text-xs text-secondary-foreground">
          {metrics.length} active variants
        </span>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {metrics.map((m) => (
          <div key={m.variant} className="rounded-lg border border-border bg-background p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-sm font-bold text-foreground">Copy Variant {m.variant}</span>
              <span className="font-mono text-xs text-muted-foreground">{m.sent} sent (sim)</span>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2 text-center">
              <div className="rounded bg-muted px-2 py-1.5">
                <div className="text-xs text-muted-foreground">Click %</div>
                <div className="font-mono text-sm font-semibold text-primary">
                  {m.clickPct !== null ? `${m.clickPct}%` : "—"}
                </div>
              </div>
              <div className="rounded bg-muted px-2 py-1.5">
                <div className="text-xs text-muted-foreground">Reply %</div>
                <div className="font-mono text-sm font-semibold text-ok">
                  {m.replyPct !== null ? `${m.replyPct}%` : "—"}
                </div>
              </div>
              <div className="rounded bg-muted px-2 py-1.5">
                <div className="text-xs text-muted-foreground">STOP</div>
                <div className={m.stopped > 0 ? "font-mono text-sm font-semibold text-destructive" : "font-mono text-sm font-semibold text-foreground"}>
                  {m.stopped}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function WowGrowthSection({ wow }: { wow: GojiberryWowTracker }) {
  const expected = Math.round(wow.baselineUsers * Math.pow(1 + wow.weeklyRateBps / 10_000, wow.currentWeek));
  const onTrack = wow.currentUsers >= expected;
  const pct = Math.min(100, Math.max(4, Math.round((wow.currentUsers / Math.max(1, wow.targetUsers)) * 100)));

  return (
    <section aria-label="10 percent week over week growth tracker" className="rounded-panel border border-border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">
            10% WoW Compounding Growth Tracker ({wow.baselineUsers} → {wow.targetUsers} VIP Users)
          </h3>
          <p className="text-xs text-muted-foreground">
            Week {wow.currentWeek}: {wow.currentUsers} active users (target W{wow.currentWeek}: {expected}) · SF Luma IRL Events: {wow.lumaEventsCompleted}/{wow.lumaEventsPlanned} completed
          </p>
        </div>
        <span
          className={
            onTrack
              ? "rounded-full border border-ok/30 bg-ok-wash px-3 py-1 text-xs font-semibold text-ok"
              : "rounded-full border border-warn/30 bg-warn-wash px-3 py-1 text-xs font-semibold text-warn"
          }
        >
          {onTrack ? "ON TRACK (+10% WoW)" : `BEHIND (${wow.currentUsers - expected})`}
        </span>
      </div>

      <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {wow.milestones.slice(0, 10).map((m) => {
          const reached = wow.currentUsers >= m.targetUsers;
          return (
            <span
              key={m.week}
              className={
                reached
                  ? "rounded-full border border-ok/30 bg-ok-wash px-2.5 py-0.5 font-mono text-xs font-medium text-ok"
                  : "rounded-full border border-border bg-background px-2.5 py-0.5 font-mono text-xs text-muted-foreground"
              }
            >
              {m.label}
            </span>
          );
        })}
      </div>
    </section>
  );
}

function SignalFeedSection({ signals }: { signals: GojiberrySignalItem[] }) {
  const [filter, setFilter] = useState<SignalFilter>("all");
  const filtered = signals.filter((sig) => {
    if (filter === "hot") return sig.tier === "hot";
    if (filter === "hiring") return sig.activelyHiring === true;
    if (filter === "startup") return sig.employeeRange === "5-20" || sig.employeeRange === "1-10";
    if (filter === "enterprise") return sig.employeeRange === "1000+" || sig.employeeRange === "201-1000";
    return true;
  });

  const filters: Array<{ key: SignalFilter; label: string }> = [
    { key: "all", label: `All (${signals.length})` },
    { key: "hot", label: `HOT (${signals.filter((s) => s.tier === "hot").length})` },
    { key: "hiring", label: "Actively Hiring" },
    { key: "startup", label: "5-20 Emp" },
    { key: "enterprise", label: "Enterprise 200+" },
  ];

  return (
    <section aria-label="High-intent signal feed" className="rounded-panel border border-border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">High-Intent Signal Feed</h3>
          <p className="text-xs text-muted-foreground">
            Ranked by deterministic Composite = Relevance (35%) + Authority (30%) + Intent (35%)
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {filters.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setFilter(item.key)}
              className={
                filter === item.key
                  ? "rounded-full bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground"
                  : "rounded-full border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent"
              }
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
          No signals match the active ICP filter.
        </p>
      ) : (
        <div className="mt-3 space-y-2.5">
          {filtered.map((sig) => (
            <article key={sig.id} className="rounded-lg border border-border bg-background p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={tierPillClass(sig.tier)}>{sig.tier.toUpperCase()} {sig.compositeScore}</span>
                    <span className="text-sm font-semibold text-foreground">{sig.company}</span>
                    {sig.companyDomain ? (
                      <span className="font-mono text-xs text-muted-foreground">{sig.companyDomain}</span>
                    ) : null}
                  </div>
                  <div className="mt-1 text-xs font-medium text-foreground">
                    {sig.personName ?? "Account Signal"}{sig.personTitle ? ` · ${sig.personTitle}` : ""}
                  </div>
                </div>
                <div className="text-right font-mono text-xs text-muted-foreground">
                  <div>R:{sig.relevance} · A:{sig.authority} · I:{sig.intent}</div>
                  <div className="mt-0.5 uppercase text-primary">{sig.kind.replaceAll("_", " ")}</div>
                </div>
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">{sig.summary}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {sig.whySurfaced.map((reason) => (
                  <span
                    key={reason}
                    className="rounded-md border border-border bg-muted px-2 py-0.5 text-xs text-muted-foreground"
                  >
                    {reason}
                  </span>
                ))}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function CompanyWavesSection({ waves }: { waves: GojiberryCompanyWave[] }) {
  return (
    <section aria-label="Company wave pacer board" className="rounded-panel border border-border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Company Wave Pacer Board</h3>
          <p className="text-xs text-muted-foreground">
            Max 1 new contact per company per wave window · Warm LinkedIn/X dry-run before cold email · Auto fence on reply/STOP
          </p>
        </div>
        <span className="rounded-full border border-border bg-secondary px-2.5 py-0.5 font-mono text-xs text-secondary-foreground">
          {waves.length} companies
        </span>
      </div>

      {waves.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
          No company waves planned yet. Run enrich + waves plan via CLI or MCP.
        </p>
      ) : (
        <div className="mt-3 space-y-3">
          {waves.map((wave) => {
            const badge = waveBadge(wave.status);
            return (
              <article key={wave.companyDomain} className="rounded-lg border border-border bg-background p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-sm font-semibold text-foreground">{wave.companyName}</span>
                    <span className="ml-2 font-mono text-xs text-muted-foreground">{wave.companyDomain}</span>
                  </div>
                  <span className={badge.className}>{badge.label}</span>
                </div>
                <div className="mt-1 flex flex-wrap gap-3 text-xs text-muted-foreground">
                  <span>Window: 1 contact / {wave.waveWindowDays}d</span>
                  <span>Person cooldown: {wave.minPersonCooldownDays}d</span>
                  <span>Warm touch: {wave.requireWarmTouch ? `Required (+${wave.warmDelayHours}h)` : "Optional"}</span>
                </div>
                {wave.fenceReason ? (
                  <p className="mt-1.5 rounded bg-destructive-wash px-2.5 py-1 text-xs font-medium text-destructive">
                    Fence: {wave.fenceReason}
                  </p>
                ) : null}
                <div className="mt-2.5 space-y-1.5">
                  {wave.slots.map((slot) => (
                    <div
                      key={slot.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-secondary px-1.5 py-0.5 font-mono font-semibold text-secondary-foreground">
                          W{slot.waveTier}
                        </span>
                        <span className="font-medium text-foreground">{slot.name}</span>
                        <span className="text-muted-foreground">{slot.title}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {slot.copyVariant ? (
                          <span className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                            Copy {slot.copyVariant}
                          </span>
                        ) : null}
                        <span className={slotStatusPill(slot.status)}>{slot.status}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

function PixelMonitorSection({
  totals,
  alerts,
}: {
  totals: GojiberryPixelTotals;
  alerts: GojiberryPixelAlert[];
}) {
  const filteredTotal = totals.filteredInstantScanners + totals.filteredBotAgents + totals.filteredOther;
  return (
    <section aria-label="Email tracking pixel and scanner filter monitor" className="rounded-panel border border-border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Email Tracking Pixel &amp; Scanner-Bot Filter</h3>
          <p className="text-xs text-muted-foreground">
            Automatically filters &lt;3s instant corporate security scanners and Proofpoint/Mimecast/Apple proxy hits; flags ≥3x genuine repeats.
          </p>
        </div>
        <span className="rounded-full border border-border bg-secondary px-2.5 py-0.5 font-mono text-xs text-secondary-foreground">
          {totals.rawHits} raw events
        </span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="rounded-lg border border-border bg-background p-3">
          <div className="text-xs text-muted-foreground">Genuine Opens</div>
          <div className="mt-1 font-mono text-lg font-bold text-foreground">{totals.genuineOpens}</div>
        </div>
        <div className="rounded-lg border border-border bg-background p-3">
          <div className="text-xs text-muted-foreground">Genuine Clicks</div>
          <div className="mt-1 font-mono text-lg font-bold text-primary">{totals.genuineClicks}</div>
        </div>
        <div className="rounded-lg border border-border bg-background p-3">
          <div className="text-xs text-muted-foreground">Filtered &lt;3s Scanners</div>
          <div className="mt-1 font-mono text-lg font-bold text-warn">{totals.filteredInstantScanners}</div>
        </div>
        <div className="rounded-lg border border-border bg-background p-3">
          <div className="text-xs text-muted-foreground">Filtered Bot Agents</div>
          <div className="mt-1 font-mono text-lg font-bold text-muted-foreground">{totals.filteredBotAgents} ({filteredTotal} total)</div>
        </div>
      </div>

      {alerts.length > 0 ? (
        <div className="mt-3 space-y-2">
          {alerts.map((alert) => (
            <div
              key={alert.actionId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive-wash px-3.5 py-2.5 text-xs"
            >
              <div>
                <div className="font-semibold text-destructive">
                  HIGH-INTENT REPEAT ALERT · {alert.contactName ?? alert.actionId} ({alert.companyDomain ?? "tracked"})
                </div>
                <div className="mt-0.5 text-foreground">
                  {alert.alertReason ?? `${alert.genuineClicks} genuine clicks without reply`}
                </div>
              </div>
              <span className="rounded-full border border-destructive/30 bg-card px-2.5 py-0.5 font-mono font-semibold text-destructive">
                {alert.genuineClicks}x clicks · {alert.filteredInstantScanners + alert.filteredBotAgents} bots ignored
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-xs text-muted-foreground">
          No ≥3x un-replied repeat click alerts yet on this product.
        </p>
      )}
    </section>
  );
}

function UnifiedApprovalSection({
  items,
  reviewer,
  busyKey,
  onApproveItem,
  onSkipItem,
}: {
  items: GojiberryApprovalItem[];
  reviewer: string;
  busyKey: string | null;
  onApproveItem: (item: GojiberryApprovalItem) => void;
  onSkipItem: (item: GojiberryApprovalItem) => void;
}) {
  const [filter, setFilter] = useState<QueueFilter>("pending");
  const filtered = items.filter((item) => {
    if (filter === "pending") return item.status === "pending";
    if (filter === "all") return true;
    return item.kind === filter;
  });

  const filters: Array<{ key: QueueFilter; label: string }> = [
    { key: "pending", label: `Pending (${items.filter((i) => i.status === "pending").length})` },
    { key: "all", label: `All (${items.length})` },
    { key: "content_item", label: "Content & Personas" },
    { key: "warm_touch", label: "Warm Touches" },
    { key: "outreach_draft", label: "Outreach Drafts" },
  ];

  return (
    <section aria-label="Unified approval and content queue" className="rounded-panel border border-border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">1-Click Approval &amp; Content Queue (SHA-256 Verified · 0 Live Sends)</h3>
          <p className="text-xs text-muted-foreground">
            Approving as <span className="font-mono">{reviewer}</span> records exact fingerprint approval locally without sending externally.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {filters.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setFilter(tab.key)}
              className={
                filter === tab.key
                  ? "rounded-full bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground"
                  : "rounded-full border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent"
              }
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
          No items in this approval view.
        </p>
      ) : (
        <div className="mt-3 space-y-2.5">
          {filtered.map((item) => {
            const isPending = item.status === "pending";
            return (
              <article key={`${item.kind}:${item.id}`} className="rounded-lg border border-border bg-background p-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full border border-border bg-secondary px-2 py-0.5 font-mono text-xs text-secondary-foreground">
                        {item.kind.replaceAll("_", " ")} · {item.channel}
                      </span>
                      <span className="text-sm font-semibold text-foreground">{item.title}</span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">{item.body ?? item.preview}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-3 font-mono text-xs text-muted-foreground">
                      <span>Target: {item.target}</span>
                      <span>SHA-256: {item.fingerprint.slice(0, 12)}…</span>
                      <span>Status: {item.rawStatus}</span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {isPending ? (
                      <>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => onApproveItem(item)}
                          className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground shadow-sm hover:opacity-90 disabled:opacity-45"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => onSkipItem(item)}
                          className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-45"
                        >
                          Skip
                        </button>
                      </>
                    ) : (
                      <span
                        className={
                          item.status === "approved"
                            ? "rounded-full border border-ok/30 bg-ok-wash px-2.5 py-0.5 text-xs font-semibold text-ok"
                            : "rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground"
                        }
                      >
                        {item.status.toUpperCase()}
                      </span>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

function cuaOutcomeBadge(status: string): string {
  if (status === "staged_ready_for_click") {
    return "rounded-full border border-ok/40 bg-ok-wash px-2.5 py-0.5 font-mono text-xs font-bold text-ok";
  }
  if (status.startsWith("paused_")) {
    return "rounded-full border border-warn/40 bg-warn-wash px-2.5 py-0.5 font-mono text-xs font-bold text-warn";
  }
  if (status === "stopped" || status === "bounced") {
    return "rounded-full border border-destructive/40 bg-destructive-wash px-2.5 py-0.5 font-mono text-xs font-bold text-destructive";
  }
  if (status === "completed_by_human" || status === "replied") {
    return "rounded-full border border-primary/40 bg-accent px-2.5 py-0.5 font-mono text-xs font-bold text-primary";
  }
  return "rounded-full border border-border bg-secondary px-2.5 py-0.5 font-mono text-xs text-secondary-foreground";
}

function CuaStagedOutcomesSection({ actions }: { actions: GojiberryCuaAction[] }) {
  return (
    <section aria-label="CUA next action and staged outcomes" className="rounded-panel border border-border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">
            Supervised CUA Next Action &amp; Staged Outcomes (MCP Loop · 0 Auto-Sends)
          </h3>
          <p className="text-xs text-muted-foreground">
            Agents pull packets via <span className="font-mono">gtm_next_action</span>, stage exact verified copy, stop before Send/Post/Publish, and log receipts via <span className="font-mono">gtm_record_outcome</span>.
          </p>
        </div>
        <span className="rounded-full border border-border bg-secondary px-2.5 py-0.5 font-mono text-xs text-secondary-foreground">
          {actions.length} recorded
        </span>
      </div>

      {actions.length === 0 ? (
        <p className="mt-3 rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
          No supervised CUA actions staged yet on this project. Run <span className="font-mono">gtm_next_action</span> via MCP or CLI to stage the next ready action.
        </p>
      ) : (
        <div className="mt-3 space-y-2.5">
          {actions.map((item) => (
            <article key={item.actionId} className="rounded-lg border border-border bg-background p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cuaOutcomeBadge(item.status)}>
                      {item.status.toUpperCase().replaceAll("_", " ")}
                    </span>
                    <span className="rounded bg-secondary px-2 py-0.5 font-mono text-xs font-semibold text-secondary-foreground">
                      {item.platform} · {item.actionType}
                    </span>
                    {item.waveNumber ? (
                      <span className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                        W{item.waveNumber}{item.copyVariant ? ` · Copy ${item.copyVariant}` : ""}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-1 text-sm font-semibold text-foreground">
                    {item.subject ?? item.target}
                  </div>
                  <div className="mt-0.5 font-mono text-xs text-muted-foreground">
                    To/Target: {item.target} · Stop before: [{item.stopBeforeButton}] · Skill: {item.skillPath}
                  </div>
                </div>
                <div className="text-right font-mono text-xs text-muted-foreground">
                  <div>SHA-256: {item.copySha256.slice(0, 12)}…</div>
                  <div>Profile: {item.browserProfileId}</div>
                </div>
              </div>
              {item.notes ? (
                <p className="mt-1.5 text-xs text-foreground">{item.notes}</p>
              ) : null}
              {item.screenshotPath ? (
                <div className="mt-1.5 rounded border border-ok/30 bg-ok-wash px-2.5 py-1 font-mono text-xs text-ok">
                  Screenshot proof: {item.screenshotPath}
                </div>
              ) : null}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

// spec/app/index.md, "Story: Browse the workspace"
export function GojiberryPipelinePanel({
  snapshot,
  reviewer,
  busyKey,
  onApproveItem,
  onSkipItem,
}: GojiberryPipelinePanelProps) {
  const hotSignals = snapshot.signals.filter((s) => s.tier === "hot").length;
  const activeCompanies = snapshot.waves.filter((w) => w.status === "active").length;
  const fencedCompanies = snapshot.waves.filter((w) => w.status !== "active").length;
  const filteredScanners =
    snapshot.pixelTotals.filteredInstantScanners +
    snapshot.pixelTotals.filteredBotAgents +
    snapshot.pixelTotals.filteredOther;
  const pendingApprovals = snapshot.approvalQueue.filter((item) => item.status === "pending").length;

  return (
    <div className="space-y-5 wrap-anywhere">
      <section aria-label="GTM pipeline summary" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-panel border border-border bg-card p-3.5 shadow-sm">
          <div className="text-xs font-medium text-muted-foreground">High-Intent Signals</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="font-mono text-lg font-bold text-foreground">{snapshot.signals.length}</span>
            <span className="rounded-full border border-destructive/30 bg-destructive-wash px-2 py-0.5 font-mono text-xs font-semibold text-destructive">
              {hotSignals} HOT
            </span>
          </div>
        </div>

        <div className="rounded-panel border border-border bg-card p-3.5 shadow-sm">
          <div className="text-xs font-medium text-muted-foreground">Company Waves (1/Co/Window)</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="font-mono text-lg font-bold text-foreground">{snapshot.waves.length}</span>
            <span className="rounded-full border border-ok/30 bg-ok-wash px-2 py-0.5 font-mono text-xs font-semibold text-ok">
              {activeCompanies} active · {fencedCompanies} fenced
            </span>
          </div>
        </div>

        <div className="rounded-panel border border-border bg-card p-3.5 shadow-sm">
          <div className="text-xs font-medium text-muted-foreground">Pixel Clicks / Filtered Bots</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="font-mono text-lg font-bold text-primary">{snapshot.pixelTotals.genuineClicks}</span>
            <span className="rounded-full border border-warn/30 bg-warn-wash px-2 py-0.5 font-mono text-xs font-semibold text-warn">
              {filteredScanners} filtered · {snapshot.pixelAlerts.length} 3x alerts
            </span>
          </div>
        </div>

        <div className="rounded-panel border border-border bg-card p-3.5 shadow-sm">
          <div className="text-xs font-medium text-muted-foreground">Pending Approvals</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="font-mono text-lg font-bold text-foreground">{pendingApprovals}</span>
            <span className="rounded-full border border-ok/30 bg-ok-wash px-2 py-0.5 font-mono text-xs font-semibold text-ok">
              0 live sends
            </span>
          </div>
        </div>
      </section>

      <VariantPerformanceStrip metrics={snapshot.variantMetrics} />
      <CuaStagedOutcomesSection actions={snapshot.cuaActions} />
      {snapshot.wow ? <WowGrowthSection wow={snapshot.wow} /> : null}

      <div className="grid gap-5 lg:grid-cols-2">
        <SignalFeedSection signals={snapshot.signals} />
        <CompanyWavesSection waves={snapshot.waves} />
      </div>

      <PixelMonitorSection totals={snapshot.pixelTotals} alerts={snapshot.pixelAlerts} />

      <UnifiedApprovalSection
        items={snapshot.approvalQueue}
        reviewer={reviewer}
        busyKey={busyKey}
        onApproveItem={onApproveItem}
        onSkipItem={onSkipItem}
      />
    </div>
  );
}
