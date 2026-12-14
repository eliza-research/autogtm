// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { channel as diagnostic } from "node:diagnostics_channel";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema as S } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { registerAsset } from "../src/assets.ts";
import { startCommunityEmulator } from "../src/community.ts";
import { conversations } from "../src/conversations.ts";
import { deliver, finishUpload, syncSocial } from "../src/delivery.ts";
import { Workspace } from "../src/engine.ts";
import { startOrganic } from "../src/organic.ts";
import { pinsExample } from "../src/pins.ts";
import { linkedinExample } from "../src/professional.ts";
import { publishSocial, socialExamples, startSocialEmulator, xVideoExample } from "../src/social.ts";
import { threadsExample } from "../src/threads.ts";

const examples = {...socialExamples,threads:threadsExample,linkedin:linkedinExample,pinterest:pinsExample};
const product = "notes";
const reason = {reason:"Review this launch"};
const stop = {...reason,reviewer:"Second operator"};
const release = {id:"opening"};

async function setup(channel:keyof typeof examples,options:{instagram?:string;x?:string;device?:boolean}={}) {
  const folder = mkdtempSync(join(tmpdir(),"social-flight-"));
  const file = join(folder,"campaign.sqlite");
  const primary = new Workspace(file);
  const operator = new Workspace(file);
  const service = options.instagram || options.x ? await startSocialEmulator(0,100000,undefined,options.instagram,options.x)
    : await startOrganic(channel,100000);
  let closed = false;
  const disconnect = () => {primary.close();closed=true;};
  onTestFinished(async () => {
    await service.close();
    operator.close();
    if (!closed) primary.close();
    rmSync(folder,{recursive:true,force:true});
  });
  const run = (command:string,value:unknown) => primary.run(product,command,value);
  const change = (command:string,value:unknown) => operator.run(product,command,value);
  const account = {id:"studio",channel,sender:"Studio",providerId:examples[channel].accountId,
    dailyCap:6,warmupDay:4,suspended:false,linkFree:false,risk:0,...(options.device ? {device:true} : {})};
  primary.create({brief:{id:product,name:"Field Notes",description:"Sound walks",audience:"Venues",
    url:pinsExample.link,markets:["Queens"],goals:["Pilot"],channels:[channel]}});
  run("account",account);
  const image = channel === "pinterest";
  const video = ["x","youtube","tiktok","instagram"].includes(channel);
  const path = join(folder,image ? "still.png" : "cut.mp4");
  const fileInput = image || video ? {path} : {};
  let digest = "";
  if (image || video) {
    writeFileSync(path,Buffer.from(image ? pinsExample.imageBase64 : xVideoExample.videoBase64,"base64"));
    digest = registerAsset(primary,product,{id:"creative",path,description:"Reviewed rehearsal"}).digest;
    const review = {id:"creative",evidence:"Studio original"};
    if (video) {
      run("asset-review",{...review,stage:"VideoScript"});
      run("asset-review",{...review,stage:"VideoVoiceRender",safetyLintPass:true});
    }
    run("asset-review",{...review,stage:"VideoQa",safetyLintPass:true,qaApproved:true});
  }
  run("draft",{
    ...release,accountId:account.id,channel,kind:"post",provider:true,campaign:"launch",source:pinsExample.link,
    target:image ? pinsExample.boardId : channel === "youtube" ? "unlisted" : channel === "tiktok" ? "creator-inbox" : "public",
    body:"Workshop doors open on Saturday.",review:"Reviewed copy",rights:"Original studio material",
    ...(image || video ? {asset:"creative"} : {}),...(image || channel === "x" ? {original:true} : {}),
    ...(image ? {subject:pinsExample.title,altText:pinsExample.altText,link:pinsExample.link} : {}),
    ...(channel === "youtube" ? {subject:"Workshop opening",madeForKids:false,privacy:"unlisted",synthetic:true} : {}),
    ...(channel === "instagram" ? {videoUrl:"https://media.example.com/"+digest+".mp4"} : {}),
  });
  const tables = primary.tables(product);
  const input = {...release,fingerprint:tables.actions.get(release.id).fingerprint};
  run("approve",{...input,reviewer:"Rehearsal operator"});
  const args = {...input,...fileInput,intent:"rehearse"};
  const send = () => deliver(primary,product,args,{social:service});
  return {primary,operator,account,change,service,send,run,tables,args,disconnect};
}

