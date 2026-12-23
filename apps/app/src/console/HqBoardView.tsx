import { useState } from "react";
import {
  BOARD_CHANNEL_FILTERS,
  BOARD_COLUMNS,
  type BoardCard,
  type BoardChannelFilter,
  type BoardColumnKey,
  buildBoardCards,
  filterBoardCards,
} from "./board-helpers.ts";
import {
  type CreativeAsset,
  type GojiberrySnapshot,
  type InboxTriageItem,
  type LiveActivityItem,
  type TriageStatus,
} from "./types.ts";
import { type NavSelection, formatProjectLabel } from "./hq-helpers.ts";

export interface HqBoardViewProps {
  projectId: string;
  scope: "project" | "all";
  triageItems: InboxTriageItem[];
  activityItems: LiveActivityItem[];
  snapshot: GojiberrySnapshot;
  assets: readonly CreativeAsset[];
  loading: boolean;
  busyKey: string | null;
  onChangeScope: (scope: "project" | "all") => void;
  onRefresh: () => void;
  onNavigate: (destination: NavSelection) => void;
  onUpdateTriageItem: (
    item: InboxTriageItem,
    patch: { status?: TriageStatus; suggestedReply?: string | null },
  ) => Promise<boolean>;
}

function statusDotClass(tone: BoardCard["statusTone"]): string {
  if (tone === "danger") return "size-1.5 shrink-0 rounded-full bg-destructive";
  if (tone === "warn") return "size-1.5 shrink-0 rounded-full bg-warn";
  if (tone === "ok") return "size-1.5 shrink-0 rounded-full bg-ok";
  return "size-1.5 shrink-0 rounded-full bg-muted-foreground/50";
}

function formatBoardCardTime(ms: number): string {
  if (!ms || ms <= 0) return "";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
  }).format(new Date(ms));
}

function BoardCardItem({
  card,
  showProject,
  busyKey,
  onNavigate,
  onUpdateTriageItem,
}: {
  card: BoardCard;
  showProject: boolean;
  busyKey: string | null;
  onNavigate: (destination: NavSelection) => void;
  onUpdateTriageItem: (
    item: InboxTriageItem,
    patch: { status?: TriageStatus; suggestedReply?: string | null },
  ) => Promise<boolean>;
}) {
  const triage = card.triageItem;
  const busy = busyKey !== null;

  return (
    <article className="rounded-lg border border-border bg-card p-3 transition-colors hover:border-input">
      <button
        type="button"
        onClick={() => onNavigate(card.destination)}
        className="block w-full text-left"
      >
        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span className="flex min-w-0 items-center gap-1.5">
            <span aria-hidden="true" className={statusDotClass(card.statusTone)} />
            <span className="truncate font-medium text-foreground/85">{card.channelBadge}</span>
          </span>
          {card.timestamp > 0 ? (
            <span className="shrink-0 font-mono tabular-nums">{formatBoardCardTime(card.timestamp)}</span>
          ) : null}
        </div>

        <div className="mt-1.5 line-clamp-2 text-xs font-medium leading-snug text-foreground">
          {card.title}
        </div>

        <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
          {card.subtitle}
        </p>

        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className="rounded border border-border bg-muted px-1.5 py-0.5 text-foreground/80">
            {card.statusBadge}
          </span>
          {showProject ? (
            <span className="truncate rounded border border-border px-1.5 py-0.5">
              {card.projectLabel}
            </span>
          ) : null}
        </div>
      </button>

      {triage ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-1 border-t border-border pt-2">
          <button
            type="button"
            disabled={busy || triage.status === "needs_reply"}
            onClick={(event) => {
              event.stopPropagation();
              void onUpdateTriageItem(triage, { status: "needs_reply" });
            }}
            className="rounded border border-border bg-background px-1.5 py-0.5 text-[11px] text-foreground transition-colors hover:bg-secondary disabled:opacity-45"
          >
            Needs Reply
          </button>
          <button
            type="button"
            disabled={busy || triage.status === "waiting_on_them"}
            onClick={(event) => {
              event.stopPropagation();
              void onUpdateTriageItem(triage, { status: "waiting_on_them" });
            }}
            className="rounded border border-border bg-background px-1.5 py-0.5 text-[11px] text-foreground transition-colors hover:bg-secondary disabled:opacity-45"
          >
            Waiting
          </button>
          <button
            type="button"
            disabled={busy || triage.status === "closed_stop"}
            onClick={(event) => {
              event.stopPropagation();
              void onUpdateTriageItem(triage, { status: "closed_stop" });
            }}
            className="rounded border border-border bg-background px-1.5 py-0.5 text-[11px] text-foreground transition-colors hover:bg-secondary disabled:opacity-45"
          >
            Done
          </button>
        </div>
      ) : null}
    </article>
  );
}

