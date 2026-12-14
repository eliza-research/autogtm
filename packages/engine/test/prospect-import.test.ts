// spec/engine/index.md, "Story: Qualify companies and manage introductions"
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema as S } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { Workspace } from "../src/engine.ts";
import { prospectImport } from "../src/prospect-import.ts";

const example = (name: string) => readFileSync(new URL("../../../examples/launch/" + name, import.meta.url), "utf8");
const product: unknown = JSON.parse(example("product.json"));
const config = S.decodeUnknownSync(S.Struct({
  productId: S.String, professionalAdults: S.Literal(true), defaults: S.Struct({ timeZone: S.String }),
  filters: S.Struct({ roles: S.Array(S.String) }),
}))(JSON.parse(example("prospect-import.json")));
const { productId } = config;
const sample = example("prospects.csv");
const reviewer = "Demo reviewer";

function setup(csv = sample) {
  const dir = mkdtempSync(join(tmpdir(), "autogtm-import-"));
  const csvFile = join(dir, "list.csv");
  const db = join(dir, "workspace.sqlite");
  const w = new Workspace(db);
  onTestFinished(() => { w.close(); rmSync(dir, { recursive: true, force: true }); });
  w.create(product);
  writeFileSync(csvFile, csv);
  const input = { ...config, csvFile, observedOn: new Date(w.now()).toISOString().slice(0, 10) };
  const run = (change: object = {}) => prospectImport(w, productId, { ...input, ...change });
  return { w, db, csvFile, input, run, tables: w.tables(productId) };
}

test("reviews Apollo fields, groups exact repeats and imports only sourced research across buyer and hiring roles", () => {
  const { w, db, input, run, tables } = setup();
  const before = w.store.verify();
  const result = run();
  expect(result).toMatchObject({ canCommit: true, committed: false, aliases: [[2, 5]], rows: [
    { row: 2, status: "new", channels: ["email"] }, { row: 3, status: "new", channels: ["linkedin"] },
    { row: 4, status: "new" }, { row: 5, status: "duplicate" },
  ] });
  expect(JSON.stringify(result)).not.toMatch(/lia@|demo-sam|team|linkedin\.com|Director/u);
  expect(run()).toEqual(result);
  expect(w.store.verify()).toEqual(before);
  const review = { preview: result.preview, reviewer };
  expect(run(review)).toMatchObject({ committed: true, replay: false, added: 3 });
  const contacts = tables.contacts.list();
  expect(contacts).toMatchObject([
    { role: "buyer", company: "Corner Arts, Inc.", title: "Director, Partnerships", sources: ["https://cornerarts.example/team"] },
    { role: "recruiter", profiles: { apollo: "demo-sam", linkedin: "https://www.linkedin.com/in/sam-west-fixture/" } },
    { role: "candidate", profiles: { email: "noor@storymile.example" } },
  ]);
  expect(contacts[1].profiles.email).toBeUndefined();
  expect(contacts.every(row => row.basis === "research" && row.score === 5 && !row.verifiedOn && !row.permission && !row.scope)).toBe(true);
  expect(tables.permissions.list()).toEqual([]);
  expect(tables.actions.list()).toEqual([]);
  const receipts = w.store.collection(productId, "prospect-import", S.Json).list();
  expect(receipts).toMatchObject([{ reviewer, digest: result.digest, observedOn: input.observedOn,
    records: [{ rows: [2, 5] }, { rows: [3] }, { rows: [4] }] }]);
  expect(JSON.stringify(receipts)).not.toMatch(/cornerarts|demo-sam|@|linkedin|list\.csv/u);
  const after = w.store.verify();
  const reopened = new Workspace(db);
  try {
    expect(prospectImport(reopened, productId, { ...input, ...review })).toMatchObject({ replay: true, originalAdded: 3, added: 0 });
    expect(() => run({ ...review, reviewer: "Someone else" })).toThrow("Receipt");
    expect(w.store.verify()).toEqual(after);
    w.run(productId, "forget", { id: contacts[0].id });
    expect(run(review)).toMatchObject({ replay: true, rows: [], added: 0 });
    expect(tables.contacts.list()).toHaveLength(2);
    expect(run().rows[0].status).toBe("restricted");
  } finally { reopened.close(); }
});

