// spec/app/index.md, "A link opens only a web page"
import { linkOpens } from "../../gen/app.ts";

const address = /https?:\/\/[^\s<>"'`]+/giu;
const ending = /[.,;:!?'"\]}]+$/u;

function trimmed(raw: string) {
  const text = raw.replace(ending, "");
  const extra = text.endsWith(")") && text.split(")").length > text.split("(").length;
  return extra ? text.slice(0, -1).replace(ending, "") : text;
}

export function webLink(raw: string | null | undefined) {
  const url = raw && !/\s/u.test(raw.trim()) ? URL.parse(raw.trim()) : null;
  const web = !!url && !!url.hostname && (url.protocol === "https:" || url.protocol === "http:");
  return url && linkOpens(web, !!url.username || !!url.password) ? url.href : null;
}

export function shortLink(href: string) {
  const { hostname, pathname } = new URL(href);
  const path = pathname.replace(/\/+$/u, "");
  const [, repo, kind, name = ""] = /^\/([^/]+\/[^/]+)\/(commit|pull|issues)\/([\da-f]+)$/iu.exec(path) ?? [];
  if (hostname === "github.com" && repo) return hostname + "/" + repo + (kind === "commit" ? "@" + name.slice(0, 7) : "#" + name);
  const text = hostname.replace(/^www\./u, "") + path;
  return text.length <= 58 ? text : text.slice(0, 57) + "…";
}

export interface Piece { readonly at: number; readonly text: string; readonly href?: string }

export function linked(text: string): Piece[] {
  const pieces: Piece[] = [];
  let from = 0;
  for (const match of text.matchAll(address)) {
    const raw = trimmed(match[0]);
    const href = webLink(raw);
    if (!href) continue;
    if (match.index > from) pieces.push({ at: from, text: text.slice(from, match.index) });
    pieces.push({ at: match.index, text: shortLink(href), href });
    from = match.index + raw.length;
  }
  return from < text.length ? [...pieces, { at: from, text: text.slice(from) }] : pieces;
}

export const firstLink = (text: string | null) => linked(text ?? "").find(piece => piece.href)?.href ?? null;

export function withoutLink(text: string, href: string | null) {
  return text.split("\n").filter(line => !href || webLink(line.replace(/^\s*(?:url|link)\s*:/iu, "")) !== href).join("\n").trim();
}

const profiles: Partial<Record<string, string>> = {
  x: "https://x.com/", github: "https://github.com/", reddit: "https://www.reddit.com/user/", instagram: "https://www.instagram.com/", tiktok: "https://www.tiktok.com/@",
};

export function profileLink(channel: string, handle: string) {
  const name = /^@?([\w.-]{1,39})$/u.exec(handle.trim())?.[1];
  const site = profiles[channel];
  if (name && site) return site + name;
  return /^[^\s@<>?&/]+@[^\s@<>?&/]+\.[a-z]{2,}$/iu.test(handle.trim()) ? "mailto:" + handle.trim() : null;
}
