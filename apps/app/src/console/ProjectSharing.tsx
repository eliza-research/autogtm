// spec/engine/sync.md, "Story: Share a project between computers"
import { Input } from "@autogtm/design-system";
import { type FormEvent, useState } from "react";
import { selectClass } from "./library.ts";
import { type SharingProject, joinProject, revealKey, shareProject, sharingProjects, syncProject } from "./sharing.ts";

const control = "rounded-md border border-input bg-card px-3 py-2 text-sm font-medium hover:bg-secondary disabled:opacity-50";
type Shared = Extract<SharingProject, { shared: true }>;

const invite = ({ id, server }: Shared, key: string) =>
  ["Join my AutoGTM project.", "Project ID: " + id, "Secret key: " + key,
    ...(server === "https://autogtm.xyz" ? [] : ["Server: " + server])].join("\n");

function Details({ project, busy, run }: { project: Shared; busy: boolean; run: (work: () => Promise<string>) => void }) {
  const [key, setKey] = useState("");
  const missing = project.key === "missing";
  return (
    <>
      <dl className="mt-4 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
        <dt className="text-muted-foreground">Project ID</dt>
        <dd className="font-mono wrap-anywhere sm:col-span-3">{project.id}</dd>
        <dt className="text-muted-foreground">Secret key</dt>
        <dd className="font-mono wrap-anywhere sm:col-span-3">{key || (missing ? "Not on this computer. Add the project again with its key." : "Hidden")}</dd>
        <dt className="text-muted-foreground">Server</dt>
        <dd className="wrap-anywhere sm:col-span-3">{project.server.replace(/^https:\/\//u, "")}</dd>
        <dt className="text-muted-foreground">Last synced</dt>
        <dd className="sm:col-span-3">{new Date(project.syncedAt).toLocaleString()}</dd>
        <dt className="text-muted-foreground">Sending</dt>
        <dd className="sm:col-span-3">{project.sends ? "This computer sends the messages." : "Another computer sends. You can edit records and suggest messages."}</dd>
      </dl>
      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" className={control} disabled={busy} data-story='spec/engine/sync.md, "Story: Share a project between computers"' data-quint="mergedRecord" onClick={() => run(async () => {
          const { received, removed, sent } = await syncProject(project.productId);
          return received || removed || sent ? `Synced. ${received} received, ${removed} removed.` : "Already up to date.";
        })}>Sync now</button>
        <button type="button" className={control} disabled={busy || missing} data-story='spec/engine/sync.md, "Story: Share a project between computers"' data-quint="shownKey" onClick={() => {
          if (key) return setKey("");
          return run(async () => {
            setKey(await revealKey(project.productId));
            return "Anyone with this ID and key can read and change the project.";
          });
        }}>{key ? "Hide key" : "Show key"}</button>
        {key ? <button type="button" className={control} onClick={() => run(async () => {
          await navigator.clipboard.writeText(invite(project, key));
          return "Invitation copied. Send it privately, or paste it to an agent.";
        })}>Copy invitation</button> : null}
      </div>
    </>
  );
}

export function ProjectSharing({ initial }: { initial: readonly SharingProject[] }) {
  const [projects, setProjects] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState({ text: "", failed: false });
  const perform = async (work: () => Promise<string>) => {
    setBusy(true);
    setNotice({ text: "", failed: false });
    try {
      const text = await work();
      setProjects(await sharingProjects());
      setNotice({ text, failed: false });
    } catch (reason) {
      setNotice({ text: reason instanceof Error ? reason.message : "This did not finish. Try again.", failed: true });
    } finally {
      setBusy(false);
    }
  };
  const run = (work: () => Promise<string>) => { void perform(work); };
  const join = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const read = (name: string) => { const value = values.get(name); return typeof value === "string" ? value.trim() : ""; };
    run(async () => {
      const added = await joinProject(read("id"), read("key"), read("server"));
      form.reset();
      return added + " is on this computer and in step.";
    });
  };
  return (
    <main data-hq-shell="" className="min-h-dvh bg-background text-foreground">
      <header className="flex flex-wrap items-center gap-4 border-b border-border px-5 py-4">
        <strong className="text-lg tracking-tight">AutoGTM</strong>
        <a href="?library" className="text-sm font-medium hover:underline">All projects</a>
        <span aria-current="page" className="text-sm font-semibold">Sharing</span>
        <a className={control + " ml-auto"} href="?hq">Open HQ</a>
      </header>
      <div className="mx-auto max-w-4xl px-5 py-10">
        <h1 className="text-3xl font-semibold tracking-tight">Share projects</h1>
        <p className="mt-2 text-base text-muted-foreground">Work on the same project from several computers. Records are encrypted before they leave this one.</p>
        <p role={notice.failed ? "alert" : "status"} className="mt-4 min-h-6 text-sm font-medium">{busy ? "Working…" : notice.text}</p>
        <div className="mt-4 grid gap-5">
          {projects.map(project => (
            <section key={project.productId} aria-label={project.name} className="rounded-xl border border-border bg-card p-6">
              <h2 className="text-xl font-semibold tracking-tight">{project.name}</h2>
              {project.shared ? <Details project={project} busy={busy} run={run} /> : (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm text-muted-foreground">Only on this computer.</p>
                  <button type="button" className={control} disabled={busy} data-story='spec/engine/sync.md, "Story: Share a project between computers"' data-quint="recordShared" onClick={() => run(async () => {
                    await shareProject(project.productId);
                    return project.name + " is shared. Show its key to invite someone.";
                  })}>Share project</button>
                </div>
              )}
            </section>
          ))}
          <form aria-label="Add a shared project" className="grid gap-4 rounded-xl border border-border bg-card p-6" onSubmit={join}>
            <h2 className="text-xl font-semibold tracking-tight">Add a shared project</h2>
            <label className="grid gap-1 text-sm font-medium">Project ID<Input className={selectClass} name="id" required autoComplete="off" spellCheck={false} /></label>
            <label className="grid gap-1 text-sm font-medium">Secret key<Input className={selectClass} name="key" type="password" required autoComplete="off" /></label>
            <label className="grid gap-1 text-sm font-medium">Server, if not autogtm.xyz<Input className={selectClass} name="server" autoComplete="off" spellCheck={false} /></label>
            <button type="submit" className={control + " justify-self-start"} disabled={busy} data-story='spec/engine/sync.md, "Story: Share a project between computers"' data-quint="mayJoin">Add project</button>
          </form>
        </div>
      </div>
    </main>
  );
}
