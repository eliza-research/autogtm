// spec/engine/index.md, "Story: Prepare a paced campaign from sourced agent work"
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema as S } from "effect";
import { expect, test } from "vitest";
import { session } from "../src/assistant-tools.ts";
import { deliver } from "../src/delivery.ts";
import { Workspace } from "../src/engine.ts";
import { fingerprint as researchKey } from "../src/ledger.ts";
import { planLaunch, type TaskReport } from "../src/strategy.ts";

const brief = {
  id: "field", name: "Field Notes", url: "https://field.example/", description: "Audio walks through independent markets.",
  markets: ["Northeast"], audience: "Venue operators", channels: ["email"], goals: ["Arrange a trial"], evidence: ["record:walk"],
};
const account = {
  id: "studio", sender: "studio@field.example", postalAddress: "100 Example Plaza, NY", dailyCap: 8,
  warmupDay: 1, channel: "email", linkFree: true, suspended: false, risk: 0,
};
const fit = { audience: true, market: true, stage: true, size: true };
const prospect = {
  name: "Jules", company: "West Hall", segment: "Venue", role: "buyer", industry: "Arts", fit,
  sources: ["https://west.example/team"], timeZone: "UTC", basis: "consent", permission: "Requested an outline", minor: false, banned: false,
};
const request = {
  id: "walks", accountId: account.id, taskId: "prepare-email", deliverable: "message-preview", segment: "Venue",
  subject: "A visit to {{company}}", limit: 3,
};
const template = "Hello {{name}} of {{company}}. Could {{product}} fit your {{segment}} program?";
const date = (at: number) => new Date(at).toISOString().slice(0, 10);
const decode = S.decodeUnknownSync(S.Struct({
  preview: S.String, eligible: S.Array(S.Struct({ contactId: S.String, packet: S.Struct({ id: S.String }) })),
  held: S.Array(S.Struct({ contactId: S.String, reason: S.String })),
}));

type Source = TaskReport["sources"][number];

function setup(workspace: Workspace, channels = ["email"], id = brief.id) {
  const { product } = workspace.create({ brief: { ...brief, channels, id } });
  const run = (command: string, value: unknown = {}) => workspace.run(id, command, value);
  const supplied = { id: "s", url: brief.url, observedOn: date(product.created), claim: brief.description };
  const worker = (taskId: string) => workspace.claim(id, { taskId, agent: "codex" });
  function answer(task: ReturnType<typeof worker>, source: Source = supplied, content = template) {
    return {
      taskId: task.taskId, token: task.token, report: {
        status: "ready", deliverables: task.deliverables.map(name => ({ name, content, sourceIds: [source.id] })),
        sources: [source], gaps: [], nextStep: "Review the message.",
      },
    };
  }
  function complete(source: Source = supplied, content = template) {
    for (const task of planLaunch(product.brief)) {
      if (task.id === "review") break;
      const result = run("report", answer(worker(task.id), source, content));
      expect(result).toMatchObject({ report: { status: "ready" } });
    }
  }
  const contact = (key: string, overrides: object = {}) => run("contact", {
    ...prospect, id: key, profiles: { email: key + "@west.example" }, ...overrides,
  });
  return { run, worker, supplied, answer, complete, contact, product };
}

