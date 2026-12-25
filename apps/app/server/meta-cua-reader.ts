import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { basename, join, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import {
  type CuaBrowserProfileSummary,
  type CuaOutcomeSummary,
  type CuaPlatform,
  type CuaProfileIsolationSummary,
  type CuaSkillSummary,
  type MetaCity,
  type MetaCuaSnapshot,
  type MetaDoor,
  type MetaHandoffLinkPreview,
  type MetaScoutRunSummary,
  type MetaTriageCounts,
  type MetaTriageItem,
  type MetaTriageStatus,
  type SupplyDeficitCohort,
  type SupplyDeficitsSnapshot,
} from "../src/console/types.ts";
import {
  ID_PATTERN,
  SHA256_PATTERN,
  bool,
  isRecord,
  num,
  optNum,
  optStr,
  str,
  strList,
} from "./ledger-reader.ts";

export const CUA_PLATFORMS: readonly CuaPlatform[] = [
  "x",
  "instagram",
  "tiktok",
  "linkedin",
  "partiful",
  "reddit",
];

export const META_CITIES: readonly MetaCity[] = ["nyc", "sf", "la", "chicago", "miami"];
export const META_DOORS: readonly MetaDoor[] = ["ntwrk", "friendship", "love", "career"];

function readNetwork() {
  const configured: unknown = JSON.parse(process.env.AUTOGTM_NETWORK
    || readFileSync(new URL("../../../packages/engine/data/operations/network.json", import.meta.url), "utf8"));
  const value = (key: string) => {
    const text = isRecord(configured) ? configured[key] : undefined;
    if (typeof text !== "string") throw new Error("Set AUTOGTM_NETWORK to JSON with name, sms and the four site domains");
    return text;
  };
  return { sms: value("sms"), doors: { ntwrk: value("ntwrk"), friendship: value("friendship"), love: value("love"), career: value("career") } };
}

const network = readNetwork();
export const META_SMS_NUMBER = network.sms;
const META_SMS_SPACED = META_SMS_NUMBER.replace(/^\+1(\d{3})(\d{3})(\d{4})$/u, "+1 $1-$2-$3");

export const META_DOOR_DOMAINS: Readonly<Record<MetaDoor, string>> = network.doors;

const MAX_SKILL_BYTES = 262_144;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const MIN_K_ANONYMITY_FLOOR = 5;

const REQUIRED_SKILL_GATES = [
  "pauseOnLogin: true",
  "pauseOnCaptcha: true",
  "pauseOnPayment: true",
  "pauseOnUnexpectedDialog: true",
  "neverBypassSecurity: true",
  "neverAutoResendOnUncertain: true",
] as const;

const EMAIL_PATTERN = /\b[^\s@,;<>]+@[a-z0-9.-]+\.[a-z]{2,63}\b/giu;
const PHONE_PATTERN = /(?<!\d)\+?\d[\d\s().-]{7,18}\d(?!\d)/gu;
const SECRET_PATTERN =
  /(?:-----BEGIN .*PRIVATE KEY-----|\b(?:api[_ -]?key|authorization|password|secret|access[_ -]?token|refresh[_ -]?token|cookie|session[_ -]?id)\s*[:=]\s*\S+|\bbearer\s+\S+|\b(?:sk[-_]|gh[pousr]_|github_pat_|AKIA|xox[baprs]-|eyJ)[a-z0-9_.-]{12,}|[\u202a-\u202e\u2066-\u2069])/giu;
const SMS_PLACEHOLDER_RAW = "__AUTOGTM_NETWORK_SMS_RAW__";
const SMS_PLACEHOLDER_FMT = "__AUTOGTM_NETWORK_SMS_FMT__";

export function defaultSkillsDir(): string {
  return fileURLToPath(new URL("../../../.agents/skills/cua", import.meta.url));
}

export function sanitizeZeroPiiText(raw: string): string {
  const shielded = raw
    .replaceAll(META_SMS_NUMBER, SMS_PLACEHOLDER_RAW)
    .replaceAll(META_SMS_SPACED, SMS_PLACEHOLDER_FMT);
  const scrubbed = shielded
    .replace(SECRET_PATTERN, "[redacted-secret]")
    .replace(EMAIL_PATTERN, "[redacted-email]")
    .replace(PHONE_PATTERN, "[redacted-phone]");
  return scrubbed
    .replaceAll(SMS_PLACEHOLDER_RAW, META_SMS_NUMBER)
    .replaceAll(SMS_PLACEHOLDER_FMT, META_SMS_SPACED);
}

function parseDocData(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function parseMetaCity(value: unknown): MetaCity {
  return value === "nyc" || value === "sf" || value === "la" || value === "chicago" || value === "miami"
    ? value
    : "nyc";
}

function parseMetaDoor(value: unknown): MetaDoor {
  return value === "ntwrk" || value === "friendship" || value === "love" || value === "career"
    ? value
    : "ntwrk";
}

function parseTriageStatus(value: unknown): MetaTriageStatus {
  switch (value) {
    case "pending_approval":
    case "approved":
    case "dismissed":
    case "blocked_suppressed":
    case "blocked_minor":
    case "no_reply_needed":
      return value;
    default:
      return "no_reply_needed";
  }
}

function isCuaPlatform(value: string): value is CuaPlatform {
  return (CUA_PLATFORMS as readonly string[]).includes(value);
}

function readRegularFileNoSymlink(canonicalDir: string, fileName: string): { path: string; raw: string } | null {
  const candidate = resolve(canonicalDir, fileName);
  const dirPrefix = canonicalDir.endsWith(sep) ? canonicalDir : canonicalDir + sep;
  if (!candidate.startsWith(dirPrefix) || basename(candidate) !== fileName) return null;
  try {
    const stat = lstatSync(candidate);
    if (!stat.isFile() || stat.isSymbolicLink()) return null;
    const real = realpathSync(candidate);
    if (real !== join(canonicalDir, fileName)) return null;
  } catch {
    return null;
  }
  let fd: number;
  try {
    fd = openSync(candidate, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size <= 0 || info.size > MAX_SKILL_BYTES) return null;
    const raw = readFileSync(fd, "utf8");
    return { path: candidate, raw };
  } finally {
    closeSync(fd);
  }
}

function parseInlineList(raw: string | undefined): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return [];
  return trimmed
    .slice(1, -1)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseSkillFrontmatter(content: string): {
  scalars: Record<string, string>;
  maps: Record<string, Record<string, string>>;
  body: string;
} | null {
  const normalized = content.replaceAll("\r\n", "\n");
  if (!normalized.startsWith("---\n")) return null;
  const end = normalized.indexOf("\n---\n", 4);
  if (end <= 4) return null;
  const block = normalized.slice(4, end);
  const body = normalized.slice(end + 5);
  const scalars: Record<string, string> = {};
  const maps: Record<string, Record<string, string>> = {};
  let activeMap: Record<string, string> | null = null;
  for (const line of block.split("\n")) {
    if (!line.trim()) continue;
    if (line.startsWith("  ") && activeMap) {
      const idx = line.indexOf(":");
      if (idx <= 2) continue;
      activeMap[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
      continue;
    }
    activeMap = null;
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (!value) {
      const nested: Record<string, string> = {};
      maps[key] = nested;
      activeMap = nested;
    } else {
      scalars[key] = value;
    }
  }
  return { scalars, maps, body };
}

function parseIntField(raw: string | undefined, fallback: number): number {
  if (!raw || !/^\d+$/u.test(raw)) return fallback;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) ? parsed : fallback;
}

interface ParsedSkillFile {
  platform: CuaPlatform;
  version: number;
  path: string;
  sha256: string;
  defaultSurface: string;
  surfaces: string[];
  driverBySurface: Record<string, string>;
  targetUrls: Record<string, string>;
  allowedHosts: string[];
  hourlyLimit: number;
  dailyLimit: number;
  minIntervalSeconds: number;
  mediaMaxBytes: number;
  safetyGatesVerified: boolean;
}

export function readCuaSkillFiles(skillsDir?: string): ParsedSkillFile[] {
  const dir = resolve(skillsDir ?? defaultSkillsDir());
  if (!existsSync(dir)) return [];
  let canonicalDir: string;
  try {
    const dirStat = lstatSync(dir);
    if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) return [];
    canonicalDir = realpathSync(dir);
  } catch {
    return [];
  }
  const results: ParsedSkillFile[] = [];
  for (const platform of CUA_PLATFORMS) {
    const file = readRegularFileNoSymlink(canonicalDir, `${platform}.md`);
    if (!file) continue;
    const parsed = parseSkillFrontmatter(file.raw);
    if (!parsed || parsed.scalars.platform !== platform) continue;
    const sha256 = createHash("sha256").update(file.raw, "utf8").digest("hex");
    const surfaces = parseInlineList(parsed.scalars.surfaces);
    const allowedHosts = parseInlineList(parsed.scalars.allowedHosts);
    const safetyGatesVerified = REQUIRED_SKILL_GATES.every((gate) => parsed.body.includes(gate));
    results.push({
      platform,
      version: parseIntField(parsed.scalars.version, 1),
      path: `.agents/skills/cua/${platform}.md`,
      sha256,
      defaultSurface: parsed.scalars.defaultSurface ?? surfaces[0] ?? "browser",
      surfaces: surfaces.length > 0 ? surfaces : ["browser"],
      driverBySurface: parsed.maps.driverBySurface ?? { browser: "chrome-devtools" },
      targetUrls: parsed.maps.targetUrls ?? {},
      allowedHosts,
      hourlyLimit: parseIntField(parsed.scalars.hourlyLimit, 2),
      dailyLimit: parseIntField(parsed.scalars.dailyLimit, 6),
      minIntervalSeconds: parseIntField(parsed.scalars.minIntervalSeconds, 900),
      mediaMaxBytes: parseIntField(parsed.scalars.mediaMaxBytes, 16_252_928),
      safetyGatesVerified,
    });
  }
  return results;
}

function parseMetaTriageItems(db: DatabaseSync, productId: string): {
  items: MetaTriageItem[];
  counts: MetaTriageCounts;
} {
  const rows = db
    .prepare("SELECT key, data FROM documents WHERE scope=? AND collection='meta-triage' ORDER BY key")
    .all(productId);
  const items: MetaTriageItem[] = [];
  const counts: MetaTriageCounts = {
    total: 0,
    pendingApproval: 0,
    approved: 0,
    dismissed: 0,
    blockedSuppressed: 0,
    blockedMinor: 0,
    noReplyNeeded: 0,
  };
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const key = str(row.key);
    const doc = parseDocData(row.data);
    if (!key || !doc) continue;
    const city = parseMetaCity(doc.city);
    const door = parseMetaDoor(doc.door);
    const status = parseTriageStatus(doc.status);
    const rawDraft = optStr(doc.draftReply);
    const draftReply = rawDraft ? sanitizeZeroPiiText(rawDraft) : null;
    const rawWebUrl = optStr(doc.handoffWebUrl);
    const rawSmsUrl = optStr(doc.handoffSmsUrl);
    items.push({
      id: str(doc.id, key),
      externalId: str(doc.externalId),
      platform: str(doc.platform),
      sourceType: str(doc.sourceType, "api"),
      eventKind: str(doc.eventKind, "mention"),
      authorHash: str(doc.authorHash),
      city,
      door,
      doorDomain: META_DOOR_DOMAINS[door],
      campaignId: str(doc.campaignId),
      threadUrl: optStr(doc.threadUrl),
      contactId: optStr(doc.contactId),
      observedAt: num(doc.observedAt),
      ingestedAt: num(doc.ingestedAt),
      classification: str(doc.classification, "neutral"),
      status,
      privacyRedacted: bool(doc.privacyRedacted),
      inboundTextHash: str(doc.inboundTextHash),
      redactedSnippet: sanitizeZeroPiiText(str(doc.redactedSnippet).trim()).slice(0, 220),
      handoffWebUrl: rawWebUrl ? sanitizeZeroPiiText(rawWebUrl) : null,
      handoffSmsUrl: rawSmsUrl ? sanitizeZeroPiiText(rawSmsUrl) : null,
      draftReply,
      draftFingerprint: optStr(doc.draftFingerprint),
      autoSend: false,
      requiresHumanApproval: bool(doc.requiresHumanApproval),
      approvedBy: optStr(doc.approvedBy),
      approvedAt: optNum(doc.approvedAt),
      dismissedBy: optStr(doc.dismissedBy),
      dismissedAt: optNum(doc.dismissedAt),
      actionId: optStr(doc.actionId),
    });
    counts.total += 1;
    if (status === "pending_approval") counts.pendingApproval += 1;
    else if (status === "approved") counts.approved += 1;
    else if (status === "dismissed") counts.dismissed += 1;
    else if (status === "blocked_suppressed") counts.blockedSuppressed += 1;
    else if (status === "blocked_minor") counts.blockedMinor += 1;
    else counts.noReplyNeeded += 1;
  }
  items.sort((a, b) => b.observedAt - a.observedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { items, counts };
}

function parseCuaOutcomes(db: DatabaseSync, productId: string): CuaOutcomeSummary[] {
  const rows = db
    .prepare("SELECT key, data FROM documents WHERE scope=? AND collection='cua-run' ORDER BY key")
    .all(productId);
  const outcomes: CuaOutcomeSummary[] = [];
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const key = str(row.key);
    const doc = parseDocData(row.data);
    if (!key || !doc) continue;
    const browserProfile = isRecord(doc.browserProfile) ? doc.browserProfile : null;
    const evidence = str(doc.evidence);
    const postUrl = optStr(doc.postUrl);
    const receipt = optStr(doc.receipt);
    const profileId = optStr(doc.profileId) ?? (browserProfile ? optStr(browserProfile.profileId) : null);
    outcomes.push({
      id: str(doc.id, key),
      actionId: str(doc.actionId),
      platform: str(doc.platform),
      surface: str(doc.surface, "browser"),
      driver: str(doc.driver, "chrome-devtools"),
      state: str(doc.state, "paused_dialog"),
      fingerprint: str(doc.fingerprint),
      evidence: evidence === postUrl || evidence === receipt ? evidence : sanitizeZeroPiiText(evidence),
      postUrl,
      receipt,
      profileId,
      reviewer: str(doc.reviewer),
      recordedAt: num(doc.recordedAt),
      requiresHumanAction: bool(doc.requiresHumanAction),
      autoRetryAllowed: false,
    });
  }
  outcomes.sort((a, b) => b.recordedAt - a.recordedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return outcomes;
}

function readActionPacing(db: DatabaseSync, productId: string, recorded: Set<string>) {
  const reserved = new Map<CuaPlatform, number>();
  const confirmed = new Map<CuaPlatform, number[]>();
  const rows = db
    .prepare("SELECT data FROM documents WHERE scope=? AND collection='action'")
    .all(productId);
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const doc = parseDocData(row.data);
    if (!doc || !isRecord(doc.state) || !isRecord(doc.packet)) continue;
    const phase = str(doc.state.phase);
    const channel = str(doc.packet.channel).toLowerCase();
    const targetUrl = str(doc.packet.link || doc.packet.target).toLowerCase();
    const platform = isCuaPlatform(channel)
      ? channel
      : channel === "events" && /^https:\/\/(?:www\.)?partiful\.com\//u.test(targetUrl)
        ? "partiful"
        : null;
    if (!platform) continue;
    if (phase === "Reserved" && !bool(doc.erased)) reserved.set(platform, (reserved.get(platform) ?? 0) + 1);
    if (phase === "Confirmed" && !recorded.has(str(doc.packet.id)) && !doc.packet.provider && !doc.packet.community &&
        !["research", "record"].includes(str(doc.packet.kind))) {
      confirmed.set(platform, [...(confirmed.get(platform) ?? []), num(doc.verifiedAt, num(doc.reservedAt, num(doc.created)))]);
    }
  }
  return { reserved, confirmed };
}

