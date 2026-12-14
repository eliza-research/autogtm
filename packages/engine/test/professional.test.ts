// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { expect, onTestFinished, test } from "vitest";
import { startProfessionalEmulator } from "../src/professional-emulator.ts";
import { linkedinExample, professionalPublication, publishProfessional, readProfessional } from "../src/professional.ts";

const post = {
  ...linkedinExample, text: "Workshop (Saturday) #sample | *review* [changes] {local}\\work ~20%_savings <sample>\nLaunch 🪴",
};
const account = { channel: post.channel, accountId: post.accountId };
const totals = { views: null, likes: null, comments: 3, shares: 0 };

async function server(scenario = "success", seed?: unknown) {
  const service = await startProfessionalEmulator(0, 100000, seed, scenario);
  onTestFinished(service.close);
  return service;
}

async function submit(mode: string) {
  const service = await server(mode);
  const review = { text: post.text, submittedAt: Date.now() };
  const outcome = await publishProfessional(post, service);
  return { service, review, outcome, query: { ...account, receipt: outcome.receipt } };
}

test.each(["success", "ugc", "encoded"])("confirms a linked public text post through its reader view and reopens the %s receipt", async mode => {
  const { service, review, outcome, query } = await submit(mode);
  const receipt = mode === "ugc" ? "urn:li:ugcPost:7100000000000100001" : "urn:li:share:7100000000000100001";
  expect(outcome).toMatchObject({ state: "confirmed", receipt });
  expect(service.history()).toEqual(["member", "preflight", "post", "read"]);
  expect(await professionalPublication(query, service, review)).toEqual({ receipt, result: totals });
  expect(service.history().slice(4)).toEqual(["member", "read", "COMMENT", "RESHARE"]);
  const snapshot = service.snapshot();
  expect(snapshot.posts).toHaveLength(1);
  expect(JSON.stringify(snapshot)).not.toMatch(/rehearsal-member|Workshop|Bearer|commentary|Launch|token|https:/i);
  const restored = await server("success", JSON.parse(JSON.stringify(snapshot)));
  expect(await professionalPublication(query, restored, review)).toEqual({ receipt, result: totals });
  await expect(professionalPublication(query, restored, { ...review, text: "Revised text" })).rejects.toThrow("No verified");
  await expect(professionalPublication(query, restored, { ...review, submittedAt: review.submittedAt - 120000 })).rejects.toThrow("No verified");
  expect(restored.history()).not.toContain("post");
  expect(restored.snapshot()).toEqual(snapshot);
});

test("keeps direct member intent and peer, account and text validation ahead of submission", async () => {
  const service = await server();
  expect(readProfessional(post, "local")).toEqual(post);
  expect(() => readProfessional(post)).toThrow();
  expect(await publishProfessional({ ...post, accountId: "another-member" })).toMatchObject({ state: "takeover" });
  expect(await publishProfessional(post, undefined, "member-share-now")).toMatchObject({ state: "rejected" });
  expect(await publishProfessional(post, service, "member-share-now")).toMatchObject({ state: "takeover" });
  for (const origin of ["https://linkedin.example", "http://localhost:8080", service.origin + "/mcp", "http://127.0.0.1:80"]) {
    expect((await publishProfessional(post, { origin })).state).toBe("rejected");
  }
  for (const patch of [
    { channel: "x" }, { accountId: "different" }, { accountId: "urn:li:organization:1" }, { text: "@" }, { text: "＠someone" },
    { text: "Control\u001b" }, { text: "Untrusted\u202e" }, { text: "not trimmed " }, { text: "x".repeat(3001) },
    { text: "*".repeat(1501) }, { text: "" }, { imageUrl: "https://media.example/image.jpg" }, { visibility: "PUBLIC" },
    { author: "urn:li:person:other" }, { token: "ignored" }, { kind: "message" }, { recipient: "fixture" },
  ]) {
    expect((await publishProfessional({ ...post, ...patch }, service)).state).toBe("rejected");
  }
  await expect(professionalPublication({ ...account, receipt: "urn:li:share:1" }, service)).rejects.toThrow();
  for (const receipt of [
    "urn:li:organization:1", "urn:li:share:0", "urn:li:share:1?x=y", "urn:li:ugcPost:001",
    "urn%3Ali%3Ashare%3A1", "https://linkedin.example/1", "urn:li:share:1/other",
  ]) await expect(professionalPublication({ ...account, receipt }, service, { text: post.text, submittedAt: Date.now() })).rejects.toThrow();
  expect(service.history()).toEqual([]);
  expect(service.snapshot().posts).toEqual([]);
});