function interrupt(origin:string, trigger:string, act:()=>void, occurrence=1) {
  const event = diagnostic("http.server.response.finish");
  const host = new URL(origin).host;
  const observed:string[] = [];
  let fired = 0;
  let error:unknown;
  const listener = (message:unknown) => {
    if (!message || typeof message !== "object" || !("request" in message)) return;
    const req = message.request;
    if (!(req instanceof IncomingMessage) || req.headers.host !== host || !req.url) return;
    const path = req.method+" "+req.url.split("?")[0];
    observed.push(path);
    if (path === trigger && --occurrence === 0) {
      fired = observed.length;
      try { act(); } catch (cause) { error = cause; }
    }
  };
  event.subscribe(listener);
  onTestFinished(() => { event.unsubscribe(listener); });
  return () => {
    if (error) throw new Error("Concurrent operator action failed", { cause: error });
    expect(fired).toBeGreaterThan(0);
    expect(observed.slice(fired).filter(row => !row.startsWith("GET "))).toEqual([]);
    return observed;
  };
}

test.each([
  ["x","POST /2/media/upload/initialize","Uncertain"],
  ["x","POST /2/media/upload/100001/append","Uncertain"],
  ["x","GET /2/media/upload","Uncertain"],
  ["instagram","GET /v27.0/100001","Uncertain"],
  ["threads","GET /v1.0/100001","Uncertain"],
  ["youtube","POST /upload/youtube/v3/videos","Uncertain"],
  ["tiktok","POST /v2/post/publish/inbox/video/init/","Uncertain"],
  ["linkedin","GET /rest/posts","Cancelled"],
  ["pinterest","GET /v5/boards/501","Cancelled"],
  ["facebook","GET /v27.0/me","Cancelled"],
] as const)("a second workspace stops %s immediately after %s",async (channel,route,phase) => {
  const {operator,service,change,send,tables} = await setup(channel);
  const verify = interrupt(service.origin,route,() => {
    if (operator.tables(product).actions.get(release.id).state.phase !== "Reserved") throw new Error("Expected active delivery");
    change("lockdown",stop);
  });
  const {action} = await send();
  verify();
  expect(action.state).toMatchObject({phase,attempts:1});
  expect(action.receipt).toBeUndefined();
  expect(action.result).toContain("Social write stopped");
  if (channel === "x") expect(action.pendingReceipt).toMatch(/^upload:x:(partial|processing):/);
  if (channel === "threads" || channel === "instagram") expect(action.pendingReceipt).toBe("container:100001");
  expect(tables.control.get("lockdown").locked).toBe(true);
  change("unlock",stop);
  await expect(send()).rejects.toThrow();
  expect(tables.actions.get(release.id).state.attempts).toBe(1);
  verify();
});

test.each(["pause","resume","challenge","resolve","suspend","risk","expiry","revoke"])(
  "checks the last X account read before post creation after %s",async action => {
    const {primary,account,service,change,send,tables} = await setup("x");
    const verify = interrupt(service.origin,"GET /2/users/me",() => {
      if (action === "pause" || action === "resume") change("pause",reason);
      if (action === "resume") change("resume",reason);
      const event = {id:account.id,evidence:"Account review"};
      if (action === "challenge" || action === "resolve") change("challenge",event);
      if (action === "resolve") change("resolve",event);
      if (action === "suspend") change("account",{...account,suspended:true});
      if (action === "risk") change("account",{...account,risk:50});
      if (action === "expiry") change("advance",{milliseconds:600000});
      if (action === "revoke") change("asset-review",{id:"creative",stage:"VideoQa",qaApproved:false,evidence:"Correction needed"});
    },2);
    const result = await send();
    const observed = verify();
    expect(observed).toContain("POST /2/media/upload/100001/finalize");
    expect(observed).not.toContain("POST /2/tweets");
    expect(result.action).toMatchObject({state:{phase:"Uncertain",attempts:1}});
    expect(result.action.pendingReceipt).toMatch(/^upload:x:processing:/);
    expect(tables.video.find(release.id)).toBeUndefined();
    if (action === "pause") {
      await expect(syncSocial(primary,product,release,service)).rejects.toThrow("No post creation attempted");
      expect(verify().filter(row => row === "GET /2/media/upload")).toHaveLength(2);
    }
    expect(tables.actions.get(release.id).receipt).toBeUndefined();
  },
);

