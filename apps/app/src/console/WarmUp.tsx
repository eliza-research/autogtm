// spec/engine/index.md, "Keep paid discovery and social review separate from delivery"
import { Input } from "@autogtm/design-system";
import { useState } from "react";
import { firstSentence, localDate } from "./messages.ts";
import type { PartProps } from "./Project.tsx";
import { toProject, toSetup } from "./route.ts";
import { type Binding, channelName, useReturnFocus, when, word } from "./screen.ts";
import type { ProspectSocialInput, ProspectSocialItem } from "./types.ts";
import { button, Choice, control, Details, Editor, Empty, Field, Hold, Panel, primary, quiet, Row } from "./ui.tsx";

type Kind = ProspectSocialItem["kind"];
const social: Binding = { "data-story": 'spec/engine/index.md, "Story: Run a local prospecting pipeline"', "data-quint": "prospectSocialReady" };
const channels = new Set(["linkedin", "facebook", "x", "instagram", "tiktok"]);
const words: Record<ProspectSocialItem["status"], string> = {
  proposed: "Check it first", reviewed: "Checked", skipped: "Skipped", pending: "Started", rehearsed: "Done", recorded: "Done",
};
const localMinute = (at: number) => localDate(at) + "T" + [new Date(at).getHours(), new Date(at).getMinutes()].map(part => String(part).padStart(2, "0")).join(":");
const link = (value: string) => value.startsWith("https://")
  ? <a className="underline wrap-anywhere" href={value} target="_blank" rel="noreferrer">{value}</a>
  : <span className="wrap-anywhere">{value}</span>;

