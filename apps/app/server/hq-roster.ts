import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { Schema as S } from "effect";
import {
  type AccountRosterEntry,
  type HqPlaybooksSnapshot,
} from "../src/console/gojiberry-types.ts";
import { ID_PATTERN, isRecord, optStr, str, strList } from "./ledger-reader.ts";
import { type MetaBridgeErrorFactory } from "./meta-cua-bridge.ts";

const MAX_SCREENSHOT_BYTES = 25 * 1024 * 1024;

const IMAGE_MIME_BY_EXT: ReadonlyMap<string, string> = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
]);

const FORBIDDEN_SECRET_KEYS = new Set([
  "password",
  "passwd",
  "passphrase",
  "pwd",
  "secret",
  "secretkey",
  "apikey",
  "token",
  "accesstoken",
  "refreshtoken",
  "cookie",
  "cookies",
  "setcookie",
  "authorization",
  "credentials",
  "credential",
  "privatekey",
  "sessiontoken",
  "bearer",
  "csrftoken",
  "authtoken",
  "clientsecret",
]);

const SECRET_VALUE_PATTERN = /\b(?:sk-[a-zA-Z0-9_-]{12,}|gh[pousr]_[a-zA-Z0-9]{12,}|github_pat_[a-zA-Z0-9_]{12,}|AKIA[A-Z0-9]{16}|xox[baprs]-[a-zA-Z0-9-]{10,}|Bearer\s+[a-zA-Z0-9._-]{16,}|eyJ[a-zA-Z0-9_-]{10,}\.eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}|(?:password|passwd|passphrase|secret|api[_-]?key|(?:access|refresh|session|auth)[_-]?token|ct0|cookie|set-cookie|authorization)\s*[:=]\s*\S+)/iu;
const PRIVATE_KEY_HEADER_PATTERN = /-----BEGIN\s+(?:RSA\s+|EC\s+|OPENSSH\s+)?PRIVATE\s+KEY-----/iu;

const decodeRosterDoc = S.decodeUnknownOption(S.Struct({
  id: S.NonEmptyString,
  projectId: S.NonEmptyString,
  platform: S.NonEmptyString,
  label: S.NonEmptyString,
  handleOrEmail: S.NonEmptyString,
  accountType: S.optionalKey(S.Literals(["personal_gmail", "proton_mail", "google_workspace", "domain_email", "social"])),
  chromeProfile: S.NonEmptyString,
  owner: S.Literals(["nubs", "shaw"]),
  loginStatus: S.Literals(["ready", "needs_login", "warm"]),
  vaultRef: S.NonEmptyString,
  notes: S.NullOr(S.String),
  updatedAt: S.Int,
}));

let cachedPlaybooks: HqPlaybooksSnapshot | undefined;

export function loadHqPlaybooksFixture(): HqPlaybooksSnapshot {
  if (cachedPlaybooks) return cachedPlaybooks;
  const fixturePath = fileURLToPath(
    new URL("../../../packages/engine/fixtures/launch/hq-playbooks.json", import.meta.url),
  );
  const raw: unknown = JSON.parse(readFileSync(fixturePath, "utf8"));
  const doc = isRecord(raw) ? raw : {};
  const agentPrompts = Array.isArray(doc.agentPrompts)
    ? doc.agentPrompts.filter(isRecord).map((item) => ({
        id: str(item.id),
        client: str(item.client),
        command: str(item.command, "pnpm gtm mcp"),
        prompt: str(item.prompt),
      }))
    : [];
  const ng = isRecord(doc.networkGuerrilla) ? doc.networkGuerrilla : {};
  const clubs = isRecord(ng.irlClubs) ? ng.irlClubs : {};
  const rawProjects = isRecord(doc.projectPlaybooks) ? doc.projectPlaybooks : {};
  const projectPlaybooks: HqPlaybooksSnapshot["projectPlaybooks"] = {};
  for (const [key, value] of Object.entries(rawProjects)) {
    if (!isRecord(value)) continue;
    projectPlaybooks[key] = {
      headline: str(value.headline),
      northStar: str(value.northStar),
      campaigns: Array.isArray(value.campaigns)
        ? value.campaigns.filter(isRecord).map((c) => ({
            id: str(c.id),
            name: str(c.name),
            status: str(c.status, "Ready"),
            channel: str(c.channel),
            summary: str(c.summary),
          }))
        : [],
      bullets: strList(value.bullets),
    };
  }
  cachedPlaybooks = {
    agentPrompts,
    networkGuerrilla: {
      northStar: str(ng.northStar),
      venues: Array.isArray(ng.venues)
        ? ng.venues.filter(isRecord).map((v) => ({
            name: str(v.name),
            location: str(v.location),
            angle: str(v.angle),
          }))
        : [],
      plays: Array.isArray(ng.plays)
        ? ng.plays.filter(isRecord).map((p) => ({
            id: str(p.id),
            title: str(p.title),
            cadence: str(p.cadence),
            summary: str(p.summary),
          }))
        : [],
      irlClubs: {
        title: str(clubs.title),
        communities: strList(clubs.communities),
        feedbackLoop: str(clubs.feedbackLoop),
      },
      stickers: strList(ng.stickers),
    },
    projectPlaybooks,
  };
  return cachedPlaybooks;
}

