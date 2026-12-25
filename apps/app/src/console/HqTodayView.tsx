// spec/app/index.md, "Story: Browse the workspace"
import { isActivityInTriage } from "./board-helpers.ts";
import { CopyLinkButton } from "./CopyLinkButton.tsx";
import {
  type CrmSummaryResponse,
  type GojiberryApprovalItem,
  type GojiberrySnapshot,
  type InboxTriageItem,
  type LiveActivityItem,
} from "./gojiberry-types.ts";
import {
  type DealCardItem,
  type NavSelection,
  type UnifiedInboxMessage,
  buildDealCards,
  computeTodayFunnel,
  describeCrmCut,
  formatChannelName,
  formatProjectLabel,
  formatTodayHeadline,
  normalizeChannelKey,
} from "./hq-helpers.ts";

export interface HqTodayViewProps {
  projectId: string;
  projectName: string;
  simulated: boolean;
  snapshot: GojiberrySnapshot;
  crmSummary: CrmSummaryResponse | null;
  crmLoading: boolean;
  messages: readonly UnifiedInboxMessage[];
  triageItems: readonly InboxTriageItem[];
  liveActivity: readonly LiveActivityItem[];
  totals: { sent: number; delivered: number; replies: number };
  portfolioPipeline?: { open: number; achieved: number } | null;
  busyKey: string | null;
  onApproveItem: (item: GojiberryApprovalItem) => void;
  onSkipItem: (item: GojiberryApprovalItem) => void;
  onNavigate: (destination: NavSelection) => void;
  onOpenDeals: () => void;
  onRefresh: () => void;
}

interface HotReplyCard {
  id: string;
  sender: string;
  channel: string;
  subject: string;
  snippet: string;
  badge: string;
  tone: "danger" | "warn";
  destination: NavSelection;
}

interface FollowUpCard {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  nextOn: string | null;
  tone: "ok" | "warn" | "neutral";
}

const PRIORITY_RANK: Readonly<Record<InboxTriageItem["priority"], number>> = {
  urgent: 0,
  high: 1,
  normal: 2,
  low: 3,
};

function senderKey(raw: string): string {
  return (/<([^<>]+)>\s*$/u.exec(raw)?.[1] ?? raw).trim().replace(/^@/u, "").toLowerCase();
}

function activitySubject(item: LiveActivityItem): string {
  return item.subject?.trim() || item.bodyPreview.slice(0, 80);
}

function subjectKey(raw: string): string {
  return raw.replace(/^(?:\s*(?:re|fwd?|aw|wg|sv|antw)\s*(?:\[\d+\])?\s*:)+/iu, "").replace(/\s+/gu, " ").trim().toLowerCase();
}

function isHandledInTriage(item: LiveActivityItem, triageItems: readonly InboxTriageItem[]): boolean {
  const sender = senderKey(item.fromAddr);
  const subject = subjectKey(activitySubject(item));
  return triageItems.some((row) => {
    const sameSender = Boolean(sender) && senderKey(row.senderHandle) === sender &&
      (row.platform === item.channel || [row.platform, item.channel].every((channel) => normalizeChannelKey(channel) === "email"));
    if (sameSender && row.status === "closed_stop") return true;
    const sameThread = isActivityInTriage(item, new Set([row.threadKey.trim().toLowerCase()])) ||
      (sameSender && Boolean(subject) && subjectKey(row.subject) === subject);
    return sameThread &&
      (row.status === "needs_reply" || row.status === "hot_update" || row.status === "closed_stop" ||
        row.lastMessageAt >= item.occurredAt);
  });
}

function buildHotReplyCards(
  triageItems: readonly InboxTriageItem[],
  liveActivity: readonly LiveActivityItem[],
): HotReplyCard[] {
  const hotTriage = triageItems
    .filter((item) => item.status === "needs_reply" || item.status === "hot_update")
    .sort(
      (a, b) =>
        PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
        b.lastMessageAt - a.lastMessageAt ||
        a.id.localeCompare(b.id),
    );

  const cards: HotReplyCard[] = hotTriage.map((item) => ({
    id: `triage:${item.id}`,
    sender: item.senderName,
    channel: formatChannelName(item.platform),
    subject: item.subject,
    snippet: item.snippet,
    badge: item.status === "needs_reply" ? "Needs Reply" : "Hot Update",
    tone: item.priority === "urgent" ? "danger" : "warn",
    destination: { kind: "workspace", section: "triage" },
  }));

  const liveNeedsReply = liveActivity
    .filter((item) => item.status === "needs_reply" && !isHandledInTriage(item, triageItems))
    .sort((a, b) => b.occurredAt - a.occurredAt || a.id.localeCompare(b.id));

  for (const item of liveNeedsReply) {
    const subject = activitySubject(item);
    cards.push({
      id: `activity:${item.id}`,
      sender: item.fromAddr || item.accountLabel,
      channel: formatChannelName(item.channel),
      subject,
      snippet: item.bodyPreview,
      badge: "Needs Reply",
      tone: "warn",
      destination: { kind: "workspace", section: "triage" },
    });
  }

  return cards;
}

