// spec/app/index.md, "Story: Browse the workspace"
import { useState } from "react";
import { dashboardLink } from "./library.ts";
import {
  HQ_CHANNELS,
  type ChannelKey,
  type NavSelection,
  type WorkspaceSection,
  formatProjectLabel,
} from "./hq-helpers.ts";

export interface HqNavRailProps {
  projectIds: readonly string[];
  selectedProjectId: string;
  selectedProjectName: string;
  selection: NavSelection;
  channelCounts: Readonly<Record<ChannelKey, number>>;
  todayCount?: number;
  triageNeedsReplyCount: number;
  peopleCount: number;
  boardCount?: number;
  accountsCount: number;
  campaignsCount: number;
  simulated?: boolean;
  isArmed: boolean;
  liveSends: number;
  renderedTheme: "light" | "dark";
  busyKey: string | null;
  onSelectProject: (productId: string) => void;
  onSelectNav: (next: NavSelection) => void;
  onToggleTheme: () => void;
  onOpenClassic: () => void;
}

export function HqFilter<Key extends string>({ label, options, value, onSelect }: {
  label: string;
  options: readonly { key: Key; label: string; count: number }[];
  value: Key;
  onSelect: (key: Key) => void;
}) {
  return (
    <label className="flex shrink-0 items-center gap-3 border-b border-border px-3 py-2 text-xs text-muted-foreground">
      {label}
      <select
        aria-label={label}
        data-story='spec/app/index.md, "Story: Browse the workspace"' data-quint="open"
        value={value}
        onChange={(event) => {
          const option = options[event.currentTarget.selectedIndex];
          if (option) onSelect(option.key);
        }}
        className="min-w-0 flex-1 rounded-md border border-input bg-background px-2 py-1.5 text-sm font-medium text-foreground"
      >
        {options.map((option) => (
          <option key={option.key} value={option.key}>{option.label} ({option.count})</option>
        ))}
      </select>
    </label>
  );
}

