// spec/engine/index.md, "Story: Configure composable project modules"
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  isJsonObject,
  normalizeDomain,
  parseJsonObject,
  readBoolean,
  readNonEmptyString,
  readNumber,
  readObject,
  readString,
  readStringArray,
  slugify,
} from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { computeCopySha256, hashSuppressionTarget, lintCopyAgainstClaims } from "../core/safety.ts";
import { DEFAULT_SYNC_URL } from "../core/types.ts";
import type {
  ClaimRow,
  MarketStatus,
  OptionalModule,
  PipelineDefinition,
  WorkspaceModulesConfig,
} from "../core/types.ts";
import { queryAll, queryOne } from "./database.ts";

export interface IngestRealProjectsOptions {
  homeDir?: string;
  v1DbPath?: string;
  alphaComputeDir?: string;
  graceDir?: string;
  alphaPhoneDir?: string;
  alphaMarketResearchDir?: string;
  slopMarcomDir?: string;
  nowMs?: number;
  slopMaxProspects?: number;
}

export interface ProjectIngestCounts {
  slug: string;
  name: string;
  tracks: number;
  markets: number;
  claims: number;
  orgs: number;
  contacts: number;
  contactsReady: number;
  contactsHeld: number;
  contactsFenced: number;
  pipelineEntries: number;
  signals: number;
  drafts: number;
  messages: number;
  contentItems: number;
  suppressions: number;
}

export interface IngestRealProjectsReport {
  projects: ProjectIngestCounts[];
  totalOrgs: number;
  totalContacts: number;
  totalPipelineEntries: number;
  totalSignals: number;
  totalDrafts: number;
  totalMessages: number;
  totalContentItems: number;
  totalSuppressions: number;
  mojibakeSanitized: number;
}

interface V1DocRow {
  scope: string;
  collection: string;
  key: string;
  data: string;
}

interface OrgMergeInput {
  name: string;
  domain?: string | null;
  website?: string | null;
  kind?: string;
  location?: string | null;
  sizeBand?: string | null;
  aliases?: string[];
  sources?: string[];
  dossierMd?: string | null;
  custom?: JsonObject;
  externalIds?: JsonObject;
}

interface ContactMergeInput {
  orgId: string | null;
  name: string;
  title?: string | null;
  role?: string;
  lineLevel?: string | null;
  email?: string | null;
  emailStatus?: string;
  inferredEmail?: string | null;
  catchAll?: boolean;
  phones?: string[];
  linkedinUrl?: string | null;
  xHandle?: string | null;
  profiles?: JsonObject;
  timezone?: string | null;
  readiness?: string;
  holds?: string[];
  restriction?: string;
  sourceObservedAt?: number | null;
  custom?: JsonObject;
}

interface EntryUpsertInput {
  key: string;
  pipelineSlug: string;
  segmentId?: string | null;
  orgId?: string | null;
  contactId?: string | null;
  title: string;
  stage: string;
  stageType?: "open" | "won" | "lost" | "parked";
  priority?: "P0" | "P1" | "P2" | "P3";
  score?: number;
  valueCents?: number;
  ownerId?: string | null;
  eligibilityVerdict?: "go" | "conditional" | "no_go" | null;
  deadlineAt?: number | null;
  nextStep?: string | null;
  nextActionOn?: string | null;
  notesMd?: string | null;
  custom?: JsonObject;
}

interface SignalUpsertInput {
  pipelineSlug: string;
  orgId?: string | null;
  contactId?: string | null;
  segmentId?: string | null;
  kind: string;
  lane?: "hook" | "trigger" | "opening";
  tier?: "hot" | "warm" | "watch";
  score?: number;
  sourceAdapter: string;
  externalId: string;
  sourceUrl?: string | null;
  repeatQuery?: string | null;
  summary: string;
  evidence?: JsonObject;
  status?: "new" | "promoted" | "actioned" | "dismissed" | "expired";
  observedAt: number;
  expiresAt?: number | null;
}

interface ClaimUpsertInput {
  code: string;
  polarity: "say" | "dont_say" | "standing_answer" | "lesson";
  category: string;
  status?: "verified" | "spec" | "unverified" | "deprecated";
  text: string;
  patternRegex?: string | null;
  sourceUrl?: string | null;
  evidenceGrade?: string;
  requiresReview?: "none" | "ir" | "legal" | "founder";
  expiresAt?: number | null;
}

interface DraftUpsertInput {
  key: string;
  pipelineSlug: string;
  segmentId?: string | null;
  orgId?: string | null;
  contactId?: string | null;
  signalId?: string | null;
  sequenceKey?: string | null;
  touchNumber?: number;
  channel: string;
  subject?: string | null;
  body: string;
  status?: "draft" | "pending_approval";
  scheduledFor?: number | null;
  createdBy?: string;
}

interface ContentUpsertInput {
  key: string;
  pipelineSlug: string;
  segmentId?: string | null;
  accountHandle: string;
  platform: string;
  format: string;
  topicPillar?: string | null;
  title?: string | null;
  bodyMd: string;
  firstReplyMd?: string | null;
  status?: "idea" | "draft" | "pending_approval";
  createdBy?: string;
}

interface WorkspaceContext {
  db: DatabaseSync;
  workspaceId: string;
  slug: string;
  nowMs: number;
  orgByDomain: Map<string, string>;
  orgByName: Map<string, string>;
  orgByAliasKey: Map<string, string>;
  contactByEmail: Map<string, string>;
  contactByOrgName: Map<string, string>;
  segmentBySlug: Map<string, string>;
  mojibakeSanitized: { count: number };
}

const SHARED_PLATFORM_HOSTS = new Set<string>([
  "x.com",
  "twitter.com",
  "mobile.twitter.com",
  "youtube.com",
  "m.youtube.com",
  "youtu.be",
  "github.com",
  "gist.github.com",
  "gitlab.com",
  "linkedin.com",
  "reddit.com",
  "old.reddit.com",
  "t.me",
  "telegram.me",
  "telegram.org",
  "instagram.com",
  "tiktok.com",
  "facebook.com",
  "m.facebook.com",
  "fb.com",
  "discord.gg",
  "discord.com",
  "medium.com",
  "substack.com",
  "meetup.com",
  "eventbrite.com",
  "lu.ma",
  "docs.google.com",
  "drive.google.com",
  "forms.gle",
  "google.com",
  "typeform.com",
  "airtable.com",
  "notion.so",
  "notion.site",
  "bsky.app",
  "mastodon.social",
  "fosstodon.org",
  "threads.net",
  "twitch.tv",
  "patreon.com",
  "kickstarter.com",
  "indiegogo.com",
  "podcasts.apple.com",
  "open.spotify.com",
  "spotify.com",
  "play.google.com",
  "apps.apple.com",
  "arxiv.org",
  "news.ycombinator.com",
  "lobste.rs",
  "dev.to",
  "hashnode.dev",
  "grants.gov",
  "simpler.grants.gov",
  "federalregister.gov",
  "wikipedia.org",
  "en.wikipedia.org",
  "crunchbase.com",
  "angel.co",
  "wellfound.com",
  "producthunt.com",
  "sessionize.com",
  "cantina.xyz",
  "immunefi.com",
  "hackerone.com",
  "bugcrowd.com",
  "intigriti.com",
  "audits.sherlock.xyz",
  "sherlock.xyz",
  "code4rena.com",
  "hackmd.io",
  "linktr.ee",
  "beacons.ai",
  "localhost",
  "example.com",
]);

const READINESS_RANK: Readonly<Record<string, number>> = {
  fenced: 100,
  ready: 80,
  enriching: 60,
  held: 50,
  needs_email: 40,
  unverified: 20,
};

function deterministicId(prefix: string, seed: string): string {
  const digest = createHash("sha256").update(seed, "utf8").digest("hex").slice(0, 20);
  return `${prefix}_${digest}`;
}

function stripControlChars(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code === 0xfffd) {
      continue;
    }
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      continue;
    }
    if (code === 0x7f) {
      continue;
    }
    out += raw[i] ?? "";
  }
  return out;
}

export function sanitizeMojibake(raw: string, counter?: { count: number }): string {
  const hadMojibake = raw.includes("\uFFFD") || /\?{2,}/.test(raw);
  let cleaned = stripControlChars(raw);
  cleaned = cleaned.replace(/([A-Za-z])\?{2,}([A-Za-z])\b/g, "$1.");
  cleaned = cleaned.replace(/\?{2,}/g, "");
  cleaned = cleaned.replace(/\s{2,}/g, " ").trim();
  if (hadMojibake && counter) {
    counter.count += 1;
  }
  return cleaned;
}

function normalizeNameKey(name: string): string {
  return name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, " ")
    .trim();
}

export function normalizeCanonicalOrgDomain(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const firstToken = raw.trim().split(/[\s;,|]+/)[0] ?? "";
  const candidate = firstToken.includes("@") && !firstToken.includes("://")
    ? (firstToken.split("@")[1] ?? "")
    : firstToken;
  const host = normalizeDomain(candidate);
  if (!host || !host.includes(".") || host.includes(" ") || host.length > 253) {
    return null;
  }
  const cleanHost = host.replace(/:\d+$/, "").replace(/\.+$/, "");
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(cleanHost)) {
    return null;
  }
  if (SHARED_PLATFORM_HOSTS.has(cleanHost)) {
    return null;
  }
  return cleanHost;
}

export function normalizeEmailAddress(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const match = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(raw.trim());
  if (!match) {
    return null;
  }
  const email = match[0].toLowerCase().replace(/[.,;:'")\]>]+$/, "");
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ? email : null;
}

function extractFirstUrl(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const match = /https?:\/\/[^\s;,|)\]"'<>]+/i.exec(raw);
  return match ? match[0].replace(/[.,;]+$/, "") : null;
}

function extractLinkedinUrl(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const match = /https?:\/\/(?:www\.)?linkedin\.com\/in\/[A-Za-z0-9._%-]+/i.exec(raw);
  return match ? match[0].replace(/\/+$/, "") : null;
}

function extractXHandle(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const urlMatch = /https?:\/\/(?:www\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,30})/i.exec(raw);
  if (urlMatch && urlMatch[1]) {
    const handle = urlMatch[1].toLowerCase();
    if (handle !== "home" && handle !== "search" && handle !== "intent" && handle !== "i") {
      return `@${urlMatch[1]}`;
    }
  }
  const atMatch = /(?:^|\s)@([A-Za-z0-9_]{2,30})\b/.exec(raw);
  return atMatch && atMatch[1] ? `@${atMatch[1]}` : null;
}

function parseTimestampMs(raw: unknown, fallback: number): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw > 1_000_000_000_000 ? Math.trunc(raw) : Math.trunc(raw * 1000);
  }
  if (typeof raw === "string" && raw.trim().length > 0) {
    const trimmed = raw.trim();
    const isoMatch = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
    const parsed = Date.parse(isoMatch ? `${isoMatch[1]}T00:00:00Z` : trimmed);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

export function parseCsvRecords(content: string): Record<string, string>[] {
  const input = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === "\"") {
        if (input[i + 1] === "\"") {
          field += "\"";
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === "\"") {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (input[i + 1] === "\n") {
        i += 1;
      }
      row.push(field);
      field = "";
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
    } else if (ch === "\n") {
      row.push(field);
      field = "";
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.length > 0)) {
      rows.push(row);
    }
  }
  if (rows.length < 2) {
    return [];
  }
  const headers = (rows[0] ?? []).map((h) => h.trim());
  const records: Record<string, string>[] = [];
  for (let r = 1; r < rows.length; r += 1) {
    const cells = rows[r] ?? [];
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c += 1) {
      const key = headers[c];
      if (key) {
        obj[key] = (cells[c] ?? "").trim();
      }
    }
    records.push(obj);
  }
  return records;
}

function readCsvFile(filePath: string): Record<string, string>[] {
  if (!existsSync(filePath)) {
    return [];
  }
  return parseCsvRecords(readFileSync(filePath, "utf8"));
}

function readJsonFile(filePath: string): unknown {
  if (!existsSync(filePath)) {
    return null;
  }
  try {
    return JSON.parse(readFileSync(filePath, "utf8")) as unknown;
  } catch {
    return null;
  }
}

function readTextFile(filePath: string): string | null {
  if (!existsSync(filePath)) {
    return null;
  }
  return readFileSync(filePath, "utf8");
}

function makeModulesConfig(
  enabledList: readonly OptionalModule[],
  labels: { org: string; contact: string; entry: string },
  pipelines: PipelineDefinition[],
): WorkspaceModulesConfig {
  const enabled: Record<OptionalModule, boolean> = {
    signals: false,
    content: false,
    claims: false,
    events: false,
    scoreboard: false,
    multi_pipeline: false,
    sync: false,
  };
  for (const mod of enabledList) {
    enabled[mod] = true;
  }
  return { enabled, labels, pipelines };
}

function ensureWorkspace(
  db: DatabaseSync,
  slug: string,
  name: string,
  domain: string,
  brief: JsonObject,
  modules: WorkspaceModulesConfig,
  nowMs: number,
  mojibakeSanitized: { count: number },
): WorkspaceContext {
  const existing = queryOne<{ id: string }>(db, "SELECT id FROM workspaces WHERE slug = ?", slug);
  const workspaceId = existing ? existing.id : deterministicId("ws", `workspace:${slug}`);
  const safetyJson = JSON.stringify({
    armed: false,
    autoSend: false,
    budgetCapCents: 2500,
    dailySendCap: 30,
  });

  if (existing) {
    db.prepare(
      `UPDATE workspaces
       SET name = ?, domain = ?, brief_json = ?, modules_json = ?, safety_json = ?, updated_at = ?, deleted_at = NULL
       WHERE id = ?`,
    ).run(name, domain, JSON.stringify(brief), JSON.stringify(modules), safetyJson, nowMs, workspaceId);
  } else {
    db.prepare(
      `INSERT INTO workspaces (
        id, slug, name, domain, brief_json, modules_json, safety_json, sync_mode, sync_url, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'local', ?, ?, ?)`,
    ).run(
      workspaceId,
      slug,
      name,
      domain,
      JSON.stringify(brief),
      JSON.stringify(modules),
      safetyJson,
      DEFAULT_SYNC_URL,
      nowMs,
      nowMs,
    );
  }

  const orgByDomain = new Map<string, string>();
  const orgByName = new Map<string, string>();
  const existingOrgs = queryAll<{ id: string; canonical_domain: string | null; name: string }>(
    db,
    "SELECT id, canonical_domain, name FROM orgs WHERE workspace_id = ? AND deleted_at IS NULL",
    workspaceId,
  );
  for (const row of existingOrgs) {
    if (row.canonical_domain) {
      orgByDomain.set(row.canonical_domain.toLowerCase(), row.id);
    }
    const nk = normalizeNameKey(row.name);
    if (nk) {
      orgByName.set(nk, row.id);
    }
  }

  const contactByEmail = new Map<string, string>();
  const contactByOrgName = new Map<string, string>();
  const existingContacts = queryAll<{ id: string; org_id: string | null; name: string; email: string | null }>(
    db,
    "SELECT id, org_id, name, email FROM contacts WHERE workspace_id = ? AND deleted_at IS NULL",
    workspaceId,
  );
  for (const row of existingContacts) {
    if (row.email) {
      contactByEmail.set(row.email.toLowerCase(), row.id);
    }
    const ck = `${row.org_id ?? "_"}::${normalizeNameKey(row.name)}`;
    contactByOrgName.set(ck, row.id);
  }

  const segmentBySlug = new Map<string, string>();
  const existingSegs = queryAll<{ id: string; slug: string }>(
    db,
    "SELECT id, slug FROM segments WHERE workspace_id = ? AND deleted_at IS NULL",
    workspaceId,
  );
  for (const row of existingSegs) {
    segmentBySlug.set(row.slug, row.id);
  }

  return {
    db,
    workspaceId,
    slug,
    nowMs,
    orgByDomain,
    orgByName,
    orgByAliasKey: new Map<string, string>(),
    contactByEmail,
    contactByOrgName,
    segmentBySlug,
    mojibakeSanitized,
  };
}

function upsertSegment(
  ctx: WorkspaceContext,
  input: {
    slug: string;
    name: string;
    pipelineSlug: string;
    status: MarketStatus;
    ignoredReason?: string | null;
    verdict?: string;
    icp?: JsonObject;
    experiment?: JsonObject;
    repeatQueries?: string[];
    demandScore?: number | null;
    aeoScore?: number | null;
    ownerId?: string | null;
  },
): string {
  const cleanSlug = slugify(input.slug);
  const id = ctx.segmentBySlug.get(cleanSlug) ?? deterministicId("seg", `${ctx.slug}:${cleanSlug}`);
  const verdict =
    input.verdict ??
    (input.status === "ignored"
      ? "dropped"
      : input.status === "paused"
        ? "paused"
        : input.status === "testing"
          ? "test_second"
          : "test_first");
  ctx.db
    .prepare(
      `INSERT INTO segments (
        id, workspace_id, pipeline_slug, slug, name, status, ignored_reason, verdict,
        icp_json, experiment_json, repeat_queries_json, demand_score, aeo_score, owner_id, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT(workspace_id, slug) DO UPDATE SET
        pipeline_slug = excluded.pipeline_slug,
        name = excluded.name,
        status = excluded.status,
        ignored_reason = excluded.ignored_reason,
        verdict = excluded.verdict,
        icp_json = excluded.icp_json,
        experiment_json = excluded.experiment_json,
        repeat_queries_json = excluded.repeat_queries_json,
        demand_score = COALESCE(excluded.demand_score, segments.demand_score),
        aeo_score = COALESCE(excluded.aeo_score, segments.aeo_score),
        owner_id = COALESCE(excluded.owner_id, segments.owner_id),
        updated_at = excluded.updated_at,
        deleted_at = NULL`,
    )
    .run(
      id,
      ctx.workspaceId,
      input.pipelineSlug,
      cleanSlug,
      sanitizeMojibake(input.name, ctx.mojibakeSanitized),
      input.status,
      input.ignoredReason ?? null,
      verdict,
      JSON.stringify(input.icp ?? {}),
      JSON.stringify(input.experiment ?? {}),
      JSON.stringify(input.repeatQueries ?? []),
      input.demandScore ?? null,
      input.aeoScore ?? null,
      input.ownerId ?? null,
      ctx.nowMs,
    );
  const actual = queryOne<{ id: string }>(
    ctx.db,
    "SELECT id FROM segments WHERE workspace_id = ? AND slug = ?",
    ctx.workspaceId,
    cleanSlug,
  );
  const finalId = actual ? actual.id : id;
  ctx.segmentBySlug.set(cleanSlug, finalId);
  return finalId;
}