// spec/engine/index.md, "Story: Coordinate parallel agents"
// spec/engine/index.md, "Story: Research markets and search visibility"
test("requires an independent record before live worker findings can feed another agent", { timeout: 90_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "autogtm-evidence-"));
  const workspace = new Workspace(join(dir, "live.sqlite"), false);
  try {
    const { run, worker, answer, supplied } = setup(workspace);
    const unsupported = { ...supplied, url: "https://venue.example/people", claim: "The venue has a curator." };
    const task = worker("evidence");
    expect(task.prompt).toContain(JSON.stringify({ url: supplied.url, observedOn: supplied.observedOn, claim: supplied.claim, origin: "supplied" }));
    const attempt = answer(task, unsupported);
    expect(() => run("report", { ...attempt, report: { ...attempt.report, provenance: "observed" } })).toThrow();
    expect(run("report", attempt)).toMatchObject({
      report: { status: "blocked" }, provenance: [{ origin: "unverified", supported: false }],
    });
    expect(() => worker("market")).toThrow("No eligible task");
    const input = { url: unsupported.url, html: "<p>" + unsupported.claim + "</p>" };
    const [document] = await workspace.research(brief.id, input);
    expect(document).toMatchObject({ usable: true, origin: "document", facts: [unsupported.claim] });
    const source = { ...unsupported, observedOn: date(document.at) };
    const imported = worker("evidence");
    expect(imported.prompt).not.toContain(source.claim);
    expect(run("report", answer(imported, source))).toMatchObject({
      report: { status: "blocked" }, provenance: [{ origin: "unverified", supported: false }],
    });
    const entry = { url: source.url, observedOn: source.observedOn, claim: source.claim, reviewer: "Ari", note: "Read the public staff directory" };
    expect(() => run("attest", { ...entry, url: "record:unknown" })).toThrow("Invalid evidence URL");
    expect(() => run("attest", { ...entry, observedOn: "2999-01-01" })).toThrow("future");
    expect(() => run("attest", { ...entry, reviewer: "" })).toThrow();
    run("attest", entry);
    expect(() => worker("market")).toThrow("No eligible task");
    const retry = worker("evidence");
    expect(retry.prompt).toContain("Cite the exact URL");
    expect(retry.prompt).toContain(source.claim);
    expect(retry.prompt).toContain('"origin":"attested"');
    expect(retry.prompt).not.toContain('"origin":"observed"');
    expect(retry.prompt).not.toContain(entry.note);
    expect(run("report", answer(retry, { ...source, claim: source.claim + " They approved a pilot." })))
      .toMatchObject({ report: { status: "blocked" } });
    expect(run("report", answer(worker("evidence"), source, "More at https://bogus.example/offer")))
      .toMatchObject({ report: { status: "blocked", gaps: [expect.stringContaining("unsupported links")] } });
    expect(run("report", answer(worker("evidence"), source, "Public staff list at " + source.url))).toMatchObject({
      report: { status: "ready" }, provenance: [{ origin: "attested", reviewer: "Ari", supported: true }],
    });
    expect(worker("market").prompt).toContain(source.url);
    const other = setup(workspace, ["email"], "other");
    expect(other.run("report", other.answer(other.worker("evidence"), source))).toMatchObject({ report: { status: "blocked" } });
    const [failed] = await workspace.research(brief.id, { intent: "public-read", urls: [source.url] });
    expect(failed).toMatchObject({ origin: "page", usable: false, error: "Reserved host." });
    const [replacement] = await workspace.research(brief.id, input);
    expect(replacement.usable).toBe(true);
    expect(run("status")).toMatchObject({ actions: [] });
    const tables = workspace.tables(brief.id);
    expect(tables.research.get(researchKey(source.url))).toEqual(failed);
    expect(tables.research.get(researchKey(["document", source.url]))).toEqual(replacement);
    const blocked = { id: "evidence", status: "blocked", provenance: [{ ...source, origin: "failed", supported: false }] };
    expect(run("plan")).toContainEqual(expect.objectContaining(blocked));
    workspace.store.transaction(() => tables.research.put(researchKey(source.url), replacement, replacement.at, "Legacy document"));
    expect(run("plan")).toContainEqual(expect.objectContaining(blocked));
    expect(worker("evidence").prompt).not.toContain(source.claim);
  } finally {
    workspace.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// spec/engine/index.md, "Story: Research markets and search visibility"
test("keeps exact observation dates and invalidates reports, open leases and previews on changed evidence", { timeout: 40_000 }, async () => {
  const workspace = new Workspace(":memory:");
  try {
    const { run, contact, supplied, worker, answer, product } = setup(workspace);
    const url = "https://museum.example/team";
    const [page] = await workspace.research(brief.id, { url, html: "<title>Market</title><p>The museum offers an audio walk.</p>" });
    expect(page.usable).toBe(true);
    const source = { id: "page", url, observedOn: date(page.at), claim: page.facts[0] };
    expect(run("report", answer(worker("evidence"), { ...source, observedOn: "2020-02-02" })))
      .toMatchObject({ report: { status: "blocked" } });
    expect(run("report", answer(worker("evidence"), { ...source, claim: "A partner has committed." })))
      .toMatchObject({ report: { status: "blocked" } });
    expect(run("report", answer(worker("evidence"), source)))
      .toMatchObject({ report: { status: "ready" }, provenance: [{ origin: "observed", capture: "document" }] });
    for (const task of planLaunch(product.brief).slice(1, -1)) run("report", answer(worker(task.id)));
    const final = worker("review");
    run("account", account);
    contact("anna");
    const { preview } = decode(run("campaign-preview", request));
    await workspace.research(brief.id, { url, html: "<title>Access denied</title>" });
    run("attest", { url, observedOn: source.observedOn, claim: source.claim, reviewer: "Owner", note: "Previously observed" });
    expect(run("plan")).toContainEqual(expect.objectContaining({
      id: "evidence", status: "blocked", provenance: [expect.objectContaining({ origin: "failed", supported: false })],
    }));
    expect(() => run("campaign-draft", { ...request, preview })).toThrow("current sourced report");
    expect(run("report", answer(final))).toMatchObject({ report: { status: "blocked" } });
    run("report", answer(worker("evidence"), supplied));
    expect(run("plan")).toContainEqual(expect.objectContaining({ id: "market", status: "blocked" }));
    expect(run("status")).toMatchObject({ actions: [] });
  } finally { workspace.close(); }
});

// spec/engine/index.md, "Story: Qualify companies and manage introductions"
// spec/engine/index.md, "Story: Review one exact action before release"
test("previews matching profiles in fit order and atomically creates only the reviewed drafts", () => {
  const workspace = new Workspace(":memory:");
  try {
    const { run, complete, contact } = setup(workspace);
    complete();
    run("account", account);
    contact("amy", { fit: { ...fit, size: false } });
    contact("bob", { name: "Bob" });
    contact("unauthorized", { basis: "research" });
    contact("stopped");
    run("stop", { contactId: "stopped", reason: "No contact" });
    contact("badfit", { fit: { ...fit, market: false } });
    contact("private", { profiles: { linkedin: "https://linkedin.com/in/example" } });
    contact("ignoredsegment", { segment: "Wholesale" });
    contact("ignoredrole", { role: "partner" });
    contact("ignoredindustry", { industry: "Retail" });
    contact("ignoredcompany", { company: "East Hall" });
    contact("ignoredscore", { fit: { ...fit, stage: false, size: false } });
    const input = { ...request, company: "West Hall", role: "buyer", industry: "Arts", minScore: 50 };
    const before = workspace.store.verify();
    const result = run("campaign-preview", input);
    expect(workspace.store.verify()).toEqual(before);
    expect(result).toMatchObject({
      pacing: { requested: 3, productCap: 10, accountCap: 5, accountUsed: 0, productUsed: 0 },
      provenance: [{ origin: "supplied", supported: true, claim: brief.description }],
      eligible: [
        { contactId: "bob", target: "bob@west.example", packet: {
          subject: "A visit to West Hall",
          body: "Hello Bob of West Hall. Could Field Notes fit your Venue program?\n\nstudio@field.example · 100 Example Plaza, NY\nReply STOP to opt out.",
        } },
        { contactId: "amy", target: "amy@west.example" },
      ], drafts: [],
    });
    const { preview, held, eligible } = decode(result);
    expect(held).toHaveLength(4);
    expect(held).toEqual(expect.arrayContaining([
      { contactId: "unauthorized", reason: "Missing contact authorization" },
      { contactId: "stopped", reason: "Suppressed recipient" },
      { contactId: "badfit", reason: "Audience or market fit is missing" },
      { contactId: "private", reason: "No matching contact route" },
    ]));
    expect(() => run("campaign-draft", input)).toThrow("preview hash");
    expect(() => run("campaign-draft", { ...input, preview, dueAt: 1 })).toThrow();
    expect(() => run("campaign-draft", { ...input, preview, subject: "An unrelated subject" })).toThrow("changed");
    expect(() => run("campaign-preview", { ...input, subject: "Hi {{nickname}}" })).toThrow("Templates");
    expect(() => run("campaign-preview", { ...input, deliverable: "delivery-checks" })).toThrow("direct outreach");
    expect(workspace.store.verify()).toEqual(before);
    const batch = run("campaign-draft", { ...input, preview });
    expect(batch).toMatchObject({ drafts: eligible.map(row => ({
      packet: { id: row.packet.id, kind: "message", contactId: row.contactId, campaign: input.id },
      state: { phase: "Draft", attempts: 0 },
    })) });
    for (const row of eligible) {
      const stored = run("action", { id: row.packet.id });
      expect(stored).not.toHaveProperty("reviewedBy");
      expect(stored).not.toHaveProperty(["packet", "dueAt"]);
      expect(stored).not.toHaveProperty(["packet", "provider"]);
      expect(workspace.tables(brief.id).actions.get(row.packet.id).packet.source).toContain(brief.url);
    }
    expect(() => run("campaign-draft", { ...input, preview })).toThrow("changed");
    expect(run("campaign-preview", { ...input, id: "later" })).toMatchObject({
      eligible: [], pacing: { accountUsed: 2, productUsed: 2 },
    });
    expect(workspace.tables(brief.id).actions.list()).toHaveLength(2);
  } finally { workspace.close(); }
});

// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
test("requires a fresh preview after a changed membership, suppression, cap or account and enforces a workspace freeze", () => {
  const workspace = new Workspace(":memory:");
  try {
    const { run, contact, complete, product } = setup(workspace);
    complete();
    run("account", account);
    contact("anna");
    const preview = () => decode(run("campaign-preview", request)).preview;
    const before = preview();
    contact("bea");
    expect(() => run("campaign-draft", { ...request, preview: before })).toThrow("changed");
    const joined = preview();
    run("stop", { contactId: "bea", reason: "No outreach" });
    expect(() => run("campaign-draft", { ...request, preview: joined })).toThrow("changed");
    const approvedBasis = preview();
    run("account", { ...account, postalAddress: "101 Example Plaza" });
    expect(() => run("campaign-draft", { ...request, preview: approvedBasis })).toThrow("changed");
    const current = preview();
    run("limits", { ...product.limits, sends: 0 });
    expect(() => run("campaign-draft", { ...request, preview: current })).toThrow("changed");
    expect(run("campaign-preview", request)).toMatchObject({ eligible: [], pacing: { productCap: 0 } });
    run("limits", product.limits);
    const other = setup(workspace, ["email"], "other");
    other.run("lockdown", { reason: "Stop operations", reviewer: "Lia" });
    expect(() => other.worker("evidence")).toThrow("No eligible task");
    expect(() => run("campaign-draft", { ...request, preview: current })).toThrow("Paused");
    expect(run("campaign-preview", request)).toMatchObject({ eligible: [] });
    other.run("unlock", { reason: "Reviewed account", reviewer: "Lia" });
    run("challenge", { id: account.id, evidence: "Manual login required" });
    expect(run("campaign-preview", request)).toMatchObject({ eligible: [] });
    expect(workspace.tables(brief.id).actions.list()).toHaveLength(0);
  } finally { workspace.close(); }
});

test("shares daily room with existing drafts and approvals, honoring warm-up and a smaller requested limit", () => {
  const workspace = new Workspace(":memory:");
  try {
    const { run, complete, contact, product } = setup(workspace);
    complete();
    run("account", account);
    for (const id of ["a","b","c","d","e","f","g"]) contact(id);
    const limited = { ...request, limit: 2 };
    const first = decode(run("campaign-preview", limited));
    expect(first.eligible.map(row => row.contactId)).toEqual(["a", "b"]);
    run("campaign-draft", { ...limited, preview: first.preview });
    const action = workspace.tables(brief.id).actions.get(first.eligible[0].packet.id);
    run("approve", { id: action.packet.id, fingerprint: action.fingerprint, reviewer: "Independent review" });
    const next = { ...request, id: "next", limit: 9 };
    const second = decode(run("campaign-preview", next));
    expect(second.eligible.map(row => row.contactId)).toEqual(["c", "d", "e"]);
    run("limits", { ...product.limits, sends: 3 });
    const third = decode(run("campaign-preview", next));
    expect(third.eligible.map(row => row.contactId)).toEqual(["c"]);
    run("campaign-draft", { ...next, preview: third.preview });
    expect(run("campaign-preview", next)).toMatchObject({ eligible: [], pacing: { productUsed: 3, accountUsed: 3 } });
  } finally { workspace.close(); }
});

test("keeps messaging permission, introduction and research-only channel rules at preview time", () => {
  const workspace = new Workspace(":memory:");
  try {
    const { run, complete, contact } = setup(workspace, ["sms", "vc", "linkedin", "craigslist"]);
    complete();
    for (const channel of ["sms", "vc", "linkedin", "craigslist"]) {
      run("account", { ...account, id: channel, channel, sender: channel === "sms" ? "+12025550101" : channel + "@field.example" });
    }
    contact("permission", { profiles: { sms: "+12025550102" } });
    contact("cold", { profiles: { sms: "+12025550103" }, basis: "business" });
    contact("intro", { role: "investor", introduction: "Introduced by fund", basis: "intro" });
    contact("nointro", { role: "investor" });
    const sms = { id: "texts", segment: "Venue", limit: 4, accountId: "sms", taskId: "prepare-sms", deliverable: "segment-preview" };
    expect(decode(run("campaign-preview", sms)).eligible.map(row => row.contactId)).toEqual(["permission"]);
    const vc = { ...request, role: "investor", accountId: "vc", taskId: "prepare-vc", deliverable: "intro-and-meeting-plan" };
    expect(decode(run("campaign-preview", vc)).eligible.map(row => row.contactId)).toEqual(["intro"]);
    for (const channel of ["linkedin", "craigslist"]) {
      expect(() => run("campaign-preview", { ...request, accountId: channel, taskId: "prepare-" + channel })).toThrow("direct outreach");
    }
    expect(workspace.tables(brief.id).actions.list()).toHaveLength(0);
  } finally { workspace.close(); }
});

// spec/engine/index.md, "Story: Rehearse channel actions in the browser"
// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
test("a separately approved draft reaches the rehearsal inbox and a human reply holds the next campaign", { timeout: 90_000 }, async () => {
  const workspace = new Workspace(":memory:");
  try {
    const { run, complete, contact } = setup(workspace);
    complete();
    run("account", account);
    contact("ana");
    const { preview, eligible } = decode(run("campaign-preview", request));
    run("campaign-draft", { ...request, preview });
    const { id } = eligible[0].packet;
    const { fingerprint } = workspace.tables(brief.id).actions.get(id);
    run("approve", { id, fingerprint, reviewer: "Rehearsal owner" });
    const rehearsal = await deliver(workspace, brief.id, { id, fingerprint, intent: "rehearse" });
    expect(rehearsal.action.state).toEqual({ phase: "Confirmed", attempts: 1 });
    expect(run("reply", {
      id: "demo-response", actionId: id, from: "ana@west.example", body: "Yes, can we schedule a call?",
    })).toMatchObject({ human: true });
    run("advance", { milliseconds: 86_400_000 });
    expect(run("campaign-preview", { ...request, id: "autumn" })).toMatchObject({
      eligible: [], held: [{ contactId: "ana", reason: "Review the existing conversation" }],
      pacing: { accountUsed: 0, productUsed: 0 },
    });
    expect(workspace.tables(brief.id).actions.list()).toHaveLength(1);
  } finally { workspace.close(); }
});

// spec/engine/index.md, "Story: Review one exact action before release"
test("live mail preparation requires a recent configuration and an allowlisted recipient, without any delivery", () => {
  const dir = mkdtempSync(join(tmpdir(), "autogtm-mail-preview-"));
  const workspace = new Workspace(join(dir, "live.sqlite"), false);
  try {
    const { run, complete, contact } = setup(workspace);
    complete();
    contact("ana");
    contact("bea");
    run("account", account);
    expect(run("campaign-preview", request)).toMatchObject({ eligible: [] });
    const settings = { enabled: true, configured: true, allowlist: ["ana@west.example"] };
    run("account", { ...account, mail: { ...settings, verifiedAt: workspace.now() } });
    expect(run("campaign-preview", request)).toMatchObject({ eligible: [] });
    for (const id of ["ana", "bea"]) {
      const review = {id, source:prospect.sources[0], basis:prospect.basis, permission:prospect.permission, adultConfirmed:true};
      const {preview} = S.decodeUnknownSync(S.Struct({preview:S.String}))(run("contact-review",review));
      run("contact-review",{...review, preview, reviewer:"Operator"});
    }
    run("account", { ...account, mail: { ...settings, verifiedAt: workspace.now() - 172_800_000 } });
    expect(run("campaign-preview", request)).toMatchObject({ eligible: [] });
    run("account", { ...account, mail: { ...settings, verifiedAt: workspace.now() } });
    const result = decode(run("campaign-preview", request));
    expect(result.eligible.map(row => row.contactId)).toEqual(["ana"]);
    expect(result.held.map(row => row.contactId)).toEqual(["bea"]);
    expect(workspace.tables(brief.id).actions.list()).toHaveLength(0);
  } finally {
    workspace.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("honors the contact's local cold outreach window and refuses private references or unsupported links", () => {
  const workspace = new Workspace(":memory:");
  try {
    const { run, complete, contact } = setup(workspace);
    complete();
    const midnight = (Math.floor(workspace.now() / 86_400_000) + 1) * 86_400_000;
    run("advance", { milliseconds: midnight - workspace.now() });
    run("account", account);
    contact("ana", { basis: "business", permission: "Reviewed business basis" });
    expect(run("campaign-preview", request)).toMatchObject({ eligible: [] });
    run("advance", { milliseconds: 9 * 3_600_000 });
    expect(decode(run("campaign-preview", request)).eligible.map(row => row.contactId)).toEqual(["ana"]);
    for (const subject of ["See record:walk", "See https://unobserved.example/", "Details at " + brief.url]) {
      expect(run("campaign-preview", { ...request, subject })).toMatchObject({ eligible: [] });
    }
    run("advance", { milliseconds: 9 * 3_600_000 });
    expect(run("campaign-preview", request)).toMatchObject({ eligible: [] });
  } finally { workspace.close(); }
});

// spec/engine/index.md, "Story: Prepare a paced campaign from sourced agent work"
// spec/engine/index.md, "Story: Review one exact action before release"
test("a changed attestation blocks both approval and release of an already approved campaign draft", { timeout: 90_000 }, async () => {
  const workspace = new Workspace(":memory:");
  try {
    const { run, complete, contact, supplied } = setup(workspace);
    const record = { url: "record:walk", observedOn: supplied.observedOn, claim: "A market walk is available for a trial." };
    run("attest", { ...record, reviewer: "Venue owner", note: "Reviewed the spring pilot agreement." });
    complete({ ...record, id: "walk" });
    run("account", account);
    contact("ana");
    contact("bea");
    const { preview, eligible } = decode(run("campaign-preview", request));
    run("campaign-draft", { ...request, preview });
    const [first, second] = eligible.map(({ packet }) => ({
      id: packet.id, fingerprint: workspace.tables(brief.id).actions.get(packet.id).fingerprint,
    }));
    run("approve", { ...first, reviewer: "Campaign owner" });
    run("attest", { ...record, reviewer: "Venue owner", note: "The trial has moved to a different location." });
    const before = workspace.store.verify();
    expect(() => run("approve", { ...second, reviewer: "Campaign owner" })).toThrow("Campaign evidence changed");
    await expect(deliver(workspace, brief.id, { ...first, intent: "rehearse" })).rejects.toThrow("Campaign evidence changed");
    expect(workspace.store.verify()).toEqual(before);
    expect(run("action", { id: first.id })).toMatchObject({ state: { phase: "Approved", attempts: 0 } });
    expect(run("action", { id: second.id })).toMatchObject({ state: { phase: "Draft", attempts: 0 } });
    for (const { id } of [first, second]) {
      expect(run("reconcile", { id, outcome: "cancelled", reviewer: "Campaign owner", evidence: "Copy superseded before delivery" }))
        .toMatchObject({ state: { phase: "Cancelled", attempts: 0 } });
    }
  } finally { workspace.close(); }
});

// spec/engine/index.md, "Story: Coordinate parallel agents"
// spec/engine/index.md, "Story: Prepare a paced campaign from sourced agent work"
test("a connected assistant can only draft an unexpired locally selected audience and sees no contacts", () => {
  const w = new Workspace(":memory:");
  try {
    const {run,complete,contact} = setup(w);
    run("advance",{milliseconds:0});
    complete();
    run("account",account);
    contact("ana");
    const { preview } = decode(run("campaign-preview",request));
    const data = { preview, reviewer:"Owner", input:request };
    const client = session(w,brief.id);
    client({jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"Tool test",version:"1"}}});
    client({jsonrpc:"2.0",method:"notifications/initialized"});
    const call = (name:string,args:unknown = {}) => client({jsonrpc:"2.0",id:5,method:"tools/call",params:{name,arguments:args}});
    const select = () => S.decodeUnknownSync(S.Struct({offerId:S.String}))(run("assistant-offer",data));
    expect(() => run("assistant-offer",{...data,preview:"tampered"})).toThrow();
    const old = select();
    expect(JSON.stringify(call("gtm_campaigns"))).toContain(old.offerId);
    run("assistant-withdraw",old);
    expect(call("gtm_prepare_drafts",old)).toMatchObject({result:{isError:true}});
    const selection = select();
    expect(call("gtm_prepare_drafts",{...selection,recipient:"fake"})).toMatchObject({error:{code:-32602}});
    const prepared = call("gtm_prepare_drafts",selection);
    expect(JSON.stringify(prepared)).toContain("prepared");
    expect(JSON.stringify(prepared)).not.toContain("ana@west.example");
    expect(call("gtm_prepare_drafts",selection)).toEqual(prepared);
    expect(w.tables(brief.id).actions.list().map(row => row.state)).toEqual([{phase:"Draft",attempts:0}]);
    run("advance",{milliseconds:3_600_001});
    expect(call("gtm_prepare_drafts",selection)).toMatchObject({result:{isError:true}});
    expect(run("assistant-offers")).toEqual([]);
  } finally { w.close(); }
});

// spec/engine/index.md, "Story: Research markets and search visibility"
test("refreshing an unchanged publication preserves dated citations but losing the fact blocks release", async () => {
  const w = new Workspace(":memory:");
  try {
    const { run,complete,contact } = setup(w);
    const doc = {url:"https://venue.example/visit",html:"<title>Visitor program</title><p>Walks available</p>"};
    const [page] = await w.research(brief.id,doc);
    const source = {id:"walks",url:doc.url,observedOn:date(page.at),claim:page.facts[0]};
    complete(source);
    run("account",account);
    contact("ana");
    const first = decode(run("campaign-preview",request));
    run("campaign-draft",{...request,preview:first.preview});
    const id = first.eligible[0].packet.id;
    const { fingerprint } = w.tables(brief.id).actions.get(id);
    run("advance",{milliseconds:86_400_000});
    await w.research(brief.id,doc);
    expect(run("research-history",{url:doc.url})).toHaveLength(2);
    expect(run("approve",{id,fingerprint,reviewer:"Ari"})).toMatchObject({state:{phase:"Approved"}});
    await w.research(brief.id,{...doc,html:"<title>Closed</title>"});
    await expect(deliver(w,brief.id,{id,fingerprint,intent:"rehearse"})).rejects.toThrow("Campaign evidence changed");
  } finally { w.close(); }
});