function parseSupplyDeficits(db: DatabaseSync, productId: string): SupplyDeficitsSnapshot | null {
  const row = db
    .prepare("SELECT data FROM documents WHERE scope=? AND collection='network-deficits' AND key='latest'")
    .get(productId);
  const doc = parseDocData(isRecord(row) ? row.data : undefined);
  if (!doc || !isRecord(doc.payload)) return null;
  const kFloor = Math.max(MIN_K_ANONYMITY_FLOOR, num(doc.kFloor), num(doc.payload.kFloor));
  const rawDeficits = Array.isArray(doc.payload.deficits) ? doc.payload.deficits : [];
  const cohorts: SupplyDeficitCohort[] = [];
  for (const entry of rawDeficits) {
    if (!isRecord(entry)) continue;
    const activeAdults = num(entry.activeAdults);
    const waitingAdults = num(entry.waitingAdults, -1);
    const openTicketCount = num(entry.openTicketCount, -1);
    if (!Number.isSafeInteger(activeAdults) || activeAdults < kFloor ||
        [waitingAdults, openTicketCount].some(count => !Number.isSafeInteger(count) || (count !== 0 && count < kFloor))) continue;
    const door = str(entry.appId, "ntwrk");
    const doorKey = parseMetaDoor(door);
    cohorts.push({
      city: sanitizeZeroPiiText(str(entry.city)),
      door,
      siteDomain: META_DOOR_DOMAINS[doorKey],
      priority: str(entry.priority, "medium"),
      deficitScore: num(entry.deficitScore),
      activeAdults,
      waitingAdults,
      openTicketCount,
      topTags: strList(entry.topTags).map((tag) => sanitizeZeroPiiText(tag)),
    });
  }
  return {
    syncedAt: num(doc.syncedAt),
    kFloor,
    digest: str(doc.digest),
    cohorts,
  };
}