function buildFollowUpCards(
  crmSummary: CrmSummaryResponse | null,
  deals: readonly DealCardItem[],
): FollowUpCard[] {
  const cards: FollowUpCard[] = [];
  const openDeals = deals.filter((deal) => deal.stageGroup !== "won_lost" && !deal.suppressed);
  const shown = new Set(openDeals.flatMap((deal) =>
    [`deal:${deal.id}`, ...(deal.contactId ? [`contact:${deal.contactId}:${deal.nextOn}`] : [])]));

  for (const deal of openDeals) {
    cards.push({
      id: `deal:${deal.id}`,
      title: deal.contactName,
      subtitle: [deal.company, deal.campaign ?? deal.id].filter(Boolean).join(" · "),
      badge: deal.stageLabel,
      nextOn: deal.nextOn,
      tone: deal.stageTone === "danger" ? "warn" : deal.stageTone,
    });
  }

  if (crmSummary) {
    for (const contact of crmSummary.contacts.items) {
      if (!contact.nextOn || contact.suppressed) continue;
      const key = `contact:${contact.id}:${contact.nextOn}`;
      if (shown.has(key)) continue;
      shown.add(key);
      cards.push({
        id: `contact:${contact.id}`,
        title: contact.name,
        subtitle: `${contact.company} · ${contact.role}`,
        badge: "Follow-Up Due",
        nextOn: contact.nextOn,
        tone: "warn",
      });
    }

    for (const [index, item] of crmSummary.agenda.items.entries()) {
      if (!item.nextOn || shown.has(`deal:${item.opportunityId}`) || shown.has(`contact:${item.contactId}:${item.nextOn}`)) continue;
      cards.push({
        id: `agenda:${index}`,
        title: item.summary,
        subtitle: item.reason,
        badge: item.group,
        nextOn: item.nextOn,
        tone: item.blocked ? "warn" : "neutral",
      });
    }
  }

  return cards.sort((a, b) => {
    if (a.nextOn && b.nextOn) return a.nextOn.localeCompare(b.nextOn);
    if (a.nextOn) return -1;
    if (b.nextOn) return 1;
    return a.id.localeCompare(b.id);
  });
}

