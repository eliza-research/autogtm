// spec/app/index.md, "Copied threads wait beside replies"
import { Textarea } from "@autogtm/design-system";
import { type ReactNode, useState } from "react";
import type { ScreenProps } from "./Console.tsx";
import { accountWords, type ActivityItem, activityWords, reach, statusWords, type ThreadItem } from "./inbox-items.ts";
import { firstLink, profileLink, webLink, withoutLink } from "./links.ts";
import { LinkText, WebLink } from "./LinkText.tsx";
import { toInbox, toSetup } from "./route.ts";
import { type Binding, focusOnMount, when } from "./screen.ts";
import { button, control, CopyButton, danger, Hold, primary, quiet } from "./ui.tsx";
import type { ThreadStatus } from "./view.ts";

const listed: Binding = { "data-story": 'spec/app/index.md, "Story: Approve messages and answer replies"', "data-quint": "threadList" };
const stops: Binding = { "data-story": 'spec/engine/index.md, "Story: Attribute replies and honor opt-outs"', "data-quint": "threadStop" };

export function Facts({ rows }: { rows: readonly (readonly [string, ReactNode])[] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
      {rows.map(([name, value]) => <div key={name} className="contents"><dt className="text-muted-foreground">{name}</dt><dd className="min-w-0 wrap-anywhere">{value}</dd></div>)}
    </dl>
  );
}

function Suggestion({ store, state, item }: ScreenProps & { item: ThreadItem }) {
  const saved = item.thread.suggestedReply ?? "";
  const [text, setText] = useState(saved);
  return (
    <div className="space-y-2">
      <label className="block text-xs font-medium">Suggested reply
        <Textarea {...listed} value={text} rows={4} maxLength={20000} className={control} placeholder="Write what you want to answer" onChange={event => setText(event.target.value)} />
      </label>
      <div className="flex flex-wrap items-center gap-1.5">
        {text.trim() ? <CopyButton value={text.trim()} label="Copy reply" /> : null}
        {text.trim() === saved ? null : <button {...listed} type="button" className={button} aria-disabled={!!state.busy}
          onClick={() => void store.changeThread(item.project, { op: "draft", id: item.id, text: text.trim() }, "Reply saved as a draft.")}>Save draft</button>}
        <span className={quiet}>Nothing is sent from here. Answer in the same conversation, then say so below.</span>
      </div>
    </div>
  );
}

export function ThreadPane({ store, state, item }: ScreenProps & { item: ThreadItem }) {
  const { thread, place, stopped } = item;
  const link = webLink(thread.threadKey) ?? firstLink(thread.notes);
  const notes = withoutLink(thread.notes ?? "", link);
  const profile = stopped ? null : profileLink(thread.platform, thread.senderHandle);
  return (
    <div className="space-y-4">
      <Facts rows={[["From", profile ? <WebLink href={profile} text={thread.senderHandle} /> : thread.senderHandle], ["Subject", thread.subject], ["Last message", when(thread.lastMessageAt)],
        ["Status", stopped ? "Stopped" : statusWords[thread.status]], ...(link ? [["Link", <WebLink key="link" href={link} />] as const] : [])]} />
      {stopped ? <Hold reason="On the stop list. Do not write to them again." />
        : place === "reply" && thread.status === "closed_stop" ? <Hold reason={thread.stopFenceHint?.target + " is not on the stop list yet. Confirm the stop, or move the thread back."} /> : null}
      <LinkText text={thread.snippet} />
      {notes ? <div className="rounded-md bg-background p-3"><p className={quiet}>Notes</p><LinkText text={notes} /></div> : null}
      {stopped ? null : <Suggestion store={store} state={state} item={item} />}
    </div>
  );
}

export function StopPane({ who, busy, note, onStop, onClose }: { who: string; busy: boolean; note: string; onStop: () => void; onClose: () => void }) {
  return (
    <div role="group" aria-label={"Stop writing to " + who} tabIndex={-1} ref={focusOnMount} className="mt-4 space-y-2 rounded-md border border-destructive bg-destructive-wash p-3 outline-none"
      onKeyDown={event => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onClose();
      }}>
      <p className="font-medium">Stop writing to {who} for good?</p>
      <p className="text-xs">{note}</p>
      <div className="flex flex-wrap gap-1.5">
        <button {...stops} type="button" className={danger} aria-disabled={busy} onClick={() => { if (!busy) onStop(); }}>{busy ? "Saving" : "Yes, stop for good"}</button>
        <button type="button" className={button} onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

const moves: readonly (readonly [ThreadStatus, string, string])[] = [
  ["needs_reply", "Needs reply", "Moved to Needs reply."], ["waiting_on_them", "Waiting on them", "Waiting on them."], ["seen", "Mark seen", "Marked as seen."], ["resolved", "Done", "Done. The thread is closed."],
];

export function ThreadActions({ store, state, item, after, stop }: ScreenProps & { item: ThreadItem; after: () => void; stop: { ref: (element: HTMLElement | null) => void; onClick: () => void } }) {
  const { thread, place, project } = item;
  if (item.stopped) return null;
  const asked = thread.status === "closed_stop";
  const now = place === "reply" && !asked ? "needs_reply" : thread.status;
  return <>
    {moves.filter(([status]) => status !== now && (!asked || status === "needs_reply")).map(([status, label, done]) => (
      <button {...listed} key={status} type="button" className={status === "waiting_on_them" ? primary : button} aria-disabled={!!state.busy}
        onClick={() => void store.changeThread(project, { op: "status", id: thread.id, status }, done).then(saved => { if (saved) after(); })}>{asked ? "Not a stop" : label}</button>
    ))}
    {state.list?.operator ? <button {...stops} type="button" className={danger} {...stop}>{asked ? "Confirm the stop" : "They asked to stop"}</button>
      : <a className="text-xs underline" href={toSetup()}>Add your name to record a stop</a>}
  </>;
}

export const stopNote = "They go on the stop list and drafts to them are held. Undo can move the thread back, but it never lifts the stop.";

export function ActivityPane({ item }: { item: ActivityItem }) {
  const { activity: row } = item;
  const link = webLink(row.permalink);
  const party = (value: string) => {
    const href = profileLink(row.channel, value);
    return href ? <WebLink href={href} text={value} /> : value;
  };
  const reached = reach(row);
  return (
    <div className="space-y-4">
      <Facts rows={[["From", party(row.fromAddr)], ...(row.toAddr ? [["To", party(row.toAddr)] as const] : []), ["Account", row.accountLabel + " · " + accountWords[row.accountType]],
        [activityWords[row.status], when(row.occurredAt)], ["Copied", when(row.syncedAt)], ...(row.subject ? [["Subject", row.subject] as const] : []),
        ...(reached ? [["Reach", reached] as const] : []), ...(link ? [["Link", <WebLink key="link" href={link} />] as const] : [])]} />
      <LinkText text={withoutLink(row.bodyPreview, link)} />
    </div>
  );
}

export function ActivityActions({ store, state, item }: ScreenProps & { item: ActivityItem }) {
  return item.thread ? <a className={button} href={toInbox(item.project, "reply", item.thread)}>Open it in Replies</a>
    : <button {...listed} type="button" className={primary} aria-disabled={!!state.busy}
        onClick={() => void store.changeThread(item.project, { op: "move", id: item.id }, "Moved to Replies.")}>Move to needs reply</button>;
}
