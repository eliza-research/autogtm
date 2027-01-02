// spec/engine/index.md, "Story: Run digital influencers"
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  canApprovePiece,
  canChangeQueuedPiece,
  canEditPieceText,
  canRecordMetric,
  canRecordPost,
  canSavePersona,
  canSetChannelStatus,
  isChannelPlatform,
  isChannelStatus,
  isInfluencerMetric,
  isInfluencerPhase,
  isPieceKind,
  isPieceStatus,
  isWorkStatus,
  pieceStatusAfterEdit,
  pieceTextAllowed,
} from "../../gen/engine.ts";
import { isJsonObject, parseJsonObject, readBoolean, readNonEmptyString, readObject, readString, readStringArray, slugify } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { lintCopyAgainstClaims } from "../core/safety.ts";
import type { ContentItemRow, InfluencerChannelRow, InfluencerMetricRow, InfluencerRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { parseWorkspaceModules, queryAll, queryOne } from "../db/database.ts";
import { escapeHtml, PAGE_STYLE } from "./board.ts";
import type { EngineContext } from "./context.ts";
import { disabledModule, errResponse, getWorkspaceClaims, okResponse, resolveWorkspace } from "./context.ts";
import { POSTIZ_OPS, runPostizOp } from "./influencer-postiz.ts";

export const TOOL = "gtm_influencer";
const STORY = 'spec/engine/index.md, "Story: Run digital influencers"';
const PLATFORMS = "tiktok, instagram, youtube, x, linkedin, bluesky, threads, linktree, blog, website";
const PIECE_STATUSES = ["idea", "scripted", "recorded", "edited", "approved", "posted"] as const;
const METRICS = "followers, views, likes, comments, shares, link_clicks";
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_LENGTH = 10;
const DUE_SHOWN = 5;
const NO_PASSWORD = "AutoGTM creates no account and keeps no password: a person claims the account and keeps its login";
const OWN_PROFILE =
  "Sign in to every account of this persona in one browser profile of its own (in Chrome: the profile picture, Add, name it after the persona), with nothing else in it. You switch to it with one click, and an agent works in that profile or imports the cookies of the persona's sites from it";

export type PieceRow = Omit<ContentItemRow, "status" | "influencer_slug"> & { status: string; influencer_slug: string };
export type Failure = { error: string };
export type Persona = ReturnType<typeof showPersona>;
type Piece = ReturnType<typeof showPiece>;

export function toDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, DAY_LENGTH);
}

function readList(raw: string | null): string[] {
  const parsed: unknown = JSON.parse(raw ?? "[]");
  return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
}

function writeList(items: readonly string[]): string | null {
  return items.length > 0 ? JSON.stringify(items) : null;
}

function showPersona(row: InfluencerRow) {
  const { topics_json, voice_rules_json, never_mention_json, product_names_json, ...rest } = row;
  return {
    ...rest,
    topics: readList(topics_json),
    voice_rules: readList(voice_rules_json),
    never_mention: readList(never_mention_json),
    product_names: readList(product_names_json),
  };
}

export function showPiece(row: PieceRow) {
  return {
    id: row.id,
    persona: row.influencer_slug,
    kind: row.format,
    title: row.title ?? "",
    hook: row.hook ?? "",
    script: row.body_md,
    topic: row.topic_pillar,
    status: row.status,
    asset_path: row.asset_path,
    disclosure: row.disclosure,
    due_on: row.scheduled_for === null ? null : toDay(row.scheduled_for),
    approved_by: row.approved_by,
    approved_at: row.approved_at,
    posts: parseJsonObject(row.posts_json),
    lint_status: row.lint_status,
    updated_at: row.updated_at,
  };
}

function listPersonas(ctx: EngineContext, ws: WorkspaceRow): Persona[] {
  return queryAll<InfluencerRow>(ctx.db, "SELECT * FROM influencers WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY slug", ws.id).map(showPersona);
}

export function findPersona(ctx: EngineContext, ws: WorkspaceRow, args: JsonObject): Persona | Failure {
  const personas = listPersonas(ctx, ws);
  const slug = readNonEmptyString(args, "persona");
  const found = slug ? personas.find((persona) => persona.slug === slugify(slug)) : personas.length === 1 ? personas[0] : undefined;
  if (found) return found;
  if (personas.length === 0) return { error: "There is no persona yet. Save one with persona.upsert (name, ai_disclosure)" };
  return { error: `Say which persona: persona is one of ${personas.map((persona) => persona.slug).join(", ")}` };
}

export function listChannels(ctx: EngineContext, ws: WorkspaceRow, slug: string): InfluencerChannelRow[] {
  return queryAll<InfluencerChannelRow>(
    ctx.db,
    "SELECT * FROM influencer_channels WHERE workspace_id = ? AND influencer_slug = ? AND deleted_at IS NULL ORDER BY platform",
    ws.id,
    slug,
  );
}

export function listQueued(posts: JsonObject): string[] {
  return Object.entries(posts).flatMap(([platform, post]) => (isJsonObject(post) && readString(post, "reported") === "queued" ? [platform] : []));
}

