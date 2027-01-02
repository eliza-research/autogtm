// spec/engine/index.md, "Story: Run digital influencers / An approved piece is queued in Postiz only for a linked channel, and is posted once Postiz says so"
import { existsSync, readFileSync } from "node:fs";
import { basename, extname, isAbsolute, join, resolve } from "node:path";
import { canLinkChannel, canQueuePost, isWorkStatus, metricFromPostizLabel, postStateFromPostiz } from "../../gen/engine.ts";
import { isJsonObject, readNonEmptyString, readNumber, readObject, readString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import type { InfluencerChannelRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { queryAll } from "../db/database.ts";
import { createPostizBridge } from "../postiz/bridge.ts";
import type { PostizBridge, PostizChannel } from "../postiz/bridge.ts";
import { loadEncryptedSecret } from "../sync/secrets.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, okResponse } from "./context.ts";
import { checkText, findPersona, findPiece, listChannels, listQueued, recordMetrics, showPiece, toDay, TOOL } from "./influencer.ts";
import type { Persona, PieceRow } from "./influencer.ts";

export const POSTIZ_OPS: ReadonlySet<string> = new Set(["channel.link", "post.queue", "post.unqueue", "post.sync", "metrics.pull"]);

const NOT_CONNECTED = "This project has no Postiz yet. Start one with gtm postiz start, then connect it with gtm postiz connect --postiz-key <key>";
const MEDIA_TYPES: Readonly<Record<string, string>> = {
  ".mp4": "video/mp4",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
};
const TITLE_LENGTH = 100;
const DAY_MS = 86_400_000;
const DEFAULT_DAYS = 7;
const AI_MARK: Readonly<Record<string, string>> = {
  x: "made_with_ai",
  instagram: "made_with_ai",
  "instagram-standalone": "made_with_ai",
  youtube: "made_with_ai",
  threads: "made_with_ai",
  facebook: "made_with_ai",
  tiktok: "video_made_with_ai",
};

export function resolvePostizBridge(ctx: EngineContext, ws: WorkspaceRow): PostizBridge | null {
  const apiKey = ws.postiz_url && ws.postiz_key_ref ? loadEncryptedSecret(ws.postiz_key_ref, ctx.secretsPath) : undefined;
  return ws.postiz_url && apiKey ? createPostizBridge({ baseUrl: ws.postiz_url, apiKey, fetchImpl: ctx.fetchImpl }) : null;
}

function chooseSettings(postizName: string, title: string, namesProduct: boolean, asked: JsonObject): JsonObject {
  const base: Record<string, JsonObject> = {
    x: { who_can_reply_post: "everyone" },
    instagram: { post_type: "post" },
    "instagram-standalone": { post_type: "post" },
    youtube: { title: title.slice(0, TITLE_LENGTH), type: "public", selfDeclaredMadeForKids: "no" },
    tiktok: {
      privacy_level: "PUBLIC_TO_EVERYONE",
      duet: false,
      stitch: false,
      comment: true,
      autoAddMusic: "no",
      brand_content_toggle: false,
      brand_organic_toggle: namesProduct,
      content_posting_method: "DIRECT_POST",
    },
  };
  const mark = AI_MARK[postizName];
  return { ...base[postizName], ...asked, __type: postizName, ...(mark ? { [mark]: true } : {}) };
}

function findFile(persona: Persona, assetPath: string | null): string | undefined {
  if (!assetPath) return undefined;
  const places = isAbsolute(assetPath) ? [assetPath] : [...(persona.assets_dir ? [join(persona.assets_dir, assetPath)] : []), resolve(assetPath)];
  return places.find((place) => existsSync(place));
}

function savePosts(ctx: EngineContext, row: PieceRow, posts: JsonObject, posted?: { url: string; nowMs: number }): void {
  const nowMs = Date.now();
  if (posted) {
    ctx.db
      .prepare("UPDATE content_items SET status = 'posted', posts_json = ?, published_at = COALESCE(published_at, ?), external_post_url = COALESCE(external_post_url, ?), updated_at = ? WHERE id = ?")
      .run(JSON.stringify(posts), posted.nowMs, posted.url, nowMs, row.id);
    return;
  }
  ctx.db.prepare("UPDATE content_items SET posts_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(posts), nowMs, row.id);
}

// spec/engine/index.md, "Story: Run digital influencers / A person claims each channel, and AutoGTM keeps no password"
async function linkChannel(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): Promise<ToolResponse> {
  const persona = findPersona(ctx, ws, args);
  if ("error" in persona) return errResponse(TOOL, op, persona.error);
  const platform = readNonEmptyString(args, "platform")?.toLowerCase() ?? "";
  const channel = listChannels(ctx, ws, persona.slug).find((known) => known.platform === platform);
  if (!channel) return errResponse(TOOL, op, `"${persona.name}" has no channel on "${platform}". Save it first with channel.upsert`);
  const bridge = resolvePostizBridge(ctx, ws);
  if (!bridge) return errResponse(TOOL, op, NOT_CONNECTED);
  const known = await bridge.listChannels();
  if ("error" in known) return errResponse(TOOL, op, `Postiz at ${bridge.baseUrl} did not list its channels: ${known.error}`);
  const asked = readNonEmptyString(args, "postiz_id");
  const fitting = known.filter((candidate) => (asked ? candidate.id === asked : canLinkChannel("claimed", platform, candidate.platform)));
  const [found] = fitting;
  const show = (candidate: PostizChannel) => ({ postiz_id: candidate.id, platform: candidate.platform, name: candidate.name, handle: candidate.handle });
  if (!found || fitting.length > 1) {
    const why = asked
      ? `Postiz has no channel with the id "${asked}"`
      : fitting.length > 1
        ? `Postiz has ${fitting.length} channels on ${platform}. Say which one with postiz_id`
        : `Postiz has no channel on ${platform} yet. The person who owns the login connects it at ${bridge.baseUrl} under Add Channel, then link it again`;
    return errResponse(TOOL, op, `${why}. Nothing was linked`, { postiz_channels: known.map(show) });
  }
  if (!canLinkChannel(channel.status, platform, found.platform)) {
    const why =
      channel.status === "planned"
        ? `The ${platform} channel is still planned. A person claims the account first (channel.upsert with owner)`
        : `The Postiz channel "${found.name}" is on ${found.platform}, not on ${platform}`;
    return errResponse(TOOL, op, `${why}. Nothing was linked`);
  }
  ctx.db.prepare("UPDATE influencer_channels SET postiz_id = ?, postiz_name = ?, updated_at = ? WHERE id = ?").run(found.id, found.platform, Date.now(), channel.id);
  return okResponse(TOOL, op, {
    channel: listChannels(ctx, ws, persona.slug).find((saved) => saved.platform === platform),
    postiz_channel: show(found),
    ...(found.needsReconnect || found.disabled ? { note: "Postiz says this channel has to be connected again before a post goes out" } : {}),
  });
}

async function queuePost(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): Promise<ToolResponse> {
  const row = findPiece(ctx, ws, args);
  if (!row) return errResponse(TOOL, op, "No such piece. Give its id, from piece.list");
  const persona = findPersona(ctx, ws, { persona: row.influencer_slug });
  if ("error" in persona) return errResponse(TOOL, op, persona.error);
  const piece = showPiece(row);
  const platform = readNonEmptyString(args, "platform")?.toLowerCase() ?? "";
  const channel = listChannels(ctx, ws, persona.slug).find((known) => known.platform === platform);
  const before = isJsonObject(piece.posts[platform]) ? piece.posts[platform] : undefined;
  const standing = before ? (readString(before, "reported") ?? "posted") : undefined;
  if (standing === "queued" || standing === "posted") {
    return errResponse(TOOL, op, `"${piece.title}" is already ${standing} on ${platform}. ${standing === "queued" ? "Take it out with post.unqueue first" : "Nothing was queued"}`);
  }
  const at = readNonEmptyString(args, "at");
  const atMs = at ? Date.parse(at) : Date.now();
  if (Number.isNaN(atMs)) return errResponse(TOOL, op, `at is a time such as 2027-01-15T17:00:00Z, not "${at}". Left out, the post goes out now`);
  const bridge = resolvePostizBridge(ctx, ws);
  const check = checkText(persona, piece);
  const file = findFile(persona, piece.asset_path);
  const type = file ? MEDIA_TYPES[extname(file).toLowerCase()] : undefined;
  const mediaReady = piece.asset_path ? type !== undefined : piece.kind !== "video";
  const timeAhead = !at || atMs > Date.now();
  if (!canQueuePost(piece.status, check.allowed, Boolean(channel?.postiz_id), bridge !== null, timeAhead, mediaReady)) {
    const why = isWorkStatus(piece.status)
      ? `It is ${piece.status}, and only a piece that a named person approved is queued (piece.approve)`
      : (check.why ??
        (!bridge
          ? NOT_CONNECTED
          : !channel?.postiz_id
            ? `"${persona.name}" has no channel on "${platform}" that is linked to Postiz. Link it with channel.link (platform)`
            : !timeAhead
              ? `${at} is already past. Give a time that is ahead, or leave at out to post now`
              : file
                ? `Postiz takes mp4, jpg, png, gif and webp, not ${basename(file)}`
                : piece.asset_path
                  ? `Its file was not found: ${piece.asset_path}`
                  : "A video is queued only with its file: asset_path"));
    return errResponse(TOOL, op, `"${piece.title}" was not queued. ${why}`);
  }
  if (!bridge || !channel?.postiz_id) return errResponse(TOOL, op, NOT_CONNECTED);
  const media = file && type ? await bridge.upload(basename(file), readFileSync(file), type) : undefined;
  if (media && "error" in media) return errResponse(TOOL, op, `Postiz did not take the file ${basename(file ?? "")}, so nothing was queued: ${media.error}`);
  const text = [piece.kind === "social" ? piece.script : piece.hook, piece.disclosure ?? ""].filter((part) => part.trim() !== "").join("\n\n");
  const queuedFor = new Date(atMs).toISOString();
  const created = await bridge.createPost({
    type: at ? "schedule" : "now",
    date: queuedFor,
    shortLink: false,
    tags: [],
    posts: [
      {
        integration: { id: channel.postiz_id },
        value: [{ content: text, image: media ? [media] : [] }],
        settings: chooseSettings(channel.postiz_name ?? platform, piece.title, Boolean(piece.disclosure), readObject(args, "settings")),
      },
    ],
  });
  if ("error" in created) return errResponse(TOOL, op, `Postiz did not take "${piece.title}", so nothing was queued: ${created.error}`);
  const posts = { ...piece.posts, [platform]: { reported: "queued", postiz_id: created.id, queued_for: queuedFor } };
  savePosts(ctx, row, posts);
  return okResponse(TOOL, op, {
    piece: { ...piece, posts },
    sent: { text, file: file ?? null },
    note: `Postiz publishes it ${at ? `at ${queuedFor}` : "now"}. It counts as posted once post.sync finds it published with its address`,
  });
}

async function unqueuePost(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): Promise<ToolResponse> {
  const row = findPiece(ctx, ws, args);
  if (!row) return errResponse(TOOL, op, "No such piece. Give its id, from piece.list");
  const piece = showPiece(row);
  const platform = readNonEmptyString(args, "platform")?.toLowerCase() ?? "";
  const entry = isJsonObject(piece.posts[platform]) ? piece.posts[platform] : {};
  const postizId = readString(entry, "postiz_id");
  if (!listQueued(piece.posts).includes(platform) || !postizId) return errResponse(TOOL, op, `"${piece.title}" is not queued on "${platform}". Nothing was changed`);
  const bridge = resolvePostizBridge(ctx, ws);
  if (!bridge) return errResponse(TOOL, op, NOT_CONNECTED);
  const gone = await bridge.deletePost(postizId);
  if (!gone.ok && gone.status !== 404) return errResponse(TOOL, op, `Postiz did not take "${piece.title}" out of its queue, so it is still queued: ${gone.error ?? gone.status}`);
  const { [platform]: _taken, ...posts } = piece.posts;
  savePosts(ctx, row, posts);
  return okResponse(TOOL, op, { piece: { ...piece, posts }, note: "It is out of the queue and its text can change again. A post that already went out stays on the platform" });
}

async function syncPosts(ctx: EngineContext, ws: WorkspaceRow, op: string): Promise<ToolResponse> {
  const bridge = resolvePostizBridge(ctx, ws);
  if (!bridge) return errResponse(TOOL, op, NOT_CONNECTED);
  const rows = queryAll<PieceRow>(ctx.db, "SELECT * FROM content_items WHERE workspace_id = ? AND influencer_slug IS NOT NULL AND deleted_at IS NULL AND posts_json LIKE '%\"queued\"%'", ws.id);
  const waiting = rows.flatMap((row) => {
    const piece = showPiece(row);
    return listQueued(piece.posts).map((platform) => ({ row, piece, platform, entry: readObject(piece.posts, platform) }));
  });
  if (waiting.length === 0) return okResponse(TOOL, op, { posted: [], failed: [], queued: [], note: "Nothing is queued in Postiz" });
  const times = waiting.map(({ entry }) => Date.parse(readString(entry, "queued_for") ?? "")).filter((ms) => !Number.isNaN(ms));
  const found = await bridge.listPosts(Math.min(...times, Date.now()) - DAY_MS, Math.max(...times, Date.now()) + DAY_MS);
  if ("error" in found) return errResponse(TOOL, op, `Postiz at ${bridge.baseUrl} did not list its posts, so nothing was changed: ${found.error}`);
  const results = waiting.map(({ row, piece, platform, entry }) => {
    const post = found.find((candidate) => candidate.id === readString(entry, "postiz_id"));
    const result = post ? postStateFromPostiz(post.reported, Boolean(post.url)) : "queued";
    const shown = { id: piece.id, title: piece.title, platform };
    const current = showPiece(findPiece(ctx, ws, { id: row.id }) ?? row).posts;
    if (post?.url && result === "posted") {
      const postedOn = toDay(post.publishDate ? Date.parse(post.publishDate) : Date.now());
      savePosts(ctx, row, { ...current, [platform]: { ...entry, reported: "posted", url: post.url, posted_on: postedOn } }, { url: post.url, nowMs: Date.now() });
      return { result, ...shown, url: post.url, posted_on: postedOn };
    }
    if (result === "failed") {
      const error = post?.error ?? "Postiz gave no reason";
      savePosts(ctx, row, { ...current, [platform]: { ...entry, reported: "failed", error } });
      return { result, ...shown, error };
    }
    const note = !post ? "Postiz no longer lists this post. Take it out with post.unqueue" : post.reported === "PUBLISHED" ? "Postiz published it but gave no address. Record it with post.record and its url" : undefined;
    return { result, ...shown, queued_for: readString(entry, "queued_for") ?? null, ...(note ? { note } : {}) };
  });
  const by = (result: string) => results.filter((item) => item.result === result).map(({ result: _result, ...rest }) => rest);
  return okResponse(TOOL, op, { posted: by("posted"), failed: by("failed"), queued: by("queued") });
}

function readTotal(series: JsonObject, metric: string): number | undefined {
  const points = Array.isArray(series["data"]) ? series["data"].filter(isJsonObject) : [];
  const values = points.map((point) => Number(point["total"])).filter((value) => Number.isFinite(value));
  const whole = Number(series["total"]);
  if (series["total"] !== undefined && series["total"] !== null && Number.isFinite(whole)) return Math.round(whole);
  if (values.length === 0) return undefined;
  const isLevel = metric === "followers" || series["aggregation"] === "latest";
  return Math.round(isLevel ? (values.at(-1) ?? 0) : values.reduce((sum, value) => sum + value, 0));
}

// spec/engine/index.md, "Story: Run digital influencers / What was measured is recorded by day, and an unknown number stays out"
async function pullMetrics(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): Promise<ToolResponse> {
  const row = readNonEmptyString(args, "id") ? findPiece(ctx, ws, args) : undefined;
  if (readNonEmptyString(args, "id") && !row) return errResponse(TOOL, op, "No such piece. Give its id from piece.list, or leave id out for the numbers of the channel");
  const persona = findPersona(ctx, ws, row ? { persona: row.influencer_slug } : args);
  if ("error" in persona) return errResponse(TOOL, op, persona.error);
  const platform = readNonEmptyString(args, "platform")?.toLowerCase() ?? "";
  const channel: InfluencerChannelRow | undefined = listChannels(ctx, ws, persona.slug).find((known) => known.platform === platform);
  const bridge = resolvePostizBridge(ctx, ws);
  if (!bridge) return errResponse(TOOL, op, NOT_CONNECTED);
  if (!channel?.postiz_id) return errResponse(TOOL, op, `"${persona.name}" has no channel on "${platform}" that is linked to Postiz. Link it with channel.link (platform)`);
  const postizPost = row ? readString(readObject(showPiece(row).posts, platform), "postiz_id") : undefined;
  if (row && !postizPost) return errResponse(TOOL, op, `"${row.title ?? row.id}" did not go out on ${platform} through Postiz, so Postiz has no numbers for it. Record them with metrics.record`);
  const days = readNumber(args, "days") ?? DEFAULT_DAYS;
  const series = await bridge.readNumbers(postizPost ? `post/${encodeURIComponent(postizPost)}` : encodeURIComponent(channel.postiz_id), days);
  if ("error" in series) return errResponse(TOOL, op, `Postiz gave no numbers for ${platform}: ${series.error}`);
  const read = series.map((item) => {
    const label = readString(item, "label") ?? "";
    const metric = metricFromPostizLabel(label.trim().toLowerCase());
    return { label, metric, value: metric ? readTotal(item, metric) : undefined };
  });
  const metrics = Object.fromEntries(read.flatMap(({ metric, value }) => (metric && value !== undefined && value >= 0 ? [[metric, value]] : [])));
  const leftOut = read.filter(({ metric, value }) => !metric || value === undefined).map(({ label }) => label);
  if (Object.keys(metrics).length === 0) {
    return errResponse(TOOL, op, `Postiz has no numbers AutoGTM knows for ${platform} yet, so nothing was recorded. A number nobody read is never counted as 0`, { left_out: leftOut });
  }
  const saved = recordMetrics(ctx, ws, op, { ...(row ? { id: row.id } : { persona: persona.slug }), platform, metrics, source_url: bridge.baseUrl, ...(readNonEmptyString(args, "day") ? { day: args["day"] } : {}) });
  return saved.ok ? okResponse(TOOL, op, { ...saved.data, days, left_out: leftOut }) : saved;
}

export async function runPostizOp(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): Promise<ToolResponse> {
  if (op === "channel.link") return linkChannel(ctx, ws, op, args);
  if (op === "post.queue") return queuePost(ctx, ws, op, args);
  if (op === "post.unqueue") return unqueuePost(ctx, ws, op, args);
  if (op === "post.sync") return syncPosts(ctx, ws, op);
  return pullMetrics(ctx, ws, op, args);
}
