// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import { hashTone, initialsOf, toneBgClass, toneVar } from "../data/tones.ts";
import type { ChannelKind, ToneKind } from "../data/types.ts";

export function OrgEmblem({ name, size = "md" }: { readonly name: string; readonly size?: "sm" | "md" }) {
  const cls = size === "sm" ? "size-5 text-[10px]" : "size-6 text-[11px]";
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-md font-bold tracking-tight ${cls} ${toneBgClass(hashTone(name))}`}
      aria-hidden="true"
    >
      {initialsOf(name)}
    </span>
  );
}

export function AvatarChip({ name, tone }: { readonly name: string; readonly tone?: ToneKind }) {
  return (
    <span
      className={`inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${toneBgClass(tone ?? hashTone(name))}`}
      aria-hidden="true"
    >
      {initialsOf(name)}
    </span>
  );
}

function channelTone(kind: ChannelKind): ToneKind {
  if (kind === "Email" || kind === "Reddit" || kind === "Video") return "destructive";
  if (kind === "Funding") return "ok";
  if (kind === "Events") return "warn";
  if (kind === "Telegram" || kind === "Blog" || kind === "GitHub") return "info";
  return "primary";
}

export function ChannelBadge({ kind, size = 18 }: { readonly kind: ChannelKind; readonly size?: number }) {
  const fill = toneVar(channelTone(kind));
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className="shrink-0" aria-hidden="true">
      <rect width="24" height="24" rx="6" fill={fill} />
      {kind === "Email" && (
        <path d="M5.5 8.2v7.6h2.2v-4.5l4.3 3.2 4.3-3.2v4.5h2.2V8.2L12 13.1 5.5 8.2Z" fill="var(--primary-foreground)" />
      )}
      {kind === "LinkedIn" && (
        <path
          d="M7.5 10.2h2.2v6.8H7.5v-6.8Zm1.1-3.5a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6Zm3.1 3.5h2.1v1h.03c.3-.56 1.03-1.15 2.12-1.15 2.27 0 2.69 1.5 2.69 3.44V17h-2.2v-3.1c0-.74-.02-1.7-1.03-1.7-1.04 0-1.2.81-1.2 1.64V17h-2.2v-6.8Z"
          fill="var(--primary-foreground)"
        />
      )}
      {kind === "X" && (
        <path
          d="M16.9 6.5h2.1l-4.6 5.25L19.8 18h-4.2l-3.3-4.3L8.5 18H6.4l4.9-5.6L6.1 6.5h4.3l3 3.95 3.5-3.95Zm-.74 10.3h1.16L9.78 7.64H8.54l7.62 9.16Z"
          fill="var(--primary-foreground)"
        />
      )}
      {kind === "GitHub" && (
        <circle cx="12" cy="12" r="5" fill="none" stroke="var(--primary-foreground)" strokeWidth="2.2" />
      )}
      {kind === "Reddit" && (
        <circle cx="12" cy="13" r="4.8" fill="var(--primary-foreground)" />
      )}
      {kind === "Telegram" && (
        <path d="M17.8 7.2 6.4 11.6l3.2 1.1 5.9-3.9-4.5 4.4v3l2.2-1.7 2.8 2 1.8-9.3Z" fill="var(--primary-foreground)" />
      )}
      {kind === "Hiring" && (
        <rect x="6.5" y="8" width="11" height="9" rx="1.8" fill="var(--primary-foreground)" />
      )}
      {kind === "Events" && (
        <rect x="6.5" y="7.5" width="11" height="10" rx="2" fill="var(--primary-foreground)" />
      )}
      {kind === "Funding" && (
        <path d="M6.5 15.5 10.5 11.5l2.8 2.8 4.2-5" stroke="var(--primary-foreground)" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      )}
      {kind === "Blog" && (
        <path d="M7.5 8.5h9M7.5 12h9M7.5 15.5h6" stroke="var(--primary-foreground)" strokeWidth="2" strokeLinecap="round" />
      )}
      {kind === "Video" && (
        <polygon points="10,8 17,12 10,16" fill="var(--primary-foreground)" />
      )}
    </svg>
  );
}

export function BrandBolt() {
  return (
    <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground" aria-hidden="true">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
      </svg>
    </span>
  );
}

export function NavIcon({ kind }: { readonly kind: "today" | "markets" | "signals" | "inbox" | "content" | "modules" | "sync" | "shield" | "sun" | "moon" }) {
  if (kind === "today") {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="3" width="7" height="9" rx="1.5" />
        <rect x="14" y="3" width="7" height="5" rx="1.5" />
        <rect x="14" y="12" width="7" height="9" rx="1.5" />
        <rect x="3" y="16" width="7" height="5" rx="1.5" />
      </svg>
    );
  }
  if (kind === "markets") {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <line x1="3" y1="10" x2="21" y2="10" />
        <line x1="9" y1="4" x2="9" y2="20" />
      </svg>
    );
  }
  if (kind === "signals") {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
      </svg>
    );
  }
  if (kind === "inbox") {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <polyline points="22 12 16 12 14 15 10 15 8 12 2 12" />
        <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
      </svg>
    );
  }
  if (kind === "content") {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 20h9" />
        <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
      </svg>
    );
  }
  if (kind === "modules") {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
      </svg>
    );
  }
  if (kind === "sync") {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
      </svg>
    );
  }
  if (kind === "sun") {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" aria-hidden="true">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
      </svg>
    );
  }
  if (kind === "moon") {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" aria-hidden="true">
        <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
      </svg>
    );
  }
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </svg>
  );
}
