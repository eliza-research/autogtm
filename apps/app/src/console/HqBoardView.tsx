import { useRef, useState } from "react";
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
import { extractFirstHttpUrl } from "./link-helpers.ts";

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

interface BoardUndoAction {
  item: InboxTriageItem;
  previousStatus: TriageStatus;
  nextLabel: string;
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
  onMoveTriage,
}: {
  card: BoardCard;
  showProject: boolean;
  busyKey: string | null;
  onNavigate: (destination: NavSelection) => void;
  onMoveTriage: (item: InboxTriageItem, nextStatus: TriageStatus, nextLabel: string) => void;
}) {
  const triage = card.triageItem;
  const busy = busyKey !== null;
  const cardExternalUrl =
    (card.activityItem?.permalink && card.activityItem.permalink.startsWith("https://")
      ? card.activityItem.permalink
      : null) ??
    extractFirstHttpUrl(triage?.notes) ??
    extractFirstHttpUrl(triage?.snippet);

  return (
    <article className="rounded-lg border border-border bg-card p-3 transition-colors hover:border-input">
      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <button
          type="button"
          onClick={() => onNavigate(card.destination)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <span aria-hidden="true" className={statusDotClass(card.statusTone)} />
          <span className="truncate font-medium text-foreground/85">{card.channelBadge}</span>
        </button>
        <div className="flex shrink-0 items-center gap-1.5">
          {card.timestamp > 0 ? (
            <span className="font-mono tabular-nums">{formatBoardCardTime(card.timestamp)}</span>
          ) : null}
          {cardExternalUrl ? (
            <a
              href={cardExternalUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open ${card.title}`}
              title={cardExternalUrl}
              onClick={(event) => event.stopPropagation()}
              className="rounded px-1 text-info transition-colors hover:bg-secondary"
            >
              ↗
            </a>
          ) : null}
        </div>
      </div>

      <button
        type="button"
        onClick={() => onNavigate(card.destination)}
        className="block w-full text-left"
      >
        <div className="mt-1.5 line-clamp-2 break-words text-xs font-medium leading-snug text-foreground">
          {card.title}
        </div>

        <p className="mt-1 line-clamp-2 break-words text-xs text-muted-foreground">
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
              onMoveTriage(triage, "needs_reply", "Needs Reply");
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
              onMoveTriage(triage, "waiting_on_them", "Waiting");
            }}
            className="rounded border border-border bg-background px-1.5 py-0.5 text-[11px] text-foreground transition-colors hover:bg-secondary disabled:opacity-45"
          >
            Waiting
          </button>
          <button
            type="button"
            disabled={busy || triage.status === "resolved" || triage.status === "closed_stop"}
            onClick={(event) => {
              event.stopPropagation();
              onMoveTriage(triage, "resolved", "Done");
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
  onMoveTriage,
  setColumnRef,
}: {
  columnKey: BoardColumnKey;
  label: string;
  description: string;
  cards: readonly BoardCard[];
  showProject: boolean;
  busyKey: string | null;
  onNavigate: (destination: NavSelection) => void;
  onMoveTriage: (item: InboxTriageItem, nextStatus: TriageStatus, nextLabel: string) => void;
  setColumnRef: (el: HTMLElement | null) => void;
}) {
  return (
    <section
      ref={setColumnRef}
      aria-label={`${label} column`}
      data-board-column={columnKey}
      className="flex h-full min-h-0 min-w-[260px] flex-1 flex-col rounded-lg border border-border bg-muted/40"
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

      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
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
              onMoveTriage={onMoveTriage}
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
  const [lastUndo, setLastUndo] = useState<BoardUndoAction | null>(null);
  const columnMapRef = useRef<Partial<Record<BoardColumnKey, HTMLElement | null>>>({});

  const allCards = buildBoardCards({
    projectId,
    triageItems,
    activityItems,
    snapshot,
    assets,
  });
  const visibleCards = filterBoardCards(allCards, channelFilter);

  const columnGroups = BOARD_COLUMNS.map((col) => ({
    ...col,
    cards: visibleCards.filter((card) => card.column === col.key),
  }));

  const handleMoveTriage = (item: InboxTriageItem, nextStatus: TriageStatus, nextLabel: string) => {
    const previousStatus = item.status;
    void onUpdateTriageItem(item, { status: nextStatus }).then((ok) => {
      if (ok) {
        setLastUndo({ item, previousStatus, nextLabel });
      }
    });
  };

  const handleUndo = () => {
    if (!lastUndo) return;
    const { item, previousStatus } = lastUndo;
    setLastUndo(null);
    void onUpdateTriageItem(item, { status: previousStatus });
  };

  return (
    <section aria-label="Workspace board" className="flex min-h-0 min-w-0 flex-1 flex-col bg-background lg:h-full">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <h1 className="font-medium text-foreground">Board</h1>
          <div role="group" aria-label="Jump to board column" className="flex flex-wrap items-center gap-1">
            {columnGroups.map((col) => (
              <button
                key={col.key}
                type="button"
                onClick={() => {
                  columnMapRef.current[col.key]?.scrollIntoView({
                    behavior: "smooth",
                    inline: "nearest",
                    block: "nearest",
                  });
                }}
                className="rounded-md border border-border bg-muted/50 px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                {col.label}{" "}
                <span className="font-mono tabular-nums text-foreground">{col.cards.length}</span>
              </button>
            ))}
          </div>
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

      {lastUndo ? (
        <div
          role="status"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-secondary/70 px-5 py-2 text-xs"
        >
          <span className="truncate text-foreground">
            Moved <strong className="font-medium">{lastUndo.item.subject}</strong> to {lastUndo.nextLabel}.
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={busyKey !== null}
              onClick={handleUndo}
              className="rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-45"
            >
              Undo
            </button>
            <button
              type="button"
              aria-label="Dismiss undo notice"
              onClick={() => setLastUndo(null)}
              className="text-muted-foreground hover:text-foreground"
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-x-auto overflow-y-hidden p-4">
        <div className="flex h-full min-h-0 min-w-full gap-3">
          {columnGroups.map((col) => (
            <BoardColumn
              key={col.key}
              columnKey={col.key}
              label={col.label}
              description={col.description}
              cards={col.cards}
              showProject={scope === "all"}
              busyKey={busyKey}
              onNavigate={onNavigate}
              onMoveTriage={handleMoveTriage}
              setColumnRef={(el) => {
                columnMapRef.current[col.key] = el;
              }}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
