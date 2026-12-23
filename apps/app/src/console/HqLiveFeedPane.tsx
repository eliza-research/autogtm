import { formatTimestamp } from "./format.ts";
import { type LiveActivityItem } from "./gojiberry-types.ts";
import {
  LIVE_ACCOUNT_TYPE_FILTERS,
  LIVE_DIRECTION_FILTERS,
  type LiveAccountTypeFilter,
  type LiveDirectionFilter,
  formatActivityAccountType,
  formatActivityDirection,
  formatActivityMetrics,
  formatActivityStatus,
  formatChannelName,
} from "./hq-helpers.ts";

function liveStatusDotClass(item: LiveActivityItem): string {
  if (item.status === "needs_reply" || item.status === "draft") {
    return "size-1.5 shrink-0 rounded-full bg-warn";
  }
  if (item.status === "sent" || item.status === "published" || item.status === "replied") {
    return "size-1.5 shrink-0 rounded-full bg-ok";
  }
  return "size-1.5 shrink-0 rounded-full bg-muted-foreground/50";
}

function formatCompactLiveTime(ms: number): string {
  if (!ms || ms <= 0) return "";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(ms));
}

function firstLine(text: string): string {
  const line = text
    .split(/\r?\n/u)
    .map((part) => part.trim())
    .find(Boolean);
  return line ?? text.trim();
}

function primaryPartyLabel(item: LiveActivityItem): string {
  if (item.direction === "outbound" && item.toAddr) return `To: ${item.toAddr}`;
  return item.fromAddr;
}

