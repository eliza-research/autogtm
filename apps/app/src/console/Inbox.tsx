// spec/app/index.md, "Story: Approve messages and answer replies"
import { Input } from "@autogtm/design-system";
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { approvalReady, needsPerson } from "../../gen/app.ts";
import type { ScreenProps } from "./Console.tsx";
import {
  type CommentItem, type DraftItem, inboxGroups, type InboxItem, inboxItems, nextAfter, openItem, ownReason, type ReceiptItem, type ReplyItem,
  sharedHold, signedOut, sortGroups, started, toItem, wrongPerson,
} from "./messages.ts";
import { type PostText, readPost } from "./post.ts";
import { Video } from "./Posts.tsx";
import { type Route, toHome, toInbox, toSetup } from "./route.ts";
import { type Binding, channelName, focusOnMount, focusTitle, knownPages, laterDays, short, shortDay, showOnMount, single, useReturnFocus, waited, when } from "./screen.ts";
import { type ReplyChoice, saving } from "./store.ts";
import { Ask, button, control, CopyButton, danger, Details, Dot, Editor, Empty, Field, primary, quiet, SignedOut, StopElsewhere, textLink } from "./ui.tsx";
import type { DraftDecision, ProjectRow } from "./view.ts";

type InboxRoute = Extract<Route, { screen: "inbox" }>;
type Pane = "" | "skip" | "other" | "edit" | "later" | "date";
interface Block { readonly text: string; readonly href?: string }
interface MessageProps extends ScreenProps {
  readonly item: InboxItem; readonly route: InboxRoute; readonly next: string; readonly typed: string; readonly keep: (text: string) => void;
}
interface PaneProps extends MessageProps {
  readonly pane: Pane; readonly setPane: (pane: Pane) => void; readonly act: (save: () => Promise<boolean>) => void;
  readonly decide: (decision: DraftDecision, done: string) => Promise<boolean>;
}
type Opener = (pane: Pane) => { ref: (element: HTMLElement | null) => void; onClick: () => void };

const approve: Binding = { "data-story": 'spec/app/index.md, "Story: Approve messages and answer replies"', "data-quint": "approvalReady" };
const column = "mx-auto w-full max-w-2xl lg:mx-0";
const sentence = (text: string) => /[.!?]$/u.test(text) ? text : text + ".";
const by = (channel: string) => channel === "email" ? " by email" : " on " + channelName(channel);
const person = (item: InboxItem) => item.kind === "draft" && !item.draft.contactId ? short(item.title) : item.title;
const projectsOf = ({ list }: ScreenProps["state"], { project }: InboxRoute) => list?.projects.filter(row => !project || row.id === project) ?? [];
const projectRow = ({ list }: ScreenProps["state"], id: string) => list?.projects.find(row => row.id === id);

function blocked({ state, item }: ScreenProps & { item: InboxItem }): Block | undefined {
  const row = projectRow(state, item.project);
  const view = state.views[item.project];
  const draft = item.kind === "draft" ? item.draft : undefined;
  if (draft && view && ownReason(draft, view)) return { text: sentence(draft.reason) };
  if (state.list?.lockdown) return { text: "Everything is stopped." };
  if (!row || !view) return undefined;
  const shared = sharedHold(row, view, false);
  if (row.paused || draft?.state === "held") return shared ? { text: shared.cause, href: shared.href } : { text: "Reading messages" };
  const first = item.list === "click" && draft?.accountId ? started(view, draft) : undefined;
  return first && { text: "Finish " + (first.kind === "draft" && first.draft.contactId ? "the message to " + first.title : "“" + short(first.title) + "”") + " first.", href: toItem(first) };
}

function Reason({ text, href }: Block) {
  return (
    <p className="flex min-w-0 items-start gap-2">{href ? <a className={textLink + " gap-2"} href={href}><Dot tone="warn" />{text}</a>
      : <><span className="mt-1.5 flex"><Dot tone="warn" /></span><span className="min-w-0 wrap-anywhere">{text}</span></>}</p>
  );
}

const Words = ({ children }: { children: string }) => <p className="text-base/7 whitespace-pre-wrap wrap-anywhere">{children}</p>;
const Quote = ({ children }: { children: string }) => <blockquote className="rounded-lg bg-secondary px-5 py-4"><Words>{children}</Words></blockquote>;
const Labelled = ({ label, children }: { label: string; children: ReactNode }) => <div className="space-y-2"><p className={quiet}>{label}</p>{children}</div>;

