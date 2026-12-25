// spec/app/index.md, "Story: Browse the workspace"
import { binding, control, count, projectLink, selectClass, type Dashboard, type LibraryFilters, type Listing } from "./library.ts";

const names = { targets: "Targets", companies: "Companies", people: "People", plans: "Plans",
  drafts: "Drafts", replies: "Replies", next: "Next steps" };

export function SegmentViews({ product, filters, dashboard, scope, read }: {
  product: string; filters: LibraryFilters; dashboard: Dashboard; scope?: Listing["scope"]; read: (id: number) => void;
}) {
  const { step } = filters;
  if (step === "fit" || (step === "files" && !filters.segment)) return null;
  const segment = dashboard.segments.find(s => s.slug === filters.segment);
  const target = step === "targets";
  const groups = target ? ["targets", "companies", "people"] as const : ["plans", "drafts", "replies", "next"] as const;
  const source = segment && dashboard.sources.find(s => s.path === "targets/reviewed-" + segment.slug + ".md");
  const missing = filters.segment && (!segment || (!scope && step !== "files"));
  return (
    <section aria-label="Segment work" className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium">
          Market segment
          <select {...binding} className={selectClass} value={filters.segment ?? ""}
            onChange={event => location.assign(projectLink(product, { step, segment: event.currentTarget.value, group: scope?.group }))}>
            <option value="">All segments</option>
            {missing ? <option disabled value={filters.segment}>Unavailable segment</option> : null}
            {dashboard.segments.map(s => <option key={s.slug} value={s.slug}>{s.name}</option>)}
          </select>
        </label>
        {step === "files" ? <span className="text-sm text-muted-foreground">All files searches the entire project.</span> : null}
        {scope && segment ? <div className="ml-auto flex flex-wrap gap-2">
          {source ? <button {...binding} className={control} type="button" onClick={() => read(source.id)}>Reviewed list ↗</button> : null}
          <a {...binding} className={control} href={projectLink(product, { step: target ? "outreach" : "targets", segment: segment.slug })}>
            {target ? "Review outreach →" : "← Find customers"}</a>
        </div> : null}
      </div>
      {missing ? <p role="alert">This segment is unavailable. Choose another segment or select All segments.</p> : null}
      {scope && segment ? <>
        {target ? <p className="text-sm leading-relaxed text-muted-foreground">{segment.target}</p> : null}
        <nav aria-label="Segment records" className={"grid gap-2 " + (target ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-4")}>
          {groups.map(key => (
            <a key={key} {...binding} href={projectLink(product, { step, segment: segment.slug, group: key })}
              aria-current={scope.group === key ? "page" : undefined}
              className="flex min-w-0 flex-wrap items-center justify-between gap-1 rounded-lg border border-border bg-card px-2 py-2 text-sm font-medium hover:border-foreground/50 aria-[current=page]:border-primary aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground sm:px-4 sm:py-3">
              {names[key]} <span className="font-mono text-sm tabular-nums">{count(scope.counts[key])}</span>
            </a>
          ))}
        </nav>
        <div className="text-sm text-muted-foreground">
          {scope.group === "targets" ? "Research matches for this segment. Approve who to pursue. Decisions save to this project and send nothing. Companies and People show linked prospect records." : null}
          {scope.group === "drafts" ? <>Saved drafts {count(scope.counts.drafts - scope.templates - scope.references)} · Templates {count(scope.templates)} · Draft references {count(scope.references)}</> : null}
          {scope.group === "next" ? <>Recorded next steps {count(scope.counts.next - scope.suggestions)} · Suggested actions {count(scope.suggestions)}</> : null}
          {!scope.counts[scope.group] ? <p>No {names[scope.group].toLowerCase()} linked to {segment.name} yet.</p> : null}
        </div>
      </> : null}
    </section>
  );
}