function parseScoutRuns(db: DatabaseSync, productId: string): MetaScoutRunSummary[] {
  const rows = db
    .prepare("SELECT key, data FROM documents WHERE scope=? AND collection='meta-scout' ORDER BY key")
    .all(productId);
  const runs: MetaScoutRunSummary[] = [];
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const key = str(row.key);
    const doc = parseDocData(row.data);
    if (!key || !doc) continue;
    runs.push({
      id: str(doc.id, key),
      source: str(doc.source, "single-player"),
      city: str(doc.city, "nyc"),
      door: str(doc.door, "ntwrk"),
      campaignId: str(doc.campaignId),
      tags: strList(doc.tags).map((tag) => sanitizeZeroPiiText(tag)),
      createdAt: num(doc.createdAt),
      taskCount: num(doc.taskCount),
      planDigest: str(doc.planDigest),
      zeroPiiVerified: true,
    });
  }
  runs.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return runs;
}

interface EnrolledAccountRef {
  id: string;
  channel: string;
  sender: string;
  suspended: boolean;
}

function parseEnrolledAccounts(db: DatabaseSync, productId: string): EnrolledAccountRef[] {
  const rows = db
    .prepare("SELECT key, data FROM documents WHERE scope=? AND collection='account' ORDER BY key")
    .all(productId);
  const accounts: EnrolledAccountRef[] = [];
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const key = str(row.key);
    const doc = parseDocData(row.data);
    if (!key || !doc) continue;
    accounts.push({
      id: str(doc.id, key),
      channel: str(doc.channel).toLowerCase(),
      sender: str(doc.sender),
      suspended: bool(doc.suspended),
    });
  }
  return accounts;
}

