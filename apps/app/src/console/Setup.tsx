// spec/app/index.md, "Story: Set up projects, accounts and domains"
import { Input } from "@autogtm/design-system";
import { useState } from "react";
import type { ScreenProps } from "./Console.tsx";
import { DomainPanel } from "./DomainPanel.tsx";
import { toInbox, toProject, toSetup } from "./route.ts";
import { accountWords, channelName } from "./inbox-items.ts";
import { profileLink } from "./links.ts";
import { WebLink } from "./LinkText.tsx";
import { type Binding, useReturnFocus, when } from "./screen.ts";
import { button, Choice, control, CopyButton, Dot, Editor, Empty, Field, Panel, primary, quiet, type Tone } from "./ui.tsx";
import { type AccountRow, type AccountType, accountTypes } from "./view.ts";

const own: Binding = { "data-story": 'spec/app/index.md, "Story: Set up projects, accounts and domains"', "data-quint": "domainCheckable" };
const named: Binding = { "data-story": 'spec/app/index.md, "Story: Approve messages and answer replies"', "data-quint": "approvalReady" };
const logins: Record<AccountRow["login"], readonly [string, Tone]> = {
  ready: ["Signed in", "ok"], "needs-login": ["Sign in needed", "bad"], warming: ["Warming", "warn"], unknown: ["Sign-in not checked", "quiet"],
};
const channels = ["email", "linkedin", "x", "instagram", "facebook", "tiktok", "reddit", "whatsapp", "sms", "discord", "telegram", "github"] as const;
const guess = "guess";

function kindOf(choice: string, channel: string, sender: string): AccountType | null {
  if (choice !== guess) return accountTypes.find(kind => kind === choice) ?? null;
  if (!/@.+\./u.test(sender) || channel !== "email") return "social";
  return /@(?:gmail|googlemail)\.com$/iu.test(sender) ? "personal_gmail" : /@(?:proton\.me|protonmail\.com|pm\.me)$/iu.test(sender) ? "proton_mail" : "domain_email";
}

function Reviewer({ store, state }: ScreenProps) {
  const operator = state.list?.operator ?? "";
  return (
    <Panel title="Your name" note="Every decision is saved with this name. It is what you type, not a sign-in.">
      <form key={operator} autoComplete="off" className="flex max-w-md flex-wrap items-end gap-2 px-4 pb-4 lg:px-6" onSubmit={event => {
        event.preventDefault();
        const name = new FormData(event.currentTarget).get("name");
        if (typeof name === "string" && !state.busy) void store.name(name);
      }}>
        <label className="min-w-0 flex-1 text-xs font-medium">Short name
          <Input {...named} name="name" required defaultValue={operator} maxLength={64} pattern="[a-z][a-z0-9\-]{1,63}" title="2 to 64 lowercase letters, numbers or hyphens, starting with a letter"
            autoCapitalize="none" spellCheck={false} className={control} />
        </label>
        <button type="submit" className={operator ? button : primary}
          data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="approvalReady">{operator ? "Change" : "Save name"}</button>
      </form>
    </Panel>
  );
}

function AddProject({ store, state, open, onClose }: ScreenProps & { open: boolean; onClose: () => void }) {
  return open ? (
    <Editor binding={own} title="Add a project" submit="Add project" busy={state.busy === "create"} error={state.problem} onClose={onClose}
      note="This saves the offer and a first plan. It sends nothing and connects nothing." onSave={read => {
        const [gmail, postalAddress] = [read("gmail"), read("postalAddress")];
        void store.create({
          name: read("name"), url: read("url"), offer: read("offer"), audience: read("audience"), goal: read("goal"),
          markets: read("markets").split(",").map(place => place.trim()).filter(Boolean), ...(gmail ? { gmail } : {}), ...(postalAddress ? { postalAddress } : {}),
        }).then(done => { if (done) onClose(); });
      }}>
      <Field binding={own} first label="Name" name="name" placeholder="Field Notes" />
      <Field binding={own} label="Website" name="url" type="url" placeholder="https://fieldnotes.example" />
      <Field binding={own} label="Offer" name="offer" long={320} hint="What it does, in one or two sentences" />
      <Field binding={own} label="Who it is for" name="audience" long={320} />
      <Field binding={own} label="Goal" name="goal" hint="For example 5 pilots by June" />
      <Field binding={own} label="Places" name="markets" hint="Separate places with commas" />
      <Field binding={own} label="Sending mailbox" name="gmail" type="email" required={false} hint="Optional" />
      <Field binding={own} label="Postal address for emails" name="postalAddress" required={false} hint="Needed before the first email" />
    </Editor>
  ) : null;
}

function Sender({ row }: { row: AccountRow }) {
  const href = row.channel === "email" ? null : profileLink(row.channel, row.sender);
  return href ? <WebLink href={href} text={row.label ?? row.sender} /> : row.label ?? row.sender;
}

