// spec/app/index.md, "Story: Set up projects, accounts and domains"
import { Input } from "@autogtm/design-system";
import { type ReactNode, useState } from "react";
import type { ScreenProps } from "./Console.tsx";
import { DomainPanel } from "./DomainPanel.tsx";
import { toHome, toSetup } from "./route.ts";
import { type Binding, channelName, focusTitle, showOnMount, useReturnFocus, when } from "./screen.ts";
import { button, Choice, control, CopyButton, Details, Dot, Editor, Empty, Field, Panel, primary, quiet, Row } from "./ui.tsx";
import { type AccountRow, accountStamp, type Connection, type ProjectRow } from "./view.ts";

type ProjectProps = ScreenProps & { project: string };

const own: Binding = { "data-story": 'spec/app/index.md, "Story: Set up projects, accounts and domains"', "data-quint": "domainCheckable" };
const named: Binding = { "data-story": 'spec/app/index.md, "Story: Approve messages and answer replies"', "data-quint": "approvalReady" };
const page = "mx-auto w-full max-w-205 space-y-8 py-6 lg:py-10";
const logins = { ready: "Signed in", "needs-login": "Signed out", warming: "Warming up", unknown: "Not checked" } as const;
const isLogin = (value: string): value is AccountRow["login"] => value in logins;
const channels = ["email", "linkedin", "x", "instagram", "facebook", "tiktok", "reddit", "whatsapp", "sms"] as const;

const themes = [["system", "System"], ["light", "Light"], ["dark", "Dark"]] as const;
const savedTheme = () => themes.find(([id]) => document.documentElement.classList.contains(id))?.[0] ?? "system";

function Theme() {
  const [theme, setTheme] = useState(savedTheme);
  const change = (next: typeof theme) => {
    const { classList } = document.documentElement;
    classList.remove("dark", "light");
    if (next !== "system") classList.add(next);
    localStorage.setItem("color-scheme", next);
    document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", next === "system" ? "light dark" : next);
    setTheme(next);
  };
  return (
    <div>
      <p className="text-xs font-medium">Theme</p>
      <div role="group" aria-label="Theme" className="mt-1 inline-flex flex-wrap rounded-md border border-input">
        {themes.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={theme === id} onClick={() => change(id)}
            className={"min-h-9 rounded-md px-3 text-sm pointer-coarse:min-h-11 " + (theme === id ? "bg-secondary font-medium" : "text-muted-foreground hover:text-foreground")}>{label}</button>
        ))}
      </div>
    </div>
  );
}

function You({ store, state }: ScreenProps) {
  const operator = state.list?.operator ?? "";
  return (
    <Panel title="You">
      <div className="flex flex-wrap items-start gap-x-10 gap-y-4 px-4 lg:px-6">
        <form key={operator} autoComplete="off" onSubmit={event => {
          event.preventDefault();
          const name = new FormData(event.currentTarget).get("name");
          if (typeof name === "string" && !state.busy) void store.name(name);
        }}>
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-0 text-xs font-medium">Your name
              <Input {...named} name="name" required defaultValue={operator} maxLength={64} spellCheck={false} className={control} />
            </label>
            <button type="submit" className={operator ? button : primary} aria-disabled={!!state.busy}
              data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="approvalReady">{state.busy === "name" ? "Saving" : "Save name"}</button>
          </div>
          {operator ? null : <p className={quiet + " mt-1"}>Every decision is saved with this name.</p>}
        </form>
        <Theme />
      </div>
    </Panel>
  );
}

