// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { Schema as S } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { reserve } from "../src/dispatch.ts";
import { Workspace } from "../src/engine.ts";
import { startThreadsEmulator } from "../src/threads-emulator.ts";
import { publishThreads, readThreads, threadsExample, threadsPublication } from "../src/threads.ts";

const { accountId, channel, text } = threadsExample;
const counts = { views: 83, likes: 7, comments: 0, shares: 2 };
const unavailable = { views: null, likes: null, comments: null, shares: null };
const review = (copy: string = text) => ({ text: copy, submittedAt: Date.now() });
const lookup = (receipt?: string) => ({ channel, accountId, receipt });
const headers = { authorization: "Bearer rehearsal-threads" };
const healthSchema = S.Struct({ service: S.Literal("threads") });

async function emulator(scenario = "success", seed?: unknown) {
  const service = await startThreadsEmulator(0, 100000, seed, scenario);
  onTestFinished(service.close);
  return service;
}

it("publishes one exact 500-character text, verifies its receipt and refuses a second publish of that container", async () => {
  const service = await emulator();
  const front = "Saturday + Sunday = open studio & café.\n";
  const body = front + "🎨".repeat(500 - Array.from(front).length);
  const input = { ...threadsExample, text: body };
  const audit = review(body);
  expect(readThreads(input, "local")).toEqual(input);
  expect((await publishThreads({ ...input, text: body + "a" }, service)).state).toBe("rejected");
  const outcome = await publishThreads(input, service);
  expect(outcome).toMatchObject({ state: "confirmed", receipt: "100002" });
  expect(service.history()).toMatchObject([{
    id: "100001", mediaId: "100002", status: "PUBLISHED", statusReads: 1, lookups: 1, insightReads: 0,
    textDigest: createHash("sha256").update(body).digest("hex"),
  }]);
  const request = lookup(outcome.receipt);
  expect(await threadsPublication(request, service, audit)).toEqual({ receipt: "100002", result: counts });
  for (const invalid of [
    review("A different post."), { ...audit, submittedAt: audit.submittedAt - 2 * 86400000 },
    { ...audit, submittedAt: audit.submittedAt + 600000 }, { ...audit, submittedAt: 0 }, { ...audit, bypass: true },
  ]) await expect(threadsPublication(request, service, invalid)).rejects.toThrow();
  for (const receipt of ["100001", "000100002", "container:100001", "container:100001:media:100001",
    "container:../me:media:100002", "container:100001:media:100002?extra", "100002/insights", accountId]) {
    await expect(threadsPublication(lookup(receipt), service, audit)).rejects.toThrow();
  }
  await expect(threadsPublication({ ...request, accountId: "909" }, service, audit)).rejects.toMatchObject({ state: "takeover" });
  await expect(threadsPublication({ ...request, origin: service.origin }, service, audit)).rejects.toThrow();
  const duplicate = await fetch(service.origin + "/v1.0/" + accountId + "/threads_publish", {
    method: "POST", headers, redirect: "error", body: new URLSearchParams({ creation_id: "100001" }),
  });
  await duplicate.body?.cancel();
  expect(duplicate.status).toBe(400);
  expect(service.history()).toMatchObject([{ mediaId: "100002", insightReads: 1 }]);
  expect(service.snapshot().sequence).toBe(100002);
});

