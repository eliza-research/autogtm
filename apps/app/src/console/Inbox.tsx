// spec/app/index.md, "Story: Approve messages and answer replies"
import { type KeyboardEvent, useState } from "react";
import { approvalReady, nextItem } from "../../gen/app.ts";
import type { ScreenProps } from "./Console.tsx";
import { ActivityActions, ActivityPane, Facts, stopNote, StopPane, ThreadActions, ThreadPane } from "./Copied.tsx";
import { Filter, Freshness } from "./Filter.tsx";
import { allFilters, type CommentItem, type DraftItem, filtered, type InboxItem, inboxItems, inOrder, type ReceiptItem, type ReplyItem } from "./inbox-items.ts";
import { LinkText, WebLink } from "./LinkText.tsx";
import { webLink } from "./links.ts";
import { NextStep } from "./NextStep.tsx";
import { readPost } from "./post.ts";
import { PostBody, Video } from "./Posts.tsx";
import { inboxTabs, type Route, toInbox, toProject, toSetup } from "./route.ts";
import { type Binding, focusOnMount, knownPages, useReturnFocus, when } from "./screen.ts";
import { button, CopyButton, danger, Dot, Editor, Empty, Field, Hold, primary, quiet } from "./ui.tsx";
import type { DraftDecision } from "./view.ts";

type InboxRoute = Extract<Route, { screen: "inbox" }>;
type Pane = "" | "skip" | "edit" | "step" | "report" | "stop";
const panes: readonly Pane[] = ["skip", "edit", "step", "stop"];
interface PaneProps extends ScreenProps { readonly pane: Pane; readonly setPane: (pane: Pane) => void; readonly after: () => void }

const approve: Binding = { "data-story": 'spec/app/index.md, "Story: Approve messages and answer replies"', "data-quint": "approvalReady" };
const outcome: Binding = { "data-story": 'spec/app/index.md, "Story: Approve messages and answer replies"', "data-quint": "clickOutcome" };

function ReplyPane({ store, state, item, pane, setPane, after }: PaneProps & { item: ReplyItem }) {
  const view = state.views[item.project];
  const { message } = item;
  const person = view?.people.find(row => row.contactId === message.contactId);
  const sent = view?.drafts.find(row => row.actionId === message.actionId);
  const account = state.desks[item.project]?.accounts.find(row => row.id === message.accountId);
  if (!view) return null;
  return (
    <>
      <div className="space-y-4">
        <Facts rows={[["From", item.title + (person?.company ? " · " + person.company : "")], ["Read in", account?.sender ?? message.accountId ?? "Unknown mailbox"],
          ["Received", when(message.at)], ["Looks like", message.type]]} />
        {message.text ? <LinkText text={message.text} />
          : <p className="text-muted-foreground">The text is not kept here. Read it in the mailbox above.</p>}
        <p><span className={quiet}>Suggested: </span>{message.next}</p>
        {sent ? <details><summary className="cursor-pointer text-xs font-medium">What they answered</summary>
          <p className="mt-2 rounded-md bg-background p-3 whitespace-pre-wrap wrap-anywhere">{sent.subject ? sent.subject + "\n\n" : ""}{sent.body}</p></details> : null}
      </div>
      {pane === "step" && message.contactId ? (
        <div className="-mx-4 mt-4 border-t border-border lg:-mx-8">
          <NextStep view={view} contactId={message.contactId} name={item.title} operator={state.list?.operator ?? ""} busy={state.busy === "change"} error={state.problem}
            submit="Mark answered" note="Answer from the mailbox first. Then say what happens next." onClose={() => setPane("")}
            onSave={step => void store.change(item.project, step, "Marked answered.").then(done => { if (done) after(); })} />
        </div>
      ) : null}
    </>
  );
}

