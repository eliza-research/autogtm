// spec/engine/index.md, "Story: Discover open roles on a public job board"
import { createHash } from "node:crypto";
import { get as http, type IncomingMessage } from "node:http";
import { get as https } from "node:https";
import { Schema as S } from "effect";
import { observedRemoval } from "../gen/engine.ts";
import { importJobs, jobContext } from "./vertical.ts";

const provider = S.Literals(["greenhouse", "lever", "ashby"]);
const region = S.Literals(["global", "eu"]);
const mode = S.Literals(["emulated", "live"]);
const slug = S.String.check(S.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/));
const selection = S.Struct({ provider, board: slug, region: S.optionalKey(region) });
const request = S.Struct({
  ...selection.fields,
  limit: S.optionalKey(S.Int.check(S.isBetween({ minimum: 1, maximum: 1000 }))),
  previous: S.optionalKey(S.Unknown),
});
const prior = S.Struct({
  ...selection.fields, mode,
  jobs: S.Array(S.Struct({
    id: S.NonEmptyString.check(S.isMaxLength(2048)), provider: S.optionalKey(provider),
  })).check(S.isMaxLength(1000)),
});
const feed = S.Struct({ jobs: S.Array(S.Unknown).check(S.isMaxLength(5000)), meta: S.optionalKey(S.Struct({ total: S.Int })) });
const object = S.Record(S.String, S.Unknown);
const pageSize = 50;
const maxPages = 25;
const maxBytes = 32 * 1024 * 1024;

type Board = typeof selection.Type;
type Issue = { page: number; row?: number; field: string; message: string; status?: number };
type Page = { url: string; offset: number; count: number; sha256: string };
type Posting = ReturnType<typeof importJobs>[number];
export type BoardSnapshot = Board & {
  mode: typeof mode.Type;
  fetchedAt: string;
  pages: Page[];
  jobs: Posting[];
  context?: ({ id: string } & NonNullable<ReturnType<typeof jobContext>>)[];
  closed: string[];
  removed: string[];
  errors: Issue[];
  complete: boolean;
};

function localOrigin(transport?: { origin: string }) {
  if (transport === undefined) return;
  const origin = transport?.origin;
  const url = typeof origin === "string" && URL.parse(origin);
  if (!url || url.protocol !== "http:" || url.hostname !== "127.0.0.1" || Number(url.port) < 1024 || origin !== url.origin) {
    throw new Error("Board emulation requires an exact loopback HTTP origin with an explicit port");
  }
  return origin;
}

function endpoint({ provider, board, region }: Board, offset: number, size: number, local?: string) {
  if (provider === "greenhouse") return (local ?? "https://boards-api.greenhouse.io") + "/v1/boards/" + board + "/jobs?content=true";
  if (provider === "ashby") return (local ?? "https://api.ashbyhq.com") + "/posting-api/job-board/" + board;
  const origin = region === "eu" ? "https://api.eu.lever.co" : "https://api.lever.co";
  return (local ?? origin) + "/v0/postings/" + board + "?mode=json&skip=" + offset + "&limit=" + size;
}

class Failure extends Error {
  readonly field: string;
  readonly status?: number;
  constructor(field: string, message: string, status?: number) {
    super(message);
    this.field = field;
    this.status = status;
  }
}

async function read(url: string, signal: AbortSignal, remaining: number, localEu: boolean) {
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const get = url.startsWith("https:") ? https : http;
    const headers = { accept: "application/json", ...(localEu ? { "x-local-site": "eu" } : {}) };
    get(url, { agent: false, signal, headers }, resolve).once("error", reject);
  });
  if (response.statusCode !== 200) {
    response.destroy();
    throw new Failure("http", "The board did not return a public feed", response.statusCode);
  }
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers["content-type"] ?? "")) {
    response.destroy();
    throw new Failure("content-type", "Expected a JSON feed");
  }
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of response) {
    if (!Buffer.isBuffer(chunk) || (length += chunk.length) > remaining) throw new Failure("size", "Board exceeds 32 MiB");
    chunks.push(chunk);
  }
  if (!response.complete) throw new Failure("http", "Incomplete board response");
  const bytes = Buffer.concat(chunks);
  try {
    const data: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return { length, data, sha256: createHash("sha256").update(bytes).digest("hex") };
  } catch {
    throw new Failure("body", "Expected a UTF-8 JSON feed");
  }
}

function envelope(data: unknown, board: Board, size: number) {
  if (board.provider === "lever") {
    if (!S.is(S.Array(S.Unknown))(data) || data.length > size) throw new Failure("body", "Expected a bounded Lever page");
    return { rows: data };
  }
  if (!S.is(object)(data) || "error" in data || "errors" in data || data.success === false || !S.is(feed)(data)) {
    throw new Failure("jobs", "Expected a public board feed with up to 5000 rows");
  }
  if (["next", "nextPage", "next_page", "hasMore", "has_more"].some(key => data[key] || (S.is(object)(data.meta) && data.meta[key]))) {
    throw new Failure("page", "Unexpected continuation on a single-page feed");
  }
  return { rows: data.jobs, total: data.meta?.total };
}

