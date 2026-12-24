import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  type DomainAuditItem,
  type DomainCheckResponse,
  type DomainDeliverabilityFix,
  type DomainDeliverabilityGrade,
  type DomainDkimSelectorCheck,
  type DomainsAuditResponse,
  type ProviderDnsRecordBlueprint,
  type ProviderSetupBlueprint,
  type SyncedFounderMeeting,
  type SyncedMeetingsResponse,
} from "../src/console/gojiberry-types.ts";
import { assertNoApiSecrets } from "./hq-roster.ts";
import { bool, isRecord, num, optNum, optStr, str, strList } from "./ledger-reader.ts";
import { type MetaBridgeErrorFactory } from "./meta-cua-bridge.ts";

export interface DefaultHqDomainMeta {
  domain: string;
  projectId: string | null;
  projectLabel: string;
  owner: "nubs" | "shaw";
}

export const DEFAULT_HQ_DOMAINS: readonly DefaultHqDomainMeta[] = [
  { domain: "alphacompute.ai", projectId: "alpha-phone", projectLabel: "Alpha Phone", owner: "nubs" },
  { domain: "alphaphone.dev", projectId: "alpha-phone", projectLabel: "Alpha Phone", owner: "nubs" },
  { domain: "ntwrk.party", projectId: "the-network-vip", projectLabel: "The Network", owner: "nubs" },
  { domain: "nubscarson.com", projectId: "nubs-personal", projectLabel: "Nubs Personal", owner: "nubs" },
  { domain: "meatproxy.help", projectId: "meat-proxy", projectLabel: "Meat Proxy", owner: "nubs" },
  { domain: "slop.cash", projectId: "slop-cash", projectLabel: "Slop.cash", owner: "shaw" },
  { domain: "slop.tech", projectId: "slop-tech", projectLabel: "Slop.tech", owner: "shaw" },
  { domain: "nubs.site", projectId: "nubs-personal", projectLabel: "Nubs Personal", owner: "nubs" },
];

const DEFAULT_DOMAIN_BY_HOST = new Map(DEFAULT_HQ_DOMAINS.map((item) => [item.domain, item]));
const DOMAIN_HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/u;
const MAX_MEETING_FILE_BYTES = 5 * 1024 * 1024;
const DEFAULT_DOMAIN_CACHE_TTL_MS = 5 * 60 * 1000;