function CommentPane({ item }: { item: CommentItem }) {
  const { comment } = item;
  const link = webLink(comment.threadUrl);
  return (
    <div className="space-y-4">
      <Facts rows={[["On", item.channel], ["Kind", comment.eventKind.replaceAll("_", " ")], ["Seen", when(comment.observedAt)]]} />
      <LinkText text={comment.redactedSnippet} />
      {comment.draftReply ? <div className="rounded-md bg-background p-3"><p className={quiet}>Suggested reply</p><p className="whitespace-pre-wrap wrap-anywhere">{comment.draftReply}</p></div>
        : <p className="text-muted-foreground">No reply is suggested.</p>}
      {link ? <WebLink href={link} text="Open the thread" /> : null}
    </div>
  );
}

function DraftPane({ store, state, item, pane, setPane, after }: PaneProps & { item: DraftItem }) {
  const { draft, project } = item;
  const view = state.views[project];
  const person = view?.people.find(row => row.contactId === draft.contactId);
  const row = view?.wave.find(one => one.contactId === draft.contactId);
  const text = draft.contactId ? undefined : readPost(draft.body);
  const asset = state.desks[project]?.assets.find(one => one.id === draft.asset);
  const replies = view?.messages.filter(one => one.actionId === draft.actionId) ?? [];
  const busy = state.busy.endsWith(":" + draft.actionId);
  const decide = (decision: DraftDecision, message: string) => void store.decide(project, decision, message).then(done => { if (done) after(); });
  return (
    <>
      <div className="space-y-4">
        <Facts rows={[person ? ["To", person.name + " · " + person.company] : ["Post on", draft.channel], ["From", draft.from ?? "No account chosen"],
          ...(draft.subject ? [["Subject", draft.subject] as const] : [])]} />
        {draft.state === "held" || draft.reason.startsWith("Check whether") ? <Hold reason={draft.reason} /> : null}
        {text ? <PostBody text={text} /> : <p className="whitespace-pre-wrap wrap-anywhere">{draft.body}</p>}
        {asset ? <Video asset={asset} /> : null}
        {replies.map(reply => <div key={reply.id} className="rounded-md bg-background p-3"><p className={quiet}>{reply.type} · {when(reply.at)}</p><p className="whitespace-pre-wrap wrap-anywhere">{reply.text || reply.next}</p></div>)}
        <p className={quiet}>{state.list?.projects.find(one => one.id === project)?.name} · {draft.campaign || "No campaign"} · made {when(draft.createdAt)}</p>
      </div>
      {pane === "skip" ? (
        <div className="-mx-4 mt-4 border-t border-border lg:-mx-8">
          <Editor binding={approve} title="Skip this message" submit="Skip it" busy={busy} error={state.problem} onClose={() => setPane("")}
            onSave={read => decide({ action: "skip", actionId: draft.actionId, reason: read("reason") }, "Skipped.")}>
            <Field binding={approve} first wide label="Why" name="reason" placeholder="Wrong person" />
          </Editor>
        </div>
      ) : null}
      {pane === "edit" && view ? (
        <div className="-mx-4 mt-4 border-t border-border lg:-mx-8">
          <Editor binding={approve} title="Edit this email" submit="Save as a new draft" busy={busy} error={state.problem} onClose={() => setPane("")}
            note="The old draft is skipped and a new one waits for approval. The pitch and ask come from the segment."
            onSave={read => {
              const [opener, source] = [read("opener"), read("source")];
              void store.decide(project, {
                action: "edit", actionId: draft.actionId, subject: read("subject"), ...(opener ? { opener } : {}), ...(source ? { source } : {}),
              }, "A new draft is ready to read.").then(done => { if (done) setPane(""); });
            }}>
            <Field binding={approve} first wide label="Subject" name="subject" value={draft.subject ?? ""} />
            {row?.pass === 2 ? null : <>
              <Field binding={approve} label="Opening sentence" name="opener" value={row?.opener ?? ""} long={240} required={false} hint="One true sentence, up to 240 characters, no link" />
              <Field binding={approve} wide label="Public page it comes from" name="source" type="url" required={false} list={knownPages(view, draft.contactId ?? "")} />
            </>}
          </Editor>
        </div>
      ) : null}
      {pane === "report" ? <Report store={store} state={state} item={item} setPane={setPane} after={after} /> : null}
    </>
  );
}