export function listPieces(ctx: EngineContext, ws: WorkspaceRow, slug: string): PieceRow[] {
  return queryAll<PieceRow>(
    ctx.db,
    "SELECT * FROM content_items WHERE workspace_id = ? AND influencer_slug = ? AND deleted_at IS NULL ORDER BY scheduled_for IS NULL, scheduled_for, updated_at DESC",
    ws.id,
    slug,
  );
}

export function findPiece(ctx: EngineContext, ws: WorkspaceRow, args: JsonObject): PieceRow | undefined {
  return queryOne<PieceRow>(
    ctx.db,
    "SELECT * FROM content_items WHERE workspace_id = ? AND id = ? AND influencer_slug IS NOT NULL AND deleted_at IS NULL",
    ws.id,
    readNonEmptyString(args, "id") ?? "",
  );
}

function findWords(text: string, words: readonly string[]): string[] {
  const lower = text.toLowerCase();
  const literal = (word: string) => word.toLowerCase().replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  return words.filter((word) => new RegExp(`(?<![a-z0-9])${literal(word)}(?![a-z0-9])`).test(lower));
}

export function checkText(persona: Persona, piece: Pick<Piece, "title" | "hook" | "script" | "topic" | "disclosure">) {
  const text = [piece.title, piece.hook, piece.script, piece.topic ?? ""].join("\n");
  const heldBack = findWords(text, persona.never_mention);
  const productNames = findWords(text, persona.product_names);
  const allowed = pieceTextAllowed(persona.phase, heldBack.length > 0, productNames.length > 0, Boolean(piece.disclosure?.trim()));
  const why = allowed
    ? null
    : persona.phase === "audience"
      ? `"${persona.name}" is building an audience and leaves out: ${[...new Set([...heldBack, ...productNames].map((word) => word.toLowerCase()))].join(", ")}. Nothing was saved. Take the words out, or move the persona to promotion with persona.upsert once a person decided that`
      : `This piece names the product (${productNames.join(", ")}) and has no disclosure line. Nothing was saved. Give disclosure: one line that says the persona belongs to the maker of the product or is paid by it, and put the same line into the post`;
  return { allowed, heldBack, productNames, why };
}

function savePersona(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  const name = readNonEmptyString(args, "name");
  const given = readNonEmptyString(args, "persona") ?? name;
  if (!given) return errResponse(TOOL, op, "persona.upsert requires name, or persona for one that exists");
  const slug = slugify(given);
  const existing = queryOne<InfluencerRow>(ctx.db, "SELECT * FROM influencers WHERE workspace_id = ? AND slug = ?", ws.id, slug);
  const before = existing ? showPersona(existing) : undefined;
  const displayName = name ?? existing?.name;
  if (!displayName) return errResponse(TOOL, op, `There is no persona "${slug}" yet. Give its name to create it`);
  const list = (key: "topics" | "voice_rules" | "never_mention" | "product_names") =>
    args[key] === undefined ? (before?.[key] ?? []) : [...new Set(readStringArray(args, key).map((item) => item.trim()).filter(Boolean))];
  const lists = { topics: list("topics"), voice_rules: list("voice_rules"), never_mention: list("never_mention"), product_names: list("product_names") };
  const aiDisclosure = (readString(args, "ai_disclosure") ?? existing?.ai_disclosure ?? "").trim();
  const phase = readNonEmptyString(args, "phase") ?? existing?.phase ?? "audience";
  const saidToBeReal = readBoolean(args, "real_person") ?? false;
  if (!canSavePersona(aiDisclosure !== "", saidToBeReal, phase, lists.product_names.length > 0)) {
    const why = saidToBeReal
      ? "A persona is never saved as a real person. It is an AI-generated character and says so"
      : aiDisclosure === ""
        ? "A persona is saved only with ai_disclosure: the text that says it is AI-generated, as it stands on every profile"
        : !isInfluencerPhase(phase)
          ? `A persona is in the phase audience or promotion, not "${phase}"`
          : "A persona in promotion names the product, so say what the product is called: product_names";
    return errResponse(TOOL, op, `${why}. Nothing was saved`);
  }
  const text = (key: string, old: string | null | undefined) => readNonEmptyString(args, key) ?? old ?? null;
  const nowMs = Date.now();
  ctx.db
    .prepare(
      `INSERT INTO influencers (
        id, workspace_id, slug, name, handle, niche, topics_json, voice_rules_json, intro_line, signoff_line, ai_disclosure,
        never_mention_json, product_names_json, phase, likeness_path, assets_dir, created_by, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(workspace_id, slug) DO UPDATE SET
        name = excluded.name, handle = excluded.handle, niche = excluded.niche, topics_json = excluded.topics_json,
        voice_rules_json = excluded.voice_rules_json, intro_line = excluded.intro_line, signoff_line = excluded.signoff_line,
        ai_disclosure = excluded.ai_disclosure, never_mention_json = excluded.never_mention_json,
        product_names_json = excluded.product_names_json, phase = excluded.phase, likeness_path = excluded.likeness_path,
        assets_dir = excluded.assets_dir, updated_at = excluded.updated_at, deleted_at = NULL`,
    )
    .run(
      existing?.id ?? createUlid(nowMs),
      ws.id,
      slug,
      displayName,
      text("handle", existing?.handle),
      text("niche", existing?.niche),
      writeList(lists.topics),
      writeList(lists.voice_rules),
      text("intro_line", existing?.intro_line),
      text("signoff_line", existing?.signoff_line),
      aiDisclosure,
      writeList(lists.never_mention),
      writeList(lists.product_names),
      phase,
      text("likeness_path", existing?.likeness_path),
      text("assets_dir", existing?.assets_dir),
      existing?.created_by ?? ctx.actorId,
      nowMs,
    );
  return okResponse(TOOL, op, { persona: listPersonas(ctx, ws).find((persona) => persona.slug === slug) });
}