function upsertClaim(ctx: WorkspaceContext, input: ClaimUpsertInput): void {
  const id = deterministicId("clm", `${ctx.slug}:${input.code}`);
  ctx.db
    .prepare(
      `INSERT INTO claims (
        id, workspace_id, code, polarity, category, status, text, pattern_regex,
        source_url, evidence_grade, requires_review, expires_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT(workspace_id, code) DO UPDATE SET
        polarity = excluded.polarity,
        category = excluded.category,
        status = excluded.status,
        text = excluded.text,
        pattern_regex = excluded.pattern_regex,
        source_url = COALESCE(excluded.source_url, claims.source_url),
        evidence_grade = excluded.evidence_grade,
        requires_review = excluded.requires_review,
        expires_at = excluded.expires_at,
        updated_at = excluded.updated_at,
        deleted_at = NULL`,
    )
    .run(
      id,
      ctx.workspaceId,
      input.code,
      input.polarity,
      input.category,
      input.status ?? "verified",
      sanitizeMojibake(input.text, ctx.mojibakeSanitized),
      input.patternRegex ?? null,
      input.sourceUrl ?? null,
      input.evidenceGrade ?? "B",
      input.requiresReview ?? "none",
      input.expiresAt ?? null,
      ctx.nowMs,
    );
}

function mergeStringSet(existingJson: string, incoming: readonly string[]): string {
  const set = new Set<string>();
  try {
    const parsed: unknown = JSON.parse(existingJson);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === "string" && item.trim().length > 0) {
          set.add(item.trim());
        }
      }
    }
  } catch {
    set.clear();
  }
  for (const item of incoming) {
    if (item.trim().length > 0) {
      set.add(item.trim());
    }
  }
  return JSON.stringify([...set]);
}

function upsertOrg(ctx: WorkspaceContext, input: OrgMergeInput, aliasKeys: readonly string[] = []): string {
  const cleanName = sanitizeMojibake(input.name, ctx.mojibakeSanitized) || "Unknown Organization";
  const website = input.website ? input.website.trim() : null;
  const domain = normalizeCanonicalOrgDomain(input.domain ?? website);
  const nameKey = normalizeNameKey(cleanName);

  let orgId = domain ? ctx.orgByDomain.get(domain) : undefined;
  if (!orgId && nameKey) {
    orgId = ctx.orgByName.get(nameKey);
  }
  if (!orgId) {
    for (const alias of aliasKeys) {
      const hit = ctx.orgByAliasKey.get(alias);
      if (hit) {
        orgId = hit;
        break;
      }
    }
  }

  const incomingAliases = (input.aliases ?? [])
    .map((a) => sanitizeMojibake(a, ctx.mojibakeSanitized))
    .filter((a) => a.length > 0);
  const incomingSources = (input.sources ?? []).filter((s) => s.trim().length > 0);
  const cleanDossier = input.dossierMd ? sanitizeMojibake(input.dossierMd, ctx.mojibakeSanitized) : null;
  const cleanLocation = input.location ? sanitizeMojibake(input.location, ctx.mojibakeSanitized) : null;

  if (orgId) {
    const existing = queryOne<{
      canonical_domain: string | null;
      website: string | null;
      location: string | null;
      size_band: string | null;
      aliases_json: string;
      sources_json: string;
      dossier_md: string | null;
      external_ids_json: string;
      custom_json: string;
    }>(
      ctx.db,
      `SELECT canonical_domain, website, location, size_band, aliases_json, sources_json, dossier_md, external_ids_json, custom_json
       FROM orgs WHERE id = ?`,
      orgId,
    );
    if (existing) {
      let nextDomain = existing.canonical_domain;
      if (!nextDomain && domain && !ctx.orgByDomain.has(domain)) {
        nextDomain = domain;
        ctx.orgByDomain.set(domain, orgId);
      }
      const mergedCustom = { ...parseJsonObject(existing.custom_json), ...(input.custom ?? {}) };
      const mergedExt = { ...parseJsonObject(existing.external_ids_json), ...(input.externalIds ?? {}) };
      const nextDossier =
        cleanDossier && (!existing.dossier_md || cleanDossier.length > existing.dossier_md.length)
          ? cleanDossier
          : existing.dossier_md;
      ctx.db
        .prepare(
          `UPDATE orgs SET
            canonical_domain = ?,
            website = COALESCE(website, ?),
            location = COALESCE(location, ?),
            size_band = COALESCE(size_band, ?),
            aliases_json = ?,
            sources_json = ?,
            dossier_md = ?,
            external_ids_json = ?,
            custom_json = ?,
            updated_at = ?,
            deleted_at = NULL
           WHERE id = ?`,
        )
        .run(
          nextDomain,
          website,
          cleanLocation,
          input.sizeBand ?? null,
          mergeStringSet(existing.aliases_json, incomingAliases),
          mergeStringSet(existing.sources_json, incomingSources),
          nextDossier,
          JSON.stringify(mergedExt),
          JSON.stringify(mergedCustom),
          ctx.nowMs,
          orgId,
        );
    }
  } else {
    const seed = domain ? `${ctx.slug}:dom:${domain}` : `${ctx.slug}:name:${nameKey || cleanName}`;
    orgId = deterministicId("org", seed);
    ctx.db
      .prepare(
        `INSERT INTO orgs (
          id, workspace_id, canonical_domain, name, aliases_json, kind, website, location, size_band,
          external_ids_json, sources_json, dossier_md, custom_json, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          website = COALESCE(orgs.website, excluded.website),
          location = COALESCE(orgs.location, excluded.location),
          dossier_md = COALESCE(orgs.dossier_md, excluded.dossier_md),
          updated_at = excluded.updated_at,
          deleted_at = NULL`,
      )
      .run(
        orgId,
        ctx.workspaceId,
        domain,
        cleanName,
        JSON.stringify([...new Set(incomingAliases)]),
        input.kind ?? "company",
        website,
        cleanLocation,
        input.sizeBand ?? null,
        JSON.stringify(input.externalIds ?? {}),
        JSON.stringify([...new Set(incomingSources)]),
        cleanDossier,
        JSON.stringify(input.custom ?? {}),
        ctx.nowMs,
      );
    if (domain) {
      ctx.orgByDomain.set(domain, orgId);
    }
    if (nameKey) {
      ctx.orgByName.set(nameKey, orgId);
    }
  }

  for (const alias of aliasKeys) {
    if (alias) {
      ctx.orgByAliasKey.set(alias, orgId);
    }
  }
  return orgId;
}

function chooseHigherReadiness(a: string, b: string): string {
  const rankA = READINESS_RANK[a] ?? 0;
  const rankB = READINESS_RANK[b] ?? 0;
  return rankB > rankA ? b : a;
}

function normalizeEmailStatus(raw: string | undefined): string {
  const allowed = new Set([
    "unknown",
    "published",
    "vendor_verified",
    "inferred_only",
    "catch_all_unverified",
    "risky",
    "invalid",
    "bounced",
    "withheld",
  ]);
  if (!raw) {
    return "unknown";
  }
  if (allowed.has(raw)) {
    return raw;
  }
  if (raw === "not_found" || raw === "not_checked") {
    return "unknown";
  }
  return "unknown";
}

function upsertContact(ctx: WorkspaceContext, input: ContactMergeInput): string {
  const cleanName = sanitizeMojibake(input.name, ctx.mojibakeSanitized) || "Unknown Contact";
  const cleanTitle = input.title ? sanitizeMojibake(input.title, ctx.mojibakeSanitized) : null;
  const email = normalizeEmailAddress(input.email);
  const inferredEmail = normalizeEmailAddress(input.inferredEmail);
  const nameKey = normalizeNameKey(cleanName);
  const orgNameKey = `${input.orgId ?? "_"}::${nameKey}`;

  let contactId = email ? ctx.contactByEmail.get(email) : undefined;
  if (!contactId && nameKey) {
    contactId = ctx.contactByOrgName.get(orgNameKey);
  }

  const holds = [...new Set((input.holds ?? []).map((h) => h.trim()).filter((h) => h.length > 0))];
  const phones = [...new Set((input.phones ?? []).map((p) => p.trim()).filter((p) => p.length > 0))];
  const restriction = input.restriction && input.restriction !== "none" ? input.restriction : "none";
  const readiness =
    restriction !== "none"
      ? "fenced"
      : input.readiness ??
        (holds.length > 0 ? "held" : email ? "ready" : "held");

  if (contactId) {
    const existing = queryOne<{
      org_id: string | null;
      name: string;
      title: string | null;
      email: string | null;
      email_status: string;
      inferred_email: string | null;
      catch_all: number;
      phones_json: string;
      linkedin_url: string | null;
      x_handle: string | null;
      profiles_json: string;
      timezone: string | null;
      readiness: string;
      holds_json: string;
      restriction: string;
      custom_json: string;
    }>(
      ctx.db,
      `SELECT org_id, name, title, email, email_status, inferred_email, catch_all, phones_json, linkedin_url,
              x_handle, profiles_json, timezone, readiness, holds_json, restriction, custom_json
       FROM contacts WHERE id = ?`,
      contactId,
    );
    if (existing) {
      let nextEmail = existing.email;
      if (!nextEmail && email && !ctx.contactByEmail.has(email)) {
        nextEmail = email;
        ctx.contactByEmail.set(email, contactId);
      }
      const nextRestriction = existing.restriction !== "none" ? existing.restriction : restriction;
      const nextReadiness =
        nextRestriction !== "none" ? "fenced" : chooseHigherReadiness(existing.readiness, readiness);
      const nextHolds = nextReadiness === "ready" ? "[]" : mergeStringSet(existing.holds_json, holds);
      const mergedProfiles = { ...parseJsonObject(existing.profiles_json), ...(input.profiles ?? {}) };
      const mergedCustom = { ...parseJsonObject(existing.custom_json), ...(input.custom ?? {}) };
      const betterName =
        existing.name.includes("?") || cleanName.length > existing.name.length ? cleanName : existing.name;
      ctx.db
        .prepare(
          `UPDATE contacts SET
            org_id = COALESCE(org_id, ?),
            name = ?,
            title = COALESCE(title, ?),
            email = ?,
            email_status = CASE WHEN email_status = 'unknown' THEN ? ELSE email_status END,
            inferred_email = COALESCE(inferred_email, ?),
            catch_all = CASE WHEN catch_all = 1 OR ? = 1 THEN 1 ELSE 0 END,
            phones_json = ?,
            linkedin_url = COALESCE(linkedin_url, ?),
            x_handle = COALESCE(x_handle, ?),
            profiles_json = ?,
            timezone = COALESCE(timezone, ?),
            readiness = ?,
            holds_json = ?,
            restriction = ?,
            custom_json = ?,
            updated_at = ?,
            deleted_at = NULL
           WHERE id = ?`,
        )
        .run(
          input.orgId,
          betterName,
          cleanTitle,
          nextEmail,
          normalizeEmailStatus(input.emailStatus),
          inferredEmail,
          input.catchAll ? 1 : 0,
          mergeStringSet(existing.phones_json, phones),
          input.linkedinUrl ?? null,
          input.xHandle ?? null,
          JSON.stringify(mergedProfiles),
          input.timezone ?? null,
          nextReadiness,
          nextHolds,
          nextRestriction,
          JSON.stringify(mergedCustom),
          ctx.nowMs,
          contactId,
        );
    }
    return contactId;
  }

  const seed = email ? `${ctx.slug}:email:${email}` : `${ctx.slug}:contact:${orgNameKey}`;
  contactId = deterministicId("cnt", seed);
  ctx.db
    .prepare(
      `INSERT INTO contacts (
        id, workspace_id, org_id, name, title, role, line_level, email, email_status, inferred_email,
        catch_all, phones_json, linkedin_url, x_handle, profiles_json, timezone, readiness, holds_json,
        restriction, source_observed_at, custom_json, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        title = COALESCE(contacts.title, excluded.title),
        email = COALESCE(contacts.email, excluded.email),
        readiness = CASE WHEN contacts.readiness = 'fenced' OR excluded.readiness = 'fenced' THEN 'fenced' ELSE excluded.readiness END,
        holds_json = excluded.holds_json,
        updated_at = excluded.updated_at,
        deleted_at = NULL`,
    )
    .run(
      contactId,
      ctx.workspaceId,
      input.orgId,
      cleanName,
      cleanTitle,
      input.role ?? "buyer",
      input.lineLevel ?? null,
      email,
      normalizeEmailStatus(input.emailStatus),
      inferredEmail,
      input.catchAll ? 1 : 0,
      JSON.stringify(phones),
      input.linkedinUrl ?? null,
      input.xHandle ?? null,
      JSON.stringify(input.profiles ?? {}),
      input.timezone ?? null,
      readiness,
      JSON.stringify(holds),
      restriction,
      input.sourceObservedAt ?? null,
      JSON.stringify(input.custom ?? {}),
      ctx.nowMs,
    );
  if (email) {
    ctx.contactByEmail.set(email, contactId);
  }
  if (nameKey) {
    ctx.contactByOrgName.set(orgNameKey, contactId);
  }
  return contactId;
}

function upsertPipelineEntry(ctx: WorkspaceContext, input: EntryUpsertInput): string {
  const id = deterministicId("ent", `${ctx.slug}:${input.pipelineSlug}:${input.key}`);
  const cleanTitle = sanitizeMojibake(input.title, ctx.mojibakeSanitized) || input.key;
  const cleanNotes = input.notesMd ? sanitizeMojibake(input.notesMd, ctx.mojibakeSanitized) : null;
  const cleanNext = input.nextStep ? sanitizeMojibake(input.nextStep, ctx.mojibakeSanitized) : null;
  ctx.db
    .prepare(
      `INSERT INTO pipeline_entries (
        id, workspace_id, pipeline_slug, segment_id, org_id, contact_id, title, stage, stage_type,
        priority, score, value_cents, currency, owner_id, eligibility_verdict, deadline_at,
        next_step, next_action_on, qualification_json, notes_md, custom_json, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'USD', ?, ?, ?, ?, ?, '{}', ?, ?, ?, NULL)
      ON CONFLICT(id) DO UPDATE SET
        segment_id = COALESCE(excluded.segment_id, pipeline_entries.segment_id),
        org_id = COALESCE(excluded.org_id, pipeline_entries.org_id),
        contact_id = COALESCE(excluded.contact_id, pipeline_entries.contact_id),
        title = excluded.title,
        stage = excluded.stage,
        stage_type = excluded.stage_type,
        priority = excluded.priority,
        score = MAX(pipeline_entries.score, excluded.score),
        value_cents = MAX(pipeline_entries.value_cents, excluded.value_cents),
        owner_id = COALESCE(excluded.owner_id, pipeline_entries.owner_id),
        deadline_at = COALESCE(excluded.deadline_at, pipeline_entries.deadline_at),
        next_step = COALESCE(excluded.next_step, pipeline_entries.next_step),
        notes_md = COALESCE(excluded.notes_md, pipeline_entries.notes_md),
        updated_at = excluded.updated_at,
        deleted_at = NULL`,
    )
    .run(
      id,
      ctx.workspaceId,
      input.pipelineSlug,
      input.segmentId ?? null,
      input.orgId ?? null,
      input.contactId ?? null,
      cleanTitle,
      input.stage,
      input.stageType ?? "open",
      input.priority ?? "P2",
      Math.max(0, Math.round(input.score ?? 0)),
      Math.max(0, Math.round(input.valueCents ?? 0)),
      input.ownerId ?? null,
      input.eligibilityVerdict ?? null,
      input.deadlineAt ?? null,
      cleanNext,
      input.nextActionOn ?? null,
      cleanNotes,
      JSON.stringify(input.custom ?? {}),
      ctx.nowMs,
    );
  return id;
}

function upsertSignal(ctx: WorkspaceContext, input: SignalUpsertInput): string {
  const id = deterministicId("sig", `${ctx.slug}:${input.sourceAdapter}:${input.externalId}`);
  const cleanSummary = sanitizeMojibake(input.summary, ctx.mojibakeSanitized);
  ctx.db
    .prepare(
      `INSERT INTO signals (
        id, workspace_id, pipeline_slug, org_id, contact_id, segment_id, kind, lane, tier, score,
        source_adapter, external_id, source_url, repeat_query, summary, evidence_json, status,
        observed_at, expires_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT(workspace_id, source_adapter, external_id) WHERE external_id IS NOT NULL DO UPDATE SET
        pipeline_slug = excluded.pipeline_slug,
        org_id = COALESCE(excluded.org_id, signals.org_id),
        segment_id = COALESCE(excluded.segment_id, signals.segment_id),
        kind = excluded.kind,
        lane = excluded.lane,
        tier = excluded.tier,
        score = excluded.score,
        source_url = COALESCE(excluded.source_url, signals.source_url),
        summary = excluded.summary,
        evidence_json = excluded.evidence_json,
        expires_at = COALESCE(excluded.expires_at, signals.expires_at),
        updated_at = excluded.updated_at,
        deleted_at = NULL`,
    )
    .run(
      id,
      ctx.workspaceId,
      input.pipelineSlug,
      input.orgId ?? null,
      input.contactId ?? null,
      input.segmentId ?? null,
      input.kind,
      input.lane ?? "trigger",
      input.tier ?? "warm",
      Math.max(0, Math.min(100, Math.round(input.score ?? 65))),
      input.sourceAdapter,
      input.externalId,
      input.sourceUrl ?? null,
      input.repeatQuery ?? null,
      cleanSummary,
      JSON.stringify(input.evidence ?? {}),
      input.status ?? "new",
      input.observedAt,
      input.expiresAt ?? null,
      ctx.nowMs,
    );
  return id;
}

function loadWorkspaceClaims(ctx: WorkspaceContext): ClaimRow[] {
  return queryAll<ClaimRow>(
    ctx.db,
    "SELECT * FROM claims WHERE workspace_id = ? AND deleted_at IS NULL",
    ctx.workspaceId,
  );
}

