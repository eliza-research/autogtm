// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
// spec/engine/index.md, "Story: Review one exact action before release"
import { deliver, syncSocial } from "../src/delivery.ts";
import { creativeReport } from "../src/creative-report.ts";
import { releasePlan, trackPosts } from "../src/release-plan.ts";
import { runDue } from "../src/schedule.ts";
import { createHash } from "node:crypto";
import { channel } from "node:diagnostics_channel";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema as S } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { registerAsset } from "../src/assets.ts";
import { Workspace } from "../src/engine.ts";
import { draftPageReel } from "../src/page-reel-input.ts";
import { pageReelStorage, requirePageReelReceipt } from "../src/page-reel-store.ts";
import { pageReelEvidence, pageReelPublication, publishPageReel, type PageReelTransport } from "../src/page-reels.ts";
import { startPageReelsEmulator, type PageReelsScenario } from "../src/page-reels-emulator.ts";
import { draft } from "../src/records.ts";
import { socialExamples } from "../src/social-input.ts";

const product = "notes";
const source:unknown = JSON.parse(readFileSync(new URL("../../../examples/video/page-reel.json",import.meta.url),"utf8"));
const post = S.decodeUnknownSync(draft,{onExcessProperty:"error"})(source);
const key = post.id;
const bytes = Buffer.from(socialExamples.tiktok.videoBase64,"base64");
const digest = (value:string|Buffer) => createHash("sha256").update(value).digest("hex");
const once = {starts:1,uploads:1,finishes:1};

async function emulator(scenario:PageReelsScenario = "success", seed?:unknown) {
  const service = await startPageReelsEmulator(0,100000,seed,scenario);
  onTestFinished(service.close);
  return service;
}

function campaign(pageId = "102", clip:Buffer = bytes) {
  const folder = mkdtempSync(join(tmpdir(),"page-reels-"));
  const file = join(folder,"campaign.sqlite");
  const path = join(folder,"cut.mp4");
  let workspace = new Workspace(file);
  const operator = new Workspace(file);
  onTestFinished(() => {
    operator.close();
    workspace.close();
    rmSync(folder,{recursive:true,force:true});
  });
  const run = (command:string, input:unknown) => workspace.run(product,command,input);
  workspace.create({brief:{id:product,name:"Field Notes",description:"Audio walks",audience:"Venues",
    url:"https://field-notes.example/",markets:["Queens"],goals:["Pilot"],channels:["facebook"]}});
  run("account",{id:post.accountId,channel:"facebook",sender:"Studio",providerId:pageId,
    dailyCap:4,warmupDay:3,suspended:false,risk:0,linkFree:false});
  writeFileSync(path,clip);
  const asset = {id:post.asset,evidence:"Original rehearsal recording"};
  registerAsset(workspace,product,{id:post.asset,path,description:"Original market footage"});
  run("asset-review",{...asset,stage:"VideoScript"});
  run("asset-review",{...asset,stage:"VideoVoiceRender",safetyLintPass:true});
  const qa = () => run("asset-review",{...asset,stage:"VideoQa",qaApproved:true});
  const prepare = (value:unknown = post) => draftPageReel(workspace,product,value);
  function select() {
    const row = workspace.tables(product).actions.get(key);
    const selection = {id:key,fingerprint:row.fingerprint};
    const args = {...selection,path,intent:"rehearse"};
    return {
      selection,args,approve:()=>run("approve",{...selection,reviewer:"Page operator"}),
      send:(local?:PageReelTransport)=>publishPageReel(workspace,product,args,local),
      track:(local?:PageReelTransport)=>pageReelPublication(workspace,product,selection,local),
      action:()=>operator.tables(product).actions.get(key),
      evidence:()=>pageReelEvidence(operator,product,key),
    };
  }
  function approved() {
    qa();
    prepare();
    const selected = select();
    selected.approve();
    return selected;
  }
  const restart = () => { workspace.close(); workspace = new Workspace(file); };
  return {workspace,operator,run,qa,prepare,select,approved,restart,path};
}

