// spec/app/index.md, "Story: Approve messages and answer replies"
import { answersOwed, inboxList, needsPerson, nextItem, replyOverdue, replyWaits } from "../../gen/app.ts";
import { readPost } from "./post.ts";
import { type InboxTab, inboxTabs, type Route, toInbox, toProject } from "./route.ts";
import type { Comment, Draft, Message, PipelineView, ProjectRow, SignedOut } from "./view.ts";

export const onHold = "This project is paused or everything is stopped";

export const answerNext = "Answer their reply";
export const wrongPerson = "Wrong person";

type Waiting = Pick<PipelineView, "asOf" | "drafts" | "messages" | "followups" | "inbox" | "people">;
type InboxRoute = Extract<Route, { screen: "inbox" }>;
export type InboxList = Exclude<InboxTab, "todo">;
export interface WaitingReply extends Message { readonly overdue: boolean }
interface Base {
  readonly id: string; readonly project: string; readonly list: InboxList; readonly title: string; readonly line: string;
  readonly channel: string; readonly at: number; readonly tone?: "bad" | "warn";
}
export interface ReplyItem extends Base { readonly kind: "reply"; readonly message: WaitingReply }
export interface CommentItem extends Base { readonly kind: "comment"; readonly comment: Comment }
export interface DraftItem extends Base { readonly kind: "draft"; readonly draft: Draft }
export interface ReceiptItem extends Base { readonly kind: "receipt" }
export type InboxItem = ReplyItem | CommentItem | DraftItem | ReceiptItem;

const calendar = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" });
export const localDate = (at: number) => calendar.format(at);
export const dayNumber = (date: string) => Math.floor(Date.parse(date) / 86_400_000);

// spec/app/index.md, "A next step takes a reply off the list"
export function waitingReplies({ asOf, drafts, messages, followups, inbox, people }: Waiting): WaitingReply[] {
  const today = dayNumber(localDate(asOf));
  const steps = new Map(followups.map(row => [row.contactId, { at: row.at ?? 0, open: row.status === "open", day: dayNumber(row.due) }]));
  const step = ({ contactId }: Message) => steps.get(contactId ?? "") ?? { at: 0, open: false, day: 0 };
  const newest = new Map<string, Message>();
  for (const { actionId, accountId = null, contactId = null, channel = null, type, at, next } of inbox.threads) {
    const address = drafts.find(row => row.actionId === actionId)?.to ?? null;
    newest.set(actionId, { id: actionId, actionId, accountId, contactId, channel, type, at, next, address, text: "", answered: false });
  }
  for (const message of messages) {
    if (message.answered) continue;
    const known = newest.get(message.actionId ?? message.id);
    if (!known || message.at >= known.at) newest.set(message.actionId ?? message.id, message);
  }
  const stops = messages.filter(row => row.answered && unsavedStop(row) &&
    people.some(one => one.contactId === row.contactId && one.stage !== "Do not contact")).map(row => ({ ...row, overdue: false }));
  return [...stops, ...[...newest.values()].flatMap(row => {
    const { at, open, day } = step(row);
    return replyWaits(row.answered, row.at, at, open, day, today) ? [{ ...row, overdue: at >= row.at && replyOverdue(open, day, today) }] : [];
  })].sort((a, b) => a.at - b.at);
}

const unsavedStop = ({ type, actionId }: Message) => type === "stop" && !actionId;

// spec/app/index.md, "A project asks for a person while anything waits"
export function unsavedStops(view: PipelineView) {
  const { stopsToConfirm } = view.inbox.triage;
  const stopsHere = Math.min(stopsToConfirm, waitingReplies(view).filter(unsavedStop).length);
  return { stopsHere, stopsElsewhere: stopsToConfirm - stopsHere };
}
type Work = Pick<ProjectRow, "toCheck" | "toReply" | "toApprove" | "toClick" | "stopsElsewhere">;
export const workOf = ({ toCheck, toReply, toApprove, toClick, stopsElsewhere }: Work) => [toCheck, answersOwed(toReply, stopsElsewhere), toApprove, toClick] as const;
export const asksForPerson = (row: Work) => needsPerson(...workOf(row));

export const waitingComment = ({ status }: { readonly status: string }) => status === "pending_approval";

const greeting = /^(?:hi|hello|hey|dear|good (?:morning|afternoon|evening))\b[^.?]{0,40}$/iu;
const realLines = (text: string) => text.split("\n").map(line => line.trim()).filter(Boolean);
export function firstLine(text: string) {
  const lines = realLines(text);
  return lines.find(line => !greeting.test(line)) ?? lines[0] ?? "";
}

const sentence = /^.*?[.](?=\s)/u;
export const firstSentence = (text: string) => (sentence.exec(text)?.[0] ?? text).replace(/[.]$/u, "");

const order = (list: InboxList) => inboxTabs.findIndex(([id]) => id === list);
const holdLast = ({ tone }: InboxItem) => tone === "warn" ? 1 : 0;

export const ownReason = ({ state, reason }: Draft, { hold }: PipelineView) => state === "held" && reason !== hold && reason !== onHold;