function Facts({ rows }: { rows: readonly (readonly [string, ReactNode])[] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-xs">
      {rows.map(([name, value]) => <div key={name} className="contents"><dt className="text-muted-foreground">{name}</dt><dd className="min-w-0 whitespace-pre-wrap wrap-anywhere">{value}</dd></div>)}
    </dl>
  );
}

const proofLink = (proof: string) => proof.startsWith("https://") ? <a className={textLink} href={proof} target="_blank" rel="noreferrer">{proof}</a> : proof;

function Heading({ title, children }: { title: string; children: ReactNode }) {
  return <header className="space-y-2"><h2 className="text-xl font-semibold wrap-anywhere">{title}</h2>{children}</header>;
}

function ReplyBody({ state, item }: ScreenProps & { item: ReplyItem }) {
  const { message: { contactId, accountId, actionId, address, at, text, overdue, type }, channel, project } = item;
  const stop = type === "stop", view = state.views[project];
  const who = view?.people.find(row => row.contactId === contactId);
  const first = view?.drafts.find(row => row.actionId === actionId);
  const from = state.desks[project]?.accounts.find(row => row.id === accountId)?.sender ?? first?.from;
  const lost = signedOut(projectRow(state, project), { accountId, channel, from });
  return (
    <>
      <Heading title={item.title + (stop ? " asked to stop" : " replied")}>
        {who ? <p className="text-muted-foreground">{[who.title, who.company].filter(Boolean).join(", ")}</p> : null}
        {stop ? null : <p className="wrap-anywhere">Answer {address ?? item.title}{from ? " from " + from : ""}{address && channel === "email" ? "" : by(channel)}.</p>}
        {lost && !stop ? <SignedOut project={project} accounts={[lost]} /> : null}
        {address && !stop ? <div className="pt-1"><CopyButton value={address} label="Copy address" /></div> : null}
      </Heading>
      <Labelled label={"They wrote, " + when(at)}>
        {overdue ? <p className="text-xs font-medium text-destructive">Your answer is overdue.</p> : null}
        {text ? <Quote>{text}</Quote> : <p>The text is not kept here. Read it in the mailbox.</p>}
      </Labelled>
      {first ? <Details label="Your message">{first.subject ? <p className="font-medium">{first.subject}</p> : null}<p className="whitespace-pre-wrap wrap-anywhere">{first.body}</p></Details> : null}
    </>
  );
}

function CommentBody({ item: { comment, channel } }: { item: CommentItem }) {
  return (
    <>
      <Heading title={(comment.eventKind.includes("mention") ? "Mention on " : "Comment on ") + channelName(channel)}>
        {comment.threadUrl ? <p><a className={textLink} href={comment.threadUrl} target="_blank" rel="noreferrer">Open the thread</a></p> : null}
      </Heading>
      <Labelled label={"They wrote, " + when(comment.observedAt)}>{comment.redactedSnippet ? <Quote>{comment.redactedSnippet}</Quote>
        : <p>The text is not kept here. {comment.threadUrl ? "Open the thread to read it." : "Read it on " + channelName(channel) + "."}</p>}</Labelled>
      {comment.draftReply ? <Labelled label="Suggested reply"><Words>{comment.draftReply}</Words></Labelled> : null}
    </>
  );
}

function CopyRow({ draft, text }: { draft: DraftItem["draft"]; text?: PostText }) {
  return (
    <div className="flex flex-wrap gap-2 pt-1">
      {draft.to && draft.contactId ? <CopyButton value={draft.to} label="Copy address" /> : null}
      {draft.subject ? <CopyButton value={draft.subject} label="Copy subject" /> : null}
      <CopyButton value={text?.post ?? draft.body} label="Copy text" />
      {text?.firstReply ? <CopyButton value={text.firstReply} label="Copy first reply" /> : null}
    </div>
  );
}

