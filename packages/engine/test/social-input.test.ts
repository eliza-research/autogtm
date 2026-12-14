// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { readFileSync } from "node:fs";
import { Schema as S } from "effect";
import { expect, it } from "vitest";
import { publishSocial, socialExamples, socialMetrics } from "../src/social.ts";
import { validatePublication } from "../src/organic.ts";
import { pinsExample } from "../src/pins.ts";
import { linkedinExample } from "../src/professional.ts";
import { threadsExample } from "../src/threads.ts";
import { readPublish } from "../src/social-input.ts";
import { decodeSocialResponse, nodeId, numberId, uploadAddress } from "../src/social-network.ts";

const capability = S.Struct({
  tokenEnv: S.NonEmptyString, approval: S.NonEmptyString, publish: S.NonEmptyString,
  origins: S.NonEmptyArray(S.String), unsupported: S.NonEmptyArray(S.String), docs: S.NonEmptyArray(S.String),
  metrics: S.Record(S.String, S.NullOr(S.NonEmptyString)),
});

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
it("documents every provider, validates the example packets and reserves their account IDs for rehearsal", () => {
  const path = new URL("../../../resources/social/capabilities.json", import.meta.url);
  const { channels } = S.decodeUnknownSync(S.Struct({ channels: S.Record(S.String, capability) }))(JSON.parse(readFileSync(path, "utf8")));
  const examples = { ...socialExamples, linkedin:linkedinExample, threads:threadsExample, pinterest:pinsExample };
  expect(Object.keys(channels).sort()).toEqual(Object.keys(examples).sort());
  for (const [name,input] of Object.entries(examples)) {
    expect(input.channel).toBe(name);
    const entry = channels[input.channel];
    expect(Object.keys(entry.metrics).sort()).toEqual(["comments", "likes", "shares", "views"]);
    expect(entry.tokenEnv).toBe("AUTOGTM_SOCIAL_" + input.channel.toUpperCase() + "_TOKEN");
    for (const raw of [...entry.origins, ...entry.docs]) expect(new URL(raw).protocol).toBe("https:");
    expect(() => validatePublication(name,input,true)).not.toThrow();
    expect(() => validatePublication(name,input,false)).toThrow();
  }
  for (const input of Object.values(socialExamples)) {
    const parsed = readPublish(input, "http://127.0.0.1:8000");
    expect(parsed).toMatchObject(input);
    if ("bytes" in parsed) expect(parsed.bytes.toString("ascii", 4, 8)).toBe("ftyp");
    expect(() => readPublish(input)).toThrow("rehearsal only");
  }
});

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
it("rejects invalid transport origins without falling back to a provider", async () => {
  for (const origin of ["", "http://127.0.0.1", "http://localhost:1234", "http://[::1]:1234", "http://user@127.0.0.1:1234",
    "http://127.0.0.1:8080/path", "http://127.0.0.1:1234?key=example", "http://127.1:1234", "https://example.invalid"]) {
    expect((await publishSocial(socialExamples.x, { origin })).state).toBe("rejected");
    await expect(socialMetrics({ channel: "x", accountId: "101", receipt: "1234" }, { origin })).rejects.toThrow();
  }
});

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
it("refuses unsafe packet and receipt shapes before account lookup", async () => {
  const { x, instagram, youtube, tiktok } = socialExamples;
  const local = { origin: "http://127.0.0.1:8000" };
  for (const input of [
    { ...x, token: "sensitive" }, { ...x, tokenEnv: "sensitive" }, { ...x, accountId: "../../me" },
    { ...x, text: "@person hello" }, { ...x, text: " " }, { ...x, channel: "unknown" },
    { ...tiktok, videoBase64: "bWlzc2luZw==" }, { ...tiktok, text: "unused" },
    { ...youtube, madeForKids: null }, { ...youtube, privacyStatus: "friends" },
    { ...instagram, imageUrl: "https://media.example.com/a.jpg?key=sensitive" },
    { ...instagram, imageUrl: "https://media.example.com@another.example.com/a.jpg" },
  ]) {
    expect(() => readPublish(input, local.origin)).toThrow();
    const result = await publishSocial(input, local);
    expect(result.state).toBe("rejected");
    expect(result.text).not.toContain("sensitive");
  }
  for (const [channel, receipt] of [
    ["x", "../sensitive"], ["facebook", "123_456"], ["instagram", "container:888"], ["tiktok", "inbox:../sensitive"],
    ["youtube", "upload:noise"], ["bluesky", "at://did:plc:other/app.bsky.feed.post/3laaaaaaaaaaa"], ["mastodon", "1?key=sensitive"],
  ] as const) {
    const input = { channel, accountId: socialExamples[channel].accountId, receipt };
    await expect(socialMetrics(input, local)).rejects.toThrow(/^No verified metrics/);
  }
});

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
it("pins upload addresses to the provider session path or the exact rehearsal origin", () => {
  const local = "http://127.0.0.1:8000";
  const google = "https://www.googleapis.com";
  const tik = "https://open-upload.tiktokapis.com";
  const video = "/video/?upload_id=123&upload_token=example";
  const session = "/upload/youtube/v3/videos?uploadType=resumable&upload_id=example";
  for (const origin of [google, "https://youtube.googleapis.com"]) expect(uploadAddress(origin + session, "youtube")).toBe(origin + session);
  for (const origin of [tik, "https://upload.us.tiktokapis.com"]) expect(uploadAddress(origin + video, "tiktok")).toBe(origin + video);
  expect(uploadAddress(local + video, "tiktok", local)).toBe(local + video);
  expect(uploadAddress(local + session, "youtube", local)).toBe(local + session);
  for (const bad of [
    "", google + session, local + video, "https://open-upload.tiktokapis.com.attacker.test" + video,
    "https://user@open-upload.tiktokapis.com" + video, "http://open-upload.tiktokapis.com" + video,
    tik + ":444" + video, tik + video + "#", tik + video + "&upload_token=second", tik + "/../" + video,
    tik + "/video/?upload_id=1", tik + session,
  ]) expect(() => uploadAddress(bad, "tiktok")).toThrow(/destination/);
  for (const bad of [
    tik + video, google + video, google + session + "&upload_id=other", google + session + "#sensitive",
    google + "/upload/youtube/v3/videos?upload_id=example", google + "/other" + session,
  ]) expect(() => uploadAddress(bad, "youtube")).toThrow(/destination/);
  expect(() => uploadAddress(google + session, "youtube", local)).toThrow(/destination/);
  expect(() => uploadAddress(tik + video, "tiktok", local)).toThrow(/destination/);
});

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
it("preserves provider int64 IDs and rejects corrupt and contradictory JSON acknowledgements", () => {
  const schema = S.Struct({ publicaly_available_post_id: S.Array(numberId) });
  expect(decodeSocialResponse(Buffer.from('{"publicaly_available_post_id":[7400000000000100001]}'), schema))
    .toEqual({ publicaly_available_post_id: ["7400000000000100001"] });
  expect(decodeSocialResponse(Buffer.from('{"id":"123","other":true}'), nodeId)).toEqual({ id: "123" });
  for (const payload of [
    '{"id":"123","success":false}', '{"id":"123","error":{"code":"failed"}}',
    '{"id":"123","errors":[{}]}', '{"id":null}', '{"id":"../123"}', '{"id":"123"',
  ]) expect(() => decodeSocialResponse(Buffer.from(payload), nodeId)).toThrow();
  expect(() => decodeSocialResponse(Buffer.from([255]), nodeId)).toThrow();
});