export function LiveFeedFilterBar({
  directionFilter,
  accountTypeFilter,
  onChangeDirection,
  onChangeAccountType,
}: {
  directionFilter: LiveDirectionFilter;
  accountTypeFilter: LiveAccountTypeFilter;
  onChangeDirection: (next: LiveDirectionFilter) => void;
  onChangeAccountType: (next: LiveAccountTypeFilter) => void;
}) {
  return (
    <div className="shrink-0 space-y-1.5 border-b border-border bg-muted/40 px-3 py-2">
      <div role="group" aria-label="Filter by direction" className="flex flex-wrap items-center gap-1">
        {LIVE_DIRECTION_FILTERS.map((opt) => {
          const active = directionFilter === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              aria-pressed={active}
              onClick={() => onChangeDirection(opt.value)}
              className={
                active
                  ? "rounded-md bg-secondary px-2 py-0.5 text-xs font-medium text-foreground"
                  : "rounded-md px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground"
              }
            >
              {opt.label}
            </button>
          );
        })}
      </div>
      <div role="group" aria-label="Filter by account type" className="flex flex-wrap items-center gap-1">
        {LIVE_ACCOUNT_TYPE_FILTERS.map((opt) => {
          const active = accountTypeFilter === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              aria-pressed={active}
              onClick={() => onChangeAccountType(opt.value)}
              className={
                active
                  ? "rounded-md border border-input bg-card px-2 py-0.5 text-xs font-medium text-foreground"
                  : "rounded-md border border-transparent px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:border-border hover:text-foreground"
              }
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function LiveFeedList({
  items,
  totalChannelCount,
  loading,
  selectedId,
  onSelect,
}: {
  items: readonly LiveActivityItem[];
  totalChannelCount: number;
  loading: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (loading && totalChannelCount === 0) {
    return (
      <div className="px-4 py-10 text-center text-xs text-muted-foreground">
        Loading synced live activity...
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="px-4 py-10 text-center text-xs text-muted-foreground">
        {totalChannelCount === 0
          ? "No synced emails or posts yet. Sync real activity with gtm_activity or POST /api/console/activity."
          : "No live activity matches these filters."}
      </div>
    );
  }

  return (
    <>
      {items.map((item) => {
        const selected = selectedId === item.id;
        const typeLabel = formatActivityAccountType(item.accountType, item.channel, "short");
        const metricsText = formatActivityMetrics(item.metrics);
        const headline = item.subject ?? firstLine(item.bodyPreview);
        const showPreviewLine = Boolean(item.subject && item.bodyPreview.trim() !== item.subject.trim());

        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelect(item.id)}
            className={
              selected
                ? "block w-full bg-secondary px-4 py-3 text-left transition-colors"
                : "block w-full px-4 py-3 text-left transition-colors hover:bg-secondary/50"
            }
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2">
                <span aria-hidden="true" className={liveStatusDotClass(item)} />
                <span className="truncate font-medium text-foreground">{primaryPartyLabel(item)}</span>
              </span>
              <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                {formatCompactLiveTime(item.occurredAt)}
              </span>
            </div>

            <div className="mt-1 flex items-center justify-between gap-2 pl-3.5">
              <span className="truncate text-xs font-medium text-foreground/90">{headline}</span>
              <span className="shrink-0 rounded border border-border bg-card px-1.5 py-0.5 text-[11px] text-muted-foreground">
                {typeLabel}
              </span>
            </div>

            {showPreviewLine ? (
              <div className="mt-0.5 truncate pl-3.5 text-xs text-muted-foreground">
                {firstLine(item.bodyPreview)}
              </div>
            ) : null}

            {metricsText ? (
              <div className="mt-1 truncate pl-3.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                {metricsText}
              </div>
            ) : null}
          </button>
        );
      })}
    </>
  );
}

export function LiveFeedReadingPane({
  item,
  busyKey,
  onMoveToNeedsReply,
}: {
  item: LiveActivityItem | null;
  busyKey: string | null;
  onMoveToNeedsReply?: (item: LiveActivityItem) => Promise<boolean>;
}) {
  if (!item) {
    return (
      <section
        aria-label="Live activity detail"
        className="flex flex-1 items-center justify-center bg-background p-8 text-xs text-muted-foreground"
      >
        Select a synced email or post to inspect details.
      </section>
    );
  }

  const fullTypeLabel = formatActivityAccountType(item.accountType, item.channel, "full");
  const directionLabel = formatActivityDirection(item.direction);
  const statusLabel = formatActivityStatus(item.status);
  const metricsText = formatActivityMetrics(item.metrics);
  const safeExternalUrl = item.permalink && item.permalink.startsWith("https://") ? item.permalink : null;
  const moving = busyKey === `activity-triage:${item.id}`;

  return (
    <section
      aria-label="Live activity detail"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background lg:h-full"
    >
      <div className="flex-1 overflow-y-auto px-8 py-7">
        <div className="max-w-2xl">
          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span aria-hidden="true" className={liveStatusDotClass(item)} />
            <span className={item.status === "needs_reply" ? "font-medium text-warn" : "font-medium text-foreground"}>
              {statusLabel}
            </span>
            {directionLabel !== statusLabel ? (
              <>
                <span>·</span>
                <span>{directionLabel}</span>
              </>
            ) : null}
            <span>·</span>
            <span className="rounded border border-border bg-card px-1.5 py-0.5 text-xs text-foreground">
              {fullTypeLabel}
            </span>
          </div>

          <h1 className="text-base font-semibold tracking-tight text-foreground">
            {item.subject ?? `${formatChannelName(item.channel)} · ${item.fromAddr}`}
          </h1>

          <dl className="mt-4 grid grid-cols-[96px_1fr] gap-x-4 gap-y-1.5 border-b border-border pb-5 text-xs">
            <dt className="text-muted-foreground">Account</dt>
            <dd className="text-foreground">{item.accountLabel}</dd>

            <dt className="text-muted-foreground">Account type</dt>
            <dd className="text-foreground">{fullTypeLabel}</dd>

            <dt className="text-muted-foreground">From</dt>
            <dd className="font-mono text-foreground">{item.fromAddr}</dd>

            {item.toAddr ? (
              <>
                <dt className="text-muted-foreground">To</dt>
                <dd className="font-mono text-foreground">{item.toAddr}</dd>
              </>
            ) : null}

            <dt className="text-muted-foreground">Channel</dt>
            <dd className="text-foreground">
              {formatChannelName(item.channel)} · {directionLabel}
            </dd>

            <dt className="text-muted-foreground">Timestamp</dt>
            <dd className="font-mono text-muted-foreground">{formatTimestamp(item.occurredAt)}</dd>

            <dt className="text-muted-foreground">Synced</dt>
            <dd className="font-mono text-muted-foreground">
              {formatTimestamp(item.syncedAt)} · {item.source}
            </dd>

            {metricsText ? (
              <>
                <dt className="text-muted-foreground">Metrics</dt>
                <dd className="font-mono tabular-nums text-foreground">{metricsText}</dd>
              </>
            ) : null}
          </dl>

          <div className="mt-6 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
            {item.bodyPreview}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border px-8 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {onMoveToNeedsReply ? (
            <button
              type="button"
              disabled={busyKey !== null}
              onClick={() => void onMoveToNeedsReply(item)}
              className="rounded-md bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45"
            >
              {moving ? "Moving..." : "Move to Needs Reply"}
            </button>
          ) : null}
          {safeExternalUrl ? (
            <a
              href={safeExternalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-md border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary"
            >
              Open original thread
            </a>
          ) : null}
        </div>

        <span className="hidden font-mono text-xs text-muted-foreground sm:inline">
          j/k move · 0 auto-sends
        </span>
      </div>
    </section>
  );
}