function DraftBody({ state, item }: ScreenProps & { item: DraftItem }) {
  const { draft, project, channel } = item;
  const { contactId, from, to, accountId, campaign } = draft;
  const view = state.views[project];
  const row = projectRow(state, project);
  const who = view?.people.find(one => one.contactId === contactId);
  const text = contactId ? undefined : readPost(draft.body);
  const asset = state.desks[project]?.assets.find(one => one.id === draft.asset);
  const lost = signedOut(row, { accountId, channel, from });
  const thread = !contactId && to?.startsWith("https://") ? to : undefined;
  const place = contactId ? "To " + [who?.name, who?.company, to].filter(Boolean).join(", ") + (from ? ", from " + from : "") + (to && channel === "email" ? "" : by(channel))
    : draft.unsure && from ? "Look for it on " + channelName(channel) + " as " + from : "From " + (from ?? "no account yet");
  return (
    <>
      <Heading title={draft.subject ?? (contactId ? item.title : (thread ? "Comment on " : "Post on ") + channelName(channel))}>
        <p className="text-muted-foreground wrap-anywhere">{place}.{contactId && !from ? " No account is chosen yet." : ""}</p>
        {thread ? <p><a className={textLink} href={thread} target="_blank" rel="noreferrer">Open the thread</a></p> : null}
        {lost ? <SignedOut project={project} accounts={[lost]} /> : null}
        {draft.claimed && !draft.unsure ? <CopyRow draft={draft} text={text} /> : null}
      </Heading>
      <Words>{text?.post ?? draft.body}</Words>
      {text?.firstReply ? <Labelled label="First reply"><Words>{text.firstReply}</Words></Labelled> : null}
      {asset ? <Video asset={asset} /> : null}
      {view?.messages.filter(one => one.actionId === draft.actionId).map(reply => (
        <Labelled key={reply.id} label={"They answered, " + when(reply.at)}>{reply.text ? <Quote>{reply.text}</Quote> : <p>The text is not kept here. Read it in the mailbox.</p>}</Labelled>
      ))}
      <Details label="Details">
        <Facts rows={[["Project", row?.name ?? project], ...(campaign ? [["Campaign", campaign] as const] : []), ["Written", when(draft.createdAt)],
          ...(draft.sentAt ? [["Sent", when(draft.sentAt)] as const] : []), ...(draft.proof ? [["Proof", proofLink(draft.proof)] as const] : []),
          ...(text?.internal.length ? [["Not part of the post", text.internal.join("\n")] as const] : [])]} />
      </Details>
    </>
  );
}

function EditDraft({ store, state, item, route, setPane, decide }: PaneProps & { item: DraftItem }) {
  const { draft, project } = item;
  const view = state.views[project];
  const row = view?.wave.find(one => one.contactId === draft.contactId);
  if (!view) return null;
  const openNew = () => {
    const made = inboxItems("approve", store.get().views[project] ?? view, []).find(one => one.kind === "draft" && one.draft.contactId === draft.contactId);
    if (store.get().route === route && made) store.go(toItem(made, route.project));
  };
  return (
    <Editor binding={approve} title="Edit this email" submit="Save as a new draft" busy={saving(state, draft.actionId)} onClose={() => setPane("")}
      note="The pitch and the ask come from the segment. You approve the new draft next."
      onSave={read => {
        const [opener, source] = [read("opener"), read("source")];
        return decide({ action: "edit", actionId: draft.actionId, subject: read("subject"), ...(opener ? { opener } : {}), ...(source ? { source } : {}) },
          "Ready to read again: " + item.title).then(done => {
          if (done) openNew();
          return done;
        });
      }}>
      <Field binding={approve} first wide label="Subject" name="subject" value={draft.subject ?? ""} />
      {row?.pass === 2 ? null : <>
        <Field binding={approve} label="Opening sentence" name="opener" value={row?.opener ?? ""} long={240} required={!!row?.opener} hint="One true sentence, up to 240 characters, no link" />
        <Field binding={approve} wide label="Public page it comes from" name="source" type="url" required={false} list={knownPages(view, draft.contactId ?? "")} />
      </>}
    </Editor>
  );
}

function Choices({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} tabIndex={-1} ref={focusOnMount} className="flex w-full flex-wrap items-center gap-2 outline-none"
      onKeyDown={event => { if (event.key === "Escape") onClose(); }}>
      <p className="w-full font-medium">{label}</p>
      {children}
      <button type="button" className={button + " border-transparent"} onClick={onClose}>Cancel</button>
    </div>
  );
}

function NameForm({ store, state }: ScreenProps) {
  return (
    <form autoComplete="off" className="flex w-full flex-wrap items-end gap-2" onSubmit={event => {
      event.preventDefault();
      const name = new FormData(event.currentTarget).get("name");
      const message = event.currentTarget.closest("article");
      if (typeof name === "string") void store.name(name.trim()).then(done => { if (done) message?.focus(); });
    }}>
      <label className="w-56 max-w-full text-xs font-medium">Your name, kept with every decision
        <Input name="name" required maxLength={60} placeholder="Maya Lopez" className={control}
          data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="approvalReady" />
      </label>
      <button type="submit" className={primary} aria-disabled={!!state.busy}
        data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="approvalReady">{state.busy === "name" ? "Saving" : "Save name"}</button>
    </form>
  );
}

const outcomes = [["sent", "I sent it", "Marked as sent: "], ["not-sent", "I did not send it", "Closed without sending: "], ["not-sure", "Not sure", "Check later: "]] as const;

