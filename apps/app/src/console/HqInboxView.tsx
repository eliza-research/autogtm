import { type KeyboardEvent, useRef, useState } from "react";
import { CloseIcon, LinkedText } from "./LinkedText.tsx";
import {
  type AccountRosterEntry,
  type GojiberryApprovalItem,
  type GojiberryVariantMetric,
  type LiveActivityItem,
  type LiveActivitySummary,
} from "./gojiberry-types.ts";
import { Input } from "@autogtm/design-system";
import {
  LiveFeedFilterBar,
  LiveFeedFreshnessStrip,
  LiveFeedList,
  LiveFeedReadingPane,
} from "./HqLiveFeedPane.tsx";
import {
  HQ_CHANNELS,
  type ChannelKey,
  type LiveAccountTypeFilter,
  type LiveDirectionFilter,
  type UnifiedInboxMessage,
  filterLiveActivityItems,
  findChannelAccount,
  formatAccountLocation,
  normalizeChannelKey,
} from "./hq-helpers.ts";

export interface HqInboxViewProps {
  channel: ChannelKey;
  simulated: boolean;
  messages: UnifiedInboxMessage[];
  liveActivity: LiveActivityItem[];
  liveActivitySummary?: LiveActivitySummary | null;
  referenceTime?: number;
  liveActivityLoading?: boolean;
  accounts: AccountRosterEntry[];
  variantMetrics: GojiberryVariantMetric[];
  busyKey: string | null;
  onApproveItem: (item: GojiberryApprovalItem) => void;
  onSkipItem: (item: GojiberryApprovalItem) => void;
  onOpenAccounts: () => void;
  onRefreshLiveActivity?: () => void;
  onMoveToNeedsReply?: (item: LiveActivityItem) => Promise<boolean>;
}

type InboxBucket = "live" | "review" | "staged" | "approved" | "skipped";

function Dot({ tone }: { tone: "ok" | "warn" | "danger" | "neutral" }) {
  const cls =
    tone === "ok"
      ? "size-1.5 shrink-0 rounded-full bg-ok"
      : tone === "warn"
        ? "size-1.5 shrink-0 rounded-full bg-warn"
        : tone === "danger"
          ? "size-1.5 shrink-0 rounded-full bg-destructive"
          : "size-1.5 shrink-0 rounded-full bg-muted-foreground/50";
  return <span aria-hidden="true" className={cls} />;
}