function AddProject({ store, state, onClose }: ScreenProps & { onClose: () => void }) {
  return (
    <Editor binding={own} title="Add a project" submit="Add project" busy={state.busy === "create"} onClose={onClose} onSave={read => {
      const [gmail, postalAddress] = [read("gmail"), read("postalAddress")];
      return store.create({
        name: read("name"), url: read("url"), offer: read("offer"), audience: read("audience"), goal: read("goal"),
        markets: read("markets").split(",").map(place => place.trim()).filter(Boolean), ...(gmail ? { gmail } : {}), ...(postalAddress ? { postalAddress } : {}),
      });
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
  );
}

function Projects({ store, state }: ScreenProps) {
  const projects = state.list?.projects ?? [];
  const [adding, setAdding] = useState(!projects.length);
  const focus = useReturnFocus();
  return (
    <Panel title="Projects" untitled={!projects.length} actions={adding ? null : (
      <button type="button" className={projects.length ? button : primary} ref={focus.opener("project")} onClick={() => { focus.returnTo("project"); setAdding(true); }}
        data-story='spec/app/index.md, "Story: Set up projects, accounts and domains"' data-quint="domainCheckable">Add a project</button>
    )}>
      {adding ? <AddProject store={store} state={state} onClose={() => setAdding(false)} /> : null}
      <ul>
        {projects.map(({ id, name, signedOut }) => (
          <li key={id}>
            <a href={toSetup(id)} className="flex min-h-12 items-center gap-3 px-4 py-2 hover:bg-secondary lg:px-6">
              <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
              {signedOut.length ? <span className="inline-flex items-center gap-1.5 text-xs text-destructive"><Dot tone="bad" />{signedOut.length} signed out</span> : null}
              <svg aria-hidden="true" viewBox="0 0 20 20" className="size-4 shrink-0 fill-none stroke-muted-foreground stroke-2"><path d="m8 5 5 5-5 5" /></svg>
            </a>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

const missing = ({ checks }: Connection) => [...new Set(checks.flatMap(check => check.settings.filter(item => item.state !== "configured").map(item => item.key)))];

const fails = ({ checks }: Connection) => checks.some(check => check.state === "check-setting");

function Service({ row }: { row: Connection }) {
  return (
    <li className="flex min-h-12 flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-2 lg:px-6">
      <span className="font-medium">{channelName(row.provider)}</span>
      {fails(row) ? <span className="inline-flex items-center gap-1.5 text-xs text-warn"><Dot tone="warn" />Not working</span> : null}
    </li>
  );
}

function Connections({ rows }: { rows: readonly Connection[] }) {
  const isSet = ({ checks }: Connection) => checks.some(check => check.state !== "missing");
  const connected = rows.filter(isSet);
  const rest = [...rows.filter(fails), ...rows.filter(row => !isSet(row))];
  return (
    <Panel title="Connections">
      {connected.length ? <ul>{connected.map(row => <Service key={row.provider} row={row} />)}</ul>
        : <p className="px-4 text-muted-foreground lg:px-6">No service is connected.</p>}
      {rest.length ? (
        <div className="px-4 lg:px-6">
          <Details label="Show missing settings">
            <p>Set the value on this computer, then start the console again.</p>
            <dl className="space-y-2 text-xs">
              {rest.map(row => (
                <div key={row.provider} className="grid gap-x-4 sm:grid-cols-4"><dt className="font-medium">{channelName(row.provider)}</dt>
                  <dd className="font-mono text-muted-foreground wrap-anywhere sm:col-span-3">{missing(row).join(", ")}</dd></div>
              ))}
            </dl>
          </Details>
        </div>
      ) : null}
    </Panel>
  );
}

function Fact({ label, value, copy = false }: { label: string; value: string | null; copy?: boolean }) {
  return value ? (
    <div className="flex min-w-0 flex-wrap items-center gap-x-4"><dt className="w-28 text-muted-foreground sm:w-36">{label}</dt>
      <dd className="flex min-w-0 flex-1 basis-40 items-center justify-between gap-3"><span className="min-w-0 wrap-anywhere">{value}</span>
        {copy ? <CopyButton value={value} label="Copy" name={"Copy the " + label.toLowerCase()} /> : null}</dd></div>
  ) : null;
}

function AccountForm({ store, state, project, row: latest, onClose }: ProjectProps & { row?: AccountRow; onClose: () => void }) {
  const [row] = useState(latest);
  const fixed = !!row && row.status !== "not enrolled";
  const [channel, setChannel] = useState(row?.channel ?? "email");
  return (
    <Editor binding={own} title={row ? "Edit " + row.sender : "Add an account"} submit="Save account" busy={state.busy === "account"} onClose={onClose} onSave={async read => {
      const [login, postalAddress] = [read("login"), read("postalAddress")];
      const saved = await store.saveAccount(project, {
        ...(row ? { id: row.id, seen: accountStamp(row) } : {}), channel: fixed ? row.channel : read("channel"), sender: read("sender"), profile: read("profile") || null, owner: read("owner") || null,
        vaultItem: read("vaultItem") || null, login: isLogin(login) ? login : "unknown",
        ...(postalAddress ? { postalAddress } : {}),
      });
      if (saved) onClose();
      return saved;
    }}>
      {fixed ? <Field binding={own} first label="Channel" name="channel" value={channelName(row.channel)} readOnly />
        : <Choice binding={own} first label="Channel" name="channel" value={channel} onChange={setChannel} options={[...new Set([row?.channel ?? "email", ...channels])].map(item => [item, channelName(item)])} />}
      <Field binding={own} label="Address or handle" name="sender" value={row?.sender} readOnly={fixed} />
      {channel === "email" ? <Field binding={own} wide label="Postal address for emails" name="postalAddress" value={row?.postalAddress ?? ""} required={!!row?.postalAddress}
        hint="At the end of each email. Needed before the first one" /> : null}
      <Field binding={own} label="Browser profile" name="profile" value={row?.profile ?? ""} required={false} hint="Use a different one for each project" />
      <Field binding={own} label="Password item" name="vaultItem" value={row?.vaultItem ?? ""} required={false} hint="Its name in your password manager, never the password" />
      <Field binding={own} label="Owner" name="owner" value={row?.owner ?? state.list?.operator ?? ""} required={false} list={state.views[project]?.owners} />
      <Choice binding={own} label="Sign-in" name="login" value={row?.login ?? "needs-login"} options={Object.entries(logins)} />
    </Editor>
  );
}

function Broken({ store, state, project, row, edit, onSign }: ProjectProps & { row: AccountRow; edit: ReactNode; onSign: () => void }) {
  const [saving, setSaving] = useState(false);
  const { id, channel, sender, profile, owner, vaultItem } = row;
  const signIn = async () => {
    if (state.busy) return;
    onSign();
    setSaving(true);
    await store.saveAccount(project, { id, channel, sender, profile, owner, vaultItem, login: "ready", seen: accountStamp(row) });
    setSaving(false);
  };
  return (
    <article aria-label={channelName(channel) + " " + sender} className="mx-4 mt-2 mb-4 space-y-4 rounded-panel border border-border p-4 lg:mx-6 lg:p-6">
      <div>
        <h3 className="flex items-center gap-2 text-base font-semibold"><Dot tone="bad" />{channelName(channel)} is signed out</h3>
        <p className="text-muted-foreground wrap-anywhere">{sender}</p>
      </div>
      <dl className="space-y-2">
        <Fact label="Browser profile" value={profile} copy />
        <Fact label="Password item" value={vaultItem} copy />
        <Fact label="Owner" value={owner} />
      </dl>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primary} aria-disabled={!!state.busy} onClick={() => void signIn()}
          data-story='spec/app/index.md, "Story: Set up projects, accounts and domains"' data-quint="domainCheckable">{saving ? "Saving" : "I signed in"}</button>
        {edit}
      </div>
    </article>
  );
}

function Accounts({ store, state, project, account }: ProjectProps & { account: string }) {
  const [editing, setEditing] = useState("");
  const [shown, setShown] = useState(account);
  const focus = useReturnFocus();
  const rows = state.setups[project]?.accounts;
  const held = !!state.list?.lockdown || state.list?.projects.some(row => row.id === project && row.paused);
  const close = () => setEditing("");
  const open = (key: string) => store.leave(() => { focus.returnTo(key); setShown(key); setEditing(key); });
  const edit = (id: string) => (
    <button type="button" className={button} ref={focus.opener(id)} onClick={() => open(id)}
      data-story='spec/app/index.md, "Story: Set up projects, accounts and domains"' data-quint="domainCheckable">Edit</button>
  );
  const item = (row: AccountRow) => {
    if (editing === row.id) return <AccountForm store={store} state={state} project={project} row={row} onClose={close} />;
    if (row.login === "needs-login") return <Broken store={store} state={state} project={project} row={row} edit={edit(row.id)} onSign={() => focus.returnTo("row:" + row.id)} />;
    const { id, channel, sender, status, login, dailyCap, warmupDay, postalAddress } = row;
    const silent = channel === "email" && !postalAddress;
    const warning = silent ? "Cannot send yet" : status === "paused" && !held ? "Paused" : "";
    return (
      <Row label={channelName(channel) + " " + sender} title={channelName(channel)} note={sender} startOpen={shown === id}
        status={warning ? <span className="inline-flex items-center gap-1.5 text-warn"><Dot tone="warn" />{warning}</span> : <span className="text-muted-foreground">{logins[login]}</span>}>
        {silent ? <p>Add a postal address before this mailbox sends.</p> : null}
        <dl className="space-y-2">
          <Fact label="Postal address" value={postalAddress} />
          <Fact label="Browser profile" value={row.profile} />
          <Fact label="Password item" value={row.vaultItem} />
          <Fact label="Owner" value={row.owner} />
          <Fact label="Daily limit" value={dailyCap ? String(dailyCap) + ", on day " + String(warmupDay) + " of warm-up" : null} />
        </dl>
        {edit(id)}
      </Row>
    );
  };
  return (
    <Panel title="Accounts" actions={editing === "new" ? null : (
      <button type="button" className={rows?.length === 0 ? primary : button} ref={focus.opener("new")} onClick={() => open("new")}
        data-story='spec/app/index.md, "Story: Set up projects, accounts and domains"' data-quint="domainCheckable">Add an account</button>
    )}>
      {editing === "new" ? <AccountForm store={store} state={state} project={project} onClose={close} /> : null}
      {rows?.length === 0 && !editing ? <p className="px-4 text-muted-foreground lg:px-6">No accounts yet. Add the mailbox this project sends from.</p> : null}
      <ul data-story='spec/engine/index.md, "Story: Freeze and isolate products"' data-quint="mayOwn">
        {rows?.map(row => <li key={row.id} tabIndex={-1} ref={focus.holder("row:" + row.id)}>{row.id === account ? <div ref={showOnMount}>{item(row)}</div> : item(row)}</li>)}
      </ul>
    </Panel>
  );
}

const roles: Partial<Record<string, string>> = {
  dispatcher: "Messages go out from this computer only.", observer: "This is a shared copy. Messages go out from another computer.",
};

function Sharing({ store, state, project }: ProjectProps) {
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
    <Details label="Share progress">
      <p>{roles[sync.role] ?? "Not shared yet."}{sync.snapshot ? " Last handoff " + when(sync.snapshot.asOf) + "." : ""}
        {sync.briefMatches === false ? " The other copy describes the project differently." : ""}</p>
      <div className="flex flex-wrap items-center gap-2">
        {sync.role === "observer" ? null : <button type="button" className={button} onClick={() => void store.share(project)}>{state.busy === "share" ? "Preparing" : "Prepare a handoff"}</button>}
        {sync.handoff ? <CopyButton value={sync.handoff} label="Copy handoff" /> : null}
        {sync.role === "dispatcher" ? null : (
          <label className={button + " cursor-pointer focus-within:outline-2 focus-within:outline-ring"}>Read a handoff file
            <Input type="file" accept="application/json,.json" className="sr-only" onChange={event => {
              void receive(event.target.files?.[0]);
              event.target.value = "";
            }} />
          </label>
        )}
      </div>
      {problem ? <p role="alert" className="text-destructive">{problem}</p> : null}
    </Details>
  );
}

function ProjectSetup({ store, state, row, account }: ScreenProps & { row: ProjectRow; account: string }) {
  const { id, name } = row;
  const shared = { store, state, project: id };
  const command = "pnpm gtm mcp --project " + id;
  return (
    <div className={page}>
      <h1 tabIndex={-1} ref={focusTitle} className="px-4 text-xl font-semibold outline-none lg:px-6"><a className="inline-flex min-h-9 items-center hover:underline pointer-coarse:min-h-11" href={toHome(row)}>{name}</a></h1>
      {state.setups[id]?.accounts ? <>
        <Accounts {...shared} account={account} />
        <DomainPanel {...shared} />
        <div className="px-4 lg:px-6">
          <Sharing {...shared} />
          <Details label="Connect an agent" startOpen={account === "agent"}>
            <div className="flex flex-wrap items-center gap-2"><code className="rounded-md bg-background px-2 py-1.5 font-mono text-xs wrap-anywhere">{command}</code><CopyButton value={command} label="Copy command" /></div>
          </Details>
        </div>
      </> : state.loading ? <p role="status" className="px-4 text-muted-foreground lg:px-6">Reading accounts</p> : null}
    </div>
  );
}

export function Setup({ store, state, project, account }: ProjectProps & { account: string }) {
  const row = state.list?.projects.find(item => item.id === project);
  if (row) return <ProjectSetup store={store} state={state} row={row} account={account} />;
  if (project) return <Empty title="This project is not here"><a className={button + " mt-4"} href={toSetup()}>See all projects</a></Empty>;
  return (
    <div className={page}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 lg:px-6">
        <h1 tabIndex={-1} ref={focusTitle} className="text-xl font-semibold outline-none">Setup</h1>
        <button type="button" className={button} aria-disabled={state.loading} onClick={() => { if (!state.loading) void store.refresh(); }}>{state.loading ? "Refreshing" : "Refresh"}</button>
      </div>
      <Projects store={store} state={state} />
      <You store={store} state={state} />
      {state.connections ? <Connections rows={state.connections} /> : null}
    </div>
  );
}