function BoardColumn({
  columnKey,
  label,
  description,
  cards,
  showProject,
  busyKey,
  onNavigate,
  onUpdateTriageItem,
}: {
  columnKey: BoardColumnKey;
  label: string;
  description: string;
  cards: readonly BoardCard[];
  showProject: boolean;
  busyKey: string | null;
  onNavigate: (destination: NavSelection) => void;
  onUpdateTriageItem: (
    item: InboxTriageItem,
    patch: { status?: TriageStatus; suggestedReply?: string | null },
  ) => Promise<boolean>;
}) {
  return (
    <section
      aria-label={`${label} column`}
      data-board-column={columnKey}
      className="flex min-h-0 min-w-0 flex-col rounded-lg border border-border bg-muted/40"
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
        <div className="min-w-0">
          <h2 className="truncate text-xs font-semibold text-foreground">{label}</h2>
          <p className="truncate text-[11px] text-muted-foreground">{description}</p>
        </div>
        <span className="shrink-0 rounded-full border border-border bg-card px-2 py-0.5 font-mono text-xs tabular-nums text-muted-foreground">
          {cards.length}
        </span>
      </header>

      <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
        {cards.length === 0 ? (
          <div className="rounded-md border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
            No items in {label}.
          </div>
        ) : (
          cards.map((card) => (
            <BoardCardItem
              key={card.id}
              card={card}
              showProject={showProject}
              busyKey={busyKey}
              onNavigate={onNavigate}
              onUpdateTriageItem={onUpdateTriageItem}
            />
          ))
        )}
      </div>
    </section>
  );
}

export function HqBoardView({
  projectId,
  scope,
  triageItems,
  activityItems,
  snapshot,
  assets,
  loading,
  busyKey,
  onChangeScope,
  onRefresh,
  onNavigate,
  onUpdateTriageItem,
}: HqBoardViewProps) {
  const [channelFilter, setChannelFilter] = useState<BoardChannelFilter>("all");

  const allCards = buildBoardCards({
    projectId,
    triageItems,
    activityItems,
    snapshot,
    assets,
  });
  const visibleCards = filterBoardCards(allCards, channelFilter);

  return (
    <section aria-label="Workspace board" className="flex min-h-0 min-w-0 flex-1 flex-col bg-background lg:h-full">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="font-medium text-foreground">Board</h1>
          <span className="text-xs tabular-nums text-muted-foreground">
            {visibleCards.length} {visibleCards.length === 1 ? "card" : "cards"} · derived live · 0 auto-sends
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Filter board by channel" className="flex flex-wrap items-center gap-1">
            {BOARD_CHANNEL_FILTERS.map((opt) => {
              const active = channelFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setChannelFilter(opt.value)}
                  className={
                    active
                      ? "rounded-md bg-secondary px-2 py-1 text-xs font-medium text-foreground"
                      : "rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground"
                  }
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={loading || busyKey !== null}
            onClick={() => onChangeScope(scope === "project" ? "all" : "project")}
            className="rounded-md border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-45"
          >
            {scope === "project" ? formatProjectLabel(projectId) : "All Projects"}
          </button>

          <button
            type="button"
            disabled={loading || busyKey !== null}
            onClick={onRefresh}
            className="rounded-md border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-45"
          >
            {loading ? "Syncing..." : "Refresh"}
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 xl:overflow-hidden">
        <div className="grid min-h-0 grid-cols-1 gap-3 md:grid-cols-2 xl:h-full xl:grid-cols-4">
          {BOARD_COLUMNS.map((col) => (
            <BoardColumn
              key={col.key}
              columnKey={col.key}
              label={col.label}
              description={col.description}
              cards={visibleCards.filter((card) => card.column === col.key)}
              showProject={scope === "all"}
              busyKey={busyKey}
              onNavigate={onNavigate}
              onUpdateTriageItem={onUpdateTriageItem}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
