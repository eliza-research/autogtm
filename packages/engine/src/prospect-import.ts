// spec/engine/index.md, "Story: Qualify companies and manage introductions"
import { Schema as S } from "effect";
import { freshObservation, prospectBatch } from "../gen/engine.ts";
import { active } from "./authority.ts";
import { day, excluded, routes } from "./contacts.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, requireThat } from "./ledger.ts";
import { prospectCsv } from "./prospect-csv.ts";
import { amount, id, label, role, type prospect, type Tables } from "./records.ts";
import { rosterInTransaction } from "./roster.ts";

const terms = S.Array(label).check(S.isBetweenLength(1, 100));
const request = S.Struct({
  productId: id, csvFile: S.NonEmptyString.check(S.isMaxLength(4096)), professionalAdults: S.Literal(true),
  observedOn: label, sourceUrl: S.optionalKey(label),
  defaults: S.optionalKey(S.Struct({ role: S.optionalKey(role), timeZone: S.optionalKey(label), segment: S.optionalKey(label) })),
  filters: S.optionalKey(S.Struct({ companies: S.optionalKey(terms), segments: S.optionalKey(terms),
    roles: S.optionalKey(S.NonEmptyArray(role)) })),
  preview: S.optionalKey(id), reviewer: S.optionalKey(label),
});
const receipt = S.Struct({
  input: id, reviewer: label, at: amount, added: amount, observedOn: label, digest: id, roster: id,
  records: S.Array(S.Struct({ contactId: id, sourceDigest: id, rows: S.Array(amount) })),
});

type Request = typeof request.Type;
type Prospect = typeof prospect.Type;
type Decision = ReturnType<typeof rosterInTransaction>["rows"][number];
type Row = { row: number; status: Decision["status"] | "filtered"; reason?: string; id?: string; channels?: string[] };
type Member = { row: Row; contact: Prospect; identity: string };
type Group = { keys: Set<string>; members: Member[] };

const fold = (value: string) => value.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu, " ");
const personal = /(?:^|\.)(?:gmail\.com|googlemail\.com|outlook\.com|hotmail\.com|live\.com|icloud\.com|me\.com|aol\.com|protonmail\.com|proton\.me|yahoo\.[a-z.]+|mail\.com|fastmail\.com|gmx\.[a-z.]+)$/iu;
const privateHost = /(?:^|\.)(?:craigslist\.(?:org|com)|local|localhost|internal|onion|lan|home|arpa|invalid)$/iu;
const sensitive = /\b(?:minor|under[ -]?18|high school|teenager|children|child|religion|ethnicity|racial|political affiliation|union membership|sexual orientation|health status|patient|disability|diagnosis)\b/iu;
const domain = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/iu;
class Invalid extends Error {}
class Restricted extends Invalid {}

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Invalid(message);
}

function professional(value: string) {
  const normal = value.normalize("NFKC");
  return normal.length <= 320 && /\p{L}/u.test(normal) && !/^[=+\-@]|[<>\p{Cc}\p{Cf}@]|:\/\/|(?:\d[ .()-]*){8}/u.test(normal)
    && !/^(?:unknown|n\/a|none|null|private|redacted|unavailable)$/iu.test(normal);
}

function employer(fields: Map<string, string>) {
  const host = fields.get("domain")?.toLowerCase();
  const site = fields.get("website");
  const url = site && URL.parse(site);
  check(!site || (url && /^https?:$/u.test(url.protocol) && !url.username && !url.password && !url.port && !url.search && !url.hash),
    "Use a company website without credentials or tracking parameters");
  const web = url ? url.hostname.replace(/^www\./u, "") : undefined;
  check(!host || !web || host === web, "Resolve conflicting company domain and website");
  const name = host ?? web;
  check(!name || (name.length <= 253 && domain.test(name) && !privateHost.test(name) && !personal.test(name)),
    "Supply a public employer domain");
  return name;
}

