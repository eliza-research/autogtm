// spec/engine/index.md, "Story: Grow organic search"
import {
  descriptionFits,
  difficultyKnown,
  isIndexState,
  isPageKind,
  isPageStatus,
  isSearchIntent,
  keywordScore,
  nextIndexStep,
  pageStatusAfterSave,
  searchBasicsInOrder,
  titleFits,
} from "../../gen/engine.ts";
import { isJsonObject, normalizeDomain, parseJsonObject, readBoolean, readNonEmptyString, readNumber, readObject, readString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { lintCopyAgainstClaims } from "../core/safety.ts";
import type { CompetitorRow, ContentItemRow, KeywordRow, SegmentRow, SiteMetricRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { parseWorkspaceModules, queryAll, queryOne } from "../db/database.ts";
import type { EngineContext } from "./context.ts";
import { disabledModule, errResponse, getWorkspaceClaims, okResponse, resolveWorkspace } from "./context.ts";

const TOOL = "gtm_seo";
const SITE_FIELDS = ["site_url", "search_console_property", "analytics_property", "repo_path", "content_dir", "sitemap_url"] as const;
const KEYWORD_STATUSES: readonly string[] = ["candidate", "targeted", "ranking", "dropped"] satisfies KeywordRow["status"][];
const COMPETITOR_KINDS: readonly string[] = ["direct", "indirect", "search"] satisfies CompetitorRow["kind"][];
const PAGE_STATUSES = "idea, draft, pending_approval, scheduled, published, archived";
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const LISTED = 200;
const OPPORTUNITIES = 10;

type Page = ContentItemRow & { format: string };

function readSite(ws: WorkspaceRow): JsonObject {
  return readObject(parseJsonObject(ws.brief_json), "site");
}

function findSegment(ctx: EngineContext, ws: WorkspaceRow, ref: string): SegmentRow | undefined {
  return queryOne<SegmentRow>(ctx.db, "SELECT * FROM segments WHERE workspace_id = ? AND (id = ? OR slug = ?) AND deleted_at IS NULL", ws.id, ref, ref);
}

function scoreKeyword(row: KeywordRow): number | null {
  return row.volume === null || row.difficulty === null ? null : keywordScore(row.intent, row.volume, row.difficulty);
}

function listKeywords(ctx: EngineContext, ws: WorkspaceRow, where = "", ...params: string[]): (KeywordRow & { score: number | null })[] {
  return queryAll<KeywordRow>(ctx.db, `SELECT * FROM keywords WHERE workspace_id = ? AND deleted_at IS NULL ${where} ORDER BY keyword`, ws.id, ...params)
    .map((row) => ({ ...row, score: scoreKeyword(row) }))
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
}

function saveSite(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  const given = Object.fromEntries(SITE_FIELDS.flatMap((name) => (readNonEmptyString(args, name) ? [[name, readNonEmptyString(args, name)]] : [])));
  const siteUrl = readString(given, "site_url");
  if (siteUrl && !URL.canParse(siteUrl)) return errResponse(TOOL, op, `site_url must be a full address such as https://example.com, not "${siteUrl}"`);
  if (Object.keys(given).length === 0) return errResponse(TOOL, op, `site.set takes ${SITE_FIELDS.join(", ")}`);
  const site = { ...readSite(ws), ...given };
  ctx.db
    .prepare("UPDATE workspaces SET brief_json = ?, updated_at = ? WHERE id = ?")
    .run(JSON.stringify({ ...parseJsonObject(ws.brief_json), site }), Date.now(), ws.id);
  return okResponse(TOOL, op, { site });
}

function saveKeyword(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  const keyword = readNonEmptyString(args, "keyword")?.toLowerCase().replaceAll(/\s+/g, " ");
  if (!keyword) return errResponse(TOOL, op, "keyword.upsert requires keyword");
  const existing = queryOne<KeywordRow>(ctx.db, "SELECT * FROM keywords WHERE workspace_id = ? AND keyword = ?", ws.id, keyword);
  const intent = readNonEmptyString(args, "intent") ?? existing?.intent ?? "informational";
  if (!isSearchIntent(intent)) return errResponse(TOOL, op, `Unknown intent "${intent}"; expected informational, commercial, transactional or navigational`);
  const status = readNonEmptyString(args, "status") ?? existing?.status ?? "candidate";
  if (!KEYWORD_STATUSES.includes(status)) return errResponse(TOOL, op, `Unknown keyword status "${status}"; expected ${KEYWORD_STATUSES.join(", ")}`);
  const volume = readNumber(args, "volume");
  const difficulty = readNumber(args, "difficulty");
  if (volume !== undefined && volume < 0) return errResponse(TOOL, op, "volume is searches a month and cannot be negative. Leave it out when nobody looked it up");
  if (difficulty !== undefined && !difficultyKnown(difficulty)) return errResponse(TOOL, op, "difficulty is from 0 to 100. Leave it out when nobody looked it up");
  const segmentRef = readNonEmptyString(args, "segment_id");
  const segment = segmentRef ? findSegment(ctx, ws, segmentRef) : undefined;
  if (segmentRef && !segment) return errResponse(TOOL, op, `Segment "${segmentRef}" not found`);
  const position = readNumber(args, "position");
  const measured = [volume, difficulty, position, readNumber(args, "cpc_cents")].some((value) => value !== undefined);
  const nowMs = Date.now();
  const id = existing?.id ?? createUlid(nowMs);
  ctx.db
    .prepare(
      `INSERT INTO keywords (
        id, workspace_id, segment_id, keyword, intent, cluster, volume, difficulty, cpc_cents, rank_position, ranking_url,
        serp_json, status, content_id, provider, source_url, checked_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        segment_id = excluded.segment_id, intent = excluded.intent, cluster = excluded.cluster, volume = excluded.volume,
        difficulty = excluded.difficulty, cpc_cents = excluded.cpc_cents, rank_position = excluded.rank_position,
        ranking_url = excluded.ranking_url, serp_json = excluded.serp_json, status = excluded.status, content_id = excluded.content_id,
        provider = excluded.provider, source_url = excluded.source_url, checked_at = excluded.checked_at,
        updated_at = excluded.updated_at, deleted_at = NULL`,
    )
    .run(
      id,
      ws.id,
      segment?.id ?? existing?.segment_id ?? null,
      keyword,
      intent,
      readNonEmptyString(args, "cluster") ?? existing?.cluster ?? null,
      volume === undefined ? (existing?.volume ?? null) : Math.trunc(volume),
      difficulty === undefined ? (existing?.difficulty ?? null) : Math.trunc(difficulty),
      readNumber(args, "cpc_cents") ?? existing?.cpc_cents ?? null,
      position === undefined ? (existing?.rank_position ?? null) : Math.trunc(position),
      readNonEmptyString(args, "ranking_url") ?? existing?.ranking_url ?? null,
      isJsonObject(args["serp"]) || typeof args["serp"] === "string" ? JSON.stringify(readObject(args, "serp")) : (existing?.serp_json ?? "{}"),
      status,
      readNonEmptyString(args, "content_id") ?? existing?.content_id ?? null,
      readNonEmptyString(args, "provider") ?? existing?.provider ?? null,
      readNonEmptyString(args, "source_url") ?? existing?.source_url ?? null,
      measured ? nowMs : (existing?.checked_at ?? null),
      nowMs,
    );
  const saved = listKeywords(ctx, ws, "AND id = ?", id)[0];
  return okResponse(TOOL, op, {
    keyword: saved,
    ...(saved?.score === null ? { note: "No score yet: volume or difficulty is unknown. Look them up, or leave them unknown; they are never counted as 0" } : {}),
  });
}

function saveCompetitor(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  const domain = normalizeDomain(readNonEmptyString(args, "domain"));
  if (!domain) return errResponse(TOOL, op, "competitor.upsert requires domain");
  const own = [normalizeDomain(ws.domain), normalizeDomain(readString(readSite(ws), "site_url"))];
  if (own.includes(domain)) return errResponse(TOOL, op, `${domain} is this project's own website, not a competitor`);
  const existing = queryOne<CompetitorRow>(ctx.db, "SELECT * FROM competitors WHERE workspace_id = ? AND domain = ?", ws.id, domain);
  const kind = readNonEmptyString(args, "kind") ?? existing?.kind ?? "direct";
  if (!COMPETITOR_KINDS.includes(kind)) return errResponse(TOOL, op, `Unknown kind "${kind}"; expected ${COMPETITOR_KINDS.join(", ")}`);
  const measured = readObject(args, "metrics");
  const nowMs = Date.now();
  const id = existing?.id ?? createUlid(nowMs);
  ctx.db
    .prepare(
      `INSERT INTO competitors (
        id, workspace_id, domain, name, kind, positioning, strengths, weaknesses, metrics_json, provider, source_url, checked_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name, kind = excluded.kind, positioning = excluded.positioning, strengths = excluded.strengths,
        weaknesses = excluded.weaknesses, metrics_json = excluded.metrics_json, provider = excluded.provider,
        source_url = excluded.source_url, checked_at = excluded.checked_at, updated_at = excluded.updated_at, deleted_at = NULL`,
    )
    .run(
      id,
      ws.id,
      domain,
      readNonEmptyString(args, "name") ?? existing?.name ?? null,
      kind,
      readNonEmptyString(args, "positioning") ?? existing?.positioning ?? null,
      readNonEmptyString(args, "strengths") ?? existing?.strengths ?? null,
      readNonEmptyString(args, "weaknesses") ?? existing?.weaknesses ?? null,
      JSON.stringify({ ...parseJsonObject(existing?.metrics_json), ...measured }),
      readNonEmptyString(args, "provider") ?? existing?.provider ?? null,
      readNonEmptyString(args, "source_url") ?? existing?.source_url ?? null,
      Object.keys(measured).length > 0 ? nowMs : (existing?.checked_at ?? null),
      nowMs,
    );
  return okResponse(TOOL, op, { competitor: queryOne<CompetitorRow>(ctx.db, "SELECT * FROM competitors WHERE id = ?", id) });
}

function describeBasics(page: { title: string; description: string; keyword: string; path: string; body: string }): { inOrder: boolean; findings: string[] } {
  const topHeadings = [...page.body.replaceAll(/^```[\s\S]*?^```/gm, "").matchAll(/^# /gm)].length;
  const keywordInTitle = page.keyword !== "" && page.title.toLowerCase().includes(page.keyword.toLowerCase());
  const findings = [
    ...(titleFits(page.title.length) ? [] : [`The title has ${page.title.length} characters; a search result shows 15 to 60`]),
    ...(descriptionFits(page.description.length) ? [] : [`The description has ${page.description.length} characters; a search result shows 50 to 160`]),
    ...(page.keyword === "" ? ["No target keyword"] : keywordInTitle ? [] : [`The title does not contain the target keyword "${page.keyword}"`]),
    ...(page.path === "" ? ["No path on the website (page_path)"] : []),
    ...(topHeadings > 1 ? [`The text has ${topHeadings} top headings (# ); the title is the first, so keep at most one`] : []),
  ];
  const inOrder = searchBasicsInOrder(page.title.length, page.description.length, page.keyword !== "", keywordInTitle, page.path !== "", topHeadings);
  return { inOrder, findings };
}

function readIndex(page: Pick<ContentItemRow, "metrics_json">): JsonObject {
  return readObject(parseJsonObject(page.metrics_json), "index");
}

function describeIndexStep(page: Pick<ContentItemRow, "status" | "metrics_json">): string {
  const index = readIndex(page);
  return nextIndexStep(page.status === "published", readBoolean(index, "in_sitemap") ?? false, readString(index, "state") ?? "unknown");
}

function findPage(ctx: EngineContext, ws: WorkspaceRow, args: JsonObject): Page | undefined {
  const id = readNonEmptyString(args, "id");
  const url = readNonEmptyString(args, "url");
  const path = readNonEmptyString(args, "page_path");
  const [column, value] = id ? ["id", id] : url ? ["external_post_url", url] : ["page_path", path ? toPath(path) : ""];
  return value
    ? queryOne<Page>(ctx.db, `SELECT * FROM content_items WHERE workspace_id = ? AND platform = 'website' AND deleted_at IS NULL AND ${column} = ?`, ws.id, value)
    : undefined;
}

function toPath(raw: string): string {
  const path = URL.canParse(raw) ? new URL(raw).pathname : raw;
  return `/${path.replaceAll(/^\/+|\/+$/g, "")}`;
}

function showPage(page: Page): Record<string, unknown> {
  return { ...page, kind: page.format, url: page.external_post_url, nextIndexStep: describeIndexStep(page) };
}

function savePage(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  const existing = findPage(ctx, ws, args);
  if (readNonEmptyString(args, "id") && !existing) return errResponse(TOOL, op, `Page "${readNonEmptyString(args, "id") ?? ""}" not found`);
  const kind = readNonEmptyString(args, "kind") ?? existing?.format ?? "blog_post";
  if (!isPageKind(kind)) return errResponse(TOOL, op, `Unknown kind "${kind}"; expected blog_post, landing_page, comparison or docs`);
  const asked = readNonEmptyString(args, "status") ?? existing?.status ?? "draft";
  if (!isPageStatus(asked)) {
    return errResponse(TOOL, op, `A page cannot be set to "${asked}", only to ${PAGE_STATUSES}. AutoGTM approves nothing: a person puts the page on the website, then record it as published`);
  }
  const title = readNonEmptyString(args, "title") ?? existing?.title ?? "";
  const body = readString(args, "body_md") ?? readString(args, "body") ?? existing?.body_md ?? "";
  const url = readNonEmptyString(args, "url") ?? existing?.external_post_url ?? null;
  if (!title) return errResponse(TOOL, op, "page.upsert requires title");
  if (!body.trim() && asked !== "idea" && asked !== "published") return errResponse(TOOL, op, "page.upsert requires body_md, unless the page is an idea or already published");
  if (asked === "published" && !url) return errResponse(TOOL, op, "Say where the page is: url. AutoGTM publishes nothing, so a person put it there");
  const givenPath = readNonEmptyString(args, "page_path");
  const path = givenPath ? toPath(givenPath) : (existing?.page_path ?? (url ? toPath(url) : ""));
  const keyword = (readNonEmptyString(args, "target_keyword") ?? existing?.target_keyword ?? "").toLowerCase();
  const ownMetaTitle = readNonEmptyString(args, "meta_title") ?? existing?.meta_title ?? null;
  const metaTitle = ownMetaTitle ?? title;
  const description = readNonEmptyString(args, "meta_description") ?? existing?.meta_description ?? "";

  const claimsOn = parseWorkspaceModules(ws.modules_json).enabled.claims;
  const lint = lintCopyAgainstClaims(`${title}\n${metaTitle}\n${description}\n${body}`, getWorkspaceClaims(ctx.db, ws.id), claimsOn);
  const basics = describeBasics({ title: metaTitle, description, keyword, path, body });
  const status = pageStatusAfterSave(asked, lint.status !== "blocked", basics.inOrder);
  const segmentRef = readNonEmptyString(args, "segment_id");
  const segment = segmentRef ? findSegment(ctx, ws, segmentRef) : undefined;
  if (segmentRef && !segment) return errResponse(TOOL, op, `Segment "${segmentRef}" not found`);

  const nowMs = Date.now();
  const id = existing?.id ?? createUlid(nowMs);
  ctx.db
    .prepare(
      `INSERT INTO content_items (
        id, workspace_id, pipeline_slug, segment_id, account_handle, platform, format, title, body_md, claim_citations_json,
        lint_status, lint_findings_json, status, published_at, external_post_url, page_path, target_keyword, meta_title,
        meta_description, created_by, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'website', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        pipeline_slug = excluded.pipeline_slug, segment_id = excluded.segment_id, format = excluded.format, title = excluded.title,
        body_md = excluded.body_md, claim_citations_json = excluded.claim_citations_json, lint_status = excluded.lint_status,
        lint_findings_json = excluded.lint_findings_json, status = excluded.status, published_at = excluded.published_at,
        external_post_url = excluded.external_post_url, page_path = excluded.page_path, target_keyword = excluded.target_keyword,
        meta_title = excluded.meta_title, meta_description = excluded.meta_description, updated_at = excluded.updated_at`,
    )
    .run(
      id,
      ws.id,
      readNonEmptyString(args, "pipeline_slug") ?? existing?.pipeline_slug ?? "default",
      segment?.id ?? existing?.segment_id ?? null,
      existing?.account_handle ?? normalizeDomain(readString(readSite(ws), "site_url")) ?? normalizeDomain(ws.domain) ?? ws.slug,
      kind,
      title,
      body,
      JSON.stringify(lint.citations),
      lint.status,
      JSON.stringify(lint.findings),
      status,
      status === "published" ? (existing?.published_at ?? nowMs) : null,
      url,
      path || null,
      keyword || null,
      ownMetaTitle,
      description || null,
      ctx.actorId,
      nowMs,
    );
  if (keyword) {
    ctx.db
      .prepare(
        `UPDATE keywords SET content_id = ?, status = CASE WHEN status = 'candidate' THEN 'targeted' ELSE status END, updated_at = ?
         WHERE workspace_id = ? AND keyword = ? AND deleted_at IS NULL AND (content_id IS NOT ? OR status = 'candidate')`,
      )
      .run(id, nowMs, ws.id, keyword, id);
  }
  const page = queryOne<Page>(ctx.db, "SELECT * FROM content_items WHERE id = ?", id);
  return okResponse(TOOL, op, {
    page: page ? showPage(page) : null,
    lint,
    searchBasics: basics,
    ...(status === asked ? {} : { note: `Saved as ${status}, not ${asked}: ${lint.status === "blocked" ? "a claim is blocked" : "the search basics are not in order"}` }),
  });
}

function recordIndex(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  const page = findPage(ctx, ws, args);
  if (!page) return errResponse(TOOL, op, "No such page. Record it first with page.upsert (status published and url), then say what Google knows about it");
  const before = readIndex(page);
  const indexState = readNonEmptyString(args, "index_state") ?? readString(before, "state") ?? "unknown";
  if (!isIndexState(indexState)) return errResponse(TOOL, op, `Unknown index_state "${indexState}"; expected unknown, not_indexed, indexed or excluded`);
  const nowMs = Date.now();
  const index = {
    ...before,
    state: indexState,
    in_sitemap: readBoolean(args, "in_sitemap") ?? readBoolean(before, "in_sitemap") ?? false,
    checked_at: nowMs,
    ...(readNonEmptyString(args, "provider") ? { provider: readNonEmptyString(args, "provider") } : {}),
    ...(readNonEmptyString(args, "source_url") ? { source_url: readNonEmptyString(args, "source_url") } : {}),
  };
  const metrics = JSON.stringify({ ...parseJsonObject(page.metrics_json), index });
  ctx.db.prepare("UPDATE content_items SET metrics_json = ?, updated_at = ? WHERE id = ?").run(metrics, nowMs, page.id);
  const nextStep = describeIndexStep({ status: page.status, metrics_json: metrics });
  return okResponse(TOOL, op, {
    page: showPage({ ...page, metrics_json: metrics }),
    index,
    nextStep,
    ...(nextStep === "request_indexing" ? { note: "A person asks for indexing in Search Console (URL inspection, Request indexing). AutoGTM submits nothing to Google" } : {}),
  });
}

function recordMetrics(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  const source = readNonEmptyString(args, "source");
  const start = readNonEmptyString(args, "period_start");
  const end = readNonEmptyString(args, "period_end");
  const metrics = readObject(args, "metrics");
  if (!source || !start || !end) return errResponse(TOOL, op, "metrics.record requires source (search_console, analytics, search_trends, instagram, tiktok, ...), period_start and period_end");
  if (!DAY.test(start) || !DAY.test(end) || start > end) return errResponse(TOOL, op, "period_start and period_end are days such as 2026-12-01, the start first");
  if (Object.keys(metrics).length === 0) return errResponse(TOOL, op, "metrics.record requires metrics, such as {\"clicks\": 120, \"impressions\": 4300}. Leave out what you did not measure");
  const isForPage = Boolean(readNonEmptyString(args, "id") ?? readNonEmptyString(args, "url"));
  const page = isForPage ? findPage(ctx, ws, args) : undefined;
  if (isForPage && !page) return errResponse(TOOL, op, "No such page. Record it first with page.upsert, or leave out id and url for the whole website");
  const pageUrl = page ? (page.external_post_url ?? page.page_path ?? page.id) : "";
  const nowMs = Date.now();
  ctx.db
    .prepare(
      `INSERT INTO site_metrics (id, workspace_id, content_id, page_url, source, period_start, period_end, metrics_json, provider, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id, source, page_url, period_start, period_end)
       DO UPDATE SET metrics_json = excluded.metrics_json, provider = excluded.provider, content_id = excluded.content_id, updated_at = excluded.updated_at`,
    )
    .run(createUlid(nowMs), ws.id, page?.id ?? null, pageUrl, source, start, end, JSON.stringify(metrics), readNonEmptyString(args, "provider") ?? null, nowMs);
  if (page) {
    const merged = { ...parseJsonObject(page.metrics_json), [source]: { ...metrics, period_start: start, period_end: end } };
    ctx.db.prepare("UPDATE content_items SET metrics_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(merged), nowMs, page.id);
  }
  const snapshot = queryOne<SiteMetricRow>(
    ctx.db,
    "SELECT * FROM site_metrics WHERE workspace_id = ? AND source = ? AND page_url = ? AND period_start = ? AND period_end = ?",
    ws.id,
    source,
    pageUrl,
    start,
    end,
  );
  return okResponse(TOOL, op, { snapshot, scope: page ? "page" : "site" });
}

function groupBy<Item>(items: readonly Item[], keyOf: (item: Item) => string): Map<string, Item[]> {
  const groups = new Map<string, Item[]>();
  for (const item of items) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item]);
  return groups;
}

// spec/engine/index.md, "Story: Grow organic search / Demand research is recorded once, measured by day, and is no buying signal"
function changeSince(now: JsonObject, before: JsonObject): JsonObject {
  return Object.fromEntries(
    Object.entries(now).flatMap(([name, value]): [string, unknown][] => {
      const earlier = before[name];
      if (typeof value === "number" && typeof earlier === "number") return [[name, value - earlier]];
      const inside = isJsonObject(value) && isJsonObject(earlier) ? changeSince(value, earlier) : {};
      return Object.keys(inside).length > 0 ? [[name, inside]] : [];
    }),
  );
}

function compareSnapshots(rows: readonly SiteMetricRow[]): Record<string, unknown>[] {
  const bySource = groupBy(rows, (row) => row.source);
  return [...bySource].map(([source, [latest, previous]]) => {
    const now = parseJsonObject(latest?.metrics_json);
    const before = parseJsonObject(previous?.metrics_json);
    const change = changeSince(now, before);
    return {
      source,
      period_start: latest?.period_start,
      period_end: latest?.period_end,
      metrics: now,
      ...(previous ? { previous: { period_start: previous.period_start, period_end: previous.period_end, metrics: before }, change } : {}),
    };
  });
}

export function summarizeSearch(ctx: EngineContext, ws: WorkspaceRow): { pagesAwaitingYes: number; pagesToIndex: number; nextAction: string | null } {
  const pages = queryAll<Page>(ctx.db, "SELECT * FROM content_items WHERE workspace_id = ? AND platform = 'website' AND deleted_at IS NULL", ws.id);
  const pagesAwaitingYes = pages.filter((page) => page.status === "pending_approval").length;
  const pagesToIndex = pages.filter((page) => page.status === "published" && describeIndexStep(page) !== "done").length;
  const keywords = queryOne<{ c: number }>(ctx.db, "SELECT COUNT(*) AS c FROM keywords WHERE workspace_id = ? AND deleted_at IS NULL", ws.id)?.c ?? 0;
  const measured = queryOne<{ c: number }>(ctx.db, "SELECT COUNT(*) AS c FROM site_metrics WHERE workspace_id = ? AND page_url = ''", ws.id)?.c ?? 0;
  const plays: readonly [boolean, string][] = [
    [pagesAwaitingYes > 0, `A person has to read the pages that wait for a yes and put them on the website: ${pagesAwaitingYes}`],
    [pagesToIndex > 0, `Follow the published pages until Google has them, with gtm_seo index.record: ${pagesToIndex}`],
    [!readString(readSite(ws), "site_url"), "Say which website this is with gtm_seo site.set (site_url, search_console_property, analytics_property)"],
    [keywords === 0, "Research the keywords buyers type and record them with gtm_seo keyword.upsert"],
    [measured === 0, "Record what Search Console and Analytics measured with gtm_seo metrics.record"],
  ];
  return { pagesAwaitingYes, pagesToIndex, nextAction: plays.find(([applies]) => applies)?.[1] ?? null };
}

function report(ctx: EngineContext, ws: WorkspaceRow, op: string): ToolResponse {
  const keywords = listKeywords(ctx, ws);
  const pages = queryAll<Page>(
    ctx.db,
    "SELECT * FROM content_items WHERE workspace_id = ? AND platform = 'website' AND deleted_at IS NULL ORDER BY updated_at DESC",
    ws.id,
  );
  const competitors = queryAll<CompetitorRow>(ctx.db, "SELECT * FROM competitors WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY domain", ws.id);
  const snapshots = queryAll<SiteMetricRow>(
    ctx.db,
    "SELECT * FROM site_metrics WHERE workspace_id = ? AND page_url = '' ORDER BY source, period_end DESC, period_start DESC",
    ws.id,
  );
  const countBy = (items: readonly { status: string }[]) => Object.fromEntries([...groupBy(items, (item) => item.status)].map(([status, group]) => [status, group.length]));
  const summary = summarizeSearch(ctx, ws);
  const open = keywords.filter((row) => row.status === "candidate" && row.score !== null);
  return okResponse(TOOL, op, {
    site: readSite(ws),
    keywords: {
      byStatus: countBy(keywords),
      withoutScore: keywords.filter((row) => row.score === null).length,
      opportunities: open.slice(0, OPPORTUNITIES).map(({ keyword, intent, volume, difficulty, rank_position, score }) => ({ keyword, intent, volume, difficulty, rank_position, score })),
    },
    pages: {
      byStatus: countBy(pages),
      toIndex: pages.filter((page) => page.status === "published" && describeIndexStep(page) !== "done").map((page) => ({ id: page.id, url: page.external_post_url, nextStep: describeIndexStep(page) })),
    },
    competitors: competitors.map(({ domain, name, kind, checked_at }) => ({ domain, name, kind, checked_at })),
    measured: compareSnapshots(snapshots),
    nextAction: summary.nextAction ?? (open[0] ? `Write a page for "${open[0].keyword}" with gtm_seo page.upsert` : "Look for more keywords, or measure again"),
  });
}

export function runSeoTool(ctx: EngineContext, args: JsonObject): ToolResponse {
  const op = readNonEmptyString(args, "op") ?? "report";
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) return errResponse(TOOL, op, "Workspace not found");
  const disabled = disabledModule(ws, ["seo"]);
  if (disabled) return errResponse(TOOL, op, disabled);
  const limit = Math.min(LISTED, Math.max(1, Math.trunc(readNumber(args, "limit") ?? LISTED)));

  if (op === "site.set") return saveSite(ctx, ws, op, args);
  if (op === "site.get") return okResponse(TOOL, op, { site: readSite(ws) });
  if (op === "keyword.upsert") return saveKeyword(ctx, ws, op, args);
  if (op === "keyword.list") {
    const filters = (["status", "cluster", "intent"] as const).flatMap((name) => (readNonEmptyString(args, name) ? [[name, readNonEmptyString(args, name) ?? ""] as const] : []));
    const segmentRef = readNonEmptyString(args, "segment_id");
    const segment = segmentRef ? findSegment(ctx, ws, segmentRef) : undefined;
    if (segmentRef && !segment) return errResponse(TOOL, op, `Segment "${segmentRef}" not found`);
    const where = [...filters.map(([name]) => `AND ${name} = ?`), ...(segment ? ["AND segment_id = ?"] : [])].join(" ");
    const keywords = listKeywords(ctx, ws, where, ...filters.map(([, value]) => value), ...(segment ? [segment.id] : []));
    return okResponse(TOOL, op, { keywords: keywords.slice(0, limit), total: keywords.length });
  }
  if (op === "competitor.upsert") return saveCompetitor(ctx, ws, op, args);
  if (op === "competitor.list") {
    const competitors = queryAll<CompetitorRow>(ctx.db, "SELECT * FROM competitors WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY domain", ws.id);
    return okResponse(TOOL, op, { competitors });
  }
  if (op === "page.upsert") return savePage(ctx, ws, op, args);
  if (op === "page.list") {
    const filters = [
      ...(readNonEmptyString(args, "status") ? [["status", readNonEmptyString(args, "status") ?? ""] as const] : []),
      ...(readNonEmptyString(args, "kind") ? [["format", readNonEmptyString(args, "kind") ?? ""] as const] : []),
    ];
    const pages = queryAll<Page>(
      ctx.db,
      `SELECT * FROM content_items WHERE workspace_id = ? AND platform = 'website' AND deleted_at IS NULL ${filters.map(([name]) => `AND ${name} = ?`).join(" ")} ORDER BY updated_at DESC LIMIT ${limit}`,
      ws.id,
      ...filters.map(([, value]) => value),
    );
    return okResponse(TOOL, op, { pages: pages.map(showPage) });
  }
  if (op === "index.record") return recordIndex(ctx, ws, op, args);
  if (op === "metrics.record") return recordMetrics(ctx, ws, op, args);
  if (op === "report") return report(ctx, ws, op);
  return errResponse(TOOL, op, `Unsupported gtm_seo op "${op}"`);
}