function observe(origin:string, check:(method:string, path:string)=>void) {
  const event = channel("http.server.response.finish");
  const host = new URL(origin).host;
  let error:unknown;
  const listener = (message:unknown) => {
    if (!message || typeof message !== "object" || !("request" in message)) return;
    const req = message.request;
    if (!(req instanceof IncomingMessage) || req.headers.host !== host) return;
    try { check(req.method ?? "",req.url ?? ""); }
    catch (cause) { error = cause; }
  };
  event.subscribe(listener);
  onTestFinished(() => {
    event.unsubscribe(listener);
    if (error) throw new Error("Concurrent operator action failed",{cause:error});
  });
}

it("requires original footage, rights, creative QA, explicit approval, a due release and unchanged bytes before the first write",async() => {
  const service = await emulator();
  const c = campaign();
  expect(() => c.prepare()).toThrow();
  c.qa();
  for (const change of [
    {original:false},{original:undefined},{rights:""},{review:""},{asset:undefined},{provider:false},
    {target:"private"},{body:"@person"},{body:"a".repeat(5001)},{body:"secret=private"},{channel:"x"},
    {videoUrl:"https://example.invalid/a.mp4"},{token:"private"},{approved:true},{scenario:"success"},
  ]) expect(() => c.prepare({...post,...change})).toThrow();
  const future = c.workspace.now()+86400000;
  c.prepare({...post,dueAt:future});
  const job = c.select();
  await expect(job.send(service)).rejects.toThrow("approved");
  job.approve();
  await expect(job.send(service)).rejects.toThrow("pending schedule");
  c.run("advance",{milliseconds:86400001});
  for (const patch of [{intent:"publish"},{fingerprint:"stale"},{accountId:"other"},{original:true},{receipt:"123"}]) {
    await expect(publishPageReel(c.workspace,product,{...job.args,...patch},service)).rejects.toThrow();
  }
  for (const origin of ["https://example.invalid","http://localhost:8080",service.origin+"/",service.origin+"?key=value"]) {
    await expect(job.send({origin})).rejects.toThrow();
  }
  writeFileSync(c.path,Buffer.concat([bytes,Buffer.from([1])]));
  await expect(job.send(service)).rejects.toThrow("exact approved MP4");
  writeFileSync(c.path,bytes);
  expect(job.action().state).toEqual({phase:"Approved",attempts:0});
  expect(service.history()).toEqual([]);
  expect((await job.send(service)).state).toBe("confirmed");
  expect(service.requests()).toMatchObject(once);
});

it("sends the approved multi-chunk binary unchanged with a Unicode caption and refuses a header without a video track",async() => {
  const service = await emulator();
  function box(type:string, data:Buffer) {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(data.length+8);
    header.write(type,4,"latin1");
    return Buffer.concat([header,data]);
  }
  const media = box("mdat",Buffer.alloc(1024*1024+17,42));
  const partial = campaign("102",Buffer.concat([bytes,media])).approved();
  await expect(partial.send(service)).rejects.toThrow("video track");
  expect(partial.action().state.attempts).toBe(0);
  const handler = box("hdlr",Buffer.concat([Buffer.alloc(8),Buffer.from("vide")]));
  const clip = Buffer.concat([bytes,box("moov",box("trak",box("mdia",handler))),media]);
  const c = campaign("102",clip);
  const body = "Café at dawn + a market walk\nBread & flowers = Saturday.";
  c.qa();
  c.prepare({...post,body});
  const job = c.select();
  job.approve();
  const sent = await job.send(service);
  expect(sent.state).toBe("confirmed");
  expect(service.history()).toMatchObject([{size:clip.length,videoDigest:digest(clip),captionDigest:digest(body)}]);
  expect(service.requests()).toMatchObject(once);
});

