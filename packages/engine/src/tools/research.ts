// spec/engine/index.md, "Story: Grow organic search / Demand research is recorded once, measured by day, and is no buying signal"
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isSearchIntent } from "../../gen/engine.ts";
import { isJsonObject, normalizeDomain, readArray, readNonEmptyString, readObject } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import type { SegmentRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { queryOne } from "../db/database.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, okResponse } from "./context.ts";
import { runSeoTool } from "./seo.ts";
import { runSignalsTool } from "./signals.ts";

const TOOL = "gtm_setup";
const OP = "research.load";
const FILE_KEYS = ["keywords_md", "competitors_csv", "demand_signals", "social_watchlist", "social_snapshots"] as const;
const OTHER_KEYS = ["keywords_provider", "keywords_commercial"];
const TABLES = { keywords: "keywords", competitors: "competitors", signals: "signals", measurements: "site_metrics" } as const;
const TRANSACTIONAL = /\b(?:buy|order|pricing|prices?|cost|quote|coupon|discount)\b/;
const COMMERCIAL = /\b(?:best|top|reviews?|vs|versus|alternatives?|compar\w+)\b/;
const COMPETITOR_COLUMNS = new Set(["company", "product", "name", "url", "domain", "kind", "positioning", "strengths", "weaknesses", "weaknesses_from_reviews", "source_date"]);
const PROFILE: Readonly<Record<string, string>> = {
  instagram: "https://www.instagram.com/",
  tiktok: "https://www.tiktok.com/@",
  youtube: "https://www.youtube.com/@",
  x: "https://x.com/",
};
const SHOWN_FAILURES = 20;

type Call = { tool: "seo" | "signals"; label: string; args: JsonObject };

function readNumberIn(text: string | undefined): number | undefined {
  const cleaned = (text ?? "").replaceAll(/[,$]/g, "").trim();
  return cleaned !== "" && Number.isFinite(Number(cleaned)) ? Number(cleaned) : undefined;
}

function show(value: unknown): string {
  return typeof value === "number" || typeof value === "string" ? String(value) : "unknown";
}

function readDayMs(text: string | undefined): number | undefined {
  const [year, month = 1, day = 1] = [...(text ?? "").matchAll(/\d+/g)].slice(0, 3).map(([digits]) => Number(digits));
  return year === undefined ? undefined : Date.UTC(year, month - 1, day);
}

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [[]];
  for (const [, cell = "", end] of text.matchAll(/("(?:[^"]|"")*"|[^,\r\n]*)(,|\r?\n|$)/g)) {
    rows.at(-1)?.push(cell.startsWith('"') ? cell.slice(1, -1).replaceAll('""', '"') : cell);
    if (end === "") break;
    if (end !== ",") rows.push([]);
  }
  const [header = [], ...lines] = rows.filter((row) => row.some((cell) => cell.trim() !== ""));
  return lines.map((line) => Object.fromEntries(header.map((name, at) => [name.trim().toLowerCase(), (line[at] ?? "").trim()])));
}