function convert(fields: Map<string, string>, input: Request, apollo: boolean, tables: Tables): Prospect {
  const { defaults } = input;
  if (fields.has("restrictions") || /unsub|opt[ _-]*out|do[ _-]*not|not[ _-]*interested|bad[ _-]*data|bounc|suppress|restrict|disqualif/iu.test(fields.get("stage") ?? "")) {
    throw new Restricted("Withhold restricted, opted-out or bounced records");
  }
  check(!fields.has("privateRoutes"), "Export without personal, alternate or telephone routes");
  const first = fields.get("first");
  const last = fields.get("last");
  const name = fields.get("name") ?? (first && last ? first + " " + last : "");
  const company = fields.get("company");
  const segment = fields.get("segment") ?? defaults?.segment;
  const title = fields.get("title");
  const industry = fields.get("industry");
  const timeZone = fields.get("timeZone") ?? defaults?.timeZone;
  const chosen = S.decodeUnknownOption(role)(fields.get("role")?.toLowerCase() ?? defaults?.role);
  check(name && company && segment, "Supply a name, employer and segment");
  check(chosen._tag === "Some" && timeZone, "Supply the prospect role and known time zone in the row or defaults");
  for (const value of [name, first, last, company, segment, title, industry]) {
    if (!value) continue;
    if (sensitive.test(fold(value))) throw new Restricted("Remove age-restricted or sensitive records");
    check(professional(value), "Use plain professional names and business fields without formulas or private details");
  }
  const source = fields.get("source") ?? input.sourceUrl;
  const url = source && URL.parse(source);
  check(source && url && url.protocol === "https:" && domain.test(url.hostname) && !privateHost.test(url.hostname) &&
    !url.username && !url.password && !url.port && !url.search && !url.hash &&
    /^https:\/\/[a-z0-9.-]+(?:\/[\w./-]*)?$/iu.test(source) && !/\/(?:login|token|auth|private|password)(?:[/.]|$)/iu.test(url.pathname),
  "Supply a direct supporting HTTPS Source URL without credentials or parameters");
  const host = employer(fields);
  const profiles: Record<string, string> = {};
  const email = fields.get("email");
  const linkedin = fields.get("linkedin");
  check(email || linkedin, "Supply a work email or an explicit personal LinkedIn profile");
  if (email) {
    const address = /^([a-z0-9][a-z0-9.'+_-]{0,63})@([a-z0-9.-]+)$/iu.exec(email);
    const mail = address?.[2].toLowerCase();
    check(address && mail && domain.test(mail) && !address[1].endsWith(".") && !address[1].includes("..") &&
      !personal.test(mail) && host && (mail === host || mail.endsWith("." + host)),
    "Use one business email matching the employer website or domain");
    check((!apollo && !fields.has("emailStatus") || fold(fields.get("emailStatus") ?? "") === "verified") &&
      /^(?:false|no|not catch-all|0)?$/iu.test(fields.get("catchAll") ?? ""), "Require a verified, non-catch-all business email or omit it");
    profiles.email = email;
  }
  if (linkedin) {
    check(/^https:\/\/(?:www\.)?linkedin\.com\/in\/[a-z0-9-]{2,100}\/?$/iu.test(linkedin),
      "Supply the person's direct HTTPS LinkedIn /in/ URL");
    profiles.linkedin = linkedin;
  }
  const person = fields.get("apollo");
  if (person) {
    check(/^[a-z0-9_-]{3,80}$/iu.test(person), "Check Apollo person ID");
    profiles.apollo = person;
  }
  if (!host && tables.products.get(input.productId).brief.exclusions?.some(item => domain.test(item.trim().replace(/^@/u, "")))) {
    throw new Invalid("Supply the employer domain to check brief exclusions");
  }
  if (excluded(tables, input.productId, { name, company, segment, title, industry, profiles, domain: host })) {
    throw new Restricted("Excluded by the current product brief");
  }
  return {
    id: "csv-" + fingerprint([input.productId, routes(profiles).sort()]), name, company, segment, role: chosen.value, timeZone,
    ...(title ? { title } : {}), ...(industry ? { industry } : {}), profiles, sources: [source],
    basis: "research", minor: false, banned: false, fit: { audience: false, market: false, stage: false, size: false },
  };
}

function selected(contact: Prospect, filters: Request["filters"]) {
  const matches = (terms: readonly string[] | undefined, value: string) => !terms || terms.some(term => fold(term) === fold(value));
  return matches(filters?.companies, contact.company) && matches(filters?.segments, contact.segment) && matches(filters?.roles, contact.role);
}

function group(groups: Group[], row: Row, contact: Prospect) {
  const keys = routes(contact.profiles).sort();
  const member = { row, contact, identity: fingerprint({ ...contact, profiles: keys }) };
  const matches = groups.filter(item => keys.some(key => item.keys.has(key)));
  for (const item of matches) groups.splice(groups.indexOf(item), 1);
  groups.push({ keys: new Set([...keys, ...matches.flatMap(item => [...item.keys])]),
    members: [...matches.flatMap(item => item.members), member].sort((a, b) => a.row.row - b.row.row) });
}

function decision(item: Decision, row: Row, duplicate: boolean) {
  if (item.status === "new" || item.status === "duplicate") {
    row.status = duplicate ? "duplicate" : item.status;
    row.id = item.id;
    return;
  }
  row.status = item.status;
  row.reason = item.status === "alias" ? "Review existing aliases before importing" :
    item.status === "conflict" ? "Check the existing record and conflicting fields" :
      item.status === "restricted" ? "Withhold the restricted or suppressed recipient" :
        item.reason === "Invalid time zone" ? item.reason : "Check contact fields against the roster contract";
}

function prepare(csv: ReturnType<typeof prospectCsv>, input: Request, tables: Tables) {
  const groups: Group[] = [];
  const rows = csv.records.map((fields, index): Row => {
    const row: Row = { row: index + 2, status: "invalid" };
    try {
      check(fields, "Match the header's column count. Quote embedded commas");
      const contact = convert(fields, input, csv.apollo, tables);
      row.status = selected(contact, input.filters) ? "new" : "filtered";
      row.channels = Object.keys(contact.profiles).filter(key => key !== "apollo");
      group(groups, row, contact);
    } catch (error) {
      if (!(error instanceof Invalid)) throw error;
      row.status = error instanceof Restricted ? "restricted" : "invalid";
      row.reason = error.message;
    }
    return row;
  });
  const candidates = groups.filter(({ members }) => {
    if (members.every(member => member.row.status === "filtered")) return false;
    if (members.every(member => member.identity === members[0].identity)) return true;
    for (const { row } of members) {
      row.status = "conflict";
      row.reason = "Resolve overlapping routes before filtering or importing. No identities were merged";
    }
    return false;
  }).sort((a, b) => a.members[0].row.row - b.members[0].row.row);
  const aliases = groups.filter(item => item.members.length > 1).map(item => item.members.map(member => member.row.row));
  return { rows, aliases, candidates };
}

export function prospectImport(w: Workspace, productId: string, value: unknown) {
  const parsed = S.decodeUnknownOption(request, { onExcessProperty: "error" })(value);
  requireThat(parsed._tag === "Some", "Specify the product, CSV file, observation date and professional adult review");
  const { preview: expected, reviewer, ...input } = parsed.value;
  requireThat(input.productId === productId, "CSV request belongs to another product");
  requireThat(!!expected === !!reviewer && (!reviewer || professional(reviewer)), "Commit with the exact preview and a named reviewer");
  const observed = Date.parse(input.observedOn + "T00:00:00Z");
  requireThat(Number.isSafeInteger(observed) && new Date(observed).toISOString().slice(0, 10) === input.observedOn,
    "Use a real YYYY-MM-DD observation date");
  const csv = prospectCsv(input.csvFile);
  const scope = { productId, simulated: w.simulated, digest: csv.digest, observedOn: input.observedOn };
  const identity = fingerprint({ input, scope });
  return w.store.transaction(() => {
    const tables = w.tables(productId);
    const reviews = w.store.collection(productId, "prospect-import", receipt);
    const prior = expected ? reviews.find(expected) : undefined;
    if (prior && expected) {
      requireThat(prior.input === identity && prior.reviewer === reviewer, "Receipt does not match this exact review");
      return { ...scope, preview: expected, committed: true, replay: true, canCommit: false, added: 0, originalAdded: prior.added,
        at: prior.at, rows: [], aliases: [], holds: [] };
    }
    const { rows, aliases, candidates } = prepare(csv, input, tables);
    const contacts = candidates.map(group => group.members[0].contact);
    const roster = contacts.length ? rosterInTransaction(w, productId, { contacts }) : undefined;
    for (const item of roster?.rows ?? []) {
      candidates[item.row - 1].members.forEach(({ row }, index) => decision(item, row, index > 0));
    }
    const eligible = rows.filter(row => row.status === "new").length;
    const rejected = rows.filter(row => !["new", "duplicate", "filtered"].includes(row.status)).length;
    const paused = !active(tables, productId);
    const at = w.now();
    const fresh = freshObservation(observed, at, 30 * day);
    const holds: string[] = [];
    if (paused) holds.push("The product or workspace is paused");
    if (!fresh) holds.push("Use evidence observed within the last 30 UTC dates");
    if (rejected) holds.push("Resolve all rejected records and review a new file");
    if (!eligible) holds.push("No new selected research contacts");
    const canCommit = prospectBatch(eligible, rejected, fresh, !!roster?.canCommit && !paused);
    const preview = fingerprint({ identity, rows, aliases, holds, roster: roster?.preview, canCommit });
    let added = 0;
    if (reviewer) {
      requireThat(expected === preview, "File, selection or workspace changed. Review the current preview");
      requireThat(canCommit && roster, "Resolve all holds before importing");
      added = rosterInTransaction(w, productId, { contacts, preview: roster.preview, reviewer }).added;
      requireThat(added === eligible, "Import changed during review");
      const records = candidates.map(({ members }) => ({
        contactId: members[0].contact.id, sourceDigest: fingerprint(members[0].contact.sources), rows: members.map(item => item.row.row),
      }));
      reviews.put(preview, { input: identity, reviewer, at, added, observedOn: input.observedOn, digest: csv.digest,
        roster: roster.preview, records }, at, "reviewed professional CSV");
    }
    return { ...scope, preview, canCommit, committed: !!reviewer, replay: false, added, rows, aliases, holds };
  });
}
