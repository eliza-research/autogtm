// spec/app/index.md, "Story: Browse the workspace"
import { useRef } from "react";
import { binding, control, count, decisions, projectLink, selectClass, type Dashboard, type LibraryFilters, type Listing, type Project } from "./library.ts";
import { decisionNames, ProspectDecision, type DecideProspect } from "./ProspectDecision.tsx";

const primary = "inline-flex items-center justify-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-85";
const label = "mb-1 block text-xs font-semibold text-muted-foreground";
const audience = (key: string) => !key ? "All markets" : key === "cross" ? "Cross-market" : key.replaceAll("-", " ").replace(/^./u, s => s.toUpperCase());
type Step = NonNullable<LibraryFilters["step"]>;
type ReadSource = (id: number, heading?: string) => void;

export function Steps({ project, dashboard, filters, scope }: {
  project: Project; dashboard: Dashboard; filters: LibraryFilters; scope?: Listing["scope"];
}) {
  const total = (key: "targets" | "outreach") => count(dashboard.angles.reduce((n, row) => n + row[key], 0));
  const scoped = (key: "targets" | "plans", text: string) => scope ? count(scope.counts[key]) + " " + text : "Selected segment";
  const steps = [
    ["fit", "Market fit", count(dashboard.segments.length) + " segments"],
    ["targets", "Find customers", filters.segment ? scoped("targets", "targets") : total("targets") + " research rows"],
    ["outreach", "Outreach", filters.segment ? scoped("plans", "plans") : total("outreach") + " plans"],
    ["files", "All files", count(project.total) + " items"],
  ] as const;
  return (
    <nav aria-label="Project views" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {steps.map(([key, name, text], index) => (
        <a key={key} {...binding} href={projectLink(project.product, { ...filters, step: key, group: key === filters.step ? filters.group : "" })}
          aria-current={filters.step === key ? "page" : undefined}
          className="flex min-w-0 items-center gap-2 rounded-xl border border-border bg-card p-2.5 hover:border-foreground/50 aria-[current=page]:border-primary aria-[current=page]:bg-primary aria-[current=page]:text-primary-foreground sm:p-4">
          <span aria-hidden="true" className="shrink-0 font-mono text-xs sm:grid sm:size-7 sm:place-items-center sm:rounded-lg sm:border sm:border-current/20">{key === "files" ? "⌕" : "0" + (index + 1)}</span>
          <span><strong className="block text-sm font-semibold">{name}</strong><span className="text-xs tabular-nums opacity-80">{text}</span></span>
        </a>
      ))}
    </nav>
  );
}

function Sources({ dashboard, paths, read }: { dashboard: Dashboard; paths: readonly string[]; read: ReadSource }) {
  return (
    <div className="flex flex-wrap gap-2">
      {paths.map(path => {
        const source = dashboard.sources.find(s => s.path === path);
        return source ? (
          <button key={path} type="button" {...binding} onClick={() => read(source.id)}
            className="rounded-md border border-border bg-card px-2 py-1.5 text-left text-xs wrap-anywhere hover:bg-secondary">{path} ↗</button>
        ) : <span key={path} className="text-xs text-muted-foreground wrap-anywhere">{path} unavailable</span>;
      })}
    </div>
  );
}

export function Resources({ step, dashboard, read }: { step: Step; dashboard: Dashboard; read: ReadSource }) {
  if (step === "files" || !dashboard.resources[step].length) return null;
  return (
    <details className="rounded-lg border border-border bg-muted/60 px-4 py-3">
      <summary className="cursor-pointer text-sm font-medium" {...binding}>Working files · {dashboard.resources[step].length}</summary>
      <div className="mt-3"><Sources dashboard={dashboard} paths={dashboard.resources[step]} read={read} /></div>
    </details>
  );
}