export function WarmUp({ store, state, project, view, can }: PartProps) {
  const [editing, setEditing] = useState("");
  const [accountId, setAccountId] = useState("");
  const [kind, setKind] = useState<Kind>("follow");
  const focus = useReturnFocus();
  const items = state.social[project];
  const desk = state.desks[project];
  const reviewer = state.list?.operator ?? "";
  const accounts = desk?.accounts.filter(row => channels.has(row.channel) && !row.suspended && !row.takeover && row.dailyCap > 0 && row.warmupDay > 0) ?? [];
  const account = accounts.find(row => row.id === accountId) ?? accounts[0];
  const reach = view.people.filter(row => row.stage !== "Do not contact" && account && row.routes.includes(account.channel));
  const nobody = account ? "Nobody here has " + (/^[ix]/u.test(account.channel) ? "an " : "a ") + channelName(account.channel) + " profile yet." : "";
  const kinds: Kind[] = ["follow", "like", "comment", ...account?.channel === "linkedin" || account?.channel === "facebook" ? ["connect" as const] : []];
  const names = new Map(view.people.map(row => [row.contactId, row.name]));
  const close = () => setEditing("");
  const open = (key: string) => { focus.returnTo(key); setEditing(key); };
  const change = async (input: ProspectSocialInput) => {
    const done = await store.changeSocial(project, input);
    if (done) close();
    return done;
  };
  const busy = state.busy === "social";
  const editor = (item?: ProspectSocialItem) => (
    <Editor binding={social} title={item ? "Edit this step" : "Suggest a step"} submit="Save suggestion" busy={busy} onClose={close}
      note={item ? "It needs a new check after you save." : undefined} onSave={read => {
        const now = item?.kind ?? kind;
        const copy = { reason: read("reason"), observedAt: Date.parse(read("observedAt")), ...(now === "comment" ? { body: read("body") } : {}) };
        if (item) return change({ op: "edit", key: item.key, digest: item.digest, ...copy });
        if (!read("contactId")) return store.refuse(nobody);
        return account && change({
          op: "propose", accountId: account.id, kind, contactId: read("contactId"), campaign: read("campaign"), ...copy,
          ...(kind === "comment" || kind === "like" ? { post: read("post") } : {}),
        });
      }}>
      {item ? null : <>
        <Choice binding={social} first label="Your account" value={account?.id ?? ""} onChange={id => { setAccountId(id); setKind("follow"); }}
          options={accounts.map(row => [row.id, row.sender + " on " + channelName(row.channel)])} />
        {reach.length ? <Choice key={account?.channel} binding={social} label="Person" name="contactId" options={reach.map(row => [row.contactId, row.name + ", " + row.company])} />
          : <p className="self-end text-muted-foreground">{nobody}</p>}
        <Choice binding={social} label="What to do" value={kind} onChange={value => setKind(kinds.find(one => one === value) ?? "follow")} options={kinds.map(one => [one, word(one)])} />
        <Choice binding={social} label="Segment" name="campaign" value={view.segments.find(row => row.active)?.id} options={view.segments.map(row => [row.id, row.name])} />
        {kind === "comment" || kind === "like" ? <Field binding={social} label="Link to the post" name="post" type="url" wide /> : null}
      </>}
      <Field binding={social} first={!!item} label="Reason" name="reason" value={item?.reason} />
      <label className="block text-xs font-medium">When you saw it, within the last 24 hours
        <Input {...social} type="datetime-local" step="60" required name="observedAt" className={control}
          defaultValue={localMinute(item?.observedAt ?? view.asOf)} max={localMinute(view.asOf)} />
      </label>
      {(item?.kind ?? kind) === "comment" ? <Field binding={social} label="Comment, without links" name="body" value={item?.body} long={280} /> : null}
    </Editor>
  );
  const list = (rows: readonly ProspectSocialItem[]) => (
    <ul>
      {rows.map(item => {
        const { key, digest, profile, target, status } = item;
        const name = names.get(item.contactId) ?? item.contactId;
        const act = item.kind === "connect" ? "Connect" : word(item.kind);
        return (
          <li key={key} tabIndex={-1} ref={focus.holder("row:" + key)}>
            <Row label={act + " for " + name} title={name} note={act + " on " + channelName(item.channel)}
              status={<span className={status === "proposed" && !item.held ? "font-medium" : "text-muted-foreground"}>{status === "proposed" && item.holdReason && can(false) ? firstSentence(item.holdReason) : words[status]}</span>}>
              {editing === key ? <div className="-mx-4 lg:-mx-6">{editor(item)}</div> : <>
                {item.holdReason && (status !== "proposed" || can(false) && firstSentence(item.holdReason) !== item.holdReason) ? <Hold reason={item.holdReason} /> : null}
                <p>{item.reason}</p>
                {item.body ? <p className="max-w-prose border-l-2 border-border pl-3 whitespace-pre-wrap wrap-anywhere">{item.body}</p> : null}
                <p className="grid gap-1 text-xs"><span>To {link(target)}</span><span>From {profile}</span>{item.post ? <span>Post {link(item.post)}</span> : null}
                  <span className="text-muted-foreground">Seen {when(item.observedAt)}{item.reviewer && status !== "proposed" ? ", " + words[status].toLowerCase() + " by " + item.reviewer : ""}</span></p>
                {(status === "proposed" || status === "reviewed") && can(false) ? (
                  <div className="flex flex-wrap gap-2">
                    {reviewer && status === "proposed" && !item.held ? <button type="button" className={primary}
                      onClick={() => { focus.returnTo("row:" + key); void change({ op: "review", key, digest, profile, target, reviewer, sourceCurrent: true }); }}
                      data-story='spec/engine/index.md, "Story: Run a local prospecting pipeline"' data-quint="prospectSocialReady">I checked the page and the person</button> : null}
                    <button type="button" className={button} ref={focus.opener(key)} onClick={() => open(key)}
                      data-story='spec/engine/index.md, "Story: Run a local prospecting pipeline"' data-quint="prospectSocialReady">Edit</button>
                    {reviewer ? <button type="button" className={button} onClick={() => { focus.returnTo("row:" + key); void change({ op: "skip", key, digest, reviewer }); }}
                      data-story='spec/engine/index.md, "Story: Run a local prospecting pipeline"' data-quint="prospectSocialReady">Skip</button>
                      : <a className={button} href={toSetup()}>Add your name to check this</a>}
                  </div>
                ) : null}
              </>}
            </Row>
          </li>
        );
      })}
    </ul>
  );
  const adds = can(false) && accounts.length > 0 && view.people.length > 0 && editing !== "new";
  const add = (look: string) => (
    <button type="button" className={look} ref={focus.opener("new")} onClick={() => open("new")}
      data-story='spec/engine/index.md, "Story: Run a local prospecting pipeline"' data-quint="prospectSocialReady">Suggest a step</button>
  );
  const waits = items?.filter(row => ["proposed", "reviewed", "pending"].includes(row.status)) ?? [];
  const done = items?.filter(row => !waits.includes(row)) ?? [];
  return (
    <Panel untitled title="Warm up" actions={adds && items?.length ? add(button) : null}>
      {editing === "new" ? <div className="mb-4">{editor()}</div> : null}
      {items && !items.length && editing !== "new" ? (
        <Empty title="Nothing suggested"><p>Follow, like or comment before you email. You can skip this step.</p>
          {adds ? <div className="mt-4">{add(primary)}</div>
            : !view.people.length ? <a className={primary + " mt-4"} href={toProject(project, "companies")}>Go to Companies</a>
              : desk && !accounts.length ? <a className={primary + " mt-4"} href={toSetup(project)}>Add a social account</a> : null}</Empty>
      ) : null}
      {list(waits)}
      {done.length ? <div className="px-4 pt-6 lg:px-6"><Details label={String(done.length) + " done or skipped"}><div className="-mx-4 lg:-mx-6">{list(done)}</div></Details></div> : null}
      {items || !state.loading ? null : <p role="status" className={quiet + " px-4 py-10 text-center"}>Reading suggestions</p>}
    </Panel>
  );
}