// spec/engine/index.md, "Story: Run digital influencers / A person claims each channel, and AutoGTM keeps no password"
function saveChannel(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  const persona = findPersona(ctx, ws, args);
  if ("error" in persona) return errResponse(TOOL, op, persona.error);
  const platform = readNonEmptyString(args, "platform")?.toLowerCase() ?? "";
  if (!isChannelPlatform(platform)) return errResponse(TOOL, op, `A channel is on one of ${PLATFORMS}, not on "${platform}"`);
  const existing = listChannels(ctx, ws, persona.slug).find((channel) => channel.platform === platform);
  const status = readNonEmptyString(args, "status") ?? existing?.status ?? "planned";
  const owner = readNonEmptyString(args, "owner") ?? existing?.owner ?? null;
  const url = readNonEmptyString(args, "url") ?? existing?.url ?? null;
  if (url && !URL.canParse(url)) return errResponse(TOOL, op, `url must be a full address such as https://example.com/@name, not "${url}"`);
  if (!canSetChannelStatus(status, Boolean(owner), Boolean(url))) {
    const why = !isChannelStatus(status)
      ? `A channel is planned, claimed or live, not "${status}"`
      : !owner
        ? `A channel is ${status} only with owner, the name of the person who made the account and keeps its login. ${NO_PASSWORD}`
        : "A live channel has its address: url";
    return errResponse(TOOL, op, `${why}. Nothing was saved`);
  }
  const nowMs = Date.now();
  ctx.db
    .prepare(
      `INSERT INTO influencer_channels (id, workspace_id, influencer_slug, platform, handle, url, status, owner, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id, influencer_slug, platform) DO UPDATE SET
         handle = excluded.handle, url = excluded.url, status = excluded.status, owner = excluded.owner,
         updated_at = excluded.updated_at, deleted_at = NULL`,
    )
    .run(existing?.id ?? createUlid(nowMs), ws.id, persona.slug, platform, readNonEmptyString(args, "handle") ?? existing?.handle ?? persona.handle, url, status, owner, nowMs);
  return okResponse(TOOL, op, {
    channel: listChannels(ctx, ws, persona.slug).find((channel) => channel.platform === platform),
    ...(status === "planned" ? { note: `${NO_PASSWORD}. ${OWN_PROFILE}. Then record it as claimed with owner` } : {}),
  });
}

