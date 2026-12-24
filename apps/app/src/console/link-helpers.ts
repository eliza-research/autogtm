const TRAILING_PUNCT_RE = /[.,;:!?)]+$/u;
const KNOWN_DOMAIN_RE =
  /\b(?:alphacompute\.ai|alphaphone\.dev|ntwrk\.party|friends\.help|slop\.date|peon\.biz|slop\.cash|slop\.tech|meatproxy\.help|nubs\.site|nubscarson\.com|reflow\.xyz|weights\.sol\.site|github\.com|x\.com|lu\.ma)\b/iu;

export const EXTERNAL_LINK_CLASS =
  "inline-flex max-w-full items-center gap-1 break-all font-mono text-info underline decoration-info/40 underline-offset-2 transition-colors hover:decoration-info";

export const INLINE_LINK_CLASS =
  "font-medium text-info underline decoration-info/40 underline-offset-2 transition-colors hover:decoration-info";

export interface LinkContext {
  channel?: string;
  repo?: string | null;
}

export interface TextLinkSegment {
  key: string;
  text: string;
  href?: string;
  label?: string;
  trailing?: string;
  external?: boolean;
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

export function inferGitHubRepo(
  ...sources: ReadonlyArray<string | null | undefined>
): string | null {
  for (const src of sources) {
    if (!src) continue;
    const urlMatch = /https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/u.exec(src);
    if (urlMatch) return urlMatch[1];
    const keyMatch = /github:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:#|@|:|$|\s)/u.exec(src);
    if (keyMatch) return keyMatch[1];
    const slugMatch = /\b([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:#\d+|@[A-Za-z0-9._/-]+|\s*\()/u.exec(src);
    if (slugMatch && !slugMatch[1].includes(".com/") && !slugMatch[1].startsWith("http")) {
      return slugMatch[1];
    }
  }
  return null;
}

export function resolveHandleUrl(raw: string, channel?: string): { href: string; external: boolean } | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const emailMatch = /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/u.exec(cleaned);
  if (emailMatch) {
    return { href: `mailto:${emailMatch[1]}`, external: false };
  }
  const ch = (channel ?? "").toLowerCase();
  const atMatch = /^@([A-Za-z0-9_.-]{1,39})$/u.exec(cleaned);
  if (atMatch) {
    if (ch === "github") return { href: `https://github.com/${atMatch[1]}`, external: true };
    if (ch === "x" || ch === "twitter") return { href: `https://x.com/${atMatch[1]}`, external: true };
    if (ch === "reddit") return { href: `https://reddit.com/u/${atMatch[1]}`, external: true };
    if (ch === "instagram") return { href: `https://instagram.com/${atMatch[1]}`, external: true };
  }
  if (ch === "github" && /^[A-Za-z0-9-]{1,39}$/u.test(cleaned)) {
    return { href: `https://github.com/${cleaned}`, external: true };
  }
  if (ch === "github" && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(cleaned)) {
    return { href: `https://github.com/${cleaned}`, external: true };
  }
  return null;
}

export function resolveAccountLinkUrl(
  platform: string,
  handleOrEmail: string,
  accountType?: string,
): { href: string; external: boolean } | null {
  const p = platform.toLowerCase();
  const h = handleOrEmail.trim();
  if (p === "github") {
    const user = h.replace(/^@/u, "");
    if (/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)?$/u.test(user)) {
      return { href: `https://github.com/${user}`, external: true };
    }
  }
  if (p === "x" || p === "twitter") {
    const user = h.replace(/^@/u, "");
    if (/^[A-Za-z0-9_]{1,30}$/u.test(user)) {
      return { href: `https://x.com/${user}`, external: true };
    }
  }
  if (accountType === "proton_mail" || h.toLowerCase().endsWith("@proton.me")) {
    return { href: "https://mail.proton.me/u/4/inbox", external: true };
  }
  if (accountType === "personal_gmail" || accountType === "google_workspace" || p === "gmail") {
    return { href: "https://mail.google.com/", external: true };
  }
  const emailMatch = /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/u.exec(h);
  if (emailMatch) {
    return { href: `mailto:${emailMatch[1]}`, external: false };
  }
  return null;
}

export function resolveAccountLabelUrl(accountLabel: string, channel?: string, accountType?: string): string | null {
  const ch = (channel ?? "").toLowerCase();
  const atMatch = /@([A-Za-z0-9_.-]{1,39})/u.exec(accountLabel);
  if (ch === "github" && atMatch) return `https://github.com/${atMatch[1]}`;
  if ((ch === "x" || ch === "twitter") && atMatch) return `https://x.com/${atMatch[1]}`;
  if (accountType === "proton_mail" || /proton/iu.test(accountLabel)) return "https://mail.proton.me/u/4/inbox";
  if (accountType === "personal_gmail" || accountType === "google_workspace" || /gmail/iu.test(accountLabel)) {
    return "https://mail.google.com/";
  }
  return null;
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

const RICH_TOKEN_RE = new RegExp(
  [
    "(https?:\\/\\/[^\\s<>)\"']+)",
    "([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,})",
    "\\b([A-Za-z0-9_.-]+\\/[A-Za-z0-9_.-]+)(?:@([0-9a-fA-F]{7,40})|@([A-Za-z0-9._/-]+)|#(\\d+))",
    "\\bCommit\\s+([0-9a-fA-F]{7,40})\\b",
    "(?<![A-Za-z0-9_.-])#(\\d{2,6})\\b",
    "(?<![A-Za-z0-9_.-])@([A-Za-z0-9_-]{2,39})\\b",
    "\\b([A-Za-z0-9_-]+\\/[A-Za-z0-9_.-]{2,})\\b",
    `(${KNOWN_DOMAIN_RE.source})`,
  ].join("|"),
  "gu",
);

function buildTokenSegment(match: RegExpExecArray, context?: LinkContext): TextLinkSegment | null {
  const raw = match[0];
  const start = match.index;
  const ch = (context?.channel ?? "").toLowerCase();
  const repo = context?.repo ?? null;

  if (match[1]) {
    const trailingMatch = TRAILING_PUNCT_RE.exec(raw);
    const trailing = trailingMatch ? trailingMatch[0] : "";
    const href = trailing ? raw.slice(0, -trailing.length) : raw;
    return { key: `url:${start}:${href}`, text: raw, href, label: formatCompactUrl(href), trailing, external: true };
  }
  if (match[2]) {
    return { key: `mail:${start}:${match[2]}`, text: raw, href: `mailto:${match[2]}`, label: match[2], external: false };
  }
  if (match[3]) {
    const slug = match[3];
    if (match[4]) {
      return {
        key: `gh-sha:${start}:${slug}:${match[4]}`,
        text: raw,
        href: `https://github.com/${slug}/commit/${match[4]}`,
        label: raw,
        external: true,
      };
    }
    if (match[5]) {
      return {
        key: `gh-branch:${start}:${slug}:${match[5]}`,
        text: raw,
        href: `https://github.com/${slug}/tree/${match[5]}`,
        label: raw,
        external: true,
      };
    }
    if (match[6]) {
      return {
        key: `gh-issue:${start}:${slug}:${match[6]}`,
        text: raw,
        href: `https://github.com/${slug}/issues/${match[6]}`,
        label: raw,
        external: true,
      };
    }
  }
  if (match[7] && repo) {
    return {
      key: `commit:${start}:${match[7]}`,
      text: raw,
      href: `https://github.com/${repo}/commit/${match[7]}`,
      label: raw,
      external: true,
    };
  }
  if (match[8] && repo) {
    return {
      key: `issue:${start}:${match[8]}`,
      text: raw,
      href: `https://github.com/${repo}/issues/${match[8]}`,
      label: raw,
      external: true,
    };
  }
  if (match[9]) {
    if (ch === "github") {
      return { key: `gh-at:${start}:${match[9]}`, text: raw, href: `https://github.com/${match[9]}`, label: raw, external: true };
    }
    if (ch === "x" || ch === "twitter" || !ch) {
      return { key: `x-at:${start}:${match[9]}`, text: raw, href: `https://x.com/${match[9]}`, label: raw, external: true };
    }
  }
  if (match[10] && ch === "github") {
    const slug = match[10];
    if (!/^(?:fix|feat|chore|docs|ci|test|refactor)\//iu.test(slug) && !slug.includes("..")) {
      return { key: `gh-repo:${start}:${slug}`, text: raw, href: `https://github.com/${slug}`, label: raw, external: true };
    }
  }
  if (match[11]) {
    const dom = match[11].toLowerCase();
    return { key: `dom:${start}:${dom}`, text: raw, href: `https://${dom}`, label: raw, external: true };
  }
  return null;
}

export function tokenizeLinks(input: string, context?: LinkContext): TextLinkSegment[] {
  const segments: TextLinkSegment[] = [];
  let cursor = 0;
  const re = new RegExp(RICH_TOKEN_RE.source, "gu");
  let match: RegExpExecArray | null;
  while ((match = re.exec(input)) !== null) {
    const start = match.index;
    const raw = match[0];
    const built = buildTokenSegment(match, context);
    if (!built) continue;
    if (start > cursor) {
      segments.push({ key: `t:${cursor}`, text: input.slice(cursor, start) });
    }
    segments.push(built);
    cursor = start + raw.length;
  }
  if (cursor < input.length) {
    segments.push({ key: `t:${cursor}`, text: input.slice(cursor) });
  }
  return segments;
}
