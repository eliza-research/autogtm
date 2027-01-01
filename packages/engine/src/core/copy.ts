// spec/engine/index.md, "Story: Tell where a visitor came from"
import { linkLabelled, linkMedium } from "../../gen/engine.ts";
import { normalizeDomain, parseJsonObject, readObject, readString, slugify } from "./json.ts";
import type { WorkspaceRow } from "./types.ts";

const WAY_OUT = /\b(?:reply|text|send)\s+stop\b|\bunsubscribe\b|\bopt(?:ing)?[\s-]?out\b/i;
const LINK = /https?:\/\/[^\s<>"')\]]+/g;
const LABELS = ["utm_source", "utm_medium", "utm_campaign"] as const;

function plainWords(text: string): string {
  return ` ${text.toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
}

export function readPostalAddress(ws: Pick<WorkspaceRow, "brief_json">): string | null {
  return readString(parseJsonObject(ws.brief_json), "postal_address")?.trim() || null;
}

// spec/engine/index.md, "Story: Enforce outreach safety / A cold email carries the sender's postal address and a way out"
export function readFooter(body: string, postalAddress: string | null): { namesAddress: boolean; saysHowToOptOut: boolean } {
  return { namesAddress: postalAddress !== null && plainWords(body).includes(plainWords(postalAddress)), saysHowToOptOut: WAY_OUT.test(body) };
}

export interface UnlabelledLink {
  link: string;
  missing: string[];
  suggested: string;
}

function ownDomains(ws: Pick<WorkspaceRow, "domain" | "brief_json">): string[] {
  const site = readString(readObject(parseJsonObject(ws.brief_json), "site"), "site_url");
  return [normalizeDomain(ws.domain), normalizeDomain(site)].flatMap((domain) => (domain ? [domain] : []));
}

export function findUnlabelledLinks(
  ws: Pick<WorkspaceRow, "domain" | "brief_json">,
  text: string,
  placed: { source: string; channel: string; campaign: string },
): UnlabelledLink[] {
  const domains = ownDomains(ws);
  const labels = { utm_source: slugify(placed.source), utm_medium: linkMedium(placed.channel), utm_campaign: slugify(placed.campaign) };
  return [...new Set(text.match(LINK) ?? [])].flatMap((found) => {
    const link = found.replace(/[.,;:!?]+$/, "");
    if (!URL.canParse(link)) return [];
    const url = new URL(link);
    const host = url.hostname.replace(/^www\./, "");
    const isOwn = domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
    const has = (name: (typeof LABELS)[number]) => Boolean(url.searchParams.get(name));
    if (linkLabelled(isOwn, has("utm_source"), has("utm_medium"), has("utm_campaign"))) return [];
    const missing = LABELS.filter((name) => !has(name));
    for (const name of missing) url.searchParams.set(name, labels[name]);
    return [{ link, missing, suggested: url.href }];
  });
}