it("commits pending evidence before every mutation and before readback, binds both hashes and attributes only lifetime Reel plays",async() => {
  const service = await emulator();
  const c = campaign();
  const job = c.approved();
  const progress:string[] = [];
  observe(service.origin,(method,path) => {
    if (method === "POST" || path.startsWith("/v27.0/100001?")) {
      const {attempt} = job.evidence();
      progress.push([attempt.phase,attempt.videoId ?? "-",job.action().state.phase].join("/"));
    }
  });
  const sent = await job.send(service);
  expect(progress).toEqual(["starting/-/Reserved","uploading/100001/Reserved","finishing/100001/Reserved","acknowledged/100001/Reserved"]);
  expect(sent.action).toMatchObject({state:{phase:"Confirmed",attempts:1},receipt:"page-reel:100001"});
  expect(sent.metrics).toEqual({metric:"blue_reels_play_count",period:"lifetime",excludesReplays:true,available:true,plays:83});
  expect(job.evidence().latest).toMatchObject({receipt:sent.action.receipt,plays:83,fingerprint:job.selection.fingerprint});
  const storage = pageReelStorage(c.workspace.store,product);
  expect(() => requirePageReelReceipt(storage,job.action(),"page-reel:100001")).not.toThrow();
  expect(() => requirePageReelReceipt(storage,job.action(),"page-reel:100002")).toThrow();
  expect(c.workspace.tables(product).video.find(key)).toBeUndefined();
  expect(service.history()).toMatchObject([{id:"100001",size:bytes.length,videoDigest:digest(bytes),
    captionDigest:digest(post.body),lookups:1,insightReads:1}]);
  expect(service.requests()).toEqual({accounts:4,...once,lookups:1,insights:1});
  const other = await emulator("success",service.snapshot());
  await expect(job.track(other)).rejects.toThrow("original");
  await expect(pageReelPublication(c.workspace,product,{...job.selection,fingerprint:"other"},service)).rejects.toThrow();
  await expect(pageReelPublication(c.workspace,product,{...job.selection,receipt:"page-reel:100001"},service)).rejects.toThrow();
  c.run("advance",{milliseconds:60000});
  expect((await job.track(service)).metrics.plays).toBe(83);
  await expect(job.send(service)).rejects.toThrow();
  expect(service.requests()).toMatchObject({...once,lookups:2,insights:2});
  expect(c.workspace.store.activity(product).filter(row => row.collection === "page-reel-sample")).toHaveLength(2);
});

it.each(["delayed","ready-later","late-insights"] as const)("reopens a private %s rehearsal and verifies the same ID without the file or a second finish",async scenario => {
  const c = campaign();
  const job = c.approved();
  const sent = await job.send({scenario});
  expect(sent.state).toBe("uncertain");
  expect(sent.action.pendingReceipt).toMatch(/^upload:page-reel:acknowledged:[1-9]\d*:[a-f0-9]{64}$/);
  const {attempt} = job.evidence();
  expect(attempt.pendingReceipt).toBe(sent.action.pendingReceipt);
  const saved = c.operator.tables(product).simulation.get(key);
  const serialized = JSON.stringify([saved,attempt]);
  for (const hidden of [post.body,bytes.toString("base64"),"127.0.0.1","rehearsal-page-reels","Bearer","OAuth"]) {
    expect(serialized).not.toContain(hidden);
  }
  rmSync(c.path);
  c.restart();
  c.run("lockdown",{reviewer:"Operator",reason:"Pause distribution"});
  const recovered = await job.track();
  expect(recovered.action).toMatchObject({state:{phase:"Confirmed",attempts:1},receipt:"page-reel:"+attempt.videoId});
  expect(recovered.metrics.plays).toBe(83);
  expect(c.operator.tables(product).simulation.get(key).state).toMatchObject({
    sequence:Number(attempt.videoId),jobs:[{id:attempt.videoId,lookups:2,insightReads:scenario === "late-insights" ? 2 : 1}],
  });
  await expect(job.send()).rejects.toThrow("approved");
});

