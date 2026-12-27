// spec/engine/index.md, "Story: Configure composable project modules"
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { isJsonObject } from "../core/json.ts";

export function defaultSecretsPath(): string {
  const fromEnv = process.env["AUTOGTM_SECRETS_FILE"];
  if (fromEnv && fromEnv.trim().length > 0) {
    return fromEnv.trim();
  }
  return join(homedir(), ".autogtm", "secrets.enc");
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
  mkdirSync(dirname(keyPath), { recursive: true });
  const generated = randomBytes(32);
  writeFileSync(keyPath, `${generated.toString("hex")}\n`, { mode: 0o600 });
  try {
    chmodSync(keyPath, 0o600);
  } catch {
    return generated;
  }
  return generated;
}

function encryptSecretsBlob(payload: Record<string, string>, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `agtm_enc_v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}\n`;
}

function decryptSecretsBlob(raw: string, key: Buffer): Record<string, string> {
  const trimmed = raw.trim();
  const parts = trimmed.split(":");
  if (parts.length !== 4 || parts[0] !== "agtm_enc_v1") {
    return {};
  }
  try {
    const iv = Buffer.from(parts[1] ?? "", "base64");
    const tag = Buffer.from(parts[2] ?? "", "base64");
    const data = Buffer.from(parts[3] ?? "", "base64");
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
    const parsed: unknown = JSON.parse(decrypted);
    if (!isJsonObject(parsed)) {
      return {};
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string") {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function readSecretsMap(secretsPath: string): Record<string, string> {
  if (!existsSync(secretsPath)) {
    return {};
  }
  const key = resolveMachineKey(secretsPath);
  return decryptSecretsBlob(readFileSync(secretsPath, "utf8"), key);
}

function writeSecretsMap(secretsPath: string, map: Record<string, string>): void {
  mkdirSync(dirname(secretsPath), { recursive: true });
  const key = resolveMachineKey(secretsPath);
  const encoded = encryptSecretsBlob(map, key);
  writeFileSync(secretsPath, encoded, { mode: 0o600 });
  try {
    chmodSync(secretsPath, 0o600);
  } catch {
    return;
  }
}

export function saveEncryptedSecret(refKey: string, secretValue: string, secretsPath = defaultSecretsPath()): void {
  const map = readSecretsMap(secretsPath);
  map[refKey] = secretValue;
  writeSecretsMap(secretsPath, map);
}

export function loadEncryptedSecret(refKey: string, secretsPath = defaultSecretsPath()): string | undefined {
  const map = readSecretsMap(secretsPath);
  return map[refKey];
}

export function deleteEncryptedSecret(refKey: string, secretsPath = defaultSecretsPath()): boolean {
  const map = readSecretsMap(secretsPath);
  if (!(refKey in map)) {
    return false;
  }
  delete map[refKey];
  writeSecretsMap(secretsPath, map);
  return true;
}

export function listEncryptedSecretRefs(secretsPath = defaultSecretsPath()): string[] {
  return Object.keys(readSecretsMap(secretsPath));
}