export function MarketFit({ product, dashboard, read, slug, choose }: {
  product: string; dashboard: Dashboard; read: ReadSource; slug?: string; choose: (slug: string) => void;
}) {
  const detailRef = useRef<HTMLElement>(null);
  const segment = slug ? dashboard.segments.find(s => s.slug === slug) : dashboard.segments[0];
  if (slug && !segment) return <p role="alert">This segment is unavailable. <a {...binding} className="underline" href={projectLink(product)}>See all segments</a></p>;
  if (!segment) return <p>Add an audience to this project’s brief to start comparing market fit.</p>;
  return (
    <section aria-label="Market fit" className="space-y-5">
      <div role="group" aria-label="Market segments" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {dashboard.segments.map(s => (
          <button type="button" key={s.slug} {...binding} aria-pressed={segment === s} onClick={() => {
            choose(s.slug);
            detailRef.current?.focus({ preventScroll: true });
            detailRef.current?.scrollIntoView();
          }}
            className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-card p-4 text-left text-sm hover:border-foreground/50 aria-pressed:border-primary aria-pressed:ring-1 aria-pressed:ring-primary">
            <span className="text-xs text-muted-foreground">{audience(s.angle)}</span>
            <strong className="text-base font-semibold">{s.name}</strong>
            <span className="line-clamp-3 text-muted-foreground">{s.target}</span>
            <span className="mt-auto self-start rounded-md bg-accent px-2 py-1 text-xs font-semibold text-accent-foreground">{s.fit}</span>
          </button>
        ))}
      </div>
      <article ref={detailRef} tabIndex={-1} aria-live="polite" className="min-w-0 scroll-mt-3 rounded-xl border border-border bg-card p-5 text-sm leading-relaxed sm:p-6">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <select {...binding} aria-label="Market segment" className={selectClass} value={slug ?? ""}
            onChange={event => choose(event.currentTarget.value)}>
            <option value="">All segments</option>
            {dashboard.segments.map(s => <option key={s.slug} value={s.slug}>{s.name}</option>)}
          </select>
          {!slug ? <span className="text-sm text-muted-foreground">Previewing {segment.name}</span> : null}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{audience(segment.angle)} · {segment.owner}</span>
          <span className="rounded-md bg-accent px-2 py-1 font-semibold text-accent-foreground">{segment.fit}</span>
        </div>
        <h2 className="mt-3 text-2xl font-semibold tracking-tight">{segment.name}</h2>
        <p className="mt-2">{segment.rationale}</p>
        <h3 className="mt-4 font-semibold">What still needs proof</h3><p>{segment.gap}</p>
        <div className="my-5 space-y-3 rounded-lg bg-muted p-4">
          <div><h3 className="font-semibold">What could bring them back?</h3><p>{segment.experiment}</p></div>
          <div><h3 className="font-semibold">How to measure it</h3><p>{segment.measure}</p></div>
        </div>
        <h3 className="font-semibold">Who to look for</h3><p>{segment.target}</p>
        <div className="my-4 flex flex-wrap gap-2">
          <a {...binding} className={primary} href={projectLink(product, { step: "targets", segment: segment.slug })}>Find customers →</a>
          <a {...binding} className={control} href={projectLink(product, { step: "outreach", segment: segment.slug })}>View outreach →</a>
        </div>
        {segment.sources.length ? <h3 className={label}>Evidence and strategy</h3> : null}
        <Sources dashboard={dashboard} paths={segment.sources} read={read} />
      </article>
    </section>
  );
}

export function Filters({ project, listing, section, filters, change }: {
  project: Project; listing: Listing; section: string; filters: LibraryFilters;
  change: (next: LibraryFilters, section: string) => void;
}) {
  const { dashboard } = listing;
  if (!dashboard || filters.step === "files") return (
    <select {...binding} aria-label="Collection" className={selectClass} value={section}
      onChange={event => change(filters, event.currentTarget.value)}>
      <option value="">All collections ({count(project.total)})</option>
      {project.sections.map(s => <option key={s.section} value={s.section}>{s.section} ({count(s.total)})</option>)}
    </select>
  );
  const targets = filters.step === "targets";
  if (filters.segment && !["targets", "plans"].includes(listing.scope?.group ?? "")) return null;
  const markets = dashboard.angles.filter(a => a.angle);
  const menu = (name: string, key: keyof LibraryFilters, options: readonly string[], labels?: string[]) => (
    <select {...binding} aria-label={name} className={selectClass + " max-sm:flex-1 max-sm:basis-28"} value={filters[key] ?? ""}
      onChange={event => change({ ...filters, [key]: event.currentTarget.value }, "")}>
      <option value="">{name} · All</option>
      {options.map((value, index) => <option key={value} value={value}>{labels?.[index] ?? value}</option>)}
    </select>
  );
  return (
    <>
      {!filters.segment && menu("Market", "angle", markets.map(a => a.angle),
        markets.map(a => audience(a.angle) + " (" + count(targets ? a.targets : a.outreach) + ")"))}
      {targets ? <>
        {listing.decisions ? menu("Decision", "decision", decisions, decisions.map(key =>
          decisionNames[key] + " (" + count(listing.decisions?.[key] ?? 0) + ")")) : null}
        {menu("Priority", "priority", dashboard.priorities)}
        {menu("Verification", "verification", ["flagged", "clear"], ["Needs checking", "No flags recorded"])}
      </> : <>
        {menu("Owner", "owner", dashboard.owners)}
        {menu("Status", "status", dashboard.statuses)}
        {menu("Review", "review", ["ir", "other"], ["IR review required", "No IR flag"])}
      </>}
    </>
  );
}

