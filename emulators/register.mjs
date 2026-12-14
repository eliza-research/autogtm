import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { computeContractHash, loadManifest, saveManifest } from "vibestack/emulate";
import { surfaces } from "../packages/engine/src/browser-surfaces.ts";

const root = resolve(import.meta.dirname, "..");
const manifest = loadManifest(root);
const managed = new Set(["MARKETING_BASE_URL", "APOLLO_BASE_URL", "SOCIAL_BASE_URL", "BOARDS_BASE_URL", "COMMUNITY_BASE_URL", "MAIL_BASE_URL", "THREADS_BASE_URL", "PROFESSIONAL_BASE_URL", "PINS_BASE_URL", "PAGE_REELS_BASE_URL"]);
const sources = "packages/engine/src/";
const all = readdirSync(resolve(root, sources)).sort();
const filesFor = prefix => all.filter(name => name.startsWith(prefix) && name.endsWith(".ts")).map(name => sources + name);
const browser = filesFor("browser");
const social = filesFor("social");
const pageReels = [...filesFor("page-reel"),sources+"social-network.ts",sources+"social-flight.ts"];
const professional = [...filesFor("professional"),sources+"social-network.ts"];
const threads = [...filesFor("threads"),sources+"social-network.ts"];
const apollo = filesFor("apollo");
const community = [...filesFor("community"), sources + "social-network.ts", sources + "social-input.ts", sources + "inbound.ts"];
const mail = [...filesFor("mail"), sources + "inbound.ts"];
const boards = [...filesFor("boards"), sources + "vertical.ts", ...["greenhouse", "lever", "ashby"].map(name => "examples/motions/" + name + ".json")];
const groups = new Map();

function entry(service, baseUrlEnv, contract, notes, port) {
  const files = ["emulators/service.mjs", ...new Set(contract)];
  const prior = manifest.entries.find(item => item.service === service);
  if (prior && !managed.has(prior.baseUrlEnv)) throw new Error("Service already registered outside marketing");
  if (prior && prior.status !== "unverified") return prior;
  return {
    service, kind: "http", provider: "vibestack-custom", baseUrlEnv, files,
    status: "unverified", contractHash: computeContractHash(root, files), notes,
    ...(port ? { startCommand: "node emulators/service.mjs " + service, port, healthPath: "/health" } : {}),
  };
}

for (const [id, { url }] of surfaces) {
  const host = new URL(url).hostname.split(".").at(-2);
  const group = groups.get(host) ?? { channels: [] };
  group.channels.push(id);
  groups.set(host, group);
}

const entries = [
  entry("marketing", "MARKETING_BASE_URL", browser,
    "Shared browser workflows with isolated accounts and synthetic replies. Use fictional data. Live provider compatibility remains unverified.", 47833),
  entry("apollo", "APOLLO_BASE_URL", apollo,
    "Professional search and selection by ID with redacted results, enrichment credit receipts and uncertain delivery.", 47834),
  entry("boards", "BOARDS_BASE_URL", boards,
    "Public job board feeds for the example board. Use paged for multiple Lever pages. No submissions.", 47836),
  entry("professional", "PROFESSIONAL_BASE_URL", professional,
    "Text review, immediate member sharing and confirmation against synthetic fixture data.", 47840),
  entry("pinterest", "PINS_BASE_URL", [...filesFor("pins"),sources+"social-network.ts",...browser],
    "Original image Pin to a public owned board or a supervised browser rehearsal.", 47842),
  entry("threads", "THREADS_BASE_URL", [...threads,...browser],
    "Use threads for text publishing and receipts or marketing for a supervised browser rehearsal.", 47841),
  entry("community", "COMMUNITY_BASE_URL", community,
    "Instagram and YouTube comment rehearsal. POST /__control/seed with the channel and receipt for a question and STOP. Limit 100 posts per channel.", 47837),
  entry("page-reels", "PAGE_REELS_BASE_URL", pageReels,
    "Original Facebook Page Reel approvals, upload phases, publication evidence and lifetime starts. Use Page 102.", 47843),
  entry("mail", "MAIL_BASE_URL", mail,
    "Gmail profile, draft and thread rehearsal for studio@field-notes.example. Draft access alone cannot submit. A separate rehearsal capability enables synthetic Sent receipts.", 47838),
];
for (const provider of ["greenhouse", "lever", "ashbyhq"]) {
  entries.push(entry(provider, "BOARDS_BASE_URL", boards, "One anonymous jobs GET only. Refer to emulators/board-evidence.json for the observed route and known gaps."));
}
if (social.includes(sources + "social-emulator.ts")) {
  entries.push(entry("social", "SOCIAL_BASE_URL", social,
    "Provider-specific account checks, posts, uploads and metrics against local API simulations.", 47835));
  for (const host of ["x", "t", "facebook", "instagram", "google", "youtube", "tiktok", "tiktokapis", "bsky", "mastodon"]) {
    const group = groups.get(host) ?? { channels: [] };
    group.api = true;
    groups.set(host, group);
  }
}
for (const [service, { channels, api }] of groups) {
  if (service === "threads" || service === "pinterest") continue;
  const member = service === "linkedin";
  const comments = ["instagram", "youtube", "google", "facebook"].includes(service);
  const gmail = service === "google";
  const contract = [...(service === "facebook" ? pageReels : []), ...(member ? professional : []), ...(channels.length ? browser : []), ...(api ? social : []), ...(comments ? community : []), ...(gmail ? mail : [])];
  const surface = channels.length ? "Rehearse " + channels.join(", ") + " via marketing at /action/{channel}/{kind}. " : "";
  const notes = [surface.trim(), member && "Use professional for a local member-initiated text share.", api && "Use social for API simulations.", comments && "Use community for Instagram and YouTube comments.",
    service === "facebook" && "Use page-reels for Page video uploads.",
    service === "t" && "The X emulator attaches a synthetic t.co media link to video post text. No link resolution or redirect is requested.",
    gmail && "Use mail for Gmail draft and thread rehearsal."].filter(Boolean).join(" ");
  entries.push(entry(service, channels.length ? "MARKETING_BASE_URL" : "SOCIAL_BASE_URL",
    contract, notes));
}
const others = manifest.entries.filter(item => !managed.has(item.baseUrlEnv) || (item.status !== "unverified" && !entries.some(entry => entry.service === item.service)));
saveManifest(root, { ...manifest, entries: [...others, ...entries] });
