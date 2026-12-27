// spec/engine/index.md, "Story: Configure composable project modules"
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isJsonObject } from "../core/json.ts";
import { decryptText, encryptText } from "../core/safety.ts";
import { normalizeHomouBaseUrl } from "../homou/bridge.ts";

export function defaultSecretsPath(): string {
  const fromEnv = process.env["AUTOGTM_SECRETS_FILE"];
  if (fromEnv && fromEnv.trim().length > 0) {
    return fromEnv.trim();
  }
  return join(homedir(), ".autogtm", "secrets.enc");
}

const LOCK_WAIT_MS = 15_000;

function withSecretsLock<T>(secretsPath: string, work: () => T): T {
  mkdirSync(dirname(secretsPath), { recursive: true });
  const lock = new DatabaseSync(`${secretsPath}.lock`, { timeout: LOCK_WAIT_MS });
  try {
    lock.exec("BEGIN EXCLUSIVE");
    return work();
  } finally {
    lock.close();
  }
}

function resolveMachineKey(secretsPath: string): Buffer {
  const envKey = process.env["AUTOGTM_SECRET_KEY"];
  if (envKey && envKey.trim().length > 0) {
    return createHash("sha256").update(envKey.trim(), "utf8").digest();
  }
  const keyPath = join(dirname(secretsPath), ".machine.key");
  if (existsSync(keyPath)) {
    const raw = readFileSync(keyPath, "utf8").trim();
    if (raw.length >= 64) {
      return Buffer.from(raw.slice(0, 64), "hex");
    }
    return createHash("sha256").update(raw, "utf8").digest();
  }
  if (existsSync(secretsPath)) {
    throw new Error(`Cannot read ${secretsPath}: its key ${keyPath} is missing. Restore the key or set AUTOGTM_SECRET_KEY.`);
  }
  const generated = randomBytes(32);
  writeFileSync(keyPath, `${generated.toString("hex")}\n`, { mode: 0o600, flag: "wx" });
  return generated;
}

function readSecretsMap(secretsPath: string): Record<string, string> {
  if (!existsSync(secretsPath)) {
    return {};
  }
  const key = resolveMachineKey(secretsPath);
  let parsed: unknown;
  try {
    parsed = JSON.parse(decryptText("agtm_enc_v1", readFileSync(secretsPath, "utf8"), key));
  } catch (err) {
    throw new Error(`Cannot read ${secretsPath}: it does not open with this machine's key. Nothing was changed.`, { cause: err });
  }
  if (!isJsonObject(parsed)) {
    throw new Error(`Cannot read ${secretsPath}: unexpected content. Nothing was changed.`);
  }
  return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

function writeSecret(refKey: string, secretValue: string, secretsPath: string): void {
  const map = { ...readSecretsMap(secretsPath), [refKey]: secretValue };
  const sealed = encryptText("agtm_enc_v1", JSON.stringify(map), resolveMachineKey(secretsPath));
  const nextPath = `${secretsPath}.${process.pid}.tmp`;
  writeFileSync(nextPath, `${sealed}\n`, { mode: 0o600 });
  renameSync(nextPath, secretsPath);
}

export function saveEncryptedSecret(refKey: string, secretValue: string, secretsPath: string): void {
  withSecretsLock(secretsPath, () => {
    writeSecret(refKey, secretValue, secretsPath);
  });
}

export function loadEncryptedSecret(refKey: string, secretsPath: string): string | undefined {
  return readSecretsMap(secretsPath)[refKey];
}

export function homouTokenRef(workspaceId: string, homouUrl: string | undefined): string {
  return `homou:${workspaceId}${homouUrl ? `@${normalizeHomouBaseUrl(homouUrl)}` : ""}`;
}

export function loadSyncSecret(workspaceId: string, secretsPath: string): string | undefined {
  return loadEncryptedSecret(`sync:${workspaceId}`, secretsPath)?.trim() || process.env["AUTOGTM_SYNC_SECRET"]?.trim() || undefined;
}

export function ensureSyncSecret(workspaceId: string, secretsPath: string): string {
  return withSecretsLock(secretsPath, () => {
    const existing = loadSyncSecret(workspaceId, secretsPath);
    if (existing) return existing;
    const generated = `agtm_sec_${randomBytes(24).toString("hex")}`;
    writeSecret(`sync:${workspaceId}`, generated, secretsPath);
    return generated;
  });
}