// spec/app/index.md, "A person reports what happened on the site"
function Outcome({ item, unsure, typed, keep, act, decide, state }: PaneProps & { item: DraftItem | ReceiptItem; unsure: boolean }) {
  const choicesRef = useRef<HTMLDivElement>(null);
  const report = (form: HTMLFormElement | null, answer: typeof outcomes[number][0], done: string) => {
    if (!form || state.busy || answer !== "not-sure" && !form.reportValidity()) return;
    const value = new FormData(form).get("evidence");
    const evidence = typeof value === "string" ? value.trim() : "";
    delete form.dataset.changed;
    keep(evidence);
    const save = () => decide({ action: "report", actionId: item.id, answer, evidence: evidence || "Not sure" }, done + person(item));
    if (answer === "not-sure") void save();
    else act(save);
  };
  return (
    <form role="group" aria-label="What happened" autoComplete="off" tabIndex={-1} ref={focusOnMount} className="w-full space-y-3 outline-none"
      onChange={event => { event.currentTarget.dataset.changed = ""; }}
      onSubmit={event => {
        event.preventDefault();
        choicesRef.current?.focus();
      }}>
      {unsure ? null : <p className="font-medium">Send it by hand now, then say what happened.</p>}
      <label className="block max-w-md text-xs font-medium">Link, receipt or note
        <Input name="evidence" required maxLength={320} defaultValue={typed} className={control}
          data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="clickOutcome" />
      </label>
      <div role="group" aria-label="Choose what happened" tabIndex={-1} ref={choicesRef} className="flex w-fit flex-wrap gap-2 rounded-md outline-offset-4">
        {outcomes.map(([answer, label, done]) => unsure && answer === "not-sure" ? null : (
          <button key={answer} type="button" aria-disabled={!!state.busy} className={answer === "sent" ? primary : button}
            onClick={event => { if (event.detail <= 1) report(event.currentTarget.form, answer, done); }}
            data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="clickOutcome">{label}</button>
        ))}
      </div>
    </form>
  );
}

const reasons = [wrongPerson, "The copy needs work", "Wrong time", "A newer version replaces it"] as const;

function Skip({ state, pane, setPane, act, decide, item, opener }: PaneProps & { item: DraftItem; opener: Opener }) {
  if (pane !== "skip") {
    return <button type="button" className={button} {...opener("skip")}
      data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="approvalReady">Skip</button>;
  }
  return (
    <Choices label="Why skip it?" onClose={() => setPane("")}>
      {reasons.map(reason => (
        <button key={reason} type="button" className={button} aria-disabled={!!state.busy} onClick={single(() => act(() => decide({ action: "skip", actionId: item.id, reason }, "Skipped: " + person(item))))}
          data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="approvalReady">{reason}</button>
      ))}
      <button type="button" className={button} onClick={() => setPane("other")}
        data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="approvalReady">Other</button>
    </Choices>
  );
}

function StopWriting({ store, route, next, save }: Pick<PaneProps, "store" | "route" | "next"> & { save: () => Promise<boolean> }) {
  return (
    <Ask binding={{ "data-story": 'spec/engine/index.md, "Story: Attribute replies and honor opt-outs"', "data-quint": "suppress" }} forever yes="Stop writing"
      title="Stop writing to this person? This cannot be undone here." onYes={async () => {
        if (!await save()) return store.get().problem;
        if (store.get().route === route) store.go(next);
        return "";
      }}
      trigger={open => <button type="button" className={danger + " border-transparent"} onClick={open}
        data-story='spec/engine/index.md, "Story: Attribute replies and honor opt-outs"' data-quint="suppress">They asked to stop</button>} />
  );
}