// spec/engine/index.md, "Story: Run digital influencers / A piece leaves out what the persona holds back, and says so when it names the product"
function savePiece(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  const id = readNonEmptyString(args, "id");
  const existing = findPiece(ctx, ws, args);
  if (id && !existing) return errResponse(TOOL, op, `Piece "${id}" not found`);
  const persona = findPersona(ctx, ws, existing ? { persona: existing.influencer_slug } : args);
  if ("error" in persona) return errResponse(TOOL, op, persona.error);
  const kind = readNonEmptyString(args, "kind") ?? existing?.format ?? "video";
  if (!isPieceKind(kind)) return errResponse(TOOL, op, `A piece is a video, a blog post or a social post (video, blog, social), not "${kind}"`);
  const title = readNonEmptyString(args, "title") ?? existing?.title ?? "";
  if (!title) return errResponse(TOOL, op, "piece.upsert requires title");
  const disclosure = readString(args, "disclosure");
  const piece = {
    title,
    hook: readString(args, "hook") ?? existing?.hook ?? "",
    script: readString(args, "script") ?? existing?.body_md ?? "",
    topic: readNonEmptyString(args, "topic") ?? existing?.topic_pillar ?? null,
    disclosure: disclosure === undefined ? (existing?.disclosure ?? null) : disclosure.trim() || null,
    asset_path: readNonEmptyString(args, "asset_path") ?? existing?.asset_path ?? null,
  };
  const before = existing?.status ?? "idea";
  const asked = readNonEmptyString(args, "status");
  if (asked !== undefined && !isPieceStatus(asked)) return errResponse(TOOL, op, `A piece is ${PIECE_STATUSES.join(", ")}, not "${asked}"`);
  if (asked !== undefined && asked !== before && !isWorkStatus(asked)) {
    return errResponse(
      TOOL,
      op,
      asked === "approved"
        ? "Only a named person approves a piece: piece.approve with approved_by, after they watched or read it. Nothing was saved"
        : "A piece is posted by a person. Record it afterwards with post.record (platform, url). Nothing was saved",
    );
  }
  const textChanged = existing !== undefined && (["title", "hook", "script", "disclosure", "asset_path"] as const).some((key) => piece[key] !== showPiece(existing)[key]);
  const moved = asked !== undefined && asked !== before;
  if ((textChanged || moved) && !canEditPieceText(before)) {
    return errResponse(TOOL, op, "A posted piece keeps its text and its status. Save what comes next as a new piece. Nothing was saved");
  }
  const queuedOn = existing ? listQueued(showPiece(existing).posts) : [];
  if ((textChanged || moved) && !canChangeQueuedPiece(queuedOn.length > 0)) {
    return errResponse(TOOL, op, `This piece is queued in Postiz for ${queuedOn.join(", ")} and keeps its text until it is taken out with post.unqueue. Nothing was saved`);
  }
  const check = checkText(persona, piece);
  if (check.why) return errResponse(TOOL, op, check.why, { found: { never_mention: check.heldBack, product_names: check.productNames } });
  const due = readNonEmptyString(args, "due_on");
  if (due && !DAY.test(due)) return errResponse(TOOL, op, `due_on is a day such as 2027-01-15, not "${due}"`);
  const status = moved ? asked : pieceStatusAfterEdit(before, textChanged);
  const isApproved = !isWorkStatus(status);
  const lint = lintCopyAgainstClaims([piece.title, piece.hook, piece.script].join("\n"), getWorkspaceClaims(ctx.db, ws.id), parseWorkspaceModules(ws.modules_json).enabled.claims);
  const nowMs = Date.now();
  const pieceId = existing?.id ?? createUlid(nowMs);
  ctx.db
    .prepare(
      `INSERT INTO content_items (
        id, workspace_id, account_handle, platform, format, topic_pillar, title, body_md, claim_citations_json, lint_status,
        lint_findings_json, status, approved_by, approved_at, scheduled_for, influencer_slug, hook, asset_path, disclosure, created_by, updated_at
      ) VALUES (?, ?, ?, 'influencer', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        format = excluded.format, topic_pillar = excluded.topic_pillar, title = excluded.title, body_md = excluded.body_md,
        claim_citations_json = excluded.claim_citations_json, lint_status = excluded.lint_status,
        lint_findings_json = excluded.lint_findings_json, status = excluded.status, approved_by = excluded.approved_by,
        approved_at = excluded.approved_at, scheduled_for = excluded.scheduled_for, hook = excluded.hook,
        asset_path = excluded.asset_path, disclosure = excluded.disclosure, updated_at = excluded.updated_at`,
    )
    .run(
      pieceId,
      ws.id,
      persona.handle ?? persona.slug,
      kind,
      piece.topic,
      piece.title,
      piece.script,
      JSON.stringify(lint.citations),
      lint.status,
      JSON.stringify(lint.findings),
      status,
      isApproved ? (existing?.approved_by ?? null) : null,
      isApproved ? (existing?.approved_at ?? null) : null,
      due ? Date.parse(`${due}T00:00:00Z`) : (existing?.scheduled_for ?? null),
      persona.slug,
      piece.hook,
      piece.asset_path,
      piece.disclosure,
      existing?.created_by ?? ctx.actorId,
      nowMs,
    );
  const saved = findPiece(ctx, ws, { id: pieceId });
  return okResponse(TOOL, op, {
    piece: saved ? showPiece(saved) : null,
    lint,
    ...(before === "approved" && status !== "approved" ? { note: "The piece changed after the yes, so it is edited again and needs a new yes from a person" } : {}),
  });
}

// spec/engine/index.md, "Story: Run digital influencers / Only a named person approves a piece, and only an approved piece is recorded as posted"
function approvePiece(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  const row = findPiece(ctx, ws, args);
  if (!row) return errResponse(TOOL, op, "No such piece. Give its id, from piece.list");
  const persona = findPersona(ctx, ws, { persona: row.influencer_slug });
  if ("error" in persona) return errResponse(TOOL, op, persona.error);
  const piece = showPiece(row);
  const approvedBy = readNonEmptyString(args, "approved_by");
  const check = checkText(persona, piece);
  const claimsClean = lintCopyAgainstClaims([piece.title, piece.hook, piece.script].join("\n"), getWorkspaceClaims(ctx.db, ws.id), parseWorkspaceModules(ws.modules_json).enabled.claims).status !== "blocked";
  const isVideo = piece.kind === "video";
  if (!canApprovePiece(piece.status, Boolean(approvedBy), check.allowed, claimsClean, isVideo, Boolean(piece.asset_path))) {
    const why = !approvedBy
      ? "Approving needs approved_by, the name of the person who watched or read the piece and said yes. Ask them; never approve for them"
      : piece.status !== "edited"
        ? `Only an edited piece is approved, and this one is ${piece.status}`
        : (check.why ?? (claimsClean ? "A video is approved only with asset_path, the file the person watched" : "A claim in the text is blocked by the Claims Register"));
    return errResponse(TOOL, op, `"${piece.title}" stays ${piece.status}. ${why}`);
  }
  const nowMs = Date.now();
  ctx.db.prepare("UPDATE content_items SET status = 'approved', approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?").run(approvedBy ?? null, nowMs, nowMs, row.id);
  return okResponse(TOOL, op, {
    piece: { ...piece, status: "approved", approved_by: approvedBy, approved_at: nowMs },
    note: "Nothing went out yet. Queue it in Postiz with post.queue (platform, at), or a person posts it and you record where with post.record (platform, url)",
  });
}