export function StepGuide({ product, dashboard, filters }: {
  product: string; dashboard: Dashboard; filters: LibraryFilters;
}) {
  const step = filters.step;
  if (!step || step === "files") return null;
  if (filters.segment && step !== "fit") return null;
  const target = step === "targets";
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm leading-relaxed">
      <div className="min-w-0 flex-1 basis-96">
        <p className="text-muted-foreground">{dashboard.notes[step]}</p>
        {step === "outreach" && (dashboard.ir || dashboard.parked) ? <p className="mt-1 font-medium">Across all plans · {count(dashboard.ir)} require IR review · {count(dashboard.parked)} parked</p> : null}
        {target && dashboard.flagged ? <p className="mt-1 font-medium">Across all markets · {count(dashboard.flagged)} rows need checking</p> : null}
        {target ? <p className="mt-1">Approve who to pursue. Decisions save to this project and send nothing.</p> : null}
        {step !== "fit" && !dashboard.angles.some(a => target ? a.targets : a.outreach)
          ? <p className="mt-1 font-medium">{target ? "No customer research yet." : "No outreach plans yet."}</p> : null}
      </div>
      {step !== "fit" ? <div className="flex flex-wrap gap-2">
        <a className={control} {...binding} href={"?hq=" + encodeURIComponent(product) + "&view=" + (target ? "people" : "triage")}>
          {target ? "People in HQ" : "Review replies in HQ"} ↗</a>
        {target ? <a className={primary} {...binding} href={projectLink(product, { ...filters, step: "outreach" })}>Review outreach →</a> : null}
      </div> : null}
    </div>
  );
}

export function Result({ item, dashboard, read, busy, scoped, decide }: {
  item: Listing["items"][number]; dashboard?: Dashboard; read: ReadSource; busy: boolean; scoped: boolean; decide: DecideProspect;
}) {
  const d = item.detail;
  const template = d?.template.split(" (")[0];
  const heading = d?.template.match(/\(([^()]+)\)$/u)?.[1];
  const draft = template && dashboard?.sources.find(s => s.path === template);
  return (
    <li className="flex flex-wrap items-center gap-x-3 px-4 py-1 pb-3 hover:bg-muted sm:pb-1">
      <button {...binding} type="button" disabled={busy} onClick={() => read(item.id)}
        className="grid min-w-0 flex-1 basis-96 gap-3 py-3 text-left text-sm wrap-anywhere sm:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
        <span>
          <strong className="block font-semibold">{item.title}</strong>
          <span className="mt-1 block text-xs text-muted-foreground">{d
            ? [item.review && item.review.decision !== "pending" ? decisionNames[item.review.decision] : "",
              scoped ? item.source : d.segment || audience(d.angle), d.priority, d.status, d.owner, d.due, d.flagged ? "Needs checking" : "", d.ir ? "IR review" : ""].filter(Boolean).join(" · ")
            : item.section + " · " + count(item.bytes) + " bytes"}</span>
        </span>
        {d ? <span>
          <span className="line-clamp-2">{d.summary}</span>
          {d.dependency ? <span className="mt-1 block text-xs text-muted-foreground">Depends on {d.dependency}</span> : null}
          {d.hold ? <strong className="mt-1 block text-xs text-warn">{d.hold}</strong> : null}
        </span> : <span className="self-center text-xs text-muted-foreground">{item.source} / {item.path}</span>}
      </button>
      {draft ? <button type="button" {...binding} disabled={busy} className={control + " mb-2 sm:mb-0"}
        aria-label={"Open draft for " + item.title} onClick={() => read(draft.id, heading)}>Draft {heading} ↗</button> : null}
      <ProspectDecision item={item} decide={decide} />
    </li>
  );
}