function readKeywords(text: string, config: JsonObject, segmentId: string | undefined, sourceUrl: string): Call[] {
  const own = readNonEmptyString(config, "keywords_commercial");
  const found = new Map<string, JsonObject>();
  let header: string[] | undefined;
  for (const line of text.split("\n")) {
    if (!line.startsWith("|")) {
      header = undefined;
      continue;
    }
    const cells = line.trim().replaceAll(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
    if (!header) {
      header = cells.map((cell) => cell.toLowerCase());
      continue;
    }
    const row: Record<string, string | undefined> = Object.fromEntries(header.map((name, at) => [name, cells[at]]));
    const phrase = (row["phrase"] ?? row["target phrase"] ?? row["keyword"] ?? "").toLowerCase();
    const volume = readNumberIn(row["monthly searches"] ?? row["volume"]);
    if (!phrase || phrase.includes(";") || /^[-: ]*$/.test(cells[0] ?? "") || volume === undefined) continue;
    const cpc = readNumberIn(row["cpc"]);
    const intent = (row["intent"] ?? "").toLowerCase();
    const guessed = TRANSACTIONAL.test(phrase) ? "transactional" : COMMERCIAL.test(phrase) || (own && new RegExp(own).test(phrase)) ? "commercial" : "informational";
    found.set(phrase, {
      keyword: phrase,
      volume: Math.trunc(volume),
      difficulty: readNumberIn(row["difficulty"]),
      cpc_cents: cpc === undefined ? undefined : Math.round(cpc * 100),
      intent: isSearchIntent(intent) ? intent : guessed,
      status: header.includes("target phrase") ? "targeted" : found.get(phrase)?.["status"],
    });
  }
  return [...found.values()].map((keyword) => ({
    tool: "seo",
    label: "keywords",
    args: { op: "keyword.upsert", ...keyword, segment_id: segmentId, provider: readNonEmptyString(config, "keywords_provider"), source_url: sourceUrl },
  }));
}

function readCompetitors(text: string, sourceUrl: string): Call[] {
  return parseCsv(text).flatMap((row) => {
    const domain = normalizeDomain(row["domain"] ?? row["url"]?.split(/\s/)[0]);
    if (!domain) return [];
    const { company = "", product = "" } = row;
    const others = Object.entries(row).filter(([name, value]) => !COMPETITOR_COLUMNS.has(name) && value !== "");
    return [
      {
        tool: "seo",
        label: "competitors",
        args: {
          op: "competitor.upsert",
          domain,
          name: row["name"] ?? (product && company ? `${product} (${company})` : product || company),
          kind: row["kind"] ?? "direct",
          positioning: row["positioning"],
          strengths: row["strengths"]?.slice(0, 900),
          weaknesses: (row["weaknesses"] ?? row["weaknesses_from_reviews"])?.slice(0, 900),
          metrics: { ...Object.fromEntries(others.map(([name, value]) => [name, value.slice(0, 400)])), ...(row["source_date"] ? { checked: row["source_date"] } : {}) },
          provider: "desk research",
          source_url: sourceUrl,
        },
      },
    ];
  });
}

function readDemand(research: JsonObject, segmentId: string | undefined): Call[] {
  const posts = readArray(research, "signals").filter(isJsonObject).map((post): Call => {
    const source = readNonEmptyString(post, "source") ?? "web";
    const date = readNonEmptyString(post, "date");
    const url = readNonEmptyString(post, "url");
    const kept = ["theme", "paraphrase", "verified", "upvotes", "comments", "date"].filter((name) => post[name] !== undefined && post[name] !== null);
    return {
      tool: "signals",
      label: "demand_posts",
      args: {
        op: "record",
        kind: "demand_post",
        lane: "hook",
        tier: "warm",
        score: 60,
        segment_id: segmentId,
        source_adapter: (source.split(" r/")[0] ?? "").split("(")[0]?.toLowerCase().replaceAll(/[^a-z]+/g, "_").replaceAll(/^_|_$/g, "") || "web",
        external_id: url,
        source_url: url,
        repeat_query: readNonEmptyString(post, "theme"),
        summary: `${readNonEmptyString(post, "quote") ?? readNonEmptyString(post, "paraphrase") ?? ""} (${source}${date ? `, ${date}` : ""})`,
        observed_at: readDayMs(date),
        evidence: Object.fromEntries(kept.map((name) => [name, post[name]])),
      },
    };
  });
  const trends = readObject(research, "search_trends");
  const source = readNonEmptyString(trends, "source") ?? "";
  const [, from, to] = /(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})/.exec(source) ?? [];
  const measured: Call = {
    tool: "seo",
    label: "search_trends",
    args: {
      op: "metrics.record",
      source: "search_trends",
      period_start: readNonEmptyString(trends, "period_start") ?? from,
      period_end: readNonEmptyString(trends, "period_end") ?? to,
      metrics: { ...(trends["note"] === undefined ? {} : { note: trends["note"] }), ...readObject(trends, "groups") },
      provider: source.slice(0, 120),
    },
  };
  return Object.keys(trends).length > 0 ? [...posts, measured] : posts;
}