function upsertDraft(ctx: WorkspaceContext, claims: readonly ClaimRow[], input: DraftUpsertInput): string {
  const id = deterministicId("drf", `${ctx.slug}:${input.key}`);
  const cleanSubject = input.subject ? sanitizeMojibake(input.subject, ctx.mojibakeSanitized) : null;
  const cleanBody = sanitizeMojibake(input.body, ctx.mojibakeSanitized);
  const copyHash = computeCopySha256(cleanSubject, cleanBody);
  const lint = lintCopyAgainstClaims(`${cleanSubject ?? ""}\n${cleanBody}`, claims, claims.length > 0);
  ctx.db
    .prepare(
      `INSERT INTO outreach_drafts (
        id, workspace_id, pipeline_slug, segment_id, org_id, contact_id, signal_id, sequence_key,
        touch_number, cadence_mode, channel, copy_variant, subject, body, claim_citations_json,
        lint_status, lint_findings_json, copy_sha256, status, approval_token_sig, approved_by,
        approved_at, scheduled_for, created_by, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'single_touch', ?, 'A', ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, NULL)
      ON CONFLICT(id) DO UPDATE SET
        pipeline_slug = excluded.pipeline_slug,
        segment_id = COALESCE(excluded.segment_id, outreach_drafts.segment_id),
        org_id = COALESCE(excluded.org_id, outreach_drafts.org_id),
        contact_id = COALESCE(excluded.contact_id, outreach_drafts.contact_id),
        subject = excluded.subject,
        body = excluded.body,
        claim_citations_json = excluded.claim_citations_json,
        lint_status = excluded.lint_status,
        lint_findings_json = excluded.lint_findings_json,
        copy_sha256 = excluded.copy_sha256,
        updated_at = excluded.updated_at,
        deleted_at = NULL`,
    )
    .run(
      id,
      ctx.workspaceId,
      input.pipelineSlug,
      input.segmentId ?? null,
      input.orgId ?? null,
      input.contactId ?? null,
      input.signalId ?? null,
      input.sequenceKey ?? null,
      input.touchNumber ?? 1,
      input.channel,
      cleanSubject,
      cleanBody,
      JSON.stringify(lint.citations),
      lint.status,
      JSON.stringify(lint.findings),
      copyHash,
      input.status ?? "pending_approval",
      input.scheduledFor ?? null,
      input.createdBy ?? "ingest-repos",
      ctx.nowMs,
    );
  return id;
}

function upsertContentItem(ctx: WorkspaceContext, claims: readonly ClaimRow[], input: ContentUpsertInput): string {
  const id = deterministicId("cnti", `${ctx.slug}:${input.key}`);
  const cleanTitle = input.title ? sanitizeMojibake(input.title, ctx.mojibakeSanitized) : null;
  const cleanBody = sanitizeMojibake(input.bodyMd, ctx.mojibakeSanitized);
  const cleanReply = input.firstReplyMd ? sanitizeMojibake(input.firstReplyMd, ctx.mojibakeSanitized) : null;
  const lint = lintCopyAgainstClaims(`${cleanTitle ?? ""}\n${cleanBody}\n${cleanReply ?? ""}`, claims, claims.length > 0);
  ctx.db
    .prepare(
      `INSERT INTO content_items (
        id, workspace_id, pipeline_slug, segment_id, account_handle, platform, format, topic_pillar,
        title, body_md, first_reply_md, claim_citations_json, lint_status, lint_findings_json,
        status, created_by, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT(id) DO UPDATE SET
        pipeline_slug = excluded.pipeline_slug,
        title = excluded.title,
        body_md = excluded.body_md,
        first_reply_md = excluded.first_reply_md,
        claim_citations_json = excluded.claim_citations_json,
        lint_status = excluded.lint_status,
        lint_findings_json = excluded.lint_findings_json,
        updated_at = excluded.updated_at,
        deleted_at = NULL`,
    )
    .run(
      id,
      ctx.workspaceId,
      input.pipelineSlug,
      input.segmentId ?? null,
      input.accountHandle,
      input.platform,
      input.format,
      input.topicPillar ?? null,
      cleanTitle,
      cleanBody,
      cleanReply,
      JSON.stringify(lint.citations),
      lint.status,
      JSON.stringify(lint.findings),
      input.status ?? "draft",
      input.createdBy ?? "ingest-repos",
      ctx.nowMs,
    );
  return id;
}

function addSuppression(
  db: DatabaseSync,
  sourceWorkspaceId: string,
  target: string,
  kind: "email" | "domain" | "handle" | "phone",
  reason: "stop" | "unsubscribe" | "bounce_hard" | "do_not_contact" | "gdpr_forget" | "competitor_conflict",
  nowMs: number,
): void {
  const cleaned = target.trim().toLowerCase();
  if (!cleaned) {
    return;
  }
  const digest = hashSuppressionTarget(cleaned, kind);
  const hint = reason === "gdpr_forget" ? null : `${cleaned.slice(0, Math.min(6, cleaned.length))}***`;
  db.prepare(
    `INSERT OR IGNORE INTO suppressions (
      digest, scope, kind, reason, value_hint, source_workspace_id, created_by, created_at
    ) VALUES (?, 'global', ?, ?, ?, ?, 'ingest-repos', ?)`,
  ).run(digest, kind, reason, hint, sourceWorkspaceId, nowMs);
}

function applyGlobalSuppressionsToContacts(db: DatabaseSync, nowMs: number): void {
  const suppressions = queryAll<{ digest: string; kind: string; reason: string }>(
    db,
    "SELECT digest, kind, reason FROM suppressions",
  );
  if (suppressions.length === 0) {
    return;
  }
  const reasonByDigest = new Map<string, string>();
  for (const sup of suppressions) {
    reasonByDigest.set(sup.digest, sup.reason);
  }
  const contacts = queryAll<{
    id: string;
    email: string | null;
    x_handle: string | null;
    canonical_domain: string | null;
    readiness: string;
  }>(
    db,
    `SELECT c.id, c.email, c.x_handle, o.canonical_domain, c.readiness
     FROM contacts c
     LEFT JOIN orgs o ON o.id = c.org_id
     WHERE c.deleted_at IS NULL`,
  );
  const fenceStmt = db.prepare(
    "UPDATE contacts SET readiness = 'fenced', restriction = ?, updated_at = ? WHERE id = ?",
  );
  for (const row of contacts) {
    if (row.readiness === "fenced") {
      continue;
    }
    let matchedReason: string | undefined;
    if (row.email) {
      matchedReason = reasonByDigest.get(hashSuppressionTarget(row.email, "email"));
      if (!matchedReason) {
        const emailDom = row.email.split("@")[1];
        if (emailDom) {
          matchedReason = reasonByDigest.get(hashSuppressionTarget(emailDom, "domain"));
        }
      }
    }
    if (!matchedReason && row.canonical_domain) {
      matchedReason = reasonByDigest.get(hashSuppressionTarget(row.canonical_domain, "domain"));
    }
    if (!matchedReason && row.x_handle) {
      matchedReason = reasonByDigest.get(hashSuppressionTarget(row.x_handle, "handle"));
    }
    if (matchedReason) {
      fenceStmt.run(matchedReason, nowMs, row.id);
    }
  }
}

function rebuildWorkspaceFts(db: DatabaseSync, workspaceId: string): void {
  db.prepare("DELETE FROM fts_entities WHERE workspace_id = ?").run(workspaceId);
  db.prepare(
    `INSERT INTO fts_entities (workspace_id, entity_type, entity_id, title, body)
     SELECT workspace_id, 'org', id, name,
            COALESCE(canonical_domain, '') || ' ' || COALESCE(location, '') || ' ' || COALESCE(dossier_md, '')
     FROM orgs WHERE workspace_id = ? AND deleted_at IS NULL`,
  ).run(workspaceId);
  db.prepare(
    `INSERT INTO fts_entities (workspace_id, entity_type, entity_id, title, body)
     SELECT workspace_id, 'contact', id, name,
            COALESCE(title, '') || ' ' || COALESCE(email, '') || ' ' || COALESCE(x_handle, '')
     FROM contacts WHERE workspace_id = ? AND deleted_at IS NULL`,
  ).run(workspaceId);
  db.prepare(
    `INSERT INTO fts_entities (workspace_id, entity_type, entity_id, title, body)
     SELECT workspace_id, 'segment', id, name,
            pipeline_slug || ' ' || status || ' ' || COALESCE(ignored_reason, '')
     FROM segments WHERE workspace_id = ? AND deleted_at IS NULL`,
  ).run(workspaceId);
  db.prepare(
    `INSERT INTO fts_entities (workspace_id, entity_type, entity_id, title, body)
     SELECT workspace_id, 'claim', id, code, text
     FROM claims WHERE workspace_id = ? AND deleted_at IS NULL`,
  ).run(workspaceId);
  db.prepare(
    `INSERT INTO fts_entities (workspace_id, entity_type, entity_id, title, body)
     SELECT workspace_id, 'signal', id, kind, summary
     FROM signals WHERE workspace_id = ? AND deleted_at IS NULL`,
  ).run(workspaceId);
}

function loadV1DocsByScope(v1DbPath: string | undefined): Map<string, V1DocRow[]> {
  const byScope = new Map<string, V1DocRow[]>();
  if (!v1DbPath || !existsSync(v1DbPath)) {
    return byScope;
  }
  const source = new DatabaseSync(v1DbPath, { readOnly: true });
  try {
    const hasDocs = queryOne<{ name: string }>(
      source,
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'documents'",
    );
    if (!hasDocs) {
      return byScope;
    }
    const rows = queryAll<V1DocRow>(
      source,
      `SELECT scope, collection, key, data FROM documents
       WHERE collection NOT IN ('crm-route', 'library-import', 'crm-import', 'crm-definition', 'alias', 'mode')`,
    );
    for (const row of rows) {
      const list = byScope.get(row.scope) ?? [];
      list.push(row);
      byScope.set(row.scope, list);
    }
  } finally {
    source.close();
  }
  return byScope;
}

function mapAlphaComputePipeline(raw: string): string {
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === "gpu_sales" || cleaned === "gpu-sales") {
    return "gpu-sales";
  }
  if (cleaned === "confidential_compute" || cleaned === "confidential-compute") {
    return "confidential-compute";
  }
  if (cleaned === "capital") {
    return "capital";
  }
  if (cleaned === "events") {
    return "events";
  }
  return slugify(cleaned);
}

function normalizeStageType(stage: string): "open" | "won" | "lost" | "parked" {
  const lower = stage.toLowerCase();
  if (lower.includes("won") || lower.includes("committed") || lower.includes("closed_won") || lower.includes("awarded")) {
    return "won";
  }
  if (lower.includes("lost") || lower.includes("passed") || lower.includes("rejected")) {
    return "lost";
  }
  if (lower.includes("defer") || lower.includes("park") || lower.includes("hold") || lower.includes("skip")) {
    return "parked";
  }
  return "open";
}

function ingestAlphaComputeClaims(ctx: WorkspaceContext): ClaimRow[] {
  const acClaims: ClaimUpsertInput[] = [
    {
      code: "AC-S1",
      polarity: "say",
      category: "inventory",
      text: "ALPHA-04 offers 128 air-cooled NVIDIA B300 nodes (8 GPUs each, RoCE) in Texas (2.5 MW), opening early Q1 2027, bare metal or managed.",
      sourceUrl: "https://www.alphacompute.ai/inventory",
      evidenceGrade: "A",
      requiresReview: "none",
    },
    {
      code: "AC-S2",
      polarity: "say",
      category: "inventory",
      text: "GB300 clusters/nodes are open for quoting, Vera Rubin is open for pre-order targeting summer 2027, and 8 MW reserved power in Vietnam is open for built-to-order deployments.",
      sourceUrl: "https://www.alphacompute.ai/inventory",
      evidenceGrade: "A",
    },
    {
      code: "AC-S3",
      polarity: "say",
      category: "confidential_compute",
      text: "Public Enclave demo runs live on B200 with AMD SEV-SNP, Intel TDX, and NVIDIA confidential computing mode with buyer-verifiable hardware attestation.",
      sourceUrl: "https://www.alphacompute.ai/enclave",
      evidenceGrade: "A",
    },
    {
      code: "AC-S4",
      polarity: "say",
      category: "confidential_compute",
      text: "Alpha Compute joined the board of the Confidential Computing Consortium in October 2026; dedicated single-tenant clusters with known building and jurisdiction.",
      sourceUrl: "https://www.alphacompute.ai/press-releases",
      evidenceGrade: "A",
    },
    {
      code: "AC-D1",
      polarity: "dont_say",
      category: "inventory",
      text: "Do not represent contracted clusters ALPHA-01, ALPHA-02, or ALPHA-03 as available stock.",
      patternRegex: "\\bALPHA-0[123]\\b[^.\\n]{0,60}\\b(available|open stock|ready to rent|in stock)\\b",
      evidenceGrade: "A",
    },
    {
      code: "AC-D2",
      polarity: "dont_say",
      category: "pricing",
      text: "Do not quote prices, discounts, or percentage savings before operations confirms inventory and pricing.",
      patternRegex: "\\b(guaranteed\\s+(discount|saving)|save\\s+\\d+%|cheaper\\s+than\\s+AWS)\\b",
      requiresReview: "founder",
      evidenceGrade: "A",
    },
    {
      code: "AC-D3",
      polarity: "dont_say",
      category: "security",
      text: "Do not promise SOC 2 Type II, HIPAA BAA, HITRUST, FedRAMP, or CMMC certification until security confirms status.",
      patternRegex: "\\b(SOC\\s*2\\s*Type\\s*II\\s+certified|HIPAA\\s+certified|FedRAMP\\s+authorized|CMMC\\s+certified)\\b",
      requiresReview: "legal",
      evidenceGrade: "A",
    },
    {
      code: "AC-D4",
      polarity: "dont_say",
      category: "capital",
      text: "Require CFO and securities counsel clearance before making capital offer terms or return promises.",
      patternRegex: "\\b(guaranteed\\s+(yield|return|IRR)|risk[- ]free\\s+SPV)\\b",
      requiresReview: "legal",
      evidenceGrade: "A",
    },
  ];
  for (const claim of acClaims) {
    upsertClaim(ctx, claim);
  }
  return loadWorkspaceClaims(ctx);
}

function ingestAlphaComputeCompaniesAndDeals(
  ctx: WorkspaceContext,
  repoDir: string,
  v1Docs: readonly V1DocRow[],
): string {
  const segmentTrackVotes = new Map<string, Map<string, number>>();
  const companiesDir = join(repoDir, "data", "companies");
  const companyPayloads: JsonObject[] = [];

  if (existsSync(companiesDir)) {
    for (const file of readdirSync(companiesDir).sort()) {
      if (!file.endsWith(".json")) {
        continue;
      }
      const parsed = readJsonFile(join(companiesDir, file));
      if (isJsonObject(parsed)) {
        companyPayloads.push(parsed);
      }
    }
  }
  for (const doc of v1Docs) {
    if (doc.collection !== "crm-company") {
      continue;
    }
    const parsed = parseJsonObject(doc.data);
    const inner = readObject(parsed, "data");
    if (Object.keys(inner).length > 0) {
      companyPayloads.push(inner);
    }
  }

  for (const comp of companyPayloads) {
    const segName = readNonEmptyString(comp, "segment") ?? "General Enterprise";
    const pipes = readObject(comp, "pipelines");
    const counts = segmentTrackVotes.get(segName) ?? new Map<string, number>();
    for (const pipeKey of Object.keys(pipes)) {
      const mapped = mapAlphaComputePipeline(pipeKey);
      counts.set(mapped, (counts.get(mapped) ?? 0) + 1);
    }
    segmentTrackVotes.set(segName, counts);
  }

  for (const [segName, votes] of segmentTrackVotes.entries()) {
    let primaryTrack = "gpu-sales";
    let bestCount = -1;
    if (segName.toLowerCase().includes("investor") || segName.toLowerCase().includes("lender")) {
      primaryTrack = "capital";
    } else if (
      segName.toLowerCase().includes("security") ||
      segName.toLowerCase().includes("confidential") ||
      segName.toLowerCase().includes("government")
    ) {
      primaryTrack = "confidential-compute";
    } else {
      for (const [track, cnt] of votes.entries()) {
        if (cnt > bestCount) {
          bestCount = cnt;
          primaryTrack = track;
        }
      }
    }
    upsertSegment(ctx, {
      slug: segName,
      name: segName,
      pipelineSlug: primaryTrack,
      status: "active",
      icp: { source: "alphacompute-sales/data/companies" },
    });
  }
  const eventsSegId = upsertSegment(ctx, {
    slug: "2027-events-summits",
    name: "2027 GPU, Security & Capital Events",
    pipelineSlug: "events",
    status: "active",
    icp: { focus: "Confirmed 2027 infrastructure, confidential compute and capital conferences" },
  });

  const seenCompanyIds = new Set<string>();
  for (const comp of companyPayloads) {
    const compId = readNonEmptyString(comp, "id") ?? "";
    if (compId && seenCompanyIds.has(compId)) {
      continue;
    }
    if (compId) {
      seenCompanyIds.add(compId);
    }
    const name = readNonEmptyString(comp, "name") ?? compId;
    if (!name) {
      continue;
    }
    const website = readNonEmptyString(comp, "website") ?? null;
    const emailDomains = readStringArray(comp, "email_domains");
    const domain = normalizeCanonicalOrgDomain(website) ?? normalizeCanonicalOrgDomain(emailDomains[0]);
    const segName = readNonEmptyString(comp, "segment") ?? "General Enterprise";
    const segId = ctx.segmentBySlug.get(slugify(segName)) ?? null;
    const orgId = upsertOrg(
      ctx,
      {
        name,
        domain,
        website,
        kind: segName.toLowerCase().includes("investor") ? "investor" : "company",
        location: readNonEmptyString(comp, "country") ?? null,
        aliases: readStringArray(comp, "aliases"),
        dossierMd: readNonEmptyString(comp, "description") ?? null,
        custom: {
          segment: segName,
          industry: readNonEmptyString(comp, "industry") ?? null,
          ticker: readNonEmptyString(comp, "ticker") ?? null,
        },
        externalIds: compId ? { ac_company_id: compId } : {},
      },
      compId ? [compId] : [],
    );

    const pipes = readObject(comp, "pipelines");
    for (const [pipeKey, rawEntry] of Object.entries(pipes)) {
      if (!isJsonObject(rawEntry)) {
        continue;
      }
      const trackSlug = mapAlphaComputePipeline(pipeKey);
      const stage = readNonEmptyString(rawEntry, "stage") ?? "research";
      const scores = readObject(rawEntry, "scores");
      const rawScore = readNumber(scores, "overall") ?? readNumber(scores, "fit") ?? readNumber(scores, "total") ?? 50;
      const normalizedScore = rawScore <= 10 ? Math.round(rawScore * 10) : Math.min(100, Math.round(rawScore));
      const priority: "P0" | "P1" | "P2" | "P3" =
        normalizedScore >= 85 ? "P0" : normalizedScore >= 70 ? "P1" : normalizedScore >= 50 ? "P2" : "P3";
      upsertPipelineEntry(ctx, {
        key: `${orgId}:${trackSlug}`,
        pipelineSlug: trackSlug,
        segmentId: segId,
        orgId,
        title: name,
        stage,
        stageType: normalizeStageType(stage),
        priority,
        score: normalizedScore,
        ownerId: readNonEmptyString(rawEntry, "owner") ?? null,
        nextStep: readNonEmptyString(rawEntry, "next_action") ?? null,
        notesMd: readNonEmptyString(rawEntry, "close_reason") ?? null,
      });
    }
  }

  const dealsRaw = readJsonFile(join(repoDir, "data", "deals.json"));
  const dealsList: JsonObject[] = [];
  if (Array.isArray(dealsRaw)) {
    for (const item of dealsRaw) {
      if (isJsonObject(item)) {
        dealsList.push(item);
      }
    }
  } else if (isJsonObject(dealsRaw) && Array.isArray(dealsRaw["deals"])) {
    for (const item of dealsRaw["deals"]) {
      if (isJsonObject(item)) {
        dealsList.push(item);
      }
    }
  }
  for (const deal of dealsList) {
    const dealName = readNonEmptyString(deal, "name") ?? "Deal";
    const companyRef = readNonEmptyString(deal, "company_id");
    const orgId =
      (companyRef ? ctx.orgByAliasKey.get(companyRef) : undefined) ??
      ctx.orgByName.get(normalizeNameKey(dealName)) ??
      null;
    const trackSlug = mapAlphaComputePipeline(readNonEmptyString(deal, "pipeline") ?? "capital");
    const stage = readNonEmptyString(deal, "hubspot_stage") ?? "dataroom_dd";
    const numDealId = readNumber(deal, "hubspot_deal_id");
    const strDealId = readNonEmptyString(deal, "hubspot_deal_id");
    const dealId = numDealId !== undefined ? String(numDealId) : (strDealId ?? dealName);
    upsertPipelineEntry(ctx, {
      key: `deal:${dealId}`,
      pipelineSlug: trackSlug,
      orgId,
      title: dealName,
      stage,
      stageType: normalizeStageType(stage),
      priority: "P1",
      score: 75,
      ownerId: readNonEmptyString(deal, "owner") ?? null,
      custom: { hubspot_deal_id: dealId, hubspot_pipeline: readString(deal, "hubspot_pipeline") ?? null },
    });
  }
  return eventsSegId;
}

