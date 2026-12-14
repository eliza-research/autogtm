// spec/engine/index.md, "Story: Enrich a selected professional through Apollo"
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema as S } from "effect";
import { createEmulatorControlClient } from "vibestack/emulate";
import { expect, onTestFinished, test, vi } from "vitest";
import { startApolloEmulator } from "../src/apollo.ts";
import { day } from "../src/contacts.ts";
import { Workspace } from "../src/engine.ts";
import { fingerprint } from "../src/ledger.ts";

const product = "walk";
const reviewer = "Research desk";
const subject = "000000000000000000000001";
const query = { person_titles: ["Founder"], q_organization_domains_list: ["orbit.example"] };
const search = "/api/v1/mixed_people/api_search";
const brief = { id: product, name: "Walk", description: "An audio guide.", audience: "Venues",
  url: "https://walk.example/", channels: ["email"], goals: ["Pilot"], markets: ["London"] };
const limits = { armed: true, turns: 4, sends: 1, perTask: 0, daily: 0, monthly: 0, apolloDaily: 3, apolloMonthly: 4 };
const profile = { id: subject, name: "Avery Rowan", title: "Founder", email: "avery@orbit.example",
  email_status: "verified", match_confidence: "high", organization: { name: "Orbit Tools", primary_domain: "orbit.example" } };
const lead = { id: "lead", name: "Avery", company: "Orbit Tools", segment: "Tools", role: "buyer",
  basis: "research", profiles: { email: profile.email }, sources: ["https://orbit.example/team"], timeZone: "UTC",
  minor: false, banned: false, fit: { audience: true, market: true, stage: true, size: true } };

async function setup() {
  const service = await startApolloEmulator();
  onTestFinished(service.close);
  vi.stubEnv("APOLLO_BASE_URL", service.origin);
  onTestFinished(() => { vi.unstubAllEnvs(); });
  const control = createEmulatorControlClient(service.origin);
  const w = new Workspace(":memory:");
  onTestFinished(() => w.close());
  w.create({ brief, limits });
  const run = (command: string, value: unknown) => w.run(product, command, value);
  const advance = (milliseconds: number) => run("advance", { milliseconds });
  advance(0);
  const api = w.apollo(product);
  async function select(filters: unknown = query) {
    const [result] = await api.search(filters);
    return { id: result.row.id, fingerprint: result.fingerprint, adultConfirmed: true, reviewer };
  }
  function exclude(exclusions: string[]) {
    const data = { brief: { ...brief, exclusions }, reason: "Reviewed audience" };
    const { preview } = S.decodeUnknownSync(S.Struct({ preview: S.String }))(run("brief-review", data));
    run("brief-review", { ...data, preview, reviewer });
  }
  return { w, api, run, control, advance, select, exclude };
}

test("recheck brief exclusions before spending, on cache reads and after the provider first reveals a route", async () => {
  const { api, select, exclude, control } = await setup();
  const first = await select();
  exclude(["ORBIT TOOLS"]);
  await expect(api.enrich(first)).rejects.toThrow();
  expect(await api.search(query)).toEqual([]);
  exclude(["@Orbit.Example"]);
  expect(await api.search(query)).toEqual([]);
  await control.armFault({ path: search, status: 200, body: { people: [
    { ...profile, organization: { name: "Other", primary_domain: "lab.orbit.example" } },
  ] } });
  expect(await api.search({ person_titles: ["Founder"] })).toEqual([]);
  expect(await control.state()).toMatchObject({ matches: 0, credits: 0 });
  exclude([]);
  const approved = await select();
  expect(await api.enrich(approved)).toMatchObject({ cached: false, person: { email: profile.email } });
  expect(await api.enrich(approved)).toMatchObject({ cached: true });
  exclude(["AVERY@ORBIT.EXAMPLE"]);
  expect(() => api.contact(subject)).toThrow();
  await expect(api.enrich(approved)).rejects.toThrow();
  expect(await api.search(query)).toEqual([]);
  expect(await control.state()).toMatchObject({ matches: 1, credits: 1 });
  expect(api.usage()[0].id).not.toBe(subject);
});