// spec/app/index.md, "A next step takes a reply off the list"
function ReplyActions({ store, state, item, route, next, pane, setPane, act, opener }: PaneProps & { item: ReplyItem; opener: Opener }) {
  const answer = (choice: ReplyChoice) => act(() => store.answerReply(item, choice));
  const days = laterDays(state.views[item.project]?.asOf ?? item.at);
  const stop = <StopWriting store={store} route={route} next={next} save={() => store.answerReply(item, { action: "stop" })} />;
  if (!item.message.contactId) return <p className="text-muted-foreground">This sender is not on your list of people. Answer from the mailbox.</p>;
  if (item.message.type === "stop") return stop;
  if (pane === "later") {
    return (
      <Choices label="When should it come back?" onClose={() => setPane("")}>
        {days.map(([label, due]) => <button key={due} type="button" className={button} aria-disabled={!!state.busy} onClick={single(() => answer({ action: "later", due }))}
          data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="replyWaits">{label}</button>)}
        <button type="button" className={button} onClick={() => setPane("date")}
          data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="replyWaits">Pick a date</button>
      </Choices>
    );
  }
  if (pane === "date") {
    return (
      <form autoComplete="off" className="flex w-full flex-wrap items-end gap-2" onKeyDown={event => { if (event.key === "Escape") setPane(""); }}
        onSubmit={event => {
          event.preventDefault();
          const due = new FormData(event.currentTarget).get("due");
          if (typeof due === "string") answer({ action: "later", due });
        }}>
        <label className="text-xs font-medium">Bring it back on
          <Input type="date" name="due" required min={days[0]?.[1]} ref={focusOnMount} className={control}
            data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="replyWaits" />
        </label>
        <button type="submit" className={primary} aria-disabled={!!state.busy}
          data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="replyWaits">Save</button>
        <button type="button" className={button + " border-transparent"} onClick={() => setPane("")}>Cancel</button>
      </form>
    );
  }
  return (
    <>
      <button type="button" className={primary} aria-disabled={!!state.busy} onClick={single(() => answer({ action: "answered" }))}
        data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="replyWaits">Answered</button>
      <button type="button" className={button} {...opener("later")}
        data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="replyWaits">Later</button>
      {stop}
    </>
  );
}

function CommentActions({ store, state, item, route, next, act, block }: PaneProps & { item: CommentItem; block?: Block }) {
  const { comment, project } = item;
  const place = channelName(item.channel);
  const account = state.desks[project]?.accounts.find(row => row.channel === (item.channel === "partiful" ? "events" : item.channel) && !row.suspended && !row.takeover);
  const answer = (action: "approve" | "dismiss" | "stop") => () => store.answerComment(project, comment, action, account?.id);
  const held: Block | undefined = block ?? (!(comment.eventKind === "dm" ? comment.contactId : comment.threadUrl) ? { text: "Answer this one on " + place + " yourself." }
    : account ? undefined : { text: "No " + place + " account can answer yet. Your agent can add one.", href: toSetup(project, "agent") });
  return (
    <>
      {!comment.draftFingerprint || !comment.draftReply ? null : held ? <Reason {...held} /> : (
        <button type="button" className={primary} aria-disabled={!!state.busy} onClick={single(() => act(answer("approve")))}
          data-story='spec/engine/index.md, "Story: Review an action before release"' data-quint="approve">Approve reply</button>
      )}
      <button type="button" className={button} aria-disabled={!!state.busy} onClick={single(() => act(answer("dismiss")))}
        data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="inboxList">No reply needed</button>
      <StopWriting store={store} route={route} next={next} save={answer("stop")} />
    </>
  );
}

function Actions(props: PaneProps & { opener: Opener }) {
  const { store, state, item, route, next, pane, act, decide, opener } = props;
  if (saving(state, item.id)) return <p role="status" className="text-muted-foreground">Saving</p>;
  if (item.kind === "draft" && item.draft.state === "sent") return null;
  if (!state.list?.operator) {
    const stop = item.kind === "reply" && item.message.contactId ? () => store.answerReply(item, { action: "stop" })
      : item.kind === "comment" ? () => store.answerComment(item.project, item.comment, "stop") : undefined;
    return <><NameForm store={store} state={state} />{stop ? <StopWriting store={store} route={route} next={next} save={stop} /> : null}</>;
  }
  const block = blocked(props);
  if (item.kind === "reply") return <ReplyActions {...props} item={item} />;
  if (item.kind === "comment") return <CommentActions {...props} item={item} block={block} />;
  if (item.kind === "receipt") return <Outcome {...props} item={item} unsure />;
  const { draft } = item;
  if (draft.claimed || draft.unsure) return <Outcome {...props} item={item} unsure={draft.unsure} />;
  if (pane === "other" || pane === "edit") return null;
  if (pane === "skip") return <Skip {...props} item={item} />;
  const click = item.list === "click";
  const ready = approvalReady(true, true, !!block, true) && !state.busy;
  return (
    <>
      {block ? <Reason {...block} /> : click ? (
        <button type="button" className={primary} aria-disabled={!ready} onClick={single(() => {
          if (ready) void decide({ action: "start", actionId: draft.actionId }, "Ready to send: " + person(item));
        })} data-story='spec/engine/index.md, "Story: Review an action before release"' data-quint="reserve">Start sending by hand</button>
      ) : (
        <button type="button" className={primary} aria-disabled={!ready} onClick={single(() => {
          act(() => decide({ action: "approve", actionId: draft.actionId, subject: draft.subject, body: draft.body }, "Approved: " + person(item)));
        })} data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="approvalReady">Approve</button>
      )}
      {!block && !click && draft.contactId && draft.actionId.startsWith("prospect-") ? <button type="button" className={button} {...opener("edit")}
        data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="approvalReady">Edit</button> : null}
      <Skip {...props} item={item} />
    </>
  );
}