it("keeps credentials, unapproved fields, tags, mentions and alternate origins out of the rehearsal", async () => {
  const service = await emulator();
  expect(() => readThreads(threadsExample)).toThrow("rehearsal only");
  expect(Object.isFrozen(threadsExample)).toBe(true);
  for (const patch of [
    { channel: "instagram" }, { accountId: "../me" }, { accountId: 105 }, { accountId: "00" }, { accountId: "1".repeat(31) },
    { text: "" }, { text: " leading" }, { text: "trailing " }, { text: "x".repeat(501) }, { text: "abc\u0000def" },
    { text: "\ud800" }, { text: "\u200d" }, { text: "@person" }, { text: "＠studio" }, { text: "＃event" }, { text: "#art" },
    { text: "Join us!\nJOIN US!" }, { text: "https://one.example https://two.example" }, { text: [text] },
    { reply_to_id: "1000" }, { topic_tag: "work" }, { media_type: "VIDEO" }, { imageUrl: "https://media.example" },
    { token: "private-value" }, { origin: service.origin }, { scenario: "success" }, { approved: true },
  ]) {
    const outcome = await publishThreads({ ...threadsExample, ...patch }, service);
    expect(outcome.state).toBe("rejected");
    expect(JSON.stringify(outcome)).not.toContain("private-value");
  }
  expect(() => readThreads({ ...threadsExample, token: "private-value" }, service.origin)).toThrow(/^Expected one Threads/);
  for (const origin of ["", "local", service.origin + "/", service.origin + "/v1.0", service.origin + "?key=private-value",
    "https://example.invalid", "http://localhost:8000", "http://127.1:8000", "http://[::1]:8000", "http://127.0.0.1:80",
    "http://user@127.0.0.1:8000", "http://127.0.0.1:8000#frag"]) {
    expect((await publishThreads(threadsExample, { origin })).state).toBe("rejected");
    await expect(threadsPublication(lookup("100002"), { origin }, review())).rejects.toThrow();
  }
  expect((await publishThreads({ ...threadsExample, accountId: "999" }, service)).state).toBe("takeover");
  expect(service.history()).toEqual([]);
});

it("serves health over loopback and refuses browser origins, missing authorization and duplicate form fields", async () => {
  const service = await emulator();
  const health = service.origin + "/health";
  const check = await fetch(health, { redirect: "error" });
  expect(check.status).toBe(200);
  const healthBody: unknown = await check.json();
  expect(S.decodeUnknownSync(healthSchema, { onExcessProperty: "error" })(healthBody)).toEqual({ service: "threads" });
  const browser = await fetch(health, { redirect: "error", headers: { origin: "https://example.invalid" } });
  expect(browser.status).toBe(400);
  await browser.body?.cancel();
  const anonymous = await fetch(service.origin + "/v1.0/me?fields=id", { redirect: "error" });
  expect(anonymous.status).toBe(401);
  await anonymous.body?.cancel();
  const url = service.origin + "/v1.0/" + accountId + "/threads";
  for (const fields of ["media_type=TEXT&text=a&text=b", "media_type=TEXT&text=a&topic_tag=b", "media_type=IMAGE&text=a"]) {
    const response = await fetch(url, { method: "POST", redirect: "error", headers, body: new URLSearchParams(fields) });
    expect(response.status).toBe(400);
    await response.body?.cancel();
  }
  expect(service.history()).toEqual([]);
  for (const port of [1023, 65536]) await expect(startThreadsEmulator(port)).rejects.toThrow("port");
  await expect(startThreadsEmulator(0, 0, undefined, "invalid")).rejects.toThrow("scenario");
});

it.each([
  ["pending", "takeover", "IN_PROGRESS"], ["ready-later", "takeover", "FINISHED"],
  ["rejected", "rejected", "ERROR"], ["expired", "rejected", "EXPIRED"], ["published", "takeover", "PUBLISHED"],
  ["conflict", "uncertain", "FINISHED"], ["unknown", "uncertain", "UNKNOWN"],
])("blocks a %s container and makes only a read on follow-up", async (mode, state, status) => {
  const service = await emulator(mode);
  const audit = review();
  const outcome = await publishThreads(threadsExample, service);
  expect(outcome).toMatchObject({ state, receipt: "container:100001" });
  expect(service.history()).toMatchObject([{ statusReads: 1, lookups: 0 }]);
  await expect(threadsPublication(lookup(outcome.receipt), service, audit)).rejects.toThrow();
  expect(service.history()).toMatchObject([{ status, statusReads: 2, lookups: 0, insightReads: 0 }]);
  expect(service.history()[0]).not.toHaveProperty("mediaId");
  expect(service.snapshot().sequence).toBe(100001);
});

it("holds a ready container if the authenticated account changes before publication", async () => {
  const service = await emulator("switched");
  const outcome = await publishThreads(threadsExample, service);
  expect(outcome).toMatchObject({ state: "takeover", receipt: "container:100001" });
  await expect(threadsPublication(lookup(outcome.receipt), service, review())).rejects.toMatchObject({ state: "takeover" });
  expect(service.history()).toMatchObject([{ status: "FINISHED", statusReads: 1, lookups: 0 }]);
  expect(service.snapshot().sequence).toBe(100001);
});

