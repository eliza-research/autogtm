import { type KeyboardEvent, useState } from "react";
import { Input, Textarea } from "@autogtm/design-system";
import { CopyLinkButton } from "./CopyLinkButton.tsx";
import { formatTimestamp } from "./format.ts";
import {
  type InboxTriageItem,
  type TriagePlatform,
  type TriageStatus,
} from "./gojiberry-types.ts";
import { formatChannelName, formatProjectLabel } from "./hq-helpers.ts";
import { CloseIcon, LinkedText } from "./LinkedText.tsx";
import {
  EXTERNAL_LINK_CLASS,
  INLINE_LINK_CLASS,
  extractFirstHttpUrl,
  formatCompactUrl,
  inferGitHubRepo,
  resolveHandleUrl,
  stripRedundantUrlLines,
} from "./link-helpers.ts";

export interface HqTriageViewProps {
  projectId: string;
  simulated?: boolean;
  items: InboxTriageItem[];
  loading: boolean;
  scope: "project" | "all";
  busyKey: string | null;
  onChangeScope: (scope: "project" | "all") => void;
  onRefresh: () => void;
  onSeedDemo: () => void;
  onUpdateItem: (
    item: InboxTriageItem,
    patch: { status?: TriageStatus; suggestedReply?: string | null },
  ) => Promise<boolean>;
}

type TriageFilterTab =
  | "needs_reply"
  | "open"
  | "hot_update"
  | "waiting_on_them"
  | "seen"
  | "resolved"
  | "closed_stop"
  | "all";

interface TriageUndoAction {
  item: InboxTriageItem;
  previousStatus: TriageStatus;
  nextStatus: TriageStatus;
}

const PLATFORM_FILTERS: ReadonlyArray<{ value: "all" | TriagePlatform; label: string }> = [
  { value: "all", label: "All platforms" },
  { value: "email", label: "Email" },
  { value: "x", label: "X" },
  { value: "discord", label: "Discord" },
  { value: "telegram", label: "Telegram" },
  { value: "imessage", label: "iMessage" },
  { value: "linkedin", label: "LinkedIn" },
  { value: "reddit", label: "Reddit" },
  { value: "github", label: "GitHub" },
];

const STATUS_LABELS: Readonly<Record<TriageStatus, string>> = {
  needs_reply: "Needs Reply",
  open: "Open",
  waiting_on_them: "Waiting on Them",
  hot_update: "Hot Update",
  seen: "Seen",
  resolved: "Resolved",
  closed_stop: "STOP / Suppress",
};

const PRIORITY_LABELS: Readonly<Record<InboxTriageItem["priority"], string>> = {
  urgent: "Urgent",
  high: "High",
  normal: "Normal",
  low: "Low",
};

function statusDotClass(status: TriageStatus, priority: InboxTriageItem["priority"]): string {
  if (status === "closed_stop") return "size-1.5 shrink-0 rounded-full bg-destructive";
  if (status === "needs_reply") {
    return priority === "urgent"
      ? "size-1.5 shrink-0 rounded-full bg-destructive"
      : "size-1.5 shrink-0 rounded-full bg-warn";
  }
  if (status === "hot_update") return "size-1.5 shrink-0 rounded-full bg-warn";
  if (status === "seen" || status === "resolved") return "size-1.5 shrink-0 rounded-full bg-ok";
  return "size-1.5 shrink-0 rounded-full bg-muted-foreground/50";
}

function statusTextClass(status: TriageStatus): string {
  if (status === "closed_stop") return "text-destructive";
  if (status === "needs_reply" || status === "hot_update") return "text-warn";
  if (status === "seen" || status === "resolved") return "text-ok";
  return "text-muted-foreground";
}

function formatReadableTime(ms: number): string {
  if (!ms || ms <= 0) return "";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(ms));
}

interface TriageReadingPaneProps {
  item: InboxTriageItem;
  simulated: boolean;
  busyKey: string | null;
  onUpdateStatus: (item: InboxTriageItem, status: TriageStatus) => void;
  onSaveDraft: (item: InboxTriageItem, suggestedReply: string | null) => void;
  onClose: () => void;
}