function Unsure({ item }: { item: DraftItem | ReceiptItem }) {
  return (
    <p role="note" aria-label="May have been sent" className="flex items-start gap-2 rounded-lg bg-destructive-wash px-4 py-3 text-destructive">
      <span className="mt-1.5 flex"><Dot tone="bad" /></span>
      <span>This may have been sent. Do not send it again.{item.channel === "email" ? " All email in this project waits until you find out." : ""}</span>
    </p>
  );
}

const openMessage = (element: HTMLElement | null) => {
  element?.scrollIntoView({ block: "start" });
  element?.focus({ preventScroll: true });
};

function Message(props: MessageProps) {
  const { store, state, item, route, next, typed, keep } = props;
  const [pane, setPane] = useState<Pane>("");
  const focus = useReturnFocus();
  const act = (save: () => Promise<boolean>) => {
    if (state.busy) return;
    void save();
    store.go(next);
  };
  const decide = (decision: DraftDecision, done: string) => store.decide(item.project, decision, done, { title: person(item), href: toItem(item, route.project) });
  const shared: PaneProps = { ...props, pane, setPane, act, decide };
  const opener: Opener = key => ({ ref: focus.opener(key), onClick: () => { focus.returnTo(key); setPane(key); } });
  const mayBeSent = item.kind === "receipt" || item.kind === "draft" && item.draft.unsure;
  return (
    <article aria-label={item.title} tabIndex={-1} ref={openMessage} className="flex min-h-0 min-w-0 flex-1 flex-col outline-none">
      <div className="min-h-0 flex-1 px-4 pt-2 pb-10 lg:overflow-y-auto lg:px-8 lg:pt-8 xl:px-12">
        <div className={column + " space-y-7"}>
          <a className="mb-0 flex min-h-11 w-fit items-center font-medium text-primary lg:hidden" href={toInbox(route.project, route.tab)}>Back</a>
          {mayBeSent ? <Unsure item={item} /> : null}
          {item.kind === "reply" ? <ReplyBody store={store} state={state} item={item} /> : item.kind === "comment" ? <CommentBody item={item} />
            : item.kind === "draft" ? <DraftBody store={store} state={state} item={item} />
              : <>
                <Heading title={item.title}><p className="text-muted-foreground">Look for it in the account, then say what happened.</p></Heading>
                <Details label="Details"><Facts rows={[["Reference", item.id]]} /></Details>
              </>}
          {item.kind === "draft" && (pane === "edit" || pane === "other") ? (
            <div className="overflow-hidden rounded-lg border border-border">
              {pane === "edit" ? <EditDraft {...shared} item={item} /> : (
                <Editor binding={approve} title="Why skip it?" submit="Skip" busy={!!state.busy} onClose={() => setPane("")}
                  onSave={read => {
                    const reason = read("reason");
                    keep(reason);
                    act(() => decide({ action: "skip", actionId: item.id, reason }, "Skipped: " + person(item)));
                  }}>
                  <Field binding={approve} first wide label="Reason" name="reason" value={typed} />
                </Editor>
              )}
            </div>
          ) : null}
        </div>
      </div>
      <div className="bottom-0 shrink-0 border-t border-border bg-card px-4 py-3 [@media(min-height:36rem)]:sticky has-[>div:empty]:hidden lg:px-8 lg:py-4 xl:px-12">
        <div className={column + " flex flex-wrap items-center gap-2"}><Actions {...shared} opener={opener} /></div>
      </div>
    </article>
  );
}