it.each(["lost", "ambiguous", "same-id"])("never guesses a media ID after a %s acknowledgement", async mode => {
  const service = await emulator(mode);
  const audit = review();
  const outcome = await publishThreads(threadsExample, service);
  expect(outcome).toMatchObject({ state: "uncertain", receipt: "container:100001" });
  await expect(threadsPublication(lookup(outcome.receipt), service, audit)).rejects.toThrow();
  expect(service.history()).toMatchObject([{ status: "PUBLISHED", mediaId: "100002", statusReads: 2, lookups: 0 }]);
  expect(service.snapshot().sequence).toBe(100002);
});

it.each(["wrong-account", "wrong-text", "wrong-media", "wrong-type", "stale", "future"])(
  "refuses %s evidence at publication and reconciliation before fetching insights", async mode => {
    const service = await emulator(mode);
    const audit = review();
    const outcome = await publishThreads(threadsExample, service);
    expect(outcome).toMatchObject({ state: "uncertain", receipt: "container:100001:media:100002" });
    await expect(threadsPublication(lookup(outcome.receipt), service, audit)).rejects.toThrow();
    expect(service.history()).toMatchObject([{ id: "100001", mediaId: "100002", lookups: 2, insightReads: 0 }]);
  },
);

it.each([
  { mode: "partial-insights", result: { ...counts, shares: null } },
  { mode: "missing-insights", result: unavailable },
  { mode: "duplicate-insights", result: unavailable },
])("preserves the verified post and only observed counts with $mode", async ({ mode, result }) => {
  const service = await emulator(mode);
  const audit = review();
  const outcome = await publishThreads(threadsExample, service);
  expect(outcome.state).toBe("confirmed");
  expect(await threadsPublication(lookup(outcome.receipt), service, audit)).toEqual({ receipt: "100002", result });
  expect(service.history()).toMatchObject([{ lookups: 2, insightReads: 1 }]);
});

it("recovers delayed evidence after restart without persisting text, changing the review or repeating writes", async () => {
  const first = await startThreadsEmulator(0, 420000, undefined, "delayed");
  const audit = review();
  const saved = await (async () => {
    try {
      const outcome = await publishThreads(threadsExample, first);
      expect(outcome).toMatchObject({ state: "uncertain", receipt: "container:420001:media:420002" });
      return { snapshot: first.snapshot(), request: lookup(outcome.receipt) };
    } finally { await first.close(); }
  })();
  const encoded = JSON.stringify(saved.snapshot);
  for (const value of [text, "127.0.0.1", "Bearer", "rehearsal-threads", "authorization"]) expect(encoded).not.toContain(value);
  const seed: unknown = JSON.parse(encoded);
  const service = await emulator("success", seed);
  expect(service.snapshot()).toEqual(saved.snapshot);
  await expect(threadsPublication(saved.request, service, review("Changed copy"))).rejects.toThrow();
  expect(await threadsPublication(saved.request, service, audit)).toEqual({ receipt: "420002", result: counts });
  expect(service.history()).toMatchObject([{ id: "420001", mediaId: "420002", lookups: 3, statusReads: 3, insightReads: 1 }]);
  expect(service.snapshot().sequence).toBe(420002);
  const job = saved.snapshot.jobs[0];
  for (const patch of [
    { version: 2 }, { sequence: 420001 }, { jobs: [job, job] }, { mode: "unknown-mode" }, { origin: service.origin },
    ...[{ mediaId: job.id }, { text }, { textDigest: "invalid" }, { timestamp: "2026-02-31T00:00:00.000Z" },
      { status: "IN_PROGRESS" }, { statusReads: 0 }].map(change => ({ jobs: [{ ...job, ...change }] })),
  ]) await expect(startThreadsEmulator(0, 1, { ...saved.snapshot, ...patch })).rejects.toThrow("Invalid Threads rehearsal");
});

