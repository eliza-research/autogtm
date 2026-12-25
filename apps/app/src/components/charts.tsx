// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import { toneVar } from "../data/tones.ts";
import type { EnrichSummaryData, FunnelStage, ReadinessData, SignalVolume, ToneKind } from "../data/types.ts";
import { ChannelBadge } from "./icons.tsx";

export function RadialRing({
  value,
  max,
  tone,
  size = 36,
  label,
}: {
  readonly value: number;
  readonly max: number;
  readonly tone: ToneKind;
  readonly size?: number;
  readonly label?: string;
}) {
  const r = (size - 6) / 2;
  const circ = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(1, value / Math.max(max, 1)));
  const offset = circ * (1 - pct);
  const stroke = toneVar(tone);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0" aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--border)" strokeWidth="3.2" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={stroke}
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeDasharray={circ.toFixed(1)}
        strokeDashoffset={offset.toFixed(1)}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text
        x="50%"
        y="53%"
        textAnchor="middle"
        dominantBaseline="middle"
        fill="var(--foreground)"
        fontSize={size < 38 ? 10 : 11}
        fontWeight="700"
      >
        {label ?? String(value)}
      </text>
    </svg>
  );
}

export function FunnelChart({ stages }: { readonly stages: readonly FunnelStage[] }) {
  const maxVal = Math.max(...stages.map((s) => s.count), 1);
  return (
    <div className="flex flex-col gap-2">
      {stages.map((stage) => {
        const pct = stage.count === 0 ? 0 : Math.max(4, Math.round((Math.log10(stage.count + 1) / Math.log10(maxVal + 1)) * 100));
        return (
          <div key={stage.stage} className="grid grid-cols-[78px_minmax(0,1fr)_58px] items-center gap-2.5">
            <span className="truncate text-xs font-medium text-muted-foreground">{stage.stage}</span>
            <div className="h-5 overflow-hidden rounded-md bg-muted">
              {pct > 0 && (
                <div
                  className="h-full rounded-md transition-all"
                  style={{ width: `${pct}%`, background: toneVar(stage.tone) }}
                />
              )}
            </div>
            <span className="text-right font-mono text-xs font-semibold tabular-nums">
              {stage.count.toLocaleString()}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function ReadinessBar({
  breakdown,
  onSelectReadiness,
}: {
  readonly breakdown: ReadinessData;
  readonly onSelectReadiness?: (readiness: "Ready" | "Enriching" | "Held" | "STOP") => void;
}) {
  const total = breakdown.ready + breakdown.enriching + breakdown.held + breakdown.fenced;
  const denom = Math.max(total, 1);
  const readyPct = Math.round((breakdown.ready / denom) * 100);
  const enrichPct = Math.round((breakdown.enriching / denom) * 100);
  const heldPct = Math.round((breakdown.held / denom) * 100);
  const fencedPct = Math.max(0, total > 0 ? 100 - readyPct - enrichPct - heldPct : 0);
  const topHolds = Object.entries(breakdown.holdCodeCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-muted-foreground">
          {total > 0 ? `${readyPct}% ready of ${total.toLocaleString()} contacts` : "No contacts sourced yet"}
        </span>
        <span className="font-mono text-[11px] font-semibold text-ok">{breakdown.ready.toLocaleString()} ready</span>
      </div>

      <div className="flex h-3 overflow-hidden rounded-full bg-muted">
        {breakdown.ready > 0 && <div style={{ width: `${readyPct}%`, background: "var(--ok)" }} title={`Ready: ${breakdown.ready}`} />}
        {breakdown.enriching > 0 && <div style={{ width: `${enrichPct}%`, background: "var(--info)" }} title={`Enriching: ${breakdown.enriching}`} />}
        {breakdown.held > 0 && <div style={{ width: `${heldPct}%`, background: "var(--warn)" }} title={`Held: ${breakdown.held}`} />}
        {breakdown.fenced > 0 && <div style={{ width: `${fencedPct}%`, background: "var(--destructive)" }} title={`STOP/Fenced: ${breakdown.fenced}`} />}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        {(
          [
            { key: "Ready", label: "Ready", count: breakdown.ready, dot: "var(--ok)" },
            { key: "Enriching", label: "Enriching", count: breakdown.enriching, dot: "var(--info)" },
            { key: "Held", label: "Held", count: breakdown.held, dot: "var(--warn)" },
            { key: "STOP", label: "Fenced", count: breakdown.fenced, dot: "var(--destructive)" },
          ] as const
        ).map((item) =>
          onSelectReadiness ? (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelectReadiness(item.key)}
              className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-2 py-0.5 font-mono text-[11px] text-foreground hover:bg-accent"
            >
              <span className="size-2 rounded-full" style={{ background: item.dot }} />
              <span>{item.label}</span>
              <span className="font-semibold tabular-nums">{item.count.toLocaleString()}</span>
            </button>
          ) : (
            <span key={item.key} className="inline-flex items-center gap-1.5 font-mono text-muted-foreground">
              <span className="size-2 rounded-full" style={{ background: item.dot }} />
              <span>{item.label}</span>
              <span className="font-semibold text-foreground tabular-nums">{item.count.toLocaleString()}</span>
            </span>
          ),
        )}
      </div>

      {topHolds.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="text-[11px] font-medium text-muted-foreground">Top holds:</span>
          {topHolds.map(([code, count]) => (
            <span
              key={code}
              className="rounded-md bg-warn-wash px-2 py-0.5 font-mono text-[11px] font-semibold text-warn"
            >
              {code} ({count.toLocaleString()})
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function EnrichmentRunsBar({ summary }: { readonly summary: EnrichSummaryData }) {
  const total = summary.totalRuns;
  const freePct = total > 0 ? Math.round((summary.freeRuns / total) * 100) : 100;
  const paidPct = total > 0 ? 100 - freePct : 0;
  const spendLabel = `$${(summary.costCents / 100).toFixed(2)} / $${(summary.budgetCapCents / 100).toFixed(2)} cap`;
  const runsLabel = total > 0
    ? `${freePct}% $0 (${summary.freeRuns.toLocaleString()} free · ${summary.paidRuns.toLocaleString()} paid) · ${spendLabel}`
    : `No runs recorded · ${spendLabel}`;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold">Free-First Enrichment</span>
        <span className="font-mono text-[11px] font-semibold text-ok">
          {runsLabel}
        </span>
      </div>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-muted">
        {total > 0 ? (
          <>
            <div style={{ width: `${freePct}%`, background: "var(--ok)" }} title={`Free runs: ${summary.freeRuns}`} />
            <div style={{ width: `${paidPct}%`, background: "var(--warn)" }} title={`Paid BYOK runs: ${summary.paidRuns}`} />
          </>
        ) : (
          <div style={{ width: "0%" }} />
        )}
      </div>
    </div>
  );
}

export function SourceVolumeChart({ volumes }: { readonly volumes: readonly SignalVolume[] }) {
  if (volumes.length === 0) {
    return <p className="text-xs text-muted-foreground">No active signals yet.</p>;
  }
  const max = Math.max(...volumes.map((v) => v.count), 1);
  return (
    <div className="flex flex-col gap-2">
      {volumes.map((vol) => {
        const pct = Math.max(8, Math.round((vol.count / max) * 100));
        return (
          <div key={vol.source} className="grid grid-cols-[96px_minmax(0,1fr)_36px] items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium">
              <ChannelBadge kind={vol.source} size={16} />
              <span>{vol.source}</span>
            </span>
            <div className="h-4 overflow-hidden rounded-md bg-muted">
              <div className="h-full rounded-md" style={{ width: `${pct}%`, background: toneVar(vol.tone) }} />
            </div>
            <span className="text-right font-mono text-xs font-semibold tabular-nums">{vol.count}</span>
          </div>
        );
      })}
    </div>
  );
}
