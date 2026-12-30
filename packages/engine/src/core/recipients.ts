// spec/engine/index.md, "Story: Enforce outreach safety"
import { domainToASCII, domainToUnicode } from "node:url";
import { normalizeDomain } from "./json.ts";
import { sha256Hex } from "./safety.ts";
import type { SuppressionKind } from "./types.ts";

export interface OutreachTarget {
  value: string;
  kind: SuppressionKind;
}

const ADDRESS = /[^\s@<>()[\]{},;:"'`|\\/?=&][^\s@<>()[\]{},;:"`|\\/?=&]*@(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]{2,}/gu;
const LABEL = /^(?:\p{L}[\p{L} .'-]*:(?!\/\/)(?=[\s@+(<]|\d{7})\s*|\p{L}+;[-+];)+/u;
const PROFILE_LINK = /^(?:https?:\/\/)?((?:[\p{L}\p{N}-]+\.)+\p{L}{2,})\/([^?#]+)/u;
const PROFILE_FOLDER = /^\/?(?:mwlite\/)?(?:in|pub|u|user|users|profile|people|channel|c|company|add)\//;
const SOCIAL_SITE =
  /^(?:https?:\/\/)?(?:[\w-]+\.)?(?:x|twitter|linkedin|instagram|tiktok|reddit|facebook|threads|github|youtube|medium|bsky|t)\.(?:com|net|app|me)\/./;
const NUMBERED_PROFILE = /\/(profile\.php)\?(?:[^#]*&)?(id=\d+)/;
export const PAGE_WITHOUT_ITS_NUMBER = sha256Hex("profile.php");
const HANDLE = /^(?:[^\s@,;<>]+@[^\s@,;<>]+|[^@,;<>]+)$/;
const NUMBER_LINK = /^(?:https?:\/\/)?(?:wa\.me\/|t\.me\/\+|signal\.me\/#p\/|(?:[\w-]+\.)?whatsapp\.com\/send\/?\?(?:[^#]*&)?phone=)(?:\+|%2b)?(\d+)/;
const NUMBER = /^[+\d\s()./-]+$/;
const NUMBER_IN_TEXT = /(?<![\p{L}\p{N}])\+\(?\d[\d\s()./-]{5,}\d/gu;
const NUMBER_EXTENSION = /(?:ext\.?|x|#|;|,)\s*\d*$/;
const NUMBER_ENDING = 8;
const COUNTRY_CODE = /^(?:1|7|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58]|\d{3})/;

const OLD_LABELS = ["", "email:", "domain:", "handle:", "phone:"];
const OLD_LINK_STARTS = ["", "www.", "http://", "http://www.", "https://", "https://www."];
const OLD_PROFILES = [
  ...["x.com/", "twitter.com/", "linkedin.com/in/", "t.me/", "instagram.com/", "facebook.com/", "github.com/", "reddit.com/user/", "reddit.com/u/"],
  ...["tiktok.com/@", "threads.net/@", "youtube.com/@", "medium.com/@"],
];
const OLD_NUMBER_STARTS = ["+", "00", ""];
const OLD_NUMBER_GAPS = ["", " ", "-", ".", " (0)", " (0) "];
const OLD_GROUP_GAPS = [" ", "-", ".", "/"];

export function plainText(text: string): string {
  return text
    .normalize("NFKC")
    .replaceAll(/\p{Cf}/gu, "")
    .replaceAll(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) % 16))
    .trim()
    .toLowerCase();
}

function decodeLink(link: string): string {
  try {
    return decodeURIComponent(link);
  } catch {
    return link;
  }
}

function asciiDomain(domain: string): string {
  return domainToASCII(domain) || domain;
}

export function emailAddressesIn(text: string): string[] {
  const plain = plainText(/^\s*mailto:/i.test(text) ? decodeLink(text) : text);
  const found = plain.match(ADDRESS) ?? [];
  if (plain.split("@").length !== found.length + 1) return [];
  return [...new Set(found.map((address) => address.replace(/[^@]+$/, asciiDomain)))];
}

function numbersIn(plain: string): string[] {
  const linked = NUMBER_LINK.exec(plain)?.[1];
  if (linked) return [`+${linked}`];
  const dialled = plain.replace(LABEL, "").replace(NUMBER_EXTENSION, "");
  return NUMBER.test(dialled) ? [dialled] : (dialled.match(NUMBER_IN_TEXT) ?? []);
}

function internationalNumber(text: string): string | null {
  const dialled = text.replace("(0)", "").replace(NUMBER_EXTENSION, "");
  const digits = dialled.replaceAll(/\D/g, "");
  if (digits.length < 7) return null;
  const international = /^\D*\+/.test(dialled) ? digits : digits.startsWith("00") ? digits.slice(2) : digits.length === 10 ? `1${digits}` : digits;
  return international.length <= 15 ? `+${international}` : null;
}

function phoneNumber(plain: string): string | null {
  const [number = plain, ...others] = numbersIn(plain);
  return others.length === 0 ? internationalNumber(number) : null;
}

function handleName(plain: string): string | null {
  const text = plain.replace(LABEL, "");
  const [, host = "", link] = PROFILE_LINK.exec(text) ?? [];
  const path = (link === undefined ? text : plainText(decodeLink(link))).replace(PROFILE_FOLDER, "");
  const server = path.startsWith("@") && link !== undefined && !SOCIAL_SITE.test(text) ? `@${host}` : "";
  const numbered = NUMBERED_PROFILE.exec(text)?.slice(1).join("?");
  const name = (numbered ?? (link === undefined ? path : `${path.split("/")[0] ?? ""}${server}`))
    .replace(/^@/, "")
    .replaceAll(/\s+/g, " ")
    .replace(/[\s,;:!?.)]+$/, "");
  return HANDLE.test(name) ? name : null;
}

export function normalizeSuppressionTarget(target: string, kind: SuppressionKind): string | null {
  const plain = plainText(target);
  if (kind === "email") {
    const [address, ...others] = emailAddressesIn(target);
    return address && others.length === 0 ? address : null;
  }
  if (kind === "domain") {
    const host = normalizeDomain(plain.replace(/^@/, ""))?.replace(/(?::\d+)?[.,;]*$/, "");
    return host && /^[^\s@]+\.[^\s@]+$/.test(host) ? asciiDomain(host) : null;
  }
  return kind === "phone" ? phoneNumber(plain) : handleName(plain);
}

export function guessTargetKind(target: string): SuppressionKind | undefined {
  const plain = plainText(target);
  const text = plain.replace(LABEL, "");
  if (!NUMBER_LINK.test(plain) && (/^(?:@|\/?u\/)[^\s,;]+$/.test(text) || SOCIAL_SITE.test(text))) return "handle";
  if (normalizeSuppressionTarget(target, "email")) return "email";
  return numbersIn(plain).length === 1 && phoneNumber(plain) ? "phone" : undefined;
}

export function readRecipient(text: string): OutreachTarget {
  return { value: text, kind: guessTargetKind(text) ?? "handle" };
}

export function isExactlyOne({ value, kind }: OutreachTarget): boolean {
  return /^\S+$/.test(normalizeSuppressionTarget(value, kind) ?? "");
}

export function hashSuppressionTarget(target: string, kind: SuppressionKind): string {
  return sha256Hex(normalizeSuppressionTarget(target, kind) ?? plainText(target));
}

export function recordedDigests({ value, kind }: OutreachTarget): [string, ...string[]] {
  const clean = normalizeSuppressionTarget(value, kind) ?? plainText(value);
  const others = {
    email: [],
    domain: [`domain:${clean}`],
    handle: [`@${clean}`],
    phone: [`phone-ending:${clean.slice(-NUMBER_ENDING)}`],
  }[kind];
  return [sha256Hex(clean), ...others.map(sha256Hex)];
}

export function isNumberedPage({ value, kind }: OutreachTarget): boolean {
  return kind === "handle" && (normalizeSuppressionTarget(value, kind) ?? "").startsWith("profile.php?id=");
}

export function parentDomains({ value, kind }: OutreachTarget): OutreachTarget[] {
  const labels = kind === "email" ? (normalizeSuppressionTarget(value, kind) ?? "").replace(/^.*@/, "").split(".") : [];
  return labels.slice(0, -1).map((_, i) => ({ value: labels.slice(i).join("."), kind: "domain" }));
}

function oldAddresses(clean: string): string[] {
  const [mailbox = "", domain = ""] = clean.split("@");
  const name = mailbox.replaceAll(/[._+-]+/g, " ").trim();
  const addresses = new Set([clean, `${mailbox}@${domainToUnicode(domain) || domain}`]);
  return [...addresses].flatMap((address) => [address, `mailto:${address}`, ...["", `${name} `, `${name.split(" ")[0] ?? ""} `].map((start) => `${start}<${address}>`)]);
}

function oldDomains(clean: string): string[] {
  const domains = new Set([clean, domainToUnicode(clean) || clean]);
  return [...domains].flatMap((domain) => ["@", ...OLD_LINK_STARTS].flatMap((start) => [`${start}${domain}`, `${start}${domain}/`]));
}

function oldHandles(clean: string): string[] {
  const names = new Set([clean, encodeURIComponent(clean.replaceAll(/\p{Cs}/gu, "")).toLowerCase()]);
  const links = [...names].flatMap((name) => OLD_PROFILES.flatMap((site) => [`${site}${name}`, `${site}${name}/`]));
  return [clean, `@${clean}`, ...links.flatMap((link) => OLD_LINK_STARTS.map((start) => `${start}${link}`))];
}

function groupDigits(digits: string): string[][] {
  const sizes = Array.from({ length: Math.max(0, digits.length - 3) }, (_, i) => i + 2);
  return [[digits], ...sizes.flatMap((size) => groupDigits(digits.slice(size)).map((rest) => [digits.slice(0, size), ...rest]))];
}

function oldNumbers(clean: string, starts: readonly string[]): string[] {
  const digits = clean.slice(1);
  const country = COUNTRY_CODE.exec(digits)?.[0] ?? "";
  const local = digits.slice(country.length);
  const [, area = "", exchange = "", line = ""] = /^(\d{3})(\d{3})(\d{4})$/.exec(local) ?? [];
  const usual = area ? [`(${area}) ${exchange}-${line}`, ...["-", " ", "."].map((gap) => [area, exchange, line].join(gap))] : [];
  const numbers = [local, ...usual, ...usual.flatMap((number) => [`+${country} ${number}`, `+${country}-${number}`, `${country}-${number}`])];
  const dialled = [digits, `00${digits}`, `${country}0${local}`, local, `0${local}`];
  const typed = starts.map((start) => start.replaceAll(/\D/g, "")).filter(Boolean);
  if (!typed.some((start) => dialled.some((number) => number.startsWith(start)))) return [clean, digits, ...numbers];
  const [abroad = [], atHome = []] = [local, `0${local}`].map((number) =>
    groupDigits(number).flatMap(([first = "", ...rest]) =>
      OLD_GROUP_GAPS.flatMap((gap) => [[first, ...rest].join(gap), ...["", " "].map((space) => `(${first})${space}${rest.join(gap)}`)]),
    ),
  );
  const countryStarts = OLD_NUMBER_STARTS.flatMap((start) => OLD_NUMBER_GAPS.map((gap) => `${start}${country}${gap}`));
  return [...numbers, ...abroad, ...atHome, ...countryStarts.flatMap((start) => abroad.map((number) => `${start}${number}`))];
}

export function oldDigests({ value, kind }: OutreachTarget, starts: readonly string[]): string[] {
  const clean = normalizeSuppressionTarget(value, kind);
  const usual = clean ? { email: oldAddresses, domain: oldDomains, handle: oldHandles, phone: (number: string) => oldNumbers(number, starts) }[kind](clean) : [];
  return [value.trim().toLowerCase(), ...usual]
    .filter((text) => starts.some((start) => text.startsWith(start)))
    .flatMap((text) => OLD_LABELS.map((label) => sha256Hex(`${label}${text}`)));
}