test.each(["account-mismatch", "read-denied", "write-denied", "rate-limit"])("stops on %s without creating any post", async mode => {
  const { service, outcome } = await submit(mode);
  expect(outcome.state).toBe(mode === "rate-limit" ? "rejected" : "takeover");
  expect(outcome.receipt).toBeUndefined();
  expect(service.history()).toEqual(mode === "account-mismatch" ? ["member"] :
    mode === "read-denied" ? ["member", "preflight"] : ["member", "preflight", "post"]);
  expect(service.snapshot().posts).toEqual([]);
});

test.each(["redirect", "lost", "malformed", "duplicate-id", "conflicting-id"])("never retries or trusts an ambiguous %s acknowledgement", async mode => {
  const { service, outcome } = await submit(mode);
  expect(outcome.state).toBe("uncertain");
  expect(outcome.receipt).toBeUndefined();
  expect(service.history()).toEqual(["member", "preflight", "post"]);
  expect(service.snapshot().posts).toHaveLength(mode === "redirect" ? 0 : 1);
});

test.each(["author-mismatch", "receipt-mismatch", "text-mismatch", "old", "pending", "restricted", "sponsored", "edited", "targeted"])(
  "declines readback evidence for %s while preserving the exact pending identifier", async mode => {
    const { service, review, outcome, query } = await submit(mode);
    expect(outcome).toMatchObject({ state: "uncertain", receipt: "urn:li:share:7100000000000100001" });
    await expect(professionalPublication(query, service, review)).rejects.toThrow("No verified");
    expect(service.history()).toEqual(["member", "preflight", "post", "read", "member", "read"]);
    expect(service.snapshot().posts).toHaveLength(1);
  },
);

test("reconciles the existing receipt after a read outage and refuses inconsistent private snapshots", async () => {
  const { service, review, outcome, query } = await submit("read-unavailable");
  expect(outcome).toMatchObject({ state: "uncertain", receipt: "urn:li:share:7100000000000100001" });
  const snapshot = service.snapshot();
  const recovered = await server("success", snapshot);
  expect(await professionalPublication(query, recovered, review)).toEqual({ receipt: outcome.receipt, result: totals });
  expect(recovered.history()).toEqual(["member", "read", "COMMENT", "RESHARE"]);
  const row = snapshot.posts[0];
  for (const seed of [
    { ...snapshot, service: "x" }, { ...snapshot, sequence: snapshot.sequence + 1 }, { ...snapshot, posts: [row, row] },
    { ...snapshot, posts: [{ ...row, digest: "short" }] }, { ...snapshot, posts: [{ ...row, commentary: "must be absent" }] },
  ]) await expect(startProfessionalEmulator(0, 0, seed)).rejects.toThrow("Invalid LinkedIn");
});

test.each(["analytics-denied", "sparse"])("keeps unavailable counts null for %s without inventing views or likes", async mode => {
  const { service, review, outcome, query } = await submit(mode);
  expect(outcome.state).toBe("confirmed");
  const { result } = await professionalPublication(query, service, review);
  expect(result).toEqual({ views: null, likes: null, comments: null, shares: mode === "sparse" ? 0 : null });
  if (mode === "analytics-denied") expect(service.history()).not.toContain("RESHARE");
});

test.each(["wrong-target", "wrong-metric", "double-count", "invalid-count"])("drops %s measurements from an otherwise verified post", async mode => {
  const { service, review, outcome, query } = await submit(mode);
  expect(outcome.state).toBe("confirmed");
  await expect(professionalPublication(query, service, review)).rejects.toThrow("No verified");
  expect(service.history().filter(step => step === "post")).toHaveLength(1);
});

test("exposes loopback health while blocking browser origins, unknown credentials and unsupported actions", async () => {
  const service = await server();
  const headers = { authorization: "Bearer rehearsal-linkedin", "X-Restli-Protocol-Version": "2.0.0", "LinkedIn-Version": "202611" };
  expect(await (await fetch(service.origin + "/health")).json()).toEqual({ service: "professional" });
  expect((await fetch(service.origin + "/v2/me?projection=(id)")).status).toBe(401);
  expect((await fetch(service.origin + "/health", { headers: { Origin: "https://example.com" } })).status).toBe(400);
  expect((await fetch(service.origin + "/rest/posts", { headers, method: "DELETE" })).status).toBe(405);
  expect((await fetch(service.origin + "/rest/messages", { headers, method: "POST" })).status).toBe(405);
  expect((await fetch(service.origin + "/rest/posts", {
    method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ ...post, visibility: "PUBLIC" }),
  })).status).toBe(400);
  expect(service.history()).toEqual([]);
});