function ingestAlphaComputeContactsAndDrafts(
  ctx: WorkspaceContext,
  repoDir: string,
  v1Docs: readonly V1DocRow[],
  claims: readonly ClaimRow[],
): void {
  const contactsDir = join(repoDir, "data", "contacts");
  const contactPayloads: JsonObject[] = [];
  if (existsSync(contactsDir)) {
    for (const file of readdirSync(contactsDir).sort()) {
      if (!file.endsWith(".json")) {
        continue;
      }
      const parsed = readJsonFile(join(contactsDir, file));
      if (isJsonObject(parsed)) {
        contactPayloads.push(parsed);
      }
    }
  }
  for (const doc of v1Docs) {
    if (doc.collection !== "crm-contact") {
      continue;
    }
    const parsed = parseJsonObject(doc.data);
    const inner = readObject(parsed, "data");
    if (Object.keys(inner).length > 0) {
      contactPayloads.push(inner);
    }
  }

  const seenContactIds = new Set<string>();
  for (const cont of contactPayloads) {
    const cid = readNonEmptyString(cont, "id") ?? "";
    if (cid && seenContactIds.has(cid)) {
      continue;
    }
    if (cid) {
      seenContactIds.add(cid);
    }
    const compRef = readNonEmptyString(cont, "company_id");
    const email = normalizeEmailAddress(readString(cont, "email"));
    const emailDomain = email ? normalizeCanonicalOrgDomain(email) : null;
    const orgId =
      (compRef ? ctx.orgByAliasKey.get(compRef) : undefined) ??
      (emailDomain ? ctx.orgByDomain.get(emailDomain) : undefined) ??
      null;

    const rawHolds = Array.isArray(cont["holds"]) ? cont["holds"] : [];
    const holdCodes: string[] = [];
    for (const h of rawHolds) {
      if (typeof h === "string" && h.trim().length > 0) {
        holdCodes.push(h.trim());
      } else if (isJsonObject(h)) {
        const code = readNonEmptyString(h, "code") ?? readNonEmptyString(h, "reason");
        if (code) {
          holdCodes.push(code);
        }
      }
    }
    const rawRestriction = cont["restriction"];
    let restriction = "none";
    if (typeof rawRestriction === "string" && rawRestriction.trim().length > 0 && rawRestriction !== "none") {
      restriction = rawRestriction.trim();
    } else if (isJsonObject(rawRestriction)) {
      const rStatus = readNonEmptyString(rawRestriction, "status") ?? readNonEmptyString(rawRestriction, "reason");
      if (rStatus && rStatus !== "none") {
        restriction = rStatus;
      }
    }
    const rawEmailStatus = readNonEmptyString(cont, "email_status") ?? "unknown";
    if (!email && !holdCodes.includes("find_email")) {
      holdCodes.push("find_email");
    }
    const readiness =
      restriction !== "none"
        ? "fenced"
        : holdCodes.length > 0
          ? "held"
          : email && (rawEmailStatus === "vendor_verified" || rawEmailStatus === "published")
            ? "ready"
            : email
              ? "enriching"
              : "held";

    const rawPhones = Array.isArray(cont["phones"]) ? cont["phones"] : [];
    const phones: string[] = [];
    for (const p of rawPhones) {
      if (typeof p === "string") {
        phones.push(p);
      } else if (isJsonObject(p)) {
        const num = readNonEmptyString(p, "number") ?? readNonEmptyString(p, "value");
        if (num) {
          phones.push(num);
        }
      }
    }

    const seniority = readNonEmptyString(cont, "seniority");
    const lineLevel =
      seniority === "c_suite" || seniority === "vp" || seniority === "owner" || seniority === "founder"
        ? "ATL"
        : seniority === "director" || seniority === "manager"
          ? "BTL"
          : null;

    const contactId = upsertContact(ctx, {
      orgId,
      name: readNonEmptyString(cont, "name") ?? cid ?? "Unknown Contact",
      title: readNonEmptyString(cont, "title") ?? null,
      role: "buyer",
      lineLevel,
      email,
      emailStatus: rawEmailStatus,
      inferredEmail: readNonEmptyString(cont, "inferred_email") ?? null,
      catchAll: readBoolean(cont, "catch_all") ?? false,
      phones,
      linkedinUrl: extractLinkedinUrl(readString(cont, "linkedin")),
      timezone: readNonEmptyString(cont, "timezone") ?? null,
      readiness,
      holds: holdCodes,
      restriction,
      sourceObservedAt: readString(cont, "email_checked_at")
        ? parseTimestampMs(cont["email_checked_at"], ctx.nowMs)
        : null,
      custom: { ac_contact_id: cid, seniority: seniority ?? null },
    });

    if (restriction !== "none" && email) {
      addSuppression(ctx.db, ctx.workspaceId, email, "email", "do_not_contact", ctx.nowMs);
    }

    const rawOutreach = Array.isArray(cont["outreach"]) ? cont["outreach"] : [];
    let outIdx = 0;
    for (const item of rawOutreach) {
      if (!isJsonObject(item)) {
        continue;
      }
      outIdx += 1;
      const campaign = readNonEmptyString(item, "campaign") ?? "gpu-intro";
      const trackSlug = campaign.includes("conf")
        ? "confidential-compute"
        : campaign.includes("cap")
          ? "capital"
          : "gpu-sales";
      const outStatus = readNonEmptyString(item, "status") ?? "planned";
      const evidence = readNonEmptyString(item, "evidence") ?? "Assigned to outreach wave; awaiting human approval.";
      const wave = readNumber(item, "wave") ?? 1;
      const contactName = sanitizeMojibake(readNonEmptyString(cont, "name") ?? "there", ctx.mojibakeSanitized);
      const firstName = contactName.split(/\s+/)[0] ?? "there";
      upsertDraft(ctx, claims, {
        key: `${cid || contactId}:out:${campaign}:${outIdx}`,
        pipelineSlug: trackSlug,
        orgId,
        contactId,
        sequenceKey: campaign,
        touchNumber: 1,
        channel: readNonEmptyString(item, "channel") ?? "email",
        subject: `Dedicated B300 GPU capacity — Alpha Compute (Wave ${wave})`,
        body: `Hi ${firstName},\n\nWe have 128 B300 nodes in Texas (ALPHA-04) opening early Q1 2027, bare metal or managed.\n\nContext: ${evidence}\n\nIs capacity, cost, or reliability the main constraint for your next cluster?`,
        status: outStatus === "scheduled" ? "pending_approval" : "draft",
        scheduledFor: item["scheduled_at"] ? parseTimestampMs(item["scheduled_at"], ctx.nowMs) : null,
        createdBy: readNonEmptyString(item, "sender") ?? "ingest-repos",
      });
    }
  }
}

function ingestAlphaComputeEvents(ctx: WorkspaceContext, repoDir: string, eventsSegId: string): void {
  const eventsDir = join(repoDir, "data", "events");
  if (!existsSync(eventsDir)) {
    return;
  }
  for (const file of readdirSync(eventsDir).sort()) {
    if (!file.endsWith(".json")) {
      continue;
    }
    const ev = readJsonFile(join(eventsDir, file));
    if (!isJsonObject(ev)) {
      continue;
    }
    const evId = readNonEmptyString(ev, "id") ?? file.replace(/\.json$/, "");
    const evName = readNonEmptyString(ev, "name") ?? evId;
    const startDate = readNonEmptyString(ev, "start_date");
    const endDate = readNonEmptyString(ev, "end_date");
    const dateStatus = readNonEmptyString(ev, "date_status") ?? "expected";
    const city = readNonEmptyString(ev, "city") ?? "";
    const state = readNonEmptyString(ev, "state") ?? "";
    const loc = [city, state].filter((x) => x.length > 0).join(", ");
    const lines = readStringArray(ev, "lines").map(mapAlphaComputePipeline);
    const why = readNonEmptyString(ev, "why") ?? readNonEmptyString(ev, "audience") ?? "";
    const attendance = readNumber(ev, "attendance");
    const tier: "hot" | "warm" | "watch" =
      dateStatus === "confirmed" && (attendance ?? 0) >= 5000
        ? "hot"
        : dateStatus === "confirmed"
          ? "warm"
          : "watch";
    const expiresAt = startDate ? parseTimestampMs(startDate, ctx.nowMs) : null;
    upsertSignal(ctx, {
      pipelineSlug: "events",
      segmentId: eventsSegId,
      kind: "event_deadline",
      lane: "opening",
      tier,
      score: tier === "hot" ? 88 : tier === "warm" ? 72 : 55,
      sourceAdapter: "alphacompute_events",
      externalId: evId,
      sourceUrl: readNonEmptyString(ev, "website") ?? null,
      summary: `${evName}${startDate ? ` (${startDate})` : ""}${loc ? ` — ${loc}` : ""}${why ? `. ${why.slice(0, 180)}` : ""}`,
      evidence: {
        organizer: readNonEmptyString(ev, "organizer") ?? null,
        start_date: startDate ?? null,
        end_date: endDate ?? null,
        date_status: dateStatus,
        location: loc || null,
        attendance: attendance ?? null,
        lines,
      },
      observedAt: ctx.nowMs,
      expiresAt,
    });
  }
}

function ingestAlphaCompute(
  db: DatabaseSync,
  repoDir: string,
  v1Docs: readonly V1DocRow[],
  nowMs: number,
  mojibakeSanitized: { count: number },
): string {
  const projectJson = readJsonFile(join(repoDir, "autogtm", "projects", "alpha-compute.json"));
  const briefObj = isJsonObject(projectJson) ? projectJson : {};
  const pipelines: PipelineDefinition[] = [
    {
      slug: "gpu-sales",
      name: "GPU Inference & Training",
      status: "active",
      goal: "Close dedicated B200/B300/GB300 GPU clusters for teams with fleets under 2,000 GPUs",
      stages: ["research", "qualified", "outreach", "replied", "meeting", "proposal", "won", "lost"],
    },
    {
      slug: "confidential-compute",
      name: "Confidential Compute",
      status: "active",
      goal: "Convert regulated AI workloads to hardware-attested Enclave (AMD SEV-SNP, Intel TDX, NVIDIA CC)",
      stages: ["research", "qualified", "outreach", "replied", "security_review", "pilot", "won", "lost"],
    },
    {
      slug: "capital",
      name: "Equipment Finance & Capital",
      status: "active",
      goal: "Source GPU hardware debt, SPV & structured finance partners ($10M+ mandate)",
      stages: ["research", "mandate_fit", "intro", "dataroom_dd", "term_sheet", "committed", "deferred"],
    },
    {
      slug: "events",
      name: "2027 Events & CfPs",
      status: "active",
      goal: "Track confirmed 2027 GPU, infra, confidential compute & capital conferences and CfPs",
      stages: ["identified", "evaluating", "registered", "attending", "completed", "passed"],
    },
  ];
  const modules = makeModulesConfig(
    ["signals", "claims", "events", "scoreboard", "multi_pipeline", "sync"],
    { org: "Account", contact: "Contact", entry: "Opportunity" },
    pipelines,
  );
  const ctx = ensureWorkspace(
    db,
    "alpha-compute",
    "Alpha Compute",
    "alphacompute.ai",
    {
      goal: readString(briefObj, "goal") ?? "Dedicated GPU clusters, hardware-attested confidential compute, and equipment finance.",
      voice: readString(briefObj, "voice") ?? "Concise technical briefs. Date every claim and name evidence gaps.",
      audiences: readStringArray(briefObj, "audiences"),
      sourceRepo: repoDir,
    },
    modules,
    nowMs,
    mojibakeSanitized,
  );

  const claims = ingestAlphaComputeClaims(ctx);
  const eventsSegId = ingestAlphaComputeCompaniesAndDeals(ctx, repoDir, v1Docs);
  ingestAlphaComputeContactsAndDrafts(ctx, repoDir, v1Docs, claims);
  ingestAlphaComputeEvents(ctx, repoDir, eventsSegId);
  rebuildWorkspaceFts(db, ctx.workspaceId);
  return ctx.workspaceId;
}

function extractGraceContactFromEngage(
  engage: string,
  orgName: string,
): { name: string; title: string | null; email: string | null; linkedin: string | null } | null {
  const email = normalizeEmailAddress(engage);
  const linkedin = extractLinkedinUrl(engage);
  const parts = engage.split("|").map((p) => p.trim()).filter((p) => p.length > 0);
  const firstPart = parts[0] ?? "";
  if (
    !firstPart ||
    firstPart.startsWith("http") ||
    firstPart.includes("Apply") ||
    firstPart.includes("Ask about") ||
    firstPart.includes("Partnership inquiry") ||
    firstPart.includes("Contact form") ||
    firstPart.length > 75 ||
    firstPart.toLowerCase() === orgName.toLowerCase()
  ) {
    return null;
  }
  const cleanName = firstPart.replace(/,?\s*\b(MD|M\.D\.|PhD|Ph\.D\.?|RN|MBA|MSW|LCSW|MPH|JD|DO|MPA|MHA|PharmD)\b\.?/gi, "").trim();
  if (!/^[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3}$/.test(cleanName)) {
    return null;
  }
  const titlePart = parts[1] && !parts[1].startsWith("http") && !parts[1].includes("@") ? parts[1].slice(0, 140) : null;
  return { name: cleanName, title: titlePart, email, linkedin };
}

