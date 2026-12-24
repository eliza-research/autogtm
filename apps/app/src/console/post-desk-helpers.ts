import {
  type CreativeAsset,
  type GojiberryApprovalItem,
  type GojiberryContentItem,
  type GojiberryCuaAction,
  type GojiberrySnapshot,
} from "./types.ts";
import { extractIrStatus, formatChannelName } from "./hq-helpers.ts";

export interface PostDeskCut {
  id: string;
  title: string;
  channelLabel: string;
  status: "pending" | "staged" | "approved" | "skipped" | "held" | "completed";
  statusLabel: string;
  aspect: string | null;
  studio: string | null;
  fileBytes: number | null;
  streamAvailable: boolean;
  streamUrl: string | null;
  soundOffCaptionedLabel: string | null;
  srtLabel: string | null;
  posterLabel: string | null;
  captionPreviewLines: string[];
  mainPost: string;
  firstReply: string | null;
  stopBeforeButton: string | null;
  approvalItem: GojiberryApprovalItem | null;
  cuaAction: GojiberryCuaAction | null;
}

const REVIEW_HOLD = /\bneeds?\s+(?:IR|Legal)\s+review\b|\[(?:OWNER|ENG|LEGAL|IR|PR|SALES|TODO|TBD)[:\]]|^\s*Depends on:/imu;
const VIDEO_CONTENT_PATTERN = /\b(?:video|cut|clip|reel|commercial|storyboard|short|launch clip|viral)\b/iu;

function cleanCopyText(raw: string): string {
  const lines = raw.split(/\r?\n/u);
  const kept: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(?:Needs IR\/Legal Review:\s*NO\b|Claims:|Route:)/iu.test(trimmed)) continue;
    kept.push(
      line
        .replace(/\s*\[(?:IR CLEAR|Copy [A-C]|W\d-\d{3}|OPEN-SOURCE[^\]]*)\]\s*/giu, " ")
        .replace(/\s*\(Wave\s+\d+,\s*Copy\s+[A-C]\)/giu, "")
        .replace(/\s*copySha256[^.\n]*\.?/giu, "")
        .replace(/\s*Claims:\s*S\d+(?:,\s*S\d+)*/giu, "")
        .replace(/[ \t]{2,}/gu, " ")
        .trimEnd(),
    );
  }
  return kept.join("\n").replace(/\n{3,}/gu, "\n\n").trim();
}

function cleanTitle(raw: string): string {
  return cleanCopyText(raw).replace(/\s+/gu, " ").trim();
}

function pathBasename(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(/[\\/]/u).filter(Boolean);
  return parts[parts.length - 1] ?? null;
}

