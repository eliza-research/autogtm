// spec/engine/index.md, "Story: Enforce outreach safety"
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { claimsLintPassed, resolveSyncUrl } from "../../gen/engine.ts";
import { normalizeDomain } from "./json.ts";
import type { ClaimRow, ClaimsLintFinding, ClaimsLintResult, SuppressionKind, SyncKeys } from "./types.ts";

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function computeCopySha256(subject: string | null | undefined, body: string): string {
  return sha256Hex(`${(subject ?? "").trim()}\n${body.trim()}`);
}

export function normalizeSuppressionTarget(target: string, kind: SuppressionKind): string | null {
  const cleaned = target.trim().toLowerCase();
  if (kind === "email") {
    const address = (/<([^<>]+)>/.exec(cleaned)?.[1] ?? cleaned).replace(/^mailto:/, "").trim();
    return /^[^\s@<>]+@[^\s@<>]+$/.test(address) ? address : null;
  }
  if (kind === "domain") {
    const host = normalizeDomain(cleaned.replace(/^@/, ""));
    return host && /^[^\s@]+\.[^\s@]+$/.test(host) ? host : null;
  }
  if (kind === "phone") {
    const digits = cleaned.replaceAll(/\D/g, "");
    if (digits.length < 7) return null;
    return /^\D*\+/.test(cleaned) ? `+${digits}` : digits;
  }
  const handle = cleaned.replace(/^@/, "").replaceAll(/\s+/g, " ");
  return /^[^@]+$/.test(handle) ? handle : null;
}

export function hashSuppressionTarget(target: string, kind: SuppressionKind): string {
  return sha256Hex(normalizeSuppressionTarget(target, kind) ?? target.trim().toLowerCase());
}

export function suppressionDigests(target: string, kind: SuppressionKind): readonly [string, string] {
  const prefixed = `${kind}:${normalizeSuppressionTarget(target, kind) ?? target.trim().toLowerCase()}`;
  return [hashSuppressionTarget(target, kind), sha256Hex(prefixed)];
}

export function signApprovalToken(draftId: string, bodyHash: string, secret: string): string {
  return createHmac("sha256", secret).update(`${draftId}:${bodyHash}`, "utf8").digest("hex");
}

export function verifyApprovalToken(
  draftId: string,
  bodyHash: string,
  secret: string,
  token: string | null | undefined,
): boolean {
  if (!token) {
    return false;
  }
  const expected = signApprovalToken(draftId, bodyHash, secret);
  const actualBuf = Buffer.from(token, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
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
  const edgeAuthHash = createHash("sha256").update(edgeToken, "utf8").digest("hex");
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
