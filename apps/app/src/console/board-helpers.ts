import {
  type CreativeAsset,
  type GojiberryApprovalItem,
  type GojiberrySnapshot,
  type InboxTriageItem,
  type LiveActivityItem,
} from "./types.ts";
import {
  type NavSelection,
  formatActivityAccountType,
  formatActivityStatus,
  formatChannelName,
  formatProjectLabel,
  isSentOrPublished,
  normalizeChannelKey,
} from "./hq-helpers.ts";
import { buildPostDeskCuts } from "./post-desk-helpers.ts";

export type BoardColumnKey = "backlog" | "doing" | "review" | "done";
export type BoardChannelFilter = "all" | "email" | "x" | "github" | "video_social";

export interface BoardCard {
  id: string;
  column: BoardColumnKey;
  source: "triage" | "activity" | "approval" | "post_desk" | "cua";
  projectId: string;
  projectLabel: string;
  channelGroup: Exclude<BoardChannelFilter, "all">;
  channelBadge: string;
  statusBadge: string;
  statusTone: "ok" | "warn" | "danger" | "neutral";
  title: string;
  subtitle: string;
  timestamp: number;
  destination: NavSelection;
  triageItem?: InboxTriageItem;
  activityItem?: LiveActivityItem;
  approvalItem?: GojiberryApprovalItem;
}

export const BOARD_COLUMNS: ReadonlyArray<{ key: BoardColumnKey; label: string; description: string }> = [
  { key: "backlog", label: "Backlog", description: "Open, seen, and inbound items" },
  { key: "doing", label: "Doing", description: "Active replies and follow-ups" },
  { key: "review", label: "Review", description: "Approvals and Post Desk cuts" },
  { key: "done", label: "Done", description: "Sent, published, and closed" },
];

export const BOARD_CHANNEL_FILTERS: ReadonlyArray<{ value: BoardChannelFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "email", label: "Email" },
  { value: "x", label: "X" },
  { value: "github", label: "GitHub" },
  { value: "video_social", label: "Video/Social" },
];

function classifyBoardChannelGroup(rawChannel: string, isVideoCut = false): Exclude<BoardChannelFilter, "all"> {
  if (isVideoCut) return "video_social";
  const key = normalizeChannelKey(rawChannel);
  if (key === "email") return "email";
  if (key === "x") return "x";
  if (key === "github") return "github";
  return "video_social";
}

function firstPreviewLine(raw: string): string {
  const line = raw
    .split(/\r?\n/u)
    .map((part) => part.trim())
    .find(Boolean);
  const text = line ?? raw.trim();
  return text.length > 110 ? `${text.slice(0, 107).trimEnd()}…` : text;
}

function triageColumn(status: InboxTriageItem["status"]): BoardColumnKey {
  if (status === "resolved" || status === "closed_stop") return "done";
  if (status === "needs_reply" || status === "hot_update" || status === "waiting_on_them") return "doing";
  return "backlog";
}

function triageTone(item: InboxTriageItem): BoardCard["statusTone"] {
  if (item.status === "closed_stop") return "danger";
  if (item.status === "needs_reply" || item.status === "hot_update") return "warn";
  if (item.status === "seen" || item.status === "resolved") return "ok";
  return "neutral";
}

function triageStatusLabel(status: InboxTriageItem["status"]): string {
  if (status === "needs_reply") return "Needs Reply";
  if (status === "hot_update") return "Hot Update";
  if (status === "waiting_on_them") return "Waiting";
  if (status === "resolved") return "Resolved";
  if (status === "closed_stop") return "STOP";
  if (status === "seen") return "Seen";
  return "Open";
}

export function isActivityInTriage(item: LiveActivityItem, triageKeys: ReadonlySet<string>): boolean {
  const exact = `activity:${item.channel}:${item.externalKey}`.slice(0, 320).trim().toLowerCase();
  return triageKeys.has(exact) || triageKeys.has(item.externalKey.trim().toLowerCase());
}