test("matches full company, segment and role selections, binds the exact bytes and refuses stale reviews", () => {
  const { w, run, tables, csvFile } = setup();
  const filters = { companies: ["CORNER ARTS, INC."], segments: ["independent venues"], roles: ["buyer"] };
  const subset = run({ filters });
  expect(subset.rows.map(row => row.status)).toEqual(["new", "filtered", "filtered", "duplicate"]);
  expect(run({ filters: { ...filters, companies: ["Corner"] } }).canCommit).toBe(false);
  const approval = { filters, preview: subset.preview, reviewer };
  expect(() => run({ ...approval, filters: { roles: ["buyer"] } })).toThrow("changed");
  writeFileSync(csvFile, "\uFEFF" + sample.replaceAll("\n", "\r\n"));
  expect(() => run(approval)).toThrow("changed");
  writeFileSync(csvFile, sample);
  w.run(productId, "pause", { reason: "Review list" });
  expect(() => run(approval)).toThrow("changed");
  w.run(productId, "resume", { reason: "Reviewed" });
  expect(run(approval).added).toBe(1);
  expect(tables.contacts.list()).toMatchObject([{ role: "buyer" }]);
  const rest = run();
  expect(rest.canCommit).toBe(true);
  w.run(productId, "advance", { milliseconds: 30 * 86_400_000 });
  expect(() => run({ preview: rest.preview, reviewer })).toThrow("changed");
  expect(run().canCommit).toBe(false);
  expect(tables.contacts.list()).toHaveLength(1);
});

const defaults = { role: "buyer", segment: "Venues", timeZone: "America/New_York" };
const sourceUrl = "https://venue.example/people";

test("accepts a professional operator file and holds connected aliases even across a filter", () => {
  const header = "Full Name,Company,Company Domain,Work Email,LinkedIn URL,Role,Title,Lists\r\n";
  const one = 'A Brook,Venue,venue.example,a@venue.example,https://www.linkedin.com/in/aa/,buyer,"Lead ""East""","One\r\nTwo"\r\n';
  const two = "B Rowe,Venue,venue.example,b@venue.example,https://linkedin.com/in/bb,recruiter,Hiring lead,Two\r\n";
  const { run, csvFile, tables } = setup("\uFEFF" + header + one + two);
  const options = { defaults, sourceUrl, filters: { roles: ["buyer"] } };
  expect(run(options).canCommit).toBe(true);
  expect(run({ defaults }).rows[0].reason).toContain("Source URL");
  writeFileSync(csvFile, header + one + two + one.replace("/aa/", "/bb/"));
  const held = run(options);
  expect(held.aliases).toEqual([[2, 3, 4]]);
  expect(held.rows.every(row => row.status === "conflict")).toBe(true);
  expect(() => run({ ...options, preview: held.preview, reviewer })).toThrow("holds");
  expect(tables.contacts.list()).toEqual([]);
  writeFileSync(csvFile, header + one + two);
  expect(run({ ...options, preview: run(options).preview, reviewer }).added).toBe(1);
  expect(tables.contacts.list()).toMatchObject([{ title: 'Lead "East"', sources: [sourceUrl] }]);
});