function ingestGraceClaimsAndHolds(ctx: WorkspaceContext, repoDir: string): ClaimRow[] {
  const graceClaims: ClaimUpsertInput[] = [
    {
      code: "GR-S1",
      polarity: "say",
      category: "positioning",
      text: "Grace is a smart tablet with a built-in step-by-step helper that guides an aging parent through email, bills, appointments and real websites while she makes every final tap.",
      sourceUrl: "gtm/09-messaging-and-creative/messaging-framework.md",
      evidenceGrade: "A",
    },
    {
      code: "GR-S2",
      polarity: "say",
      category: "safety",
      text: "Grace treats web pages and emails as information, never instructions; Android's vault holds passwords and card numbers never go to Grace or the cloud.",
      sourceUrl: "gtm/09-messaging-and-creative/messaging-framework.md",
      evidenceGrade: "A",
    },
    {
      code: "GR-S3",
      polarity: "say",
      category: "honesty",
      text: "Keep Pilot, In Development (Companion app, bill-pay >25% limits, rides/meds), and Later/Off features strictly labeled; film pilot features working before claiming.",
      sourceUrl: "gtm/09-messaging-and-creative/messaging-framework.md",
      evidenceGrade: "A",
    },
    {
      code: "GR-D1",
      polarity: "dont_say",
      category: "competitive",
      text: "Do not claim 'no competitor sells this', 'no one else does this', 'the only', or 'the first'.",
      patternRegex: "\\b(no competitor sells this|no one else does this|the only tablet|the first tablet)\\b",
      evidenceGrade: "A",
    },
    {
      code: "GR-D2",
      polarity: "dont_say",
      category: "guardrails",
      text: "Do not say 'fully automatic' or 'hands-free payments' — contradicts the own-tap guardrail model.",
      patternRegex: "\\b(fully automatic|hands[- ]free payments?)\\b",
      evidenceGrade: "A",
    },
    {
      code: "GR-D3",
      polarity: "dont_say",
      category: "medical",
      text: "Grace is not a medical device: never claim health monitoring, medication adherence, fall detection, prevents falls, dementia care, or reduces hospitalizations.",
      patternRegex: "\\b(health monitoring|monitors health|medication adherence|fall detection|prevents falls|dementia care|reduces hospitalizations?)\\b",
      requiresReview: "legal",
      evidenceGrade: "A",
    },
    {
      code: "GR-D4",
      polarity: "dont_say",
      category: "ai_companion_law",
      text: "AI-companion law hold (NY GBL Art 47/48, CA SB 243, WA HB 2225, OR SB 1546): do not use 'wellness check-in', 'friendly check-in', 'companion', 'therapy', or 'emotional support'.",
      patternRegex: "\\b(wellness check[- ]ins?|friendly check[- ]ins?|emotional support|AI companion|therapy)\\b",
      requiresReview: "legal",
      evidenceGrade: "A",
    },
    {
      code: "GR-D5",
      polarity: "dont_say",
      category: "substantiation",
      text: "Never guarantee 'scam-proof', 'fraud-proof', 'never get scammed', or 'bank-level security' (FTC substantiation risk).",
      patternRegex: "\\b(scam[- ]proof|fraud[- ]proof|never get scammed|bank[- ]level security)\\b",
      requiresReview: "legal",
      evidenceGrade: "A",
    },
    {
      code: "GR-D6",
      polarity: "dont_say",
      category: "compliance",
      text: "Do not publish 'HIPAA compliant' or 'SOC 2 certified' until audits and executed BAAs exist.",
      patternRegex: "\\b(HIPAA\\s+compliant|SOC\\s*2\\s+certified)\\b",
      requiresReview: "legal",
      evidenceGrade: "A",
    },
  ];
  for (const claim of graceClaims) {
    upsertClaim(ctx, claim);
  }

  const corrections = readCsvFile(join(repoDir, "gtm", "corrections-2026-12-22.csv"));
  let corrIdx = 0;
  for (const row of corrections.slice(0, 25)) {
    const stale = row["stale_claim"] ?? "";
    const correct = row["correct_as_of_2026_12_22"] ?? "";
    if (!correct) {
      continue;
    }
    corrIdx += 1;
    upsertClaim(ctx, {
      code: `GR-L${corrIdx}`,
      polarity: "lesson",
      category: slugify(row["area"] || "correction"),
      status: "verified",
      text: `${stale ? `Corrected (${stale.slice(0, 80)}): ` : ""}${correct.slice(0, 260)}`,
      sourceUrl: extractFirstUrl(row["evidence"]) ?? "gtm/corrections-2026-12-22.csv",
      evidenceGrade: "A",
    });
  }

  const holdsCsv = readCsvFile(join(repoDir, "autogtm", "holds.csv"));
  for (const hold of holdsCsv) {
    const dom = normalizeCanonicalOrgDomain(hold["domain"]);
    const reason = (hold["reason"] ?? "").toLowerCase();
    const isConflict = reason.includes("invested in") || reason.includes("backs ");
    if (dom) {
      addSuppression(
        ctx.db,
        ctx.workspaceId,
        dom,
        "domain",
        isConflict ? "competitor_conflict" : "do_not_contact",
        ctx.nowMs,
      );
    }
  }
  return loadWorkspaceClaims(ctx);
}

function ingestGraceTargets(
  ctx: WorkspaceContext,
  repoDir: string,
  v1GraceDocs: readonly V1DocRow[],
  v1ProgramsDocs: readonly V1DocRow[],
  v1SeedDocs: readonly V1DocRow[],
): void {
  const targetFiles: { file: string; trackSlug: string; v1Fallback: readonly V1DocRow[] }[] = [
    { file: join(repoDir, "autogtm", "build", "targets", "grace.csv"), trackSlug: "direct-sales", v1Fallback: v1GraceDocs },
    { file: join(repoDir, "autogtm", "build", "targets", "grace-programs.csv"), trackSlug: "programs-grants", v1Fallback: v1ProgramsDocs },
    { file: join(repoDir, "autogtm", "build", "targets", "grace-seed.csv"), trackSlug: "seed-fundraise", v1Fallback: v1SeedDocs },
  ];

  for (const spec of targetFiles) {
    const csvRows = readCsvFile(spec.file);
    const items: Record<string, string>[] = [];
    if (csvRows.length > 0) {
      items.push(...csvRows);
    } else {
      for (const doc of spec.v1Fallback) {
        if (doc.collection !== "target-list") {
          continue;
        }
        const parsed = parseJsonObject(doc.data);
        items.push({
          angle: readString(parsed, "angle") ?? "org-buyers",
          source_file: readString(parsed, "sourceFile") ?? "",
          section: readString(parsed, "section") ?? "",
          row_kind: readString(parsed, "rowKind") ?? "",
          name: readString(parsed, "name") ?? doc.key,
          type: readString(parsed, "type") ?? "",
          link: readString(parsed, "link") ?? "",
          reach: readString(parsed, "reach") ?? "",
          date: readString(parsed, "date") ?? "",
          location: readString(parsed, "location") ?? "",
          why: readString(parsed, "why") ?? "",
          engage: readString(parsed, "engage") ?? "",
          priority: readString(parsed, "priority") ?? "P2",
          unverified: readString(parsed, "unverified") ?? "",
        });
      }
    }

    for (const row of items) {
      const name = row["name"] ?? "";
      if (!name) {
        continue;
      }
      const angleSlug = slugify(row["angle"] || (spec.trackSlug === "seed-fundraise" ? "investors" : "org-buyers"));
      let segId = ctx.segmentBySlug.get(angleSlug) ?? null;
      if (!segId) {
        segId = upsertSegment(ctx, {
          slug: angleSlug,
          name: row["angle"] || angleSlug,
          pipelineSlug: spec.trackSlug,
          status: "active",
        });
      }
      const website = extractFirstUrl(row["link"]) ?? (row["link"] || null);
      const kind =
        spec.trackSlug === "seed-fundraise"
          ? "investor"
          : spec.trackSlug === "programs-grants"
            ? "program"
            : "organization";
      const orgId = upsertOrg(ctx, {
        name,
        website,
        kind,
        location: row["location"] || null,
        sizeBand: row["reach"] ? row["reach"].slice(0, 120) : null,
        dossierMd: row["why"] || null,
        sources: row["source_file"] ? [row["source_file"]] : [],
        custom: {
          angle: angleSlug,
          section: row["section"] || null,
          row_kind: row["row_kind"] || null,
          unverified: row["unverified"] || null,
        },
      });

      const prioRaw = (row["priority"] || "P2").toUpperCase();
      const priority: "P0" | "P1" | "P2" | "P3" =
        prioRaw === "P0" || prioRaw === "P1" || prioRaw === "P2" || prioRaw === "P3" ? prioRaw : "P2";
      const score = priority === "P0" ? 90 : priority === "P1" ? 78 : priority === "P2" ? 62 : 45;
      const deadlineAt = row["date"] ? parseTimestampMs(row["date"], ctx.nowMs) : null;

      upsertPipelineEntry(ctx, {
        key: `${orgId}:${spec.trackSlug}:${angleSlug}`,
        pipelineSlug: spec.trackSlug,
        segmentId: segId,
        orgId,
        title: name,
        stage: spec.trackSlug === "programs-grants" ? "identified" : "research",
        stageType: "open",
        priority,
        score,
        deadlineAt,
        nextStep: row["engage"] ? row["engage"].slice(0, 200) : null,
        notesMd: row["why"] || null,
      });

      if (row["engage"]) {
        const extracted = extractGraceContactFromEngage(row["engage"], name);
        if (extracted) {
          const holds: string[] = [];
          if (!extracted.email) {
            holds.push("find_email");
          }
          if (row["unverified"]) {
            holds.push("stale_source");
          }
          upsertContact(ctx, {
            orgId,
            name: extracted.name,
            title: extracted.title,
            role: spec.trackSlug === "seed-fundraise" ? "investor" : "partner",
            email: extracted.email,
            emailStatus: extracted.email ? "published" : "unknown",
            linkedinUrl: extracted.linkedin,
            readiness: holds.length > 0 ? "held" : "ready",
            holds,
          });
        }
      }
    }
  }
}

function ingestGraceProspectsDeadlinesAndDrafts(
  ctx: WorkspaceContext,
  repoDir: string,
  claims: readonly ClaimRow[],
): void {
  const prospectsToCheck = readCsvFile(join(repoDir, "autogtm", "build", "prospects-to-check.csv"));
  for (const row of prospectsToCheck) {
    const fullName = row["Full Name"] ?? "";
    if (!fullName) {
      continue;
    }
    const companyName = row["Company Name"] ?? "";
    const website = extractFirstUrl(row["Website"]) ?? (row["Website"] || null);
    const orgId = companyName
      ? upsertOrg(ctx, {
          name: companyName,
          website,
          sources: row["Source URL"] ? [row["Source URL"]] : [],
        })
      : null;
    const email = normalizeEmailAddress(row["Work Email"]);
    const holds = ["stale_source"];
    if (!email) {
      holds.push("find_email");
    }
    upsertContact(ctx, {
      orgId,
      name: fullName,
      title: row["Title"] || null,
      role: row["Role"] || "partner",
      email,
      emailStatus: email ? "published" : "unknown",
      linkedinUrl: extractLinkedinUrl(row["LinkedIn URL"]),
      timezone: row["Time Zone"] || null,
      readiness: "held",
      holds,
      custom: {
        source_url: row["Source URL"] || null,
        segment: row["Segment"] || null,
        rank: row["rank"] || null,
      },
    });
  }

  const deadlinesCsv = readCsvFile(join(repoDir, "gtm", "deadlines-2027.csv"));
  const programsSegId = ctx.segmentBySlug.get("programs") ?? null;
  let dlIdx = 0;
  for (const row of deadlinesCsv) {
    const target = row["target"] ?? "";
    if (!target) {
      continue;
    }
    dlIdx += 1;
    const dateStr = row["date"] ?? "";
    const kindLabel = row["kind"] ?? "deadline";
    const statusLabel = row["status"] ?? "confirmed";
    const note = row["note"] ?? "";
    const isLaw = kindLabel.toLowerCase().includes("law");
    const expiresAt = dateStr ? parseTimestampMs(dateStr, ctx.nowMs) : null;
    upsertSignal(ctx, {
      pipelineSlug: "programs-grants",
      segmentId: programsSegId,
      kind: isLaw ? "regulatory_deadline" : "event_deadline",
      lane: "opening",
      tier: statusLabel === "confirmed" ? "hot" : "warm",
      score: statusLabel === "confirmed" ? 86 : 68,
      sourceAdapter: "grace_deadlines_2027",
      externalId: `grace-dl-${dlIdx}-${slugify(target).slice(0, 40)}`,
      sourceUrl: extractFirstUrl(row["source"]),
      summary: `${target} (${dateStr}${row["time"] ? ` ${row["time"]}` : ""}) — ${kindLabel}. ${note.slice(0, 180)}`,
      evidence: {
        date: dateStr,
        time: row["time"] || null,
        kind: kindLabel,
        status: statusLabel,
        checked_on: row["checked_on"] || null,
      },
      observedAt: row["checked_on"] ? parseTimestampMs(row["checked_on"], ctx.nowMs) : ctx.nowMs,
      expiresAt,
    });
  }

  const graceStarterDrafts: DraftUpsertInput[] = [
    {
      key: "grace-design-partner-pilot",
      pipelineSlug: "direct-sales",
      segmentId: ctx.segmentBySlug.get("design-partners") ?? null,
      channel: "email",
      subject: "Pilot tablet for older adults who want step-by-step help on real websites",
      body: "Hi there,\n\nWe are piloting Grace, a smart tablet with a built-in step-by-step helper that guides older adults through email, bills, and appointments while they make every final tap.\n\nGrace is not a medical device; we focus on everyday digital tasks with clear family controls.\n\nWould you be open to a 15-minute call to see if a small design-partner pilot fits your residents?",
      status: "pending_approval",
    },
    {
      key: "grace-nia-sbir-aims",
      pipelineSlug: "programs-grants",
      segmentId: programsSegId,
      channel: "email",
      subject: "One-page Specific Aims inquiry — PA-27-100 aging-in-place tablet helper",
      body: "Hello NIA Small Business Programs team,\n\nWe are preparing an application under PA-27-100 for Grace, an assisted smart tablet that guides older adults step-by-step through everyday digital tasks with explicit own-tap confirmation.\n\nMay we share a one-page Specific Aims summary to confirm institute fit ahead of the upcoming receipt date?",
      status: "draft",
    },
    {
      key: "grace-seed-intro",
      pipelineSlug: "seed-fundraise",
      segmentId: ctx.segmentBySlug.get("investors") ?? null,
      channel: "email",
      subject: "Grace — step-by-step AI helper tablet for older adults (seed research)",
      body: "Hi there,\n\nBefore reaching out formally via a warm intro, we are mapping AgeTech seed investors with no competitive tablet conflicts.\n\nGrace guides older adults through everyday digital errands on real websites while keeping final tap approval with the user.\n\nHappy to share our pilot milestones if this aligns with your current thesis.",
      status: "draft",
    },
  ];
  for (const draft of graceStarterDrafts) {
    upsertDraft(ctx, claims, draft);
  }
}

function ingestGrace(
  db: DatabaseSync,
  repoDir: string,
  v1GraceDocs: readonly V1DocRow[],
  v1ProgramsDocs: readonly V1DocRow[],
  v1SeedDocs: readonly V1DocRow[],
  nowMs: number,
  mojibakeSanitized: { count: number },
): string {
  const projectJson = readJsonFile(join(repoDir, "autogtm", "projects", "grace.json"));
  const briefObj = isJsonObject(projectJson) ? projectJson : {};
  const scoreboardRows = readCsvFile(join(repoDir, "gtm", "scoreboard.csv"));
  const pipelines: PipelineDefinition[] = [
    {
      slug: "direct-sales",
      name: "Families & Senior Care Facilities",
      status: "active",
      goal: "Build consented waitlist, design partners, senior living org buyers, newsletters, creators & aging press",
      stages: ["research", "qualified", "outreach", "replied", "pilot", "won", "parked"],
    },
    {
      slug: "programs-grants",
      name: "Grants, Programs & Accelerators",
      status: "active",
      goal: "Submit eligible AgeTech grants (NIA SBIR/STTR), AARP Accelerator, pitch competitions & 2027 events",
      stages: ["identified", "eligibility_check", "drafting", "submitted", "interview", "awarded", "passed"],
    },
    {
      slug: "seed-fundraise",
      name: "Seed Investors & Angels",
      status: "active",
      goal: "Qualify conflict-free AgeTech & consumer hardware seed investors via documented warm intros",
      stages: ["research", "conflict_check", "warm_intro", "pitched", "diligence", "committed", "passed"],
    },
  ];
  const modules = makeModulesConfig(
    ["signals", "claims", "events", "scoreboard", "multi_pipeline", "sync"],
    { org: "Organization", contact: "Contact", entry: "Track Item" },
    pipelines,
  );
  const ctx = ensureWorkspace(
    db,
    "grace",
    "Grace (Senior Care)",
    "graceforseniors.com",
    {
      goal:
        readString(briefObj, "goal") ??
        "Launch a voice-guided smart tablet for older adults with family approval guardrails.",
      voice:
        readString(briefObj, "voice") ??
        "Speak to older adults as decision makers in plain language; avoid fear, condescension, or unverified claims.",
      consolidatedFrom: ["grace", "grace-programs", "grace-seed"],
      scoreboard: {
        source: "gtm/scoreboard.csv",
        goNoGoGates: {
          confirmedLeadsTarget: 500,
          paidVipsTarget: 100,
          maxVipRefundRatePct: 15,
          kickstarterFollowersTarget: 1500,
        },
        recordedWeeks: scoreboardRows.length,
        latestRow: scoreboardRows[scoreboardRows.length - 1] ?? null,
      },
      sourceRepo: repoDir,
    },
    modules,
    nowMs,
    mojibakeSanitized,
  );

  const graceSegmentDefs: { slug: string; name: string; pipelineSlug: string; status: MarketStatus }[] = [
    { slug: "list-owners", name: "Newsletters & Senior Communities", pipelineSlug: "direct-sales", status: "active" },
    { slug: "creators", name: "Caregiving & Aging Creators", pipelineSlug: "direct-sales", status: "active" },
    { slug: "aging-press", name: "Aging & Consumer Tech Press", pipelineSlug: "direct-sales", status: "active" },
    { slug: "design-partners", name: "Design Partner Facilities & Agencies", pipelineSlug: "direct-sales", status: "active" },
    { slug: "channel-partners", name: "Distributors, Pharmacies & Channel Partners", pipelineSlug: "direct-sales", status: "testing" },
    { slug: "org-buyers", name: "Senior Living & Org Bulk Buyers", pipelineSlug: "direct-sales", status: "active" },
    { slug: "programs", name: "Grants, Accelerators & Prizes", pipelineSlug: "programs-grants", status: "active" },
    { slug: "events", name: "2027 AgeTech & Senior Care Events", pipelineSlug: "programs-grants", status: "active" },
    { slug: "investors", name: "AgeTech & Hardware Seed Investors", pipelineSlug: "seed-fundraise", status: "testing" },
  ];
  for (const seg of graceSegmentDefs) {
    upsertSegment(ctx, seg);
  }

  const claims = ingestGraceClaimsAndHolds(ctx, repoDir);
  ingestGraceTargets(ctx, repoDir, v1GraceDocs, v1ProgramsDocs, v1SeedDocs);
  ingestGraceProspectsDeadlinesAndDrafts(ctx, repoDir, claims);
  rebuildWorkspaceFts(db, ctx.workspaceId);
  return ctx.workspaceId;
}