function parseEngineBrowserProfiles(
  rawProfiles: unknown,
  productId: string,
  accounts: readonly EnrolledAccountRef[],
): {
  profileRoot: string | null;
  isolationScope: string;
  missingPlatforms: CuaPlatform[];
  byPlatform: Map<CuaPlatform, CuaBrowserProfileSummary>;
  fromEngine: boolean;
} {
  const byPlatform = new Map<CuaPlatform, CuaBrowserProfileSummary>();
  if (!isRecord(rawProfiles)) {
    return {
      profileRoot: null,
      isolationScope: "product-platform-account",
      missingPlatforms: [],
      byPlatform,
      fromEngine: false,
    };
  }
  const profileRoot = optStr(rawProfiles.profileRoot) ?? optStr(rawProfiles.rootDir);
  const isolationScope = str(rawProfiles.isolationScope, "product-platform-account");
  const missingPlatforms = strList(rawProfiles.missingPlatforms).filter((p): p is CuaPlatform => isCuaPlatform(p));
  const fromEngine = rawProfiles.op === "profiles" || profileRoot !== null;
  const candidates = Array.isArray(rawProfiles.profiles)
    ? rawProfiles.profiles
    : Array.isArray(rawProfiles.items)
      ? rawProfiles.items
      : [];
  const suspended = (accountId: string | null) => accounts.some((acc) => acc.id === accountId && acc.suspended);
  for (const entry of candidates) {
    if (!isRecord(entry)) continue;
    const profileObj = isRecord(entry.browserProfile) ? entry.browserProfile : entry;
    const rawPlatform = str(profileObj.platform || entry.platform).toLowerCase();
    if (!isCuaPlatform(rawPlatform) || profileObj.productId !== productId ||
        profileObj.singleAccountRequired !== true || profileObj.isolationScope !== "product-platform-account") continue;
    const profileId = str(profileObj.profileId || profileObj.id);
    const profileDir = str(profileObj.profileDir || profileObj.dir);
    if (!profileId || !profileDir) continue;
    const accountId = optStr(profileObj.accountId);
    const bound = byPlatform.get(rawPlatform);
    if (bound && (suspended(accountId) || !suspended(bound.accountId))) continue;
    const expectedAccount = optStr(profileObj.expectedAccount) ?? accountId;
    const expectedHandle = optStr(profileObj.expectedHandle) ?? optStr(profileObj.sender);
    byPlatform.set(rawPlatform, {
      productId: str(profileObj.productId, productId),
      platform: rawPlatform,
      accountId,
      profileId,
      profileDir,
      expectedAccount,
      expectedHandle,
      singleAccountRequired: true,
      isolatedPerProduct: true,
      isolationScope: str(profileObj.isolationScope, isolationScope),
      initialized: bool(profileObj.initialized),
      profileDigest: optStr(profileObj.profileDigest),
      status: expectedAccount || expectedHandle ? "bound" : "unconfigured",
      source: "engine",
    });
  }
  return { profileRoot, isolationScope, missingPlatforms, byPlatform, fromEngine };
}