function readSnapshots(lines: string, watchlist: JsonObject, segmentId: string | undefined): Call[] {
  const snapshots = lines.split("\n").filter((line) => line.trim() !== "").map((line) => JSON.parse(line) as unknown).filter(isJsonObject);
  const platformOf = (snapshot: JsonObject) => readNonEmptyString(snapshot, "platform") ?? readNonEmptyString(watchlist, "platform") ?? "instagram";
  const groupOf = new Map(Object.entries(readObject(watchlist, "accounts")).flatMap(([group, users]) => (Array.isArray(users) ? users.map((user) => [String(user), group] as const) : [])));
  const searches = (snapshot: JsonObject) => Object.entries(readObject(snapshot, "reel_searches")).flatMap(([query, found]) => (isJsonObject(found) ? [[query, found] as const] : []));
  const accounts = (snapshot: JsonObject) => Object.entries(readObject(snapshot, "accounts")).flatMap(([user, seen]) => (isJsonObject(seen) ? [[user, seen] as const] : []));
  const measured = snapshots.map((snapshot): Call => ({
    tool: "seo",
    label: "snapshots",
    args: {
      op: "metrics.record",
      source: platformOf(snapshot),
      period_start: readNonEmptyString(snapshot, "date"),
      period_end: readNonEmptyString(snapshot, "date"),
      metrics: {
        hashtag_posts: readObject(snapshot, "hashtags"),
        account_followers: Object.fromEntries(accounts(snapshot).flatMap(([user, seen]) => (typeof seen["followers"] === "number" ? [[user, seen["followers"]]] : []))),
        reel_searches: Object.fromEntries(searches(snapshot).map(([query, found]) => [query, Object.fromEntries(["returned", "on_topic", "median_views"].flatMap((name) => (typeof found[name] === "number" ? [[name, found[name]]] : [])))])),
      },
      provider: readNonEmptyString(snapshot, "provider") ?? "treg free routes",
    },
  }));
  const latest = snapshots.at(-1);
  if (!latest) return measured;
  const platform = platformOf(latest);
  const date = readNonEmptyString(latest, "date");
  const watched = accounts(latest).map(([user, seen]): Call => ({
    tool: "signals",
    label: "accounts",
    args: {
      op: "record",
      kind: "creator_account",
      lane: "opening",
      tier: "watch",
      score: 40,
      segment_id: segmentId,
      source_adapter: `${platform}_account`,
      external_id: user,
      source_url: `${PROFILE[platform] ?? `https://${platform}.com/`}${user}`,
      summary: `@${user}: ${show(seen["followers"])} followers on ${date ?? "an unknown day"} (${groupOf.get(user) ?? "watched"})`,
      observed_at: readDayMs(date),
      evidence: { group: groupOf.get(user) ?? null, ...seen },
    },
  }));
  const videos = searches(latest).flatMap(([query, found]) =>
    readArray(found, "top").filter(isJsonObject).map((video): Call => ({
      tool: "signals",
      label: "videos",
      args: {
        op: "record",
        kind: "social_reel",
        lane: "hook",
        tier: "warm",
        score: 50,
        segment_id: segmentId,
        source_adapter: `${platform}_reel`,
        external_id: readNonEmptyString(video, "url"),
        source_url: readNonEmptyString(video, "url"),
        repeat_query: query,
        summary: `${show(video["views"])} views, ${show(video["seconds"])} s, @${readNonEmptyString(video, "username") ?? "unknown"}: ${(readNonEmptyString(video, "caption") ?? "").slice(0, 120)}`,
        observed_at: readDayMs(date),
        evidence: Object.fromEntries(["views", "likes", "shares", "seconds", "created"].flatMap((name) => (video[name] === undefined || video[name] === null ? [] : [[name, video[name]]]))),
      },
    })),
  );
  return [...measured, ...watched, ...videos];
}