test("retains an issued post and permits receipt verification during lockdown without another write",async () => {
  const {primary,service,change,send,tables} = await setup("x");
  const verify = interrupt(service.origin,"POST /2/tweets",() => change("lockdown",stop));
  const {action} = await send();
  expect(action.state.phase).toBe("Confirmed");
  expect(tables.control.get("lockdown").locked).toBe(true);
  expect(await syncSocial(primary,product,release,service)).toMatchObject({views:67});
  expect(verify().filter(row => row === "POST /2/tweets")).toHaveLength(1);
});

test("stops an explicit local creator publish until the operator reopens the product",async () => {
  const {primary,change,args,tables} = await setup("youtube");
  const {action} = await deliver(primary,product,args);
  expect(action.pendingReceipt).toMatch(/^upload:/);
  change("pause",reason);
  await expect(finishUpload(primary,product,release)).rejects.toThrow("Social write stopped");
  expect(tables.actions.get(release.id).state.phase).toBe("Uncertain");
  change("resume",reason);
  await expect(finishUpload(primary,product,release)).resolves.toMatchObject({views:83});
  expect(tables.actions.get(release.id).state.attempts).toBe(1);
});

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
test("a stop during a community refresh prevents the reply and keeps opt-out evidence visible",async () => {
  const {primary,change,run,send} = await setup("instagram");
  expect((await send()).action.state.phase).toBe("Confirmed");
  const server = await startCommunityEmulator();
  onTestFinished(server.close);
  const api = conversations(primary,product,server);
  const parent = {postId:release.id};
  await api.seed(parent);
  const [question] = (await api.pull(parent)).comments;
  const {action} = api.draft({...parent,key:question.key,digest:question.digest,id:"answer",text:"We open at noon on Saturday."});
  const selected = {id:action.packet.id,fingerprint:action.fingerprint};
  run("approve",{...selected,reviewer:"Moderator"});
  const verify = interrupt(server.origin,"GET /v27.0/100002/comments",() => change("lockdown",stop));
  const result = await api.release(selected);
  verify();
  expect(result.outcome.state).not.toBe("confirmed");
  expect(server.replies()).toHaveLength(0);
  expect(api.inbox(parent).comments).toEqual(expect.arrayContaining([expect.objectContaining({blocked:true})]));
});

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
test.each([
  ["x","GET /2/tweets/100002",67],
  ["instagram","GET /v27.0/100002",83],
] as const)("persists the %s acknowledgement before verification, survives a closed sender and finishes only after lease expiry",async (channel,route,views) => {
  const {disconnect,operator,send,service,change,args} = await setup(channel);
  const tables = operator.tables(product);
  const verify = interrupt(service.origin,route,disconnect);
  await expect(send()).rejects.toThrow();
  verify();
  const row = tables.actions.get(release.id);
  expect(row).toMatchObject({state:{phase:"Reserved",attempts:1},providerStage:"candidate"});
  expect(row.pendingReceipt).toMatch(channel === "x" ? /^upload:x:check:100002:/ : /^container:100001:media:100002$/);
  expect(row.receipt).toBeUndefined();
  expect(tables.simulation.get(release.id).originHash).toBeTruthy();
  await expect(syncSocial(operator,product,release,service)).rejects.toThrow("active execution");
  change("advance",{milliseconds:600001});
  const operatorInput = {...release,postId:"100003",fingerprint:args.fingerprint,reviewer:"Reviewer"};
  await expect(syncSocial(operator,product,operatorInput,service)).rejects.toThrow();
  expect(() => change("reconcile",{...release,outcome:"confirmed",evidence:"100002",reviewer:"Reviewer"})).toThrow("social-metrics");
  expect(tables.actions.get(release.id).state.phase).toBe("Reserved");
  expect(await syncSocial(operator,product,release,service)).toMatchObject({views});
  expect(tables.actions.get(release.id).state).toEqual({phase:"Confirmed",attempts:1});
  expect(tables.actions.get(release.id).pendingReceipt).toBeUndefined();
  verify();
});