export function splitPostAndFirstReply(
  rawBody: string,
  explicitFirstReply?: string | null,
): { mainPost: string; firstReply: string | null } {
  const cleanedExplicit = explicitFirstReply ? cleanCopyText(explicitFirstReply) : "";
  const match = /(?:^|\n)\s*(?:first\s*reply|reply\s*#?1)\s*:\s*/iu.exec(rawBody);
  if (match && match.index !== undefined) {
    const before = cleanCopyText(rawBody.slice(0, match.index));
    const after = cleanCopyText(rawBody.slice(match.index + match[0].length));
    return {
      mainPost: before,
      firstReply: cleanedExplicit || after || null,
    };
  }
  return {
    mainPost: cleanCopyText(rawBody),
    firstReply: cleanedExplicit || null,
  };
}

function buildCaptionPreviewLines(mainPost: string, title: string): string[] {
  const source = mainPost || title;
  const rawLines = source
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
  const beats: string[] = [];
  for (const line of rawLines) {
    const sentences = line.split(/(?<=[.!?])\s+/u).map((part) => part.trim()).filter(Boolean);
    for (const sentence of sentences) {
      if (beats.length >= 2) break;
      const clipped = sentence.length > 76 ? `${sentence.slice(0, 73).trimEnd()}…` : sentence;
      beats.push(clipped);
    }
    if (beats.length >= 2) break;
  }
  if (beats.length === 0) {
    return [title.slice(0, 76)];
  }
  return beats;
}

function isVideoContentItem(item: GojiberryContentItem): boolean {
  if (item.persona === "astro-video" || item.persona === "cami-ai") return true;
  const ch = item.channel.trim().toLowerCase();
  if (ch === "youtube" || ch === "tiktok" || ch === "video-upload") return true;
  return VIDEO_CONTENT_PATTERN.test(`${item.title} ${item.body}`);
}

function isVideoApprovalItem(item: GojiberryApprovalItem): boolean {
  if (item.kind !== "content_item") return false;
  if (item.target === "astro-video" || item.target === "cami-ai") return true;
  const ch = item.channel.trim().toLowerCase();
  if (ch === "youtube" || ch === "tiktok" || ch === "video-upload") return true;
  return VIDEO_CONTENT_PATTERN.test(`${item.title} ${item.body ?? item.preview}`);
}

function formatStudioLabel(studio: string | null | undefined): string | null {
  if (!studio) return null;
  if (studio === "launch-videos") return "Remotion (launch-videos)";
  if (studio === "hyperframes") return "HyperFrames";
  if (studio === "cold-open") return "Cold Open";
  if (studio === "export") return "Local export";
  return studio;
}

interface CutSources {
  id: string;
  asset?: CreativeAsset;
  content?: GojiberryContentItem;
  approval?: GojiberryApprovalItem;
  action?: GojiberryCuaAction;
  ambiguous?: boolean;
}

function reviewState({ asset, content, approval, action, ambiguous }: CutSources): Pick<PostDeskCut, "status" | "statusLabel"> {
  if (ambiguous) return { status: "held", statusLabel: "Check conflicting media links" };
  if (asset?.stage === "VideoKilled" || action?.status === "skipped" || approval?.status === "skipped" || content?.status === "skipped") {
    return { status: "skipped", statusLabel: "Skipped" };
  }
  if (
    action?.status === "completed_by_human" ||
    content?.status === "completed_by_human" ||
    asset?.stage === "VideoPublished" ||
    asset?.stage === "VideoMeasured"
  ) {
    return { status: "completed", statusLabel: "Completed" };
  }
  if (action && action.status !== "staged_ready_for_click") {
    return { status: "held", statusLabel: "Action on hold · " + action.status.replaceAll("_", " ") };
  }
  const expectedTitle = content ? (content.subject ?? content.title) : null;
  if ((content && approval && (content.contentFingerprint !== approval.fingerprint ||
    expectedTitle !== approval.title || content.body !== approval.body)) ||
    (action && content && (action.exactCopy !== content.body || action.subject !== expectedTitle))) {
    return { status: "held", statusLabel: "Copy changed since review" };
  }
  if (content?.complianceChecked === false || [content?.title, content?.subject, content?.body, approval?.title, approval?.body,
    approval?.preview, asset?.description, asset?.firstReplyText, action?.exactCopy, action?.subject]
    .some(value => value && (extractIrStatus(value, null) === "review" || REVIEW_HOLD.test(value)))) {
    return { status: "held", statusLabel: "Compliance review required" };
  }
  if (asset && (!asset.qaApproved || !asset.safetyLintPass || !asset.streamAvailable)) {
    return { status: "held", statusLabel: "Verify video and QA" };
  }
  if (action) {
    return { status: "staged", statusLabel: "Staged · paused before " + (action.stopBeforeButton || "Post") };
  }
  if (approval?.status === "approved" || content?.status === "approved") {
    return { status: "approved", statusLabel: "Copy approved" };
  }
  if (!content && !approval?.body) return { status: "held", statusLabel: "Awaiting post copy" };
  return { status: "pending", statusLabel: "Pending review" };
}

function projectCut(sources: CutSources): PostDeskCut {
  const { id, asset, content, approval, action } = sources;
  const rawBody = content?.body ?? approval?.body ?? action?.exactCopy ?? approval?.preview ?? "";
  const { mainPost, firstReply } = splitPostAndFirstReply(rawBody, content?.firstReply ?? asset?.firstReplyText);
  const title = cleanTitle(content?.subject ?? content?.title ?? approval?.title ?? asset?.description ?? action?.subject ?? "Video cut");
  const channel = content?.channel ?? approval?.channel ?? action?.platform;
  const review = reviewState(sources);
  return {
    id,
    title,
    channelLabel: channel ? formatChannelName(channel) : "Local video",
    ...review,
    aspect: asset?.aspect ?? null,
    studio: formatStudioLabel(asset?.studio),
    fileBytes: asset?.fileBytes ?? null,
    streamAvailable: asset?.streamAvailable ?? false,
    streamUrl: asset?.streamAvailable ? asset.streamUrl : null,
    soundOffCaptionedLabel: pathBasename(asset?.soundOffCaptionedPath),
    srtLabel: pathBasename(asset?.srtPath),
    posterLabel: pathBasename(asset?.posterPath),
    captionPreviewLines: buildCaptionPreviewLines(mainPost, title),
    mainPost,
    firstReply,
    stopBeforeButton: action?.stopBeforeButton ?? "Post",
    approvalItem: review.status === "pending" && mainPost && approval?.status === "pending" ? approval : null,
    cuaAction: action ?? null,
  };
}

export function buildPostDeskCuts(
  assets: readonly CreativeAsset[],
  snapshot: GojiberrySnapshot,
): PostDeskCut[] {
  const cuts: CutSources[] = [];
  const posts = new Map<string, CutSources>();
  for (const content of snapshot.contentQueue) {
    if (isVideoContentItem(content)) posts.set(content.id, { id: "content:" + content.id, content });
  }
  for (const approval of snapshot.approvalQueue) {
    if (!isVideoApprovalItem(approval)) continue;
    const cut = posts.get(approval.id) ?? { id: "approval:" + approval.id };
    cut.approval = approval;
    posts.set(approval.id, cut);
  }

  for (const asset of assets) {
    if (asset.productId !== snapshot.productId || !asset.format.startsWith("video/")) continue;
    const ids = [...new Set([asset.id, ...asset.linkedDraftIds])].filter(id => posts.has(id));
    const linked = posts.get(ids[0]);
    if (ids.length === 1 && linked && !linked.asset) {
      linked.asset = asset;
      linked.id = "asset:" + asset.id;
    } else {
      for (const id of ids) {
        const conflict = posts.get(id);
        if (conflict) conflict.ambiguous = true;
      }
      cuts.push({ id: "asset:" + asset.id, asset, ambiguous: ids.length > 0 });
    }
  }
  cuts.push(...posts.values());
  const byFile = new Map<string, Set<CutSources>>();
  for (const cut of cuts) {
    const names = new Set<string>();
    if (cut.asset) {
      names.add(cut.asset.id + ".mp4");
      names.add(cut.asset.id + "-" + cut.asset.digest.slice(0, 12) + ".mp4");
    }
    const postId = cut.content?.id ?? cut.approval?.id;
    if (postId) names.add(postId + ".mp4");
    const contentFile = pathBasename(cut.content?.mediaPath);
    if (contentFile) names.add(contentFile);
    for (const name of names) {
      const matches = byFile.get(name) ?? new Set<CutSources>();
      matches.add(cut);
      byFile.set(name, matches);
    }
  }

  for (const action of snapshot.cuaActions) {
    if (action.projectId !== snapshot.productId || action.platform !== "video-upload") continue;
    const candidates = byFile.get(pathBasename(action.mediaPath) ?? "");
    const [match] = candidates ?? [];
    if (match && candidates?.size === 1 && !match.action) {
      match.action = action;
    } else {
      if (candidates) for (const cut of candidates) cut.ambiguous = true;
      cuts.push({ id: "cua:" + action.actionId, action, ambiguous: Boolean(candidates) });
    }
  }

  const order: Readonly<Record<PostDeskCut["status"], number>> = {
    pending: 0,
    staged: 1,
    approved: 2,
    held: 3,
    completed: 4,
    skipped: 5,
  };
  return cuts.map(projectCut).sort(
    (a, b) =>
      order[a.status] - order[b.status] ||
      Number(b.streamAvailable) - Number(a.streamAvailable) ||
      a.title.localeCompare(b.title),
  );
}
