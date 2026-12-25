// spec/app/index.md, "Story: Approve messages and answer replies"
import { inboxList, otherSide, replyWaits, threadList } from "../../gen/app.ts";
import type { InboxTab } from "./route.ts";
import type { AccountType, Activity, Comment, CopiedInbox, CopiedThread, Draft, Message, PipelineView, ThreadStatus } from "./view.ts";

type Waiting = Pick<PipelineView, "messages" | "followups" | "inbox">;
interface Base {
  readonly id: string; readonly project: string; readonly title: string; readonly line: string; readonly channel: string; readonly at: number;
  readonly note?: string;
}
export interface ReplyItem extends Base { readonly kind: "reply"; readonly message: Message }
export interface CommentItem extends Base { readonly kind: "comment"; readonly comment: Comment }
export interface DraftItem extends Base { readonly kind: "draft"; readonly draft: Draft }
export interface ReceiptItem extends Base { readonly kind: "receipt" }
export interface ThreadItem extends Base { readonly kind: "thread"; readonly thread: CopiedThread; readonly place: string; readonly stopped: boolean }
export interface ActivityItem extends Base { readonly kind: "activity"; readonly activity: Activity; readonly thread: string }
export type InboxItem = ReplyItem | CommentItem | DraftItem | ReceiptItem | ThreadItem | ActivityItem;

export const threadWords = {
  stopped: "This person is on the stop list. Nobody writes to them again. Undo moves the thread back, but the stop stays.",
  stays: "The thread moved back. The stop stays, so nobody writes to this person again.",
  back: "The thread moved back.",
} as const;
export const statusWords: Record<ThreadStatus, string> = {
  needs_reply: "Needs reply", open: "Open", waiting_on_them: "Waiting on them", hot_update: "Hot", seen: "Seen", resolved: "Done", closed_stop: "Marked STOP",
};
export const channelWords: Partial<Record<string, string>> = {
  email: "Email", x: "X", discord: "Discord", telegram: "Telegram", imessage: "iMessage", linkedin: "LinkedIn", reddit: "Reddit", github: "GitHub",
};
export const channelName = (channel: string) => channelWords[channel] ?? channel;
export const accountWords: Record<AccountType, string> = {
  personal_gmail: "Personal Gmail", proton_mail: "Proton Mail", google_workspace: "Google Workspace", domain_email: "Domain email", social: "Social",
};
export const activityWords: Record<Activity["status"], string> = {
  sent: "Sent", received: "Received", published: "Published", replied: "Replied", needs_reply: "Needs reply", draft: "Draft",
};
export const reach = ({ metrics }: Activity) => Object.entries(metrics ?? {}).map(([name, value]) => value.toLocaleString("en-GB") + " " + name).join(" · ");

// spec/app/index.md, "A next step takes a reply off the list"
export function waitingReplies({ messages, followups, inbox }: Waiting): Message[] {
  const steps = new Map(followups.map(row => [row.contactId, row.at ?? 0]));
  const newest = new Map<string, Message>();
  for (const { actionId, accountId = null, contactId = null, channel = null, type, at, next } of inbox.threads) {
    newest.set(actionId, { id: actionId, actionId, accountId, contactId, channel, type, at, next, text: "", answered: false });
  }
  for (const message of messages) {
    if (message.answered) continue;
    const known = newest.get(message.actionId ?? message.id);
    if (!known || message.at >= known.at) newest.set(message.actionId ?? message.id, message);
  }
  return [...newest.values()].filter(row => replyWaits(row.answered, row.at, steps.get(row.contactId ?? "") ?? 0))
    .sort((a, b) => b.at - a.at);
}

// spec/app/index.md, "Copied threads wait beside replies"
export function threadItems({ productId: project, people, followups }: PipelineView, threads: readonly CopiedThread[]): ThreadItem[] {
  const closed = new Set(people.filter(row => row.stage === "Do not contact").map(row => row.contactId));
  const steps = new Map(followups.map(row => [row.contactId, row.at ?? 0]));
  return threads.map(thread => {
    const { id, contactId, status, priority, lastMessageAt: at, suppressed, stopFenceHint } = thread;
    const stopped = suppressed || contactId !== null && closed.has(contactId);
    const toConfirm = !stopped && stopFenceHint !== null;
    const planned = contactId !== null && !replyWaits(false, at, steps.get(contactId) ?? 0);
    const badge = [priority === "urgent" ? "Urgent" : priority === "high" ? "High" : "", stopped ? "Stopped" : status === "needs_reply" ? "" : statusWords[status]];
    return {
      kind: "thread", id, project, thread, stopped, title: thread.senderName, channel: channelName(thread.platform), at, place: threadList(status, stopped, toConfirm, planned),
      line: toConfirm ? "Marked STOP. Confirm it, or say it is not a stop." : thread.subject, note: badge.filter(Boolean).join(" · "),
    };
  });
}

export const movedKey = ({ channel, externalKey }: Activity) => ("activity:" + channel + ":" + externalKey).slice(0, 320);