it("stops at a redirected, misdirected, oversized or contradictory create response and redacts the failure", async () => {
  const calls: string[] = [];
  let mode = "";
  const server = createServer((req, res) => {
    req.resume();
    calls.push((req.method ?? "") + " " + (req.url ?? ""));
    if (req.headers.authorization !== headers.authorization) {
      res.writeHead(401);
      res.end();
      return;
    }
    res.setHeader("content-type", "application/json");
    if (req.url === "/v1.0/me?fields=id") return res.end(JSON.stringify({ id: accountId }));
    if (mode === "redirect") res.writeHead(307, { location: "/private-value" });
    if (mode === "misdirected") res.writeHead(421);
    if (mode === "oversize") res.write(" ".repeat(262144));
    res.end(JSON.stringify(mode === "conflict" ? { id: "12", error: { message: "private-value" } } : { id: "12" }));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  onTestFinished(() => new Promise<void>(resolve => {
    server.close(() => resolve());
    server.closeAllConnections();
  }));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test address");
  const local = { origin: "http://127.0.0.1:" + address.port };
  for (mode of ["redirect", "misdirected", "oversize", "conflict"]) {
    calls.length = 0;
    const outcome = await publishThreads(threadsExample, local);
    expect(outcome.state).toBe("uncertain");
    expect(outcome.receipt).toBeUndefined();
    expect(JSON.stringify(outcome)).not.toContain("private-value");
    expect(calls).toEqual(["GET /v1.0/me?fields=id", "POST /v1.0/" + accountId + "/threads"]);
  }
});

// spec/engine/index.md, "Story: Review one exact action before release"
// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
it("requires a reviewed reservation, then refuses a pending receipt, a second attempt and duplicate attribution", async () => {
  const service = await emulator("delayed");
  const workspace = new Workspace(":memory:");
  onTestFinished(() => workspace.close());
  const product = "studio";
  const source = "https://studio.example/";
  workspace.create({ brief: {
    id: product, name: "Studio", url: source, description: "Local workshops", audience: "Makers",
    markets: ["Local"], goals: ["Workshop registrations"], channels: [channel],
  } });
  const run = (command: string, data: unknown) => workspace.run(product, command, data);
  run("account", { id: "editor", channel, sender: "Studio", providerId: accountId, dailyCap: 4,
    warmupDay: 14, risk: 0, linkFree: true, suspended: false });
  const tables = workspace.tables(product);
  const reviewer = "Workshop owner";
  function draft(id: string, body: string) {
    run("draft", { id, channel, accountId: "editor", kind: "post", target: "public", body, source,
      campaign: "workshop", review: "Checked by organizer", rights: "Original work" });
    return { id, fingerprint: tables.actions.get(id).fingerprint, reviewer };
  }
  function claim(input: { id: string; fingerprint: string }) {
    return workspace.store.transaction(() => reserve(tables, product, input.id, workspace.now(), input.fingerprint));
  }
  const first = draft("opening", text);
  expect(() => claim(first)).toThrow("Unapproved");
  expect(() => run("approve", { ...first, fingerprint: "different" })).toThrow();
  expect(service.history()).toEqual([]);
  run("approve", first);
  const action = claim(first);
  if (action.reservedAt === undefined) throw new Error("Missing reservation time");
  const audit = { text: action.packet.body, submittedAt: action.reservedAt };
  const outcome = await publishThreads({ channel: action.packet.channel, text: action.packet.body,
    accountId: tables.accounts.get(action.packet.accountId).providerId }, service);
  expect(outcome).toMatchObject({ state: "uncertain", receipt: "container:100001:media:100002" });
  run("reconcile", { id: first.id, outcome: "uncertain", reviewer, evidence: outcome.receipt });
  expect(() => claim(first)).toThrow();
  const confirm = (id: string, evidence?: string) => run("reconcile", { id, outcome: "confirmed", reviewer, evidence });
  expect(() => confirm(first.id, outcome.receipt)).toThrow("pending upload");
  const verified = await threadsPublication(lookup(outcome.receipt), service, audit);
  confirm(first.id, verified.receipt);
  expect(tables.actions.get(first.id)).toMatchObject({ state: { phase: "Confirmed", attempts: 1 }, receipt: "100002" });
  const other = draft("update", "We have added an evening workshop.");
  run("approve", other);
  claim(other);
  expect(() => confirm(other.id, verified.receipt)).toThrow("Receipt already attributed");
  expect(tables.actions.get(other.id).state).toEqual({ phase: "Reserved", attempts: 1 });
  expect(service.history()).toHaveLength(1);
});
