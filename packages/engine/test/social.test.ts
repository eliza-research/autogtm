// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { createServer, type RequestListener } from "node:http";
import { expect, it } from "vitest";
import { publishSocial, socialExamples, socialMetrics, startSocialEmulator } from "../src/social.ts";

const observed = { views: 83, likes: 7, comments: 0, shares: 2 };

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
it.each(["x", "facebook", "instagram", "bluesky", "mastodon"] as const)("publishes one reviewed %s post and reads its counts from that service", async (channel) => {
  const service = await startSocialEmulator();
  try {
    const input = socialExamples[channel];
    const first = await publishSocial(input, service);
    expect(first.state).toBe("confirmed");
    expect(first.receipt).toBeTypeOf("string");
    const lookup = { channel, accountId: input.accountId, receipt: first.receipt };
    expect(await socialMetrics(lookup, service)).toEqual({
      ...observed, views: channel === "x" || channel === "instagram" ? 83 : null,
    });
    const second = await publishSocial({ ...input, text: "The workshop has moved to Sunday." }, service);
    expect(second.state).toBe("confirmed");
    expect(second.receipt).not.toBe(first.receipt);
    await expect(socialMetrics({ ...lookup, receipt: "99999999" }, service)).rejects.toThrow();
    await expect(socialMetrics({ ...lookup, accountId: "987" }, service)).rejects.toThrow();
  } finally {
    await service.close();
  }
});

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
it("serves X user and post defaults by ID without retaining arbitrary copy or restoring text from an old session", async () => {
  const service = await startSocialEmulator();
  const headers = { authorization: "Bearer rehearsal-x" };
  const read = async (origin: string, route: string) => {
    const result = await fetch(origin + "/2/" + route, { headers, redirect: "error" });
    expect(result.status).toBe(200);
    const response: unknown = await result.json();
    return response;
  };
  const copy = "Rehearsal museum tour 8.";
  const other = "Rehearsal studio workshop 3.";
  const hidden = "Fictional draft outside the rehearsal vocabulary.";
  try {
    const account = { id: socialExamples.x.accountId, name: "Field Notes Rehearsal", username: "studio_rehearse" };
    expect(await read(service.origin, "users/me")).toEqual({ data: account });
    expect(await read(service.origin, "users/me?user.fields=protected")).toEqual({ data: { ...account, protected: false } });
    for (const text of [copy, other]) expect((await publishSocial({ ...socialExamples.x, text }, service)).state).toBe("confirmed");
    const blocked = await fetch(service.origin + "/2/tweets", { method: "POST", redirect: "error",
      headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ text: hidden }) });
    expect(blocked.status).toBe(201);
    expect(await blocked.json()).toEqual({ data: { id: "100003", edit_history_tweet_ids: ["100003"] } });
    for (const [id, text] of [["100001", copy], ["100002", other]] as const) {
      const defaults = { id, text, edit_history_tweet_ids: [id] };
      expect(await read(service.origin, "tweets/" + id)).toEqual({ data: defaults });
      expect(await read(service.origin, "tweets/" + id + "?tweet.fields=author_id,public_metrics")).toMatchObject({
        data: { ...defaults, author_id: account.id, public_metrics: { impression_count: 83 } },
      });
    }
    expect(await read(service.origin, "tweets/100003")).toEqual({ data: { id: "100003", edit_history_tweet_ids: ["100003"] } });
    const snapshot = service.snapshot();
    for (const value of [copy, other, hidden]) expect(JSON.stringify(snapshot)).not.toContain(value);
    const restored = await startSocialEmulator(0, 100000, snapshot);
    try {
      expect(await read(restored.origin, "tweets/100001")).toEqual({ data: { id: "100001", edit_history_tweet_ids: ["100001"] } });
    } finally {
      await restored.close();
    }
  } finally {
    await service.close();
  }
});

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
it.each(["tiktok", "youtube"] as const)("requires creator action or processing after %s upload and reconciles without resending", async channel => {
  const service = await startSocialEmulator();
  try {
    const { accountId } = socialExamples[channel];
    const pending = await publishSocial(socialExamples[channel], service);
    expect(pending.state).toBe("takeover");
    expect(pending.receipt).toMatch(channel === "tiktok" ? /^inbox:v_inbox_file~/ : /^upload:/);
    const lookup = { channel, accountId, receipt: pending.receipt };
    await expect(socialMetrics(lookup, service)).rejects.toThrow(/public|published/);
    const publish = await fetch(service.origin + "/_rehearsal/publish", {
      method: "POST", headers: { authorization: "Bearer rehearsal-" + channel, "content-type": "application/json" },
      body: JSON.stringify({ receipt: pending.receipt }),
    });
    expect(publish.status).toBe(200);
    const result: unknown = await publish.json();
    if (!result || typeof result !== "object" || !("id" in result)) throw new Error("Missing simulated publication");
    const counts = { ...observed, shares: channel === "youtube" ? null : observed.shares };
    expect(await socialMetrics(lookup, service)).toEqual(counts);
    expect(await socialMetrics({ ...lookup, receipt: result.id }, service)).toEqual(counts);
  } finally {
    await service.close();
  }
});

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
it("refuses ambiguous, unapproved and malformed payloads before publishing", async () => {
  const service = await startSocialEmulator();
  try {
    const { x, tiktok, youtube, instagram } = socialExamples;
    for (const input of [
      null, {}, { ...x, channel: "threads" }, { ...x, text: " " }, { ...x, text: "x".repeat(281) },
      { ...x, text: "@receiver unsolicited mention" }, { ...x, token: "example-value" },
      { ...x, tokenEnv: "OTHER_VALUE" }, { ...x, origin: service.origin }, { ...x, accountId: "../me" },
      { ...tiktok, videoBase64: "not-video" }, { ...tiktok, text: "Ignored caption" },
      { ...youtube, madeForKids: "true" }, { ...youtube, privacyStatus: undefined },
      { ...youtube, title: "<title>" }, { ...youtube, videoBase64: youtube.videoBase64 + "\n" },
      ...["http://media.example.com/a.jpg", "https://user@media.example.com/a.jpg",
        "https://media.example.com/a.jpg?token=example-value", "https://media.example.com.evil.test/a.jpg",
        "https://127.0.0.1/a.jpg", "https://media.example.com/../a.jpg"].map(imageUrl => ({ ...instagram, imageUrl })),
    ]) {
      const outcome = await publishSocial(input, service);
      expect(outcome.state).toBe("rejected");
      expect(JSON.stringify(outcome)).not.toContain("example-value");
    }
    expect(await publishSocial({ ...x, accountId: "999" }, service)).toMatchObject({ state: "takeover" });
    for (const origin of ["", service.origin + "/", service.origin + "/x", service.origin + "?a", "https://example.invalid",
      "http://localhost:8080", "http://127.1:8080", "http://user@127.0.0.1:8080", "http://127.0.0.1:0"]) {
      expect((await publishSocial(x, { origin })).state).toBe("rejected");
      await expect(socialMetrics({ channel: x.channel, accountId: x.accountId, receipt: "123" }, { origin })).rejects.toThrow();
    }
    expect((await publishSocial(x, service)).receipt).toBe("100001");
  } finally {
    await service.close();
  }
});