function TriageReadingPane({
  item, simulated, busyKey, onUpdateStatus, onSaveDraft, onClose,
}: TriageReadingPaneProps) {
  const [draftReply, setDraftReply] = useState(item.suggestedReply ?? "");
  const [confirmStop, setConfirmStop] = useState(false);
  const savedReply = item.suggestedReply ?? "";
  const draftDirty = draftReply.trim() !== savedReply.trim();
  const busy = busyKey !== null;

  const externalUrl = extractFirstHttpUrl(item.notes) ?? extractFirstHttpUrl(item.snippet);
  const cleanedNotes = item.notes ? stripRedundantUrlLines(item.notes, externalUrl) : "";
  const repoContext = item.platform === "github"
    ? inferGitHubRepo(externalUrl, item.threadKey, item.subject, item.notes)
    : null;
  const linkContext = { channel: item.platform, repo: repoContext };
  const senderLink = resolveHandleUrl(item.senderHandle, item.platform);

  return (
    <section aria-label="Triage thread detail" className="flex min-h-0 min-w-0 flex-1 flex-col bg-background lg:h-full">
      <div className="min-w-0 flex-1 overflow-y-auto px-6 py-6 sm:px-8 sm:py-7">
        <div className="min-w-0 max-w-2xl">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div className={`flex flex-wrap items-center gap-2 text-xs ${statusTextClass(item.status)}`}>
              <span aria-hidden="true" className={statusDotClass(item.status, item.priority)} />
              <span className="font-medium">{STATUS_LABELS[item.status]}</span>
              <span className="text-muted-foreground">·</span>
              <span className="text-muted-foreground">Priority: {PRIORITY_LABELS[item.priority]}</span>
            </div>

            <button
              type="button"
              aria-label="Close detail pane"
              title="Close panel (Esc)"
              onClick={onClose}
              className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <CloseIcon className="size-4" />
            </button>
          </div>

          <h1 className="break-words text-base font-semibold tracking-tight text-foreground">
            <LinkedText text={item.subject} context={linkContext} />
          </h1>

          <dl className="mt-4 grid grid-cols-[76px_minmax(0,1fr)] gap-x-4 gap-y-1.5 border-b border-border pb-5 text-xs">
            <dt className="text-muted-foreground">From</dt>
            <dd className="min-w-0 break-words text-foreground">
              <LinkedText text={item.senderName} context={linkContext} />{" "}
              {senderLink ? (
                <a
                  href={senderLink.href}
                  target={senderLink.external ? "_blank" : undefined}
                  rel={senderLink.external ? "noopener noreferrer" : undefined}
                  title={senderLink.href}
                  className={`font-mono ${INLINE_LINK_CLASS}`}
                >
                  · {item.senderHandle}
                </a>
              ) : (
                <span className="font-mono text-muted-foreground">· {item.senderHandle}</span>
              )}
            </dd>

            <dt className="text-muted-foreground">Channel</dt>
            <dd className="min-w-0 break-words text-foreground">
              {formatChannelName(item.platform)} · {formatProjectLabel(item.projectId, simulated)}
            </dd>

            <dt className="text-muted-foreground">Updated</dt>
            <dd className="min-w-0 font-mono text-muted-foreground" title={formatTimestamp(item.lastMessageAt)}>
              {formatReadableTime(item.lastMessageAt) || formatTimestamp(item.lastMessageAt)}
            </dd>

            {externalUrl ? (
              <>
                <dt className="text-muted-foreground">Link</dt>
                <dd className="min-w-0">
                  <a
                    href={externalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={externalUrl}
                    className={EXTERNAL_LINK_CLASS}
                  >
                    <span>{formatCompactUrl(externalUrl)}</span>
                    <span aria-hidden="true" className="shrink-0 no-underline">↗</span>
                  </a>
                </dd>
              </>
            ) : (
              <>
                <dt className="text-muted-foreground">Thread</dt>
                <dd className="min-w-0 truncate font-mono text-muted-foreground" title={item.threadKey}>
                  {item.threadKey}
                </dd>
              </>
            )}
          </dl>

          {item.status === "closed_stop" && item.stopFenceHint ? (
            <div
              role="status"
              className="mt-5 rounded-md border border-destructive/30 bg-destructive-wash px-3.5 py-2.5 text-xs text-destructive"
            >
              <div className="font-medium">
                STOP fence hint ({item.stopFenceHint.kind}: <span className="font-mono">{item.stopFenceHint.target}</span>)
              </div>
              <p className="mt-1 break-words text-foreground/90">{item.stopFenceHint.note}</p>
            </div>
          ) : null}

          <div className="mt-6 min-w-0">
            <div className="mb-1.5 text-xs font-medium text-muted-foreground">Latest message</div>
            <div className="min-w-0 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
              <LinkedText text={item.snippet} context={linkContext} />
            </div>
          </div>

          {cleanedNotes ? (
            <div className="mt-5 min-w-0 border-t border-border pt-4">
              <div className="mb-1 text-xs font-medium text-muted-foreground">Notes</div>
              <p className="min-w-0 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                <LinkedText text={cleanedNotes} context={linkContext} />
              </p>
            </div>
          ) : null}

          <div className="mt-6 border-t border-border pt-5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <label htmlFor={`triage-reply-${item.id}`} className="text-xs font-medium text-foreground">
                Reply Draft{" "}
                <span className="font-normal text-muted-foreground">· Never auto-sent</span>
              </label>
              <div className="flex items-center gap-2">
                {draftDirty ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onSaveDraft(item, draftReply.trim() || null)}
                    className="rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-45"
                  >
                    Save Draft
                  </button>
                ) : null}
                <CopyLinkButton
                  value={draftReply}
                  label="Copy Reply"
                  copied="Copied"
                  className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
                />
              </div>
            </div>
            <Textarea
              id={`triage-reply-${item.id}`}
              aria-label="Suggested reply draft"
              rows={3}
              value={draftReply}
              onChange={(event) => setDraftReply(event.target.value)}
              placeholder="Write or refine a reply draft here, then copy to paste manually..."
              className="w-full rounded-md border border-input bg-card px-3 py-2 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-6 py-3 sm:px-8">
        {confirmStop ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium text-destructive">
              Permanently suppresses external sender &amp; fences company wave.
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirmStop(false);
                onUpdateStatus(item, "closed_stop");
              }}
              className="rounded-md bg-destructive px-3 py-1.5 text-xs font-medium text-destructive-foreground transition-opacity hover:opacity-90 disabled:opacity-45"
            >
              Confirm STOP / Suppress
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmStop(false)}
              className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-45"
            >
              Cancel
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busy || item.status === "resolved"}
              onClick={() => onUpdateStatus(item, "resolved")}
              className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45"
            >
              Done / Archive
            </button>
            <button
              type="button"
              disabled={busy || item.status === "seen"}
              onClick={() => onUpdateStatus(item, "seen")}
              className="rounded-md border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-45"
            >
              Mark Seen
            </button>
            <button
              type="button"
              disabled={busy || item.status === "waiting_on_them"}
              onClick={() => onUpdateStatus(item, "waiting_on_them")}
              className="rounded-md border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-45"
            >
              Waiting on Them
            </button>
            <button
              type="button"
              disabled={busy || item.status === "needs_reply"}
              onClick={() => onUpdateStatus(item, "needs_reply")}
              className="rounded-md border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-45"
            >
              Needs Reply
            </button>
            <button
              type="button"
              disabled={busy || item.status === "closed_stop"}
              onClick={() => setConfirmStop(true)}
              className="rounded-md border border-destructive/40 bg-destructive-wash px-2.5 py-1.5 text-xs font-medium text-destructive transition-opacity hover:opacity-90 disabled:opacity-45"
            >
              STOP / Suppress
            </button>
            {externalUrl ? (
              <a
                href={externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-md border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary"
              >
                Open link ↗
              </a>
            ) : null}
          </div>
        )}

        <span className="hidden font-mono text-xs text-muted-foreground sm:inline">
          j/k move · e seen · w waiting · esc close
        </span>
      </div>
    </section>
  );
}

