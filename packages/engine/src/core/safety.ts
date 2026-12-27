// spec/engine/index.md, "Story: Enforce outreach safety"
import { createCipheriv, createDecipheriv, hash, hkdfSync, randomBytes } from "node:crypto";
import { claimsLintPassed, resolveSyncUrl } from "../../gen/engine.ts";
import { normalizeDomain } from "./json.ts";
import type { ClaimRow, ClaimsLintFinding, ClaimsLintResult, SuppressionKind, SyncKeys } from "./types.ts";

export interface OutreachTarget {
  value: string;
  kind: SuppressionKind;
}

const ADDRESS = /[^\s@<>()[\]{},;:"'`|\\/?=&][^\s@<>()[\]{},;:"`|\\/?=&]*@(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]{2,}/gu;
const PROFILE_LINK = /^(?:https?:\/\/)?(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}\/([^?#]+)/u;
const SOCIAL_SITE =
  /^(?:https?:\/\/)?(?:[\w-]+\.)?(?:x|twitter|linkedin|instagram|tiktok|reddit|facebook|threads|github|youtube|medium|bsky|t)\.(?:com|net|app|me)\/./;
const PROFILE_FOLDER = /^\/?(?:in|pub|u|user|users|profile|people|channel|c|company|add)\//;
const HANDLE = /^(?:[^\s@,;<>]+@[^\s@,;<>]+|[^@,;<>]+)$/;
const PHONE_EXTENSION = /(?:ext\.?|x|#|;|,)\s*\d*$/;
const PHONE_ENDING = 8;
const OLD_LABELS = ["", "email:", "domain:", "handle:", "phone:"];

export function sha256Hex(text: string): string {
  return hash("sha256", text, "hex");
}

export function computeCopySha256(subject: string | null | undefined, body: string): string {
  return sha256Hex(`${(subject ?? "").trim()}\n${body.trim()}`);
}

function plainText(text: string): string {
  return text.normalize("NFKC").replaceAll(/\p{Cf}/gu, "").trim().toLowerCase();
}

function phoneNumber(text: string): string | null {
  const dialled = text.replace("(0)", "").replace(PHONE_EXTENSION, "");
  const digits = dialled.replaceAll(/\D/g, "");
  if (digits.length < 7) return null;
  if (/^\D*\+/.test(dialled)) return `+${digits}`;
  if (digits.startsWith("00")) return `+${digits.slice(2)}`;
  return digits.length === 10 ? `+1${digits}` : `+${digits}`;
}

function handleName(text: string): string | null {
  const path = (PROFILE_LINK.exec(text)?.[1] ?? text).replace(PROFILE_FOLDER, "");
  const name = (PROFILE_LINK.test(text) ? (path.split("/")[0] ?? "") : path)
    .replace(/^@/, "")
    .replaceAll(/\s+/g, " ")
    .replace(/[\s,;:!?.)]+$/, "");
  return HANDLE.test(name) ? name : null;
}

export function emailAddressesIn(text: string): string[] {
  const plain = plainText(text);
  const found = plain.match(ADDRESS) ?? [];
  return plain.split("@").length === found.length + 1 ? [...new Set(found)] : [];
}

export function normalizeSuppressionTarget(target: string, kind: SuppressionKind): string | null {
  const text = plainText(target);
  if (kind === "email") {
    const [address, ...others] = emailAddressesIn(text);
    return address && others.length === 0 ? address : null;
  }
  if (kind === "domain") {
    const host = normalizeDomain(text.replace(/^@/, ""))?.replace(/(?::\d+)?[.,;]*$/, "");
    return host && /^[^\s@]+\.[^\s@]+$/.test(host) ? host : null;
  }
  return kind === "phone" ? phoneNumber(text) : handleName(text);
}

export function guessTargetKind(target: string): SuppressionKind | undefined {
  const text = plainText(target);
  if (/^@[^\s,;]+$/.test(text) || SOCIAL_SITE.test(text)) return "handle";
  if (normalizeSuppressionTarget(target, "email")) return "email";
  if (/^(?:tel:|sms:)?[+\d\s().-]+$/.test(text.replace(PHONE_EXTENSION, "")) && phoneNumber(text)) return "phone";
  return undefined;
}

export function hashSuppressionTarget(target: string, kind: SuppressionKind): string {
  return sha256Hex(normalizeSuppressionTarget(target, kind) ?? plainText(target));
}

export function recordedDigests(target: string, kind: SuppressionKind): string[] {
  const clean = normalizeSuppressionTarget(target, kind) ?? plainText(target);
  const others = {
    email: [],
    domain: [`domain:${clean}`],
    handle: [`@${clean}`],
    phone: [`phone-ending:${clean.slice(-PHONE_ENDING)}`],
  }[kind];
  return [clean, ...others].map(sha256Hex);
}

function oldSpellings(clean: string, kind: SuppressionKind): string[] {
  if (kind === "email") return [clean, `<${clean}>`, `mailto:${clean}`];
  if (kind === "domain") return ["", "@", "www.", "http://", "https://", "https://www."].map((start) => `${start}${clean}`);
  if (kind === "handle") {
    const sites = ["x.com/", "twitter.com/", "www.linkedin.com/in/", "linkedin.com/in/"].map((site) => `${site}${clean}`);
    return [clean, `@${clean}`, ...sites, ...sites.map((site) => `https://${site}`)];
  }
  const digits = clean.slice(1);
  const [, area, exchange, line] = /^1(\d{3})(\d{3})(\d{4})$/.exec(digits) ?? [];
  if (!area) return [clean, digits];
  const national = [`${area}${exchange}${line}`, `(${area}) ${exchange}-${line}`, `${area}-${exchange}-${line}`, `${area} ${exchange} ${line}`, `${area}.${exchange}.${line}`];
  return [clean, digits, ...national, ...national.flatMap((number) => [`+1 ${number}`, `+1-${number}`, `1-${number}`])];
}