test("expiry of an upload-only reservation never supplies a post receipt",async () => {
  const {disconnect,operator,send,service,change} = await setup("instagram");
  const verify = interrupt(service.origin,"GET /v27.0/100001",disconnect);
  await expect(send()).rejects.toThrow();
  change("advance",{milliseconds:600001});
  await expect(syncSocial(operator,product,release,service)).rejects.toThrow("No publication attempted");
  const row = operator.tables(product).actions.get(release.id);
  expect(row).toMatchObject({state:{phase:"Reserved"},providerStage:"upload",pendingReceipt:"container:100001"});
  expect(row.receipt).toBeUndefined();
  verify();
});

// spec/engine/index.md, "Story: Lease a healthy account and resolve takeover"
test.each(["status-auth","read-auth"])("keeps the account challenged separately from the %s pending receipt",async scenario => {
  const {primary,send,tables,account,change,service} = await setup("instagram",{instagram:scenario});
  const {action} = await send();
  expect(action.state.phase).toBe("Uncertain");
  expect(action.pendingReceipt).toMatch(/^container:100001/);
  expect(tables.accounts.get(account.id).takeover).toBe(true);
  await expect(syncSocial(primary,product,release,service)).rejects.toThrow("healthy connected service");
  if (scenario === "status-auth") {
    change("reconcile",{...release,reviewer:"Studio",outcome:"cancelled",evidence:"Checked container and no publication"});
    expect(tables.accounts.get(account.id).takeover).toBe(true);
  }
  change("resolve",{id:account.id,evidence:"Access restored by account owner"});
  if (scenario === "read-auth") {
    expect(action.providerStage).toBe("candidate");
    await expect(syncSocial(primary,product,release,service)).resolves.toMatchObject({views:83});
  }
  expect(tables.accounts.get(account.id).takeover).toBe(false);
});

test("distinguishes a failed Instagram status read from a published Reel missing a reliable acknowledgement",async () => {
  for (const scenario of ["status-offline","ambiguous"]) {
    const {primary,send,service,args,tables} = await setup("instagram",{instagram:scenario});
    const {action} = await send();
    expect(action.pendingReceipt).toBe("container:100001");
    const input = {...release,postId:"100002",reviewer:"Owner",fingerprint:args.fingerprint};
    if (scenario === "status-offline") {
      expect(action.providerStage).toBe("upload");
      expect(action.result).toContain("No publication attempted");
      await expect(syncSocial(primary,product,release,service)).rejects.toThrow("No publication attempted");
      await expect(syncSocial(primary,product,input,service)).rejects.toThrow();
      expect(tables.actions.get(release.id).receipt).toBeUndefined();
    } else {
      expect(action.providerStage).toBe("publishing");
      expect(action.result).toContain("may have succeeded");
      await expect(syncSocial(primary,product,release,service)).rejects.toThrow("published media ID");
      await expect(syncSocial(primary,product,{...input,postId:"100003"},service)).rejects.toThrow();
      await expect(syncSocial(primary,product,input,service)).resolves.toMatchObject({views:83});
      expect(tables.actions.get(release.id)).toMatchObject({receipt:"100002",state:{phase:"Confirmed",attempts:1}});
    }
  }
});