function ItemRow({ state, item, route, current, named }: Pick<ScreenProps, "state"> & { item: InboxItem; route: InboxRoute; current: boolean; named: boolean }) {
  const overdue = item.kind === "reply" && item.message.overdue;
  const place = item.channel === "email" ? "" : channelName(item.channel);
  const begun = item.kind === "draft" && item.list === "click" && item.draft.claimed ? "Started" : "";
  const age = item.list === "reply" ? waited(item.at, state.views[item.project]?.asOf ?? item.at) : item.kind === "draft" && item.draft.sentAt ? shortDay(item.draft.sentAt) : "";
  const row = projectRow(state, item.project);
  const paused = !route.project && (state.list?.projects.length ?? 0) > 1 && row?.paused && !item.tone && !state.list?.lockdown && (item.list === "approve" || item.list === "click");
  const tone = paused ? "warn" : item.tone;
  const line = paused ? "Paused" : item.line;
  return (
    <li>
      <a href={toItem(item, route.project)} aria-current={current ? "true" : undefined} ref={current ? showOnMount : undefined}
        className={"block space-y-0.5 rounded-lg px-3 py-2.5 -outline-offset-2 hover:bg-secondary " + (current ? "lg:bg-accent" : "")}>
        <span className="flex items-baseline justify-between gap-3">
          <span className="truncate font-medium">{item.title}</span>
          <span className={"shrink-0 text-xs " + (overdue ? "font-medium text-destructive" : "text-muted-foreground")}>
            {saving(state, item.id) ? "Saving" : overdue ? "Overdue" : [place, begun, age].filter(Boolean).join(" · ")}</span>
        </span>
        <span className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className={"flex min-w-0 flex-1 items-center gap-1.5 " + (tone === "bad" ? "text-destructive" : tone ? "text-warn" : "")}>
            {tone ? <Dot tone={tone} /> : null}<span className="truncate">{line}</span></span>
          {named && row && !line.startsWith(row.name) ? <span className="max-w-1/3 shrink-0 truncate">{row.name}</span> : null}
        </span>
      </a>
    </li>
  );
}

// spec/app/index.md, "Each message sits in one list"
function Holds({ state, projects }: Pick<ScreenProps, "state"> & { projects: readonly ProjectRow[] }) {
  return projects.map(row => {
    const view = state.views[row.id];
    const hold = view && (projects.length === 1 || !row.paused) && sharedHold(row, view, !!state.list?.lockdown);
    return hold ? (
      <div key={row.id} className="px-3 text-xs">
        <Reason href={hold.href} text={projects.length > 1 && hold.brief ? row.name + ": " + hold.brief : (projects.length === 1 ? "" : row.name + ": ") + hold.cause + (hold.approved ? " " + String(hold.approved) + " approved message" + (hold.approved === 1 ? " waits." : "s wait.") : "")} />
      </div>
    ) : null;
  });
}

const works = ({ toCheck, toReply, toApprove, toClick }: ProjectRow) => needsPerson(toCheck, toReply, toApprove, toClick);

function Nothing({ state, route }: Pick<ScreenProps, "state"> & { route: InboxRoute }) {
  const projects = state.list?.projects ?? [];
  const here = projects.find(row => row.id === route.project);
  const sent = route.tab === "sent";
  const link = sent && projects.some(row => (!route.project || row === here) && works(row)) ? ["See what waits", toInbox(route.project)]
    : here && !sent && projects.length > 1 ? ["See all projects", toInbox()] : here ? ["Open " + here.name, toHome(here)] : ["Open Today", "#/"];
  const open = <a className={button + " mt-3"} href={link[1]}>{link[0]}</a>;
  return !sent && projects.some(row => (!route.project || row === here) && row.stopsElsewhere) ? <div className="mx-auto max-w-md px-4 py-10 text-center"><StopElsewhere />{open}</div>
    : <Empty title={sent ? "Nothing sent yet." : here && projects.length > 1 ? "Nothing waits in " + here.name + "." : "Nothing waits for you."}>{open}</Empty>;
}

function Gone({ state, route, next }: Pick<ScreenProps, "state"> & { route: InboxRoute; next: string }) {
  const sent = projectsOf(state, route).flatMap(row => {
    const view = state.views[row.id];
    return view ? inboxItems("sent", view, []) : [];
  });
  const found = route.item && route.tab !== "sent" ? openItem(sent, route) : undefined;
  return (
    <Empty title="This message is no longer waiting.">
      {found ? <p>It was sent. <a className={textLink + " text-foreground"} href={toItem(found, route.project)}>Read it</a></p> : null}
      <a className={button + " mt-3"} href={next || toInbox(route.project)}>{next ? "Next message" : "Open the inbox"}</a>
    </Empty>
  );
}

