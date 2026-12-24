// spec/app/index.md, "Story: Browse the workspace"
import { Input } from "@autogtm/design-system";
import { useState } from "react";
import { type Entry, type Listing, type Project, libraryItem, libraryPage } from "./library.ts";

const count = (value: number) => value.toLocaleString("en-US");
const link = (product: string) => "?library=" + encodeURIComponent(product);
const control = "rounded-md border border-input bg-card px-3 py-2 text-sm font-medium hover:bg-secondary disabled:opacity-50";
const binding = { "data-story": 'spec/app/index.md, "Story: Browse the workspace"', "data-quint": "open" };

export function OpeningHq({ projects, product }: { projects: readonly Project[]; product?: string }) {
  const name = projects.find(project => project.product === product)?.name ?? product;
  return (
    <main data-hq-shell="" className="min-h-dvh bg-background px-5 py-12 text-foreground">
      <section className="mx-auto max-w-xl">
        <h1 className="text-2xl font-semibold tracking-tight">AutoGTM HQ</h1>
        <p role="status" className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
          <span aria-hidden="true" className="size-4 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin" />
          {name ? `Loading ${name} activity and approvals…` : "Checking the workspace and its audit history…"}
        </p>
        <a className="mt-8 block border-b border-border pb-3 text-sm font-medium hover:underline" href="?library"
          data-story='spec/app/index.md, "Story: Browse the workspace"' data-quint="home">Browse the project library ↗</a>
        {projects.map(project => (
          <a key={project.product} {...binding} href={link(project.product)}
            className="flex justify-between border-b border-border py-3 text-sm hover:underline">
            {project.name}<span className="tabular-nums text-muted-foreground">{count(project.total)} items</span>
          </a>
        ))}
      </section>
    </main>
  );
}

