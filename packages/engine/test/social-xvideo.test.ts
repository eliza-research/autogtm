// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { createHash } from "node:crypto";
import { expect, it, onTestFinished } from "vitest";
import { publishSocial, socialExamples, socialMetrics, startSocialEmulator, xVideoExample } from "../src/social.ts";
import { readPublish } from "../src/social-input.ts";
import { xVideoPublication } from "../src/social-xvideo.ts";

const metrics = {views:67,likes:8,comments:0,shares:3};
const lookup = (receipt?:string) => ({channel:"x",accountId:xVideoExample.accountId,receipt});
const review = (text:string=xVideoExample.text,assetHash:string=xVideoExample.assetHash) => ({text,assetHash,submittedAt:Date.now()});
async function local(scenario="success",snapshot?:unknown) {
  const service = await startSocialEmulator(0,100000,snapshot,"success",scenario);
  onTestFinished(service.close);
  return service;
}

it("sends successive chunks and verifies a single video and public metrics after restart without storing its bytes", async () => {
  const service = await local();
  const bytes = Buffer.alloc(1024*1024+77,29);
  Buffer.from(xVideoExample.videoBase64,"base64").copy(bytes);
  const assetHash = createHash("sha256").update(bytes).digest("hex");
  const input = {...xVideoExample,assetHash,videoBase64:bytes.toString("base64"),text:"Original market walk"};
  const audit = review(input.text,assetHash);
  const sent = await publishSocial(input,service);
  expect(sent.state).toBe("confirmed");
  expect(sent.receipt).toMatch(/^xvideo:100002:13_100001:[a-f0-9]{64}$/);
  expect(service.xVideos()).toMatchObject([{segments:2,received:bytes.length,assetHash,statusReads:1,lookups:1,postId:"100002"}]);
  const snapshot = service.snapshot();
  const serialized = JSON.stringify(snapshot);
  for (const part of ["Bearer","127.0.0.1",input.text,input.videoBase64.slice(0,36)]) expect(serialized).not.toContain(part);
  const restored = await local("success",JSON.parse(serialized));
  expect(restored.snapshot()).toEqual(snapshot);
  expect(await xVideoPublication(lookup(sent.receipt),restored,audit)).toEqual({receipt:sent.receipt,result:metrics});
  expect(restored.xVideos()).toMatchObject([{statusReads:1,lookups:2}]);
  await expect(socialMetrics(lookup(sent.receipt),restored)).rejects.toThrow();
  await expect(socialMetrics(lookup("100002"),restored)).rejects.toThrow();
  expect((await publishSocial(socialExamples.x,restored)).receipt).toBe("100003");
  expect((await socialMetrics(lookup("100003"),restored)).views).toBe(83);
  const job = service.xVideos()[0];
  for (const patch of [{postId:job.id},{id:job.postId},{postId:"900000"},{received:0},{segments:3},{text:"raw"}]) {
    const invalid = {...snapshot,xVideos:{mode:"success",jobs:[{...job,...patch}]}};
    await expect(startSocialEmulator(0,100000,invalid)).rejects.toThrow("Invalid social rehearsal state");
  }
  const path = "/2/tweets/100002?tweet.fields=attachments,author_id,created_at,entities,public_metrics" +
    "&expansions=attachments.media_keys&media.fields=media_key,type,public_metrics";
  const result = await fetch(restored.origin + path, { headers: { authorization:"Bearer rehearsal-x" }, redirect:"error" });
  expect(result.status).toBe(200);
  const view: unknown = await result.json();
  expect(view).toMatchObject({data:{id:"100002", edit_history_tweet_ids:["100002"], author_id:xVideoExample.accountId}});
  expect(view).not.toHaveProperty("data.text");
  expect(JSON.stringify(view)).not.toContain(input.text);
  const changed = await local("success",{...snapshot,xVideos:{mode:"success",jobs:[{...job,assetHash:"f".repeat(64)}]}});
  await expect(xVideoPublication(lookup(sent.receipt),changed,audit)).rejects.toThrow();
});

it("accepts immediate finalization and matching X media URL entities while refusing a different packet or stale time", async () => {
  const service = await local("immediate");
  const audit = review();
  const sent = await publishSocial(xVideoExample,service);
  expect(sent.state).toBe("confirmed");
  expect(service.xVideos()).toMatchObject([{segments:1,statusReads:0,lookups:1}]);
  const receipt = sent.receipt ?? "";
  for (const raw of [receipt+"?extra=1",receipt.replace("13_100001","13_100003"),receipt.replace("100002","100004"),"100002","upload:x:bad"]) {
    await expect(xVideoPublication(lookup(raw),service,audit)).rejects.toThrow();
  }
  for (const patch of [{text:"Different"},{assetHash:"d".repeat(64)},{submittedAt:Date.now()+90_000}]) {
    await expect(xVideoPublication(lookup(receipt),service,{...audit,...patch})).rejects.toThrow();
  }
  await expect(xVideoPublication({...lookup(receipt),accountId:"909"},service,audit)).rejects.toThrow();
  expect(await xVideoPublication(lookup(receipt),service,audit)).toEqual({receipt,result:metrics});
});

it("keeps unsupported video counts unknown even if post impressions were returned", async () => {
  const service = await local("missing-metrics");
  const audit = review();
  const sent = await publishSocial(xVideoExample,service);
  expect(sent.state).toBe("confirmed");
  expect((await xVideoPublication(lookup(sent.receipt),service,audit)).result).toEqual({
    views:null,likes:null,comments:null,shares:null,
  });
});