export function Inbox({ store, state, route }: ScreenProps & { route: InboxRoute }) {
  const { list, views, desks, loading } = state;
  const [shown, setShown] = useState<{ readonly route: InboxRoute; readonly item: InboxItem }>();
  const [typed, setTyped] = useState<Readonly<Partial<Record<string, string>>>>({});
  const sent = route.tab === "sent";
  const chosen = projectsOf(state, route);
  const projects = chosen.filter(row => !row.error);
  const found = projects.flatMap(row => {
    const view = views[row.id];
    return view ? inboxItems(sent ? "sent" : "todo", view, desks[row.id]?.metaCua?.triageItems ?? []) : [];
  });
  const items = sent ? found.toSorted((a, b) => b.at - a.at) : sortGroups(found);
  const read = projects.every(row => views[row.id]);
  const first = route.item || !loading || projects.every(row => views[row.id] && desks[row.id]) ? openItem(items, route) : undefined;
  if (first && shown?.route !== route) setShown({ route, item: first });
  const selected = route.item || shown?.route !== route ? first : items.find(({ id, project }) => id === shown.item.id && project === shown.item.project);
  const index = selected ? items.indexOf(selected) : -1;
  const following = selected && nextAfter(items, selected);
  const next = following ? toItem(following, route.project) : toInbox(route.project);
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing || event.key !== "j" && event.key !== "k") return;
    if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, dialog, video")) return;
    const item = items[event.key === "j" ? index + 1 : index - 1];
    if (item) store.go(toItem(item, route.project));
    event.preventDefault();
  };
  const several = new Set(items.map(item => item.project)).size > 1;
  const rows = (group: readonly InboxItem[]) => (
    <ul className="space-y-0.5">
      {group.map(item => <ItemRow key={item.project + item.id} state={state} item={item} route={route} current={item === selected} named={several} />)}
    </ul>
  );
  if (list && route.project && !chosen.length) return <Empty title="This project is not here"><a className={button + " mt-3"} href={toInbox()}>Open the inbox</a></Empty>;
  const place = "min-h-0 min-w-0 flex-1 lg:flex ";
  return (
    <section aria-label="Inbox" className="flex min-h-full min-w-0 flex-1 flex-col lg:min-h-0 lg:flex-row" onKeyDown={keys}>
      <div className={"min-h-0 shrink-0 flex-col lg:flex lg:w-80 lg:border-r lg:border-border xl:w-96 " + (route.item ? "hidden" : "flex")}>
        <div className="space-y-3 px-4 pt-5 pb-5 lg:px-5 lg:pt-8">
          <div className="flex min-h-9 items-center justify-between gap-3">
            <h1 tabIndex={-1} ref={focusTitle} className="text-xl font-semibold outline-none">Inbox</h1>
            {list && list.projects.length > 1 ? (
              <select aria-label="Project" value={route.project} className="min-h-9 max-w-44 min-w-0 rounded-md border border-input bg-card px-2 text-sm pointer-coarse:min-h-11"
                onChange={event => store.go(toInbox(event.target.value, sent ? "sent" : "todo"))}
                data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="inboxList">
                <option value="">All projects</option>
                {list.projects.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select>
            ) : null}
          </div>
          <nav aria-label="Inbox pages" className="flex gap-5">
            {([["todo", "To do"], ["sent", "Sent"]] as const).map(([tab, label]) => (
              <a key={tab} href={toInbox(route.project, tab)} aria-current={sent === (tab === "sent") ? "page" : undefined}
                className="inline-flex min-h-9 items-center border-b-2 border-transparent font-medium text-muted-foreground hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-foreground pointer-coarse:min-h-11"
                data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="inboxList">{label}</a>
            ))}
          </nav>
        </div>
        <div className="min-h-0 flex-1 space-y-5 px-1 pb-6 lg:overflow-y-auto lg:px-2">
          {chosen.filter(row => row.error).map(row => <p key={row.id} className="flex items-center gap-2 px-3 text-xs text-destructive"><Dot tone="bad" />{row.name} could not be read.</p>)}
          {sent ? null : <Holds state={state} projects={projects} />}
          {sent ? rows(items) : inboxGroups(items).map(({ list: group, label, items: held }) => (
            <section key={group} aria-label={label}>
              <h2 className="px-3 pb-1 text-xs font-medium text-muted-foreground">{label}</h2>
              {rows(held)}
            </section>
          ))}
        </div>
      </div>
      {selected ? (
        <div className={place + (route.item ? "flex" : "hidden")}>
          <Message key={selected.project + selected.id} store={store} state={state} item={selected} route={route} next={next}
            typed={typed[selected.id] ?? ""} keep={text => setTyped({ ...typed, [selected.id]: text })} />
        </div>
      ) : loading ? <p role="status" className="flex-1 px-4 py-10 text-center text-muted-foreground lg:pt-26">Reading messages</p>
        : !read ? <div className="flex-1"><Empty title="The messages could not be read."><button type="button" className={button + " mt-3"} onClick={() => void store.refresh()}>Refresh</button></Empty></div>
          : items.length || route.item ? <div className={place + (route.item ? "flex" : "hidden")}><div className="flex-1 lg:pt-16"><Gone state={state} route={route} next={items[0] ? toItem(items[0], route.project) : ""} /></div></div>
            : <div className="flex-1 lg:pt-16"><Nothing state={state} route={route} /></div>}
    </section>
  );
}
