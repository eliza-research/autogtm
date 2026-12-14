import { Schema as S } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { seedCommunityPost, startCommunityEmulator } from "../src/community-emulator.ts";
import { pullCommunity, replyCommunity, type CommunityPost } from "../src/community.ts";
import { demoSender, startMailEmulator } from "../src/mail-emulator.ts";
import { verifyGmailSender } from "../src/mail.ts";
import { socialExamples } from "../src/social-input.ts";

function example(channel: CommunityPost["channel"]): CommunityPost {
  return { channel, accountId: socialExamples[channel].accountId, state: "confirmed",
    receipt: channel === "youtube" ? "workshop123" : "178900000000000001" };
}

async function health(origin: string, service: string) {
  expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}$/);
  const result = await fetch(origin + "/health", { redirect: "error" });
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ service });
  const refused = await fetch(origin + "/health", { headers: { origin: "https://site.example" } });
  expect(refused.status).toBe(400);
}

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
test.each(["youtube", "instagram"] as const)("seeds just one %s post over loopback, preserving STOP and reply state", async channel => {
  const service = await startCommunityEmulator();
  onTestFinished(service.close);
  await health(service.origin, "community");
  const transport = { origin: service.origin };
  const post = example(channel);
  await expect(pullCommunity({ post }, transport)).rejects.toThrow();
  const results = await Promise.all([seedCommunityPost(post, transport), seedCommunityPost(post, transport)]);
  expect(results.map(row => row.seeded).sort()).toEqual([false, true]);
  for (const result of results) expect(result).toMatchObject({ post, comments: 2 });
  const first = await pullCommunity({ post }, transport);
  expect(first).toMatchObject({ hasMore: false, comments: [
    { text: "When does the workshop start?", canReply: true, suppressed: false },
    { text: "STOP", kind: "stop", canReply: false, suppressed: true },
  ] });
  const [question, stop] = first.comments;
  expect(question.authorId).not.toBe(stop.authorId);
  const text = "The workshop starts at 10 on Saturday.";
  expect((await replyCommunity({ comment: stop, text }, () => undefined, transport)).state).toBe("rejected");
  const reply = await replyCommunity({ comment: question, text }, claim => ({
    state: "reserved", suppressed: false, reviewedBy: "Workshop owner", fingerprint: claim.fingerprint,
  }), transport);
  expect(reply.state).toBe("confirmed");
  expect((await seedCommunityPost(post, transport)).seeded).toBe(false);
  expect((await pullCommunity({ post }, transport)).comments.map(comment => comment.canReply)).toEqual([false, false]);
  const other = { ...post, receipt: channel === "youtube" ? "workshop456" : "178900000000000002" };
  await expect(pullCommunity({ post: other }, transport)).rejects.toThrow();
  await seedCommunityPost(other, transport);
  const next = await pullCommunity({ post: other }, transport);
  expect(next.comments[0].canReply).toBe(true);
  expect(next.comments[0].commentId).not.toBe(question.commentId);
  expect(service.replies()).toMatchObject([{ channel, receipt: post.receipt, commentId: question.commentId, text }]);
});

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
test("binds YouTube continuations to one video and page size while preserving reply visibility", async () => {
  const service = await startCommunityEmulator();
  onTestFinished(service.close);
  const post = example("youtube");
  const other = { ...post, receipt: "workshop456" };
  await seedCommunityPost(post, service);
  await seedCommunityPost(other, service);
  const route = service.origin + "/youtube/v3/commentThreads?part=snippet&order=time&textFormat=plainText";
  const headers = { authorization: "Bearer rehearsal-youtube" };
  const parse = S.decodeUnknownSync(S.Struct({
    kind: S.Literal("youtube#commentThreadListResponse"), etag: S.NonEmptyString,
    pageInfo: S.Struct({ totalResults: S.Int, resultsPerPage: S.Int }),
    nextPageToken: S.optionalKey(S.NonEmptyString),
    items: S.Array(S.Struct({ id: S.NonEmptyString, snippet: S.Struct({ totalReplyCount: S.Int,
      topLevelComment: S.Struct({ snippet: S.Struct({ textDisplay: S.NonEmptyString }) }),
    }) })),
  }));
  const request = (id: string, token = "", limit = 1) => fetch(
    route + "&videoId=" + id + "&maxResults=" + limit + (token ? "&pageToken=" + encodeURIComponent(token) : ""),
    { headers, redirect: "error" },
  );
  const page = async (token = "") => {
    const res = await request("workshop123", token);
    expect(res.status).toBe(200);
    const row = parse(await res.json());
    expect(row.pageInfo).toEqual({ totalResults: 1, resultsPerPage: 1 });
    expect(row.items).toHaveLength(1);
    return row;
  };
  const first = await page();
  expect(await page()).toEqual(first);
  const token = first.nextPageToken ?? "";
  expect(token).not.toBe("");
  const second = await page(token);
  expect(second.items[0].id).not.toBe(first.items[0].id);
  expect(second.items[0].snippet.topLevelComment.snippet.textDisplay).toBe("STOP");
  expect(second.nextPageToken).toBeUndefined();
  for (const res of [await request("workshop456", token), await request("workshop123", token, 2),
    await request("workshop123", token + "x")]) {
    expect(res.status).toBe(400);
    await res.arrayBuffer();
  }
  const [question] = (await pullCommunity({ post }, service)).comments;
  const answer = await replyCommunity({ comment: question, text: "At 10." }, claim => ({
    state: "reserved", suppressed: false, reviewedBy: "Workshop owner", fingerprint: claim.fingerprint,
  }), service);
  expect(answer.state).toBe("confirmed");
  const after = await page();
  expect(after.etag).not.toBe(first.etag);
  expect(after.items[0].snippet.totalReplyCount).toBe(1);
  expect(await page(token)).toEqual(second);
});

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
test("exposes only a bounded receipt selector for fictional accounts and fixed responses", async () => {
  const service = await startCommunityEmulator();
  onTestFinished(service.close);
  const post = example("instagram");
  const { channel, receipt } = post;
  const target = { channel, receipt };
  for (const input of [{ ...post, accountId: "999" }, { ...post, state: "reserved" }, { ...post, rows: [] }]) {
    await expect(seedCommunityPost(input, service)).rejects.toThrow();
  }
  for (const origin of ["http://localhost:47837", "https://site.example", service.origin + "/extra"]) {
    await expect(seedCommunityPost(post, { origin })).rejects.toThrow();
  }
  async function seed(input: object, auth = "rehearsal-instagram") {
    const res = await fetch(service.origin + "/__control/seed", {
      method: "POST", redirect: "error", headers: { authorization: "Bearer " + auth, "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    await res.arrayBuffer();
    return res.status;
  }
  expect(await seed(target, "unexpected")).toBe(401);
  expect(await seed(target, "rehearsal-youtube")).toBe(400);
  for (const change of [{ accountId: "103" }, { text: "Injected" }, { authorId: "999" }, { receipt: "1".repeat(31) },
    { receipt: "../other" }, { channel: "unknown" }, { comments: ["a".repeat(300)] }]) {
    expect(await seed({ ...target, ...change })).toBe(400);
  }
  await expect(pullCommunity({ post }, service)).rejects.toThrow();
  for (let i = 1; i <= 100; i++) expect(await seed({ channel, receipt: String(1000 + i) })).toBe(200);
  expect(await seed(target)).toBe(429);
  expect(await seed({ channel, receipt: "1001" })).toBe(200);
  expect(service.replies()).toEqual([]);
});

// spec/engine/index.md, "Story: Review one exact action before release"
test("serves drafts for the demo Gmail account over real TCP and has no send route", async () => {
  const service = await startMailEmulator();
  onTestFinished(service.close);
  await health(service.origin, "mail");
  expect(service.calls).toEqual([]);
  const transport = { origin: service.origin };
  expect(demoSender).toBe("studio@field-notes.example");
  expect(await verifyGmailSender(demoSender, transport)).toEqual({ sender: demoSender });
  await expect(verifyGmailSender("other@field-notes.example", transport)).rejects.toMatchObject({ state: "takeover" });
  const base = service.origin + "/gmail/v1/users/me/";
  expect((await fetch(base + "profile")).status).toBe(401);
  const headers = { authorization: "Bearer rehearsal-gmail" };
  const profile = async (suffix = "") => {
    const response = await fetch(base + "profile" + suffix, { headers, redirect: "error" });
    expect(response.status).toBe(200);
    const data: unknown = await response.json();
    return data;
  };
  const empty = await profile();
  expect(empty).toEqual({ emailAddress: demoSender, messagesTotal: 0, threadsTotal: 0, historyId: "1" });
  expect(await profile("?fields=emailAddress")).toEqual({ emailAddress: demoSender });
  const content = ["From: " + demoSender, "To: guest@venue.example", "Subject: Workshop", "X-Unsent: 1", "", "See you Saturday."];
  const raw = Buffer.from(content.join("\r\n")).toString("base64url");
  const request = { method: "POST", headers: { authorization: "Bearer rehearsal-gmail", "content-type": "application/json" },
    body: JSON.stringify({ message: { raw } }) };
  const res = await fetch(base + "drafts", request);
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ message: { labelIds: ["DRAFT"] } });
  for (const route of ["messages/send", "drafts/send", "drafts?send=true"]) {
    expect((await fetch(base + route, request)).status).toBe(404);
  }
  expect(service.drafts).toMatchObject([{ message: { raw } }]);
  expect(service.messages).toEqual([]);
  const updated = await profile();
  expect(updated).toEqual({ emailAddress: demoSender, messagesTotal: 1, threadsTotal: 1, historyId: "2" });
  expect(await profile()).toEqual(updated);
  const threadId = service.drafts[0].message.threadId;
  const additional = await fetch(base + "drafts", { ...request, body: JSON.stringify({ message: { raw, threadId } }) });
  expect(additional.status).toBe(200);
  await additional.arrayBuffer();
  expect(await profile("?fields=historyId,messagesTotal,threadsTotal")).toEqual({ historyId: "3", messagesTotal: 2, threadsTotal: 1 });
  const unknown = await fetch(base + "profile?fields=messages", { headers, redirect: "error" });
  expect(unknown.status).toBe(400);
  await unknown.arrayBuffer();
  await expect(startCommunityEmulator(Number(new URL(service.origin).port))).rejects.toMatchObject({ code: "EADDRINUSE" });
  await expect(startMailEmulator(demoSender, 1023)).rejects.toThrow("port");
  await expect(startCommunityEmulator(65536)).rejects.toThrow("port");
});