function verifyLinks(job: Posting, choice: Board) {
  const url = new URL(job.url);
  const path = url.pathname.split("/").filter(Boolean);
  if (choice.provider === "greenhouse") {
    const key = url.searchParams.get("gh_jid") ?? path.at(-1);
    if (key !== job.id || url.searchParams.getAll("gh_jid").length > 1 || job.applyUrl !== job.url ||
      (url.hostname.endsWith(".greenhouse.io") && path[0]?.toLowerCase() !== choice.board.toLowerCase())) {
      throw new Failure("absolute_url", "Posting must point to the selected Greenhouse job");
    }
    return;
  }
  const lever = choice.provider === "lever";
  const host = lever ? (choice.region === "eu" ? "jobs.eu.lever.co" : "jobs.lever.co") : "jobs.ashbyhq.com";
  if (url.hostname !== host || path.length !== 2 || path[0].toLowerCase() !== choice.board.toLowerCase() ||
    (path[1] !== job.id && (lever || job.id !== job.url)) || !S.is(slug)(path[1])) {
    throw new Failure(lever ? "hostedUrl" : "jobUrl", "Posting must match the selected site and job");
  }
  const apply = new URL(job.applyUrl);
  if (apply.origin !== url.origin || apply.pathname !== url.pathname.replace(/\/$/, "") + (lever ? "/apply" : "/application")) {
    throw new Failure("applyUrl", "Application link must match this posting");
  }
}

function validDate(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2}))?$/.test(value)) return false;
  const day = value.slice(0, 10);
  return Number.isFinite(Date.parse(value)) && new Date(day).toISOString().startsWith(day);
}

function parseRow(value: unknown, choice: Board, observed: string) {
  if (!S.is(object)(value)) throw new Failure("row", "Expected a job object");
  const { provider } = choice;
  const link = provider === "greenhouse" ? "absolute_url" : provider === "lever" ? "hostedUrl" : "jobUrl";
  const title = provider === "lever" ? "text" : "title";
  const sourceId = value.id ?? (provider === "ashby" ? value.jobUrl : undefined);
  if (provider === "ashby" && typeof value.isListed !== "boolean") throw new Failure("isListed", "Missing public listing status");
  if (provider === "ashby" && value.isListed === false) return { hidden: true, id: typeof sourceId === "string" ? sourceId : undefined };
  if (provider === "greenhouse" ? !Number.isSafeInteger(sourceId) || Number(sourceId) <= 0 :
    !S.is(slug)(sourceId) && !(provider === "ashby" && !("id" in value) && typeof sourceId === "string")) {
    throw new Failure("id", "Invalid posting identifier");
  }
  if (["absolute_url", "hostedUrl", "jobUrl"].some(key => key !== link && key in value)) {
    throw new Failure(link, "Unexpected provider");
  }
  for (const field of ["status", "state"]) {
    const status = value[field];
    if (status !== undefined && (typeof status !== "string" ||
      !/^(open|active|listed|live|published|closed|archived|filled|expired|inactive|unpublished|unlisted|removed|draft|paused|cancell?ed)$/i.test(status.trim()))) {
      throw new Failure(field, "Unknown posting status");
    }
  }
  const deadline = value.application_deadline;
  for (const key of ["application_deadline", "first_published", "publishedAt", "updated_at", "closedAt", "closed_at"]) {
    if (value[key] != null && !validDate(value[key])) throw new Failure(key, "Expected a valid ISO date");
  }
  if (value.createdAt != null && (!Number.isSafeInteger(value.createdAt) || Number(value.createdAt) < 0)) {
    throw new Failure("createdAt", "Expected publication time in milliseconds");
  }
  let job: Posting | undefined;
  try {
    [job] = importJobs(provider === "lever" ? [value] : { jobs: [value] });
  } catch {
    if (typeof value[link] !== "string" || !URL.parse(value[link]) || !value[link].startsWith("https://")) {
      throw new Failure(link, "Invalid public posting URL");
    }
    if (typeof value[title] !== "string" || !value[title].trim()) throw new Failure(title, "Missing job title");
    if (value.applyUrl !== undefined && (typeof value.applyUrl !== "string" || !value.applyUrl.startsWith("https://"))) {
      throw new Failure("applyUrl", "Invalid application link");
    }
    throw new Failure("row", "Invalid posting fields, dates or links");
  }
  if (!job) {
    if (provider === "ashby" && value.id === undefined) throw new Failure("id", "Missing identifier for a closed role");
    return { id: String(sourceId) };
  }
  if (job.provider !== provider) throw new Failure(link, "Unexpected provider");
  verifyLinks(job, choice);
  if (typeof deadline === "string" && Date.parse(deadline) <= Date.parse(observed)) return { id: job.id };
  return { id: job.id, job };
}

