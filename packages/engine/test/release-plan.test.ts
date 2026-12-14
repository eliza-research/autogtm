// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
// spec/engine/index.md, "Story: Produce and track marketing videos"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema as S } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { registerAsset } from "../src/assets.ts";
import { finishUpload, syncSocial } from "../src/delivery.ts";
import { Workspace } from "../src/engine.ts";
import { releasePlan, trackPosts } from "../src/release-plan.ts";
import { runDue } from "../src/schedule.ts";
import { socialExamples, startSocialEmulator } from "../src/social.ts";

const product = "field-notes";
const example = (path:string):unknown => JSON.parse(readFileSync(new URL("../../../examples/"+path+".json",import.meta.url),"utf8"));

function setup() {
  const dir = mkdtempSync(join(tmpdir(),"gtm-release-"));
  const file = join(dir,"ledger.sqlite");
  const path = join(dir,"cut.mp4");
  const w = new Workspace(file);
  onTestFinished(() => { w.close(); rmSync(dir,{recursive:true,force:true}); });
  w.create(example("launch/product"));
  const run = (cmd:string, value:unknown) => w.run(product,cmd,value);
  for (const channel of ["instagram","youtube","tiktok","x"] as const) {
    run("account",{id:channel,channel,sender:"studio-"+channel,providerId:socialExamples[channel].accountId,
      dailyCap:5,warmupDay:7,risk:0,linkFree:true,suspended:false});
  }
  writeFileSync(path,Buffer.from(socialExamples.youtube.videoBase64,"base64"));
  const {digest} = registerAsset(w,product,{id:"reel",path,description:"Demo cut"});
  const raw = S.decodeUnknownSync(S.JsonObject)(example("video/release"));
  const spec = S.decodeUnknownSync(S.Struct({posts:S.Array(S.JsonObject)}))(raw);
  const dueAt = w.now()+300000;
  const posts = spec.posts.map(row => ({ ...row, dueAt, ...(row.channel === "instagram" ? {videoUrl:"https://media.example.com/"+digest+".mp4"} : {}) }));
  const input = {...raw,path,posts};
  const plan = (data:unknown) => releasePlan(w,product,data);
  const review = () => {
    for (const next of [{stage:"VideoScript"},{stage:"VideoVoiceRender",safetyLintPass:true},{stage:"VideoQa",qaApproved:true}]) {
      run("asset-review",{id:"reel",evidence:"Checked in rehearsal",...next});
    }
  };
  return {file,w,plan,input,review,run,posts,path};
}

test("a preview creates no approvals and changes to a destination or approved video invalidate the whole selection", () => {
  const {w,plan,input,review,posts,path} = setup();
  expect(() => plan(input)).toThrow("safety lint");
  review();
  const before = w.store.verify();
  const select = plan(input);
  expect(select).toMatchObject({created:0, simulated:true});
  expect(select.posts).toHaveLength(4);
  expect(select.posts.map(p => p.channel)).toEqual(["youtube","tiktok","instagram","x"]);
  expect(select.posts[1].route).toBe("creator-inbox");
  expect(JSON.stringify(select)).not.toContain(path);
  expect(w.store.verify()).toEqual(before);
  const preview = select.preview;
  expect(() => plan({...input,preview,posts:[...posts,{...posts[3],id:"other"}]})).toThrow();
  expect(() => plan({...input,preview,posts:posts.slice(0,3)})).toThrow("preview");
  expect(() => plan({...input,preview,posts:posts.map((p,i) => i === 3 ? {...p,body:"The promenade is open."} : p)})).toThrow("preview");
  expect(() => plan({...input,preview,posts:[posts[3]]})).toThrow("video");
  writeFileSync(path,Buffer.concat([Buffer.from(socialExamples.youtube.videoBase64,"base64"),Buffer.from([1])]));
  expect(() => plan({...input,preview})).toThrow("differs");
  expect(w.tables(product).actions.list()).toHaveLength(0);
});

test("schedules one cut, reopens pending uploads and reads verified histories without repeating a delivery", async () => {
  const {file,w,plan,input,review,run,path} = setup();
  review();
  const {preview} = plan(input);
  const drafts = plan({...input,preview});
  expect(drafts.created).toBe(4);
  expect(() => plan({...input,preview})).toThrow("already used");
  const selected = drafts.posts.map(({id,fingerprint}) => ({id,fingerprint}));
  const items = drafts.posts.map(({id,fingerprint,channel}) => ({id,fingerprint,intent:"rehearse",...(channel==="x" ? {} : {path})}));
  await expect(runDue(w,product,{items})).rejects.toThrow("reviewed");
  for (const row of selected) run("approve",{...row,reviewer:"Operator"});
  run("advance",{milliseconds:360000});
  const due = await runDue(w,product,{items});
  expect(due.results.map(r => r.status)).toEqual(["Uncertain","Uncertain","Confirmed","Confirmed"]);
  const reopened = new Workspace(file);
  try {
    reopened.run(product,"advance",{milliseconds:3000});
    const before = reopened.store.verify();
    await expect(trackPosts(reopened,product,{items:[selected[1],{...selected[0],fingerprint:"stale"}]})).rejects.toThrow();
    expect(reopened.store.verify()).toEqual(before);
    const first = await trackPosts(reopened,product,{items:selected});
    expect(first.updates.map(r => r.state)).toEqual(["review","review","verified","verified"]);
    for (const {id} of selected.slice(0,2)) await finishUpload(reopened,product,{id});
    reopened.run(product,"advance",{milliseconds:3000});
    const second = await trackPosts(reopened,product,{items:selected});
    expect(second.updates.every(row => row.state === "verified" && row.metrics !== null && "views" in row.metrics && row.metrics.views === 83)).toBe(true);
    const status = S.decodeUnknownSync(S.Struct({videos:S.Array(S.JsonObject)}))(reopened.run(product,"status"));
    for (const channel of ["youtube","instagram","tiktok"]) {
      expect(status.videos).toContainEqual(expect.objectContaining({channel,views:83}));
    }
    expect(reopened.tables(product).actions.list().every(row => row.state.attempts === 1)).toBe(true);
    expect((await runDue(reopened,product,{items})).results.every(row => row.status === "skipped")).toBe(true);
  } finally { reopened.close(); }
}, 60000);