export function suppressionDigests(target: string, kind: SuppressionKind): string[] {
  const clean = normalizeSuppressionTarget(target, kind);
  const domains = kind === "email" && clean ? clean.replace(/^.*@/, "").split(".") : [];
  const spellings = new Set([target.trim().toLowerCase(), ...(clean ? oldSpellings(clean, kind) : [])]);
  return [
    ...(clean ? recordedDigests(clean, kind) : []),
    ...[...spellings].flatMap((spelling) => OLD_LABELS.map((label) => sha256Hex(`${label}${spelling}`))),
    ...domains.slice(0, -1).flatMap((_, i) => suppressionDigests(domains.slice(i).join("."), "domain")),
  ];
}

export function normalizeSyncUrl(url?: string | null): string {
  const trimmed = (url ?? "").trim().replace(/\/+$/, "");
  return resolveSyncUrl(trimmed);
}

export function deriveSyncKeys(projectId: string, secretKey: string): SyncKeys {
  const authDerived = hkdfSync("sha256", Buffer.from(secretKey, "utf8"), Buffer.from(projectId, "utf8"), Buffer.from("autogtm-v2-auth", "utf8"), 32);
  const e2eDerived = hkdfSync("sha256", Buffer.from(secretKey, "utf8"), Buffer.from(projectId, "utf8"), Buffer.from("autogtm-v2-e2e", "utf8"), 32);
  const edgeDerived = hkdfSync("sha256", Buffer.from(secretKey, "utf8"), Buffer.from(projectId, "utf8"), Buffer.from("autogtm-v2-edge", "utf8"), 32);
  const edgeToken = Buffer.from(edgeDerived).toString("hex");
  const edgeAuthHash = sha256Hex(edgeToken);
  return {
    authToken: Buffer.from(authDerived).toString("hex"),
    e2eKey: new Uint8Array(e2eDerived),
    edgeToken,
    edgeAuthHash,
  };
}

export function encryptText(format: "e2e1" | "agtm_enc_v1", plaintext: string, key: Uint8Array): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [format, iv.toString("base64"), cipher.getAuthTag().toString("base64"), encrypted.toString("base64")].join(":");
}

export function decryptText(format: "e2e1" | "agtm_enc_v1", ciphertext: string, key: Uint8Array): string {
  const [prefix, iv, tag, data, ...rest] = ciphertext.trim().split(":");
  if (prefix !== format || !iv || !tag || data === undefined || rest.length > 0) {
    throw new Error(`Not a valid ${format} ciphertext`);
  }
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
}

function matchDontSay(text: string, claim: ClaimRow): string | null {
  if (claim.pattern_regex && claim.pattern_regex.trim().length > 0) {
    try {
      const regex = new RegExp(claim.pattern_regex, "i");
      const hit = regex.exec(text);
      if (hit) {
        return hit[0];
      }
    } catch {
      const lower = claim.pattern_regex.toLowerCase();
      if (text.toLowerCase().includes(lower)) {
        return claim.pattern_regex;
      }
    }
  }
  const phrase = claim.text.trim();
  if (phrase.length > 0 && text.toLowerCase().includes(phrase.toLowerCase())) {
    return phrase;
  }
  return null;
}

function extractSignificantTokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 4);
}

export function lintCopyAgainstClaims(text: string, claims: readonly ClaimRow[], claimsEnabled = true): ClaimsLintResult {
  const findings: ClaimsLintFinding[] = [];
  const citations: string[] = [];
  let dontSayHits = 0;
  let reviewPending = false;
  const lowerText = text.toLowerCase();

  for (const claim of claims) {
    if (claim.deleted_at !== null || claim.status === "deprecated") {
      continue;
    }
    if (claim.polarity === "dont_say") {
      const matched = matchDontSay(text, claim);
      if (matched !== null) {
        dontSayHits += 1;
        findings.push({
          code: claim.code,
          polarity: "dont_say",
          severity: "blocked",
          matched,
          message: `Blocked by ${claim.code}: ${claim.text}`,
        });
      }
      continue;
    }
    if (claim.polarity === "say") {
      const tokens = extractSignificantTokens(claim.text);
      const matchedTokens = tokens.filter((tok) => lowerText.includes(tok));
      const matchedExplicitCode = lowerText.includes(claim.code.toLowerCase());
      if (matchedExplicitCode || (tokens.length > 0 && matchedTokens.length >= Math.min(3, tokens.length))) {
        citations.push(claim.code);
        findings.push({
          code: claim.code,
          polarity: "say",
          severity: "info",
          matched: matchedExplicitCode ? claim.code : matchedTokens.slice(0, 3).join(" "),
          message: `Supported by ${claim.code}: ${claim.text}`,
        });
        if (claim.requires_review !== "none") {
          reviewPending = true;
          findings.push({
            code: claim.code,
            polarity: "review",
            severity: "warn",
            matched: claim.requires_review,
            message: `${claim.code} requires ${claim.requires_review} review`,
          });
        }
      }
    }
  }

  const passed = claimsLintPassed(claimsEnabled, dontSayHits, reviewPending);
  const status: "pass" | "warn" | "blocked" = !claimsEnabled
    ? "pass"
    : dontSayHits > 0
      ? "blocked"
      : !passed
        ? "warn"
        : "pass";

  return {
    status,
    dontSayHits,
    reviewPending,
    citations,
    findings,
  };
}