function Accounts({ store, state, project }: ScreenProps & { project: string }) {
  const [editing, setEditing] = useState("");
  const focus = useReturnFocus();
  const rows = state.setups[project]?.accounts;
  const close = () => setEditing("");
  const open = (key: string) => { focus.returnTo(key); setEditing(key); };
  const editor = (row?: AccountRow) => (
    <Editor binding={own} title={row ? "Edit " + row.sender : "Add an account"} submit="Save account" busy={state.busy === "account"} error={state.problem} onClose={close}
      note="Write the name of the password manager item, never the password." onSave={read => {
        const login = read("login");
        const [channel, sender] = [read("channel"), read("sender")];
        void store.saveAccount(project, {
          id: row?.id ?? read("id"), channel, sender, accountType: kindOf(read("accountType"), channel, sender), label: read("label") || null, notes: read("notes") || null, profile: read("profile") || null, owner: read("owner") || null,
          vaultItem: read("vaultItem") || null, login: login === "ready" || login === "needs-login" || login === "warming" ? login : "unknown",
        }).then(done => { if (done) close(); });
      }}>
      {row ? null : <Field binding={own} first label="Short ID" name="id" placeholder="sales-mail" />}
      <Choice binding={own} first={!!row} label="Channel" name="channel" value={row?.channel ?? "email"} options={[...new Set([row?.channel ?? "email", ...channels])].map(item => [item, channelName(item)])} />
      <Field binding={own} label="Address or handle" name="sender" value={row?.sender} />
      <Choice binding={own} label="Type of account" name="accountType" value={row?.accountType ?? guess} options={[[guess, "Choose from the address"], ...accountTypes.map(kind => [kind, accountWords[kind]] as const)]} />
      <Field binding={own} label="Label" name="label" value={row?.label ?? ""} required={false} hint="Optional, for example Launch desk" />
      <Field binding={own} label="Browser profile" name="profile" value={row?.profile ?? ""} required={false} hint="One profile for each project" />
      <Field binding={own} label="Owner" name="owner" value={row?.owner ?? state.list?.operator ?? ""} required={false} list={state.views[project]?.owners} />
      <Field binding={own} label="Password manager item" name="vaultItem" value={row?.vaultItem ?? ""} required={false} hint="The item name only" />
      <Choice binding={own} label="Sign-in" name="login" value={row?.login ?? "needs-login"} options={(["ready", "needs-login", "warming", "unknown"] as const).map(item => [item, logins[item][0]])} />
      <Field binding={own} label="Notes" name="notes" value={row?.notes ?? ""} required={false} wide hint="Optional. Never a password or code" />
    </Editor>
  );
  return (
    <Panel title="Accounts" note="Who sends, from which browser profile, and how healthy each one is."
      actions={editing === "new" ? null : <button type="button" className={button} ref={focus.opener("new")} onClick={() => open("new")}
        data-story='spec/app/index.md, "Story: Set up projects, accounts and domains"' data-quint="domainCheckable">Add an account</button>}>
      {editing === "new" ? editor() : null}
      {rows && !rows.length && !editing ? <Empty title="No accounts yet"><p>Add the mailbox and the profiles this project uses.</p></Empty> : null}
      <ul className="divide-y divide-border border-y border-border empty:hidden"
        data-story='spec/engine/index.md, "Story: Freeze and isolate products"' data-quint="mayOwn">
        {rows?.map(row => editing === row.id ? <li key={row.id}>{editor(row)}</li> : (
          <li key={row.id} className="grid gap-x-6 gap-y-1 px-4 py-3 lg:grid-cols-12 lg:px-6">
            <div className="min-w-0 lg:col-span-4"><p className="font-medium wrap-anywhere"><Sender row={row} /></p>
              <p className={quiet + " wrap-anywhere"}>{[row.label ? row.sender : "", channelName(row.channel), row.accountType ? accountWords[row.accountType] : "", row.id].filter(Boolean).join(" · ")}</p></div>
            <div className="min-w-0 text-xs lg:col-span-6">
              <p className="flex items-center gap-1.5"><Dot tone={logins[row.login][1]} />{logins[row.login][0]} · {row.status}{row.dailyCap ? " · up to " + String(row.dailyCap) + " a day · day " + String(row.warmupDay) : ""}</p>
              <p className="text-muted-foreground wrap-anywhere">{[row.profile ? "Profile " + row.profile : "No browser profile", row.owner ? "owner " + row.owner : "", row.vaultItem ? "password in " + row.vaultItem : ""].filter(Boolean).join(" · ")}</p>
              {row.notes ? <p className="text-muted-foreground wrap-anywhere">{row.notes}</p> : null}
            </div>
            <div className="lg:col-span-2 lg:text-right"><button type="button" className={button} ref={focus.opener(row.id)} onClick={() => open(row.id)}>Edit</button></div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Connections({ state }: { state: ScreenProps["state"] }) {
  return (
    <Panel title="Connections" note="What is set on this computer. Values are never shown. This page does not contact anyone.">
      <ul className="divide-y divide-border border-y border-border">
        {state.connections?.map(row => (
          <li key={row.provider} className="grid gap-1 px-4 py-3 lg:grid-cols-12 lg:px-6">
            <p className="font-medium lg:col-span-3">{row.provider}</p>
            <ul className="space-y-1 text-xs lg:col-span-9">
              {row.checks.map(check => (
                <li key={check.use}><span className="inline-flex items-center gap-1.5"><Dot tone={check.state === "configured" ? "ok" : check.state === "missing" ? "quiet" : "warn"} />
                  {check.use}: {check.state === "configured" ? "set" : check.state === "missing" ? "not set" : "check the setting"}</span>
                {check.state === "configured" ? null : <span className="text-muted-foreground"> {check.settings.filter(item => item.state !== "configured").map(item => item.key).join(", ")}</span>}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Sharing({ store, state, project }: ScreenProps & { project: string }) {
  const sync = state.setups[project]?.sync;
  const [problem, setProblem] = useState("");
  if (!sync) return null;
  const receive = async (file: File | undefined) => {
    if (!file) return;
    setProblem("");
    try {
      const snapshot: unknown = JSON.parse(await file.text());
      await store.receive(project, snapshot);
    } catch {
      setProblem("That file is not a handoff. Ask for a new one.");
    }
  };
  return (
    <Panel title="Work with others" note="Share decisions as a file. Only one ledger sends for each project.">
      <div className="space-y-3 px-4 pb-4 lg:px-6">
        <p>{sync.next}</p>
        <p className={quiet}>This ledger is the {sync.role || "only one"}.{sync.snapshot ? " Last handoff " + String(sync.snapshot.sequence) + ", " + when(sync.snapshot.asOf) + "." : " No handoff yet."}
          {sync.briefMatches === false ? " The other copy has a different brief." : ""}</p>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={button} onClick={() => void store.share(project)}>{state.busy === "share" ? "Preparing" : "Prepare a handoff"}</button>
          {sync.handoff ? <CopyButton value={sync.handoff} label="Copy handoff" /> : null}
          <label className={button + " cursor-pointer focus-within:outline-2 focus-within:outline-ring"}>Read a handoff file
            <Input type="file" accept="application/json,.json" className="sr-only" onChange={event => {
              void receive(event.target.files?.[0]);
              event.target.value = "";
            }} />
          </label>
        </div>
        {problem ? <p role="alert" className="text-destructive">{problem}</p> : null}
      </div>
    </Panel>
  );
}

export function Setup({ store, state, project }: ScreenProps & { project: string }) {
  const [adding, setAdding] = useState(false);
  const focus = useReturnFocus();
  const projects = state.list?.projects ?? [];
  const selected = project || projects[0]?.id || "";
  const command = "pnpm gtm mcp" + (selected ? " --project " + selected : "");
  return (
    <>
      <h1 className="px-4 pt-4 text-lg font-semibold lg:px-6">Setup</h1>
      <Reviewer store={store} state={state} />
      <Panel title="Projects" actions={adding ? null : <button type="button" className={projects.length ? button : primary} ref={focus.opener("project")}
        onClick={() => { focus.returnTo("project"); setAdding(true); }}
        data-story='spec/app/index.md, "Story: Set up projects, accounts and domains"' data-quint="domainCheckable">Add a project</button>}>
        <AddProject store={store} state={state} open={adding} onClose={() => setAdding(false)} />
        {projects.length ? (
          <div className="max-w-md px-4 pb-4 lg:px-6">
            <Choice binding={own} label="Show the setup of" value={selected} onChange={id => store.go(toSetup(id))} options={projects.map(row => [row.id, row.name])} />
            <p className="mt-2 flex gap-3"><a className="underline" href={toProject(selected)}>Open the project</a><a className="underline" href={toInbox(selected)}>Open its inbox</a></p>
          </div>
        ) : adding ? null : <Empty title="No projects yet" />}
      </Panel>
      {selected ? <>
        <Accounts key={"accounts" + selected} store={store} state={state} project={selected} />
        <DomainPanel key={"domains" + selected} store={store} state={state} project={selected} />
        <Sharing store={store} state={state} project={selected} />
      </> : null}
      <Connections state={state} />
      <Panel title="Let an agent help" note="An agent can research, review and simulate. It cannot approve, send, spend or lift a hold.">
        <div className="flex flex-wrap items-center gap-2 px-4 pb-6 lg:px-6"><code className="rounded-md bg-background px-2 py-1.5 font-mono text-xs wrap-anywhere">{command}</code><CopyButton value={command} label="Copy command" /></div>
      </Panel>
    </>
  );
}