function select(input: unknown, local?: string) {
  const parsed = S.decodeUnknownOption(request, { onExcessProperty: "error" })(input);
  if (parsed._tag === "None") throw new Error("Expected a public provider, board slug and optional limit of 1–1000");
  const { provider, board, region = "global", limit = 50, previous } = parsed.value;
  if (region === "eu" && provider !== "lever") throw new Error("Only Lever supports the EU site");
  const mode = local ? "emulated" : "live";
  const snapshot: BoardSnapshot = {
    provider, board, region, mode, fetchedAt: new Date().toISOString(), pages: [], jobs: [], closed: [], removed: [], errors: [], complete: false,
  };
  const priorIds = new Set<string>();
  if (previous !== undefined) {
    const last = S.decodeUnknownOption(prior)(previous);
    if (last._tag === "None" || last.value.provider !== provider || last.value.board !== board ||
      (last.value.region ?? "global") !== region || last.value.mode !== mode ||
      last.value.jobs.some(job => job.provider !== undefined && job.provider !== provider)) {
      throw new Error("Previous snapshot must match this provider, board, region and mode");
    }
    for (const job of last.value.jobs) priorIds.add(job.id);
  }
  return { snapshot, priorIds, limit };
}

export async function discoverJobs(input: unknown, transport?: { origin: string }): Promise<BoardSnapshot> {
  const local = localOrigin(transport);
  const { snapshot, priorIds, limit } = select(input, local);
  const { pages, jobs, closed, errors, provider } = snapshot;
  const signal = AbortSignal.timeout(local ? 5000 : 30000);
  const seen = new Map<string, boolean>();
  const conflicts = new Set<string>();
  const context = new Map<string, ReturnType<typeof jobContext>>();
  const links = new Set<string>();
  let remaining = maxBytes;
  let offset = 0;
  let exhausted = false;
  while (!exhausted && jobs.length < limit) {
    const page = pages.length + 1;
    const size = Math.min(pageSize, limit - jobs.length);
    const url = endpoint(snapshot, offset, size, local);
    try {
      if (page > maxPages) throw new Failure("page", "Board exceeds the scan budget");
      const { data, sha256, length } = await read(url, signal, remaining, Boolean(local) && snapshot.region === "eu");
      remaining -= length;
      const { rows, total } = envelope(data, snapshot, size);
      pages.push({ url, offset, count: rows.length, sha256 });
      if ((provider === "greenhouse" || total !== undefined) && total !== rows.length) {
        errors.push({ page, field: "meta.total", message: "Published count does not match this feed" });
      }
      const previousSize = seen.size;
      for (const [index, raw] of rows.entries()) {
        try {
          const { id, job, hidden } = parseRow(raw, snapshot, snapshot.fetchedAt);
          if (id === undefined) continue;
          if (seen.has(id) && seen.get(id) !== Boolean(job)) conflicts.add(id);
          if (seen.has(id) || (job && links.has(job.url))) throw new Failure("id", "Duplicate posting ID or URL");
          seen.set(id, Boolean(job));
          if (job) {
            links.add(job.url);
            jobs.push(job);
            context.set(job.id, jobContext(raw));
          } else if (!hidden || priorIds.has(id)) closed.push(id);
        } catch (error) {
          if (!(error instanceof Failure)) throw error;
          errors.push({ page, row: index + 1, field: error.field, message: error.message });
          if (errors.length >= 100) throw new Failure("jobs", "Stopped after 100 board errors");
        }
      }
      offset += rows.length;
      exhausted = provider === "lever" ? rows.length === 0 : jobs.length <= limit;
      if (provider === "lever" && !exhausted && previousSize === seen.size) throw new Failure("page", "No new Lever postings");
    } catch (cause) {
      const error = cause instanceof Failure ? cause : new Failure("http", "Could not read the public feed");
      errors.push({ page, field: error.field, message: error.message, status: error.status });
      break;
    }
  }
  snapshot.jobs = jobs.filter(job => !conflicts.has(job.id)).slice(0, limit);
  const details = snapshot.jobs.flatMap(({ id }) => {
    const fields = context.get(id);
    return fields ? [{ id, ...fields }] : [];
  });
  if (details.length) snapshot.context = details;
  snapshot.closed = closed.filter(id => !conflicts.has(id));
  snapshot.complete = exhausted && errors.length === 0;
  snapshot.removed = [...priorIds].filter(id => observedRemoval(true, snapshot.complete, true, seen.has(id), errors.length));
  return snapshot;
}