const answers = [["sent", "I sent it"], ["not-sent", "I did not send it"], ["not-sure", "Not sure"]] as const;

function Report({ store, state, item, setPane, after }: Omit<PaneProps, "pane"> & { item: DraftItem | ReceiptItem }) {
  const [answer, setAnswer] = useState<typeof answers[number][0] | "">("");
  const busy = state.busy === "report:" + item.id;
  const labels = { sent: "Link to it, or the receipt", "not-sent": "What stopped you", "not-sure": "What you saw" };
  return (
    <div className="mt-4 space-y-3" role="group" aria-label="What happened" tabIndex={-1} ref={focusOnMount}>
      <div className="flex flex-wrap gap-1.5">
        {answers.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={answer === id} className={button + (answer === id ? " bg-secondary" : "")} onClick={() => setAnswer(id)}
            data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="clickOutcome">{label}</button>
        ))}
        {answer ? null : <button type="button" className={button} onClick={() => setPane("")}>Cancel</button>}
      </div>
      {answer ? (
        <div className="-mx-4 border-t border-border lg:-mx-8">
          <Editor key={answer} binding={outcome} title={answers.find(([id]) => id === answer)?.[1] ?? ""} submit="Save" busy={busy} error={state.problem} onClose={() => setPane("")}
            note={answer === "not-sure" ? "Do not send it again. This person stays on hold until you find out." : answer === "not-sent" ? "This message is closed. Prepare a new one if you still want to write." : undefined}
            onSave={read => void store.decide(item.project, { action: "report", actionId: item.id, answer, evidence: read("evidence") }, "Saved.").then(done => { if (done) after(); })}>
            <Field binding={outcome} first wide label={labels[answer]} name="evidence" />
          </Editor>
        </div>
      ) : null}
    </div>
  );
}

function Actions({ store, state, item, pane, after, held, opener }: Omit<PaneProps, "setPane"> & {
  item: InboxItem; held: boolean; opener: (key: string) => { ref: (element: HTMLElement | null) => void; onClick: () => void };
}) {
  const named = !!state.list?.operator;
  if (pane) return null;
  const nameLink = named ? null : <a className={primary} href={toSetup()}>Add your name to decide</a>;
  if (item.kind === "reply") {
    return item.message.contactId ? <button type="button" className={primary} {...opener("step")}
      data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="replyWaits">Mark answered</button> : null;
  }
  if (item.kind === "thread") return <ThreadActions store={store} state={state} item={item} after={after} stop={opener("stop")} />;
  if (item.kind === "activity") return <ActivityActions store={store} state={state} item={item} />;
  if (item.kind === "comment") {
    const { comment } = item;
    const answer = (action: "approve" | "dismiss") => void store.answerComment(item.project, comment, action).then(done => { if (done) after(); });
    return nameLink ?? <>
      {comment.draftFingerprint && comment.draftReply && !held ? <button type="button" className={primary} onClick={() => answer("approve")}
        data-story='spec/engine/index.md, "Story: Review an action before release"' data-quint="approve">Approve reply</button> : null}
      <button type="button" className={button} onClick={() => answer("dismiss")}>No reply needed</button>
      <button type="button" className={danger} {...opener("stop")}
        data-story='spec/engine/index.md, "Story: Attribute replies and honor opt-outs"' data-quint="suppress">They asked to stop</button>
    </>;
  }
  if (item.kind === "receipt") {
    return nameLink ?? <button type="button" className={primary} {...opener("report")}
      data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="clickOutcome">Say what happened</button>;
  }
  const { draft, project } = item;
  if (draft.state === "sent") return null;
  if (nameLink) return nameLink;
  if (draft.state === "ready-to-click") {
    const text = draft.contactId ? undefined : readPost(draft.body);
    return <>
      {draft.claimed ? null : held ? null : <button type="button" className={primary} onClick={() => void store.decide(project, { action: "start", actionId: draft.actionId }, "Checked. Send it by hand now, then say what happened.")}
        data-story='spec/engine/index.md, "Story: Review an action before release"' data-quint="reserve">Start sending by hand</button>}
      {draft.claimed ? <button type="button" className={primary} {...opener("report")}
        data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="clickOutcome">Say what happened</button> : null}
      <CopyButton value={text?.post ?? draft.body} label="Copy text" />
      {draft.subject ? <CopyButton value={draft.subject} label="Copy subject" /> : null}
      {text?.firstReply ? <CopyButton value={text.firstReply} label="Copy first reply" /> : null}
      {draft.claimed ? null : <button type="button" className={button} {...opener("skip")}>Skip</button>}
    </>;
  }
  const ready = approvalReady(named, true, draft.state === "held" || held, true) && !state.busy;
  return <>
    <button type="button" className={primary} aria-disabled={!ready} onClick={() => {
      if (ready) void store.decide(project, { action: "approve", actionId: draft.actionId, subject: draft.subject, body: draft.body }, "Approved.").then(done => { if (done) after(); });
    }} data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="approvalReady">{state.busy === "approve:" + draft.actionId ? "Approving" : "Approve"}</button>
    {draft.contactId && draft.actionId.startsWith("prospect-") && !held ? <button type="button" className={button} {...opener("edit")}
      data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="approvalReady">Edit</button> : null}
    <button type="button" className={button} {...opener("skip")}
      data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="approvalReady">Skip</button>
  </>;
}