test("a lost X create acknowledgement can only bind the reviewed post with the original video key",async () => {
  const {primary,send,service,run,args,tables} = await setup("x",{x:"lost-post"});
  const {action} = await send();
  expect(action.pendingReceipt).toMatch(/^upload:x:uncertain:/);
  expect(action.providerStage).toBe("publishing");
  const owner = {...release,postId:"100002",reviewer:"Studio owner",fingerprint:args.fingerprint};
  expect(() => run("reconcile",{...release,outcome:"confirmed",reviewer:owner.reviewer,evidence:owner.postId})).toThrow("social-metrics");
  await publishSocial({...xVideoExample,text:action.packet.body},service);
  const verify = interrupt(service.origin,"GET /2/tweets/100004",() => {});
  await expect(syncSocial(primary,product,{...owner,fingerprint:"changed"},service)).rejects.toThrow();
  await expect(syncSocial(primary,product,{...owner,postId:"100004",assetHash:xVideoExample.assetHash},service)).rejects.toThrow();
  await expect(syncSocial(primary,product,owner,service)).resolves.toMatchObject({views:67});
  expect(tables.actions.get(release.id).receipt).toMatch(/^xvideo:100002:13_100001:/);
  expect(tables.actions.get(release.id).mediaAttestation).toBeUndefined();
  await expect(syncSocial(primary,product,release,service)).resolves.toMatchObject({views:67});
  verify();
});

test("a separately uploaded X original requires a digest attestation and remains trackable under its observed key",async () => {
  const {primary,change,service,send,args,tables} = await setup("x");
  const held = interrupt(service.origin,"GET /2/media/upload",() => change("pause",reason));
  const {action} = await send();
  held();
  expect(action.providerStage).toBe("upload");
  change("resume",reason);
  const owner = await publishSocial({...xVideoExample,text:action.packet.body},service);
  expect(owner.receipt).toMatch(/^xvideo:100003:13_100002:/);
  const input = {...release,fingerprint:args.fingerprint,reviewer:"Verified in studio",postId:"100003"};
  await expect(syncSocial(primary,product,input,service)).rejects.toThrow();
  await expect(syncSocial(primary,product,{...input,assetHash:"e".repeat(64)},service)).rejects.toThrow();
  const result = await syncSocial(primary,product,{...input,assetHash:xVideoExample.assetHash},service);
  expect(result).toMatchObject({views:67,verification:"human-attested"});
  expect(tables.actions.get(release.id)).toMatchObject({receipt:owner.receipt,
    mediaAttestation:{reviewer:input.reviewer,assetHash:xVideoExample.assetHash},state:{phase:"Confirmed",attempts:1}});
  await expect(syncSocial(primary,product,release,service)).resolves.toMatchObject({views:67,verification:"human-attested"});
});

// spec/engine/index.md, "Story: Lease a healthy account and resolve takeover"
test.each(["youtube","tiktok"] as const)("device-bound %s creator completion rechecks the holder and fresh telemetry after resume",async channel => {
  const {primary,run,args,change,account,tables} = await setup(channel,{device:true});
  const lease = {id:account.id,worker:"desk",seconds:300,battery:55,temperature:22,online:true,voip:false};
  const {token} = S.decodeUnknownSync(S.Struct({token:S.String}))(run("lease",lease));
  const reading = {worker:lease.worker,token,battery:55,temperature:22,online:true,observed:primary.now()};
  const {action} = await deliver(primary,product,{...args,reading});
  expect(action.state.phase).toBe("Uncertain");
  change("pause",reason);
  await expect(finishUpload(primary,product,{...release,reading})).rejects.toThrow();
  change("advance",{milliseconds:35000});
  change("resume",reason);
  await expect(finishUpload(primary,product,release)).rejects.toThrow();
  await expect(finishUpload(primary,product,{...release,reading})).rejects.toThrow();
  const current = {...reading,observed:primary.now()};
  await expect(finishUpload(primary,product,{...release,reading:{...current,token:"wrong"}})).rejects.toThrow();
  await expect(finishUpload(primary,product,{...release,reading:current})).resolves.toMatchObject({views:83});
  expect(tables.actions.get(release.id).state).toEqual({phase:"Confirmed",attempts:1});
  expect(tables.devices.get(account.id).used).toBe(1);
});
