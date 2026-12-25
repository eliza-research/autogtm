// spec/app/index.md, "Story: Browse the workspace"
import { Input } from "@autogtm/design-system";
import { useState } from "react";
import { binding, control, count, projectLink, selectClass, type Entry, type Listing, type LibraryFilters, type Project, decideProspect, libraryItem, libraryPage } from "./library.ts";
import { Filters, MarketFit, Resources, Result, StepGuide, Steps } from "./ProjectDashboard.tsx";
import { decisionNames, ProspectDecision, type DecideProspect } from "./ProspectDecision.tsx";
import { SegmentViews } from "./SegmentViews.tsx";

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
          <a key={project.product} {...binding} href={projectLink(project.product)}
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
      <p className="mt-2 text-base text-muted-foreground">Choose a project to open its dashboard, research and working files.</p>
      <div className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
        {projects.map((p) => (
          <a key={p.product} href={projectLink(p.product)} aria-label={p.name} {...binding}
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

function Reader({ item, query, heading }: { item: Entry; query: string; heading?: string }) {
  const [full, setFull] = useState(false);
  const excerpt = heading && item.text?.split(/(?=^## )/mu).find(part => part.startsWith("## " + heading + ":"));
  const size = 48000;
  const [chunk, setChunk] = useState(() => Math.floor(Math.max(0, item.text?.toLowerCase().indexOf(query.toLowerCase()) ?? 0) / size));
  const pages = item.text ? Math.ceil(item.text.length / size) : 0;
  return (
    <article aria-label="Record details" className="min-w-0 overflow-auto bg-card p-5 text-sm leading-relaxed wrap-anywhere lg:p-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-muted-foreground">{item.section} · {count(item.bytes)} bytes</span>
        {item.id > 0 ? <a {...binding} className={control} download="" href={"/api/console/library/" + encodeURIComponent(item.product) + "/" + item.id + "/download"}>Download</a> : null}
      </div>
      <h2 className="mt-4 text-xl font-semibold tracking-tight">{item.title}</h2>
      <p className="mt-2 mb-4 border-b border-border pb-4 font-mono text-xs text-muted-foreground">{item.source} / {item.path}</p>
      {excerpt ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <strong>Draft {heading} · For review only</strong>
          <button type="button" {...binding} className={control} onClick={() => setFull(!full)}>{full ? "Show draft" : "Show full file"}</button>
        </div>
      ) : null}
      {pages > 1 && (!excerpt || full) ? (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <button {...binding} className={control} type="button" disabled={!chunk} onClick={() => setChunk(chunk - 1)}>Previous part</button>
          <span>{count(chunk + 1)} of {count(pages)}</span>
          <button {...binding} className={control} type="button" disabled={chunk + 1 >= pages} onClick={() => setChunk(chunk + 1)}>Next part</button>
        </div>
      ) : null}
      {item.image ? <img src={item.image} alt={item.title} className="max-w-full" />
        : item.text === null ? <p>Download the original binary file to open it in a compatible app.</p>
        : item.format === "json" && pages === 1 ? <Fields text={item.text} />
        : <pre className="font-sans text-sm leading-relaxed whitespace-pre-wrap">{excerpt && !full ? excerpt : item.text.slice(chunk * size, (chunk + 1) * size)}</pre>}
      <p className="mt-6 font-mono text-xs text-muted-foreground">SHA-256 · {item.digest}</p>
    </article>
  );
}

interface BrowserProps {
  project: Project;
  initial: Listing;
  initialFilters?: LibraryFilters;
  initialQuery?: string;
  choose: (slug: string) => void;
}

function Browser({ project, initial, choose, initialFilters = { step: "fit" }, initialQuery = "" }: BrowserProps) {
  const [view, setView] = useState({ listing: initial, section: "", query: initialQuery, page: 1, filters: initialFilters });
  const [entry, setEntry] = useState<{ item: Entry; heading?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const { listing, section, page, query } = view;
  const filters = { ...view.filters, segment: initialFilters.segment, group: listing.scope?.group };
  const { dashboard } = listing;
  const step = dashboard ? filters.step ?? "fit" : "files";
  const offset = (page - 1) * 40;
  const opened = entry && listing.items.find(item => item.id === entry.item.id && item.review);
  const request = async (load: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setSaved("");
    try {
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not read the local ledger.");
    } finally {
      setBusy(false);
    }
  };
  const read = (id: number, heading?: string) => void request(async () => {
    const row = listing.items.find(item => item.id === id);
    const item = row?.inline ? { ...row, product: project.product, text: row.inline } : await libraryItem(project.product, id);
    setEntry({ item, heading });
  });
  const browse = (next: LibraryFilters, collection: string, q: string, number = 1) => void request(async () => {
    const result = await libraryPage(project.product, collection, q, number, next);
    setView({ listing: result, section: collection, query: q, page: number, filters: next });
  });
  const decide: DecideProspect = (item, decision) => void request(async () => {
    const { review } = item;
    if (!review) return;
    try {
      await decideProspect(project.product, review, decision);
      setEntry(null);
      setSaved(item.title + " · " + decisionNames[decision]);
    } finally {
      const reload = (number: number) => libraryPage(project.product, section, query, number, filters);
      const result = await reload(page);
      const last = Math.max(1, Math.ceil(result.total / 40));
      setView({ ...view, listing: page > last ? await reload(last) : result, page: Math.min(page, last) });
    }
  });
  return (
    <section aria-label={project.name} {...binding} className="mx-auto w-full max-w-6xl space-y-3 px-4 py-4 sm:space-y-4 sm:px-6 sm:py-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{project.name}</h1>
        <span className="text-xs text-muted-foreground">{dashboard?.asOf ? "Reviewed " + dashboard.asOf + " · " : ""}{project.url}</span>
      </div>
      {listing.indexStale ? <p role="alert">The project index needs a refresh. Using the project brief, prospect records and original files.</p> : null}
      {dashboard ? <>
        <Steps project={project} dashboard={dashboard} filters={filters} scope={listing.scope} />
        <SegmentViews product={project.product} filters={filters} dashboard={dashboard} scope={listing.scope} read={read} />
        <StepGuide product={project.product} dashboard={dashboard} filters={filters} />
        <Resources step={step} dashboard={dashboard} read={read} />
      </> : <p className="text-sm text-muted-foreground">{project.description}</p>}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {dashboard && step === "fit" ? <MarketFit product={project.product} dashboard={dashboard} read={read} slug={filters.segment} choose={choose} /> : listing.segmentMissing ? null : (
        <div className="rounded-xl border border-border bg-card">
          <form key={JSON.stringify([filters, section, query, page])} className="space-y-3 border-b border-border p-4"
            onSubmit={event => {
              event.preventDefault();
              const term = new FormData(event.currentTarget).get("q");
              if (typeof term === "string") browse(filters, section, term.trim());
            }}>
            <fieldset disabled={busy} className="flex min-w-0 flex-wrap gap-2">
              <Filters project={project} listing={listing} section={section} filters={filters}
                change={(next, collection) => browse(next, collection, next.angle === filters.angle ? query : "")} />
              <div className="flex min-w-0 flex-1 basis-72 gap-2">
                <Input type="search" aria-label="Search project" name="q" defaultValue={query} maxLength={240} {...binding}
                  className="min-w-0 flex-1 rounded-lg border border-input bg-background px-3 py-2 text-sm" placeholder={step === "files"
                    ? "Search titles, paths and file contents" : listing.scope ? "Search this list" : step === "targets" ? "Search targets and research" : "Search plans and asks"} />
                <button className={control} type="submit" {...binding}>Search</button>
              </div>
              <button className={control} type="button" {...binding} onClick={() => browse({ step, segment: filters.segment, group: listing.scope?.group }, "", "")}>Clear</button>
            </fieldset>
            {saved ? <p role="status" aria-label="Saved decision" className="text-sm font-medium">{saved}</p> : null}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span role="status" className="text-xs tabular-nums text-muted-foreground">{busy ? "Reading…" : listing.total
                ? count(offset + 1) + "–" + count(offset + listing.items.length) + " of " + count(listing.total) : "No matching items"}</span>
              <div className="flex gap-1">
                <button type="button" {...binding} className={control} disabled={busy || page === 1} onClick={() => browse(filters, section, query, page - 1)}>Previous</button>
                <button type="button" {...binding} className={control} disabled={busy || offset + listing.items.length >= listing.total}
                  onClick={() => browse(filters, section, query, page + 1)}>Next</button>
              </div>
            </div>
          </form>
          <ul className="divide-y divide-border">
            {listing.items.map(item => <Result key={item.id + ":" + item.source} scoped={!!listing.scope} item={item} dashboard={dashboard} read={read} busy={busy} decide={decide} />)}
          </ul>
        </div>
      )}
      {entry ? (
        <dialog className="fixed inset-0 m-auto max-h-[90dvh] w-[min(94vw,56rem)] rounded-xl border border-border bg-card text-foreground shadow-lg backdrop:bg-foreground/35"
          ref={node => { if (node && !node.open) node.showModal(); }} aria-label={entry.item.title} onClose={() => setEntry(null)}>
          <div className="sticky top-0 flex items-center justify-between gap-2 border-b border-border bg-card px-5 py-2">
            <strong>{project.name} · {entry.item.section}</strong>
            <form method="dialog"><button type="submit" className={control} {...binding}>Close</button></form>
          </div>
          {opened ? <div className="px-5 pt-4 lg:px-7">
            {error ? <p role="alert" className="mb-2 text-sm text-destructive">{error}</p> : null}
            <ProspectDecision item={opened} decide={decide} />
          </div> : null}
          <Reader key={entry.item.id} item={entry.item} query={query} heading={entry.heading} />
        </dialog>
      ) : null}
    </section>
  );
}

export function ProjectLibrary({ projects, selected, initial, filters, query }: {
  projects: readonly Project[];
  selected?: Project;
  initial?: Listing;
  filters?: LibraryFilters;
  query?: string;
}) {
  const [choice, setChoice] = useState<{ product: string; slug: string }>();
  const current = choice && choice.product === selected?.product ? { ...filters, segment: choice.slug } : filters;
  const choose = (slug: string) => {
    if (!selected) return;
    setChoice({ product: selected.product, slug });
    if (new URLSearchParams(location.search).get("library") === selected.product) {
      history.replaceState(history.state, "", projectLink(selected.product, { step: "fit", segment: slug }));
    }
  };
  return (
    <main data-hq-shell="" className="min-h-dvh bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
          <strong className="text-lg tracking-tight">AutoGTM</strong>
          <a href="?library" data-story='spec/app/index.md, "Story: Browse the workspace"' data-quint="home"
            className="text-sm font-medium hover:underline">All projects</a>
          {selected ? <select className={selectClass} aria-label="Project" {...binding} value={selected.product}
            onChange={event => location.assign(projectLink(event.currentTarget.value))}>
            {projects.map(p => <option key={p.product} value={p.product}>{p.name}</option>)}
          </select> : null}
          <span className="ml-auto rounded-full bg-ok-wash px-3 py-1 text-xs font-medium">Local · Nothing is sent</span>
          <a className={control} title="Open project-wide HQ" href={projectLink(selected?.product ?? "", current, true)} {...binding}>Open HQ</a>
        </div>
      </header>
      {selected && initial ? <Browser key={selected.product} choose={choose} project={selected} initial={initial} initialFilters={current} initialQuery={query} />
        : <Portfolio projects={projects} />}
    </main>
  );
}