// spec/app/index.md, "Each message sits in one list"
export function inboxItems(tab: InboxTab, view: PipelineView, comments: readonly Comment[]): InboxItem[] {
  const project = view.productId;
  const people = new Map(view.people.map(row => [row.contactId, row]));
  const who = (contactId: string | null, other: string) => people.get(contactId ?? "")?.name ?? other;
  const drafts = view.drafts.map((draft): DraftItem => {
    const [first = "", second = ""] = draft.contactId ? [] : realLines(readPost(draft.body).post);
    const held = ownReason(draft, view);
    return {
      kind: "draft", id: draft.actionId, project, draft, list: listOf(draft), channel: draft.channel, at: draft.sentAt ?? draft.createdAt,
      title: draft.contactId ? who(draft.contactId, draft.to ?? "Unknown person") : first || draft.campaign || "Post",
      line: draft.unsure ? "May have been sent" : held ? firstSentence(draft.reason) : draft.contactId ? draft.subject ?? firstLine(draft.body) : second,
      ...(draft.unsure ? { tone: "bad" as const } : held ? { tone: "warn" as const } : {}),
    };
  });
  const listed = new Set(view.drafts.map(row => row.actionId));
  const items: InboxItem[] = [
    ...view.inbox.receipts.filter(row => !listed.has(row.actionId)).map((row): InboxItem => ({
      kind: "receipt", list: "check", id: row.actionId, project, channel: row.channel, at: view.asOf, line: "May have been sent", tone: "bad",
      title: "Message from " + (view.drafts.find(draft => draft.accountId === row.accountId && draft.from)?.from ?? row.accountId),
    })),
    ...waitingReplies(view).map((message): InboxItem => ({
      kind: "reply", list: "reply", id: message.id, project, message, title: who(message.contactId, message.address ?? "Unknown sender"),
      channel: message.channel ?? "email", at: message.at,
      ...(message.type === "stop" ? { line: "Asked to stop", tone: "bad" as const } : { line: firstLine(message.text) || "Read it in the mailbox" }),
    })),
    ...comments.filter(waitingComment).map((comment): InboxItem => ({
      kind: "comment", list: "reply", id: comment.id, project, comment, title: who(comment.contactId, "Public comment"), channel: comment.platform,
      line: firstLine(comment.redactedSnippet) || "Read it in the thread", at: comment.observedAt,
    })),
    ...drafts.sort((a, b) => holdLast(a) - holdLast(b)),
  ];
  return sortGroups(items.filter(item => tab === "todo" ? item.list !== "sent" : item.list === tab));
}

const lists = new Map<string, InboxList>(inboxTabs.map(([id]) => [id, id]));
const listOf = (draft: Draft): InboxList => lists.get(inboxList(draft.state, draft.approved, draft.unsure)) ?? "approve";
export const sortGroups = (items: readonly InboxItem[]) =>
  items.toSorted((a, b) => order(a.list) - order(b.list) || (a.list === "reply" ? a.at - b.at : 0));

export const inboxGroups = (items: readonly InboxItem[]) =>
  inboxTabs.map(([list, label]) => ({ list, label, items: items.filter(item => item.list === list) })).filter(group => group.items.length > 0);

const itemKey = (item: InboxItem, project: string) => project ? item.id : item.project + ":" + item.id;
export const toItem = (item: InboxItem, project = item.project) => toInbox(project, item.list, itemKey(item, project));

export function openItem(items: readonly InboxItem[], route: InboxRoute): InboxItem | undefined {
  if (route.item) return items.find(item => itemKey(item, route.project) === route.item);
  return items.find(item => item.list === route.tab) ?? items[0];
}

// spec/app/index.md, "The next message takes the place of a handled one"
export function nextAfter(items: readonly InboxItem[], item: InboxItem): InboxItem | undefined {
  const rest = items.filter(other => other.id !== item.id || other.project !== item.project);
  return rest[nextItem(Math.max(0, items.indexOf(item)), rest.length)];
}

export interface SharedHold { readonly cause: string; readonly brief?: string; readonly href: string; readonly approved: number }

// spec/app/index.md, "A project asks for a person while anything waits"
export const mailCause = ({ hold, inbox, instantly, nativeMail }: PipelineView) =>
  inbox.review || [...instantly, ...nativeMail.gmail].some(row => row.pending) ? "A reply may be a request to stop. Check it first." : (hold ?? "") + ".";

export function sharedHold({ id, name, paused }: ProjectRow, view: PipelineView, stopped: boolean): SharedHold | undefined {
  const approved = view.drafts.filter(row => row.approved && row.state === "held").length;
  if (stopped) return undefined;
  if (paused) return { cause: name + " is paused.", href: toProject(id), approved };
  if (!view.hold || view.hold === onHold) return undefined;
  const lost = view.nativeMail.uncertain ? inboxItems("check", view, []).find(item => item.kind === "draft" && item.draft.contactId) : undefined;
  return lost ? { cause: "All email waits until you check the message to " + lost.title + ".", brief: "all email waits.", href: toItem(lost), approved }
    : { cause: view.nativeMail.uncertain ? view.hold + "." : mailCause(view), href: toProject(id, "email"), approved };
}

export function started(view: PipelineView, { actionId, accountId }: Draft) {
  const open = new Set([...view.drafts.filter(row => row.claimed), ...view.inbox.receipts].filter(row => row.accountId === accountId).map(row => row.actionId));
  return inboxItems("todo", view, []).find(item => item.id !== actionId && open.has(item.id));
}

interface Sender { readonly accountId: string | null; readonly channel: string | null; readonly from?: string | null }
export const signedOut = (row: ProjectRow | undefined, used: Sender): SignedOut | undefined =>
  row?.signedOut.find(({ id, channel, sender }) => id === used.accountId || channel === used.channel && sender === used.from);