function Portfolio({ projects }: { projects: readonly Project[] }) {
  return (
    <section className="mx-auto max-w-6xl px-5 py-12">
      <h1 className="text-3xl font-semibold tracking-tight">Project library</h1>
      <p className="mt-2 text-base text-muted-foreground">Browse local records, source files and prior versions. Each project has its own search.</p>
      <div className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
        {projects.map((p) => (
          <a key={p.product} href={link(p.product)} aria-label={p.name} {...binding}
            className="group flex flex-col rounded-xl border border-border bg-card p-6 shadow-sm transition-colors hover:border-foreground">
            <span className="mb-5 text-xs font-medium tracking-wide text-muted-foreground">{p.url.replace(/^https?:\/\//u, "").replace(/\/$/u, "")}</span>
            <span className="flex justify-between gap-2 text-2xl font-semibold tracking-tight">{p.name}<span aria-hidden="true">↗</span></span>
            <span className="mt-3 mb-6 line-clamp-4 text-sm leading-relaxed text-muted-foreground">{p.description}</span>
            <span className="mt-auto flex items-center justify-between border-t border-border pt-4 text-sm tabular-nums">
              <strong>{count(p.total)} items</strong><span>{count(p.sections.length)} collections</span>
            </span>
          </a>
        ))}
      </div>
      {projects.length === 0 ? <p>No project material has been imported into this ledger.</p> : null}
    </section>
  );
}

function Fields({ text }: { text: string }) {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return <pre className="whitespace-pre-wrap">{text}</pre>;
  }
  if (typeof value !== "object" || !value || Array.isArray(value)) return <pre className="whitespace-pre-wrap">{text}</pre>;
  return (
    <dl className="divide-y divide-border">
      {Object.entries(value).map(([key, field]) => (
        <div key={key} className="grid gap-1 py-3 xl:grid-cols-3">
          <dt className="text-xs font-medium text-muted-foreground">{key.replaceAll("_", " ")}</dt>
          <dd className="whitespace-pre-wrap xl:col-span-2">{typeof field === "string" ? field || "—" : JSON.stringify(field, null, 2)}</dd>
        </div>
      ))}
    </dl>
  );
}

function Reader({ item }: { item: Entry }) {
  const [chunk, setChunk] = useState(0);
  const size = 48000;
  const pages = item.text ? Math.ceil(item.text.length / size) : 0;
  return (
    <article aria-label="Record details" className="min-w-0 overflow-auto bg-card p-5 text-sm leading-relaxed wrap-anywhere lg:p-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-muted-foreground">{item.section} · {count(item.bytes)} bytes</span>
        <a className={control} download="" href={"/api/console/library/" + encodeURIComponent(item.product) + "/" + item.id + "/download"}>Download</a>
      </div>
      <h2 className="mt-4 text-xl font-semibold tracking-tight">{item.title}</h2>
      <p className="mt-2 mb-4 border-b border-border pb-4 font-mono text-xs text-muted-foreground">{item.source} / {item.path}</p>
      {pages > 1 ? (
        <div className="mb-4 flex items-center gap-3">
          <button className={control} type="button" disabled={!chunk} onClick={() => setChunk(chunk - 1)}>Previous part</button>
          <span>{count(chunk + 1)} of {count(pages)}</span>
          <button className={control} type="button" disabled={chunk + 1 >= pages} onClick={() => setChunk(chunk + 1)}>Next part</button>
        </div>
      ) : null}
      {item.image ? <img src={item.image} alt={item.title} className="max-w-full" />
        : item.text === null ? <p>Download the original binary file to open it in a compatible app.</p>
        : item.format === "json" && pages === 1 ? <Fields text={item.text} />
        : <pre className="font-sans text-sm leading-relaxed whitespace-pre-wrap">{item.text.slice(chunk * size, (chunk + 1) * size)}</pre>}
      <p className="mt-6 font-mono text-xs text-muted-foreground">SHA-256 · {item.digest}</p>
    </article>
  );
}

interface BrowserProps {
  project: Project;
  initial: Listing;
}

function Browser({ project, initial }: BrowserProps) {
  const [view, setView] = useState({ listing: initial, section: "", query: "", page: 1 });
  const [entry, setEntry] = useState<Entry | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { listing, section, page, query } = view;
  const offset = (page - 1) * 40;
  const request = async (load: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not read the local ledger.");
    } finally {
      setBusy(false);
    }
  };
  const browse = (next: string, q = "", number = 1) => request(async () => {
    const result = await libraryPage(project.product, next, q, number);
    setView({ listing: result, section: next, query: q, page: number });
    setEntry(null);
  });
  return (
    <section aria-label={project.name} className="grid min-h-0 flex-1 lg:grid-cols-12">
      <aside className="overflow-y-auto border-r border-border p-4 lg:col-span-3">
        <h1 className="text-2xl font-semibold tracking-tight">{project.name}</h1>
        <p className="mt-1 mb-4 text-xs text-muted-foreground">{project.url}</p>
        <nav aria-label="Collections" className="flex gap-1 overflow-x-auto lg:flex-col">
          {[{ section: "", total: project.total }, ...project.sections].map((row) => (
            <button type="button" key={row.section} {...binding} disabled={busy} aria-pressed={row.section === section}
              onClick={() => void browse(row.section)}
              className="flex shrink-0 items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-sm hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground">
              <span>{row.section || "All items"}</span><span className="text-xs tabular-nums opacity-75">{count(row.total)}</span>
            </button>
          ))}
        </nav>
      </aside>
      <div className="flex min-h-0 flex-col border-r border-border bg-card lg:col-span-4">
        <form key={section} className="flex gap-2 p-4" onSubmit={(event) => {
          event.preventDefault();
          const q = new FormData(event.currentTarget).get("q");
          if (!busy && typeof q === "string") void browse(section, q.trim());
        }}>
          <Input type="search" aria-label="Search project" name="q" defaultValue={query} maxLength={240}
            className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm" placeholder={"Search " + (section || project.name)} />
          <button className={control} disabled={busy} type="submit">Search</button>
        </form>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 pb-3">
          <span role="status" className="text-xs tabular-nums text-muted-foreground">{busy ? "Reading…" : listing.total
            ? count(offset + 1) + "–" + count(offset + listing.items.length) + " of " + count(listing.total) : "No matching items"}</span>
          <div className="flex gap-1">
            <button type="button" className={control} disabled={busy || page === 1} onClick={() => void browse(section, query, page - 1)}>Previous</button>
            <button type="button" className={control} disabled={busy || offset + listing.items.length >= listing.total} onClick={() => void browse(section, query, page + 1)}>Next</button>
          </div>
        </div>
        {error ? <p role="alert" className="p-4 text-sm text-destructive">{error}</p> : null}
        <div key={JSON.stringify([page, section, query])} className="max-h-80 overflow-y-auto lg:max-h-none">
          {listing.items.map((item) => (
            <button type="button" key={item.id} {...binding} disabled={busy} aria-pressed={item.id === entry?.id}
              onClick={() => void request(async () => setEntry(await libraryItem(project.product, item.id)))}
              className="block w-full border-b border-border px-4 py-3 text-left hover:bg-muted aria-pressed:bg-secondary">
              <span className="block text-sm font-medium wrap-anywhere">{item.title}</span>
              <span className="mt-1 block truncate text-xs text-muted-foreground">{item.section} · {item.path}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="grid min-h-0 min-w-0 lg:col-span-5">
        {entry ? <Reader key={entry.id} item={entry} /> : (
          <div className="overflow-y-auto p-7">
            <p className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">Project brief</p>
            <h2 className="mt-3 text-2xl font-semibold tracking-tight">{section || project.name}</h2>
            <p className="mt-3 text-base leading-relaxed">{project.description}</p>
            <p className="mt-6 border-t border-border pt-4 text-sm text-muted-foreground">Choose an item to read its contents and source. Imported records are for review only.</p>
          </div>
        )}
      </div>
    </section>
  );
}

export function ProjectLibrary({ projects, selected, initial }: {
  projects: readonly Project[];
  selected?: Project;
  initial?: Listing;
}) {
  return (
    <main data-hq-shell="" className="flex min-h-dvh flex-col bg-background text-foreground lg:h-dvh">
      <header className="flex shrink-0 flex-wrap items-center gap-4 border-b border-border px-5 py-4">
        <strong className="text-lg tracking-tight">AutoGTM</strong>
        <a href="?library" data-story='spec/app/index.md, "Story: Browse the workspace"' data-quint="home"
          className="text-sm font-medium hover:underline">All projects</a>
        {selected ? projects.map((p) => (
          <a key={p.product} href={link(p.product)} {...binding} aria-current={p.product === selected.product ? "page" : undefined}
            className="rounded-md px-2 py-1 text-sm hover:bg-muted aria-current:bg-secondary aria-current:font-semibold">{p.name}</a>
        )) : null}
        <span className="ml-auto rounded-full bg-ok-wash px-3 py-1 text-xs font-medium">Local · Read only</span>
        <a className={control} href="?sharing">Share projects</a>
        <a className={control} href={"?hq=" + encodeURIComponent(selected?.product ?? "")} {...binding}>Open HQ</a>
      </header>
      {selected && initial ? <Browser key={selected.product} project={selected} initial={initial} /> : <Portfolio projects={projects} />}
    </main>
  );
}