function MessageReadingPane({
  message,
  simulated,
  senderAccount,
  busyKey,
  onApproveItem,
  onSkipItem,
  onExpandScreenshot,
  onClose,
}: {
  message: UnifiedInboxMessage | null;
  simulated: boolean;
  senderAccount: AccountRosterEntry | null;
  busyKey: string | null;
  onApproveItem: (item: GojiberryApprovalItem) => void;
  onSkipItem: (item: GojiberryApprovalItem) => void;
  onExpandScreenshot: () => void;
  onClose?: () => void;
}) {
  if (!message) {
    return (
      <section aria-label="Message detail" className="flex flex-1 items-center justify-center bg-background p-8 text-xs text-muted-foreground">
        Select a message to read and review.
      </section>
    );
  }

  const fromLabel = senderAccount
    ? `${senderAccount.handleOrEmail} · ${formatAccountLocation(senderAccount)}`
    : `Assign a ${message.channelLabel} account in Accounts`;

  const channelMeta = [message.channelLabel, message.waveLabel, message.copyVariant]
    .filter(Boolean)
    .join(" · ");

  const pendingApproval = message.approvalItem?.status === "pending" ? message.approvalItem : null;
  const approving = pendingApproval !== null && busyKey === `gojiberry-approve:${pendingApproval.id}`;

  return (
    <section aria-label="Message detail" className="flex min-h-0 min-w-0 flex-1 flex-col bg-background lg:h-full">
      <div className="min-w-0 flex-1 overflow-y-auto px-6 py-6 sm:px-8 sm:py-7">
        <div className="min-w-0 max-w-2xl">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div>
              {message.stopBeforeButton ? (
                <div className="flex items-center gap-2 text-xs text-warn">
                  <Dot tone="warn" />
                  <span>Staged in Chrome — paused before {message.stopBeforeButton}</span>
                </div>
              ) : message.needsIrReview ? (
                <div className="flex items-center gap-2 text-xs text-warn">
                  <Dot tone="warn" />
                  <span>Needs IR sign-off before sending</span>
                </div>
              ) : message.bucket === "approved" ? (
                <div className="flex items-center gap-2 text-xs text-ok">
                  <Dot tone="ok" />
                  <span>{simulated ? "Approved in this rehearsal" : "Approved"}</span>
                </div>
              ) : null}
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

          <h1 className="break-words text-base font-semibold tracking-tight text-foreground">{message.subject}</h1>

          <dl className="mt-4 grid grid-cols-[88px_minmax(0,1fr)] gap-x-4 gap-y-1.5 border-b border-border pb-5 text-xs">
            <dt className="text-muted-foreground">To</dt>
            <dd className="min-w-0 break-words text-foreground">
              <LinkedText text={message.recipient} context={{ channel: message.channelKey }} />
            </dd>

            <dt className="text-muted-foreground">Suggested account</dt>
            <dd className="min-w-0 break-words text-foreground">{fromLabel}</dd>

            <dt className="text-muted-foreground">Channel</dt>
            <dd className="min-w-0 break-words text-foreground">{channelMeta}</dd>

            <dt className="text-muted-foreground">Campaign</dt>
            <dd className="min-w-0 break-words text-foreground">{message.campaignLabel}</dd>
          </dl>

          <div className="mt-6 min-w-0 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
            <LinkedText text={message.body} context={{ channel: message.channelKey }} />
          </div>

          {message.screenshotUrl ? (
            <div className="mt-7 border-t border-border pt-5">
              <div className="mb-2.5 flex items-center justify-between text-xs text-muted-foreground">
                <span>Chrome preview</span>
                <button
                  type="button"
                  onClick={onExpandScreenshot}
                  className="text-foreground underline-offset-4 hover:underline"
                >
                  Expand full screen
                </button>
              </div>
              <button
                type="button"
                onClick={onExpandScreenshot}
                aria-label="Expand staged Chrome screenshot"
                className="block w-full overflow-hidden rounded-lg border border-border bg-card text-left transition-colors hover:border-input"
              >
                <img
                  src={message.screenshotUrl}
                  alt={`Staged ${message.channelLabel} draft for ${message.recipient}`}
                  className="max-h-64 w-full object-cover object-top"
                />
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-between gap-4 border-t border-border px-8 py-3">
        <div className="flex items-center gap-2">
          {pendingApproval ? (
            <>
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => onApproveItem(pendingApproval)}
                className="rounded-md bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45"
              >
                {approving ? "Saving..." : "Approve"}
              </button>
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => onSkipItem(pendingApproval)}
                className="rounded-md border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-45"
              >
                Skip
              </button>
            </>
          ) : message.screenshotUrl ? (
            <>
              <button
                type="button"
                onClick={onExpandScreenshot}
                className="rounded-md bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
              >
                Expand screenshot
              </button>
              <span className="text-xs text-muted-foreground">
                {simulated ? "Rehearsal only" : "0 auto-sends"}
              </span>
            </>
          ) : (
            <span className="text-xs text-muted-foreground">
              {message.bucket === "approved"
                ? "Approved in ledger"
                : message.bucket === "skipped"
                  ? "Skipped"
                  : "Staged"}
            </span>
          )}
        </div>

        <span className="hidden font-mono text-xs text-muted-foreground sm:inline">
          {pendingApproval ? "j/k move · a approve · s skip" : "j/k move"}
        </span>
      </div>
    </section>
  );
}

function InboxScreenshotLightbox({
  dialogRef,
  message,
}: {
  dialogRef: { current: HTMLDialogElement | null };
  message: UnifiedInboxMessage | null;
}) {
  return (
    <dialog
      ref={dialogRef}
      data-hq-dialog=""
      aria-labelledby="hq-cua-lightbox-title"
      {...({ closedby: "any" } as Record<string, string>)}
      className="m-auto w-full max-w-4xl rounded-xl border border-input bg-card p-0 text-foreground shadow-lg"
    >
      {message?.screenshotUrl ? (
        <div className="flex flex-col">
          <div className="flex items-center justify-between gap-4 border-b border-border px-5 py-3">
            <div className="min-w-0">
              <h1 id="hq-cua-lightbox-title" className="truncate text-sm font-medium text-foreground">
                {message.subject}
              </h1>
              <p className="text-xs text-muted-foreground">
                {message.recipient} · Paused before {message.stopBeforeButton ?? "Send"}
              </p>
            </div>
            <form method="dialog">
              <button
                type="submit"
                className="rounded-md border border-border bg-background px-3 py-1 text-xs font-medium text-foreground hover:bg-secondary"
              >
                Close
              </button>
            </form>
          </div>
          <div className="max-h-[78vh] overflow-auto bg-background p-4">
            <img
              src={message.screenshotUrl}
              alt={`Full staged preview for ${message.recipient}`}
              className="w-full rounded-md border border-border"
            />
          </div>
        </div>
      ) : null}
    </dialog>
  );
}

