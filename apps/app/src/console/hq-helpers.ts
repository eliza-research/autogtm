import {
  type AccountRosterEntry,
  type ActivityAccountType,
  type ActivityDirection,
  type ActivityStatus,
  type CrmSummaryResponse,
  type GojiberryApprovalItem,
  type GojiberryCuaAction,
  type GojiberrySnapshot,
  type HqPlaybooksSnapshot,
  type InboxTriageItem,
  type LiveActivityItem,
  type LiveActivityMetrics,
} from "./gojiberry-types.ts";
import { livePlaybooks } from "./live-playbooks.ts";

export type HqThemeSetting = "system" | "light" | "dark";
export type IrBadgeKind = "clear" | "review" | null;
export type ChannelKey = "all" | "email" | "x" | "linkedin" | "messaging" | "social" | "reddit" | "luma" | "github";
export type WorkspaceSection = "today" | "triage" | "people" | "board" | "accounts" | "campaigns" | "agent";
export type NavSelection =
  | { kind: "channel"; channel: ChannelKey }
  | { kind: "workspace"; section: WorkspaceSection };

export interface ChannelMeta {
  key: ChannelKey;
  label: string;
}

export const HQ_CHANNELS: readonly ChannelMeta[] = [
  { key: "all", label: "All" },
  { key: "email", label: "Email" },
  { key: "x", label: "X / Twitter" },
  { key: "linkedin", label: "LinkedIn" },
  { key: "messaging", label: "Telegram & iMessage" },
  { key: "social", label: "Instagram & TikTok" },
  { key: "reddit", label: "Reddit" },
  { key: "luma", label: "Luma & Events" },
  { key: "github", label: "GitHub & HN" },
];

export interface UnifiedInboxMessage {
  id: string;
  source: "cua" | "approval";
  channelKey: Exclude<ChannelKey, "all">;
  channelLabel: string;
  bucket: "review" | "staged" | "approved" | "skipped";
  recipient: string;
  subject: string;
  preview: string;
  body: string;
  copyVariant: string | null;
  waveLabel: string | null;
  needsIrReview: boolean;
  campaignLabel: string;
  stopBeforeButton: string | null;
  screenshotUrl: string | null;
  createdAt: number;
  approvalItem?: GojiberryApprovalItem;
  cuaAction?: GojiberryCuaAction;
}

export interface PipelineLeadRow {
  crmHolds?: readonly string[];
  id: string;
  company: string;
  companyDomain: string | null;
  person: string;
  title: string | null;
  wave: string;
  channel: string;
  copyVariant: string;
  statusLabel: string;
  statusTone: "ok" | "warn" | "danger" | "neutral";
  isHot: boolean;
  irStatus: IrBadgeKind;
  isReplied: boolean;
  isFenced: boolean;
  email: string | null;
  linkedin: string | null;
  xHandle: string | null;
  signalSummary: string | null;
  whySurfaced: string[];
}

const PROJECT_LABELS: Readonly<Record<string, string>> = {
  "alpha-phone": "Alpha Phone",
  "the-network-vip": "The Network",
  "meat-proxy": "Meat Proxy",
  "slop-cash": "Slop.cash",
  "slop-tech": "Slop.tech",
};

const PROJECT_ORDER: readonly string[] = [
  "alpha-phone",
  "the-network-vip",
  "meat-proxy",
  "slop-cash",
  "slop-tech",
];

const PROJECT_HANDLES: Readonly<Record<string, string>> = {
  "alpha-phone": "@alphaphone",
  "the-network-vip": "@thenetwork_vip",
  "meat-proxy": "@MeatProxyHelp",
  "slop-cash": "@slop_cash",
  "slop-tech": "@slop_tech",
};

export function formatProjectLabel(productId: string, simulated = false): string {
  return (
    (simulated ? PROJECT_LABELS[productId] : undefined) ??
    productId
      .split(/[-_]+/u)
      .filter(Boolean)
      .map((part) => (part[0]?.toUpperCase() ?? "") + part.slice(1))
      .join(" ")
  );
}

export function sortProductIds(productIds: readonly string[], simulated: boolean): string[] {
  if (!simulated) return [...productIds].sort();
  return [...productIds].sort((a, b) => {
    const idxA = PROJECT_ORDER.indexOf(a);
    const idxB = PROJECT_ORDER.indexOf(b);
    if (idxA >= 0 && idxB >= 0) return idxA - idxB;
    if (idxA >= 0) return -1;
    if (idxB >= 0) return 1;
    return a.localeCompare(b);
  });
}

export function readInitialTheme(): HqThemeSetting {
  if (typeof window === "undefined") return "system";
  try {
    const saved = window.localStorage.getItem("color-scheme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    return "system";
  }
  return "system";
}

export function resolveRenderedTheme(setting: HqThemeSetting): "light" | "dark" {
  if (setting === "light" || setting === "dark") return setting;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return "light";
}

export function applyThemePreference(next: HqThemeSetting): void {
  if (typeof document === "undefined") return;
  const metaContent = next === "system" ? "light dark" : next;
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.setAttribute("content", metaContent);
  document.documentElement.classList.remove("light", "dark");
  if (next === "light" || next === "dark") {
    document.documentElement.classList.add(next);
  }
  try {
    if (next === "system") {
      window.localStorage.removeItem("color-scheme");
    } else {
      window.localStorage.setItem("color-scheme", next);
    }
  } catch {
    return;
  }
}

export function nextTwoStateTheme(current: HqThemeSetting): HqThemeSetting {
  const rendered = resolveRenderedTheme(current);
  const target: "light" | "dark" = rendered === "dark" ? "light" : "dark";
  const systemDark =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
  const systemScheme: "light" | "dark" = systemDark ? "dark" : "light";
  return target === systemScheme ? "system" : target;
}

export function normalizeChannelKey(raw: string): Exclude<ChannelKey, "all"> {
  const value = raw.trim().toLowerCase();
  if (
    value === "email" ||
    value === "gmail" ||
    value === "proton" ||
    value === "protonmail" ||
    value === "proton_mail" ||
    value === "apollo" ||
    value === "instantly"
  ) {
    return "email";
  }
  if (value === "x" || value === "twitter" || value === "x-ads") return "x";
  if (value === "linkedin") return "linkedin";
  if (value === "telegram" || value === "imessage" || value === "sms" || value === "whatsapp" || value === "discord") {
    return "messaging";
  }
  if (value === "reddit") return "reddit";
  if (value === "instagram" || value === "tiktok" || value === "youtube" || value === "facebook" || value === "meta-ads") {
    return "social";
  }
  if (value === "luma" || value === "events" || value === "partiful") return "luma";
  return "github";
}

export function formatChannelName(raw: string): string {
  const normalized = raw.trim().toLowerCase();
  const labels: Readonly<Record<string, string>> = {
    email: "Email",
    gmail: "Gmail",
    proton: "Proton Mail",
    protonmail: "Proton Mail",
    proton_mail: "Proton Mail",
    x: "X",
    linkedin: "LinkedIn",
    instagram: "Instagram",
    tiktok: "TikTok",
    luma: "Luma",
    reddit: "Reddit",
    github: "GitHub",
    hackernews: "Hacker News",
    youtube: "YouTube",
    facebook: "Facebook",
    discord: "Discord",
    apollo: "Apollo",
    instantly: "Instantly",
    "meta-ads": "Meta / X Ads",
    "x-ads": "X Ads",
    telegram: "Telegram",
    imessage: "iMessage",
    events: "Luma",
  };
  return labels[normalized] ?? raw;
}

export interface InferredAccountTypeInfo {
  type: ActivityAccountType;
  label: string;
  shortLabel: string;
}

function formatSocialAccountLabel(platform: string, short: boolean): string {
  const normalized = platform.trim().toLowerCase();
  if (normalized === "x" || normalized === "twitter") return short ? "X" : "X / Twitter";
  return formatChannelName(platform);
}

export type LiveDirectionFilter = "all" | "sent_published" | "received" | "needs_reply";
export type LiveAccountTypeFilter = "all" | ActivityAccountType;

export const LIVE_DIRECTION_FILTERS: ReadonlyArray<{ value: LiveDirectionFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "sent_published", label: "Sent / Published" },
  { value: "received", label: "Received" },
  { value: "needs_reply", label: "Needs Reply" },
];

