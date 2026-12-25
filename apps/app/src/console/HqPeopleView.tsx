// spec/app/index.md, "Story: Browse the workspace"
import { useState } from "react";
import { type CrmSummaryResponse, type GojiberrySnapshot } from "./gojiberry-types.ts";
import { Input } from "@autogtm/design-system";
import {
  DEAL_STAGE_LANES,
  type DealCardItem,
  type PipelineLeadRow,
  buildDealCards,
  buildPipelineRows,
  describeCrmCut,
} from "./hq-helpers.ts";

export type PeopleViewMode = "contacts" | "deals";

export interface HqPeopleViewProps {
  snapshot: GojiberrySnapshot;
  crmSummary?: CrmSummaryResponse | null;
  crmLoading?: boolean;
  initialMode?: PeopleViewMode;
  onRefreshCrm?: () => void;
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

function formatDealCents(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

function DealStageBadge({ deal }: { deal: DealCardItem }) {
  const cls =
    deal.stageTone === "ok"
      ? "inline-flex items-center gap-1.5 rounded-full border border-ok/30 bg-ok-wash px-2 py-0.5 text-[11px] font-medium text-ok"
      : deal.stageTone === "danger"
        ? "inline-flex items-center gap-1.5 rounded-full border border-destructive/30 bg-destructive-wash px-2 py-0.5 text-[11px] font-medium text-destructive"
        : deal.stageTone === "warn"
          ? "inline-flex items-center gap-1.5 rounded-full border border-warn/30 bg-warn-wash px-2 py-0.5 text-[11px] font-medium text-warn"
          : "inline-flex items-center gap-1.5 rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground";
  return <span className={cls}>{deal.stageLabel}</span>;
}

function DealsPipelineBoard({
  deals,
  crmSummary,
  crmLoading,
  query,
  onRefreshCrm,
}: {
  deals: readonly DealCardItem[];
  crmSummary: CrmSummaryResponse | null;
  crmLoading: boolean;
  query: string;
  onRefreshCrm?: () => void;
}) {
  const q = query.trim().toLowerCase();
  const visible = q
    ? deals.filter((deal) =>
        [deal.contactName, deal.company ?? "", deal.stageLabel, deal.id, deal.campaign ?? "", deal.nextOn ?? ""]
          .join(" ")
          .toLowerCase()
          .includes(q),
      )
    : deals;

  if (!crmSummary && crmLoading) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-xs text-muted-foreground">
        Loading canonical deals pipeline from local ledger...
      </div>
    );
  }