function NavIcon({ kind }: { kind: string }) {
  const base = "size-3.5 shrink-0 opacity-75";
  if (kind === "all") {
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={base}>
        <rect x="2" y="2.5" width="12" height="11" rx="2" />
        <path d="M2 9.5h3.5l1.5 1.8h2l1.5-1.8H14" />
      </svg>
    );
  }
  if (kind === "email") {
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={base}>
        <rect x="2" y="3" width="12" height="10" rx="1.75" />
        <path d="M2.5 4.2 8 8.5l5.5-4.3" />
      </svg>
    );
  }
  if (kind === "x") {
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={base}>
        <path d="M3 3l10 10M13 3L3 13" />
      </svg>
    );
  }
  if (kind === "linkedin") {
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={base}>
        <rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2" />
        <path d="M5.2 7v4M5.2 5v.2M8 11V7m0 1.4c.5-.9 1.3-1.4 2.1-1.4 1 0 1.7.7 1.7 1.8V11" />
      </svg>
    );
  }
  if (kind === "messaging") {
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={base}>
        <path d="M3 4.2A2.2 2.2 0 0 1 5.2 2h5.6A2.2 2.2 0 0 1 13 4.2v4.6a2.2 2.2 0 0 1-2.2 2.2H6.5L3.4 13.5V11A2.2 2.2 0 0 1 3 9.5Z" />
      </svg>
    );
  }
  if (kind === "reddit") {
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={base}>
        <circle cx="8" cy="9.2" r="4.5" />
        <path d="M8 4.7 9.4 2.4l2.4.5" />
        <circle cx="6.5" cy="8.8" r=".5" fill="currentColor" />
        <circle cx="9.5" cy="8.8" r=".5" fill="currentColor" />
      </svg>
    );
  }
  if (kind === "social") {
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={base}>
        <rect x="2.5" y="2.5" width="11" height="11" rx="3" />
        <circle cx="8" cy="8" r="2.4" />
      </svg>
    );
  }
  if (kind === "luma") {
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={base}>
        <rect x="2.2" y="3" width="11.6" height="10.5" rx="1.8" />
        <path d="M5.5 2v2M10.5 2v2M2.2 6.5h11.6" />
      </svg>
    );
  }
  if (kind === "github") {
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={base}>
        <path d="M5.5 5 2.5 8l3 3M10.5 5l3 3-3 3M9 3.5l-2 9" />
      </svg>
    );
  }
  if (kind === "today") {
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={base}>
        <circle cx="8" cy="8" r="2.6" />
        <path d="M8 2v1.6M8 12.4V14M2 8h1.6M12.4 8H14M3.8 3.8l1.1 1.1M11.1 11.1l1.1 1.1M12.2 3.8l-1.1 1.1M4.9 11.1l-1.1 1.1" />
      </svg>
    );
  }
  if (kind === "triage") {
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={base}>
        <path d="M2.5 4.2A1.7 1.7 0 0 1 4.2 2.5h7.6a1.7 1.7 0 0 1 1.7 1.7v5.6a1.7 1.7 0 0 1-1.7 1.7H6.6L3.2 13.8v-2.3h-.7V4.2Z" />
        <path d="M5.5 6.3h5M5.5 8.8h3.4" />
      </svg>
    );
  }
  if (kind === "people") {
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={base}>
        <circle cx="6" cy="5.5" r="2.3" />
        <path d="M2 13c.4-2.3 2-3.5 4-3.5s3.6 1.2 4 3.5M10.5 4a2 2 0 0 1 0 3.8M11.8 9.7c1.2.4 2 1.4 2.2 3.3" />
      </svg>
    );
  }
  if (kind === "board") {
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={base}>
        <rect x="2.2" y="2.5" width="3.1" height="10.5" rx="0.8" />
        <rect x="6.45" y="2.5" width="3.1" height="7.2" rx="0.8" />
        <rect x="10.7" y="2.5" width="3.1" height="9" rx="0.8" />
      </svg>
    );
  }
  if (kind === "accounts") {
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={base}>
        <circle cx="6" cy="8" r="3" />
        <path d="M9 8h5M12 8v2.2M14 8v1.5" />
      </svg>
    );
  }
  if (kind === "campaigns") {
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={base}>
        <path d="M3 3h10v10H3zM5.5 6h5M5.5 8.5h5M5.5 11h3" />
      </svg>
    );
  }
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={base}>
      <circle cx="8" cy="8" r="2.2" />
      <path d="M8 2v2M8 12v2M2 8h2M12 8h2M3.8 3.8l1.4 1.4M10.8 10.8l1.4 1.4M12.2 3.8l-1.4 1.4M5.2 10.8l-1.4 1.4" />
    </svg>
  );
}

// spec/app/index.md, "Story: Browse the workspace"
function MobileNavigation({ selection, channelCounts, onSelectNav, visibleChannels, workspaceItems }:
  Pick<HqNavRailProps, "selection" | "channelCounts" | "onSelectNav"> & {
    visibleChannels: readonly { key: ChannelKey; label: string }[];
    workspaceItems: readonly { key: WorkspaceSection; label: string; count?: number }[];
  }) {
  return (
    <select
      aria-label="HQ view" data-story='spec/app/index.md, "Story: Browse the workspace"' data-quint="open"
      className="min-w-0 flex-1 rounded-md border border-input bg-background px-2 py-2 text-sm lg:hidden"
      value={selection.kind === "channel" ? selection.channel : selection.section}
      onChange={(event) => {
        const value = event.currentTarget.value;
        const channel = visibleChannels.find((item) => item.key === value);
        const section = workspaceItems.find((item) => item.key === value);
        if (channel) onSelectNav({ kind: "channel", channel: channel.key });
        else if (section) onSelectNav({ kind: "workspace", section: section.key });
      }}
    >
      <optgroup label="Workspace">
        {workspaceItems.map((item) => (
          <option key={item.key} value={item.key}>{item.label}{item.count === undefined ? "" : ` (${item.count})`}</option>
        ))}
      </optgroup>
      <optgroup label="Channels">
        {visibleChannels.map((item) => (
          <option key={item.key} value={item.key}>{item.key === "all" ? "All channels" : item.label} ({channelCounts[item.key]})</option>
        ))}
      </optgroup>
    </select>
  );
}