it.each([
  ["failed-start","starting",0,0],["lost-start","starting",0,0],["ambiguous-start","starting",0,0],
  ["wrong-upload-url","started",0,0],["failed-upload","uploading",1,0],["lost-upload","uploading",1,0],
  ["foreign-upload-url","started",0,0],["redirect-upload","uploading",1,0],["duplicate-finish","finishing",1,1],
  ["failed-finish","finishing",1,1],["lost-finish","finishing",1,1],["ambiguous-finish","finishing",1,1],
] as const)("keeps %s pending through restart and read-only tracking, even when the provider committed",async (scenario,phase,uploads,finishes) => {
  const service = await emulator(scenario);
  const c = campaign();
  const job = c.approved();
  const sent = await job.send(service);
  expect(sent.action.state).toEqual({phase:"Uncertain",attempts:1});
  expect(sent.action.pendingReceipt).toMatch(new RegExp("^upload:page-reel:"+phase+":"));
  expect(job.evidence().attempt.videoId).toBe(phase === "starting" ? undefined : "100001");
  expect(sent.text).toMatch(/do not resubmit/i);
  c.restart();
  expect((await job.track(service)).state).toBe("uncertain");
  expect((await job.track(service)).metrics.plays).toBeNull();
  await expect(job.send(service)).rejects.toThrow();
  expect(service.requests()).toMatchObject({starts:1,uploads,finishes,insights:0});
  expect(job.action().receipt).toBeUndefined();
  expect(job.evidence().latest).toBeUndefined();
  if (scenario === "lost-finish" || scenario === "ambiguous-finish" || scenario === "duplicate-finish") {
    expect(job.evidence().attempt.createdAt).toBeGreaterThan(0);
    expect(() => requirePageReelReceipt(pageReelStorage(c.operator.store,product),job.action(),"page-reel:100001")).toThrow();
    expect(service.history()).toMatchObject([{lookups:2,insightReads:0}]);
  }
});

it.each([
  ["wrong-owner",0,0],["non-page",0,0],["switched",1,0],["switched-after-upload",1,1],
] as const)("checks the Page grant before every write under %s",async (scenario,starts,uploads) => {
  const service = await emulator(scenario);
  const job = campaign().approved();
  expect((await job.send(service)).state).toBe("uncertain");
  expect((await job.track(service)).state).toBe("uncertain");
  expect(service.requests()).toMatchObject({starts,uploads,finishes:0,insights:0});
  expect(job.action().receipt).toBeUndefined();
});

it.each(["pending","ready-only","failed","unknown","unpublished","conflicting-status","wrong-id","wrong-account","wrong-caption",
  "wrong-video","stale","future","missing-insights","duplicate-insights","wrong-insights","generic-views","negative-plays"] as const)(
  "refuses %s as publication evidence and records no engagement",async scenario => {
    const service = await emulator(scenario);
    const job = campaign().approved();
    expect((await job.send(service)).state).toBe("uncertain");
    expect((await job.track(service)).metrics).toMatchObject({available:false,plays:null});
    expect(job.evidence().latest).toBeUndefined();
    expect(job.action()).toMatchObject({state:{phase:"Uncertain",attempts:1}});
    expect(job.action().receipt).toBeUndefined();
    expect(service.requests()).toMatchObject(once);
    if (!scenario.endsWith("insights") && scenario !== "generic-views" && scenario !== "negative-plays") expect(service.requests().insights).toBe(0);
    else expect(job.evidence().attempt.createdAt).toBeGreaterThan(0);
  },
);

// spec/engine/index.md, "Story: Produce and track marketing videos"
it("preserves an observed zero as an available lifetime play count",async() => {
  const job = campaign().approved();
  const sent = await job.send({scenario:"zero-insights"});
  expect(sent.state).toBe("confirmed");
  expect(sent.metrics).toMatchObject({plays:0,available:true});
  expect(job.evidence().latest?.plays).toBe(0);
});

it("preserves the last observation and confirmed receipt when access to plays later disappears",async() => {
  const job = campaign().approved();
  const sent = await job.send({scenario:"revoked-insights"});
  const first = job.evidence().latest;
  expect(first?.plays).toBe(83);
  const refresh = await job.track();
  expect(refresh.state).toBe("confirmed");
  expect(refresh.action.receipt).toBe(sent.action.receipt);
  expect(refresh.metrics).toMatchObject({available:false,plays:null});
  expect(job.evidence().latest).toEqual(first);
});