test("never infers missing contacts, accepts permission columns or partially imports a rejected file", () => {
  const { w, csvFile, run, tables } = setup();
  const before = w.store.verify();
  for (const csv of [
    sample.replace("Person Linkedin Url", "Company Linkedin Url"), sample.replace("lia@cornerarts.example", "lia@gmail.com"),
    sample.replace("lia@cornerarts.example", "lia@elsewhere.example"), sample.replace("Verified", "Unavailable"), sample.replace("Verified", ""),
    sample.replace("False,False", "True,False"), sample.replace("False,False", "False,True"),
    sample.replace("Lia", "=FORMULA()"), sample.replace("Independent venues", "School groups"),
    sample.replace("Independent venues", "High school students"), sample.replace("demo-lia", "demo-lia,extra"),
    sample.replace("https://cornerarts.example/team", "https://cornerarts.example/team?token=private"),
    sample.replace("https://cornerarts.example/team", "https://www.craigslist.org/team"),
    sample.replace("Industry", "Home Phone"), sample.replace("https://cornerarts.example/team", ""),
  ]) {
    writeFileSync(csvFile, csv);
    const result = run();
    expect(result.canCommit).toBe(false);
    expect(result.rows.some(row => row.reason)).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/@|FORMULA|token=|demo-lia/u);
    expect(() => run({ preview: result.preview, reviewer })).toThrow("holds");
  }
  expect(tables.contacts.list()).toEqual([]);
  expect(tables.aliases.list()).toEqual([]);
  expect(w.store.verify()).toEqual(before);
});

test("requires the operator's exact bounded file and rejects malformed or ambiguous inputs without echoing contents", () => {
  const { run, csvFile, w } = setup();
  const before = w.store.verify();
  for (const change of [
    { productId: "other" }, { reviewer }, { preview: "missing" }, { professionalAdults: false },
    { csv: sample }, { observedOn: "2026-02-30" }, { filters: { companies: [] } },
    { defaults: { ...defaults, basis: "consent" } }, { csvFile: csvFile + ".json" },
  ]) expect(() => run(change)).toThrow();
  expect(run({ observedOn: "2999-01-01" }).canCommit).toBe(false);
  symlinkSync(csvFile, csvFile + ".link.csv");
  expect(() => run({ csvFile: csvFile + ".link.csv" })).toThrow("non-symlink");
  for (const bad of [
    "", "First Name", '"unfinished', 'Name\n"Example"x', "Name,Name\nA,B", "Work Email,Email\na,b",
    "Permission,Company\nconsent,Venue", "Full Name,First Name\nA,B", "Religion,Company\nprivate,Venue",
    "Name\n" + "A\n".repeat(101), "x".repeat(2_000_001), Buffer.of(0xff),
  ]) {
    writeFileSync(csvFile, bad);
    expect(() => run()).toThrow();
  }
  expect(w.store.verify()).toEqual(before);
});

test("revalidates a late cross-product stop without exposing another product's contact", () => {
  const { run, tables, w } = setup();
  const { preview } = run();
  const other = "other";
  w.create({ brief: { ...tables.products.get(productId).brief, id: other } });
  w.run(other, "contact", {
    ...defaults, id: "existing", name: "Prior contact", company: "Corner", sources: [sourceUrl],
    profiles: { email: "LIA@cornerarts.example" }, minor: false, banned: false, basis: "research",
    fit: { audience: false, market: false, stage: false, size: false },
  });
  expect(run().rows[0].status).toBe("alias");
  w.run(other, "stop", { contactId: "existing", reason: "Opt out" });
  const held = run();
  expect(held.rows[0].status).toBe("restricted");
  expect(JSON.stringify(held)).not.toMatch(/existing|Prior contact|@/u);
  expect(() => run({ preview, reviewer })).toThrow("changed");
  expect(tables.contacts.list()).toEqual([]);
});

test("rolls back the roster, routes and audit if the import receipt cannot be written", () => {
  const { w, run, tables } = setup();
  const before = w.store.verify();
  const { preview } = run();
  w.store.db.exec("CREATE TEMP TRIGGER hold_receipt BEFORE INSERT ON documents " +
    "WHEN NEW.collection = 'prospect-import' BEGIN SELECT raise(ABORT, 'Receipt refused'); END");
  expect(() => run({ preview, reviewer })).toThrow("Receipt refused");
  expect(w.store.verify()).toEqual(before);
  expect(w.store.collection(productId, "roster", S.Json).list()).toEqual([]);
  expect(tables.contacts.list()).toEqual([]);
  expect(tables.aliases.list()).toEqual([]);
});