export async function loadResearch(ctx: EngineContext, ws: WorkspaceRow, args: JsonObject): Promise<ToolResponse> {
  const file = readNonEmptyString(args, "file");
  if (!file) return errResponse(TOOL, OP, `research.load requires file: a JSON file that names the project's research files under ${FILE_KEYS.join(", ")}`);
  const root = resolve(readNonEmptyString(args, "root") ?? process.cwd());
  const texts = new Map<string, string>();
  const open = (path: string): string | undefined => {
    try {
      return readFileSync(resolve(root, path), "utf8");
    } catch {
      return undefined;
    }
  };
  const listed = open(file);
  if (listed === undefined) return errResponse(TOOL, OP, `Cannot read ${resolve(root, file)}. Nothing was loaded`);
  const config: unknown = JSON.parse(listed);
  if (!isJsonObject(config)) return errResponse(TOOL, OP, `${file} must be an object with ${FILE_KEYS.join(", ")}. Nothing was loaded`);
  const unknown = Object.keys(config).filter((key) => ![...FILE_KEYS, ...OTHER_KEYS].includes(key));
  if (unknown.length > 0) return errResponse(TOOL, OP, `${file} names ${unknown.join(", ")}, which research.load does not know. It takes: ${[...FILE_KEYS, ...OTHER_KEYS].join(", ")}. Nothing was loaded`);
  for (const key of FILE_KEYS) {
    const path = readNonEmptyString(config, key);
    const text = path ? open(path) : undefined;
    if (path && text === undefined) return errResponse(TOOL, OP, `Cannot read ${resolve(root, path)}, named under ${key}. Paths are read from ${root}; pass root for another folder. Nothing was loaded`);
    if (text !== undefined) texts.set(key, text);
  }
  const segmentRef = readNonEmptyString(args, "segment_id");
  const segment = segmentRef ? queryOne<SegmentRow>(ctx.db, "SELECT * FROM segments WHERE workspace_id = ? AND (id = ? OR slug = ?) AND deleted_at IS NULL", ws.id, segmentRef, segmentRef) : undefined;
  if (segmentRef && !segment) return errResponse(TOOL, OP, `Segment "${segmentRef}" not found. Nothing was loaded`);

  const pathOf = (key: string) => readNonEmptyString(config, key) ?? "";
  const parse = (key: string): JsonObject => {
    const parsed: unknown = JSON.parse(texts.get(key) ?? "{}");
    return isJsonObject(parsed) ? parsed : {};
  };
  const calls: Call[] = [
    ...(texts.has("keywords_md") ? readKeywords(texts.get("keywords_md") ?? "", config, segment?.id, pathOf("keywords_md")) : []),
    ...(texts.has("competitors_csv") ? readCompetitors(texts.get("competitors_csv") ?? "", pathOf("competitors_csv")) : []),
    ...(texts.has("demand_signals") ? readDemand(parse("demand_signals"), segment?.id) : []),
    ...(texts.has("social_snapshots") ? readSnapshots(texts.get("social_snapshots") ?? "", parse("social_watchlist"), segment?.id) : []),
  ];

  const count = () => Object.fromEntries(Object.entries(TABLES).map(([name, table]) => [name, queryOne<{ c: number }>(ctx.db, `SELECT COUNT(*) AS c FROM ${table} WHERE workspace_id = ?`, ws.id)?.c ?? 0]));
  const before = count();
  const read: Record<string, number> = {};
  const failed: string[] = [];
  const skipped = new Set<string>();
  const keys = new Map<string, number>();
  for (const { tool, label, args: given } of calls) {
    const key = tool === "seo" ? readNonEmptyString(given, "domain") : readNonEmptyString(given, "external_id");
    if (key) keys.set(`${label} ${key}`, (keys.get(`${label} ${key}`) ?? 0) + 1);
    if (tool === "signals" && !key) {
      failed.push(`${label}: a row without a link is not saved, because its link is what keeps it from being saved twice`);
      continue;
    }
    const answer = tool === "seo" ? runSeoTool(ctx, { ...given, workspace_id: ws.id }) : await runSignalsTool(ctx, { ...given, workspace_id: ws.id });
    if (answer.ok) read[label] = (read[label] ?? 0) + 1;
    else if (answer.error?.includes("module is off")) skipped.add(answer.error);
    else failed.push(`${label}: ${answer.error ?? "not saved"}`);
  }
  const after = count();
  const data = {
    file: resolve(root, file),
    read,
    added: Object.fromEntries(Object.keys(TABLES).map((name) => [name, (after[name] ?? 0) - (before[name] ?? 0)])),
    sharedLinks: [...keys].filter(([, times]) => times > 1).map(([key, times]) => `${key} (${times} rows, kept as one)`),
    skipped: [...skipped],
    failed: failed.slice(0, SHOWN_FAILURES),
    note: "Read from files on this computer and written to this project only: nothing was looked up, sent, posted or spent. Loading the same files again adds nothing",
  };
  return failed.length > 0 ? errResponse(TOOL, OP, `${failed.length} rows were not saved; the first: ${failed[0] ?? ""}`, data) : okResponse(TOOL, OP, data);
}
