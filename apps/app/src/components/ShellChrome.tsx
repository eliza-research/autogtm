// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import type { PipelineStatus, ProjectData, SurfaceId, TrackData } from "../data/types.ts";
import { BrandBolt, NavIcon } from "./icons.tsx";

export interface NavItem {
  readonly id: SurfaceId;
  readonly label: string;
  readonly badge?: number;
  readonly enabled: boolean;
}

export interface SidebarRailProps {
  readonly activeProject: ProjectData;
  readonly projectList: readonly ProjectData[];
  readonly activeSurface: SurfaceId;
  readonly navItems: readonly NavItem[];
  readonly activeModuleCount: number;
  readonly syncOn: boolean;
  readonly onHome: () => void;
  readonly onSelectProject: (projectId: string) => void;
  readonly onOpenNewProject: () => void;
  readonly onOpenSurface: (surface: SurfaceId) => void;
  readonly onOpenModules: () => void;
  readonly onOpenSync: () => void;
}

export function SidebarRail({
  activeProject,
  projectList,
  activeSurface,
  navItems,
  activeModuleCount,
  syncOn,
  onHome,
  onSelectProject,
  onOpenNewProject,
  onOpenSurface,
  onOpenModules,
  onOpenSync,
}: SidebarRailProps) {
  return (
    <aside
      aria-label="Workspace navigation"
      className="flex flex-col border-b border-border bg-secondary md:sticky md:top-0 md:h-screen md:border-r md:border-b-0"
    >
      <div className="flex items-center justify-between px-3.5 py-3">
        <button
          type="button"
          data-story='spec/app/index.md, "Story: Navigate and operate the unified workspace"'
          data-quint="home"
          onClick={onHome}
          className="flex items-center gap-2 font-bold tracking-tight"
        >
          <BrandBolt />
          <span className="text-sm">AutoGTM</span>
        </button>
        <span className="rounded-full bg-accent px-2 py-0.5 font-mono text-[10px] font-semibold text-primary">v2</span>
      </div>

      <div className="flex flex-col gap-1.5 px-3 pb-3">
        <select
          aria-label="Active project"
          data-story='spec/app/index.md, "Story: Navigate and operate the unified workspace"'
          data-quint="selectProject"
          value={activeProject.id}
          onChange={(e) => onSelectProject(e.target.value)}
          className="w-full rounded-lg border border-input bg-card px-2.5 py-1.5 text-xs font-semibold shadow-sm"
        >
          {projectList.map((proj) => (
            <option key={proj.id} value={proj.id}>
              {proj.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={onOpenNewProject}
          className="w-full rounded-lg border border-dashed border-input bg-card/60 px-2.5 py-1 text-left text-[11px] font-semibold text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          + New Project
        </button>
      </div>

      <nav aria-label="Surfaces" className="flex flex-1 flex-row gap-1 overflow-x-auto px-2.5 pb-2 md:flex-col">
        {navItems
          .filter((item) => item.enabled)
          .map((item) => {
            const isCurrent = activeSurface === item.id;
            const cls = `flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
              isCurrent
                ? "border border-border bg-card font-semibold text-foreground shadow-sm"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            }`;
            const content = (
              <>
                <NavIcon kind={item.id} />
                <span>{item.label}</span>
                {item.badge !== undefined && (
                  <span className="ml-auto rounded-full bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-muted-foreground">
                    {item.badge.toLocaleString()}
                  </span>
                )}
              </>
            );
            if (item.id === "today") {
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isCurrent ? "page" : undefined}
                  data-story='spec/app/index.md, "Story: Navigate and operate the unified workspace"'
                  data-quint="home"
                  data-surface={item.id}
                  onClick={() => onOpenSurface(item.id)}
                  className={cls}
                >
                  {content}
                </button>
              );
            }
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isCurrent ? "page" : undefined}
                data-story='spec/app/index.md, "Story: Navigate and operate the unified workspace"'
                data-quint="open"
                data-surface={item.id}
                onClick={() => onOpenSurface(item.id)}
                className={cls}
              >
                {content}
              </button>
            );
          })}
      </nav>

      <div className="flex flex-col gap-1.5 border-t border-border p-3">
        <button
          type="button"
          onClick={onOpenModules}
          className="flex items-center justify-between rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium hover:bg-accent"
        >
          <span className="inline-flex items-center gap-2">
            <NavIcon kind="modules" />
            <span>Modules</span>
          </span>
          <span className="rounded-full bg-accent px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary">
            {activeModuleCount}/7
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenSync}
          className="flex items-center justify-between rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium hover:bg-accent"
        >
          <span className="inline-flex items-center gap-2">
            <NavIcon kind="sync" />
            <span>autogtm.xyz</span>
          </span>
          <span className={`size-2 rounded-full ${syncOn ? "bg-ok" : "bg-muted-foreground"}`} />
        </button>
      </div>
    </aside>
  );
}