  if (!crmSummary) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="text-xs text-muted-foreground">
          Canonical deals data has not loaded yet. Zero sample deals are shown.
        </p>
        {onRefreshCrm ? (
          <button
            type="button"
            onClick={onRefreshCrm}
            className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary"
          >
            Load Deals Pipeline
          </button>
        ) : null}
      </div>
    );
  }

  const closedWonCents = crmSummary.pipeline.closedWonCents ?? 0;
  const cut = describeCrmCut(crmSummary);

  return (
    <div
      role="region"
      aria-label="Deals pipeline"
      className="min-h-0 flex-1 overflow-y-auto px-5 py-4"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
          <span className="text-foreground">{crmSummary.opportunities.open} open</span>
          <span>·</span>
          <span className="text-ok">{crmSummary.opportunities.achieved} won</span>
          <span>·</span>
          <span>{crmSummary.opportunities.lost} lost</span>
          {closedWonCents > 0 ? (
            <>
              <span>·</span>
              <span className="text-foreground">{formatDealCents(closedWonCents)} closed won</span>
            </>
          ) : null}
        </div>
        <span>Canonical opportunities from local ledger · 0 auto-sends</span>
      </div>

      {cut ? <p role="note" className="mb-4 text-xs text-warn">{cut}</p> : null}

      {deals.length === 0 ? (
        <div className="mb-4 rounded-lg border border-border bg-card px-4 py-4 text-xs text-muted-foreground">
          No deals recorded for this project yet. Qualified opportunities recorded in SQLite will appear here grouped by stage.
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {DEAL_STAGE_LANES.map((lane) => {
          const laneDeals = visible.filter((deal) => deal.stageGroup === lane.key);
          return (
            <section
              key={lane.key}
              aria-label={`${lane.label} deals`}
              className="flex min-w-0 flex-col rounded-lg border border-border bg-muted/40 p-3"
            >
              <header className="mb-3 flex items-center justify-between gap-2 border-b border-border pb-2">
                <h2 className="truncate text-xs font-semibold text-foreground">{lane.label}</h2>
                <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                  {laneDeals.length}
                </span>
              </header>

              {laneDeals.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  No deals in {lane.label}.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {laneDeals.map((deal) => (
                    <article
                      key={deal.id}
                      className="space-y-2 rounded-md border border-border bg-card p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-foreground">
                            {deal.contactName}
                          </div>
                          {deal.company ? (
                            <div className="truncate text-[11px] text-muted-foreground">{deal.company}</div>
                          ) : null}
                        </div>
                        <DealStageBadge deal={deal} />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <span className="truncate font-mono">{deal.campaign ?? deal.id}</span>
                        {deal.cents > 0 ? (
                          <span className="shrink-0 font-mono font-medium tabular-nums text-foreground">
                            {formatDealCents(deal.cents)}
                          </span>
                        ) : null}
                      </div>

                      <div className="flex items-center justify-between gap-2 border-t border-border pt-2 text-[11px]">
                        <span className="text-muted-foreground">
                          {deal.suppressed ? (
                            "On hold · contact suppressed"
                          ) : deal.nextOn ? (
                            <span className="font-mono tabular-nums text-foreground">Next: {deal.nextOn}</span>
                          ) : (
                            "No follow-up date"
                          )}
                        </span>
                        <span className={deal.ready ? "text-ok" : "text-muted-foreground"}>
                          {deal.ready ? "Qualified" : "Needs review"}
                        </span>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

export function HqPeopleView({
  snapshot,
  crmSummary = null,
  crmLoading = false,
  initialMode = "contacts",
  onRefreshCrm,
}: HqPeopleViewProps) {
  const [mode, setMode] = useState<PeopleViewMode>(initialMode);
  const [filter, setFilter] = useState<PeopleFilter>("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [limit, setLimit] = useState(100);
  const allRows = buildPipelineRows(snapshot);
  const deals = buildDealCards(crmSummary, snapshot);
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

  const handleSelectMode = (nextMode: PeopleViewMode) => {
    setMode(nextMode);
    if (nextMode === "deals" && !crmSummary && !crmLoading) {
      onRefreshCrm?.();
    }
  };

  return (
    <section data-story='spec/app/index.md, "Story: Browse the workspace"' data-quint="open" aria-label="People directory" className="flex min-h-0 min-w-0 flex-1 flex-col lg:h-full">
      <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-1.5">
        <div className="flex flex-wrap items-center gap-4">
          <h1 className="font-medium text-foreground">
            People <span className="ml-1 text-xs font-normal tabular-nums text-muted-foreground">{allRows.length}</span>
          </h1>
          <div
            role="tablist"
            aria-label="People view mode"
            className="inline-flex items-center rounded-md border border-border bg-muted p-0.5 text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "contacts"}
              onClick={() => handleSelectMode("contacts")}
              className={
                mode === "contacts"
                  ? "rounded bg-card px-2.5 py-1 font-medium text-foreground shadow-sm"
                  : "rounded px-2.5 py-1 text-muted-foreground transition-colors hover:text-foreground"
              }
            >
              Contacts{" "}
              <span className="ml-0.5 tabular-nums text-muted-foreground">{allRows.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "deals"}
              onClick={() => handleSelectMode("deals")}
              className={
                mode === "deals"
                  ? "rounded bg-card px-2.5 py-1 font-medium text-foreground shadow-sm"
                  : "rounded px-2.5 py-1 text-muted-foreground transition-colors hover:text-foreground"
              }
            >
              Deals Pipeline{" "}
              <span className="ml-0.5 tabular-nums text-muted-foreground">{crmSummary?.opportunities.total ?? deals.length}</span>
            </button>
          </div>
          {mode === "contacts" ? (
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
                        ? "py-2 text-xs font-medium text-foreground"
                        : "py-2 text-xs text-muted-foreground transition-colors hover:text-foreground"
                    }
                  >
                    {item.label}{" "}
                    <span className="ml-1 tabular-nums text-muted-foreground">{item.count}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          {mode === "deals" && onRefreshCrm ? (
            <button
              type="button"
              disabled={crmLoading}
              onClick={onRefreshCrm}
              className="rounded-md border border-border bg-card px-2.5 py-1 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-45"
            >
              {crmLoading ? "Loading..." : "Refresh"}
            </button>
          ) : null}
          <search>
            <Input
              type="search"
              aria-label={mode === "deals" ? "Search deals" : "Search people"}
              value={query}
              onChange={(event) => {
                setLimit(100);
                setQuery(event.target.value);
              }}
              placeholder={mode === "deals" ? "Search deals or contacts..." : "Search people or companies..."}
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              className="w-56 rounded-md border border-border bg-transparent px-2.5 py-1 text-xs text-foreground placeholder:text-muted-foreground"
            />
          </search>
        </div>
      </header>

      {mode === "deals" ? (
        <DealsPipelineBoard
          deals={deals}
          crmSummary={crmSummary}
          crmLoading={crmLoading}
          query={query}
          onRefreshCrm={onRefreshCrm}
        />
      ) : (
        <>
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
        </>
      )}
    </section>
  );
}