export function buildBoardCards({
  projectId,
  simulated,
  triageItems,
  activityItems,
  snapshot,
  assets,
}: {
  projectId: string;
  simulated: boolean;
  triageItems: readonly InboxTriageItem[];
  activityItems: readonly LiveActivityItem[];
  snapshot: GojiberrySnapshot;
  assets: readonly CreativeAsset[];
}): BoardCard[] {
  const cards: BoardCard[] = [];
  const triageKeySet = new Set<string>();

  for (const item of triageItems) {
    triageKeySet.add(item.threadKey.trim().toLowerCase());
    cards.push({
      id: `board:triage:${item.id}`,
      column: triageColumn(item.status),
      source: "triage",
      projectId: item.projectId,
      projectLabel: formatProjectLabel(item.projectId, simulated),
      channelGroup: classifyBoardChannelGroup(item.platform),
      channelBadge: formatChannelName(item.platform),
      statusBadge: triageStatusLabel(item.status),
      statusTone: triageTone(item),
      title: item.subject,
      subtitle: `${item.senderName} · ${firstPreviewLine(item.snippet)}`,
      timestamp: item.lastMessageAt || item.updatedAt,
      destination: { kind: "workspace", section: "triage" },
      triageItem: item,
    });
  }

  for (const item of activityItems) {
    const isOutboundOrPublished = isSentOrPublished(item);
    const isInboundOrDraft = item.direction === "inbound" || item.status === "draft";

    if (isOutboundOrPublished) {
      cards.push({
        id: `board:activity:${item.id}`,
        column: "done",
        source: "activity",
        projectId: item.projectId,
        projectLabel: formatProjectLabel(item.projectId, simulated),
        channelGroup: classifyBoardChannelGroup(item.channel),
        channelBadge: formatActivityAccountType(item.accountType, item.channel, "short"),
        statusBadge: formatActivityStatus(item.status),
        statusTone: "ok",
        title: item.subject ?? firstPreviewLine(item.bodyPreview),
        subtitle: item.toAddr ? `To ${item.toAddr}` : item.fromAddr,
        timestamp: item.occurredAt || item.syncedAt,
        destination: { kind: "channel", channel: normalizeChannelKey(item.channel) },
        activityItem: item,
      });
      continue;
    }

    if (isInboundOrDraft && !isActivityInTriage(item, triageKeySet)) {
      cards.push({
        id: `board:activity:${item.id}`,
        column: "backlog",
        source: "activity",
        projectId: item.projectId,
        projectLabel: formatProjectLabel(item.projectId, simulated),
        channelGroup: classifyBoardChannelGroup(item.channel),
        channelBadge: formatActivityAccountType(item.accountType, item.channel, "short"),
        statusBadge: formatActivityStatus(item.status),
        statusTone: item.status === "needs_reply" || item.status === "draft" ? "warn" : "neutral",
        title: item.subject ?? firstPreviewLine(item.bodyPreview),
        subtitle: `${item.fromAddr} · ${firstPreviewLine(item.bodyPreview)}`,
        timestamp: item.occurredAt || item.syncedAt,
        destination: { kind: "channel", channel: normalizeChannelKey(item.channel) },
        activityItem: item,
      });
    }
  }

  const cuts = buildPostDeskCuts(assets, snapshot);
  const cutApprovalIds = new Set<string>();
  const completedCuaIds = new Set<string>();

  for (const cut of cuts) {
    if (cut.approvalItem) cutApprovalIds.add(`${cut.approvalItem.kind}:${cut.approvalItem.id}`);
    if (cut.cuaAction) completedCuaIds.add(cut.cuaAction.actionId);
    if (cut.status === "skipped" || cut.status === "held") continue;
    const isDone = cut.status === "completed";
    cards.push({
      id: `board:cut:${cut.id}`,
      column: isDone ? "done" : "review",
      source: "post_desk",
      projectId,
      projectLabel: formatProjectLabel(projectId, simulated),
      channelGroup: "video_social",
      channelBadge: `Post Desk · ${cut.channelLabel}`,
      statusBadge: cut.statusLabel,
      statusTone: isDone || cut.status === "approved" ? "ok" : "warn",
      title: cut.title,
      subtitle: firstPreviewLine(cut.mainPost),
      timestamp: cut.approvalItem?.createdAt ?? cut.cuaAction?.recordedAt ?? 0,
      destination: { kind: "workspace", section: "campaigns" },
      ...(cut.approvalItem ? { approvalItem: cut.approvalItem } : {}),
    });
  }

  for (const item of snapshot.approvalQueue) {
    if (item.status !== "pending" && item.status !== "approved") continue;
    if (item.rawStatus === "completed_by_human") continue;
    if (cutApprovalIds.has(`${item.kind}:${item.id}`)) continue;
    cards.push({
      id: `board:approval:${item.kind}:${item.id}`,
      column: "review",
      source: "approval",
      projectId,
      projectLabel: formatProjectLabel(projectId, simulated),
      channelGroup: classifyBoardChannelGroup(item.channel),
      channelBadge: formatChannelName(item.channel),
      statusBadge: item.status === "approved" ? "Approved" : "Pending review",
      statusTone: item.status === "approved" ? "ok" : "warn",
      title: item.title,
      subtitle: `${item.target} · ${firstPreviewLine(item.preview)}`,
      timestamp: item.createdAt,
      destination: { kind: "channel", channel: normalizeChannelKey(item.channel) },
      approvalItem: item,
    });
  }

  for (const cua of snapshot.cuaActions) {
    if (cua.projectId !== projectId || cua.status !== "completed_by_human") continue;
    if (completedCuaIds.has(cua.actionId)) continue;
    cards.push({
      id: `board:cua:${cua.actionId}`,
      column: "done",
      source: "cua",
      projectId: cua.projectId,
      projectLabel: formatProjectLabel(cua.projectId, simulated),
      channelGroup: classifyBoardChannelGroup(cua.platform),
      channelBadge: formatChannelName(cua.platform),
      statusBadge: "Completed",
      statusTone: "ok",
      title: cua.subject ?? `${formatChannelName(cua.platform)} action`,
      subtitle: `${cua.target} · ${firstPreviewLine(cua.exactCopy)}`,
      timestamp: cua.recordedAt ?? cua.issuedAt,
      destination: { kind: "channel", channel: normalizeChannelKey(cua.platform) },
    });
  }

  return cards.sort((a, b) => b.timestamp - a.timestamp || a.id.localeCompare(b.id));
}

export function filterBoardCards(
  cards: readonly BoardCard[],
  channelFilter: BoardChannelFilter,
): BoardCard[] {
  if (channelFilter === "all") return [...cards];
  return cards.filter((card) => card.channelGroup === channelFilter);
}