export interface TopBarProps {
  readonly surfaceLabel: string;
  readonly projectName: string;
  readonly tracks: readonly TrackData[];
  readonly activeTrack: string | null;
  readonly totalOrgs: number;
  readonly armed: boolean;
  readonly isLive: boolean;
  readonly pendingApprovals: number;
  readonly canApprove: boolean;
  readonly scheme: "light" | "dark";
  readonly onSelectTrack: (slug: string | null) => void;
  readonly onToggleTrackStatus: (slug: string, nextStatus: PipelineStatus) => void;
  readonly onOpenNewTrack: () => void;
  readonly onQuickApprove: () => void;
  readonly onToggleScheme: () => void;
}

export function TopBar({
  surfaceLabel,
  projectName,
  tracks,
  activeTrack,
  totalOrgs,
  armed,
  isLive,
  pendingApprovals,
  canApprove,
  scheme,
  onSelectTrack,
  onToggleTrackStatus,
  onOpenNewTrack,
  onQuickApprove,
  onToggleScheme,
}: TopBarProps) {
  const selectedTrackObj = activeTrack ? tracks.find((t) => t.slug === activeTrack) ?? null : null;

  return (
    <header className="flex flex-col border-b border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
        <div className="flex items-center gap-2.5">
          <h1 className="text-base font-bold tracking-tight">{surfaceLabel}</h1>
          <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
            {projectName}
          </span>
          {selectedTrackObj && (
            <span className="rounded-full bg-accent px-2.5 py-0.5 text-xs font-semibold text-primary">
              {selectedTrackObj.name}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {pendingApprovals > 0 && (
            <button
              type="button"
              data-story='spec/app/index.md, "Story: Navigate and operate the unified workspace"'
              data-quint="approveDraft"
              disabled={!canApprove && !isLive}
              onClick={onQuickApprove}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground disabled:opacity-40"
            >
              <span>Approve next</span>
              <span className="font-mono text-[10px]">({pendingApprovals.toLocaleString()})</span>
            </button>
          )}
          <span
            data-armed={String(armed)}
            className="inline-flex items-center gap-1.5 rounded-full bg-ok-wash px-2.5 py-1 text-xs font-semibold text-ok"
          >
            <NavIcon kind="shield" />
            <span>{armed ? "Armed" : "Disarmed"}</span>
          </span>
          <span className="hidden rounded-full bg-secondary px-2.5 py-1 font-mono text-[11px] text-muted-foreground sm:inline-flex">
            {isLive ? "SQLite Live" : "Local Demo"}
          </span>
          <button
            type="button"
            aria-label="Toggle color theme"
            onClick={onToggleScheme}
            className="inline-flex size-8 items-center justify-center rounded-lg border border-input bg-card hover:bg-secondary"
          >
            <NavIcon kind={scheme === "light" ? "moon" : "sun"} />
          </button>
        </div>
      </div>

      <div
        aria-label="Campaign tracks"
        className="flex flex-wrap items-center gap-1.5 border-t border-border bg-secondary/50 px-5 py-2"
      >
        <button
          type="button"
          onClick={() => onSelectTrack(null)}
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
            activeTrack === null
              ? "bg-primary text-primary-foreground"
              : "bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
          }`}
        >
          <span>All Tracks</span>
          {activeTrack === null && (
            <span className="font-mono text-[10px] opacity-85">({totalOrgs.toLocaleString()})</span>
          )}
        </button>

        {tracks.map((track) => {
          const isCurrent = activeTrack === track.slug;
          return (
            <button
              key={track.slug}
              type="button"
              onClick={() => onSelectTrack(track.slug)}
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                isCurrent
                  ? "bg-primary text-primary-foreground"
                  : "bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              {track.status === "paused" && (
                <span className="size-1.5 rounded-full bg-warn" aria-hidden="true" />
              )}
              <span>{track.name}</span>
              <span className="font-mono text-[10px] opacity-80">({track.orgsCount.toLocaleString()})</span>
            </button>
          );
        })}

        {selectedTrackObj && (
          <button
            type="button"
            onClick={() =>
              onToggleTrackStatus(
                selectedTrackObj.slug,
                selectedTrackObj.status === "paused" ? "active" : "paused",
              )
            }
            className="rounded-full border border-input bg-card px-2.5 py-1 text-[11px] font-semibold text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            {selectedTrackObj.status === "paused" ? "Resume Track" : "Pause Track"}
          </button>
        )}

        <button
          type="button"
          onClick={onOpenNewTrack}
          className="ml-auto rounded-full border border-dashed border-input bg-card px-2.5 py-1 text-[11px] font-semibold text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          + Track
        </button>
      </div>
    </header>
  );
}
