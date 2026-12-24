// spec/app/index.md, "Story: Browse the workspace"
import { useState } from "react";
import { type GojiberrySnapshot } from "./gojiberry-types.ts";
import { Input } from "@autogtm/design-system";
import { buildPipelineRows, type PipelineLeadRow } from "./hq-helpers.ts";

export interface HqPeopleViewProps {
  snapshot: GojiberrySnapshot;
}

type PeopleFilter = "all" | "hot" | "ir_clear" | "replied" | "fenced";

function StageText({ row }: { row: PipelineLeadRow }) {
  const dot =
    row.statusTone === "ok"
      ? "size-1.5 shrink-0 rounded-full bg-ok"
      : row.statusTone === "warn"
        ? "size-1.5 shrink-0 rounded-full bg-warn"
        : row.statusTone === "danger"
          ? "size-1.5 shrink-0 rounded-full bg-destructive"
          : "size-1.5 shrink-0 rounded-full bg-muted-foreground/50";
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-foreground">
      <span aria-hidden="true" className={dot} />
      <span>{row.statusLabel}</span>
    </span>
  );
}

function PersonDetailDrawer({
  person,
  onClose,
}: {
  person: PipelineLeadRow;
  onClose: () => void;
}) {
  return (
    <aside
      aria-label="Person detail"
      className="flex min-h-0 w-full shrink-0 flex-col border-t border-border bg-card lg:h-full lg:w-80 lg:border-t-0 lg:border-l 2xl:w-96"
    >
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-5">
        <span className="truncate text-xs text-muted-foreground">
          {person.wave} · {person.company}
        </span>
        <button
          type="button"
          aria-label="Close person details"
          onClick={onClose}
          className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          Close
        </button>
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto p-5">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-foreground">{person.person}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {person.title ? `${person.title} · ` : ""}
            {person.company}
            {person.companyDomain ? ` (${person.companyDomain})` : ""}
          </p>
        </div>

        <dl className="grid grid-cols-[84px_1fr] gap-x-3 gap-y-2 border-y border-border py-4 text-xs">
          <dt className="text-muted-foreground">Stage</dt>
          <dd>
            <StageText row={person} />
          </dd>

          <dt className="text-muted-foreground">Channel</dt>
          <dd className="text-foreground">{person.channel}</dd>

          <dt className="text-muted-foreground">{person.crmHolds ? "Source" : "Wave"}</dt>
          <dd className="tabular-nums text-foreground">{person.wave}</dd>

          <dt className="text-muted-foreground">Copy</dt>
          <dd className="font-mono text-foreground">{person.copyVariant}</dd>

          {person.email ? (
            <>
              <dt className="text-muted-foreground">Email</dt>
              <dd className="truncate font-mono text-foreground">{person.email}</dd>
            </>
          ) : null}

          {person.crmHolds && person.linkedin ? (
            <>
              <dt className="text-muted-foreground">LinkedIn</dt>
              <dd className="break-all text-foreground">{person.linkedin}</dd>
            </>
          ) : null}

          {person.xHandle ? (
            <>
              <dt className="text-muted-foreground">X</dt>
              <dd className="font-mono text-foreground">{person.xHandle}</dd>
            </>
          ) : null}
        </dl>

        {person.crmHolds?.length ? (
          <div className="space-y-1.5">
            <h3 className="text-xs font-medium text-foreground">Recorded holds</h3>
            <ul className="space-y-1 text-xs text-muted-foreground">
              {person.crmHolds.map((hold) => <li key={hold}>{hold}</li>)}
            </ul>
          </div>
        ) : null}

        {person.signalSummary ? (
          <div className="space-y-1.5">
            <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Context
            </h3>
            <p className="text-xs leading-relaxed text-foreground">{person.signalSummary}</p>
          </div>
        ) : null}

        {person.whySurfaced.length > 0 ? (
          <div className="space-y-1.5">
            <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Signals
            </h3>
            <ul className="space-y-1 text-xs text-muted-foreground">
              {person.whySurfaced.map((reason) => (
                <li key={reason}>· {reason}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </aside>
  );
}

export function HqPeopleView({ snapshot }: HqPeopleViewProps) {
  const [filter, setFilter] = useState<PeopleFilter>("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [limit, setLimit] = useState(100);
  const allRows = buildPipelineRows(snapshot);
  const q = query.trim().toLowerCase();

  const filtered = allRows.filter((row) => {
    if (filter === "hot" && !row.isHot) return false;
    if (filter === "ir_clear" && row.irStatus !== "clear") return false;
    if (filter === "replied" && !row.isReplied) return false;
    if (filter === "fenced" && !row.isFenced) return false;
    if (q) {
      const hay = [row.person, row.company, row.companyDomain, row.title, row.email, row.linkedin, row.crmHolds?.join(" ")].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const selectedPerson = selectedId ? filtered.find((row) => row.id === selectedId) ?? null : null;

  const filters: ReadonlyArray<{ key: PeopleFilter; label: string; count: number }> = [
    { key: "all", label: "All", count: allRows.length },
    { key: "hot", label: "Hot", count: allRows.filter((r) => r.isHot).length },
    { key: "ir_clear", label: "IR Clear", count: allRows.filter((r) => r.irStatus === "clear").length },
    { key: "replied", label: "Replied", count: allRows.filter((r) => r.isReplied).length },
    { key: "fenced", label: "Fenced", count: allRows.filter((r) => r.isFenced).length },
  ];

  return (
    <section data-story='spec/app/index.md, "Story: Browse the workspace"' data-quint="open" aria-label="People directory" className="flex min-h-0 min-w-0 flex-1 flex-col lg:h-full">
      <header className="flex h-12 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border px-5">
        <div className="flex items-center gap-5">
          <h1 className="font-medium text-foreground">
            People <span className="ml-1 text-xs font-normal tabular-nums text-muted-foreground">{allRows.length}</span>
          </h1>
          <div role="tablist" aria-label="Filter people" className="flex items-center gap-4">
            {filters.map((item) => {
              const active = filter === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  data-hq-tab=""
                  aria-selected={active}
                  onClick={() => {
                    setLimit(100);
                    setFilter(item.key);
                  }}
                  className={
                    active
                      ? "py-3 text-xs font-medium text-foreground"
                      : "py-3 text-xs text-muted-foreground transition-colors hover:text-foreground"
                  }
                >
                  {item.label}{" "}
                  <span className="ml-1 tabular-nums text-muted-foreground">{item.count}</span>
                </button>
              );
            })}
          </div>
        </div>

        <search>
          <Input
            type="search"
            aria-label="Search people"
            value={query}
            onChange={(event) => {
              setLimit(100);
              setQuery(event.target.value);
            }}
            placeholder="Search people or companies..."
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            className="w-56 rounded-md border border-border bg-transparent px-2.5 py-1 text-xs text-foreground placeholder:text-muted-foreground"
          />
        </search>
      </header>

      {snapshot.crmPeople?.length ? (
        <p className="border-b border-border px-5 py-2 text-xs text-muted-foreground">
          CRM contacts ({snapshot.crmPeople.length}) are for research only. No outreach is authorized by this directory.
        </p>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div
          tabIndex={0}
          role="region"
          aria-label="People spreadsheet"
          data-hq-table-wrap=""
          className="min-h-0 min-w-0 flex-1 overflow-auto"
        >
          <table className="w-full min-w-[640px] table-fixed border-collapse text-left text-xs">
            <thead className="border-b border-border bg-muted text-muted-foreground">
              <tr>
                <th scope="col" className="w-[21%] px-5 py-2 font-medium">Name</th>
                <th scope="col" className="w-[24%] px-3 py-2 font-medium">Company</th>
                <th scope="col" className="w-[20%] px-3 py-2 font-medium">Role</th>
                <th scope="col" className="w-[10%] px-3 py-2 font-medium">Channel</th>
                <th scope="col" className="w-[14%] px-3 py-2 font-medium">Stage</th>
                <th scope="col" className="w-[11%] px-3 py-2 font-medium">Copy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-muted-foreground">
                    No people match this filter.
                  </td>
                </tr>
              ) : (
                filtered.slice(0, limit).map((row) => {
                  const selected = selectedPerson?.id === row.id;
                  return (
                    <tr
                      key={row.id}
                      onClick={() => setSelectedId(row.id)}
                      className={
                        selected
                          ? "cursor-pointer bg-secondary"
                          : "cursor-pointer transition-colors hover:bg-secondary/50"
                      }
                    >
                      <th scope="row" className="truncate px-5 py-2.5 font-medium text-foreground" title={row.person}>
                        {row.person}
                      </th>
                      <td className="truncate px-3 py-2.5 text-foreground" title={row.company}>
                        <span>{row.company}</span>
                        {row.companyDomain ? (
                          <span className="ml-1.5 text-muted-foreground">{row.companyDomain}</span>
                        ) : null}
                      </td>
                      <td className="truncate px-3 py-2.5 text-muted-foreground" title={row.title ?? ""}>
                        {row.title ?? "—"}
                      </td>
                      <td className="truncate px-3 py-2.5 text-muted-foreground">{row.channel}</td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <StageText row={row} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-muted-foreground">
                        {row.copyVariant}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
          {filtered.length > limit ? (
            <button
              type="button"
              onClick={() => setLimit(limit + 100)}
              className="w-full border-t border-border px-5 py-3 text-xs text-foreground hover:bg-secondary"
            >
              Show more people · {limit} of {filtered.length}
            </button>
          ) : null}
        </div>

        {selectedPerson ? (
          <PersonDetailDrawer person={selectedPerson} onClose={() => setSelectedId(null)} />
        ) : null}
      </div>
    </section>
  );
}