function StatusDot({ tone }: { tone: "ok" | "warn" | "danger" | "neutral" }) {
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

function NeedsYourOkSection({
  pendingDrafts,
  busyKey,
  onApproveItem,
  onSkipItem,
  onOpenInbox,
}: {
  pendingDrafts: ReadonlyArray<UnifiedInboxMessage & { approvalItem: GojiberryApprovalItem }>;
  busyKey: string | null;
  onApproveItem: (item: GojiberryApprovalItem) => void;
  onSkipItem: (item: GojiberryApprovalItem) => void;
  onOpenInbox: () => void;
}) {
  return (
    <section aria-label="Needs Your OK" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Needs Your OK{" "}
          <span className="ml-1 font-mono tabular-nums text-foreground">{pendingDrafts.length}</span>
        </h2>
        <button
          type="button"
          onClick={onOpenInbox}
          className="text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          Open All Inbox →
        </button>
      </div>

      {pendingDrafts.length === 0 ? (
        <div className="rounded-lg border border-border bg-card px-4 py-6 text-center text-xs text-muted-foreground">
          No drafts waiting for your OK right now.
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {pendingDrafts.map((msg) => {
            const approving = busyKey === `gojiberry-approve:${msg.approvalItem.id}`;
            const skipping = busyKey === `gojiberry-skip:${msg.approvalItem.id}`;
            return (
              <article
                key={msg.id}
                className="flex flex-col justify-between gap-3 rounded-lg border border-border bg-card p-4"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-foreground">{msg.recipient}</span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                        {msg.channelLabel}
                      </span>
                      {msg.needsIrReview ? (
                        <span className="rounded-full border border-warn/30 bg-warn-wash px-2 py-0.5 text-[11px] font-medium text-warn">
                          IR review
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <h3 className="break-words text-sm font-medium text-foreground">{msg.subject}</h3>
                  <p className="line-clamp-3 break-words text-xs leading-relaxed text-muted-foreground">
                    {msg.preview}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => onApproveItem(msg.approvalItem)}
                      className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45"
                    >
                      {approving ? "Saving..." : "Approve"}
                    </button>
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => onSkipItem(msg.approvalItem)}
                      className="rounded-md border border-border bg-background px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-45"
                    >
                      {skipping ? "Skipping..." : "Skip"}
                    </button>
                    <CopyLinkButton
                      value={msg.body}
                      label="Copy"
                      className="rounded-md border border-border bg-background px-3 py-1 text-xs font-medium text-foreground transition-colors hover:bg-secondary"
                    />
                  </div>
                  {msg.copyVariant ? (
                    <span className="font-mono text-[11px] text-muted-foreground">{msg.copyVariant}</span>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

function TodayJumpSections({
  hotReplies,
  followUps,
  crmSummary,
  crmLoading,
  onNavigate,
  onOpenDeals,
}: {
  hotReplies: readonly HotReplyCard[];
  followUps: readonly FollowUpCard[];
  crmSummary: CrmSummaryResponse | null;
  crmLoading: boolean;
  onNavigate: (destination: NavSelection) => void;
  onOpenDeals: () => void;
}) {
  const cut = describeCrmCut(crmSummary);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section aria-label="Hot Replies" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Hot Replies{" "}
            <span className="ml-1 font-mono tabular-nums text-foreground">{hotReplies.length}</span>
          </h2>
          <button
            type="button"
            onClick={() => onNavigate({ kind: "workspace", section: "triage" })}
            className="text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            Open Replies &amp; Triage →
          </button>
        </div>

        {hotReplies.length === 0 ? (
          <div className="rounded-lg border border-border bg-card px-4 py-6 text-center text-xs text-muted-foreground">
            No hot replies waiting in triage.
          </div>
        ) : (
          <div className="space-y-2.5">
            {hotReplies.slice(0, 6).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.destination)}
                className="block w-full rounded-lg border border-border bg-card p-3.5 text-left transition-colors hover:border-input hover:bg-secondary/40"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <StatusDot tone={item.tone} />
                    <span className="truncate text-xs font-semibold text-foreground">{item.sender}</span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">· {item.channel}</span>
                  </span>
                  <span className="shrink-0 rounded-full border border-warn/30 bg-warn-wash px-2 py-0.5 text-[11px] font-medium text-warn">
                    {item.badge}
                  </span>
                </div>
                <div className="mt-1 truncate text-xs font-medium text-foreground">{item.subject}</div>
                <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{item.snippet}</p>
              </button>
            ))}
          </div>
        )}
      </section>

      <section aria-label="Follow-Ups Due & Open Deals" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Follow-Ups Due &amp; Open Deals{" "}
            <span className="ml-1 font-mono tabular-nums text-foreground">{followUps.length}</span>
          </h2>
          <button
            type="button"
            onClick={onOpenDeals}
            className="text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            Open People &amp; Deals →
          </button>
        </div>

        {cut ? <p role="note" className="text-xs text-warn">{cut}</p> : null}

        {followUps.length === 0 ? (
          <div className="rounded-lg border border-border bg-card px-4 py-6 text-center text-xs text-muted-foreground">
            {crmLoading
              ? "Loading open deals and follow-up dates..."
              : crmSummary
                ? "No open deals or follow-ups scheduled yet."
                : "Deals and follow-up dates have not loaded. Select Refresh to load them."}
          </div>
        ) : (
          <div className="space-y-2.5">
            {followUps.slice(0, 6).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={onOpenDeals}
                className="block w-full rounded-lg border border-border bg-card p-3.5 text-left transition-colors hover:border-input hover:bg-secondary/40"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <StatusDot tone={item.tone} />
                    <span className="truncate text-xs font-semibold text-foreground">{item.title}</span>
                  </span>
                  <span className="shrink-0 rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                    {item.badge}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="truncate">{item.subtitle || "Canonical CRM"}</span>
                  {item.nextOn ? (
                    <span className="shrink-0 font-mono tabular-nums text-foreground">Due {item.nextOn}</span>
                  ) : null}
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export function HqTodayView({
  projectId,
  projectName,
  simulated,
  snapshot,
  crmSummary,
  crmLoading,
  messages,
  triageItems,
  liveActivity,
  totals,
  portfolioPipeline = null,
  busyKey,
  onApproveItem,
  onSkipItem,
  onNavigate,
  onOpenDeals,
  onRefresh,
}: HqTodayViewProps) {
  const displayName = !simulated && projectName.trim() ? projectName : formatProjectLabel(projectId, simulated);
  const pendingDrafts = messages.filter(
    (msg): msg is UnifiedInboxMessage & { approvalItem: GojiberryApprovalItem } =>
      msg.approvalItem?.status === "pending",
  );
  const hotReplies = buildHotReplyCards(triageItems, liveActivity);
  const deals = buildDealCards(crmSummary, snapshot);
  const followUps = buildFollowUpCards(crmSummary, deals);
  const funnel = computeTodayFunnel({
    snapshot,
    crmSummary,
    messages,
    triageItems,
    liveActivity,
    totals,
    portfolioPipeline,
    simulated,
  });
  const headline = formatTodayHeadline({
    draftsPending: funnel.draftsPending,
    hotReplies: hotReplies.length,
    openDeals: funnel.openDeals,
    signals: funnel.signals,
  });

  const funnelSteps: ReadonlyArray<{ label: string; value: number; onClick?: () => void }> = [
    { label: "Signals", value: funnel.signals, onClick: () => onNavigate({ kind: "workspace", section: "people" }) },
    { label: "Contacts", value: funnel.contacts, onClick: () => onNavigate({ kind: "workspace", section: "people" }) },
    { label: "Drafts Pending", value: funnel.draftsPending, onClick: () => onNavigate({ kind: "channel", channel: "all" }) },
    { label: "Sent", value: funnel.sent, onClick: () => onNavigate({ kind: "channel", channel: "all" }) },
    { label: "Replied", value: funnel.replied, onClick: () => onNavigate({ kind: "workspace", section: "triage" }) },
    { label: "Open Deals", value: funnel.openDeals, onClick: onOpenDeals },
    { label: "Won", value: funnel.won, onClick: onOpenDeals },
  ];

  return (
    <section
      data-story='spec/app/index.md, "Story: Browse the workspace"'
      data-quint="open"
      aria-label="Today overview"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background lg:h-full"
    >
      <header className="flex h-12 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border px-5">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="font-medium text-foreground">Today</h1>
          <span className="truncate text-xs text-muted-foreground">{displayName}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5 text-xs text-muted-foreground">
            <StatusDot tone="ok" />
            <span>0 auto-sends</span>
          </span>
          <button
            type="button"
            disabled={crmLoading || busyKey !== null}
            onClick={onRefresh}
            className="rounded-md border border-border bg-card px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-45"
          >
            {crmLoading ? "Syncing..." : "Refresh"}
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl space-y-6 px-5 py-6">
          <div className="space-y-4">
            <p className="text-base font-medium tracking-tight text-foreground">{headline}</p>

            <div
              role="region"
              aria-label="Sales funnel numbers"
              className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7"
            >
              {funnelSteps.map((step, index) => (
                <button
                  key={step.label}
                  type="button"
                  onClick={step.onClick}
                  className="group flex flex-col justify-between rounded-lg border border-border bg-card px-3 py-2.5 text-left transition-colors hover:border-input hover:bg-secondary/40"
                >
                  <span className="flex items-center justify-between gap-1 text-[11px] text-muted-foreground">
                    <span className="truncate">{step.label}</span>
                    {index < funnelSteps.length - 1 ? (
                      <span aria-hidden="true" className="hidden text-muted-foreground/50 lg:inline">
                        →
                      </span>
                    ) : null}
                  </span>
                  <span className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
                    {step.value.toLocaleString("en-US")}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <NeedsYourOkSection
            pendingDrafts={pendingDrafts}
            busyKey={busyKey}
            onApproveItem={onApproveItem}
            onSkipItem={onSkipItem}
            onOpenInbox={() => onNavigate({ kind: "channel", channel: "all" })}
          />

          <TodayJumpSections
            hotReplies={hotReplies}
            followUps={followUps}
            crmSummary={crmSummary}
            crmLoading={crmLoading}
            onNavigate={onNavigate}
            onOpenDeals={onOpenDeals}
          />
        </div>
      </div>
    </section>
  );
}
