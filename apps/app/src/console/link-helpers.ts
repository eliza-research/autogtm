const URL_TOKEN_RE = /(https?:\/\/[^\s<>)"']+)/gu;
const TRAILING_PUNCT_RE = /[.,;:!?)]+$/u;

export const EXTERNAL_LINK_CLASS =
  "inline-flex max-w-full items-center gap-1 break-all font-mono text-info underline decoration-info/40 underline-offset-2 transition-colors hover:decoration-info";

export interface TextLinkSegment {
  key: string;
  text: string;
  href?: string;
  trailing?: string;
}

export function formatCompactUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./u, "");
    const path = parsed.pathname.replace(/\/+$/u, "");

    if (host === "github.com") {
      const commitMatch = /^\/([^/]+\/[^/]+)\/commit\/([0-9a-f]{7})[0-9a-f]*$/iu.exec(path);
      if (commitMatch) return `github.com/${commitMatch[1]}@${commitMatch[2]}`;

      const prOrIssueMatch = /^\/([^/]+\/[^/]+)\/(?:pull|issues)\/(\d+)$/iu.exec(path);
      if (prOrIssueMatch) return `github.com/${prOrIssueMatch[1]}#${prOrIssueMatch[2]}`;
    }

    const base = `${host}${path}`;
    if (base.length <= 58) return base || host;
    return `${base.slice(0, 55)}…`;
  } catch {
    return rawUrl.length <= 58 ? rawUrl : `${rawUrl.slice(0, 55)}…`;
  }
}

export function extractFirstHttpUrl(text: string | null | undefined): string | null {
  if (!text) return null;
  const match = /https:\/\/[^\s<>)"']+/u.exec(text);
  if (!match) return null;
  const cleaned = match[0].replace(TRAILING_PUNCT_RE, "");
  return cleaned.startsWith("https://") ? cleaned : null;
}

export function stripRedundantUrlLines(text: string, matchedUrl: string | null): string {
  const trimmed = text.trim();
  if (!trimmed || !matchedUrl) return trimmed;
  const escaped = matchedUrl.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const withoutInlineSuffix = trimmed.replace(
    new RegExp(`\\s*\\|\\s*URL:\\s*${escaped}\\s*$`, "iu"),
    "",
  );
  const lines = withoutInlineSuffix.split(/\r?\n/u).filter((line) => {
    const cleaned = line.trim();
    if (!cleaned) return true;
    const match = /^(?:url|link)\s*:\s*(https?:\/\/\S+)$/iu.exec(cleaned);
    if (match && match[1].replace(TRAILING_PUNCT_RE, "") === matchedUrl) return false;
    return cleaned !== matchedUrl;
  });
  return lines.join("\n").replace(/\n{3,}/gu, "\n\n").trim();
}

export function tokenizeLinks(input: string): TextLinkSegment[] {
  const segments: TextLinkSegment[] = [];
  let cursor = 0;
  for (const match of input.matchAll(URL_TOKEN_RE)) {
    const start = match.index ?? 0;
    const raw = match[0];
    if (start > cursor) {
      segments.push({ key: `t:${cursor}`, text: input.slice(cursor, start) });
    }
    const trailingMatch = TRAILING_PUNCT_RE.exec(raw);
    const trailing = trailingMatch ? trailingMatch[0] : "";
    const href = trailing ? raw.slice(0, -trailing.length) : raw;
    segments.push({ key: `u:${start}:${href}`, text: raw, href, trailing });
    cursor = start + raw.length;
  }
  if (cursor < input.length) {
    segments.push({ key: `t:${cursor}`, text: input.slice(cursor) });
  }
  return segments;
}