function parseMarkdownClaimsTable(md: string): ClaimUpsertInput[] {
  const results: ClaimUpsertInput[] = [];
  const lines = md.split(/\r?\n/);
  let section: "say" | "dont_say" | "none" = "none";
  let dontIdx = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^##\s+Say\b/i.test(trimmed)) {
      section = "say";
      continue;
    }
    if (/^##\s+Don['’]t\s+say\b/i.test(trimmed)) {
      section = "dont_say";
      continue;
    }
    if (/^##\s+/.test(trimmed)) {
      section = "none";
      continue;
    }
    if (section === "none" || !trimmed.startsWith("|")) {
      continue;
    }
    const cells = trimmed
      .split("|")
      .slice(1, -1)
      .map((c) => c.trim());
    if (cells.length < 3 || cells[0]?.startsWith("---") || cells[0] === "#" || cells[0]?.toLowerCase() === "don't say") {
      continue;
    }
    if (section === "say") {
      const code = cells[0] ?? "";
      const text = cells[1] ?? "";
      const statusCell = (cells[2] ?? "").toLowerCase();
      const sourceCell = cells[3] ?? "";
      if (!code || !text) {
        continue;
      }
      const status: "verified" | "spec" | "unverified" = statusCell.includes("unverified")
        ? "unverified"
        : statusCell.includes("spec")
          ? "spec"
          : "verified";
      results.push({
        code: `AP-${code}`,
        polarity: "say",
        category: "product",
        status,
        text,
        sourceUrl: extractFirstUrl(sourceCell) ?? (sourceCell || null),
        evidenceGrade: status === "verified" ? "A" : "B",
        requiresReview: text.toLowerCase().includes("nasdaq") || text.toLowerCase().includes("terms") ? "ir" : "none",
      });
    } else if (section === "dont_say") {
      const phrasesCell = cells[0] ?? "";
      const whyCell = cells[1] ?? "";
      const insteadCell = cells[2] ?? "";
      if (!phrasesCell) {
        continue;
      }
      dontIdx += 1;
      const quoted = [...phrasesCell.matchAll(/"([^"]+)"/g)]
        .map((m) => (m[1] ?? "").trim())
        .filter((p) => p.length >= 4);
      const patternRegex =
        quoted.length > 0
          ? quoted.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")
          : null;
      results.push({
        code: `AP-D${dontIdx}`,
        polarity: "dont_say",
        category: whyCell.toLowerCase().includes("ir") || whyCell.toLowerCase().includes("stock") ? "ir_legal" : "product",
        status: "verified",
        text: `${phrasesCell} — ${whyCell}${insteadCell ? ` (Say instead: ${insteadCell})` : ""}`,
        patternRegex,
        evidenceGrade: "A",
        requiresReview: whyCell.toLowerCase().includes("ir") || whyCell.toLowerCase().includes("legal") ? "ir" : "none",
      });
    }
  }
  return results;
}

function mapAlphaPhoneTrack(angle: string, type: string, sourceFile: string): string {
  const combined = `${angle} ${type} ${sourceFile}`.toLowerCase();
  if (
    combined.includes("event") ||
    combined.includes("award") ||
    combined.includes("cfp") ||
    combined.includes("grant") ||
    combined.includes("submission") ||
    combined.includes("directory") ||
    combined.includes("crowdfunding")
  ) {
    return "submissions-events";
  }
  if (
    combined.includes("press") ||
    combined.includes("creator") ||
    combined.includes("youtube") ||
    combined.includes("podcast") ||
    combined.includes("media") ||
    combined.includes("newsletter") ||
    combined.includes("blog") ||
    combined.includes("journalist") ||
    combined.includes("reviewer")
  ) {
    return "creators-press";
  }
  return "direct-buyers";
}

function mapAlphaPhoneSegmentStatus(fit: string): MarketStatus {
  const lower = fit.toLowerCase();
  if (lower.includes("drop")) {
    return "ignored";
  }
  if (lower.includes("research only")) {
    return "paused";
  }
  if (lower.includes("test first") || lower.includes("test second")) {
    return "active";
  }
  return "testing";
}

function ingestAlphaPhoneSegmentsAndOrgs(
  ctx: WorkspaceContext,
  alphaAutogtmDir: string,
  alphaResearchDir: string,
  v1Docs: readonly V1DocRow[],
): {
  creatorsSegId: string;
  subsSegId: string;
  wave1ById: Map<string, { orgId: string; trackSlug: string; name: string; channel: string }>;
} {
  const segmentsJson = readJsonFile(join(alphaAutogtmDir, "autogtm", "segments.json"));
  if (Array.isArray(segmentsJson)) {
    for (const item of segmentsJson) {
      if (!isJsonObject(item)) {
        continue;
      }
      const slug = readNonEmptyString(item, "slug") ?? "";
      const name = readNonEmptyString(item, "name") ?? slug;
      if (!slug) {
        continue;
      }
      const fit = readNonEmptyString(item, "fit") ?? "Test second";
      const status = mapAlphaPhoneSegmentStatus(fit);
      const rationale = readNonEmptyString(item, "rationale") ?? "";
      upsertSegment(ctx, {
        slug,
        name,
        pipelineSlug: "direct-buyers",
        status,
        ignoredReason: status === "ignored" ? rationale || "Dropped in market-fit review" : null,
        icp: {
          fit,
          rationale,
          gap: readString(item, "gap") ?? "",
          target: readString(item, "target") ?? "",
        },
        experiment: {
          plan: readString(item, "experiment") ?? "",
          measure: readString(item, "measure") ?? "",
        },
        repeatQueries: readNonEmptyString(item, "query") ? [readString(item, "query") ?? ""] : [],
        ownerId: readNonEmptyString(item, "owner") ?? null,
      });
    }
  }
  const creatorsSegId = upsertSegment(ctx, {
    slug: "creators-and-press",
    name: "YouTube, X Creators & Tech Press",
    pipelineSlug: "creators-press",
    status: "active",
    icp: { target: "Android reviewers, mobile Linux blogs, AI agent newsletters & YouTube creators" },
  });
  const subsSegId = upsertSegment(ctx, {
    slug: "submissions-cfps-awards",
    name: "2027 CfPs, Awards, Grants & Directories",
    pipelineSlug: "submissions-events",
    status: "active",
    icp: { target: "AI Engineer Europe, LinuxFest NW, AGNTCon, Webby, RSAC Sandbox, NLnet grants" },
  });

  for (const doc of v1Docs) {
    if (doc.collection !== "prospect-segment") {
      continue;
    }
    const parsed = parseJsonObject(doc.data);
    const slug = slugify(readNonEmptyString(parsed, "id") ?? doc.key);
    if (!ctx.segmentBySlug.has(slug)) {
      upsertSegment(ctx, {
        slug,
        name: readNonEmptyString(parsed, "name") ?? slug,
        pipelineSlug: "direct-buyers",
        status: "active",
        icp: {
          problem: readString(parsed, "problem") ?? "",
          pitch: readString(parsed, "pitch") ?? "",
          roles: readStringArray(parsed, "roles"),
        },
      });
    }
  }

  const reviewedCompanies = readJsonFile(join(alphaAutogtmDir, "autogtm", "reviewed-companies.json"));
  if (Array.isArray(reviewedCompanies)) {
    for (const comp of reviewedCompanies) {
      if (!isJsonObject(comp)) {
        continue;
      }
      const name = readNonEmptyString(comp, "name") ?? readNonEmptyString(comp, "domain") ?? "";
      if (!name) {
        continue;
      }
      const dom = readNonEmptyString(comp, "domain");
      const segSlug = slugify(readNonEmptyString(comp, "segment") ?? "android-device-testers");
      const segId = ctx.segmentBySlug.get(segSlug) ?? null;
      const orgId = upsertOrg(ctx, {
        name,
        domain: dom,
        website: dom ? `https://${dom}` : null,
        dossierMd: readNonEmptyString(comp, "evidence") ?? null,
        custom: { reviewed: true, segment: segSlug },
      });
      upsertPipelineEntry(ctx, {
        key: `${orgId}:direct-buyers:reviewed`,
        pipelineSlug: "direct-buyers",
        segmentId: segId,
        orgId,
        title: name,
        stage: "qualified",
        priority: "P1",
        score: readNumber(comp, "value") ?? 75,
        notesMd: readNonEmptyString(comp, "evidence") ?? null,
      });
    }
  }

  for (const doc of v1Docs) {
    if (doc.collection !== "prospect-company") {
      continue;
    }
    const parsed = parseJsonObject(doc.data);
    const name = readNonEmptyString(parsed, "name") ?? readNonEmptyString(parsed, "domain") ?? doc.key;
    const dom = readNonEmptyString(parsed, "domain");
    const segSlug = slugify(readNonEmptyString(parsed, "segment") ?? "android-device-testers");
    const segId = ctx.segmentBySlug.get(segSlug) ?? null;
    const orgId = upsertOrg(ctx, {
      name,
      domain: dom,
      website: dom ? `https://${dom}` : null,
      dossierMd: readNonEmptyString(parsed, "evidence") ?? null,
    });
    upsertPipelineEntry(ctx, {
      key: `${orgId}:direct-buyers:v1`,
      pipelineSlug: "direct-buyers",
      segmentId: segId,
      orgId,
      title: name,
      stage: "qualified",
      priority: "P1",
      score: readNumber(parsed, "value") ?? 70,
      notesMd: readNonEmptyString(parsed, "evidence") ?? null,
    });
  }

  const wave1ById = new Map<string, { orgId: string; trackSlug: string; name: string; channel: string }>();
  const wave1Rows = readCsvFile(join(alphaAutogtmDir, "crm", "wave-1.csv"));
  for (const row of wave1Rows) {
    const id = row["id"] ?? "";
    const name = row["name"] ?? "";
    if (!name) {
      continue;
    }
    const trackSlug = mapAlphaPhoneTrack(row["angle"] ?? "", row["type"] ?? "", row["source_file"] ?? "");
    const segId =
      trackSlug === "creators-press"
        ? creatorsSegId
        : trackSlug === "submissions-events"
          ? subsSegId
          : (ctx.segmentBySlug.get("android-device-testers") ?? null);
    const website = extractFirstUrl(row["link"]) ?? (row["link"] || null);
    const orgId = upsertOrg(ctx, {
      name,
      website,
      kind: trackSlug === "creators-press" ? "creator_media" : "company",
      dossierMd: row["why_now"] || null,
      sources: row["source_file"] ? [row["source_file"]] : [],
      custom: { wave1_id: id, channel: row["channel"] || null, needs_ir_review: row["needs_ir_review"] || null },
    });
    upsertPipelineEntry(ctx, {
      key: `${orgId}:${trackSlug}:wave1`,
      pipelineSlug: trackSlug,
      segmentId: segId,
      orgId,
      title: name,
      stage: row["status"] === "not-started" ? "gate_check" : (row["status"] || "target"),
      priority: "P0",
      score: 88,
      ownerId: row["owner_role"] || null,
      deadlineAt: row["due"] ? parseTimestampMs(row["due"], ctx.nowMs) : null,
      nextStep: row["next_step"] || null,
      notesMd: row["ask"] || row["why_now"] || null,
    });
    if (id) {
      wave1ById.set(id, { orgId, trackSlug, name, channel: row["channel"] || "email" });
    }
  }

  const masterCsvPath = existsSync(join(alphaAutogtmDir, "targets", "master-list.csv"))
    ? join(alphaAutogtmDir, "targets", "master-list.csv")
    : join(alphaResearchDir, "targets", "master-list.csv");
  const masterRows = readCsvFile(masterCsvPath);
  for (const row of masterRows) {
    const name = row["name"] ?? "";
    if (!name) {
      continue;
    }
    const trackSlug = mapAlphaPhoneTrack(row["angle"] ?? "", row["type"] ?? "", row["source_file"] ?? "");
    const segSlugRaw = row["segment_id"] ? slugify(row["segment_id"]) : null;
    const segId =
      (segSlugRaw ? ctx.segmentBySlug.get(segSlugRaw) : undefined) ??
      (trackSlug === "creators-press"
        ? creatorsSegId
        : trackSlug === "submissions-events"
          ? subsSegId
          : (ctx.segmentBySlug.get("android-device-testers") ?? null));
    const website = extractFirstUrl(row["link"]) ?? (row["link"] || null);
    const orgId = upsertOrg(ctx, {
      name,
      website,
      kind: trackSlug === "creators-press" ? "creator_media" : trackSlug === "submissions-events" ? "program" : "company",
      location: row["location"] || null,
      sizeBand: row["reach"] ? row["reach"].slice(0, 120) : null,
      dossierMd: row["why"] || null,
      sources: row["source_file"] ? [row["source_file"]] : [],
      custom: { angle: row["angle"] || null, type: row["type"] || null },
    });
    const prioRaw = (row["priority"] || "P2").toUpperCase();
    const priority: "P0" | "P1" | "P2" | "P3" =
      prioRaw === "P0" || prioRaw === "P1" || prioRaw === "P2" || prioRaw === "P3" ? prioRaw : "P2";
    const score = priority === "P0" ? 88 : priority === "P1" ? 74 : priority === "P2" ? 58 : 42;
    upsertPipelineEntry(ctx, {
      key: `${orgId}:${trackSlug}`,
      pipelineSlug: trackSlug,
      segmentId: segId,
      orgId,
      title: name,
      stage: "research",
      priority,
      score,
      deadlineAt: row["date"] ? parseTimestampMs(row["date"], ctx.nowMs) : null,
      nextStep: row["engage"] ? row["engage"].slice(0, 180) : null,
    });
  }

  return { creatorsSegId, subsSegId, wave1ById };
}