it("refuses unreviewed inputs, non-local transports and protected or mismatched accounts before upload", async () => {
  const service = await local();
  for (const patch of [
    {original:false},{original:undefined},{assetHash:"0".repeat(64)},{assetHash:undefined},{text:"@person hi"},
    {text:"https://example.org"},{text:"Buy $TEST"},{text:"a".repeat(281)},{scenario:"success"},
    {videoBase64:xVideoExample.videoBase64+"\n"},{imageUrl:"https://example.org/image.jpg"},{media:{media_ids:["100001"]}},
  ]) expect((await publishSocial({...xVideoExample,...patch},service)).state).toBe("rejected");
  expect((await publishSocial({...xVideoExample,accountId:"909"},service)).state).toBe("takeover");
  expect((await publishSocial(xVideoExample,{origin:"https://api.x.com"})).state).toBe("rejected");
  expect(() => readPublish(xVideoExample)).toThrow("rehearsal only");
  const header = Buffer.concat([Buffer.from(xVideoExample.videoBase64,"base64"),Buffer.alloc(16)]);
  expect(() => readPublish({...xVideoExample,accountId:"909",videoBase64:header.toString("base64"),
    assetHash:createHash("sha256").update(header).digest("hex")})).toThrow("complete MP4");
  expect(service.xVideos()).toEqual([]);
  const locked = await local("protected");
  expect((await publishSocial(xVideoExample,locked)).state).toBe("takeover");
  expect(locked.xVideos()).toEqual([]);
});

it.each(["lost-append","lost-finalize","pending","ready-later","failed","expired","switched","wrong-size","wrong-id","unknown-status"])(
  "never creates a post from an unresolved upload or an account change under %s", async scenario => {
    const service = await local(scenario);
    const audit = review();
    const sent = await publishSocial(xVideoExample,service);
    expect(sent.state).not.toBe("confirmed");
    expect(sent.receipt).toMatch(/^upload:x:(partial|processing):/);
    const message = scenario === "ready-later" ? /processed.*No post creation attempted/ : /./;
    await expect(xVideoPublication(lookup(sent.receipt),service,audit)).rejects.toThrow(message);
    expect(service.snapshot().posts).toEqual([]);
    expect(service.xVideos()).toHaveLength(1);
    expect(service.xVideos()[0].postId).toBeUndefined();
    if (scenario === "ready-later") expect(service.xVideos()[0].statusReads).toBe(4);
  },
);

it.each(["wrong-key","wrong-type","wrong-account","wrong-caption","wrong-suffix","extra-media","stale"])(
  "withholds confirmation for a mismatched post under %s and allows only readback", async scenario => {
    const service = await local(scenario);
    const audit = review();
    const sent = await publishSocial(xVideoExample,service);
    expect(sent.state).toBe("uncertain");
    expect(sent.receipt).toMatch(/^upload:x:check:100002:13_100001:/);
    await expect(xVideoPublication(lookup(sent.receipt),service,audit)).rejects.toThrow("Verify the returned X post");
    expect(service.snapshot().posts).toEqual([["100002","x"]]);
    expect(service.xVideos()).toMatchObject([{lookups:2}]);
  },
);

it("recovers a delayed read of a known post and forbids publication from a lost create acknowledgement", async () => {
  for (const scenario of ["delayed","lost-post"]) {
    const service = await local(scenario);
    const audit = review();
    const sent = await publishSocial(xVideoExample,service);
    expect(sent.state).toBe("uncertain");
    const restored = await local("success",service.snapshot());
    const read = () => xVideoPublication(lookup(sent.receipt),restored,audit);
    if (scenario === "delayed") {
      const verified = await read();
      expect(verified.receipt).toMatch(/^xvideo:100002:13_100001:/);
      expect(verified.result).toMatchObject(metrics);
    } else {
      expect(sent.receipt).toMatch(/^upload:x:uncertain:/);
      await expect(read()).rejects.toThrow("may have succeeded");
      await expect(read()).rejects.toThrow("Never submit again");
    }
    expect(restored.snapshot().posts).toEqual([["100002","x"]]);
    expect(restored.xVideos()).toHaveLength(1);
  }
});

it("rejects out-of-order or duplicate appends and creation before readiness at the service boundary", async () => {
  const service = await local();
  async function post(path:string, data?:unknown) {
    const result = await fetch(service.origin+path,{
      method:"POST",headers:{authorization:"Bearer rehearsal-x","content-type":"application/json"},
      body:data === undefined ? undefined : JSON.stringify(data),redirect:"error",
    });
    await result.body?.cancel();
    return result.status;
  }
  const root = "/2/media/upload/100001/";
  const chunk = {segment_index:0,media:xVideoExample.videoBase64};
  const publication = {text:"One video",media:{media_ids:["100001"]}};
  expect(await post("/2/media/upload/initialize",{media_type:"video/mp4",media_category:"tweet_video",total_bytes:24})).toBe(200);
  expect(await post(root+"append",{...chunk,segment_index:1})).toBe(400);
  expect(await post(root+"finalize")).toBe(400);
  expect(await post(root+"append",chunk)).toBe(200);
  expect(await post(root+"append",chunk)).toBe(400);
  expect(await post("/2/tweets",publication)).toBe(400);
  expect(await post(root+"finalize")).toBe(200);
  expect(await post("/2/tweets",publication)).toBe(400);
  expect(service.snapshot().posts).toEqual([]);
});