function xVideoSelection() {
  const context = setup();
  const spec = S.decodeUnknownSync(S.Struct({posts:S.Array(S.JsonObject)}))(example("video/release-xvideo"));
  const post = spec.posts.find(row => row.channel === "x");
  if (!post) throw new Error("Expected the X video release example");
  const input = {...context.input,posts:[{...post,dueAt:context.w.now()+300000}]};
  return {...context,input};
}

test("X video selection binds the original and exact approved MP4 across scheduling, restart and tracking", async () => {
  const {file,w,plan,input,review,run,path} = xVideoSelection();
  expect(() => plan(input)).toThrow("safety lint");
  review();
  const {preview,posts} = plan(input);
  expect(posts[0].packet).toMatchObject({channel:"x",original:true,asset:"reel",target:"public"});
  const {id,fingerprint} = posts[0];
  expect(() => plan({...input,preview,posts:[{...input.posts[0],original:false}]})).toThrow();
  expect(() => plan({...input,preview,posts:[{...input.posts[0],body:"Another title"}]})).toThrow("preview");
  expect(plan({...input,preview}).created).toBe(1);
  const items = [{id,fingerprint,path,intent:"rehearse"}];
  await expect(runDue(w,product,{items})).rejects.toThrow("reviewed");
  run("approve",{id,fingerprint,reviewer:"Operator"});
  run("advance",{milliseconds:360000});
  const original = readFileSync(path);
  writeFileSync(path,Buffer.concat([original,Buffer.from([1])]));
  expect((await runDue(w,product,{items})).results[0].status).toBe("blocked");
  expect(w.tables(product).actions.get(id).state.attempts).toBe(0);
  writeFileSync(path,original);
  expect((await runDue(w,product,{items})).results[0].status).toBe("Confirmed");
  const reopened = new Workspace(file);
  try {
    reopened.run(product,"advance",{milliseconds:3000});
    const outcome = await trackPosts(reopened,product,{items:[{id,fingerprint}]});
    expect(outcome.updates).toMatchObject([{channel:"x",state:"verified",metrics:{views:67,likes:8,shares:3,comments:0}}]);
    const status = S.decodeUnknownSync(S.Struct({videos:S.Array(S.JsonObject)}))(reopened.run(product,"status"));
    expect(status.videos).toContainEqual(expect.objectContaining({channel:"x",views:67}));
    expect((await runDue(reopened,product,{items})).results[0].status).toBe("skipped");
    expect(reopened.tables(product).actions.get(id).state.attempts).toBe(1);
  } finally { reopened.close(); }
});

test.each(["ready-later","lost-post","delayed"])("X tracking never creates another post after %s", async scenario => {
  const {w,plan,input,review,run,path} = xVideoSelection();
  review();
  const {preview} = plan(input);
  const [{id,fingerprint}] = plan({...input,preview}).posts;
  run("approve",{id,fingerprint,reviewer:"Operator"});
  run("advance",{milliseconds:360000});
  const service = await startSocialEmulator(0,100000,undefined,"success",scenario);
  try {
    const items = [{id,fingerprint,path,intent:"rehearse"}];
    const release = () => runDue(w,product,{items},{social:service});
    expect((await release()).results[0].status).toBe("Uncertain");
    const pending = w.tables(product).actions.get(id).pendingReceipt;
    expect(pending).toMatch(/^upload:x:/);
    expect(() => run("reconcile",{id,outcome:"confirmed",evidence:pending,reviewer:"Operator"})).toThrow("pending upload");
    const verify = syncSocial(w,product,{id},service);
    if (scenario === "delayed") await expect(verify).resolves.toMatchObject({views:67});
    else await expect(verify).rejects.toThrow(scenario === "ready-later" ? "No post creation attempted" : "Never submit again");
    expect((await release()).results[0].status).toBe("skipped");
    expect(service.snapshot().posts).toHaveLength(scenario === "ready-later" ? 0 : 1);
    expect(service.xVideos()).toHaveLength(1);
    expect(w.tables(product).actions.get(id).state).toMatchObject({
      phase:scenario === "delayed" ? "Confirmed" : "Uncertain",attempts:1,
    });
  } finally { await service.close(); }
});