function buildFallbackProfile(
  dbPath: string,
  productId: string,
  platform: CuaPlatform,
  accounts: readonly EnrolledAccountRef[],
  profileRootOverride: string | null,
  fromEngine: boolean,
): CuaBrowserProfileSummary {
  const expectedChannel = platform === "partiful" ? "events" : platform;
  const match =
    accounts.find((acc) => !acc.suspended && (acc.channel === platform || acc.channel === expectedChannel)) ??
    accounts.find((acc) => acc.channel === platform || acc.channel === expectedChannel) ??
    null;
  const root = profileRootOverride ?? `${resolve(dbPath)}.profiles`;
  const slug = productId.toLowerCase().replace(/[^a-z0-9-]+/gu, "-").replace(/-+/gu, "-").replace(/^-+|-+$/gu, "").slice(0, 32) || "product";
  const dirHash = createHash("sha256")
    .update(JSON.stringify(["cua-browser", productId, platform, match?.id ?? "unassigned"]), "utf8")
    .digest("hex");
  return {
    productId,
    platform,
    accountId: match?.id ?? null,
    profileId: `cua-${slug}-${platform}-${dirHash.slice(0, 12)}`,
    profileDir: join(root, `cua-${dirHash.slice(0, 32)}`),
    expectedAccount: match?.sender ?? null,
    expectedHandle: match?.sender ?? null,
    singleAccountRequired: true,
    isolatedPerProduct: true,
    isolationScope: "product-platform-account",
    initialized: false,
    profileDigest: null,
    status: fromEngine && !match ? "unconfigured" : "fallback",
    source: "fallback",
  };
}