export function loadHqPlaybooksForMode(options?: {
  simulated?: boolean;
  dbPath?: string;
}): HqPlaybooksSnapshot {
  const base = loadHqPlaybooksFixture();
  if (options?.simulated !== false) {
    return base;
  }
  const dbPath = options.dbPath?.trim() || "~/.autogtm/live.sqlite";
  const escapedDbPath = dbPath.replaceAll("'", "'\\''");
  const liveCommand = `pnpm -s gtm --live --db '${escapedDbPath}' mcp`;
  return {
    ...base,
    agentPrompts: [
      {
        id: "skydive",
        client: "Skydive",
        command: liveCommand,
        prompt: `Connect to the live zero-mock AutoGTM MCP server (${liveCommand}) and inspect {{project}} with gtm_next_action, gtm_triage, and gtm_crm_summary. Use only the project's isolated Chrome profile from gtm_accounts. Stop before Send, Post, or Publish and record staged_ready_for_click or paused_* with gtm_record_outcome. Always keep armed: false, autoSend: false, 0 autonomous sends.`,
      },
      {
        id: "codex",
        client: "Codex",
        command: liveCommand,
        prompt: `Connect to the live zero-mock AutoGTM MCP server (${liveCommand}) and inspect gtm_accounts, gtm_signals, gtm_triage, and gtm_crm_summary for {{project}}. Verify isolated Chrome profile bindings before staging any draft. Always stop before Send or Post (armed: false, autoSend: false, 0 autonomous sends).`,
      },
      {
        id: "antigravity",
        client: "Antigravity",
        command: liveCommand,
        prompt: `Connect to the live zero-mock AutoGTM MCP server (${liveCommand}) and review {{project}} using gtm_activity, gtm_triage, gtm_crm_summary, and gtm_next_action. Stage only in the assigned isolated Chrome profile, stop before Send or Post, and persist the observed outcome with gtm_record_outcome (armed: false, autoSend: false, 0 autonomous sends).`,
      },
      {
        id: "claude",
        client: "Claude",
        command: liveCommand,
        prompt: `Connect to the live zero-mock AutoGTM MCP server (${liveCommand}) and review pending items in gtm_approval_queue, gtm_triage, and gtm_crm_summary for {{project}}. Draft copy and triage replies without sending; use only the assigned isolated Chrome profile when staging (armed: false, autoSend: false, 0 autonomous sends).`,
      },
    ],
  };
}

export function assertNoApiSecrets(value: unknown, makeError: MetaBridgeErrorFactory): void {
  if (typeof value === "string") {
    if (SECRET_VALUE_PATTERN.test(value) || PRIVATE_KEY_HEADER_PATTERN.test(value)) {
      throw makeError(400, "Raw credentials or API tokens are forbidden; store only a 1Password/vault reference");
    }
    return;
  }
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) assertNoApiSecrets(item, makeError);
    return;
  }
  for (const [key, nested] of Object.entries(value)) {
    const normalized = key.toLowerCase().replace(/[^a-z0-9]/gu, "");
    if (FORBIDDEN_SECRET_KEYS.has(normalized)) {
      throw makeError(
        400,
        `Refused forbidden password/secret field "${key}"; store only a 1Password/vault reference`,
      );
    }
    assertNoApiSecrets(nested, makeError);
  }
}