function recordPost(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  const row = findPiece(ctx, ws, args);
  if (!row) return errResponse(TOOL, op, "No such piece. Give its id, from piece.list");
  const persona = findPersona(ctx, ws, { persona: row.influencer_slug });
  if ("error" in persona) return errResponse(TOOL, op, persona.error);
  const piece = showPiece(row);
  const platform = readNonEmptyString(args, "platform")?.toLowerCase() ?? "";
  const channel = listChannels(ctx, ws, persona.slug).find((known) => known.platform === platform);
  const url = readNonEmptyString(args, "url");
  const postedOn = readNonEmptyString(args, "posted_on") ?? toDay(Date.now());
  if (url && !URL.canParse(url)) return errResponse(TOOL, op, `url must be the full address of the post, not "${url}"`);
  if (!DAY.test(postedOn)) return errResponse(TOOL, op, `posted_on is a day such as 2027-01-15, not "${postedOn}"`);
  const check = checkText(persona, piece);
  if (!canRecordPost(piece.status, check.allowed, channel !== undefined && channel.status !== "planned", Boolean(url))) {
    const why = isWorkStatus(piece.status)
      ? `It is ${piece.status}, and only a piece that a named person approved is posted (piece.approve)`
      : (check.why ?? (url ? `"${persona.name}" has no claimed channel on "${platform}". A person claims the account first (channel.upsert with owner)` : "Say where the post is: url"));
    return errResponse(TOOL, op, `"${piece.title}" was not recorded as posted. ${why}`);
  }
  const nowMs = Date.now();
  const posts = { ...piece.posts, [platform]: { url, posted_on: postedOn } };
  ctx.db
    .prepare("UPDATE content_items SET status = 'posted', posts_json = ?, published_at = COALESCE(published_at, ?), external_post_url = COALESCE(external_post_url, ?), updated_at = ? WHERE id = ?")
    .run(JSON.stringify(posts), nowMs, url ?? null, nowMs, row.id);
  return okResponse(TOOL, op, { piece: { ...piece, status: "posted", posts } });
}

// spec/engine/index.md, "Story: Run digital influencers / What was measured is recorded by day, and an unknown number stays out"
export function recordMetrics(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  const row = readNonEmptyString(args, "id") ? findPiece(ctx, ws, args) : undefined;
  if (readNonEmptyString(args, "id") && !row) return errResponse(TOOL, op, "No such piece. Give its id from piece.list, or leave id out for the numbers of the channel");
  const persona = findPersona(ctx, ws, row ? { persona: row.influencer_slug } : args);
  if ("error" in persona) return errResponse(TOOL, op, persona.error);
  const platform = readNonEmptyString(args, "platform")?.toLowerCase() ?? "";
  if (!listChannels(ctx, ws, persona.slug).some((channel) => channel.platform === platform)) {
    return errResponse(TOOL, op, `"${persona.name}" has no channel on "${platform}". Say which one with platform, or save it first with channel.upsert`);
  }
  const day = readNonEmptyString(args, "day") ?? toDay(Date.now());
  if (!DAY.test(day)) return errResponse(TOOL, op, `day is the day the numbers were read, such as 2027-01-15, not "${day}"`);
  const metrics = readObject(args, "metrics");
  const wrong = Object.entries(metrics).filter(([name, value]) => !(typeof value === "number" && Number.isInteger(value) && canRecordMetric(name, value)));
  if (wrong.length > 0 || Object.keys(metrics).length === 0) {
    const named = wrong.map(([name]) => name).join(", ");
    return errResponse(TOOL, op, `metrics takes whole numbers from 0 for ${METRICS}${named ? `, so not ${named}` : ""}. Leave out what nobody read; it is never counted as 0. Nothing was saved`);
  }
  const nowMs = Date.now();
  const pieceId = row?.id ?? "";
  const before = queryOne<InfluencerMetricRow>(
    ctx.db,
    "SELECT * FROM influencer_metrics WHERE workspace_id = ? AND influencer_slug = ? AND platform = ? AND piece_id = ? AND day = ?",
    ws.id,
    persona.slug,
    platform,
    pieceId,
    day,
  );
  ctx.db
    .prepare(
      `INSERT INTO influencer_metrics (id, workspace_id, influencer_slug, platform, piece_id, day, metrics_json, source_url, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id, influencer_slug, platform, piece_id, day)
       DO UPDATE SET metrics_json = excluded.metrics_json, source_url = excluded.source_url, updated_at = excluded.updated_at`,
    )
    .run(
      before?.id ?? createUlid(nowMs),
      ws.id,
      persona.slug,
      platform,
      pieceId,
      day,
      JSON.stringify({ ...parseJsonObject(before?.metrics_json), ...metrics }),
      readNonEmptyString(args, "source_url") ?? before?.source_url ?? null,
      nowMs,
    );
  return okResponse(TOOL, op, { persona: persona.slug, platform, day, scope: row ? "piece" : "channel", metrics: { ...parseJsonObject(before?.metrics_json), ...metrics } });
}

