// spec/app/index.md, "Approval covers the text on the screen"
import { Input } from "@autogtm/design-system";
import { useState } from "react";
import { inboxItems, toItem, wrongPerson } from "./messages.ts";
import type { PartProps } from "./Project.tsx";
import { toProject, toSetup } from "./route.ts";
import { shortDay, useReturnFocus } from "./screen.ts";
import { button, Details, Dot, Empty, Panel, primary, quiet, textLink } from "./ui.tsx";
import type { PipelineView } from "./view.ts";

const most = 50;

function Mailboxes({ view: { drafts, instantly, nativeMail } }: { view: PipelineView }) {
  const senders = new Map(drafts.flatMap(row => row.from ? [[row.accountId, row.from] as const] : []));
  const unread = new Map<string, { accountId: string; status: string; pending: number }>();
  for (const { accountId, status, pending } of [...instantly, ...nativeMail.gmail]) {
    const key = accountId + ":" + status;
    if (status !== "clear") unread.set(key, { accountId, status, pending: pending + (unread.get(key)?.pending ?? 0) });
  }
  return unread.size ? (
    <ul className="space-y-1 px-4 pb-6 lg:px-6">
      {[...unread].map(([key, { accountId, status, pending }]) => (
        <li key={key} className="flex items-start gap-2 text-warn"><span className="mt-1.5 flex"><Dot tone="warn" /></span>
          <span className="min-w-0 wrap-anywhere">{senders.get(accountId) ?? accountId} {status === "review"
            ? "has " + String(pending) + (pending === 1 ? " reply" : " replies") + " to check"
            : status === "failed" ? "could not be read" : "must be read again before the next email"}.</span></li>
      ))}
    </ul>
  ) : null;
}