test("a newly excluded title on the latest search also retires the older profile", async () => {
  const { api, select, exclude, control, w } = await setup();
  await api.enrich(await select());
  await control.armFault({ path: search, status: 200, body: { people: [{ ...profile, title: "Board Advisor" }] } });
  const current = await select({ q_organization_domains_list: ["orbit.example"] });
  exclude(["board advisor"]);
  expect(() => api.contact(subject)).toThrow();
  await expect(api.enrich(current)).rejects.toThrow();
  expect(w.store.collection(product, "match", S.Json).list()).toEqual([]);
  expect(api.usage()[0].id).not.toBe(subject);
  expect(await control.state()).toMatchObject({ matches: 1, credits: 1 });
});

test("discard out-of-filter and underage rows before reserving any credit", async () => {
  const { api, control } = await setup();
  await control.armFault({ path: search, status: 200, body: { people: [
    { ...profile, organization: { name: "Orbit Tools", primary_domain: "other.example" } },
    { ...profile, id: "second", title: "High School Student" },
  ] } });
  expect(await api.search(query)).toEqual([]);
  expect(api.usage()).toEqual([]);
  expect(await control.state()).toMatchObject({ matches: 0, credits: 0 });
});

test.each([
  { company: "Another company", domain: "orbit.example" },
  { company: "Orbit Tools", domain: "unrelated.example" },
])("a fresh search at $company on $domain invalidates cached employment and rejects the prior employer response",
  async ({ company, domain }) => {
    const { api, select, control, advance } = await setup();
    const old = await select();
    await api.enrich(old);
    const organization = { name: company, primary_domain: domain };
    await control.armFault({ path: search, status: 200, body: { people: [{ ...profile, organization }] } });
    const changed = await select({ q_organization_domains_list: [domain] });
    expect(changed.fingerprint).not.toBe(old.fingerprint);
    expect(() => api.contact(subject)).toThrow();
    await expect(api.enrich(old)).rejects.toThrow(/fresh exact/u);
    await expect(api.enrich(changed)).rejects.toThrow(/mismatched/u);
    expect(api.usage().map(item => item.status)).toEqual(["matched", "reserved"]);
    expect(() => api.contact(subject)).toThrow();
    advance(day);
    const again = await select();
    await expect(api.enrich(again)).rejects.toThrow(/Unresolved/u);
    expect(await control.state()).toMatchObject({ matches: 2, credits: 2 });
    const evidence = "Provider confirmed a second charge";
    expect(api.reconcile({ fingerprint: changed.fingerprint, charged: true, reviewer, evidence }))
      .toMatchObject({ status: "charged", evidenceHash: fingerprint(evidence) });
  });

test("bind the domain filter even when a masked search omits its domain", async () => {
  const { api, select, control } = await setup();
  await control.armFault({ path: search, status: 200, body: { people: [
    { ...profile, organization: { name: "Orbit Tools" } },
  ] } });
  const selected = await select({ q_organization_domains_list: ["unrelated.example"] });
  await expect(api.enrich(selected)).rejects.toThrow(/mismatched/u);
  expect(api.usage()).toMatchObject([{ status: "reserved", fingerprint: selected.fingerprint }]);
  expect(() => api.contact(subject)).toThrow();
});

test("hold an in-flight charge through a brief change and block duplicate reservations after cache expiry", async () => {
  const { api, select, exclude, advance, control } = await setup();
  const selected = await select();
  const pending = api.enrich(selected);
  exclude(["Founder"]);
  await expect(pending).rejects.toThrow(/changed/u);
  expect(() => api.contact(subject)).toThrow();
  const settlement = { fingerprint: selected.fingerprint, reviewer, charged: false, evidence: "No credit billed" };
  expect(() => api.reconcile(settlement)).toThrow(/Wait/u);
  advance(day);
  exclude([]);
  const again = await select();
  await expect(api.enrich(again)).rejects.toThrow(/Unresolved/u);
  expect(await control.state()).toMatchObject({ matches: 1 });
  expect(api.reconcile(settlement).status).toBe("released");
  expect(await api.enrich(again)).toMatchObject({ cached: false, person: { verified: true } });
});