function readCounts(raw: string | undefined): Record<string, number> {
  return Object.fromEntries(Object.entries(parseJsonObject(raw)).flatMap(([name, value]) => (typeof value === "number" && isInfluencerMetric(name) ? [[name, value]] : [])));
}

function latestMetrics(rows: readonly InfluencerMetricRow[]) {
  const [latest, previous] = rows;
  if (!latest) return null;
  const now = readCounts(latest.metrics_json);
  const earlier = readCounts(previous?.metrics_json);
  const change = Object.fromEntries(Object.entries(now).flatMap(([name, value]) => (earlier[name] === undefined ? [] : [[name, value - earlier[name]]])));
  return { day: latest.day, metrics: now, since: previous?.day ?? null, change };
}

function describePersona(ctx: EngineContext, ws: WorkspaceRow, persona: Persona) {
  const measured = queryAll<InfluencerMetricRow>(
    ctx.db,
    "SELECT * FROM influencer_metrics WHERE workspace_id = ? AND influencer_slug = ? ORDER BY day DESC",
    ws.id,
    persona.slug,
  );
  const of = (platform: string, pieceId: string) => latestMetrics(measured.filter((row) => row.platform === platform && row.piece_id === pieceId));
  const channels = listChannels(ctx, ws, persona.slug).map((channel) => ({ ...channel, latest: of(channel.platform, "") }));
  const pieces = listPieces(ctx, ws, persona.slug).map((row) => {
    const piece = showPiece(row);
    const latest = Object.fromEntries(channels.map(({ platform }) => [platform, of(platform, piece.id)] as const).filter(([, numbers]) => numbers !== null));
    return { ...piece, latest };
  });
  const open = pieces.filter((piece) => piece.status !== "posted");
  return {
    persona,
    channels,
    pieces: {
      byStatus: Object.fromEntries(PIECE_STATUSES.map((status) => [status, pieces.filter((piece) => piece.status === status)])),
      awaitingYes: pieces.filter((piece) => piece.status === "edited").length,
      toPost: pieces.filter((piece) => piece.status === "approved" && listQueued(piece.posts).length === 0).length,
      queued: pieces.filter((piece) => listQueued(piece.posts).length > 0).length,
      dueNext: open.slice(0, DUE_SHOWN).map(({ id, title, kind, status, due_on }) => ({ id, title, kind, status, due_on })),
      total: pieces.length,
    },
    measured: measured.length > 0,
  };
}

type Described = ReturnType<typeof describePersona>;

function chooseNextAction(personas: readonly Described[]): string {
  const sum = (count: (persona: Described) => number) => personas.reduce((total, persona) => total + count(persona), 0);
  const awaitingYes = sum((persona) => persona.pieces.awaitingYes);
  const toPost = sum((persona) => persona.pieces.toPost);
  const planned = personas.flatMap(({ persona, channels }) => channels.filter((channel) => channel.status === "planned").map((channel) => `${persona.slug} on ${channel.platform}`));
  const plays: readonly [boolean, string][] = [
    [personas.length === 0, "Create the persona with gtm_influencer persona.upsert (name, handle, ai_disclosure, never_mention)"],
    [awaitingYes > 0, `A person has to watch or read the pieces that wait for a yes, then gtm_influencer piece.approve with approved_by: ${awaitingYes}`],
    [toPost > 0, `Queue the approved pieces in Postiz with gtm_influencer post.queue, or a person posts them and you record each with post.record: ${toPost}`],
    [sum((persona) => persona.pieces.queued) > 0, "Ask Postiz what went out with gtm_influencer post.sync"],
    [personas.some(({ channels }) => channels.length === 0), "Plan the channels with gtm_influencer channel.upsert (platform, handle)"],
    [planned.length > 0, `A person claims the accounts that are still planned: ${planned.join(", ")}. ${OWN_PROFILE}`],
    [personas.some(({ pieces }) => pieces.total === 0), "Write the first piece with gtm_influencer piece.upsert (kind, title, hook, script)"],
    [personas.some(({ measured }) => !measured), "Record what the channels measured with gtm_influencer metrics.record"],
  ];
  return plays.find(([applies]) => applies)?.[1] ?? "Plan the next pieces and give each a due_on, or record the numbers again";
}

function describeAll(ctx: EngineContext, ws: WorkspaceRow, args: JsonObject): { personas: Described[]; nextAction: string } | Failure {
  const one = readNonEmptyString(args, "persona") ? findPersona(ctx, ws, args) : undefined;
  if (one && "error" in one) return one;
  const personas = (one ? [one] : listPersonas(ctx, ws)).map((persona) => describePersona(ctx, ws, persona));
  return { personas, nextAction: chooseNextAction(personas) };
}

export function summarizeInfluencers(ctx: EngineContext, ws: WorkspaceRow): { piecesAwaitingYes: number; piecesToPost: number; nextAction: string } {
  const personas = listPersonas(ctx, ws).map((persona) => describePersona(ctx, ws, persona));
  return {
    piecesAwaitingYes: personas.reduce((total, { pieces }) => total + pieces.awaitingYes, 0),
    piecesToPost: personas.reduce((total, { pieces }) => total + pieces.toPost, 0),
    nextAction: chooseNextAction(personas),
  };
}

