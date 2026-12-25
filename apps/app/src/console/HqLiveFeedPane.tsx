import { CloseIcon, LinkedText } from "./LinkedText.tsx";
import {
  EXTERNAL_LINK_CLASS,
  INLINE_LINK_CLASS,
  formatCompactUrl,
  inferGitHubRepo,
  resolveAccountLabelUrl,
  resolveHandleUrl,
  stripRedundantUrlLines,
} from "./link-helpers.ts";
import { formatTimestamp } from "./format.ts";
import {
  type AccountRosterEntry,
  type ActivityChannel,
  type LiveActivityItem,
  type LiveActivitySummary,
} from "./gojiberry-types.ts";
import {
  LIVE_ACCOUNT_TYPE_FILTERS,
  LIVE_DIRECTION_FILTERS,
  type ChannelKey,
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

const STALE_CHANNEL_THRESHOLD_MS = 6 * 3_600_000;

function mapRosterPlatformToChannel(platform: string): ActivityChannel | null {
  const p = platform.trim().toLowerCase();
  if (p === "email" || p === "gmail" || p === "proton" || p === "protonmail" || p === "proton_mail" || p === "google_workspace") {
    return "email";
  }
  if (p === "x" || p === "twitter") return "x";
  if (p === "github") return "github";
  if (p === "linkedin") return "linkedin";
  if (p === "reddit") return "reddit";
  if (p === "discord") return "discord";
  if (p === "telegram") return "telegram";
  if (p === "imessage") return "imessage";
  return null;
}

function formatSyncAgeMs(ageMs: number | null): string {
  if (ageMs === null) return "not synced";
  const clamped = Math.max(0, ageMs);
  if (clamped < 60_000) return "just now";
  const mins = Math.floor(clamped / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function LiveFeedFreshnessStrip({
  channel,
  items,
  accounts,
  summary,
  referenceTime,
}: {
  channel: ChannelKey;
  items: readonly LiveActivityItem[];
  accounts: readonly AccountRosterEntry[];
  summary?: LiveActivitySummary | null;
  referenceTime: number;
}) {
  const latestByChannel: Partial<Record<ActivityChannel, number | null>> = {
    ...(summary?.latestSyncedByChannel ?? {}),
  };
  let maxSynced = 0;
  for (const item of items) {
    const prev = latestByChannel[item.channel] ?? null;
    if (prev === null || item.syncedAt > prev) {
      latestByChannel[item.channel] = item.syncedAt;
    }
    if (item.syncedAt > maxSynced) maxSynced = item.syncedAt;
  }
  let serverReferenceNow = 0;
  for (const entry of summary?.staleChannels ?? []) {
    if (entry.latestSyncedAt !== null && entry.ageMs !== null) {
      const inferredNow = entry.latestSyncedAt + entry.ageMs;
      if (inferredNow > serverReferenceNow) serverReferenceNow = inferredNow;
    }
  }
  const referenceNow = Math.max(referenceTime, serverReferenceNow, maxSynced);

  const boundChannels = new Set<ActivityChannel>();
  for (const account of accounts) {
    const mapped = mapRosterPlatformToChannel(account.platform);
    if (mapped) boundChannels.add(mapped);
  }
  const staleMap = new Map(
    (summary?.staleChannels ?? []).map((entry) => [entry.channel, entry]),
  );

  const coreChannels: ActivityChannel[] =
    channel === "all"
      ? ["github", "email", "x"]
      : channel === "email"
        ? ["email"]
        : channel === "x"
          ? ["x"]
          : channel === "github"
            ? ["github"]
            : channel === "linkedin"
              ? ["linkedin"]
              : channel === "reddit"
                ? ["reddit"]
                : [];

  const entries = coreChannels.map((ch) => {
    const syncedAt = latestByChannel[ch] ?? null;
    const serverStale = staleMap.get(ch);
    const hasAccount = boundChannels.has(ch);
    const ageMs =
      syncedAt !== null
        ? Math.max(0, referenceNow - syncedAt, serverStale?.ageMs ?? 0)
        : null;
    const stale =
      Boolean(serverStale) ||
      (syncedAt !== null && ageMs !== null && ageMs > STALE_CHANNEL_THRESHOLD_MS) ||
      (syncedAt === null && hasAccount);
    return {
      channel: ch,
      label: formatChannelName(ch),
      syncedAt,
      ageLabel: formatSyncAgeMs(ageMs),
      stale,
      reason: syncedAt === null ? "not synced" : "stale",
    };
  });

  if (entries.length === 0) return null;
  const staleEntries = entries.filter((entry) => entry.stale);

  return (
    <div
      role="status"
      aria-label="Channel sync freshness"
      className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border bg-muted/25 px-3 py-1.5 text-[11px]"
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-muted-foreground">
        {entries.map((entry) => (
          <span
            key={entry.channel}
            title={entry.syncedAt ? `${entry.label} synced ${formatTimestamp(entry.syncedAt)}` : `${entry.label} not synced`}
            className="inline-flex items-center gap-1"
          >
            <span
              aria-hidden="true"
              className={
                entry.stale
                  ? "size-1.5 shrink-0 rounded-full bg-warn"
                  : entry.syncedAt !== null
                    ? "size-1.5 shrink-0 rounded-full bg-ok"
                    : "size-1.5 shrink-0 rounded-full bg-muted-foreground/40"
              }
            />
            <span className={entry.stale ? "font-medium text-warn" : "text-foreground/85"}>{entry.label}</span>
            <span className="font-mono tabular-nums">{entry.ageLabel}</span>
          </span>
        ))}
      </div>
      {staleEntries.length > 0 ? (
        <span className="font-medium text-warn">
          {staleEntries.map((entry) => entry.label).join(" · ")} stale
        </span>
      ) : null}
    </div>
  );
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
  onClose,
}: {
  item: LiveActivityItem | null;
  busyKey: string | null;
  onMoveToNeedsReply?: (item: LiveActivityItem) => Promise<boolean>;
  onClose?: () => void;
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
  const cleanedBody = stripRedundantUrlLines(item.bodyPreview, safeExternalUrl);
  const repoContext = item.channel === "github"
    ? inferGitHubRepo(item.permalink, item.toAddr, item.subject, item.externalKey)
    : null;
  const linkContext = { channel: item.channel, repo: repoContext };
  const fromLink = resolveHandleUrl(item.fromAddr, item.channel);
  const accountLink = resolveAccountLabelUrl(item.accountLabel, item.channel, item.accountType);
  const moving = busyKey === `activity-triage:${item.id}`;

  return (
    <section
      aria-label="Live activity detail"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background lg:h-full"
    >
      <div className="min-w-0 flex-1 overflow-y-auto px-6 py-6 sm:px-8 sm:py-7">
        <div className="min-w-0 max-w-2xl">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span aria-hidden="true" className={liveStatusDotClass(item)} />
              <span className={item.status === "needs_reply" ? "font-medium text-warn" : "font-medium text-foreground"}>
                {statusLabel}
              </span>
              {item.status !== "draft" && directionLabel !== statusLabel ? (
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

            {onClose ? (
              <button
                type="button"
                aria-label="Close detail pane"
                title="Close panel (Esc)"
                onClick={onClose}
                className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                <CloseIcon className="size-4" />
              </button>
            ) : null}
          </div>

          <h1 className="break-words text-base font-semibold tracking-tight text-foreground">
            <LinkedText
              text={item.subject ?? `${formatChannelName(item.channel)} · ${item.fromAddr}`}
              context={linkContext}
            />
          </h1>

          <dl className="mt-4 grid grid-cols-[76px_minmax(0,1fr)] gap-x-4 gap-y-1.5 border-b border-border pb-5 text-xs">
            <dt className="text-muted-foreground">From</dt>
            <dd className="min-w-0 break-words font-mono text-foreground">
              {fromLink ? (
                <a
                  href={fromLink.href}
                  target={fromLink.external ? "_blank" : undefined}
                  rel={fromLink.external ? "noopener noreferrer" : undefined}
                  title={fromLink.href}
                  className={INLINE_LINK_CLASS}
                >
                  {item.fromAddr}
                </a>
              ) : (
                <LinkedText text={item.fromAddr} context={linkContext} />
              )}
            </dd>

            {item.toAddr ? (
              <>
                <dt className="text-muted-foreground">To</dt>
                <dd className="min-w-0 break-words font-mono text-foreground">
                  <LinkedText text={item.toAddr} context={linkContext} />
                </dd>
              </>
            ) : null}

            <dt className="text-muted-foreground">Account</dt>
            <dd className="min-w-0 break-words text-foreground">
              {accountLink ? (
                <a
                  href={accountLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={accountLink}
                  className={INLINE_LINK_CLASS}
                >
                  {item.accountLabel}
                </a>
              ) : (
                item.accountLabel
              )}
            </dd>

            <dt className="text-muted-foreground">Date</dt>
            <dd
              className="min-w-0 font-mono text-muted-foreground"
              title={`Occurred: ${formatTimestamp(item.occurredAt)} · Synced: ${formatTimestamp(item.syncedAt)}`}
            >
              {formatCompactLiveTime(item.occurredAt) || formatTimestamp(item.occurredAt)}
            </dd>

            {safeExternalUrl ? (
              <>
                <dt className="text-muted-foreground">Link</dt>
                <dd className="min-w-0">
                  <a
                    href={safeExternalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={safeExternalUrl}
                    className={EXTERNAL_LINK_CLASS}
                  >
                    <span>{formatCompactUrl(safeExternalUrl)}</span>
                    <span aria-hidden="true" className="shrink-0 no-underline">↗</span>
                  </a>
                </dd>
              </>
            ) : null}

            {metricsText ? (
              <>
                <dt className="text-muted-foreground">Metrics</dt>
                <dd className="min-w-0 font-mono tabular-nums text-foreground">{metricsText}</dd>
              </>
            ) : null}
          </dl>

          {cleanedBody ? (
            <div className="mt-6 min-w-0 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
              <LinkedText text={cleanedBody} context={linkContext} />
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border px-6 py-3 sm:px-8">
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
              className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary"
            >
              <span>Open original thread</span>
              <span aria-hidden="true">↗</span>
            </a>
          ) : null}
        </div>

        <span className="hidden font-mono text-xs text-muted-foreground xl:inline">
          j/k move · esc close · 0 auto-sends
        </span>
      </div>
    </section>
  );
}