function ingestAlphaPhoneContactsSignalsAndContent(
  ctx: WorkspaceContext,
  alphaAutogtmDir: string,
  v1Docs: readonly V1DocRow[],
  claims: readonly ClaimRow[],
  creatorsSegId: string,
  subsSegId: string,
  wave1ById: Map<string, { orgId: string; trackSlug: string; name: string; channel: string }>,
): void {
  const buyerDomainByContactId = new Map<string, string>();
  for (const doc of v1Docs) {
    if (doc.collection !== "prospect-buyer") {
      continue;
    }
    const parsed = parseJsonObject(doc.data);
    const cid = readNonEmptyString(parsed, "contactId") ?? doc.key;
    const dom = readNonEmptyString(parsed, "domain");
    if (cid && dom) {
      buyerDomainByContactId.set(cid, dom);
    }
  }

  for (const doc of v1Docs) {
    if (doc.collection !== "contact") {
      continue;
    }
    const parsed = parseJsonObject(doc.data);
    const cid = readNonEmptyString(parsed, "id") ?? doc.key;
    const name = readNonEmptyString(parsed, "name") ?? cid;
    const companyName = readNonEmptyString(parsed, "company");
    const buyerDomain = buyerDomainByContactId.get(cid);
    const dom = normalizeCanonicalOrgDomain(buyerDomain);
    const orgId =
      (dom ? ctx.orgByDomain.get(dom) : undefined) ??
      (companyName ? ctx.orgByName.get(normalizeNameKey(companyName)) : undefined) ??
      (companyName
        ? upsertOrg(ctx, { name: companyName, domain: dom, website: dom ? `https://${dom}` : null })
        : null);
    const profiles = readObject(parsed, "profiles");
    const email = normalizeEmailAddress(readString(parsed, "email") ?? readString(profiles, "email"));
    const banned = readBoolean(parsed, "banned") ?? false;
    const holds = email ? [] : ["find_email"];
    upsertContact(ctx, {
      orgId,
      name,
      title: readNonEmptyString(parsed, "title") ?? null,
      role: readNonEmptyString(parsed, "role") ?? "buyer",
      email,
      emailStatus: email ? "published" : "unknown",
      linkedinUrl: extractLinkedinUrl(readString(profiles, "linkedin")),
      xHandle: extractXHandle(readString(profiles, "x") ?? readString(profiles, "twitter")),
      profiles,
      timezone: readNonEmptyString(parsed, "timeZone") ?? null,
      readiness: banned ? "fenced" : email ? "ready" : "held",
      holds: banned ? [] : holds,
      restriction: banned ? "do_not_contact" : "none",
    });
    if (banned && email) {
      addSuppression(ctx.db, ctx.workspaceId, email, "email", "do_not_contact", ctx.nowMs);
    }
  }

  for (const doc of v1Docs) {
    if (doc.collection !== "prospect-signal") {
      continue;
    }
    const parsed = parseJsonObject(doc.data);
    const dom = normalizeCanonicalOrgDomain(readString(parsed, "domain"));
    const orgId = dom ? (ctx.orgByDomain.get(dom) ?? null) : null;
    upsertSignal(ctx, {
      pipelineSlug: "direct-buyers",
      orgId,
      kind: readNonEmptyString(parsed, "kind") ?? "switching_pain",
      lane: "trigger",
      tier: "warm",
      score: 72,
      sourceAdapter: "alpha_phone_signals",
      externalId: doc.key,
      sourceUrl: extractFirstUrl(readString(parsed, "source")),
      summary: readNonEmptyString(parsed, "evidence") ?? doc.key,
      evidence: { domain: dom, observedOn: readString(parsed, "observedOn") ?? null },
      observedAt: parseTimestampMs(parsed["observedOn"] ?? parsed["at"], ctx.nowMs),
    });
  }

  const submissionsDir = join(alphaAutogtmDir, "submissions");
  if (existsSync(submissionsDir)) {
    for (const file of readdirSync(submissionsDir).sort()) {
      if (!file.endsWith(".md") || file === "README.md") {
        continue;
      }
      const text = readTextFile(join(submissionsDir, file));
      if (!text) {
        continue;
      }
      const heading = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? file.replace(/\.md$/, "");
      const dateMatch = /(?:deadline|closes?|due|event)[^\n]{0,30}(202[67]-\d{2}-\d{2})/i.exec(text);
      const deadlineStr = dateMatch?.[1] ?? null;
      upsertSignal(ctx, {
        pipelineSlug: "submissions-events",
        segmentId: subsSegId,
        kind: "event_deadline",
        lane: "opening",
        tier: "hot",
        score: 85,
        sourceAdapter: "alpha_phone_submissions",
        externalId: file.replace(/\.md$/, ""),
        sourceUrl: extractFirstUrl(text),
        summary: `${heading}${deadlineStr ? ` (Date: ${deadlineStr})` : ""} — submission packet in submissions/${file}`,
        evidence: { file: `submissions/${file}`, deadline: deadlineStr },
        observedAt: ctx.nowMs,
        expiresAt: deadlineStr ? parseTimestampMs(deadlineStr, ctx.nowMs) : null,
      });
    }
  }

  const draftsDir = join(alphaAutogtmDir, "crm", "drafts");
  if (existsSync(draftsDir)) {
    for (const file of readdirSync(draftsDir).sort()) {
      if (!file.endsWith(".md") || file === "base-templates.md") {
        continue;
      }
      const md = readTextFile(join(draftsDir, file));
      if (!md) {
        continue;
      }
      const sections = md.split(/^##\s+/m).slice(1);
      for (const sec of sections.slice(0, 12)) {
        const lines = sec.split(/\r?\n/);
        const heading = (lines[0] ?? "").trim();
        const body = lines.slice(1).join("\n").trim().slice(0, 1800);
        if (!heading || body.length < 40) {
          continue;
        }
        const waveMatch = /(W1-\d{3})/.exec(heading);
        const waveInfo = waveMatch && waveMatch[1] ? wave1ById.get(waveMatch[1]) : undefined;
        const trackSlug =
          waveInfo?.trackSlug ??
          (file.includes("creator") || file.includes("press") || file.includes("media")
            ? "creators-press"
            : "direct-buyers");
        upsertDraft(ctx, claims, {
          key: `ap-draft:${file}:${slugify(heading).slice(0, 48)}`,
          pipelineSlug: trackSlug,
          orgId: waveInfo?.orgId ?? null,
          channel: waveInfo?.channel.toLowerCase().includes("x ") ? "x" : "email",
          subject: heading.slice(0, 140),
          body,
          status: "pending_approval",
        });
      }
    }
  }

  const launchDir = join(alphaAutogtmDir, "content", "launch");
  const launchFiles: { file: string; platform: string; format: string; handle: string }[] = [
    { file: "show-hn.md", platform: "hacker_news", format: "show_hn", handle: "alphaphone" },
    { file: "x-thread-founder.md", platform: "x", format: "thread", handle: "@AlphaPhone" },
    { file: "x-thread-elizaos.md", platform: "x", format: "thread", handle: "@elizaOS" },
    { file: "linkedin-post.md", platform: "linkedin", format: "post", handle: "Alpha Compute" },
    { file: "reddit.md", platform: "reddit", format: "post", handle: "u/alphaphone" },
    { file: "mastodon-bluesky.md", platform: "bluesky", format: "post", handle: "@alphaphone.dev" },
    { file: "blog-introducing-alpha.md", platform: "blog", format: "article", handle: "alphaphone.dev" },
    { file: "creator-brief.md", platform: "youtube", format: "creator_brief", handle: "@AlphaPhone" },
  ];
  for (const lf of launchFiles) {
    const md = readTextFile(join(launchDir, lf.file));
    if (!md) {
      continue;
    }
    const title = /^#\s+(.+)$/m.exec(md)?.[1]?.trim() ?? lf.file.replace(/\.md$/, "");
    upsertContentItem(ctx, claims, {
      key: `ap-launch:${lf.file}`,
      pipelineSlug: "creators-press",
      segmentId: creatorsSegId,
      accountHandle: lf.handle,
      platform: lf.platform,
      format: lf.format,
      topicPillar: "launch",
      title,
      bodyMd: md.slice(0, 2400),
      status: "pending_approval",
    });
  }

  const pressDir = join(alphaAutogtmDir, "press-kit");
  for (const pf of ["fact-sheet.md", "boilerplate.md", "faq.md", "hard-questions.md"]) {
    const md = readTextFile(join(pressDir, pf));
    if (!md) {
      continue;
    }
    const title = /^#\s+(.+)$/m.exec(md)?.[1]?.trim() ?? pf.replace(/\.md$/, "");
    upsertContentItem(ctx, claims, {
      key: `ap-press:${pf}`,
      pipelineSlug: "creators-press",
      segmentId: creatorsSegId,
      accountHandle: "alphaphone.dev/press",
      platform: "press_kit",
      format: "reference",
      topicPillar: "press-kit",
      title,
      bodyMd: md.slice(0, 2400),
      status: "draft",
    });
  }
}

function ingestAlphaPhone(
  db: DatabaseSync,
  alphaAutogtmDir: string,
  alphaResearchDir: string,
  v1Docs: readonly V1DocRow[],
  nowMs: number,
  mojibakeSanitized: { count: number },
): string {
  const projectJson = readJsonFile(join(alphaAutogtmDir, "autogtm", "projects", "alpha-phone.json"));
  const briefObj = isJsonObject(projectJson) ? projectJson : {};
  const pipelines: PipelineDefinition[] = [
    {
      slug: "direct-buyers",
      name: "Privacy / De-Googled Buyers & Switching Signals",
      status: "active",
      goal: "Recruit Android device testers, adult enthusiasts, agent-safety researchers & enterprise design partners",
      stages: ["research", "qualified", "outreach", "replied", "testing", "retained", "parked"],
    },
    {
      slug: "creators-press",
      name: "YouTube / X Creators & Press",
      status: "active",
      goal: "Coordinate Show HN, embargoed briefings, dev newsletters & Android creator reviews",
      stages: ["target", "gate_check", "outreach", "briefed", "published", "parked"],
    },
    {
      slug: "submissions-events",
      name: "Directories, Awards, CfPs & Submissions",
      status: "active",
      goal: "Track 2027 CfPs, awards, grants & directory submissions gated on physical-device proof",
      stages: ["identified", "drafting", "ir_review", "submitted", "accepted", "passed"],
    },
  ];
  const modules = makeModulesConfig(
    ["signals", "content", "claims", "events", "scoreboard", "multi_pipeline", "sync"],
    { org: "Target", contact: "Contact", entry: "Campaign Item" },
    pipelines,
  );
  const ctx = ensureWorkspace(
    db,
    "alpha-phone",
    "Alpha Phone",
    "alphaphone.dev",
    {
      goal:
        readString(briefObj, "goal") ??
        "Prove the MIT-licensed Android launcher on real phones, grow OSS contributors, and validate consumer/enterprise demand.",
      voice:
        readString(briefObj, "voice") ??
        "Write like a maintainer showing a working build. Name device, build, and mode; state limits plainly.",
      audiences: readStringArray(briefObj, "audiences"),
      sourceRepos: [alphaAutogtmDir, alphaResearchDir],
    },
    modules,
    nowMs,
    mojibakeSanitized,
  );

  const claimsMd = readTextFile(join(alphaAutogtmDir, "brief", "claims.md"));
  if (claimsMd) {
    for (const claim of parseMarkdownClaimsTable(claimsMd)) {
      upsertClaim(ctx, claim);
    }
  }
  const claims = loadWorkspaceClaims(ctx);
  const { creatorsSegId, subsSegId, wave1ById } = ingestAlphaPhoneSegmentsAndOrgs(
    ctx,
    alphaAutogtmDir,
    alphaResearchDir,
    v1Docs,
  );
  ingestAlphaPhoneContactsSignalsAndContent(ctx, alphaAutogtmDir, v1Docs, claims, creatorsSegId, subsSegId, wave1ById);
  rebuildWorkspaceFts(db, ctx.workspaceId);
  return ctx.workspaceId;
}

function parseSlopStandingAnswers(md: string): { slug: string; question: string; source: string | null; expires: string | null; body: string }[] {
  const blocks = md.split(/^##\s+/m).slice(1);
  const results: { slug: string; question: string; source: string | null; expires: string | null; body: string }[] = [];
  for (const block of blocks) {
    const lines = block.split(/\r?\n/);
    const slug = (lines[0] ?? "").trim();
    if (!slug) {
      continue;
    }
    let question = "";
    let source: string | null = null;
    let expires: string | null = null;
    const bodyLines: string[] = [];
    for (let i = 1; i < lines.length; i += 1) {
      const line = lines[i] ?? "";
      if (line.startsWith("question:")) {
        question = line.slice("question:".length).trim();
      } else if (line.startsWith("source:")) {
        source = line.slice("source:".length).trim();
      } else if (line.startsWith("expires:")) {
        const val = line.slice("expires:".length).trim();
        expires = val === "none" ? null : val;
      } else if (line.startsWith("mention:") || line.startsWith("clears:")) {
        continue;
      } else {
        bodyLines.push(line);
      }
    }
    const body = bodyLines.join("\n").trim();
    if (body.length > 0) {
      results.push({ slug, question, source, expires, body });
    }
  }
  return results;
}

function ingestSlopCashClaims(
  ctx: WorkspaceContext,
  repoDir: string,
): {
  claims: ClaimRow[];
  standingAnswers: { slug: string; question: string; source: string | null; expires: string | null; body: string }[];
} {
  const rulesJson = readJsonFile(join(repoDir, "code", "slop-desk", "config", "rules.json"));
  if (isJsonObject(rulesJson)) {
    const banned = rulesJson["banned"];
    if (Array.isArray(banned)) {
      let idx = 0;
      for (const entry of banned) {
        if (!Array.isArray(entry) || typeof entry[0] !== "string" || typeof entry[1] !== "string") {
          continue;
        }
        idx += 1;
        upsertClaim(ctx, {
          code: `SLOP-D${idx}`,
          polarity: "dont_say",
          category: "compliance",
          text: `${entry[1]} (blocked pattern in slop-desk rules)`,
          patternRegex: entry[0],
          sourceUrl: "code/slop-desk/config/rules.json",
          evidenceGrade: "A",
        });
      }
    }
    const secLines = readStringArray(rulesJson, "security_lines");
    secLines.forEach((line, idx) => {
      upsertClaim(ctx, {
        code: `SLOP-S${idx + 1}`,
        polarity: "say",
        category: "security",
        text: line,
        sourceUrl: "https://slop.cash/security",
        evidenceGrade: "A",
      });
    });
    const paidLines = readStringArray(rulesJson, "paid_lines");
    paidLines.forEach((line, idx) => {
      upsertClaim(ctx, {
        code: `SLOP-P${idx + 1}`,
        polarity: "say",
        category: "payouts",
        text: line,
        sourceUrl: "https://slop.cash/how-it-works",
        evidenceGrade: "A",
      });
    });
    const neverName = readStringArray(rulesJson, "never_name");
    for (const handle of neverName) {
      addSuppression(ctx.db, ctx.workspaceId, `@${handle.replace(/^@/, "")}`, "handle", "do_not_contact", ctx.nowMs);
    }
  }

  const answersMd = readTextFile(join(repoDir, "code", "slop-desk", "config", "answers.md"));
  const standingAnswers = answersMd ? parseSlopStandingAnswers(answersMd) : [];
  for (const ans of standingAnswers) {
    upsertClaim(ctx, {
      code: `SLOP-SA-${slugify(ans.slug).toUpperCase().slice(0, 24)}`,
      polarity: "standing_answer",
      category: "standing_answer",
      text: `${ans.question ? `Q: ${ans.question} — ` : ""}${ans.body.slice(0, 400)}`,
      sourceUrl: ans.source,
      expiresAt: ans.expires ? parseTimestampMs(ans.expires, ctx.nowMs) : null,
      evidenceGrade: "A",
    });
  }

  const slopLessons: ClaimUpsertInput[] = [
    {
      code: "SLOP-L1",
      polarity: "lesson",
      category: "channel_conversion",
      text: "Generic cold email pitch paused since 2026-12-15 (0.8% cold email reply rate vs 22% Telegram / value-first private security reports & PR findings).",
      sourceUrl: "README.md",
      evidenceGrade: "A",
    },
    {
      code: "SLOP-L2",
      polarity: "lesson",
      category: "acquisition",
      text: "5 of 8 new projects came from the treasury-funded sponsored pools round (LEARNED.md, expires 2027-04-21).",
      sourceUrl: "LEARNED.md",
      expiresAt: parseTimestampMs("2027-04-21", ctx.nowMs),
      evidenceGrade: "A",
    },
    {
      code: "SLOP-L3",
      polarity: "lesson",
      category: "content",
      text: "On X, single-project spotlight posts drew 8.2 link clicks each (13 posts) vs 3.4 for other topics (44 posts).",
      sourceUrl: "LEARNED.md",
      expiresAt: parseTimestampMs("2027-04-21", ctx.nowMs),
      evidenceGrade: "A",
    },
    {
      code: "SLOP-L4",
      polarity: "lesson",
      category: "paid_ads",
      text: "Security ad drove 195 visits and 0 new listings — avoid cold paid security ads without direct value-first findings.",
      sourceUrl: "LEARNED.md",
      expiresAt: parseTimestampMs("2027-04-21", ctx.nowMs),
      evidenceGrade: "A",
    },
  ];
  for (const lesson of slopLessons) {
    upsertClaim(ctx, lesson);
  }
  return { claims: loadWorkspaceClaims(ctx), standingAnswers };
}

function ingestSlopCashTargets(
  ctx: WorkspaceContext,
  repoDir: string,
  maxExtraProspects: number,
  ecoSegId: string,
): void {
  const shortlistRows = readCsvFile(join(repoDir, "security-bounty-shortlist.csv"));
  const shortlistKeys = new Set<string>();
  for (const row of shortlistRows) {
    const orgName = row["org"] ?? "";
    if (!orgName) {
      continue;
    }
    const category = row["category"] || "DeFi & Protocol Security";
    const segId = upsertSegment(ctx, {
      slug: category,
      name: category,
      pipelineSlug: "security-bounties",
      status: "active",
      icp: { focus: category, outreachMode: "value_first_security_report" },
    });
    const website = extractFirstUrl(row["website"]) ?? (row["website"] || null);
    const shortlistDom = normalizeCanonicalOrgDomain(website);
    if (shortlistDom) {
      shortlistKeys.add(`d:${shortlistDom}`);
    }
    shortlistKeys.add(`n:${normalizeNameKey(orgName)}`);
    const githubRepo = row["github"] || null;
    const score = Math.min(100, Math.round(Number(row["score"] || "80") || 80));
    const bountyCap = Number(row["bounty_cap_usd"] || "0") || 0;
    const orgId = upsertOrg(
      ctx,
      {
        name: orgName,
        website,
        kind: "protocol",
        dossierMd: row["why"] || null,
        sources: row["bounty_terms"] ? [row["bounty_terms"]] : [],
        custom: {
          github: githubRepo,
          category,
          bounty_status: row["bounty_status"] || null,
          bounty_cap_usd: bountyCap || null,
          market_cap_usd: Number(row["market_cap_usd"] || "0") || null,
          shortlisted: true,
        },
      },
      githubRepo ? [githubRepo.toLowerCase(), orgName.toLowerCase()] : [orgName.toLowerCase()],
    );
    upsertPipelineEntry(ctx, {
      key: `${orgId}:security-bounties`,
      pipelineSlug: "security-bounties",
      segmentId: segId,
      orgId,
      title: orgName,
      stage: "shortlisted",
      priority: score >= 90 ? "P0" : "P1",
      score,
      valueCents: bountyCap > 0 ? Math.min(2_000_000_000, Math.round(bountyCap * 100)) : 0,
      nextStep: githubRepo ? `Run two-model security review on ${githubRepo}` : "Confirm public repository revision",
      notesMd: row["why"] || null,
    });
  }

  const prospectsPath = join(repoDir, "security-bounty-prospects.csv");
  if (existsSync(prospectsPath) && maxExtraProspects > 0) {
    const allProspects = readCsvFile(prospectsPath);
    const scored = allProspects
      .map((row) => ({
        row,
        name: row["org"] || row["Company or project"] || row["name"] || "",
        score: Number(row["score"] || row["Score"] || row["source_rank_score"] || "0") || 0,
      }))
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    const seenProspectKeys = new Set<string>(shortlistKeys);
    let added = 0;
    for (const item of scored) {
      if (added >= maxExtraProspects) {
        break;
      }
      const row = item.row;
      const orgName = item.name;
      if (!orgName) {
        continue;
      }
      const website = extractFirstUrl(row["website"] || row["Website"]) ?? null;
      const dom = normalizeCanonicalOrgDomain(website);
      const nameKey = normalizeNameKey(orgName);
      if ((dom && seenProspectKeys.has(`d:${dom}`)) || seenProspectKeys.has(`n:${nameKey}`)) {
        continue;
      }
      if (dom) {
        seenProspectKeys.add(`d:${dom}`);
      }
      seenProspectKeys.add(`n:${nameKey}`);
      const category = row["category"] || row["Category"] || "Protocol Security Prospects";
      const catSlug = slugify(category);
      const segId =
        ctx.segmentBySlug.get(catSlug) ??
        upsertSegment(ctx, {
          slug: category,
          name: category,
          pipelineSlug: "security-bounties",
          status: "testing",
        });
      const scoreVal = item.score <= 10 ? Math.round(item.score * 10) : Math.min(100, Math.round(item.score));
      const orgId = upsertOrg(ctx, {
        name: orgName,
        website,
        kind: "protocol",
        dossierMd: row["why"] || row["Operating evidence"] || null,
        custom: {
          github: row["github"] || null,
          category,
          bounty_status: row["bounty_status"] || row["Bounty status"] || null,
          shortlisted: false,
        },
      });
      upsertPipelineEntry(ctx, {
        key: `${orgId}:security-bounties`,
        pipelineSlug: "security-bounties",
        segmentId: segId,
        orgId,
        title: orgName,
        stage: "shortlisted",
        priority: scoreVal >= 85 ? "P1" : "P2",
        score: scoreVal || 65,
        nextStep: "Verify active security intake & public code revision",
      });
      added += 1;
    }
  }

  const ecoProjects: { name: string; stage: string; notes: string; priority: "P0" | "P1" | "P2" }[] = [
    { name: "Teeny's brain", stage: "paid_out", notes: "Paid outside contributor (333,333 TINY). Waiting on reply (10 days).", priority: "P0" },
    { name: "bruhOS", stage: "funded", notes: "Unrelated stablecoin sponsor — funded 200 USDC monthly pool.", priority: "P1" },
    { name: "fly.ai", stage: "funded", notes: "Funded 530,000 FLYAI monthly pool. Waiting on reply (4 days).", priority: "P0" },
    { name: "Heir Elements SDK", stage: "pool_set", notes: "Pool amount set at 100 USDC; ready for funding nudge.", priority: "P1" },
    { name: "SPAWN Backrooms", stage: "pool_set", notes: "Pool amount set at 2,500 USDG.", priority: "P1" },
    { name: "unbrowse", stage: "pool_set", notes: "Pool amount set at 1,000 USDC.", priority: "P1" },
    { name: "Visual Strategy Canvas", stage: "stalled", notes: "No merge in 45 days; 15 outside PRs waiting for maintainer review.", priority: "P0" },
  ];
  for (const proj of ecoProjects) {
    const orgId = upsertOrg(ctx, { name: proj.name, kind: "oss_project", dossierMd: proj.notes });
    upsertPipelineEntry(ctx, {
      key: `${orgId}:ecosystem-partners`,
      pipelineSlug: "ecosystem-partners",
      segmentId: ecoSegId,
      orgId,
      title: proj.name,
      stage: proj.stage,
      priority: proj.priority,
      score: proj.priority === "P0" ? 88 : 74,
      notesMd: proj.notes,
    });
  }
}

function ingestSlopCashSignalsDraftsAndContent(
  ctx: WorkspaceContext,
  repoDir: string,
  claims: readonly ClaimRow[],
  standingAnswers: readonly { slug: string; question: string; source: string | null; expires: string | null; body: string }[],
  marcomSegId: string,
): void {
  const findingsJson = readJsonFile(join(repoDir, "review", "findings.json"));
  const filedJson = readJsonFile(join(repoDir, "review", "filed.json"));
  const filedById = new Map<string, string>();
  if (isJsonObject(filedJson) && Array.isArray(filedJson["filed"])) {
    for (const f of filedJson["filed"]) {
      if (isJsonObject(f)) {
        const fid = readNonEmptyString(f, "id");
        const ghsa = readNonEmptyString(f, "ghsa");
        if (fid && ghsa) {
          filedById.set(fid, ghsa);
        }
      }
    }
  }
  if (isJsonObject(findingsJson) && Array.isArray(findingsJson["findings"])) {
    for (const f of findingsJson["findings"]) {
      if (!isJsonObject(f)) {
        continue;
      }
      const fid = readNonEmptyString(f, "id") ?? "";
      const repo = readNonEmptyString(f, "repo") ?? "";
      const title = readNonEmptyString(f, "title") ?? fid;
      const summary = readNonEmptyString(f, "summary") ?? title;
      if (!fid || !repo) {
        continue;
      }
      const orgName = repo.split("/")[0] ?? repo;
      const orgId =
        ctx.orgByAliasKey.get(repo.toLowerCase()) ??
        ctx.orgByAliasKey.get(orgName.toLowerCase()) ??
        upsertOrg(ctx, { name: orgName, website: `https://github.com/${repo}`, kind: "protocol" });
      const ghsa = filedById.get(fid);
      upsertPipelineEntry(ctx, {
        key: `${orgId}:security-bounties`,
        pipelineSlug: "security-bounties",
        orgId,
        title: orgName,
        stage: ghsa ? "report_filed" : "finding_verified",
        priority: "P0",
        score: 96,
        nextStep: ghsa ? `Track private disclosure ${ghsa}` : "Complete two-model verification before private filing",
        notesMd: summary,
      });
      upsertSignal(ctx, {
        pipelineSlug: "security-bounties",
        orgId,
        kind: "security_finding",
        lane: "trigger",
        tier: "hot",
        score: 95,
        sourceAdapter: "slop_security_review",
        externalId: fid,
        sourceUrl: `https://github.com/${repo}`,
        summary: `[${readNonEmptyString(f, "severity") ?? "high"}] ${repo}: ${title}${ghsa ? ` (${ghsa})` : ""}`,
        evidence: { repo, commit: readString(f, "commit") ?? null, ghsa: ghsa ?? null, detail: summary },
        observedAt: parseTimestampMs(findingsJson["generated_at"], ctx.nowMs),
      });
    }
  }

  const scanJson = readJsonFile(join(repoDir, "scan", "latest.json"));
  if (isJsonObject(scanJson)) {
    for (const laneKey of ["hooks", "triggers", "openings"] as const) {
      const arr = scanJson[laneKey];
      if (!Array.isArray(arr)) {
        continue;
      }
      const lane: "hook" | "trigger" | "opening" =
        laneKey === "hooks" ? "hook" : laneKey === "triggers" ? "trigger" : "opening";
      for (const item of arr) {
        if (!isJsonObject(item)) {
          continue;
        }
        const id = readNonEmptyString(item, "id") ?? "";
        const summary = readNonEmptyString(item, "summary") ?? readNonEmptyString(item, "topic") ?? "";
        if (!id || !summary) {
          continue;
        }
        const scanLane = readNonEmptyString(item, "lane") ?? "security";
        upsertSignal(ctx, {
          pipelineSlug: scanLane === "security" ? "security-bounties" : "marcom-content",
          segmentId: marcomSegId,
          kind: scanLane === "security" ? "security_news" : "ecosystem_news",
          lane,
          tier: readBoolean(item, "verified") ? "hot" : "warm",
          score: readBoolean(item, "verified") ? 82 : 68,
          sourceAdapter: "slop_news_scan",
          externalId: id,
          sourceUrl: extractFirstUrl(readString(item, "url")),
          summary: `${readNonEmptyString(item, "topic") ?? ""}: ${summary}`.slice(0, 320),
          evidence: {
            source: readString(item, "source") ?? null,
            published: readString(item, "published") ?? null,
            why: readString(item, "why") ?? null,
          },
          observedAt: parseTimestampMs(item["published"] ?? scanJson["generated_at"], ctx.nowMs),
        });
      }
    }
  }

  const draftsCsvPath = join(
    repoDir,
    "outputs",
    "01a1dbf8-b535-75e0-876e-af3e763c481f",
    "Slop Cash Outreach Drafts.csv",
  );
  if (existsSync(draftsCsvPath)) {
    const draftRows = readCsvFile(draftsCsvPath);
    const rankedDrafts = draftRows
      .filter((r) => (r["Unsent draft message"] ?? "").length >= 40)
      .sort((a, b) => (Number(b["Score / 10"] || "0") || 0) - (Number(a["Score / 10"] || "0") || 0))
      .slice(0, 40);
    for (const row of rankedDrafts) {
      const company = row["Company or project"] ?? "";
      const body = row["Unsent draft message"] ?? "";
      if (!company || !body) {
        continue;
      }
      const website = extractFirstUrl(row["Website"]) ?? null;
      const dom = normalizeCanonicalOrgDomain(website);
      const orgId =
        (dom ? ctx.orgByDomain.get(dom) : undefined) ??
        ctx.orgByName.get(normalizeNameKey(company)) ??
        upsertOrg(ctx, { name: company, website, kind: "protocol", dossierMd: row["Operating evidence"] || null });
      const buyerRole = row["Likely buyer role"] || "Security Maintainer";
      const contactId = upsertContact(ctx, {
        orgId,
        name: `${company.split("/")[0]?.trim() ?? company} Maintainer`,
        title: buyerRole.slice(0, 120),
        role: "maintainer",
        readiness: "held",
        holds: ["find_email"],
      });
      upsertDraft(ctx, claims, {
        key: `slop-draft:${slugify(company).slice(0, 50)}`,
        pipelineSlug: "security-bounties",
        orgId,
        contactId,
        channel: "telegram",
        subject: `Private defensive review pilot for ${company.slice(0, 80)}`,
        body,
        status: "pending_approval",
      });
    }
  }

  for (const ans of standingAnswers.slice(0, 12)) {
    upsertContentItem(ctx, claims, {
      key: `slop-sa:${ans.slug}`,
      pipelineSlug: "marcom-content",
      segmentId: marcomSegId,
      accountHandle: "t.me/SlopCashWanted",
      platform: "telegram",
      format: "standing_answer",
      topicPillar: "support",
      title: ans.question || ans.slug,
      bodyMd: ans.body,
      status: "draft",
    });
  }

  const learnJson = readJsonFile(join(repoDir, "learn", "latest.json"));
  if (isJsonObject(learnJson) && Array.isArray(learnJson["items"])) {
    let idx = 0;
    for (const item of learnJson["items"]) {
      if (!isJsonObject(item)) {
        continue;
      }
      idx += 1;
      const headline = readNonEmptyString(item, "headline") ?? "";
      const explain = readNonEmptyString(item, "explain") ?? "";
      if (!headline || !explain) {
        continue;
      }
      upsertContentItem(ctx, claims, {
        key: `slop-learn:${readString(learnJson, "date") ?? "latest"}:${idx}`,
        pipelineSlug: "marcom-content",
        segmentId: marcomSegId,
        accountHandle: "@SlopCash",
        platform: "x",
        format: "learn_roundup",
        topicPillar: readNonEmptyString(item, "term") ?? "learn",
        title: headline,
        bodyMd: explain,
        firstReplyMd: readNonEmptyString(item, "url") ? `Source: ${readString(item, "url")}` : null,
        status: "pending_approval",
      });
    }
  }
}

function ingestSlopCash(
  db: DatabaseSync,
  repoDir: string,
  maxExtraProspects: number,
  nowMs: number,
  mojibakeSanitized: { count: number },
): string {
  const projectJson = readJsonFile(join(repoDir, "autogtm", "projects", "slop-cash.json"));
  const briefObj = isJsonObject(projectJson) ? projectJson : {};
  const pipelines: PipelineDefinition[] = [
    {
      slug: "security-bounties",
      name: "High-Signal Security & PR Outreach",
      status: "active",
      goal: "Engage protocols with verified private vulnerability findings & open PR reviews (generic cold pitch paused)",
      stages: ["shortlisted", "code_review", "finding_verified", "report_filed", "replied", "program_live", "parked"],
    },
    {
      slug: "ecosystem-partners",
      name: "Telegram & Builder Partnerships",
      status: "active",
      goal: "Grow listed projects, funded pools & referrals via Telegram (22% reply rate vs 0.8% cold email)",
      stages: ["identified", "listed", "pool_set", "funded", "paid_out", "stalled"],
    },
    {
      slug: "marcom-content",
      name: "Social Media, News & Standing Answers",
      status: "active",
      goal: "Operate @SlopCash, @SlopSecurity, @slopdottech, LinkedIn & Learn-to-Code Telegram with verified standing answers",
      stages: ["idea", "draft", "checked", "scheduled", "published"],
    },
  ];
  const modules = makeModulesConfig(
    ["signals", "content", "claims", "scoreboard", "multi_pipeline", "sync"],
    { org: "Project / Protocol", contact: "Maintainer", entry: "Campaign Item" },
    pipelines,
  );
  const ctx = ensureWorkspace(
    db,
    "slop-cash",
    "Slop.cash",
    "slop.cash",
    {
      goal:
        readString(briefObj, "goal") ??
        "Convert open-source & crypto security teams via value-first security findings, PR reviews, and Telegram community growth.",
      voice:
        readString(briefObj, "voice") ??
        "Direct, factual, zero hype, zero dashes/cashtags/token speculation. Every post backed by sourced facts.",
      scoreboard: {
        week: "2026-W52",
        visitsOutside7d: 4094,
        newContributors7d: 6,
        aiAnswersNamingSlopCash: "0 of 8",
        genericColdPitchStatus: "paused_since_2026-12-15",
      },
      sourceRepo: repoDir,
    },
    modules,
    nowMs,
    mojibakeSanitized,
  );

  const { claims, standingAnswers } = ingestSlopCashClaims(ctx, repoDir);

  const ecoSegId = upsertSegment(ctx, {
    slug: "open-source-maintainers-sponsors",
    name: "Open-Source Maintainers & Pool Sponsors",
    pipelineSlug: "ecosystem-partners",
    status: "active",
    icp: { channel: "Telegram & GitHub PR findings", replyRateNote: "22% Telegram vs 0.8% cold email" },
  });
  const marcomSegId = upsertSegment(ctx, {
    slug: "security-and-builder-media",
    name: "Crypto Security & AI Builder Audience",
    pipelineSlug: "marcom-content",
    status: "active",
    icp: { channels: ["@SlopCash", "@SlopSecurity", "@slopdottech", "LinkedIn", "t.me/SlopCashWanted"] },
  });
  upsertSegment(ctx, {
    slug: "generic-cold-email-pitch",
    name: "Generic Cold-Email Pitch",
    pipelineSlug: "security-bounties",
    status: "ignored",
    ignoredReason: "Paused since 2026-12-15: 0.8% cold email reply rate vs 22% Telegram & value-first security/PR reports.",
    verdict: "dropped",
  });

  ingestSlopCashTargets(ctx, repoDir, maxExtraProspects, ecoSegId);
  ingestSlopCashSignalsDraftsAndContent(ctx, repoDir, claims, standingAnswers, marcomSegId);
  rebuildWorkspaceFts(db, ctx.workspaceId);
  return ctx.workspaceId;
}

function collectProjectCounts(db: DatabaseSync, workspaceId: string, slug: string, name: string): ProjectIngestCounts {
  const ws = queryOne<{ modules_json: string }>(db, "SELECT modules_json FROM workspaces WHERE id = ?", workspaceId);
  const parsedMod = parseJsonObject(ws?.modules_json);
  const tracks = Array.isArray(parsedMod["pipelines"]) ? parsedMod["pipelines"].length : 0;

  const count = (sql: string, ...params: (string | number)[]): number =>
    queryOne<{ c: number }>(db, sql, ...params)?.c ?? 0;

  return {
    slug,
    name,
    tracks,
    markets: count("SELECT COUNT(*) AS c FROM segments WHERE workspace_id = ? AND deleted_at IS NULL", workspaceId),
    claims: count("SELECT COUNT(*) AS c FROM claims WHERE workspace_id = ? AND deleted_at IS NULL", workspaceId),
    orgs: count("SELECT COUNT(*) AS c FROM orgs WHERE workspace_id = ? AND deleted_at IS NULL", workspaceId),
    contacts: count("SELECT COUNT(*) AS c FROM contacts WHERE workspace_id = ? AND deleted_at IS NULL", workspaceId),
    contactsReady: count(
      "SELECT COUNT(*) AS c FROM contacts WHERE workspace_id = ? AND readiness = 'ready' AND deleted_at IS NULL",
      workspaceId,
    ),
    contactsHeld: count(
      "SELECT COUNT(*) AS c FROM contacts WHERE workspace_id = ? AND readiness IN ('held', 'needs_email', 'enriching', 'unverified') AND deleted_at IS NULL",
      workspaceId,
    ),
    contactsFenced: count(
      "SELECT COUNT(*) AS c FROM contacts WHERE workspace_id = ? AND readiness = 'fenced' AND deleted_at IS NULL",
      workspaceId,
    ),
    pipelineEntries: count(
      "SELECT COUNT(*) AS c FROM pipeline_entries WHERE workspace_id = ? AND deleted_at IS NULL",
      workspaceId,
    ),
    signals: count("SELECT COUNT(*) AS c FROM signals WHERE workspace_id = ? AND deleted_at IS NULL", workspaceId),
    drafts: count("SELECT COUNT(*) AS c FROM outreach_drafts WHERE workspace_id = ? AND deleted_at IS NULL", workspaceId),
    messages: count("SELECT COUNT(*) AS c FROM messages WHERE workspace_id = ?", workspaceId),
    contentItems: count("SELECT COUNT(*) AS c FROM content_items WHERE workspace_id = ? AND deleted_at IS NULL", workspaceId),
    suppressions: count("SELECT COUNT(*) AS c FROM suppressions WHERE source_workspace_id = ?", workspaceId),
  };
}

export function ingestRealProjects(
  db: DatabaseSync,
  options: IngestRealProjectsOptions = {},
): IngestRealProjectsReport {
  const home = options.homeDir ?? homedir();
  const nowMs = options.nowMs ?? Date.now();
  const v1DbPath = options.v1DbPath ?? join(home, ".autogtm", "alpha-compute", "sales.sqlite");
  const alphaComputeDir = options.alphaComputeDir ?? join(home, "alphacompute-sales");
  const graceDir = options.graceDir ?? join(home, "senior-care-market-research");
  const alphaPhoneDir = options.alphaPhoneDir ?? join(home, "alpha-autogtm");
  const alphaMarketResearchDir = options.alphaMarketResearchDir ?? join(home, "alpha-market-research");
  const slopMarcomDir = options.slopMarcomDir ?? join(home, "slop-marcom");
  const slopMaxProspects = options.slopMaxProspects ?? 350;

  const v1ByScope = loadV1DocsByScope(v1DbPath);
  const mojibakeSanitized = { count: 0 };

  let acWsId: string;
  let graceWsId: string;
  let apWsId: string;
  let slopWsId: string;

  db.exec("BEGIN TRANSACTION;");
  try {
    acWsId = ingestAlphaCompute(
      db,
      alphaComputeDir,
      v1ByScope.get("alpha-compute") ?? [],
      nowMs,
      mojibakeSanitized,
    );
    graceWsId = ingestGrace(
      db,
      graceDir,
      v1ByScope.get("grace") ?? [],
      v1ByScope.get("grace-programs") ?? [],
      v1ByScope.get("grace-seed") ?? [],
      nowMs,
      mojibakeSanitized,
    );
    apWsId = ingestAlphaPhone(
      db,
      alphaPhoneDir,
      alphaMarketResearchDir,
      v1ByScope.get("alpha-phone") ?? [],
      nowMs,
      mojibakeSanitized,
    );
    slopWsId = ingestSlopCash(db, slopMarcomDir, slopMaxProspects, nowMs, mojibakeSanitized);
    applyGlobalSuppressionsToContacts(db, nowMs);
    db.exec("COMMIT;");
  } catch (err) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      throw err;
    }
    throw err;
  }

  const projects: ProjectIngestCounts[] = [
    collectProjectCounts(db, acWsId, "alpha-compute", "Alpha Compute"),
    collectProjectCounts(db, graceWsId, "grace", "Grace (Senior Care)"),
    collectProjectCounts(db, apWsId, "alpha-phone", "Alpha Phone"),
    collectProjectCounts(db, slopWsId, "slop-cash", "Slop.cash"),
  ];

  const totalSuppressions = queryOne<{ c: number }>(db, "SELECT COUNT(*) AS c FROM suppressions")?.c ?? 0;

  return {
    projects,
    totalOrgs: projects.reduce((sum, p) => sum + p.orgs, 0),
    totalContacts: projects.reduce((sum, p) => sum + p.contacts, 0),
    totalPipelineEntries: projects.reduce((sum, p) => sum + p.pipelineEntries, 0),
    totalSignals: projects.reduce((sum, p) => sum + p.signals, 0),
    totalDrafts: projects.reduce((sum, p) => sum + p.drafts, 0),
    totalMessages: projects.reduce((sum, p) => sum + p.messages, 0),
    totalContentItems: projects.reduce((sum, p) => sum + p.contentItems, 0),
    totalSuppressions,
    mojibakeSanitized: mojibakeSanitized.count,
  };
}