test("a hidden suppressed email cannot be reattached through an unseen provider alias", async () => {
  const { w, run, api, select } = await setup();
  run("contact", lead);
  run("stop", { contactId: lead.id, reason: "Stop requested" });
  const choice = await select();
  await expect(api.enrich(choice)).rejects.toThrow(/Suppressed/u);
  expect(await api.search(query)).toEqual([]);
  expect(w.store.collection(product, "match", S.Json).list()).toEqual([]);
  expect(api.usage()).toMatchObject([{ status: "reserved", fingerprint: choice.fingerprint }]);
  expect(api.usage()[0].id).not.toBe(subject);
});

test("forgetting a verified route erases both caches, keeps credit counts and leaves only digests in new audit keys", async () => {
  const { w, run, api, select } = await setup();
  const chosen = await select();
  await api.enrich(chosen);
  run("contact", { ...lead, ...api.contact(subject) });
  run("forget", { id: lead.id });
  expect(await api.search(query)).toEqual([]);
  expect(api.usage()).toMatchObject([{ status: "matched" }]);
  for (const name of ["search", "match", "credit"]) {
    const records = w.store.collection(product, name, S.Json).list();
    expect(JSON.stringify(records)).not.toContain(subject);
    expect(JSON.stringify(records)).not.toContain(profile.email);
  }
  expect(w.store.activity(product).some(row => row.key === subject)).toBe(false);
  expect(w.store.verify().count).toBeGreaterThan(0);
});

test("recover legacy credit references on reopen and expire legacy keys at the one and thirty day boundaries", () => {
  const folder = mkdtempSync(join(tmpdir(), "apollo-legacy-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, "history.sqlite");
  const old = new Workspace(path);
  const key = fingerprint("legacy selection");
  const pending = fingerprint("legacy timeout");
  try {
    old.create({ brief, limits });
    old.run(product, "advance", { milliseconds: 0 });
    const at = old.now();
    const row = { id: subject, name: profile.name, company: "Orbit Tools", title: profile.title, domain: "orbit.example" };
    old.store.transaction(() => {
      old.store.collection(product, "search", S.Json).put(subject, { row: { ...row, verified: false }, at, fingerprint: key }, at, "legacy search");
      old.store.collection(product, "match", S.Json).put(subject, { row: { ...row, verified: true, email: profile.email }, at }, at, "legacy match");
      const credits = old.store.collection(product, "credit", S.Json);
      credits.put(key, { at, id: subject, status: "matched", reviewer }, at, "legacy credit");
      credits.put(pending, { at, id: "second", status: "reserved", reviewer }, at, "legacy timeout");
    });
  } finally { old.close(); }
  const reopened = new Workspace(path);
  try {
    const api = reopened.apollo(product);
    expect(api.contact(subject).company).toBe("Orbit Tools");
    expect(api.usage()).toMatchObject([{ id: subject, status: "matched" }, { status: "reserved", fingerprint: pending }]);
    reopened.run(product, "advance", { milliseconds: day });
    expect(reopened.store.collection(product, "search", S.Json).list()).toEqual([]);
    expect(api.contact(subject).profiles.email).toBe(profile.email);
    reopened.run(product, "advance", { milliseconds: 29 * day });
    expect(() => api.contact(subject)).toThrow(/Expired/u);
    expect(reopened.store.collection(product, "match", S.Json).list()).toEqual([]);
    expect(api.reconcile({ fingerprint: pending, reviewer, charged: true, evidence: "Ledger statement" }).status).toBe("charged");
    expect(JSON.stringify(api.usage())).not.toContain(subject);
    expect(reopened.store.verify().count).toBeGreaterThan(0);
  } finally { reopened.close(); }
});