it.each([
  ["before-start","GET","/v27.0/me",0,0],
  ["after-start","POST","/v27.0/me/video_reels",1,0],
  ["after-upload","POST","/video-upload/v27.0/100001",1,1],
] as const)("a second operator's stop and immediate resume %s still invalidates this flight",async (_step,method,path,starts,uploads) => {
  const c = campaign();
  const job = c.approved();
  const service = await emulator();
  let fired = false;
  observe(service.origin,(verb,url) => {
    if (fired || verb !== method || url.split("?")[0] !== path) return;
    fired = true;
    const stop = {reviewer:"Other operator",reason:"Inspect media"};
    c.operator.run(product,"lockdown",stop);
    c.operator.run(product,"unlock",stop);
  });
  const result = await job.send(service);
  expect(fired).toBe(true);
  expect(result.state).toBe("uncertain");
  expect(job.evidence().attempt.hold).toBe(true);
  expect(job.action().state).toEqual({phase:"Uncertain",attempts:1});
  expect((await job.track(service)).state).toBe("uncertain");
  await expect(job.send(service)).rejects.toThrow();
  expect(service.requests()).toMatchObject({starts,uploads,finishes:0,lookups:0});
  expect(job.action().receipt).toBeUndefined();
});

it("rechecks the approved file at finish when QA is withdrawn during the last Page lookup",async() => {
  const c = campaign();
  const job = c.approved();
  const service = await emulator();
  let reads = 0;
  observe(service.origin,(_,url) => {
    if (url.startsWith("/v27.0/me?") && ++reads === 3) {
      c.operator.run(product,"asset-review",{id:post.asset,stage:"VideoQa",qaApproved:false,evidence:"Hold cut"});
    }
  });
  expect((await job.send(service)).state).toBe("uncertain");
  expect(reads).toBe(3);
  expect(service.requests()).toMatchObject({starts:1,uploads:1,finishes:0});
  expect(job.evidence().attempt).toMatchObject({hold:true,videoId:"100001"});
});

it("recovers an acknowledged claim after a real ledger interruption only after the active flight expires",async() => {
  const c = campaign();
  const job = c.approved();
  const service = await emulator();
  let interrupted = false;
  observe(service.origin,(_,url) => {
    if (!interrupted && url.startsWith("/v27.0/100001?")) {
      interrupted = true;
      c.restart();
    }
  });
  await expect(job.send(service)).rejects.toThrow();
  expect(interrupted).toBe(true);
  expect(job.action().state).toEqual({phase:"Reserved",attempts:1});
  expect(job.evidence().attempt).toMatchObject({phase:"acknowledged",videoId:"100001"});
  await expect(job.track(service)).rejects.toThrow("flight ends");
  await expect(job.send(service)).rejects.toThrow();
  c.run("advance",{milliseconds:600001});
  expect((await job.track(service)).action.receipt).toBe("page-reel:100001");
  expect(service.requests()).toMatchObject({...once,lookups:2});
});

it("allows one claimant and rejects a mismatched numeric Page before an upload",async() => {
  const service = await emulator();
  const other = campaign("909").approved();
  expect((await other.send(service)).state).toBe("uncertain");
  expect(service.requests().starts).toBe(0);
  const job = campaign().approved();
  const results = await Promise.allSettled([job.send(service),job.send(service)]);
  expect(results.filter(item => item.status === "fulfilled")).toHaveLength(1);
  expect(job.action().state).toEqual({phase:"Confirmed",attempts:1});
  expect(service.requests()).toMatchObject(once);
});