export function parseMetaHandoffLinkPreview(raw: unknown): MetaHandoffLinkPreview | null {
  if (!isRecord(raw)) return null;
  const link = isRecord(raw.link) ? raw.link : raw;
  const webUrl = optStr(link.webUrl);
  const smsUrl = optStr(link.smsUrl);
  const prefillText = optStr(link.prefillText);
  const linkDigest = optStr(link.linkDigest);
  if (!webUrl || !smsUrl || !prefillText || !linkDigest) return null;
  const door = parseMetaDoor(link.door);
  return {
    door,
    domain: str(link.domain, META_DOOR_DOMAINS[door]),
    city: parseMetaCity(link.city),
    platform: str(link.platform, "x"),
    campaignId: str(link.campaignId),
    webUrl: sanitizeZeroPiiText(webUrl),
    smsNumber: META_SMS_NUMBER,
    smsUrl: sanitizeZeroPiiText(smsUrl),
    prefillText: sanitizeZeroPiiText(prefillText),
    zeroPiiVerified: true,
    linkDigest,
  };
}

export interface ReadMetaCuaOptions {
  skillsDir?: string;
  engineProfiles?: unknown;
  defaultHandoffPreview?: MetaHandoffLinkPreview | null;
  nowMs?: number;
}

export function readMetaCuaSnapshot(
  dbPath: string,
  productId: string,
  options?: ReadMetaCuaOptions,
): MetaCuaSnapshot {
  const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 });
  try {
    const modeRow = db
      .prepare("SELECT data FROM documents WHERE scope='workspace' AND collection='mode' AND key='clock'")
      .get();
    const modeDoc = parseDocData(isRecord(modeRow) ? modeRow.data : undefined);
    const ledgerNow = num(modeDoc?.time);
    const referenceNow = options?.nowMs ?? (ledgerNow > 0 ? ledgerNow : Date.now());

    const { items: triageItems, counts: triageCounts } = parseMetaTriageItems(db, productId);
    const cuaOutcomes = parseCuaOutcomes(db, productId);
    const actionPacing = readActionPacing(db, productId,
      new Set(cuaOutcomes.filter((item) => item.state === "completed").map((item) => item.actionId)));
    const supplyDeficits = parseSupplyDeficits(db, productId);
    const scoutRuns = parseScoutRuns(db, productId);
    const enrolledAccounts = parseEnrolledAccounts(db, productId);

    const parsedSkills = readCuaSkillFiles(options?.skillsDir);
    const engineProfiles = parseEngineBrowserProfiles(options?.engineProfiles, productId, enrolledAccounts);
    const fallbackRoot = `${resolve(dbPath)}.profiles`;

    const skills: CuaSkillSummary[] = parsedSkills.map((skill) => {
      const platformRuns = cuaOutcomes.filter((item) => item.platform === skill.platform);
      const completed = platformRuns.filter((item) => item.state === "completed");
      const paused = platformRuns.filter((item) => item.state.startsWith("paused_"));
      const reserved = actionPacing.reserved.get(skill.platform) ?? 0;
      const sentAt = [...completed.map((item) => item.recordedAt), ...(actionPacing.confirmed.get(skill.platform) ?? [])];
      const hourlyUsed = sentAt.filter((time) => referenceNow - time < HOUR_MS).length + reserved;
      const dailyUsed = sentAt.filter((time) => referenceNow - time < DAY_MS).length + reserved;
      const lastRunAt = platformRuns.length > 0 ? Math.max(...platformRuns.map((item) => item.recordedAt)) : null;
      const browserProfile =
        engineProfiles.byPlatform.get(skill.platform) ??
        buildFallbackProfile(
          dbPath,
          productId,
          skill.platform,
          enrolledAccounts,
          engineProfiles.profileRoot,
          engineProfiles.fromEngine,
        );
      return {
        ...skill,
        hourlyUsed,
        dailyUsed,
        completedRuns: completed.length,
        pausedRuns: paused.length,
        lastRunAt,
        browserProfile,
      };
    });

    const missingPlatforms = CUA_PLATFORMS.filter(platform => engineProfiles.byPlatform.get(platform)?.status !== "bound");

    const profileIsolation: CuaProfileIsolationSummary = {
      isolatedPerProduct: true,
      singleAccountRequired: true,
      isolationScope: engineProfiles.isolationScope,
      profileRoot: engineProfiles.profileRoot ?? fallbackRoot,
      boundCount: skills.filter((item) => item.browserProfile.status === "bound").length,
      missingPlatforms,
      source: engineProfiles.fromEngine ? "engine" : "fallback",
    };

    return {
      productId,
      autoSend: false,
      zeroPiiVerified: true,
      triageCounts,
      triageItems,
      skills,
      cuaOutcomes,
      profileIsolation,
      supplyDeficits,
      scoutRuns,
      defaultHandoffPreview: options?.defaultHandoffPreview ?? null,
    };
  } finally {
    db.close();
  }
}

export interface StoredMetaTriageRef {
  id: string;
  status: MetaTriageStatus;
  platform: string;
  eventKind: string;
  contactId: string | null;
  draftFingerprint: string | null;
}

export function readMetaTriageRecord(
  dbPath: string,
  productId: string,
  triageId: string,
): StoredMetaTriageRef | null {
  if (!ID_PATTERN.test(productId) || !ID_PATTERN.test(triageId)) return null;
  const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 });
  try {
    const row = db
      .prepare("SELECT data FROM documents WHERE scope=? AND collection='meta-triage' AND key=?")
      .get(productId, triageId);
    const doc = parseDocData(isRecord(row) ? row.data : undefined);
    if (!doc) return null;
    const rawFp = optStr(doc.draftFingerprint);
    return {
      id: str(doc.id, triageId),
      status: parseTriageStatus(doc.status),
      platform: str(doc.platform),
      eventKind: str(doc.eventKind),
      contactId: optStr(doc.contactId),
      draftFingerprint: rawFp && SHA256_PATTERN.test(rawFp) ? rawFp : null,
    };
  } finally {
    db.close();
  }
}
