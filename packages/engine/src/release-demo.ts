// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
// spec/engine/index.md, "Story: Produce and track marketing videos"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Schema as S } from "effect";
import { registerAsset } from "./assets.ts";
import { mixVideo } from "./audio.ts";
import { creativeReport } from "./creative-report.ts";
import { finishUpload } from "./delivery.ts";
import { dashboard } from "./demo.ts";
import { editVideo, makeVideo, renderVideo } from "./effectcraft.ts";
import { Workspace } from "./engine.ts";
import { parse, requireThat } from "./ledger.ts";
import { releasePlan, trackPosts } from "./release-plan.ts";
import { runDue } from "./schedule.ts";
import { socialExamples } from "./social.ts";

function fixture(path:string) {
  const input:unknown = JSON.parse(readFileSync(new URL("../../../examples/"+path+".json",import.meta.url),"utf8"));
  return parse(S.JsonObject,input);
}

async function renderRelease(cut: ReturnType<typeof editVideo>, dir: string) {
  const scratch = mkdtempSync("autogtm-render-");
  try {
    const silent = join(scratch,"silent.mp4");
    const movie = await renderVideo(cut,silent);
    const mixed = await mixVideo({...fixture("video/mix"),video:silent},join(dir,"release.mp4"));
    return {renderer:movie.renderer,mixed};
  } finally { rmSync(scratch,{force:true,recursive:true}); }
}

export async function releaseDemo(folder:string) {
  requireThat(!process.env.SOCIAL_BASE_URL && !process.env.PAGE_REELS_BASE_URL, "Use a private simulation for creator approval and restart");
  mkdirSync(folder,{recursive:true,mode:0o700});
  const dir = mkdtempSync(join(resolve(folder),"video-"));
  const db = join(dir,"simulation.sqlite");
  const product = "field-notes";
  const project = join(dir,"morning.ecproj");
  const original = makeVideo(fixture("video/launch"));
  const cut = editVideo({project:original,changes:{title:"Before the city opens"}});
  writeFileSync(project,JSON.stringify(cut),{flag:"wx",mode:0o600});
  const {renderer,mixed} = await renderRelease(cut,dir);
  const w = new Workspace(db);
  const selected: Array<{id:string;fingerprint:string}> = [];
  try {
    const source = fixture("launch/product");
    const { brief } = S.decodeUnknownSync(S.Struct({brief:S.JsonObject}))(source);
    const channels = S.decodeUnknownSync(S.Array(S.String))(brief.channels);
    w.create({...source, brief:{...brief, channels:[...channels, "facebook"]}});
    const run = (command:string,value:unknown) => w.run(product,command,value);
    const asset = registerAsset(w,product,{id:"reel",path:mixed.output,description:"Market walk and instrumental score"});
    for (const stage of [{stage:"VideoScript"},{stage:"VideoVoiceRender",safetyLintPass:true},{stage:"VideoQa",qaApproved:true}]) {
      run("asset-review",{id:asset.id,evidence:"Fictional rehearsal only",...stage});
    }
    for (const channel of ["x","instagram","youtube","tiktok","facebook"] as const) {
      run("account",{id:channel,channel,sender:"studio-"+channel,providerId:socialExamples[channel].accountId,
        dailyCap:4,warmupDay:4,risk:0,suspended:false,linkFree:true});
    }
    const sample = fixture("video/release-all");
    const { posts } = S.decodeUnknownSync(S.Struct({posts:S.Array(S.JsonObject)}))(sample);
    const dueAt = w.now()+120000;
    const plan = {...sample,path:mixed.output,posts:posts.map(row => ({...row,dueAt,
      ...(typeof row.videoUrl === "string" ? {videoUrl:row.videoUrl.replace("REPLACE_WITH_APPROVED_SHA256",asset.digest)} : {})}))};
    const {preview} = releasePlan(w,product,plan);
    const drafted = releasePlan(w,product,{...plan,preview});
    for (const {id,fingerprint} of drafted.posts) {
      selected.push({id,fingerprint});
      run("approve",{id,fingerprint,reviewer:"Rehearsal only"});
    }
    run("advance",{milliseconds:180000});
    const items = drafted.posts.map(({id,fingerprint,packet}) =>
      ({id,fingerprint,intent:"rehearse",...(packet.asset ? {path:mixed.output} : {})}));
    const released = await runDue(w,product,{items});
    requireThat(released.results.every(row => ["Confirmed","Uncertain"].includes(row.status)), "Inspect simulated releases");
  } finally { w.close(); }
  const next = new Workspace(db);
  try {
    const tables = next.tables(product);
    for (const {id} of selected) {
      const row = tables.actions.get(id);
      if (row.pendingReceipt && ["youtube","tiktok"].includes(row.packet.channel)) await finishUpload(next,product,{id});
    }
    next.run(product,"advance",{milliseconds:3600000});
    const history = await trackPosts(next,product,{items:selected});
    requireThat(history.updates.length === 5 && history.updates.every(row => row.state === "verified") &&
      tables.actions.list().every(row => row.state.phase === "Confirmed" && row.state.attempts === 1), "Inspect simulated receipts");
    const report = join(dir,"report.json");
    const analysis = creativeReport(tables,next.now(),{});
    writeFileSync(report,JSON.stringify({simulated:true,history,analysis},null,2),{flag:"wx",mode:0o600});
    return { product,db,project,renderer,mixed,report,ledger:next.store.verify(),
      history,...dashboard(next,product,join(dir,"dashboard.html")) };
  } finally { next.close(); }
}