export function Email({ store, state, project, view, can }: PartProps) {
  const [left, setLeft] = useState<ReadonlySet<string>>(() => new Set(Object.keys(view.skipped).filter(id => view.skipped[id] === wrongPerson)));
  const focus = useReturnFocus();
  const { pass, wave, drafts, skipped } = view;
  const waiting = new Set(drafts.filter(row => row.state !== "sent").map(row => row.contactId));
  const ready = wave.filter(row => row.ready && !waiting.has(row.contactId));
  const ticked = ready.filter(row => !left.has(row.contactId));
  const chosen = ticked.slice(0, most);
  const preview = state.preview?.project === project ? state.preview : undefined;
  const people = new Map(view.people.map(row => [row.contactId, row]));
  const names = (id: string) => people.get(id)?.name ?? id;
  const held = new Map<string, string[]>();
  for (const { contactId, ready: open, owed, reason, name } of wave) if (owed && !open && reason !== view.hold && !waiting.has(contactId)) held.set(reason, [...held.get(reason) ?? [], name]);
  const heldCount = [...held.values()].reduce((sum, list) => sum + list.length, 0);
  const toggle = (id: string) => {
    const next = new Set(left);
    if (!next.delete(id)) next.add(id);
    setLeft(next);
    if (preview) store.clearPreview();
  };
  const written = ready.length ? undefined : inboxItems("approve", view, []).find(item => item.kind === "draft" && item.draft.contactId && !item.tone);
  const first = String(pass.remainingFirst) + (pass.remainingFirst === 1 ? " person" : " people") + " still to get a first email.";
  const opens = pass.opensAt && pass.opensAt > view.asOf ? " Follow-ups open on " + shortDay(pass.opensAt) + "." : "";
  return (
    <Panel untitled title="Email">
      {wave.length ? (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 pb-6 lg:px-6">
          <div>
            <p tabIndex={-1} ref={focus.holder("top")} className="text-base font-medium outline-none">{pass.number === 2 ? "Everyone has had a first email." : first}</p>
            <p className="text-muted-foreground">{(pass.number === 2 ? "One follow-up each, then no more." : "Follow-ups open when the list is finished.") + opens}</p>
          </div>
          {can(false) && ready.length ? <button type="button" className={preview ? button : primary} aria-disabled={!chosen.length || !!state.busy} onClick={() => {
            if (chosen.length) void store.preview(project, chosen.map(row => row.contactId));
          }} data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="approvalReady">
            {state.busy === "preview" ? "Preparing" : (ticked.length > most ? "Preview the first " : "Preview ") + String(chosen.length) + (chosen.length === 1 ? " email" : " emails")}</button> : null}
        </div>
      ) : null}
      <Mailboxes view={view} />
      {preview ? (
        <section aria-label="Exact emails" className="mb-6 space-y-4 bg-background px-4 py-5 lg:rounded-lg lg:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-semibold">{preview.emails.length ? "Read the exact emails" : "Nobody can get an email now"}</h3>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={button} onClick={store.clearPreview}>Close preview</button>
              {preview.emails.length ? <button type="button" className={primary} aria-disabled={!!state.busy} onClick={() => {
                focus.returnTo("top");
                void store.createDrafts();
              }}
                data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="approvalReady">
                {state.busy === "drafts" ? "Saving" : "Prepare " + String(preview.emails.length) + (preview.emails.length === 1 ? " draft" : " drafts")}</button> : null}
            </div>
          </div>
          {preview.held.map(row => <p key={row.contactId}><strong>{names(row.contactId)}</strong> is held. {row.reason.startsWith("Add a mailbox") ? <a className={textLink} href={toSetup(project)}>{row.reason}</a> : row.reason}</p>)}
          {preview.emails.map(email => (
            <article key={email.contactId} aria-label={"Email to " + email.name} className="rounded-lg border border-border bg-card p-5">
              <h4 className="text-base font-semibold wrap-anywhere">{email.subject}</h4>
              <p className={quiet + " wrap-anywhere"}>To {email.name}, {email.to}, from {email.from}</p>
              <p className="mt-4 max-w-prose whitespace-pre-wrap wrap-anywhere">{email.body}</p>
            </article>
          ))}
        </section>
      ) : null}
      {ready.length ? (
        <ul>
          {ready.map(row => {
            const person = people.get(row.contactId);
            return (
              <li key={row.contactId}>
                <label className="flex min-h-14 items-center gap-3 px-4 py-2.5 hover:bg-secondary lg:px-6">
                  <Input type="checkbox" className="size-4 shrink-0 accent-primary" checked={!left.has(row.contactId)} onChange={() => toggle(row.contactId)} />
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium">{row.name}</span>
                    <span className={quiet + " block truncate"}>{[person?.title, person?.company ?? row.domain].filter(Boolean).join(", ")}</span></span>
                  <span className="max-w-1/2 shrink-0 text-right text-xs text-muted-foreground">{skipped[row.contactId] === wrongPerson ? "Skipped: wrong person" : row.pass === 2 ? "Follow-up" : row.opener ? "" : "No opening sentence"}</span>
                </label>
              </li>
            );
          })}
        </ul>
      ) : preview || view.people.length && (view.hold || !can(false)) ? null : written ? (
        <div className="px-4 lg:px-6"><a className={primary} href={toItem(written)}>Read the draft</a></div>
      ) : (
        <Empty title="Nobody is ready for an email">
          {view.people.length ? <a className={button + " mt-4"} href={toProject(project, "people")}>See what each person needs</a>
            : <a className={primary + " mt-4"} href={toProject(project, "companies")}>Go to Companies</a>}
        </Empty>
      )}
      {heldCount ? (
        <div className="px-4 pt-6 lg:px-6">
          <Details label={"See why " + String(heldCount) + (heldCount === 1 ? " waits" : " wait")}>
            <ul className="space-y-4">
              {[...held].map(([reason, list]) => <li key={reason}><p>{reason}</p><p className={quiet}>{list.join(", ")}</p></li>)}
            </ul>
          </Details>
        </div>
      ) : null}
    </Panel>
  );
}