export const LIVE_ACCOUNT_TYPE_FILTERS: ReadonlyArray<{ value: LiveAccountTypeFilter; label: string }> = [
  { value: "all", label: "All Types" },
  { value: "personal_gmail", label: "Personal Gmail" },
  { value: "proton_mail", label: "Proton Mail" },
  { value: "google_workspace", label: "Workspace" },
  { value: "domain_email", label: "Domain Email" },
  { value: "social", label: "Social" },
];

export function isSentOrPublished(item: LiveActivityItem): boolean {
  return item.status !== "draft" &&
    (item.direction !== "inbound" || item.status === "sent" || item.status === "published");
}

export function filterLiveActivityItems(
  items: readonly LiveActivityItem[],
  directionFilter: LiveDirectionFilter,
  accountTypeFilter: LiveAccountTypeFilter,
  rawQuery: string,
): LiveActivityItem[] {
  const q = rawQuery.trim().toLowerCase();
  return items.filter((item) => {
    if (directionFilter === "sent_published") {
      if (!isSentOrPublished(item)) return false;
    } else if (directionFilter === "received") {
      if (item.direction !== "inbound" && item.status !== "received" && item.status !== "replied") {
        return false;
      }
    } else if (directionFilter === "needs_reply") {
      if (item.status !== "needs_reply") return false;
    }

    if (accountTypeFilter !== "all" && item.accountType !== accountTypeFilter) {
      return false;
    }

    if (q) {
      const hay = `${item.accountLabel} ${item.accountType} ${item.channel} ${item.fromAddr} ${item.toAddr ?? ""} ${item.subject ?? ""} ${item.bodyPreview} ${item.externalKey}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function formatActivityAccountType(
  accountType: ActivityAccountType,
  channel?: string,
  variant: "short" | "full" = "short",
): string {
  if (accountType === "personal_gmail") return "Personal Gmail";
  if (accountType === "proton_mail") return "Proton Mail";
  if (accountType === "google_workspace") return variant === "full" ? "Google Workspace" : "Workspace";
  if (accountType === "domain_email") return "Domain Email";
  if (channel) return formatSocialAccountLabel(channel, variant === "short");
  return "Social";
}

export function inferAccountTypeInfo(
  account: Pick<AccountRosterEntry, "platform" | "handleOrEmail" | "label" | "notes" | "accountType">,
): InferredAccountTypeInfo {
  if (account.accountType) {
    const label = formatActivityAccountType(account.accountType, account.platform, "full");
    const shortLabel = formatActivityAccountType(account.accountType, account.platform, "short");
    return { type: account.accountType, label, shortLabel };
  }

  const platform = account.platform.trim().toLowerCase();
  const handle = account.handleOrEmail.trim().toLowerCase();
  const context = `${account.label} ${account.notes ?? ""}`.toLowerCase();

  if (platform === "x" || platform === "twitter") {
    return { type: "social", label: "X / Twitter", shortLabel: "X" };
  }

  const looksLikeEmail =
    platform === "gmail" ||
    platform === "email" ||
    platform === "proton" ||
    platform === "protonmail" ||
    platform === "proton_mail" ||
    (handle.includes("@") && !handle.startsWith("@"));

  if (looksLikeEmail) {
    const domain = handle.includes("@") && !handle.startsWith("@") ? (handle.split("@")[1] ?? "") : "";
    if (
      platform.includes("proton") ||
      domain === "proton.me" ||
      domain === "protonmail.com" ||
      domain === "pm.me" ||
      domain === "protonmail.ch" ||
      context.includes("proton")
    ) {
      return { type: "proton_mail", label: "Proton Mail", shortLabel: "Proton Mail" };
    }
    if (
      domain === "gmail.com" ||
      domain === "googlemail.com" ||
      context.includes("personal gmail")
    ) {
      return { type: "personal_gmail", label: "Personal Gmail", shortLabel: "Personal Gmail" };
    }
    if (
      context.includes("domain email") ||
      context.includes("website email") ||
      context.includes("cloudflare") ||
      context.includes("resend") ||
      context.includes("custom domain") ||
      (platform === "email" && !context.includes("workspace") && !context.includes("gsuite"))
    ) {
      return { type: "domain_email", label: "Domain Email", shortLabel: "Domain Email" };
    }
    if (
      context.includes("workspace") ||
      context.includes("gsuite") ||
      (platform === "gmail" && domain.length > 0)
    ) {
      return { type: "google_workspace", label: "Google Workspace", shortLabel: "Workspace" };
    }
    return { type: "domain_email", label: "Domain Email", shortLabel: "Domain Email" };
  }

  return {
    type: "social",
    label: formatSocialAccountLabel(platform, false),
    shortLabel: formatSocialAccountLabel(platform, true),
  };
}

export function formatActivityDirection(direction: ActivityDirection): string {
  if (direction === "inbound") return "Received";
  if (direction === "outbound") return "Sent";
  return "Published";
}

export function formatActivityStatus(status: ActivityStatus): string {
  if (status === "needs_reply") return "Needs Reply";
  if (status === "sent") return "Sent";
  if (status === "received") return "Received";
  if (status === "published") return "Published";
  if (status === "replied") return "Replied";
  return "Draft";
}

export function formatActivityMetrics(metrics: LiveActivityMetrics | null): string | null {
  if (!metrics) return null;
  const parts: string[] = [];
  if (typeof metrics.views === "number") parts.push(`${metrics.views.toLocaleString("en-US")} views`);
  if (typeof metrics.likes === "number") parts.push(`${metrics.likes.toLocaleString("en-US")} likes`);
  if (typeof metrics.reposts === "number") parts.push(`${metrics.reposts.toLocaleString("en-US")} reposts`);
  if (typeof metrics.replies === "number") parts.push(`${metrics.replies.toLocaleString("en-US")} replies`);
  if (typeof metrics.bookmarks === "number") parts.push(`${metrics.bookmarks.toLocaleString("en-US")} bookmarks`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function extractIrStatus(
  summary: string | null | undefined,
  vertical: string | null | undefined,
  keywords?: readonly string[],
): IrBadgeKind {
  const kw = keywords ?? [];
  if (kw.includes("ir-review-required")) return "review";
  if (kw.includes("ir-clear")) return "clear";
  const combined = `${vertical ?? ""} ${summary ?? ""}`;
  if (/\[NEEDS IR REVIEW\]|IR:yes|Needs IR\/Legal Review:\s*YES/iu.test(combined)) return "review";
  if (/\[IR CLEAR\]|IR:no|Needs IR\/Legal Review:\s*NO/iu.test(combined)) return "clear";
  return null;
}

function cleanDisplayText(raw: string): string {
  return raw
    .replace(/\s*\[(?:NEEDS IR REVIEW|IR CLEAR|Copy [A-C]|W\d-\d{3}|OPEN-SOURCE[^\]]*)\]\s*/giu, " ")
    .replace(/\s*\[(?:OWNER|ENG|LEGAL|IR|PR|SALES|TODO|TBD)(?::[^\]]*)?\]/giu, "")
    .replace(/^W\d-\d{3}\s+/u, "")
    .replace(/\s*\(Wave\s+\d+,\s*Copy\s+[A-C]\)/giu, "")
    .replace(/\s*\(Copy\s+A\/B\)/giu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

function cleanHumanSummary(raw: string): string {
  return raw
    .replace(/^\[(?:NEEDS IR REVIEW|IR CLEAR)\]\s*/giu, "")
    .replace(/^\[W\d-\d{3}\]\s*/giu, "")
    .replace(/^\[[^\]]+\]\s*—\s*/u, "")
    .replace(/\s*—\s*Route:.*$/iu, "")
    .replace(/\s*—\s*Depends on:.*$/iu, "")
    .replace(/\s*—\s*Ask:\s*/iu, " Ask: ")
    .replace(/\s*\[(?:OWNER|ENG|LEGAL|IR|PR|SALES|TODO|TBD)(?::[^\]]*)?\]/giu, "")
    .replace(/\s*copySha256[^.\n]*\.?/giu, "")
    .replace(/\s*Claims:\s*S\d+(?:,\s*S\d+)*/giu, "")
    .replace(/\s+([.,;])/gu, "$1")
    .replace(/\s+/gu, " ")
    .trim();
}

function humanRecipientFromPersona(persona: string, productId: string, simulated: boolean): string {
  if (!simulated) return cleanDisplayText(persona);
  if (persona === "cami-ai") return "Cami (AI Host)";
  if (persona === "astro-video") return `${formatProjectLabel(productId, true)} Video`;
  if (persona === "technical-blog") return `${formatProjectLabel(productId, true)} Builders`;
  if (persona === "official") return PROJECT_HANDLES[productId] ?? formatProjectLabel(productId, true);
  return cleanDisplayText(persona);
}

function parseDraftContent(
  rawTitle: string,
  rawBody: string,
  rawTarget: string,
  productId: string,
  simulated: boolean,
): { recipient: string; subject: string; body: string; needsIrReview: boolean; copyVariant: string | null } {
  const copyMatch = /\bCopy\s+([A-C])\b/iu.exec(`${rawTitle} ${rawBody}`);
  const copyVariant = copyMatch?.[1] ? copyMatch[1].toUpperCase() : null;
  const needsIrReview = extractIrStatus(`${rawTitle}\n${rawBody}`, null) === "review";

  let recipient = humanRecipientFromPersona(rawTarget, productId, simulated);
  let subject = cleanDisplayText(rawTitle);
  const lines = rawBody.split(/\r?\n/u);
  const keptLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const targetMatch = /^Target:\s*([^·\n]+)/iu.exec(trimmed);
    if (targetMatch?.[1]) {
      const cleanedTarget = targetMatch[1].replace(/\s*\([^)]*\)\s*$/u, "").trim();
      if (cleanedTarget) recipient = cleanedTarget;
      continue;
    }
    const subjectMatch = /^Subject:\s*(.+)$/iu.exec(trimmed);
    if (subjectMatch?.[1]) {
      subject = cleanDisplayText(subjectMatch[1]);
      continue;
    }
    if (/^(?:Needs IR\/Legal Review|Claims:|Route:|Depends on:)/iu.test(trimmed)) continue;
    keptLines.push(line);
  }

  const cleanedBody = keptLines
    .join("\n")
    .replace(/\s*\(Wave\s+\d+,\s*Copy\s+[A-C]\)/giu, "")
    .replace(/\s*\(human-reviewed submission only\)/giu, "")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();

  return {
    recipient,
    subject: subject || cleanDisplayText(rawTitle),
    body: cleanedBody || cleanHumanSummary(rawBody),
    needsIrReview,
    copyVariant,
  };
}

function firstPreviewLine(body: string): string {
  const singleLine = body
    .split(/\r?\n/u)
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ");
  if (singleLine.length <= 140) return singleLine;
  const sliced = singleLine.slice(0, 140);
  const lastSpace = sliced.lastIndexOf(" ");
  const cut = lastSpace > 80 ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.replace(/[,:;.\-\s]+$/u, "")}…`;
}

function inferDemoCampaignName(
  productId: string,
  channelKey: Exclude<ChannelKey, "all">,
  title: string,
  playbooks: HqPlaybooksSnapshot,
): string {
  const campaigns = playbooks.projectPlaybooks[productId]?.campaigns ?? [];
  const lower = title.toLowerCase();
  if (productId === "alpha-phone") {
    if (lower.includes("cami") || lower.includes("astro") || channelKey === "social") {
      return campaigns[2]?.name ?? "Official & Cami Launch Videos";
    }
    if (
      lower.includes("eliza") ||
      lower.includes("show hn") ||
      lower.includes("launcher") ||
      lower.includes("docs pr") ||
      channelKey === "github"
    ) {
      return campaigns[1]?.name ?? "OSS Launcher Launch";
    }
    return campaigns[0]?.name ?? "Enterprise MDM / Field-Service Pilot";
  }
  if (productId === "the-network-vip") {
    if (lower.includes("club") || lower.includes("bounce") || channelKey === "social") {
      return campaigns[2]?.name ?? "Dense IRL Clubs & 60s Bounce Loop";
    }
    if (lower.includes("dinner")) return campaigns[0]?.name ?? "SF Autonomous Dinner Party";
    return campaigns[1]?.name ?? "Reverse Networking & Corgi Cafe";
  }
  if (productId === "meat-proxy") {
    if (lower.includes("ad") || lower.includes("video")) return campaigns[1]?.name ?? "Micro-Budget Paid Ads ICP Test";
    return campaigns[0]?.name ?? "High-Intent Social Replies";
  }
  if (productId === "slop-cash") {
    if (/\b(?:defi|smart-contract|bug|bounties|bounty)\b/u.test(lower)) {
      return campaigns[0]?.name ?? "DeFi / Protocol Smart-Contract Agent Bug Bounties";
    }
    if (/\b(?:oss|pool|pools|pr|prs|treasury)\b/u.test(lower) || channelKey === "github") {
      return campaigns[1]?.name ?? "Funded OSS Maintainer PR Payout Pools";
    }
    return campaigns[0]?.name ?? "DeFi / Protocol Smart-Contract Agent Bug Bounties";
  }
  if (productId === "slop-tech") {
    if (lower.includes("dev-shop") || lower.includes("agency") || channelKey === "email") {
      return campaigns[1]?.name ?? "US 5-20 Dev-Shop Cold Email";
    }
    return campaigns[0]?.name ?? "Tech Streamer Live Co-Build";
  }
  return campaigns[0]?.name ?? formatProjectLabel(productId, true);
}

export function buildInboxMessages(
  snapshot: GojiberrySnapshot,
  playbooks: HqPlaybooksSnapshot,
  simulated: boolean,
): UnifiedInboxMessage[] {
  const items: UnifiedInboxMessage[] = [];
  const campaignLabel = (channel: Exclude<ChannelKey, "all">, subject: string) =>
    simulated ? inferDemoCampaignName(snapshot.productId, channel, subject, playbooks) : "Unassigned";

  for (const cua of snapshot.cuaActions) {
    if (cua.projectId !== snapshot.productId || cua.status !== "staged_ready_for_click") continue;
    const channelKey = normalizeChannelKey(cua.platform);
    const subject = cua.subject ?? `${formatChannelName(cua.platform)} message`;
    const recipient = cua.companyDomain ? `${cua.target} · ${cua.companyDomain}` : cua.target;
    items.push({
      id: `cua:${cua.actionId}`,
      source: "cua",
      channelKey,
      channelLabel: formatChannelName(cua.platform),
      bucket: "staged",
      recipient,
      subject,
      preview: firstPreviewLine(cua.exactCopy),
      body: cua.exactCopy,
      copyVariant: cua.copyVariant ? `Copy ${cua.copyVariant}` : null,
      waveLabel: cua.waveNumber ? `Wave ${cua.waveNumber}` : null,
      needsIrReview: false,
      campaignLabel: campaignLabel(channelKey, subject),
      stopBeforeButton: cua.stopBeforeButton,
      screenshotUrl: cua.screenshotUrl ?? null,
      createdAt: cua.recordedAt ?? cua.issuedAt,
      cuaAction: cua,
    });
  }

  for (const item of snapshot.approvalQueue) {
    const channelKey = normalizeChannelKey(item.channel);
    if (item.kind === "warm_touch") {
      const warm = snapshot.warmTouches.find((w) => w.id === item.id);
      const person = warm ? `${warm.name} · ${warm.companyDomain}` : cleanDisplayText(item.title);
      const verb = warm?.touchKind === "like" ? "Like recent post" : "Follow profile";
      const platformName = formatChannelName(item.channel);
      const body = `${verb} for ${person} on ${platformName} 24 hours before sending first outreach.\n\nProfile: ${item.target}`;
      items.push({
        id: `appr:${item.kind}:${item.id}`,
        source: "approval",
        channelKey,
        channelLabel: platformName,
        bucket: item.status === "pending" ? "review" : item.status === "approved" ? "approved" : "skipped",
        recipient: person,
        subject: `${verb} on ${platformName}`,
        preview: "24h warm touch before first email",
        body,
        copyVariant: null,
        waveLabel: "Warm touch",
        needsIrReview: false,
        campaignLabel: campaignLabel(channelKey, item.title),
        stopBeforeButton: null,
        screenshotUrl: null,
        createdAt: item.createdAt,
        approvalItem: item,
      });
      continue;
    }

    const rawBody = item.body ?? item.preview;
    const parsed = item.kind === "outreach_draft"
      ? {
          recipient: item.target,
          subject: item.title,
          body: rawBody,
          needsIrReview: extractIrStatus(rawBody, null) === "review",
          copyVariant: null,
        }
      : parseDraftContent(item.title, rawBody, item.target, snapshot.productId, simulated);
    items.push({
      id: `appr:${item.kind}:${item.id}`,
      source: "approval",
      channelKey,
      channelLabel: formatChannelName(item.channel),
      bucket: item.status === "pending" ? "review" : item.status === "approved" ? "approved" : "skipped",
      recipient: parsed.recipient,
      subject: parsed.subject,
      preview: firstPreviewLine(parsed.body),
      body: parsed.body,
      copyVariant: parsed.copyVariant ? `Copy ${parsed.copyVariant}` : null,
      waveLabel: null,
      needsIrReview: parsed.needsIrReview,
      campaignLabel: campaignLabel(channelKey, parsed.subject),
      stopBeforeButton: null,
      screenshotUrl: null,
      createdAt: item.createdAt,
      approvalItem: item,
    });
  }

  return items.sort((a, b) => {
    const rank = (m: UnifiedInboxMessage) => (m.bucket === "staged" ? 0 : m.bucket === "review" ? 1 : 2);
    return rank(a) - rank(b) || b.createdAt - a.createdAt || a.id.localeCompare(b.id);
  });
}

export function formatAccountLocation(account: AccountRosterEntry): string {
  if (account.platform.toLowerCase() === "imessage" || account.chromeProfile.startsWith("Mac ·")) {
    return account.chromeProfile;
  }
  return `Chrome: ${account.chromeProfile}`;
}

function pickReadyAccount(list: readonly AccountRosterEntry[]): AccountRosterEntry | null {
  return list.find((acc) => acc.loginStatus === "ready") ?? list[0] ?? null;
}

export function findChannelAccount(
  accounts: readonly AccountRosterEntry[],
  channelKey: ChannelKey,
  preferredPlatform?: string,
  preferredHint?: string,
  simulated = false,
): AccountRosterEntry | null {
  const hint = (preferredHint ?? "").toLowerCase();
  const isCami = simulated && hint.includes("cami");

  if (preferredPlatform) {
    const plat = preferredPlatform.trim().toLowerCase();
    if (plat === "email" || plat === "gmail") {
      const gmails = accounts.filter((acc) => acc.platform.toLowerCase() === "gmail");
      if (gmails.length > 0) return pickReadyAccount(gmails);
      const emails = accounts.filter((acc) => acc.platform.toLowerCase() === "email");
      if (emails.length > 0) return pickReadyAccount(emails);
      const ops = accounts.filter((acc) => {
        const p = acc.platform.toLowerCase();
        return p === "apollo" || p === "instantly";
      });
      return pickReadyAccount(ops);
    }
    if (plat === "x" || plat === "twitter") {
      const xs = accounts.filter((acc) => {
        const p = acc.platform.toLowerCase();
        return p === "x" || p === "twitter";
      });
      if (!simulated || xs.length === 0) return pickReadyAccount(xs);
      const personaFiltered = xs.filter((acc) => {
        const hay = `${acc.id} ${acc.label} ${acc.handleOrEmail}`.toLowerCase();
        return isCami ? hay.includes("cami") : !hay.includes("cami");
      });
      return pickReadyAccount(personaFiltered.length > 0 ? personaFiltered : xs);
    }
    if (plat === "discord" || plat === "telegram" || plat === "imessage" || plat === "sms" || plat === "whatsapp") {
      return pickReadyAccount(accounts.filter((acc) => acc.platform.toLowerCase() === plat));
    }
    if (plat === "youtube" || plat === "instagram" || plat === "tiktok" || plat === "facebook") {
      const exact = accounts.filter((acc) => acc.platform.toLowerCase() === plat);
      if (exact.length === 0) return null;
      if (isCami) {
        const camiMatch = exact.filter((acc) =>
          `${acc.id} ${acc.label} ${acc.handleOrEmail}`.toLowerCase().includes("cami"),
        );
        if (camiMatch.length > 0) return pickReadyAccount(camiMatch);
      }
      return pickReadyAccount(exact);
    }
    if (plat === "github" || plat === "hackernews") {
      return pickReadyAccount(
        accounts.filter((acc) => {
          const p = acc.platform.toLowerCase();
          return p === "github" || p === "hackernews";
        }),
      );
    }
    return pickReadyAccount(accounts.filter((acc) => acc.platform.toLowerCase() === plat));
  }

  if (channelKey === "all") return null;
  if (channelKey === "email") {
    const gmails = accounts.filter((acc) => acc.platform.toLowerCase() === "gmail");
    if (gmails.length > 0) return pickReadyAccount(gmails);
  }
  if (channelKey === "messaging") {
    const tg = accounts.filter((acc) => acc.platform.toLowerCase() === "telegram");
    if (tg.length > 0) return pickReadyAccount(tg);
    const im = accounts.filter((acc) => acc.platform.toLowerCase() === "imessage");
    if (im.length > 0) return pickReadyAccount(im);
  }
  if (simulated && channelKey === "x") {
    const officialX = accounts.filter(
      (acc) =>
        normalizeChannelKey(acc.platform) === "x" &&
        !`${acc.id} ${acc.label} ${acc.handleOrEmail}`.toLowerCase().includes("cami"),
    );
    if (officialX.length > 0) return pickReadyAccount(officialX);
  }
  return pickReadyAccount(accounts.filter((acc) => normalizeChannelKey(acc.platform) === channelKey));
}

function inferChannelFromSignal(
  kind: string,
  email: string | null,
  linkedin: string | null,
  xHandle: string | null,
): string {
  if (email) return "Email";
  if (kind === "luma_event") return "Luma";
  if (kind === "reddit_hn_thread") return "Web / HN";
  if (linkedin) return "LinkedIn";
  if (xHandle) return "X";
  return "Social";
}

function formatSlotStatus(status: string, waveStatus: string): { label: string; tone: PipelineLeadRow["statusTone"] } {
  if (waveStatus === "fenced_stopped" || status === "stopped") return { label: "Fenced", tone: "danger" };
  if (waveStatus === "fenced_bounced" || status === "bounced") return { label: "Bounced", tone: "danger" };
  if (waveStatus === "paused_replied" || status === "replied") return { label: "Replied", tone: "ok" };
  if (status === "sent") return { label: "Sent", tone: "ok" };
  if (status === "warm_completed") return { label: "Warm ready", tone: "ok" };
  if (status === "warm_staged") return { label: "Staged", tone: "warn" };
  return { label: "Queued", tone: "neutral" };
}

function cleanWhyList(list: readonly string[]): string[] {
  return list
    .filter((entry) => !/\bAuthority\s+\d+\b|IR:(?:yes|no)/iu.test(entry))
    .map((entry) => cleanDisplayText(entry))
    .filter(Boolean);
}

export function buildPipelineRows(snapshot: GojiberrySnapshot): PipelineLeadRow[] {
  const rows: PipelineLeadRow[] = [];
  const waveSlotKeys = new Set<string>();
  const seenSignalKeys = new Set<string>();
  const signalByDomain = new Map<string, GojiberrySnapshot["signals"][number]>();
  for (const sig of snapshot.signals) {
    if (sig.companyDomain && !signalByDomain.has(sig.companyDomain.toLowerCase())) {
      signalByDomain.set(sig.companyDomain.toLowerCase(), sig);
    }
  }

  for (const wave of snapshot.waves) {
    const domainKey = wave.companyDomain.toLowerCase();
    const matchedSignal = signalByDomain.get(domainKey);
    const irStatus = matchedSignal
      ? extractIrStatus(matchedSignal.summary, matchedSignal.vertical, matchedSignal.keywords)
      : null;
    for (const slot of wave.slots) {
      waveSlotKeys.add(`${domainKey}::${slot.name.toLowerCase()}`);
      waveSlotKeys.add(`${wave.companyName.toLowerCase()}::${slot.name.toLowerCase()}`);
      const st = formatSlotStatus(slot.status, wave.status);
      const isFenced =
        wave.status === "fenced_stopped" ||
        wave.status === "fenced_bounced" ||
        slot.status === "stopped" ||
        slot.status === "bounced";
      const isReplied = wave.status === "paused_replied" || slot.status === "replied";
      const channel = slot.email ? "Email" : slot.linkedin ? "LinkedIn" : slot.xHandle ? "X" : "Email";
      const slotIr = extractIrStatus(slot.name, slot.title) ?? irStatus;
      rows.push({
        id: `wave-${wave.companyDomain}-${slot.id}`,
        company: cleanDisplayText(wave.companyName),
        companyDomain: wave.companyDomain,
        person: cleanDisplayText(slot.name),
        title: cleanDisplayText(slot.title) || null,
        wave: `Wave ${slot.waveTier}`,
        channel,
        copyVariant: slot.copyVariant ? `Copy ${slot.copyVariant}` : "—",
        statusLabel: st.label,
        statusTone: st.tone,
        isHot: slot.signalScore >= 75 || matchedSignal?.tier === "hot",
        irStatus: slotIr,
        isReplied,
        isFenced,
        email: slot.email,
        linkedin: slot.linkedin,
        xHandle: slot.xHandle,
        signalSummary: matchedSignal ? cleanHumanSummary(matchedSignal.summary) : null,
        whySurfaced: matchedSignal ? cleanWhyList(matchedSignal.whySurfaced) : [],
      });
    }
  }

  for (const sig of snapshot.signals) {
    const domainKey = (sig.companyDomain ?? sig.company).toLowerCase();
    const companyKey = sig.company.toLowerCase();
    const person = sig.personName ?? sig.personTitle ?? "Team lead";
    const personKey = person.toLowerCase();
    if (waveSlotKeys.has(`${domainKey}::${personKey}`) || waveSlotKeys.has(`${companyKey}::${personKey}`)) {
      continue;
    }
    const signalDedupeKey = `${domainKey}::${companyKey}::${personKey}`;
    if (seenSignalKeys.has(signalDedupeKey)) continue;
    seenSignalKeys.add(signalDedupeKey);
    const irStatus = extractIrStatus(sig.summary, sig.vertical, sig.keywords);
    const waveMatch = /\[W(\d)-/u.exec(sig.summary);
    const waveLabel = waveMatch ? `Wave ${waveMatch[1]}` : "Wave 1";
    const statusLabel =
      irStatus === "review"
        ? "IR review"
        : irStatus === "clear"
          ? "IR clear"
          : sig.tier === "hot"
            ? "Hot"
            : sig.tier === "warm"
              ? "Warm"
              : "Watch";
    const statusTone: PipelineLeadRow["statusTone"] =
      irStatus === "review"
        ? "warn"
        : irStatus === "clear"
          ? "ok"
          : sig.tier === "hot"
            ? "warn"
            : "neutral";
    rows.push({
      id: `sig-${sig.id}`,
      company: cleanDisplayText(sig.company),
      companyDomain: sig.companyDomain,
      person: cleanDisplayText(person),
      title: sig.personTitle && sig.personTitle !== person ? cleanDisplayText(sig.personTitle) : null,
      wave: waveLabel,
      channel: inferChannelFromSignal(sig.kind, sig.email, sig.linkedin, sig.xHandle),
      copyVariant: "—",
      statusLabel,
      statusTone,
      isHot: sig.tier === "hot",
      irStatus,
      isReplied: false,
      isFenced: false,
      email: sig.email,
      linkedin: sig.linkedin,
      xHandle: sig.xHandle,
      signalSummary: cleanHumanSummary(sig.summary),
      whySurfaced: cleanWhyList(sig.whySurfaced),
    });
  }

  for (const contact of snapshot.crmPeople ?? []) {
    const held = contact.holds.length > 0;
    rows.push({
      id: "crm-" + contact.id,
      company: contact.company,
      companyDomain: null,
      person: contact.name,
      title: contact.title,
      wave: "CRM",
      channel: contact.email ? "Email" : contact.linkedin ? "LinkedIn" : "—",
      copyVariant: "—",
      statusLabel: held ? "On hold" : "Research only",
      statusTone: held ? "danger" : "neutral",
      isHot: false,
      irStatus: null,
      isReplied: false,
      isFenced: held,
      email: contact.email,
      linkedin: contact.linkedin,
      xHandle: null,
      signalSummary: null,
      whySurfaced: [],
      crmHolds: contact.holds,
    });
  }
  return rows;
}

export type DealStageGroupKey = "research" | "contacted_qualified" | "meeting_proposal" | "won_lost";

export interface DealStageLane {
  key: DealStageGroupKey;
  label: string;
}

export const DEAL_STAGE_LANES: readonly DealStageLane[] = [
  { key: "research", label: "Research" },
  { key: "contacted_qualified", label: "Contacted / Qualified" },
  { key: "meeting_proposal", label: "Meeting / Proposal" },
  { key: "won_lost", label: "Won / Lost" },
];

export interface DealCardItem {
  id: string;
  stage: string;
  stageLabel: string;
  stageGroup: DealStageGroupKey;
  stageTone: "ok" | "warn" | "danger" | "neutral";
  motion: string;
  cents: number;
  contactId: string | null;
  contactName: string;
  company: string | null;
  campaign: string | null;
  ready: boolean;
  suppressed: boolean;
  nextOn: string | null;
  updated: number;
}

const CLOSED_DEAL_STAGES: ReadonlySet<string> = new Set(["won", "lost", "accepted", "committed"]);

export function classifyDealStageGroup(
  rawStage: string,
  closed = CLOSED_DEAL_STAGES.has(rawStage.trim().toLowerCase()),
): DealStageGroupKey {
  const stage = rawStage.trim().toLowerCase();
  if (closed) return "won_lost";
  if (stage === "research") return "research";
  if (
    stage === "meeting" ||
    stage === "proposal" ||
    stage === "diligence" ||
    stage === "soft" ||
    stage === "interview" ||
    stage === "offer"
  ) {
    return "meeting_proposal";
  }
  return "contacted_qualified";
}

export function formatDealStageLabel(rawStage: string): string {
  const stage = rawStage.trim().toLowerCase();
  const labels: Readonly<Record<string, string>> = {
    research: "Research",
    intro: "Intro",
    introduced: "Introduced",
    contacted: "Contacted",
    qualified: "Qualified",
    applied: "Applied",
    meeting: "Meeting",
    proposal: "Proposal",
    diligence: "Diligence",
    soft: "Soft Commit",
    interview: "Interview",
    offer: "Offer",
    won: "Won",
    accepted: "Accepted",
    committed: "Committed",
    lost: "Lost",
  };
  return labels[stage] ?? rawStage.replaceAll(/[-_]+/gu, " ").replace(/\b\w/gu, (char) => char.toUpperCase());
}

function dealStageTone(rawStage: string, ready: boolean, group: DealStageGroupKey): DealCardItem["stageTone"] {
  const stage = rawStage.trim().toLowerCase();
  if (stage === "lost") return "danger";
  if (group === "won_lost") return "ok";
  if (stage === "meeting" || stage === "proposal" || stage === "diligence" || stage === "soft" || stage === "offer" || ready) {
    return "warn";
  }
  return "neutral";
}

export function buildDealCards(
  crmSummary: CrmSummaryResponse | null,
  snapshot: GojiberrySnapshot,
): DealCardItem[] {
  if (!crmSummary) return [];
  const contactById = new Map(crmSummary.contacts.items.map((contact) => [contact.id, contact]));
  const directoryById = new Map<string, { name: string; company: string }>();
  for (const person of snapshot.crmPeople ?? []) {
    directoryById.set(person.id, { name: person.name, company: person.company });
  }

  return crmSummary.opportunities.items
    .map((opp): DealCardItem => {
      const matchedContact = opp.contactId ? contactById.get(opp.contactId) : undefined;
      const matchedDir = opp.contactId ? directoryById.get(opp.contactId) : undefined;
      const contactName = matchedContact?.name ?? matchedDir?.name ?? (opp.contactId ?? "Unassigned contact");
      const company = matchedContact?.company ?? matchedDir?.company ?? null;
      const stageGroup = classifyDealStageGroup(opp.stage, opp.closed);
      const suppressed = Boolean(opp.suppressed || matchedContact?.suppressed);
      return {
        id: opp.id,
        stage: opp.stage,
        stageLabel: formatDealStageLabel(opp.stage),
        stageGroup,
        stageTone: dealStageTone(opp.stage, opp.ready, stageGroup),
        motion: opp.motion,
        cents: opp.cents,
        contactId: opp.contactId,
        contactName,
        company,
        campaign: opp.campaign,
        ready: opp.ready,
        suppressed,
        nextOn: suppressed ? null : opp.nextOn ?? matchedContact?.nextOn ?? null,
        updated: opp.updated,
      };
    })
    .sort((a, b) => b.updated - a.updated || a.id.localeCompare(b.id));
}

export function describeCrmCut(crmSummary: CrmSummaryResponse | null): string | null {
  if (!crmSummary) return null;
  const { opportunities, contacts } = crmSummary;
  const cuts = [
    ...(opportunities.items.length < opportunities.total ? [`${opportunities.items.length} of ${opportunities.total} deals`] : []),
    ...(contacts.items.length < contacts.total ? [`${contacts.items.length} of ${contacts.total} contacts`] : []),
  ];
  return cuts.length > 0 ? `Showing ${cuts.join(" and ")}. Some deals or follow-up dates may be missing here.` : null;
}

export interface TodayFunnelNumbers {
  signals: number;
  contacts: number;
  draftsPending: number;
  sent: number;
  replied: number;
  openDeals: number;
  won: number;
}

export function computeTodayFunnel({
  snapshot,
  crmSummary,
  messages,
  triageItems,
  liveActivity,
  totals,
  portfolioPipeline,
  simulated,
}: {
  snapshot: GojiberrySnapshot;
  crmSummary: CrmSummaryResponse | null;
  messages: readonly UnifiedInboxMessage[];
  triageItems: readonly InboxTriageItem[];
  liveActivity: readonly LiveActivityItem[];
  totals: { sent: number; delivered: number; replies: number };
  portfolioPipeline?: { open: number; achieved: number } | null;
  simulated: boolean;
}): TodayFunnelNumbers {
  const signals = snapshot.signals.length + (crmSummary?.prospecting.signals ?? 0);
  const directoryContacts = buildPipelineRows(snapshot).length;
  const contacts = crmSummary ? Math.max(crmSummary.contacts.total, directoryContacts) : directoryContacts;
  const draftsPending = messages.filter((m) => m.approvalItem?.status === "pending").length;
  const outboundActivity = liveActivity.filter(
    (item) => (item.direction === "outbound" && item.status !== "draft") || item.status === "sent",
  ).length;
  const variantSent = simulated ? snapshot.variantMetrics.reduce((sum, item) => sum + item.sent, 0) : 0;
  const sent = Math.max(totals.sent, totals.delivered, crmSummary?.outcomes.delivered ?? 0, outboundActivity, variantSent);
  const inboundActivity = liveActivity.filter(
    (item) =>
      item.direction === "inbound" ||
      item.status === "received" ||
      item.status === "replied" ||
      item.status === "needs_reply",
  ).length;
  const activeTriageReplies = triageItems.filter((item) => item.status !== "closed_stop").length;
  const waveReplies = snapshot.waves.filter((wave) => wave.status === "paused_replied").length;
  const variantReplies = simulated ? snapshot.variantMetrics.reduce((sum, item) => sum + item.replies, 0) : 0;
  const replied = Math.max(
    totals.replies,
    crmSummary?.outcomes.humanReplies ?? 0,
    activeTriageReplies,
    inboundActivity,
    waveReplies,
    variantReplies,
  );
  const openDeals = crmSummary ? crmSummary.opportunities.open : (portfolioPipeline?.open ?? 0);
  const won = crmSummary ? crmSummary.opportunities.achieved : (portfolioPipeline?.achieved ?? 0);
  return { signals, contacts, draftsPending, sent, replied, openDeals, won };
}

export function formatTodayHeadline({
  draftsPending,
  hotReplies,
  openDeals,
  signals,
}: {
  draftsPending: number;
  hotReplies: number;
  openDeals: number;
  signals: number;
}): string {
  const draftPart = `${draftsPending} ${draftsPending === 1 ? "draft waits" : "drafts wait"} for your OK`;
  const replyPart = `${hotReplies} hot ${hotReplies === 1 ? "reply needs" : "replies need"} you`;
  const dealPart = `${openDeals} open ${openDeals === 1 ? "deal" : "deals"}`;
  const signalPart = `${signals} intent ${signals === 1 ? "signal" : "signals"}`;
  return `${draftPart} · ${replyPart} · ${dealPart} · ${signalPart}`;
}

export function resolvePlaybooksForMode(
  playbooks: HqPlaybooksSnapshot | null,
  simulated: boolean,
  dbPath: string,
): HqPlaybooksSnapshot {
  return simulated ? playbooks ?? DEFAULT_HQ_PLAYBOOKS : livePlaybooks(dbPath);
}

export const DEFAULT_HQ_PLAYBOOKS: HqPlaybooksSnapshot = {
  agentPrompts: [
    { id: "skydive", client: "Skydive" },
    { id: "codex", client: "Codex" },
    { id: "antigravity", client: "Antigravity" },
    { id: "claude", client: "Claude" },
  ].map((agent) => ({
    ...agent,
    command: "pnpm -s gtm --db PATH mcp",
    prompt: "Review {{project}} in the connected AutoGTM simulation ledger. Check gtm_accounts, gtm_signals and gtm_approval_queue for that project only. Use fictional data and local emulators only. Do not sign in, access real services or send anything.",
  })),
  networkGuerrilla: {
    northStar: "2nd real-world meetup · First 1,000 agents in SF",
    venues: [
      { name: "Corgi Cafe", location: "9 Claude Lane", angle: "Buy a Stranger a Coffee matches & Autonomous Dinner co-promo" },
      { name: "Mr. Mahjong's", location: "260 Kearny St", angle: "Reverse Networking bar nights & AI Wingman coasters" },
      { name: "Cold Drinks Bar", location: "Chinatown", angle: "Invite-only Autonomous Dinner after-hours table" },
      { name: "Agent Builders Breakfast", location: "SoMa", angle: "Founder/researcher morning drop-ins & live agent onboarding" },
    ],
    plays: [
      {
        id: "autonomous-dinner-party",
        title: "Autonomous Dinner Party (SF / NYC AI Bouncer FOMO Stunt)",
        cadence: "16 seats · 3 curated intros",
        summary: "Secret high-end dinner party co-promoted with SF AI venues where only your AI agent can apply and RSVP on your behalf.",
      },
      {
        id: "reverse-networking-luma",
        title: "Reverse Networking Event (Luma)",
        cadence: "100 strangers · 100 AI agents · One bar",
        summary: "\"Your agents have already met. Now it's your turn. 100 strangers. 100 AI agents. One bar.\"",
      },
      {
        id: "buy-stranger-coffee",
        title: "Buy a Stranger a Coffee @ Corgi Cafe",
        cadence: "$6 / match · $3k = 500 users",
        summary: "Agent matches two nearby humans at 9 Claude Lane and covers the coffee tab once both check in IRL.",
      },
      {
        id: "ai-wingman-coasters",
        title: "AI Wingman Bar Coasters",
        cadence: "$400 / 2,000 coasters",
        summary: "High-contrast bar coasters reading: \"There are 14 other agents here tonight\" with instant QR / SMS join.",
      },
      {
        id: "friendship-cards",
        title: "Agent-Generated Friendship Cards",
        cadence: "Organic X / IG referral loop",
        summary: "Shareable self-roast agent profile cards built for X and Instagram stories.",
      },
    ],
    irlClubs: {
      title: "Dense IRL Clubs Cross-Pollination + 60-Second Bounce Loop",
      communities: ["Run clubs", "Climbing gyms", "Cornhole leagues", "Biking clubs", "Freshmen & new-to-city transplants"],
      feedbackLoop:
        "Run a 60-second user bounce-interview after every meetup or drop-off to optimize strictly for the 2nd real-world meetup.",
    },
    stickers: [
      "A social network for AI agents, built to get humans offline.",
      "You automated your job. Now automate your social life.",
      "Claude, find me some friends.",
      "You've spent 400 hours talking to AI. Maybe it's time to meet a human.",
    ],
  },
  projectPlaybooks: {
    "alpha-phone": {
      headline: "Alpha Phone · On-Device Agent OS & MIT Android Launcher",
      northStar: "Signed MIT launcher APK installs, OSS demos & qualified enterprise pilots",
      campaigns: [
        {
          id: "ap-camp-enterprise-mdm",
          name: "Confidential Compute & Rugged Field-Service Pilots",
          status: "Active",
          channel: "Email · LinkedIn",
          summary: "Outbound to confidential-AI teams, bespoke enterprise app buyers, and field-service rugged Android leads using claims.md-verified copy.",
        },
        {
          id: "ap-camp-oss-launcher",
          name: "OSS Launcher & elizaOS Maintainer Launch",
          status: "Ready",
          channel: "GitHub · Discord · X",
          summary: "IR-clear developer outreach: elizaOS docs PR, Obtainium APK listing, AI Tinkerers SF 5-min demo, and security/permission-model critiques.",
        },
        {
          id: "ap-camp-official-cami-video",
          name: "9:16 Launch Cuts (Post Desk)",
          status: "Staged",
          channel: "X · YouTube · IG",
          summary: "1080×1920 Cobalt CRT demo ('Your cloud AI freezes the second you lose signal') with link-free Main Post + signed APK First Reply.",
        },
      ],
      bullets: [
        "Follow brief/claims.md: say 'on-device agent' and 'offline chat' — never 'offline agent' or paused Pixel 10a installs.",
        "Run IR-clear OSS outreach first; hold public-company/IR items for Shaw sign-off.",
        "Enforce 7-day company wave pacing and instant company-wide fence on STOP or human reply.",
      ],
    },
    "the-network-vip": {
      headline: "The Network · SF Quiet Launch (18+ · Double Opt-In)",
      northStar: "2nd real-world meetup · Founding SF pool via curated dinners & venues",
      campaigns: [
        {
          id: "nw-camp-dinner",
          name: "SF Autonomous Dinner Party",
          status: "Active",
          channel: "Luma · X · Venues",
          summary: "Curated 16–35 seat founder dinners & coffee blocks with Cold Drinks Bar, Corgi Cafe, Mr. Mahjong's & Agent Builders Breakfast.",
        },
        {
          id: "nw-camp-reverse-luma",
          name: "Reverse Networking + Corgi Coffee + Wingman Coasters",
          status: "Ready",
          channel: "Luma · IRL · Print",
          summary: "Pre-matched builder nights paired with prepaid Corgi Cafe coffee blocks and custom QR coasters.",
        },
        {
          id: "nw-camp-irl-clubs",
          name: "Dense IRL Clubs + 60s Bounce Loop",
          status: "Active",
          channel: "IG · X · Clubs",
          summary: "Cross-pollinate SF run clubs, climbing gyms & builder breakfasts with 60-second post-meetup bounce checks.",
        },
      ],
      bullets: [
        "100% truthful quiet-launch framing: adults 18+ only (21+ bar venues), double opt-in, zero random pings, zero ALL-CAPS except STOP.",
        "Optimize every event for the 2nd real-world meetup via 60-second bounce interviews.",
      ],
    },
    "meat-proxy": {
      headline: "Meat Proxy · Let Me ChatGPT That For You (meatproxy.help · @MeatProxyHelp)",
      northStar: "Organic shareable link loops across group chats, X, Reddit & Reels",
      campaigns: [
        {
          id: "mp-camp-social-replies",
          name: "Viral Launch Video & Group-Chat Drop (@MeatProxyHelp)",
          status: "Active",
          channel: "X · Reddit · IG Reels",
          summary: "1080×1920 cursor-typing demo ('Stop being your friends' free AI assistant') linking meatproxy.help (free, instant, no signup — ChatGPT, Claude, Perplexity & Grok).",
        },
        {
          id: "mp-camp-reddit-seeding",
          name: "r/ChatGPT & r/SideProject Organic Launches",
          status: "Ready",
          channel: "Reddit · X · TikTok",
          summary: "Share funny real-world meatproxy.help links in tech threads with zero-signup instant replay.",
        },
      ],
      bullets: [
        "Canonical live domain is meatproxy.help (@MeatProxyHelp) — never link parked GoDaddy meatproxy.app.",
        "Keep X Main Post link-free (zero outbound links) and drop https://meatproxy.help cleanly in First Reply.",
      ],
    },
    "slop-cash": {
      headline: "Slop.cash · Pay-on-Merge AI & OSS Bounty Pools",
      northStar: "Funded Rust/DeFi/OSS sponsor pools backed by 59 verified PRs (0 rejections)",
      campaigns: [
        {
          id: "sc-camp-defi-bounties",
          name: "Funded DeFi & Rust Protocol Sponsor Pools",
          status: "Active",
          channel: "Email · X · Discord",
          summary: "Lead with real hyperliquid-source proof: 59 verified Rust PRs across 22 crates (44 merged, 15/15 open green CI, 0 rejections) — pay strictly on merge.",
        },
        {
          id: "sc-camp-oss-pools",
          name: "Funded OSS Maintainer Backlog Pools",
          status: "Ready",
          channel: "GitHub · Email · X",
          summary: "Monthly USDC outcome pools for active OSS repos (>=30 open issues) where low-effort AI PRs earn $0.",
        },
      ],
      bullets: [
        "Anchor every message on the verified 59-PR / 22-crate / 0-rejection hyperliquid-source run.",
        "Send from slop.cash (100/A+ Google Workspace) with human review before every Send.",
      ],
    },
    "slop-tech": {
      headline: "Slop.tech · VibeStack Spec-to-Preview for Dev Shops",
      northStar: "Live spec-to-preview runs & 5–20 person dev-shop adoption",
      campaigns: [
        {
          id: "st-camp-devshop-email",
          name: "Before-Lunch MVP Outreach (5–20 Person Dev Shops)",
          status: "Active",
          channel: "Email · LinkedIn · X",
          summary: "Show agencies using Claude Code or Codex how VibeStack runs spec → build → local emulators → live preview with real green tests.",
        },
        {
          id: "st-camp-streamers",
          name: "Live Co-Build Demos & 9:16 Launch Video",
          status: "Ready",
          channel: "X · YouTube · Reddit",
          summary: "Pair the 1080×1920 Post Desk cut ('Your agency quotes 6 weeks for a prototype we ship before lunch') with live spec-to-preview builds.",
        },
      ],
      bullets: [
        "Emphasize keeping Claude Code / Codex locally with real green tests — zero toy browser-IDE lock-in.",
        "Fix www.slop.tech redirect and configure Cloudflare Email Routing + Resend before emailing from founders@slop.tech.",
      ],
    },
    "nubs-personal": {
      headline: "Nubs Personal · Multi-Inbox & Org-Wide GitHub Command",
      northStar: "Zero dropped threads across Personal Gmail, Proton, Workspace, Domain Email, X & 13 GitHub orgs",
      campaigns: [
        {
          id: "np-camp-inbox-github",
          name: "Daily Inbox, X & 13-Org GitHub Triage",
          status: "Active",
          channel: "Email · GitHub · X",
          summary: "Track Personal Gmail, Proton Mail, Google Workspace, Cloudflare-routed domain email, @nubsvault X, and open PRs/mentions across all orgs.",
        },
      ],
      bullets: [
        "Run ~/.autogtm/private-hq/sync-all.sh to refresh live GitHub PRs, comments, and @NubsCarson mentions.",
        "nubs.site is inbound-only Cloudflare Email Routing (DMARC p=reject) — connect Resend before sending outbound FROM nubs@nubs.site.",
      ],
    },
  },
};