function TriageListPane({
  projectId,
  simulated,
  scope,
  loading,
  busyKey,
  tabs,
  activeTab,
  query,
  platformFilter,
  totalCount,
  visible,
  selectedId,
  fullWidth,
  onChangeScope,
  onRefresh,
  onSelectTab,
  onQueryChange,
  onPlatformChange,
  onSelectItem,
  onSeedDemo,
}: {
  projectId: string;
  simulated: boolean;
  scope: "project" | "all";
  loading: boolean;
  busyKey: string | null;
  tabs: ReadonlyArray<{ key: TriageFilterTab; label: string; count: number }>;
  activeTab: TriageFilterTab;
  query: string;
  platformFilter: "all" | TriagePlatform;
  totalCount: number;
  visible: InboxTriageItem[];
  selectedId: string | null;
  fullWidth: boolean;
  onChangeScope: (scope: "project" | "all") => void;
  onRefresh: () => void;
  onSelectTab: (tab: TriageFilterTab) => void;
  onQueryChange: (value: string) => void;
  onPlatformChange: (value: "all" | TriagePlatform) => void;
  onSelectItem: (id: string) => void;
  onSeedDemo: () => void;
}) {
  return (
    <section
      aria-label="Replies and triage queue"
      className={
        fullWidth
          ? "flex min-h-0 min-w-0 flex-1 flex-col lg:h-full"
          : "flex min-h-0 shrink-0 flex-col border-b border-border lg:h-full lg:w-[420px] lg:border-r lg:border-b-0"
      }
    >
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
        <h2 className="truncate font-medium text-foreground">Replies &amp; Triage</h2>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={loading || busyKey !== null}
            onClick={() => onChangeScope(scope === "project" ? "all" : "project")}
            className="rounded-md border border-border bg-background px-2 py-1 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-45"
          >
            {scope === "project" ? formatProjectLabel(projectId, simulated) : "All Projects"}
          </button>
          <button
            type="button"
            disabled={loading || busyKey !== null}
            onClick={onRefresh}
            className="rounded-md border border-border bg-background px-2 py-1 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-45"
          >
            {loading ? "Syncing..." : "Refresh"}
          </button>
        </div>
      </header>

      <div className="flex shrink-0 items-center border-b border-border px-4">
        <div
          role="tablist"
          aria-label="Triage status filters"
          className="flex items-center gap-3 overflow-x-auto whitespace-nowrap"
        >
          {tabs.map((tab) => {
            const selected = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                data-hq-tab=""
                aria-selected={selected}
                onClick={() => onSelectTab(tab.key)}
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
                    <span className="ml-0.5 font-mono tabular-nums text-muted-foreground">{tab.count}</span>
                  </>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <Input
          type="search"
          aria-label="Filter triage threads"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder="Filter threads..."
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          className="min-w-0 flex-1 rounded-md border border-border bg-transparent px-2.5 py-1 text-xs text-foreground placeholder:text-muted-foreground"
        />
        <select
          aria-label="Filter by platform"
          value={platformFilter}
          onChange={(event) => onPlatformChange(event.target.value as "all" | TriagePlatform)}
          className="shrink-0 rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
        >
          {PLATFORM_FILTERS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      <div className="flex-1 divide-y divide-border overflow-y-auto">
        {loading && totalCount === 0 ? (
          <div className="px-4 py-10 text-center text-xs text-muted-foreground">
            Loading triage threads...
          </div>
        ) : visible.length === 0 ? (
          <div className="space-y-3 px-4 py-10 text-center text-xs text-muted-foreground">
            <div>
              {totalCount === 0
                ? "No triage threads tracked yet."
                : `No threads in ${tabs.find((t) => t.key === activeTab)?.label ?? activeTab}.`}
            </div>
            {totalCount === 0 && simulated ? (
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={onSeedDemo}
                className="rounded-md border border-border bg-card px-3 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-45"
              >
                Load demo threads
              </button>
            ) : null}
          </div>
        ) : (
          visible.map((item) => {
            const selected = selectedId === item.id;
            const rightMeta = [
              formatChannelName(item.platform),
              item.priority === "urgent"
                ? "Urgent"
                : item.priority === "high"
                  ? "High"
                  : formatReadableTime(item.lastMessageAt),
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectItem(item.id)}
                className={
                  selected
                    ? "block w-full bg-secondary px-4 py-3 text-left transition-colors"
                    : "block w-full px-4 py-3 text-left transition-colors hover:bg-secondary/50"
                }
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <span aria-hidden="true" className={statusDotClass(item.status, item.priority)} />
                    <span className="truncate font-medium text-foreground">{item.senderName}</span>
                  </span>
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">{rightMeta}</span>
                </div>
                <div className="mt-1 truncate pl-3.5 text-xs font-medium text-foreground/90">
                  {item.subject}
                </div>
                <div className="mt-0.5 truncate pl-3.5 text-xs text-muted-foreground">
                  {item.snippet}
                </div>
              </button>
            );
          })
        )}
      </div>
    </section>
  );
}

export function HqTriageView({
  projectId,
  simulated = true,
  items,
  loading,
  scope,
  busyKey,
  onChangeScope,
  onRefresh,
  onSeedDemo,
  onUpdateItem,
}: HqTriageViewProps) {
  const [activeTab, setActiveTab] = useState<TriageFilterTab>("needs_reply");
  const [platformFilter, setPlatformFilter] = useState<"all" | TriagePlatform>("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailClosed, setDetailClosed] = useState(false);
  const [lastUndo, setLastUndo] = useState<TriageUndoAction | null>(null);

  const platformPool = platformFilter === "all"
    ? items
    : items.filter((item) => item.platform === platformFilter);

  const needsReplyList = platformPool.filter((item) => item.status === "needs_reply");
  const openList = platformPool.filter((item) => item.status === "open");
  const hotUpdateList = platformPool.filter((item) => item.status === "hot_update");
  const waitingList = platformPool.filter((item) => item.status === "waiting_on_them");
  const seenList = platformPool.filter((item) => item.status === "seen");
  const resolvedList = platformPool.filter((item) => item.status === "resolved");
  const closedList = platformPool.filter((item) => item.status === "closed_stop");

  const tabPool =
    activeTab === "needs_reply"
      ? needsReplyList
      : activeTab === "open"
        ? openList
        : activeTab === "hot_update"
          ? hotUpdateList
          : activeTab === "waiting_on_them"
            ? waitingList
            : activeTab === "seen"
              ? seenList
              : activeTab === "resolved"
                ? resolvedList
                : activeTab === "closed_stop"
                  ? closedList
                  : platformPool;

  const q = query.trim().toLowerCase();
  const visible = q
    ? tabPool.filter((item) =>
        `${item.senderName} ${item.senderHandle} ${item.subject} ${item.snippet} ${item.platform} ${item.notes ?? ""}`
          .toLowerCase()
          .includes(q),
      )
    : tabPool;

  const selectedItem = detailClosed ? null : (visible.find((item) => item.id === selectedId) ?? visible[0] ?? null);

  const tabs: ReadonlyArray<{ key: TriageFilterTab; label: string; count: number }> = [
    { key: "needs_reply", label: "Needs Reply", count: needsReplyList.length },
    { key: "open", label: "Open", count: openList.length },
    { key: "hot_update", label: "Hot Updates", count: hotUpdateList.length },
    { key: "waiting_on_them", label: "Waiting", count: waitingList.length },
    { key: "seen", label: "Seen", count: seenList.length },
    { key: "resolved", label: "Resolved", count: resolvedList.length },
    { key: "closed_stop", label: "STOP", count: closedList.length },
    { key: "all", label: "All", count: platformPool.length },
  ];

  const handleStatusChange = (item: InboxTriageItem, nextStatus: TriageStatus) => {
    const previousStatus = item.status;
    void onUpdateItem(item, { status: nextStatus }).then((ok) => {
      if (ok) {
        setLastUndo({ item, previousStatus, nextStatus });
      }
    });
  };

  const handleSaveDraft = (item: InboxTriageItem, suggestedReply: string | null) => {
    void onUpdateItem(item, { suggestedReply });
  };

  const handleUndo = () => {
    if (!lastUndo) return;
    const { item, previousStatus } = lastUndo;
    setLastUndo(null);
    void onUpdateItem(item, { status: previousStatus });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      event.defaultPrevented ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      event.repeat ||
      event.nativeEvent.isComposing
    ) {
      return;
    }
    if (
      event.target instanceof HTMLElement &&
      (event.target.isContentEditable || event.target.matches("input, textarea, select"))
    ) {
      return;
    }
    if (event.key === "Escape" && !detailClosed) {
      event.preventDefault();
      setDetailClosed(true);
      return;
    }
    if (visible.length === 0) return;
    const currentIndex = selectedItem ? visible.findIndex((item) => item.id === selectedItem.id) : 0;
    if (event.key === "j" || event.key === "ArrowDown") {
      event.preventDefault();
      const next = visible[Math.min(visible.length - 1, currentIndex + 1)];
      if (next) {
        setDetailClosed(false);
        setSelectedId(next.id);
      }
    } else if (event.key === "k" || event.key === "ArrowUp") {
      event.preventDefault();
      const prev = visible[Math.max(0, currentIndex - 1)];
      if (prev) {
        setDetailClosed(false);
        setSelectedId(prev.id);
      }
    } else if (event.key === "e" && selectedItem && busyKey === null && selectedItem.status !== "seen") {
      event.preventDefault();
      handleStatusChange(selectedItem, "seen");
    } else if (event.key === "w" && selectedItem && busyKey === null && selectedItem.status !== "waiting_on_them") {
      event.preventDefault();
      handleStatusChange(selectedItem, "waiting_on_them");
    }
  };

  return (
    <div
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      className="flex min-h-0 min-w-0 flex-1 flex-col outline-none lg:h-full"
    >
      {lastUndo ? (
        <div
          role="status"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-secondary/70 px-4 py-2 text-xs"
        >
          <span className="truncate text-foreground">
            Marked <strong className="font-medium">{lastUndo.item.subject}</strong> as{" "}
            {STATUS_LABELS[lastUndo.nextStatus]}.
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={busyKey !== null}
              onClick={handleUndo}
              className="rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-45"
            >
              Undo
            </button>
            <button
              type="button"
              aria-label="Dismiss undo notice"
              onClick={() => setLastUndo(null)}
              className="text-muted-foreground hover:text-foreground"
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:flex-row">
        <TriageListPane
          projectId={projectId}
          simulated={simulated}
          scope={scope}
          loading={loading}
          busyKey={busyKey}
          tabs={tabs}
          activeTab={activeTab}
          query={query}
          platformFilter={platformFilter}
          totalCount={items.length}
          visible={visible}
          selectedId={selectedItem?.id ?? null}
          fullWidth={detailClosed}
          onChangeScope={onChangeScope}
          onRefresh={onRefresh}
          onSelectTab={(tab) => {
            setActiveTab(tab);
            setSelectedId(null);
            setDetailClosed(false);
          }}
          onQueryChange={setQuery}
          onPlatformChange={(next) => {
            setPlatformFilter(next);
            setSelectedId(null);
            setDetailClosed(false);
          }}
          onSelectItem={(id) => {
            setSelectedId(id);
            setDetailClosed(false);
          }}
          onSeedDemo={onSeedDemo}
        />

        {detailClosed ? null : selectedItem ? (
          <TriageReadingPane
            key={selectedItem.id}
            item={selectedItem}
            simulated={simulated}
            busyKey={busyKey}
            onUpdateStatus={handleStatusChange}
            onSaveDraft={handleSaveDraft}
            onClose={() => setDetailClosed(true)}
          />
        ) : (
          <section
            aria-label="Triage thread detail"
            className="flex flex-1 items-center justify-center bg-background p-8 text-xs text-muted-foreground"
          >
            Select a thread to inspect updates, edit a reply draft, or update triage state.
          </section>
        )}
      </div>
    </div>
  );
}