it("rejects corrupt snapshots and repeated or out-of-order writes at the real HTTP boundary",async() => {
  const service = await emulator();
  const path = "/v27.0/me/video_reels";
  const upload = "/video-upload/v27.0/100001";
  const start = "upload_phase=start";
  const finish = new URLSearchParams({video_id:"100001",upload_phase:"finish",video_state:"PUBLISHED",description:post.body}).toString();
  async function send(route:string, body:string|Uint8Array<ArrayBuffer>, patch:Record<string,string> = {}) {
    const headers:Record<string,string> = typeof body === "string" ?
      {authorization:"Bearer rehearsal-page-reels","content-type":"application/x-www-form-urlencoded"} :
      {authorization:"OAuth rehearsal-page-reels","content-type":"application/octet-stream",file_size:String(bytes.length),offset:"0"};
    const res = await fetch(service.origin+route,{method:"POST",headers:{...headers,...patch},redirect:"error",body});
    await res.body?.cancel();
    return res.status;
  }
  expect(await send(path,start,{authorization:"Bearer unknown"})).toBe(401);
  expect(await send(path,start,{origin:"https://example.invalid"})).toBe(400);
  expect(await send(path,start+"&"+start)).toBe(400);
  expect(await send(path,start)).toBe(200);
  expect(await send(path,finish)).toBe(400);
  expect(await send(upload,bytes,{offset:"1"})).toBe(400);
  expect(await send(upload,bytes,{file_size:"25"})).toBe(400);
  expect(await send(upload,bytes,{authorization:"Bearer rehearsal-page-reels"})).toBe(401);
  expect(await send(upload,bytes)).toBe(200);
  expect(await send(upload,bytes)).toBe(400);
  expect(await send(path,finish.replace("PUBLISHED","DRAFT"))).toBe(400);
  expect(await send(path,finish)).toBe(200);
  expect(await send(path,finish)).toBe(400);
  const saved = service.snapshot();
  const [job] = saved.jobs;
  const restored = await emulator("success",saved);
  expect(restored.snapshot()).toEqual(saved);
  for (const patch of [{sequence:0},{jobs:[job,job]},{token:"private"},{jobs:[{...job,caption:post.body}]},
    {jobs:[{...job,videoDigest:"bad"}]},{jobs:[{...job,insightReads:1}]}]) {
    await expect(startPageReelsEmulator(0,100000,{...saved,...patch})).rejects.toThrow("Invalid Page Reels");
  }
});

// spec/engine/index.md, "Story: Produce and track marketing videos"
it("tracks one scheduled original Page Reel through the same release plan without counting plays as views",async () => {
  const c = campaign();
  c.qa();
  const w = c.workspace;
  const {asset,campaign:campaignId,source,rights,review,body,accountId} = post;
  const dueAt = w.now()+120000;
  const plan = {asset,path:c.path,campaign:campaignId,source,rights,review,
    posts:[{id:key,body,dueAt,accountId,channel:"facebook",original:true}]};
  const {preview} = releasePlan(w,product,plan);
  expect(() => releasePlan(w,product,{...plan,posts:[{...plan.posts[0],original:false}],preview})).toThrow();
  const draft = releasePlan(w,product,{...plan,preview}).posts[0];
  const selection = {id:key,fingerprint:draft.fingerprint};
  c.run("approve",{...selection,reviewer:"Page operator"});
  const batch = {items:[{...selection,intent:"rehearse",path:c.path}]};
  await expect(deliver(w,product,batch.items[0])).rejects.toThrow("schedule");
  c.run("advance",{milliseconds:180000});
  expect((await runDue(w,product,batch)).results).toMatchObject([{id:key,status:"Confirmed"}]);
  const tables = w.tables(product);
  expect(tables.video.list()).toHaveLength(0);
  expect(tables.pageReels.latest.get(key)).toMatchObject({plays:83});
  expect(c.run("status",{})).toMatchObject({channels:[{latestVideo:{views:null,plays:83}}]});
  c.run("advance",{milliseconds:60000});
  const tracked = await trackPosts(w,product,{items:[selection]});
  expect(tracked.updates).toMatchObject([{state:"verified",metrics:{plays:83,excludesReplays:true}}]);
  expect(tables.pageReels.samples.list()).toHaveLength(2);
  const report = creativeReport(tables,w.now(),{channel:"facebook"});
  const text = JSON.stringify(report.creatives);
  expect(text).toContain("blue_reels_play_count");
  expect(text).toContain('"plays":83');
  expect(tables.actions.get(key).state.attempts).toBe(1);
  await expect(syncSocial(w,product,{...selection,postId:"900",reviewer:"Operator"})).rejects.toThrow();
});

it("requires the acknowledged Reel record for ordinary reconciliation and leaves a dropped acknowledgement held",async () => {
  const c = campaign();
  const job = c.approved();
  const service = await emulator("ready-only");
  const result = await deliver(c.workspace,product,job.args,{pageReels:service});
  expect(result.action.state).toMatchObject({phase:"Uncertain",attempts:1});
  expect(() => c.run("reconcile",{id:key,outcome:"confirmed",reviewer:"Operator",evidence:"page-reel:100001"})).toThrow();
  expect(job.action().state.phase).toBe("Uncertain");
});