export function HqNavRail({
  projectIds,
  selectedProjectId,
  selectedProjectName,
  selection,
  channelCounts,
  todayCount,
  triageNeedsReplyCount,
  peopleCount,
  boardCount,
  accountsCount,
  campaignsCount,
  simulated = true,
  isArmed,
  liveSends,
  renderedTheme,
  busyKey,
  onSelectProject,
  onSelectNav,
  onToggleTheme,
  onOpenClassic,
}: HqNavRailProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  const projectLabel = (id: string) => !simulated && id === selectedProjectId && selectedProjectName.trim()
    ? selectedProjectName
    : formatProjectLabel(id, simulated);
  const visibleChannels = HQ_CHANNELS.filter(
    (ch) => ch.key !== "github" || channelCounts.github > 0,
  );

  const workspaceItems: ReadonlyArray<{ key: WorkspaceSection; label: string; count?: number }> = [
    { key: "today", label: "Today", ...(todayCount !== undefined ? { count: todayCount } : {}) },
    { key: "triage", label: "Replies & Triage", count: triageNeedsReplyCount },
    { key: "people", label: "People", count: peopleCount },
    { key: "board", label: "Board", ...(boardCount !== undefined ? { count: boardCount } : {}) },
    { key: "accounts", label: "Accounts", count: accountsCount },
    { key: "campaigns", label: "Campaigns", count: campaignsCount },
    { key: "agent", label: "Agent & Sync" },
  ];

  const safetyLabel =
    !isArmed && liveSends === 0
      ? simulated
        ? "Local sandbox"
        : "Live workspace"
      : isArmed
        ? `Armed · ${liveSends} sent`
        : `${liveSends} sent`;

  return (
    <aside
      data-hq-rail=""
      aria-label="Workspace navigation"
      className="flex min-h-0 shrink-0 flex-col border-b border-border lg:h-full lg:w-56 lg:border-r lg:border-b-0"
    >
      <div className="relative border-b border-border px-2.5 py-2">
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={menuOpen}
          aria-label="Switch project"
          disabled={busyKey !== null}
          onClick={() => setMenuOpen((prev) => !prev)}
          className="flex h-8 w-full items-center justify-between gap-2 rounded-md px-2 text-left transition-colors hover:bg-secondary"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden="true"
              className="flex size-5 shrink-0 items-center justify-center rounded border border-border bg-card text-xs font-semibold text-foreground"
            >
              {projectLabel(selectedProjectId).slice(0, 1)}
            </span>
            <span className="truncate font-medium text-foreground">
              {projectLabel(selectedProjectId)}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-xs tabular-nums text-muted-foreground">
            <span>{channelCounts.all}</span>
            <svg aria-hidden="true" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" className="size-3">
              <path d="M3 4.5 6 7.5l3-3" />
            </svg>
          </span>
        </button>

        {menuOpen ? (
          <div
            role="listbox"
            aria-label="Projects"
            className="absolute inset-x-2 top-11 z-40 max-h-[60dvh] overflow-y-auto rounded-lg border border-input bg-popover py-1 shadow-md"
          >
            {projectIds.map((pid) => {
              const active = pid === selectedProjectId;
              return (
                <button
                  key={pid}
                  type="button"
                  role="option"
                  aria-selected={active}
                  disabled={busyKey !== null}
                  onClick={() => {
                    setMenuOpen(false);
                    onSelectProject(pid);
                  }}
                  className={
                    active
                      ? "flex w-full items-center justify-between px-3 py-1.5 text-left text-xs font-medium text-foreground bg-secondary"
                      : "flex w-full items-center justify-between px-3 py-1.5 text-left text-xs text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                  }
                >
                  <span className="truncate">{projectLabel(pid)}</span>
                  {active ? (
                    <svg aria-hidden="true" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" className="size-3 text-foreground">
                      <path d="M2.5 6.2 5 8.6 9.5 3.5" />
                    </svg>
                  ) : null}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      <div className="flex items-center gap-2 px-2 py-2 lg:block lg:pb-0">
        <a data-story='spec/app/index.md, "Story: Browse the workspace"' data-quint="open"
          className="block shrink-0 rounded-md border border-border bg-card px-3 py-2 text-sm font-medium hover:bg-secondary"
          href={dashboardLink(selectedProjectId)}>Project dashboard</a>
          <a className="block shrink-0 rounded-md border border-border bg-card px-3 py-2 text-sm font-medium hover:bg-secondary lg:mt-2" href="?sharing">Share projects</a>
        <MobileNavigation selection={selection} channelCounts={channelCounts} onSelectNav={onSelectNav}
          visibleChannels={visibleChannels} workspaceItems={workspaceItems} />
      </div>
      <div className="hidden flex-1 overflow-y-auto px-2 py-3 lg:block">
        <nav aria-label="Channels" className="space-y-0.5">
          <div className="px-2 pb-1 text-xs font-medium uppercase tracking-wider text-muted-foreground/80">
            Channels
          </div>
          {visibleChannels.map((ch) => {
            const active = selection.kind === "channel" && selection.channel === ch.key;
            const count = channelCounts[ch.key];
            const empty = ch.key !== "all" && count === 0;
            return (
              <button
                key={ch.key}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => onSelectNav({ kind: "channel", channel: ch.key })}
                className={
                  active
                    ? "flex w-full items-center justify-between gap-2 rounded-md bg-secondary px-2 py-1.5 text-left font-medium text-foreground"
                    : empty
                      ? "flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-muted-foreground/55 transition-colors hover:bg-secondary/60 hover:text-foreground"
                      : "flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground"
                }
              >
                <span className="flex min-w-0 items-center gap-2">
                  <NavIcon kind={ch.key} />
                  <span className="truncate">{ch.label}</span>
                </span>
                {count > 0 ? (
                  <>
                    {" "}
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{count}</span>
                  </>
                ) : null}
              </button>
            );
          })}
        </nav>

        <nav aria-label="Workspace" className="mt-5 space-y-0.5">
          <div className="px-2 pb-1 text-xs font-medium uppercase tracking-wider text-muted-foreground/80">
            Workspace
          </div>
          {workspaceItems.map((item) => {
            const active = selection.kind === "workspace" && selection.section === item.key;
            return (
              <button
                key={item.key}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => onSelectNav({ kind: "workspace", section: item.key })}
                className={
                  active
                    ? "flex w-full items-center justify-between gap-2 rounded-md bg-secondary px-2 py-1.5 text-left font-medium text-foreground"
                    : "flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground"
                }
              >
                <span className="flex min-w-0 items-center gap-2">
                  <NavIcon kind={item.key} />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.count !== undefined ? (
                  <>
                    {" "}
                    <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">{item.count}</span>
                  </>
                ) : null}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2.5 text-xs text-muted-foreground">
        <span
          className="flex min-w-0 items-center gap-1.5"
          title={`Armed: ${String(isArmed)} · Live sends: ${liveSends}`}
        >
          <span
            aria-hidden="true"
            className={isArmed ? "size-1.5 shrink-0 rounded-full bg-warn" : "size-1.5 shrink-0 rounded-full bg-ok"}
          />
          <span className="truncate">{safetyLabel}</span>
        </span>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label={renderedTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            title={renderedTheme === "dark" ? "Light mode" : "Dark mode"}
            onClick={onToggleTheme}
            className="flex size-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            {renderedTheme === "dark" ? (
              <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className="size-3.5">
                <circle cx="8" cy="8" r="2.8" />
                <path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1" />
              </svg>
            ) : (
              <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className="size-3.5">
                <path d="M12.6 10.2A5.2 5.2 0 0 1 5.8 3.4 5.4 5.4 0 1 0 12.6 10.2Z" />
              </svg>
            )}
          </button>
          <button
            type="button"
            disabled={busyKey !== null}
            onClick={onOpenClassic}
            className="rounded px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            Audit
          </button>
        </div>
      </div>
    </aside>
  );
}