function Detail({ store, state, item, after, back, close }: ScreenProps & { item: InboxItem; after: () => void; back: string; close: () => void }) {
  const [pane, setPane] = useState<Pane>("");
  const focus = useReturnFocus();
  const { list } = state;
  const held = !!list?.lockdown || !!list?.projects.find(row => row.id === item.project)?.paused;
  const shared = { store, state, pane, setPane, after };
  const opener = (key: string) => ({ ref: focus.opener(key), onClick: () => { focus.returnTo(key); setPane(panes.find(name => name === key) ?? "report"); } });
  const stop = () => {
    const saved = item.kind === "thread" ? store.changeThread(item.project, { op: "stop", id: item.id }, "")
      : item.kind === "comment" ? store.answerComment(item.project, item.comment, "stop") : Promise.resolve(false);
    void saved.then(done => { if (done) after(); });
  };
  return (
    <article aria-label={item.title} tabIndex={-1} ref={focusOnMount} className="flex min-h-0 min-w-0 flex-1 flex-col outline-none">
      <header className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-3 lg:px-8">
        <a className={button + " lg:hidden"} href={back}>Back</a>
        <div className="mr-auto min-w-0"><h2 className="truncate font-semibold">{item.title}</h2><p className={quiet + " truncate"}>{item.channel} · <a className="underline" href={toProject(item.project)}>{list?.projects.find(row => row.id === item.project)?.name}</a></p></div>
        <button type="button" className={button + " hidden min-w-9 lg:inline-flex"} aria-label="Close message" title="Close (Esc)" onClick={close}>×</button>
      </header>
      <div className="min-h-0 flex-1 px-4 py-4 lg:overflow-y-auto lg:px-8">
        <div className="max-w-3xl">
          {item.kind === "reply" ? <ReplyPane {...shared} item={item} /> : item.kind === "comment" ? <CommentPane item={item} />
            : item.kind === "thread" ? <ThreadPane store={store} state={state} item={item} /> : item.kind === "activity" ? <ActivityPane item={item} />
            : item.kind === "draft" ? <DraftPane {...shared} item={item} />
              : <><Hold reason={item.line} />{pane === "report" ? <Report {...shared} item={item} /> : null}</>}
          {pane === "stop" ? <StopPane who={item.title} busy={!!state.busy} note={item.kind === "comment" ? "They go on the stop list, and the comment is closed without a reply." : stopNote} onStop={stop} onClose={() => setPane("")} /> : null}
        </div>
      </div>
      <div className="sticky bottom-0 flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-card px-4 py-3 empty:hidden lg:px-8">
        <Actions {...shared} item={item} held={held} opener={opener} />
        {held && item.kind === "draft" && item.draft.state !== "sent" ? <span className="text-xs text-warn">{list?.lockdown ? "Everything is stopped." : "This project is paused."}</span> : null}
        {item.kind === "draft" && item.draft.state === "to-approve" ? <span className={quiet + " ml-auto hidden lg:inline"}>j and k move · a approves · s skips</span> : null}
        {item.kind === "thread" && !pane ? <span className={quiet + " ml-auto hidden lg:inline"}>j and k move · e seen · w waiting</span> : null}
      </div>
    </article>
  );
}