const DASHBOARD_STYLE = `${PAGE_STYLE}
main { display: block; }
article { margin-bottom: 2.5rem; }
article > header h2 { margin: 0; font-size: 1.3rem; }
article > header h2 small { color: var(--soft); font-weight: 400; }
section { margin-top: 1rem; }
table { width: 100%; border-collapse: collapse; background: var(--card); border-radius: 0.6rem; overflow: hidden; }
th, td { text-align: left; padding: 0.45rem 0.6rem; border-bottom: 1px solid var(--line); font-size: 0.9rem; overflow-wrap: anywhere; }
th { color: var(--soft); font-weight: 500; }
.status { display: inline-block; padding: 0 0.45rem; border-radius: 1rem; border: 1px solid var(--line); font-size: 0.75rem; }
.status[data-status="live"], .status[data-status="posted"], .status[data-status="approved"] { color: var(--accent); border-color: currentColor; }
.status[data-status="planned"], .status[data-status="edited"] { color: var(--sign); border-color: currentColor; }
.pipeline { display: grid; grid-template-columns: repeat(6, minmax(11rem, 1fr)); gap: 0.75rem; align-items: start; overflow-x: auto; }
.pipeline > div h4 { margin: 0 0 0.5rem; font-size: 0.75rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--soft); }
.change { color: var(--accent); }
`;

function showCounts(latest: ReturnType<typeof latestMetrics>): string {
  if (!latest) return '<span class="empty">not measured</span>';
  const parts = Object.entries(latest.metrics).map(([name, value]) => {
    const delta = latest.change[name];
    const moved = delta === undefined || delta === 0 ? "" : ` <span class="change">${delta > 0 ? "+" : "−"}${Math.abs(delta)}</span>`;
    return `${escapeHtml(name.replace("_", " "))} <b>${value}</b>${moved}`;
  });
  return `${parts.join(" · ")} <span class="meta">(${escapeHtml(latest.day)})</span>`;
}

function pieceHtml(piece: Piece & { latest: Record<string, ReturnType<typeof latestMetrics>> }): string {
  const posts = Object.entries(piece.posts).flatMap(([platform, post]) => {
    const url = isJsonObject(post) ? readString(post, "url") : undefined;
    return url ? [`<a href="${escapeHtml(url)}">${escapeHtml(platform)}</a>`] : [];
  });
  const waiting = Object.entries(piece.posts).flatMap(([platform, post]) => {
    const reported = isJsonObject(post) ? readString(post, "reported") : undefined;
    const when = isJsonObject(post) ? (readString(post, "queued_for") ?? "") : "";
    return reported === "queued" || reported === "failed" ? [`${escapeHtml(platform)} ${reported}${reported === "queued" && when ? ` for ${escapeHtml(when)}` : ""}`] : [];
  });
  const measured = Object.entries(piece.latest).map(([platform, latest]) => `<p class="meta">${escapeHtml(platform)}: ${showCounts(latest)}</p>`);
  return `<li class="card" data-piece="${escapeHtml(piece.id)}">
  <p class="tags"><span>${escapeHtml(piece.kind)}</span>${piece.due_on ? `<span>due ${escapeHtml(piece.due_on)}</span>` : ""}</p>
  <h3>${escapeHtml(piece.title)}</h3>
  ${piece.hook ? `<p class="detail">${escapeHtml(piece.hook)}</p>` : ""}
  ${piece.approved_by ? `<p class="signed"><b>Approved by</b> ${escapeHtml(piece.approved_by)}</p>` : ""}
  ${piece.disclosure ? `<p class="result">${escapeHtml(piece.disclosure)}</p>` : ""}
  ${posts.length > 0 ? `<p class="meta">Posted on ${posts.join(", ")}</p>` : ""}
  ${waiting.length > 0 ? `<p class="meta" data-queue>In Postiz: ${waiting.join(", ")}</p>` : ""}
  ${measured.join("\n  ")}
</li>`;
}