async function serve(listener: RequestListener) {
  const server = createServer(listener);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test origin");
  const close = () => new Promise<void>(resolve => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
  return { origin: "http://127.0.0.1:" + address.port, close };
}

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
it("does not repeat uncertain posts or follow redirects and suppresses provider response details", async () => {
  let status = 201;
  let body = "";
  const requests: string[] = [];
  const service = await serve((req, res) => {
    requests.push(req.method + " " + req.url + " " + req.headers.authorization);
    res.setHeader("content-type", "application/json");
    if (req.url === "/2/users/me") return res.end(JSON.stringify({ data: { id: "101" } }));
    if (status === 0) return res.destroy();
    if (status === 307) res.setHeader("location", "/unapproved");
    res.writeHead(status);
    return res.end(body);
  });
  try {
    for (const [code, data, state] of [
      [0, "", "uncertain"], [307, "", "uncertain"], [401, "", "takeover"], [403, "", "takeover"],
      [429, "", "rejected"], [422, "", "rejected"], [408, "", "uncertain"], [503, "", "uncertain"],
      [201, "partial", "uncertain"], [201, JSON.stringify({ data: { id: "123" }, errors: ["private"] }), "uncertain"],
      [201, JSON.stringify({ data: { id: "private" } }), "uncertain"],
      [201, JSON.stringify({ data: { id: "123" }, extra: "x".repeat(262144) }), "uncertain"],
    ] as const) {
      status = code;
      body = data || "private";
      requests.length = 0;
      const outcome = await publishSocial(socialExamples.x, service);
      expect(outcome.state).toBe(state);
      expect(outcome.receipt).toBeUndefined();
      expect(outcome.text).not.toContain("private");
      expect(requests).toEqual(["GET /2/users/me Bearer rehearsal-x", "POST /2/tweets Bearer rehearsal-x"]);
    }
  } finally {
    await service.close();
  }
});

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
it("blocks upload credentials and bytes from crossing loopback origins, including through redirects", async () => {
  let escaped = 0;
  const other = await serve((_, res) => {
    escaped++;
    res.end();
  });
  let destination = other.origin;
  const calls: string[] = [];
  const service = await serve((req, res) => {
    calls.push(req.method + " " + req.url?.split("?")[0]);
    res.setHeader("content-type", "application/json");
    if (req.method === "PUT") {
      res.writeHead(307, { location: other.origin + "/redirect" });
      return res.end();
    }
    if (req.url?.startsWith("/youtube/v3/channels")) return res.end(JSON.stringify({ items: [{ id: socialExamples.youtube.accountId }] }));
    if (req.url?.startsWith("/upload/youtube/")) {
      res.setHeader("location", destination + "/upload/youtube/v3/videos?uploadType=resumable&upload_id=secret-part");
      return res.end();
    }
    const data = req.url?.startsWith("/v2/user/") ? { user: { open_id: socialExamples.tiktok.accountId } } :
      { upload_url: destination + "/video/?upload_id=555&upload_token=secret-part", publish_id: "v_inbox_file~v2.555" };
    return res.end(JSON.stringify({ data, error: { code: "ok" } }));
  });
  try {
    for (const input of [socialExamples.youtube, socialExamples.tiktok]) {
      for (const target of [other.origin, service.origin + "/wrong", service.origin.replace("http://", "http://user@"), service.origin]) {
        destination = target;
        calls.length = 0;
        const result = await publishSocial(input, service);
        expect(result.state).toBe(target === service.origin ? "uncertain" : "takeover");
        expect(JSON.stringify(result)).not.toContain("secret-part");
        expect(calls.filter(request => request.startsWith("PUT"))).toHaveLength(target === service.origin ? 1 : 0);
      }
    }
    expect(escaped).toBe(0);
  } finally {
    await Promise.all([service.close(), other.close()]);
  }
});

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
it("keeps an Instagram container distinct from media and never publishes before ready", async () => {
  const requests: string[] = [];
  const service = await serve((req, res) => {
    requests.push(req.method + " " + req.url);
    res.setHeader("content-type", "application/json");
    if (req.url?.includes("/me?")) return res.end(JSON.stringify({ instagram_business_account: { id: "103" } }));
    if (req.method === "POST") return res.end(JSON.stringify({ id: "100" }));
    return res.end(JSON.stringify({ id: "100", status_code: "IN_PROGRESS" }));
  });
  try {
    const result = await publishSocial(socialExamples.instagram, service);
    expect(result).toMatchObject({ state: "takeover", receipt: "container:100" });
    await expect(socialMetrics({ channel: "instagram", accountId: "103", receipt: result.receipt }, service)).rejects.toThrow();
    expect(requests).toEqual(["GET /v27.0/me?fields=instagram_business_account", "POST /v27.0/103/media", "GET /v27.0/100?fields=status_code"]);
  } finally {
    await service.close();
  }
});

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
it("rejects invalid metrics, wrong authors and mismatched post IDs without exposing response data", async () => {
  const valid = { id: "123", author_id: "101", public_metrics: { like_count: 1, reply_count: 2, retweet_count: 3 } };
  let data: unknown = valid;
  const service = await serve((req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ data: req.url === "/2/users/me" ? { id: "101" } : data }));
  });
  try {
    const lookup = { channel: "x", accountId: "101", receipt: "123" };
    expect(await socialMetrics(lookup, service)).toEqual({ likes: 1, comments: 2, shares: 3, views: null });
    for (data of [{ ...valid, id: "456" }, { ...valid, author_id: "102" }, { id: "123" },
      ...[-1, 0.5, Number.MAX_SAFE_INTEGER + 1, "sensitive"].map(like_count => ({
        ...valid, public_metrics: { ...valid.public_metrics, like_count },
      }))]) {
      await expect(socialMetrics(lookup, service)).rejects.toThrow(/^No verified metrics/);
    }
  } finally {
    await service.close();
  }
});