export function normalizeDomainInput(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned =
    raw
      .trim()
      .normalize("NFKC")
      .toLowerCase()
      .replace(/^https?:\/\//u, "")
      .replace(/^www\./u, "")
      .split(/[/?#]/u)[0]
      ?.replace(/\.+$/u, "") ?? "";
  if (!cleaned || cleaned.length > 253) return null;
  return DOMAIN_HOST_RE.test(cleaned) ? cleaned : null;
}

function buildFallbackBlueprints(domain: string): ProviderSetupBlueprint[] {
  return [
    {
      id: "cloudflare-resend",
      name: "Cloudflare Email Routing + Resend",
      summary:
        "Free inbound forwarding via Cloudflare Email Routing to your personal inbox paired with Resend authenticated outbound delivery.",
      inboundPath: `Cloudflare Email Routing (*.mx.cloudflare.net) -> forward @${domain} to personal inbox`,
      outboundPath: `Resend outbound bounce subdomain (send.${domain}) + DKIM (resend._domainkey.${domain})`,
      secretRefs: [
        "CLOUDFLARE_API_TOKEN (local env or 1Password · GTM Vault — never stored in repo or SQLite)",
        "RESEND_API_KEY (local env or 1Password · GTM Vault — never stored in repo or SQLite)",
      ],
      notes: [
        "Enable Email Routing in Cloudflare DNS to provision route1/route2/route3.mx.cloudflare.net MX records and forward replies to your personal email.",
        `Add ${domain} in Resend to verify the region-specific feedback-smtp host on send.${domain} and paste your exact RSA key into resend._domainkey.${domain}.`,
        "Keep CLOUDFLARE_API_TOKEN and RESEND_API_KEY strictly in local environment variables or 1Password.",
      ],
      records: [
        {
          type: "MX",
          host: domain,
          priority: 10,
          ttl: 3600,
          value: "route1.mx.cloudflare.net",
          purpose: "Cloudflare Email Routing inbound (primary)",
        },
        {
          type: "MX",
          host: domain,
          priority: 20,
          ttl: 3600,
          value: "route2.mx.cloudflare.net",
          purpose: "Cloudflare Email Routing inbound (secondary)",
        },
        {
          type: "MX",
          host: domain,
          priority: 30,
          ttl: 3600,
          value: "route3.mx.cloudflare.net",
          purpose: "Cloudflare Email Routing inbound (tertiary)",
        },
        {
          type: "TXT",
          host: domain,
          ttl: 3600,
          value: "v=spf1 include:_spf.mx.cloudflare.net ~all",
          purpose: "Root SPF authorizing Cloudflare Email Routing",
        },
        {
          type: "MX",
          host: `send.${domain}`,
          priority: 10,
          ttl: 3600,
          value: "feedback-smtp.us-east-1.amazonses.com",
          purpose: "Resend outbound bounce / Return-Path MX (match your Resend region)",
        },
        {
          type: "TXT",
          host: `send.${domain}`,
          ttl: 3600,
          value: "v=spf1 include:amazonses.com ~all",
          purpose: "Resend outbound SPF on send subdomain",
        },
        {
          type: "TXT",
          host: `resend._domainkey.${domain}`,
          ttl: 3600,
          value: "p=<PASTE_RESEND_DKIM_PUBLIC_KEY>",
          purpose: "Resend DKIM public key (copy exact p= string from Resend Domains)",
        },
        {
          type: "TXT",
          host: `_dmarc.${domain}`,
          ttl: 3600,
          value: `v=DMARC1; p=quarantine; pct=100; rua=mailto:dmarc@${domain}; adkim=r; aspf=r`,
          purpose: "DMARC policy required by Gmail and Yahoo bulk sender rules",
        },
      ],
    },
    {
      id: "google-workspace-gmail",
      name: "Google Workspace / Personal Gmail",
      summary:
        "Direct Google Workspace custom-domain DNS, or Cloudflare Email Routing forwarding into a Personal Gmail isolated Chrome profile.",
      inboundPath: "Google Workspace MX (smtp.google.com) or Cloudflare Email Routing -> Personal Gmail",
      outboundPath:
        "Google Workspace mailbox or Personal Gmail supervised CUA profile via .agents/skills/cua/gmail.md (STOP before Send)",
      secretRefs: [
        "1Password · GTM Vault (isolated Chrome profile login — never plaintext passwords)",
        ".agents/skills/cua/gmail.md (supervised staging only; armed: false, autoSend: false, sends: 0)",
      ],
      notes: [
        "For Google Workspace seats: publish smtp.google.com MX, _spf.google.com SPF, and google._domainkey DKIM from Google Admin.",
        "For Personal Gmail without Workspace seats: keep Cloudflare Email Routing MX records forwarding to your personal Gmail, and bind a dedicated Chrome profile via .agents/skills/cua/gmail.md.",
        "AutoGTM always stops before Send in Gmail compose until a human reviews and clicks Send.",
      ],
      records: [
        {
          type: "MX",
          host: domain,
          priority: 1,
          ttl: 3600,
          value: "smtp.google.com",
          purpose: "Google Workspace inbound MX (modern single-MX record)",
        },
        {
          type: "TXT",
          host: domain,
          ttl: 3600,
          value: "v=spf1 include:_spf.google.com ~all",
          purpose: "Google Workspace SPF authorization",
        },
        {
          type: "TXT",
          host: `google._domainkey.${domain}`,
          ttl: 3600,
          value: "v=DKIM1; k=rsa; p=<PASTE_GOOGLE_WORKSPACE_DKIM_KEY>",
          purpose: "Google Workspace DKIM key (Admin Console -> Gmail -> Authenticate email)",
        },
        {
          type: "TXT",
          host: `_dmarc.${domain}`,
          ttl: 3600,
          value: `v=DMARC1; p=quarantine; pct=100; rua=mailto:dmarc@${domain}; adkim=s; aspf=s`,
          purpose: "DMARC alignment policy for Google Workspace sending",
        },
      ],
    },
  ];
}

function decodeGrade(value: unknown): DomainDeliverabilityGrade {
  if (value === "A+" || value === "A" || value === "B" || value === "C" || value === "D") return value;
  return "F";
}

function decodeRecordType(value: unknown): ProviderDnsRecordBlueprint["type"] {
  if (value === "MX" || value === "CNAME") return value;
  return "TXT";
}

function decodeFixType(value: unknown): DomainDeliverabilityFix["recordType"] {
  if (value === "MX" || value === "SPF" || value === "DMARC") return value;
  return "DKIM";
}

function decodeFixSeverity(value: unknown): DomainDeliverabilityFix["severity"] {
  if (value === "critical" || value === "high" || value === "medium") return value;
  return "info";
}

function decodeBlueprints(raw: unknown, domain: string): ProviderSetupBlueprint[] {
  if (!Array.isArray(raw)) return buildFallbackBlueprints(domain);
  const parsed: ProviderSetupBlueprint[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const id = item.id === "google-workspace-gmail" ? "google-workspace-gmail" : "cloudflare-resend";
    const records: ProviderDnsRecordBlueprint[] = Array.isArray(item.records)
      ? item.records.filter(isRecord).map((rec) => ({
          type: decodeRecordType(rec.type),
          host: str(rec.host),
          value: str(rec.value),
          ...(typeof rec.priority === "number" && Number.isFinite(rec.priority) ? { priority: rec.priority } : {}),
          ttl: num(rec.ttl, 3600),
          purpose: str(rec.purpose),
        }))
      : [];
    parsed.push({
      id,
      name: str(item.name),
      summary: str(item.summary),
      inboundPath: str(item.inboundPath),
      outboundPath: str(item.outboundPath),
      secretRefs: strList(item.secretRefs),
      notes: strList(item.notes),
      records,
    });
  }
  return parsed.length > 0 ? parsed : buildFallbackBlueprints(domain);
}

function decodeFixes(raw: unknown): DomainDeliverabilityFix[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).map((fix) => ({
    recordType: decodeFixType(fix.recordType),
    severity: decodeFixSeverity(fix.severity),
    host: str(fix.host),
    issue: str(fix.issue),
    suggestedRecord: str(fix.suggestedRecord),
  }));
}

function decodeDkimResults(raw: unknown): DomainDkimSelectorCheck[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).map((row) => ({
    selector: str(row.selector),
    host: str(row.host),
    found: bool(row.found),
    valid: bool(row.valid),
    revoked: bool(row.revoked),
    record: optStr(row.record),
  }));
}

function parseEngineDomainReport(
  domain: string,
  raw: unknown,
  checkedAt: number,
  cached: boolean,
): DomainAuditItem {
  const doc = isRecord(raw) ? raw : {};
  const mxDoc = isRecord(doc.mx) ? doc.mx : {};
  const spfDoc = isRecord(doc.spf) ? doc.spf : {};
  const dmarcDoc = isRecord(doc.dmarc) ? doc.dmarc : {};
  const dkimDoc = isRecord(doc.dkim) ? doc.dkim : {};
  const meta = DEFAULT_DOMAIN_BY_HOST.get(domain);

  return {
    domain,
    projectId: meta?.projectId ?? null,
    projectLabel: meta?.projectLabel ?? "Custom",
    owner: meta?.owner ?? "custom",
    custom: !meta,
    checkedAt,
    cached,
    score: num(doc.score),
    grade: decodeGrade(doc.grade),
    readyForColdEmail: bool(doc.readyForColdEmail),
    mx: {
      valid: bool(mxDoc.valid),
      nullMx: bool(mxDoc.nullMx),
      providerHint: optStr(mxDoc.providerHint),
      records: Array.isArray(mxDoc.records)
        ? mxDoc.records.filter(isRecord).map((row) => ({
            exchange: str(row.exchange),
            priority: num(row.priority),
          }))
        : [],
    },
    spf: {
      present: bool(spfDoc.present),
      valid: bool(spfDoc.valid),
      duplicateRecords: bool(spfDoc.duplicateRecords),
      qualifier: optStr(spfDoc.qualifier),
      lookupCount: num(spfDoc.lookupCount),
      exceedsLookupLimit: bool(spfDoc.exceedsLookupLimit),
      record: optStr(spfDoc.record),
    },
    dmarc: {
      present: bool(dmarcDoc.present),
      valid: bool(dmarcDoc.valid),
      host: str(dmarcDoc.host, `_dmarc.${domain}`),
      policy: optStr(dmarcDoc.policy),
      subdomainPolicy: optStr(dmarcDoc.subdomainPolicy),
      pct: optNum(dmarcDoc.pct),
      rua: optStr(dmarcDoc.rua),
      record: optStr(dmarcDoc.record),
    },
    dkim: {
      checkedSelectors: strList(dkimDoc.checkedSelectors),
      verifiedSelectors: strList(dkimDoc.verifiedSelectors),
      valid: bool(dkimDoc.valid),
      results: decodeDkimResults(dkimDoc.results),
    },
    fixes: decodeFixes(doc.fixes),
    providerBlueprints: decodeBlueprints(doc.providerBlueprints, domain),
    armed: false,
    autoSend: false,
    sends: 0,
  };
}

export type DomainAuditRunner = (domain: string) => Promise<unknown>;

export interface DomainAuditor {
  listDomains(options?: { refresh?: boolean }): Promise<DomainsAuditResponse>;
  checkDomain(rawDomain: unknown, makeError: MetaBridgeErrorFactory): Promise<DomainCheckResponse>;
}

export function createDomainAuditor(options: {
  runEngine: (args: readonly string[]) => Promise<unknown>;
  domainChecker?: DomainAuditRunner;
  ttlMs?: number;
}): DomainAuditor {
  const ttlMs = options.ttlMs ?? DEFAULT_DOMAIN_CACHE_TTL_MS;
  const cache = new Map<string, { item: DomainAuditItem; expiresAt: number }>();
  const customDomains: string[] = [];

  const auditSingle = async (domain: string, forceRefresh: boolean): Promise<DomainAuditItem> => {
    const now = Date.now();
    const cachedEntry = cache.get(domain);
    if (!forceRefresh && cachedEntry && cachedEntry.expiresAt > now) {
      return { ...cachedEntry.item, cached: true };
    }
    const raw = options.domainChecker
      ? await options.domainChecker(domain)
      : await options.runEngine(["check-domain", JSON.stringify({ domain })]);
    const checkedAt = Date.now();
    const item = parseEngineDomainReport(domain, raw, checkedAt, false);
    cache.set(domain, { item, expiresAt: checkedAt + ttlMs });
    return item;
  };

  const allTrackedDomains = (): string[] => [
    ...DEFAULT_HQ_DOMAINS.map((item) => item.domain),
    ...customDomains,
  ];

  return {
    async listDomains(opts) {
      const refresh = Boolean(opts?.refresh);
      const domains = await Promise.all(allTrackedDomains().map((domain) => auditSingle(domain, refresh)));
      return {
        ok: true,
        armed: false,
        autoSend: false,
        liveSends: 0,
        checkedAt: Date.now(),
        domains,
      };
    },
    async checkDomain(rawBody, makeError) {
      assertNoApiSecrets(rawBody, makeError);
      const rawDomain = isRecord(rawBody) ? rawBody.domain : rawBody;
      const domain = normalizeDomainInput(rawDomain);
      if (!domain) {
        throw makeError(400, "Provide a valid domain name (e.g. alphaphone.dev or yourdomain.com)");
      }
      const checked = await auditSingle(domain, true);
      if (!DEFAULT_DOMAIN_BY_HOST.has(domain) && !customDomains.includes(domain)) {
        customDomains.push(domain);
      }
      const domains = allTrackedDomains().flatMap((host) => {
        if (host === domain) return [checked];
        const entry = cache.get(host);
        return entry && entry.expiresAt > Date.now() ? [{ ...entry.item, cached: true }] : [];
      });
      return {
        ok: true,
        armed: false,
        autoSend: false,
        liveSends: 0,
        domain: checked,
        domains,
      };
    },
  };
}

function expandHomePath(raw: string): string {
  return raw.replace(/^~(?=\/|$)/u, homedir());
}

type MeetingsSourceKind = "local-meetings" | "private-hq";

function meetingsRoot(source: MeetingsSourceKind, explicit?: string): string {
  const home = process.env.AUTOGTM_HOME?.trim() || join(homedir(), ".autogtm");
  const configured = source === "local-meetings" ? process.env.AUTOGTM_MEETINGS_DIR : process.env.AUTOGTM_PRIVATE_HQ_DIR;
  return resolve(expandHomePath(explicit?.trim() || configured?.trim() || join(home, source)));
}

function readSafeMarkdownFile(filePath: string): string | null {
  let fd: number;
  try {
    fd = openSync(filePath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || info.size <= 0 || info.size > MAX_MEETING_FILE_BYTES) return null;
    return readFileSync(fd, "utf8");
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

function cleanMarkdownText(raw: string): string {
  return raw
    .replace(/\*\*([^*]+)\*\*/gu, "$1")
    .replace(/\*([^*]+)\*/gu, "$1")
    .replace(/`([^`]+)`/gu, "$1")
    .replace(/\s+/gu, " ")
    .trim();
}

const MEETING_TITLE_ACRONYMS = new Set([
  "ai",
  "api",
  "crm",
  "cua",
  "dns",
  "gtm",
  "hq",
  "irl",
  "lp",
  "mdm",
  "oss",
  "pmf",
  "pr",
  "sf",
  "vc",
  "vip",
]);

function isGenericMeetingHeading(raw: string): boolean {
  return /^Meeting(?:\s*[—–-]\s*.+)?$/iu.test(raw.trim());
}

function humanizeMeetingSlug(slug: string): string {
  const withoutDate = slug.replace(/^\d{4}-\d{2}-\d{2}[-_]+/u, "");
  const tokens = (withoutDate || slug).split(/[-_]+/u).filter(Boolean);
  if (tokens.length === 0) return slug;
  return tokens
    .map((token) => {
      const lower = token.toLowerCase();
      if (MEETING_TITLE_ACRONYMS.has(lower)) return lower.toUpperCase();
      return (token[0]?.toUpperCase() ?? "") + token.slice(1);
    })
    .join(" ");
}

function parseClockToSeconds(raw: string): number | null {
  const parts = raw.trim().split(":").map((part) => Number(part));
  if (parts.some((n) => !Number.isInteger(n) || n < 0)) return null;
  if (parts.length === 2) {
    const [mins, secs] = parts;
    if (mins === undefined || secs === undefined || secs >= 60) return null;
    return mins * 60 + secs;
  }
  if (parts.length === 3) {
    const [hours, mins, secs] = parts;
    if (hours === undefined || mins === undefined || secs === undefined || mins >= 60 || secs >= 60) return null;
    return hours * 3600 + mins * 60 + secs;
  }
  return null;
}

function findLastTranscriptSeconds(content: string): number | null {
  let maxSeconds: number | null = null;
  const regex = /^\*\*[^*\n]+\*\*\s*[·•-]\s*(\d{1,4}:\d{2}(?::\d{2})?)\b/gmu;
  let match: RegExpExecArray | null = regex.exec(content);
  while (match !== null) {
    const parsed = match[1] ? parseClockToSeconds(match[1]) : null;
    if (parsed !== null && (maxSeconds === null || parsed > maxSeconds)) {
      maxSeconds = parsed;
    }
    match = regex.exec(content);
  }
  return maxSeconds;
}

function formatMeetingDuration(rawDuration: string | null, content: string): string | null {
  const lastSpoken = findLastTranscriptSeconds(content);
  const declared = rawDuration ? parseClockToSeconds(rawDuration) : null;
  let effectiveSeconds: number | null = declared;
  const staleRecorder =
    declared !== null &&
    lastSpoken !== null &&
    declared > lastSpoken + 1800 &&
    ((lastSpoken >= 300 && declared > lastSpoken * 2) || (lastSpoken >= 60 && declared >= 4 * 3600));
  if (staleRecorder) {
    effectiveSeconds = lastSpoken;
  } else if (declared === null && lastSpoken !== null && lastSpoken > 0) {
    effectiveSeconds = lastSpoken;
  }
  if (effectiveSeconds === null) return rawDuration;
  if (effectiveSeconds < 3600) {
    const mins = Math.floor(effectiveSeconds / 60);
    const secs = effectiveSeconds % 60;
    return `${mins}:${String(secs).padStart(2, "0")}`;
  }
  const hours = Math.floor(effectiveSeconds / 3600);
  const mins = Math.floor((effectiveSeconds % 3600) / 60);
  return `${hours}h ${String(mins).padStart(2, "0")}m`;
}

function parseMeetingMarkdown(slug: string, content: string, source: MeetingsSourceKind): SyncedFounderMeeting {
  const transcriptIdx = content.indexOf("\n## Transcript");
  const preamble = transcriptIdx >= 0 ? content.slice(0, transcriptIdx) : content.slice(0, 4000);
  const lines = preamble.split(/\r?\n/u);

  let rawHeading: string | null = null;
  let started: string | null = null;
  let rawDuration: string | null = null;
  let hexId: string | null = null;

  for (const line of lines.slice(0, 30)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("# ") && rawHeading === null) {
      rawHeading = trimmed.slice(2).trim() || null;
    } else if (trimmed.startsWith("- Started:")) {
      started = trimmed.slice("- Started:".length).trim() || null;
    } else if (trimmed.startsWith("- Duration:")) {
      rawDuration = trimmed.slice("- Duration:".length).trim() || null;
    } else if (trimmed.startsWith("- Meeting:")) {
      hexId = trimmed.slice("- Meeting:".length).trim() || null;
    }
  }

  const title = rawHeading && !isGenericMeetingHeading(rawHeading) ? rawHeading : humanizeMeetingSlug(slug);
  const duration = formatMeetingDuration(rawDuration, content);

  let inSummary = false;
  const summaryParts: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^##\s+Summary\b/iu.test(trimmed)) {
      inSummary = true;
      continue;
    }
    if (inSummary && /^##\s+/u.test(trimmed)) {
      break;
    }
    if (inSummary && trimmed) {
      const stripped = trimmed.replace(/^[-*]\s+/u, "");
      summaryParts.push(cleanMarkdownText(stripped));
    }
  }

  const rawSummary = summaryParts
    .join(" · ")
    .replace(/:\s*·\s*/gu, " — ");
  const fallbackSummary =
    transcriptIdx >= 0
      ? `Local transcript ready${duration ? ` (${duration})` : ""} — copy prompt to search or summarize.`
      : "Synced founder meeting notes.";
  const summary =
    rawSummary.length > 360 ? `${rawSummary.slice(0, 357).trimEnd()}...` : rawSummary || fallbackSummary;

  const meetingsScript =
    source === "local-meetings" ? "~/.autogtm/local-meetings/meetings.sh" : "~/.autogtm/private-hq/meetings.sh";
  const copyPrompt = [
    `Use our ${source === "local-meetings" ? "Local" : "Private"} AutoGTM meeting "${title}" as context.`,
    "",
    "Read its summary and transcript:",
    `  ${meetingsScript} show ${slug}`,
    "",
    "Read summary only first:",
    `  ${meetingsScript} show ${slug} --summary`,
    "",
    "Find a topic, then read around the time it came up:",
    `  ${meetingsScript} search --meeting ${slug} "<words>"`,
    `  ${meetingsScript} show ${slug} --from <mm:ss> --to <mm:ss>`,
  ].join("\n");

  return {
    slug,
    title,
    started,
    duration,
    hexId,
    summary,
    copyPrompt,
  };
}

function readMeetingsFromDir(source: MeetingsSourceKind, explicit?: string): SyncedFounderMeeting[] {
  const root = meetingsRoot(source, explicit);
  const local = source === "local-meetings";
  const meetingsDir = local ? root : join(root, "notes", "meetings");
  for (const folder of local ? [root] : [root, join(root, "notes"), meetingsDir]) {
    if (!lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) return [];
  }

  const entries = readdirSync(meetingsDir, { withFileTypes: true });
  const meetings: SyncedFounderMeeting[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/iu.test(entry.name)) continue;
    if (entry.name.toLowerCase() === "readme.md") continue;
    const filePath = join(meetingsDir, entry.name);
    const content = readSafeMarkdownFile(filePath);
    if (!content) continue;
    const slug = entry.name.slice(0, -3);
    meetings.push(parseMeetingMarkdown(slug, content, source));
  }

  meetings.sort((a, b) => {
    const timeA = a.started ? Date.parse(a.started) : 0;
    const timeB = b.started ? Date.parse(b.started) : 0;
    if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) {
      return timeB - timeA;
    }
    return b.slug.localeCompare(a.slug);
  });

  return meetings;
}

export function readSyncedFounderMeetings(privateHqDir?: string, localMeetingsDir?: string): SyncedMeetingsResponse {
  const defaults = privateHqDir === undefined && localMeetingsDir === undefined;
  const local = defaults || localMeetingsDir !== undefined ? readMeetingsFromDir("local-meetings", localMeetingsDir) : [];
  const meetings = local.length || (!defaults && privateHqDir === undefined)
    ? local
    : readMeetingsFromDir("private-hq", privateHqDir);
  return { ok: true, armed: false, autoSend: false, liveSends: 0, meetings };
}