function personaHtml({ persona, channels, pieces }: Described): string {
  const channelRows = channels.map(
    (channel) => `<tr data-channel="${escapeHtml(channel.platform)}">
  <td>${escapeHtml(channel.platform)}</td>
  <td>${channel.url ? `<a href="${escapeHtml(channel.url)}">${escapeHtml(channel.handle ?? channel.url)}</a>` : escapeHtml(channel.handle ?? "")}</td>
  <td><span class="status" data-status="${channel.status}">${channel.status}</span></td>
  <td>${escapeHtml(channel.owner ?? "nobody yet")}</td>
  <td>${channel.postiz_id ? escapeHtml(channel.postiz_name ?? "linked") : "not linked"}</td>
  <td>${showCounts(channel.latest)}</td>
</tr>`,
  );
  const due = pieces.dueNext.map(
    (piece) => `<li><span class="status" data-status="${escapeHtml(piece.status)}">${escapeHtml(piece.status)}</span> ${escapeHtml(piece.title)} <span class="meta">${piece.due_on ? `due ${escapeHtml(piece.due_on)}` : "no due day"}</span></li>`,
  );
  const columns = PIECE_STATUSES.map((status) => {
    const mine = pieces.byStatus[status] ?? [];
    return `<div data-status="${status}">
<h4>${status} · ${mine.length}</h4>
${mine.length > 0 ? `<ul>\n${mine.map(pieceHtml).join("\n")}\n</ul>` : '<p class="empty">Nothing here</p>'}
</div>`;
  });
  return `<article data-persona="${escapeHtml(persona.slug)}">
<header>
<h2>${escapeHtml(persona.name)} <small>${escapeHtml(persona.handle ?? "")}</small></h2>
<p class="tags"><span class="sign">AI-generated</span><span>${persona.phase}</span>${persona.niche ? `<span>${escapeHtml(persona.niche)}</span>` : ""}</p>
<p class="detail">${escapeHtml(persona.ai_disclosure)}</p>
</header>
<section aria-label="Channels">
<h2>Channels</h2>
${channelRows.length > 0 ? `<table>\n<tr><th>Platform</th><th>Handle</th><th>Status</th><th>Login owned by</th><th>Postiz</th><th>Latest</th></tr>\n${channelRows.join("\n")}\n</table>` : '<p class="empty">No channel yet</p>'}
</section>
<section aria-label="Due next">
<h2>Due next</h2>
${due.length > 0 ? `<ul>\n${due.join("\n")}\n</ul>` : '<p class="empty">Nothing is open</p>'}
</section>
<section aria-label="Pieces">
<h2>Pieces · ${pieces.total}</h2>
<div class="pipeline">
${columns.join("\n")}
</div>
</section>
</article>`;
}

function renderDashboard(ws: Pick<WorkspaceRow, "name" | "slug">, personas: readonly Described[], nextAction: string, writtenAt: Date): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(ws.name)} · influencers</title>
<style>${DASHBOARD_STYLE}</style>
</head>
<body>
<header>
<h1>${escapeHtml(ws.name)} · influencers</h1>
<p>Digital influencers of <code>${escapeHtml(ws.slug)}</code>, as they were on ${escapeHtml(writtenAt.toISOString().slice(0, 16).replace("T", " "))} UTC. Next: ${escapeHtml(nextAction)}</p>
</header>
<main data-story='${STORY}'>
${personas.length > 0 ? personas.map(personaHtml).join("\n") : '<p class="empty">No persona yet</p>'}
</main>
<footer>This page is a copy. Every persona here is AI-generated and says so. Nothing goes out without a named person's yes: an approved piece is queued in the project's Postiz or posted by a person. <code>gtm influencer dashboard</code> writes the page again.</footer>
</body>
</html>
`;
}

function writeDashboard(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  const all = describeAll(ctx, ws, args);
  if ("error" in all) return errResponse(TOOL, op, all.error);
  const home = ctx.db.location();
  const path = resolve(readNonEmptyString(args, "out") ?? join(home ? dirname(home) : tmpdir(), "influencers", `${ws.slug}.html`));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, renderDashboard(ws, all.personas, all.nextAction, new Date()));
  return okResponse(TOOL, op, { path, url: pathToFileURL(path).href, ...all });
}

export async function runInfluencerTool(ctx: EngineContext, args: JsonObject): Promise<ToolResponse> {
  const op = readNonEmptyString(args, "op") ?? "report";
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) return errResponse(TOOL, op, "Workspace not found");
  const disabled = disabledModule(ws, ["influencers"]);
  if (disabled) return errResponse(TOOL, op, disabled);

  if (op === "persona.upsert") return savePersona(ctx, ws, op, args);
  if (op === "persona.list") return okResponse(TOOL, op, { personas: listPersonas(ctx, ws) });
  if (op === "channel.upsert") return saveChannel(ctx, ws, op, args);
  if (op === "piece.upsert") return savePiece(ctx, ws, op, args);
  if (op === "piece.approve") return approvePiece(ctx, ws, op, args);
  if (op === "post.record") return recordPost(ctx, ws, op, args);
  if (op === "metrics.record") return recordMetrics(ctx, ws, op, args);
  if (op === "dashboard") return writeDashboard(ctx, ws, op, args);
  if (POSTIZ_OPS.has(op)) return runPostizOp(ctx, ws, op, args);
  if (op === "channel.list" || op === "piece.list" || op === "report") {
    const all = describeAll(ctx, ws, args);
    if ("error" in all) return errResponse(TOOL, op, all.error);
    if (op === "report") return okResponse(TOOL, op, all);
    if (op === "channel.list") return okResponse(TOOL, op, { channels: all.personas.flatMap(({ channels }) => channels) });
    const filters = (["status", "kind"] as const).flatMap((name) => (readNonEmptyString(args, name) ? [[name, readNonEmptyString(args, name)] as const] : []));
    const pieces = all.personas.flatMap(({ pieces: { byStatus } }) => Object.values(byStatus).flat());
    return okResponse(TOOL, op, { pieces: pieces.filter((piece) => filters.every(([name, value]) => piece[name] === value)) });
  }
  return errResponse(TOOL, op, `Unsupported gtm_influencer op "${op}"`);
}