const place = (item: InboxItem) => item.kind !== "thread" || item.place === "reply";
const bad = (item: InboxItem) => item.kind === "receipt" || item.line.startsWith("Check whether") || item.kind === "thread" && item.place === "reply" && item.thread.status === "closed_stop";
const tone = (item: InboxItem) => bad(item) ? "bad"
  : item.kind === "draft" && item.draft.state === "held" || item.kind === "thread" && place(item) && item.thread.priority === "urgent" ? "warn"
    : item.kind === "activity" || item.kind === "draft" && item.draft.state === "sent" || !place(item) ? "quiet" : "ok";
const page = 100;

export function Inbox({ store, state, route }: ScreenProps & { route: InboxRoute }) {
  const { list, views, desks, copied, loading } = state;
  const [filters, setFilters] = useState(allFilters);
  const [closed, setClosed] = useState("");
  const [shown, setShown] = useState(page);
  const focus = useReturnFocus();
  const { tab } = route;
  const projects = (list?.projects ?? []).filter(row => !row.error && (!route.project || row.id === route.project));
  const lists = new Map(inboxTabs.map(([id]) => [id, inOrder(id, projects.flatMap(row => {
    const view = views[row.id];
    return view ? inboxItems(id, view, desks[row.id]?.metaCua?.triageItems ?? [], copied[row.id]) : [];
  }))]));
  const all = lists.get(tab) ?? [];
  const items = filtered(tab, all, filters);
  const index = Math.max(0, items.findIndex(row => row.id === (route.item || closed)));
  const wide = !!closed && !route.item;
  const selected = wide ? undefined : (route.item ? all.find(row => row.id === route.item) : undefined) ?? items.at(index);
  const show = (position: number) => {
    const item = items[position];
    if (item) store.go(toInbox(route.project, tab, item.id));
  };
  const after = () => {
    const rest = items.filter(item => item !== selected);
    store.go(toInbox(route.project, tab, rest[nextItem(index, rest.length)]?.id));
  };
  const back = toInbox(route.project, tab);
  const close = () => {
    if (!selected) return;
    focus.returnTo(selected.id);
    setClosed(selected.id);
    store.go(back);
  };
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat || event.nativeEvent.isComposing) return;
    const { target } = event;
    if (!(target instanceof HTMLElement) || target.matches("input, textarea, select") || event.key === "Escape" && target.closest("form")) return;
    const label = ({ a: "Approve", s: "Skip", e: "Mark seen", w: "Waiting on them" } as Partial<Record<string, string>>)[event.key];
    if (event.key === "j") show(Math.min(index + 1, items.length - 1));
    else if (event.key === "k") show(Math.max(index - 1, 0));
    else if (event.key === "Escape") close();
    else if (label) event.currentTarget.querySelectorAll("button").forEach(node => { if (node.textContent === label) node.click(); });
    else return;
    event.preventDefault();
  };
  const waits = (id: typeof tab) => id === "activity" ? 0 : lists.get(id)?.filter(place).length;
  const only = projects.length === 1 ? projects[0] : undefined;
  const practice = tab === "reply" && only?.simulated && copied[only.id]?.threads.length === 0;
  const empty = all.length && tab !== "reply" ? "Nothing matches these filters"
    : { reply: filters.show === "reply" && !filters.query && !filters.channel ? "No replies wait" : "Nothing matches these filters", approve: "Nothing to approve", click: "Nothing to send by hand",
        sent: "Nothing is confirmed as sent yet", activity: "No mail or posts are copied yet" }[tab];
  return (
    <section aria-label="Inbox" className="flex min-h-0 min-w-0 flex-1 flex-col lg:flex-row" onKeyDown={keys}>
      <div className={"min-h-0 min-w-0 flex-col border-b border-border lg:flex lg:border-b-0 " + (wide ? "lg:flex-1 " : "shrink-0 lg:w-104 lg:border-r ") + (route.item && selected ? "hidden" : "flex")}>
        <div className="flex items-center justify-between gap-2 px-4 pt-3">
          <h1 className="text-lg font-semibold">Inbox</h1>
          <label className="text-xs"><span className="sr-only">Project</span>
            <select value={route.project} className="min-h-9 max-w-44 rounded-md border border-input bg-card px-2 text-sm" onChange={event => store.go(toInbox(event.target.value, tab))}
              data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="inboxList">
              <option value="">All projects</option>
              {list?.projects.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
            </select>
          </label>
        </div>
        <nav aria-label="Inbox lists" className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-2">
          {inboxTabs.map(([id, label]) => (
            <a key={id} href={toInbox(route.project, id)} aria-current={id === tab ? "page" : undefined}
              className={"inline-flex min-h-10 shrink-0 items-center gap-1 border-b-2 px-2 text-xs " + (id === tab ? "border-foreground font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}
              data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="inboxList">
              {label}{waits(id) ? <span className="tabular-nums">{waits(id)}</span> : null}</a>
          ))}
        </nav>
        {tab === "reply" || tab === "activity" ? <Filter tab={tab} items={all} filters={filters} onChange={next => { setFilters(next); setShown(page); if (route.item) store.go(back); }} /> : null}
        {tab === "activity" ? <Freshness projects={projects} copied={copied} /> : null}
        <ul className="min-h-0 flex-1 divide-y divide-border lg:overflow-y-auto">
          {items.slice(0, Math.max(shown, index + 1)).map((item, position) => (
            <li key={item.project + item.id}>
              <a href={toInbox(route.project, tab, item.id)} aria-current={position === index && !wide ? "true" : undefined} ref={focus.opener(item.id)}
                className={"block px-4 py-2.5 hover:bg-secondary " + (position === index && !wide ? "lg:bg-secondary" : "")}>
                <span className="flex items-center gap-2"><Dot tone={tone(item)} />
                  <span className="truncate font-medium">{item.title}</span><span className={quiet + " ml-auto shrink-0"}>{item.channel}</span></span>
                <span className={quiet + " mt-0.5 block truncate pl-4"}>{item.line}</span>
                {item.kind === "thread" || item.kind === "activity" ? <span className={quiet + " mt-0.5 block truncate pl-4"}>{[item.note, when(item.at)].filter(Boolean).join(" · ")}</span> : null}
              </a>
            </li>
          ))}
          {items.length > Math.max(shown, index + 1) ? <li className="px-4 py-3"><button type="button" className={button} onClick={() => setShown(shown + page)}>Show more</button></li> : null}
        </ul>
        {wide && !items.length ? <Empty title={empty} /> : null}
      </div>
      {selected ? (
        <div className={"min-h-0 min-w-0 flex-1 lg:flex " + (route.item ? "flex" : "hidden")}>
          <Detail key={selected.project + selected.id} store={store} state={state} item={selected} after={after} back={back} close={close} />
        </div>
      ) : wide ? null : loading && !projects.every(row => views[row.id]) ? <p role="status" className="flex-1 px-4 py-10 text-center text-muted-foreground">Reading messages</p>
        : <div className="flex-1"><Empty title={empty}>
            {tab === "activity" && !all.length ? <p>Ask your agent to copy the mail and posts of this project. Nothing is sent.</p> : null}
            {practice && only ? <button type="button" className={button} aria-disabled={!!state.busy} data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="threadList"
              onClick={() => void store.changeThread(only.id, { op: "practice" }, "Practice threads added.")}>Add practice threads</button> : null}
          </Empty></div>}
    </section>
  );
}
