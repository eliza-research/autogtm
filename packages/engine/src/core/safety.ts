// spec/engine/index.md, "Story: Enforce outreach safety"
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { claimsLintPassed, resolveSyncUrl } from "../../gen/engine.ts";
import type { ClaimRow, ClaimsLintFinding, ClaimsLintResult, SyncKeys } from "./types.ts";

export function computeCopySha256(subject: string | null | undefined, body: string): string {
  const normalized = `${(subject ?? "").trim()}\n${body.trim()}`;
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

export function hashSuppressionTarget(target: string, kind?: "email" | "domain" | "handle" | "phone"): string {
  const cleaned = target.trim().toLowerCase();
  const payload = kind ? `${kind}:${cleaned}` : cleaned;
  return createHash("sha256").update(payload, "utf8").digest("hex");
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

export function encryptPayloadE2E(plaintext: string, e2eKey: Uint8Array): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", e2eKey, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `e2e1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptPayloadE2E(ciphertext: string, e2eKey: Uint8Array): string {
  const parts = ciphertext.split(":");
  if (parts.length !== 4 || parts[0] !== "e2e1") {
    throw new Error("Invalid E2E ciphertext format");
  }
  const iv = Buffer.from(parts[1] ?? "", "base64");
  const tag = Buffer.from(parts[2] ?? "", "base64");
  const data = Buffer.from(parts[3] ?? "", "base64");
  const decipher = createDecipheriv("aes-256-gcm", e2eKey, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString("utf8");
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