export function readAccountRosterFromDb(dbPath: string, projectId?: string): AccountRosterEntry[] {
  const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 });
  try {
    const productIds = projectId
      ? [projectId]
      : (db.prepare("SELECT key FROM documents WHERE scope='workspace' AND collection='product' ORDER BY key").all())
          .map((row) => str(row.key))
          .filter((key) => ID_PATTERN.test(key));

    const results: AccountRosterEntry[] = [];
    for (const pid of productIds) {
      const rows = db
        .prepare("SELECT data FROM documents WHERE scope=? AND collection='gojiberry-account-roster' AND version=1 ORDER BY rowid")
        .all(pid);
      for (const row of rows) {
        if (typeof row.data !== "string") continue;
        try {
          const parsed: unknown = JSON.parse(row.data);
          const entry = decodeRosterDoc(parsed);
          if (entry._tag === "Some" && entry.value.projectId === pid) {
            assertNoApiSecrets(entry.value, (_, message) => new Error(message));
            results.push({ ...entry.value, status: entry.value.loginStatus });
          }
        } catch {
          continue;
        }
      }
    }
    return results.sort(
      (a, b) => a.projectId.localeCompare(b.projectId) || a.platform.localeCompare(b.platform) || a.id.localeCompare(b.id),
    );
  } finally {
    db.close();
  }
}

interface VerifiedCuaScreenshot {
  bytes: Buffer;
  format: string;
}

function resolveConfinedScreenshot(
  dbPath: string,
  productId: string,
  screenshotPath: string | null,
): { resolved: string; format: string } | null {
  if (!screenshotPath || !ID_PATTERN.test(productId)) return null;
  const ledgerDir = dirname(dbPath);
  const resolved = resolve(ledgerDir, screenshotPath);
  const folder = join(ledgerDir, "screenshots", productId);
  if (dirname(resolved) !== folder) return null;
  const format = IMAGE_MIME_BY_EXT.get(extname(resolved).toLowerCase());
  if (!format) return null;
  try {
    if (realpathSync(folder) !== join(realpathSync(ledgerDir), "screenshots", productId)) return null;
  } catch {
    return null;
  }
  return { resolved, format };
}

function hasValidImageMagic(format: string, bytes: Buffer): boolean {
  if (format === "image/png") return bytes.length >= 8 && bytes.toString("hex", 0, 8) === "89504e470d0a1a0a";
  if (format === "image/jpeg") return bytes.length >= 3 && bytes.toString("hex", 0, 3) === "ffd8ff";
  if (format === "image/webp") {
    return bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  }
  return false;
}

function loadVerifiedScreenshotFile(
  dbPath: string,
  productId: string,
  screenshotPath: string | null,
): VerifiedCuaScreenshot | null {
  const target = resolveConfinedScreenshot(dbPath, productId, screenshotPath);
  if (!target) return null;
  let fd: number;
  try {
    fd = openSync(target.resolved, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || info.size <= 0 || info.size > MAX_SCREENSHOT_BYTES) return null;
    const bytes = readFileSync(fd);
    if (bytes.length !== info.size) return null;
    if (!hasValidImageMagic(target.format, bytes)) return null;
    return { bytes, format: target.format };
  } finally {
    closeSync(fd);
  }
}

export function hasVerifiedCuaScreenshot(
  dbPath: string,
  productId: string,
  screenshotPath: string | null,
): boolean {
  return loadVerifiedScreenshotFile(dbPath, productId, screenshotPath) !== null;
}

export function readVerifiedCuaScreenshot(
  dbPath: string,
  productId: string,
  actionId: string,
): VerifiedCuaScreenshot | null {
  if (!ID_PATTERN.test(productId) || !ID_PATTERN.test(actionId)) return null;
  const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 });
  let screenshotPath: string | null = null;
  try {
    const row = db
      .prepare("SELECT data FROM documents WHERE scope=? AND collection='gojiberry-cua-action' AND key=? AND version=1")
      .get(productId, actionId);
    if (typeof row?.data === "string") {
      const parsed: unknown = JSON.parse(row.data);
      if (isRecord(parsed) && parsed.actionId === actionId && parsed.projectId === productId) {
        screenshotPath = optStr(parsed.screenshotPath);
      }
    }
  } catch {
    return null;
  } finally {
    db.close();
  }
  return loadVerifiedScreenshotFile(dbPath, productId, screenshotPath);
}