// spec/app/index.md, "Activity shows copied mail and posts"
export function activityItems(project: string, { activity, threads }: CopiedInbox): ActivityItem[] {
  const known = new Map(threads.map(row => [row.platform + " " + row.threadKey.toLowerCase(), row.id]));
  return activity.map(row => ({
    kind: "activity", id: row.id, project, activity: row, title: otherSide(row.direction, row.fromAddr, row.toAddr ?? ""), channel: channelName(row.channel), at: row.occurredAt,
    line: row.subject ?? firstLine(row.bodyPreview), thread: [movedKey(row), row.externalKey].flatMap(key => known.get(row.channel + " " + key.toLowerCase()) ?? []).at(0) ?? "",
    note: [activityWords[row.status], accountWords[row.accountType], reach(row)].filter(Boolean).join(" · "),
  }));
}

export interface Filters { readonly show: string; readonly channel: string; readonly query: string; readonly direction: string; readonly account: string }
export const allFilters: Filters = { show: "reply", channel: "", query: "", direction: "", account: "" };

const shows = (item: InboxItem, show: string) => show === "all" || (item.kind !== "thread" ? show === "reply" : item.place === show ||
  (show === "closed_stop" ? item.stopped || item.thread.status === show : item.place === "reply" && item.thread.status === show));
const moves = ({ activity: { direction, status } }: ActivityItem, wanted: string) => !wanted || wanted === "needs_reply" && status === "needs_reply" ||
  (wanted === "received" ? direction === "inbound" : wanted === "sent" && direction !== "inbound");
const wordsOf = (item: InboxItem) => [item.title, item.line, item.channel, ...item.kind === "thread" ? [item.thread.senderHandle, item.thread.subject, item.thread.snippet, item.thread.notes ?? ""]
  : item.kind === "activity" ? [item.activity.fromAddr, item.activity.toAddr ?? "", item.activity.accountLabel, item.activity.bodyPreview]
    : item.kind === "reply" ? [item.message.text] : item.kind === "comment" ? [item.comment.redactedSnippet] : []].join(" ").toLowerCase();

export function filtered(tab: InboxTab, items: readonly InboxItem[], { show, channel, query, direction, account }: Filters) {
  if (tab !== "reply" && tab !== "activity") return items;
  const words = query.trim().toLowerCase();
  return items.filter(item => (!channel || item.channel === channel) && (!words || wordsOf(item).includes(words)) &&
    (item.kind === "activity" ? moves(item, direction) && (!account || item.activity.accountType === account) : shows(item, show)));
}

const front = (item: InboxItem) => item.kind === "thread" && item.place === "reply" && item.thread.status === "closed_stop" ? 0 : item.kind === "comment" ? 2 : 1;
export const inOrder = (tab: InboxTab, items: readonly InboxItem[]) =>
  tab === "reply" || tab === "activity" ? items.toSorted((a, b) => front(a) - front(b) || b.at - a.at) : items;

const openComment = new Set(["pending_approval"]);
const firstLine = (text: string) => text.split("\n").find(line => line.trim())?.trim() ?? "";
const place = ({ draft }: DraftItem) => draft.reason.startsWith("Check whether") ? 0 : draft.state === "held" ? 2 : 1;

export function inboxItems(tab: InboxTab, view: PipelineView, comments: readonly Comment[], copied: CopiedInbox = { threads: [], activity: [], copies: [], stale: [] }): InboxItem[] {
  const project = view.productId;
  const people = new Map(view.people.map(row => [row.contactId, row]));
  const who = (contactId: string | null, other: string) => contactId ? people.get(contactId)?.name ?? contactId : other;
  if (tab === "activity") return activityItems(project, copied);
  if (tab === "reply") {
    return [
      ...threadItems(view, copied.threads),
      ...waitingReplies(view).filter(message => message.actionId !== null).map((message): InboxItem => ({
        kind: "reply", id: message.id, project, message, title: who(message.contactId, "Unknown sender"), channel: channelName(message.channel ?? "email"),
        line: firstLine(message.text) || message.next, at: message.at,
      })),
      ...comments.filter(row => openComment.has(row.status)).map((comment): InboxItem => ({
        kind: "comment", id: comment.id, project, comment, title: who(comment.contactId, "Public comment"), channel: channelName(comment.platform),
        line: firstLine(comment.redactedSnippet), at: comment.observedAt,
      })),
    ];
  }
  const drafts = view.drafts.filter(row => inboxList(row.state) === tab).map((draft): DraftItem => ({
    kind: "draft", id: draft.actionId, project, draft, title: who(draft.contactId, draft.campaign || "Post"), channel: channelName(draft.channel),
    line: draft.state === "held" ? draft.reason : draft.subject ?? firstLine(draft.body), at: draft.createdAt,
  })).sort((a, b) => place(a) - place(b));
  const listed = new Set(view.drafts.map(row => row.actionId));
  const receipts = tab === "click" ? view.inbox.receipts.filter(row => !listed.has(row.actionId)) : [];
  return [
    ...receipts.map((row): InboxItem => ({
      kind: "receipt", id: row.actionId, project, title: row.accountId, channel: channelName(row.channel), at: view.asOf,
      line: "Check whether this went out, then report what happened.",
    })),
    ...drafts,
  ];
}