function InboxDraftList({
  bucket,
  visible,
  selectedId,
  onSelect,
}: {
  bucket: InboxBucket;
  visible: readonly UnifiedInboxMessage[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (visible.length === 0) {
    return (
      <div className="px-4 py-10 text-center text-xs text-muted-foreground">
        No messages in {bucket}.
      </div>
    );
  }
  return (
    <>
      {visible.map((msg) => {
        const selected = selectedId === msg.id;
        const dotTone =
          msg.bucket === "staged" || msg.needsIrReview
            ? "warn"
            : msg.bucket === "approved"
              ? "ok"
              : "neutral";
        const rightMeta = msg.needsIrReview
          ? `${msg.channelLabel} · IR review`
          : msg.waveLabel
            ? `${msg.channelLabel} · ${msg.waveLabel}`
            : msg.channelLabel;
        return (
          <button
            key={msg.id}
            type="button"
            onClick={() => onSelect(msg.id)}
            className={
              selected
                ? "block w-full bg-secondary px-4 py-3 text-left transition-colors"
                : "block w-full px-4 py-3 text-left transition-colors hover:bg-secondary/50"
            }
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2">
                <Dot tone={dotTone} />
                <span className="truncate font-medium text-foreground">{msg.recipient}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{rightMeta}</span>
            </div>
            <div className="mt-1 truncate pl-3.5 text-xs text-muted-foreground">
              {msg.waveLabel === "Warm touch" ? `${msg.subject} · ${msg.preview}` : msg.subject}
            </div>
          </button>
        );
      })}
    </>
  );
}

function InboxTabBar({
  tabs,
  bucket,
  onSelect,
}: {
  tabs: ReadonlyArray<{ key: InboxBucket; label: string; count: number }>;
  bucket: InboxBucket;
  onSelect: (next: InboxBucket) => void;
}) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4">
      <div role="tablist" aria-label="Inbox folders" className="flex items-center gap-3.5 overflow-x-auto whitespace-nowrap">
        {tabs.map((tab) => {
          const selected = bucket === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              data-hq-tab=""
              aria-selected={selected}
              onClick={() => onSelect(tab.key)}
              className={
                selected
                  ? "shrink-0 py-2.5 text-xs font-medium text-foreground"
                  : "shrink-0 py-2.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
              }
            >
              {tab.label}
              {tab.count > 0 ? (
                <>
                  {" "}
                  <span className="ml-1 tabular-nums text-muted-foreground">{tab.count}</span>
                </>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function InboxChannelAccountBar({
  channelLabel,
  account,
  onOpenAccounts,
}: {
  channelLabel: string;
  account: AccountRosterEntry | null;
  onOpenAccounts: () => void;
}) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-muted px-4 py-1.5 text-xs text-muted-foreground">
      {account ? (
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          <Dot
            tone={
              account.loginStatus === "ready"
                ? "ok"
                : account.loginStatus === "warm"
                  ? "warn"
                  : "danger"
            }
          />
          <span className="truncate">
            {account.handleOrEmail} · {formatAccountLocation(account)} ·{" "}
            {account.owner === "shaw" ? "Shaw" : "Nubs"}
          </span>
        </span>
      ) : (
        <span className="truncate">No {channelLabel} account bound yet</span>
      )}
      <button
        type="button"
        onClick={onOpenAccounts}
        className="shrink-0 text-foreground underline-offset-4 hover:underline"
      >
        Manage
      </button>
    </div>
  );
}

function stepSelection<T extends { id: string }>(
  list: readonly T[],
  current: T | null,
  delta: 1 | -1,
): string | null {
  if (list.length === 0) return null;
  const idx = current ? list.findIndex((item) => item.id === current.id) : 0;
  const next = list[Math.max(0, Math.min(list.length - 1, idx + delta))];
  return next?.id ?? null;
}

interface InboxListHeaderProps {
  readonly channelLabel: string;
  readonly copySummary: string;
  readonly showRefresh: boolean;
  readonly liveActivityLoading: boolean;
  readonly busyKey: string | null;
  readonly onRefreshLiveActivity?: () => void;
}

function InboxListHeader({
  channelLabel,
  copySummary,
  showRefresh,
  liveActivityLoading,
  busyKey,
  onRefreshLiveActivity,
}: InboxListHeaderProps) {
  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
      <h2 className="font-medium text-foreground">{channelLabel}</h2>
      <div className="flex items-center gap-2">
        {copySummary ? (
          <span className="text-xs tabular-nums text-muted-foreground">{copySummary}</span>
        ) : null}
        {showRefresh && onRefreshLiveActivity ? (
          <button
            type="button"
            disabled={liveActivityLoading || busyKey !== null}
            onClick={onRefreshLiveActivity}
            className="rounded-md border border-border bg-background px-2 py-1 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-45"
          >
            {liveActivityLoading ? "Syncing..." : "Refresh"}
          </button>
        ) : null}
      </div>
    </header>
  );
}

export function HqInboxView({
  channel,
  simulated,
  messages,
  liveActivity,
  liveActivitySummary = null,
  referenceTime = 0,
  liveActivityLoading = false,
  accounts,
  variantMetrics,
  busyKey,
  onApproveItem,
  onSkipItem,
  onOpenAccounts,
  onRefreshLiveActivity,
  onMoveToNeedsReply,
}: HqInboxViewProps) {
  const channelMessages =
    channel === "all" ? messages : messages.filter((m) => m.channelKey === channel);
  const channelLiveItems =
    channel === "all"
      ? liveActivity
      : liveActivity.filter((item) => normalizeChannelKey(item.channel) === channel);

  const reviewList = channelMessages.filter((m) => m.bucket === "review" || m.bucket === "staged");
  const stagedList = channelMessages.filter((m) => m.bucket === "staged");
  const approvedList = channelMessages.filter((m) => m.bucket === "approved");
  const skippedList = channelMessages.filter((m) => m.bucket === "skipped");

  const [bucket, setBucket] = useState<InboxBucket>(() =>
    !simulated || (channelLiveItems.length > 0 && reviewList.length === 0) ? "live" : "review",
  );
  const [directionFilter, setDirectionFilter] = useState<LiveDirectionFilter>("all");
  const [accountTypeFilter, setAccountTypeFilter] = useState<LiveAccountTypeFilter>("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailClosed, setDetailClosed] = useState(false);
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const activePool =
    bucket === "review"
      ? reviewList
      : bucket === "staged"
        ? stagedList
        : bucket === "approved"
          ? approvedList
          : bucket === "skipped"
            ? skippedList
            : [];

  const q = query.trim().toLowerCase();
  const visible = q
    ? activePool.filter((m) =>
        `${m.recipient} ${m.subject} ${m.preview} ${m.channelLabel}`.toLowerCase().includes(q),
      )
    : activePool;

  const visibleLive = filterLiveActivityItems(channelLiveItems, directionFilter, accountTypeFilter, query);
  const selectedLive = detailClosed ? null : (visibleLive.find((item) => item.id === selectedId) ?? visibleLive[0] ?? null);

  const selectedMessage = detailClosed ? null : (visible.find((m) => m.id === selectedId) ?? visible[0] ?? null);
  const channelLabel = HQ_CHANNELS.find((c) => c.key === channel)?.label ?? "All";
  const selectedPlatform = selectedMessage?.cuaAction?.platform ?? selectedMessage?.approvalItem?.channel;
  const selectedHint = selectedMessage
    ? `${selectedMessage.approvalItem?.target ?? ""} ${selectedMessage.recipient} ${selectedMessage.subject}`
    : "";
  const channelBarPlatform =
    channel === "messaging" && selectedPlatform && selectedPlatform !== "telegram" && selectedPlatform !== "imessage"
      ? undefined
      : selectedPlatform;
  const channelAccount = findChannelAccount(accounts, channel, channelBarPlatform, selectedHint);
  const readingAccount = selectedMessage
    ? findChannelAccount(accounts, selectedMessage.channelKey, selectedPlatform, selectedHint)
    : channelAccount;

  const copySummary =
    (channel === "all" || channel === "email") && variantMetrics.length > 0
      ? variantMetrics
          .filter((m) => m.sent > 0)
          .map((m) => `Copy ${m.variant} ${m.replyPct ?? 0}%`)
          .join(" · ")
      : "";

  const openLightbox = () => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
        event.repeat || event.nativeEvent.isComposing) return;
    if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.matches("input, textarea, select"))) return;
    if (event.key === "Escape" && !detailClosed) {
      event.preventDefault();
      setDetailClosed(true);
      return;
    }
    const delta = event.key === "j" || event.key === "ArrowDown" ? 1 : event.key === "k" || event.key === "ArrowUp" ? -1 : null;
    if (delta !== null) {
      const nextId = bucket === "live"
        ? stepSelection(visibleLive, selectedLive, delta)
        : stepSelection(visible, selectedMessage, delta);
      if (nextId) {
        event.preventDefault();
        setDetailClosed(false);
        setSelectedId(nextId);
      }
      return;
    }
    if (bucket !== "live" && selectedMessage?.approvalItem?.status === "pending" && busyKey === null) {
      if (event.key === "a") {
        event.preventDefault();
        onApproveItem(selectedMessage.approvalItem);
      } else if (event.key === "s") {
        event.preventDefault();
        onSkipItem(selectedMessage.approvalItem);
      }
    }
  };

  const baseTabs: ReadonlyArray<{ key: InboxBucket; label: string; count: number }> = [
    { key: "review", label: "Review", count: reviewList.length },
    { key: "staged", label: "Staged", count: stagedList.length },
    { key: "approved", label: "Approved", count: approvedList.length },
    { key: "skipped", label: "Skipped", count: skippedList.length },
  ];
  const liveTab: { key: InboxBucket; label: string; count: number } = {
    key: "live",
    label: "Live Feed",
    count: channelLiveItems.length,
  };
  const tabs: ReadonlyArray<{ key: InboxBucket; label: string; count: number }> = !simulated
    ? [liveTab, ...baseTabs]
    : [...baseTabs, liveTab];

  return (
    <div
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      className="flex min-h-0 min-w-0 flex-1 flex-col outline-none lg:h-full lg:flex-row"
    >
      <section
        aria-label={`${channelLabel} messages`}
        className={
          detailClosed
            ? "flex min-h-0 min-w-0 flex-1 flex-col lg:h-full"
            : "flex min-h-0 shrink-0 flex-col border-b border-border lg:h-full lg:w-[420px] lg:border-r lg:border-b-0"
        }
      >
        <InboxListHeader
          channelLabel={channelLabel}
          copySummary={copySummary}
          showRefresh={bucket === "live"}
          liveActivityLoading={liveActivityLoading}
          busyKey={busyKey}
          onRefreshLiveActivity={onRefreshLiveActivity}
        />

        <InboxTabBar
          tabs={tabs}
          bucket={bucket}
          onSelect={(next) => {
            setBucket(next);
            setSelectedId(null);
            setDetailClosed(false);
          }}
        />

        {channel !== "all" ? (
          <InboxChannelAccountBar
            channelLabel={channelLabel}
            account={channelAccount}
            onOpenAccounts={onOpenAccounts}
          />
        ) : null}

        {bucket === "live" ? (
          <>
            <LiveFeedFreshnessStrip
              channel={channel}
              items={liveActivity}
              accounts={accounts}
              summary={liveActivitySummary}
              referenceTime={referenceTime}
            />
            <LiveFeedFilterBar
              directionFilter={directionFilter}
              accountTypeFilter={accountTypeFilter}
              onChangeDirection={(next) => {
                setDirectionFilter(next);
                setSelectedId(null);
              }}
              onChangeAccountType={(next) => {
                setAccountTypeFilter(next);
                setSelectedId(null);
              }}
            />
          </>
        ) : null}

        <div className="shrink-0 border-b border-border px-3 py-2">
          <Input
            type="search"
            aria-label={`Search ${channelLabel} messages`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={bucket === "live" ? "Filter live emails and posts..." : "Filter messages..."}
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            className="w-full rounded-md border border-border bg-transparent px-2.5 py-1 text-xs text-foreground placeholder:text-muted-foreground"
          />
        </div>

        <div className="flex-1 divide-y divide-border overflow-y-auto">
          {bucket === "live" ? (
            <LiveFeedList
              items={visibleLive}
              totalChannelCount={channelLiveItems.length}
              loading={liveActivityLoading}
              selectedId={selectedLive?.id ?? null}
              onSelect={(id) => {
                setSelectedId(id);
                setDetailClosed(false);
              }}
            />
          ) : (
            <InboxDraftList
              bucket={bucket}
              visible={visible}
              selectedId={selectedMessage?.id ?? null}
              onSelect={(id) => {
                setSelectedId(id);
                setDetailClosed(false);
              }}
            />
          )}
        </div>
      </section>

      {detailClosed ? null : bucket === "live" ? (
        <LiveFeedReadingPane
          item={selectedLive}
          busyKey={busyKey}
          onMoveToNeedsReply={onMoveToNeedsReply}
          onClose={() => setDetailClosed(true)}
        />
      ) : (
        <>
          <MessageReadingPane
            message={selectedMessage}
            simulated={simulated}
            senderAccount={readingAccount}
            busyKey={busyKey}
            onApproveItem={onApproveItem}
            onSkipItem={onSkipItem}
            onExpandScreenshot={openLightbox}
            onClose={() => setDetailClosed(true)}
          />

          <InboxScreenshotLightbox dialogRef={dialogRef} message={selectedMessage} />
        </>
      )}
    </div>
  );
}
