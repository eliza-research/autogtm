// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
import { randomUUID } from "node:crypto";
import { request as http, type IncomingMessage } from "node:http";
import { request as https } from "node:https";
import { Schema as S } from "effect";
import { mayRecover, pageReelSample, pageReelWrite } from "../gen/engine.ts";
import { measuredAsset } from "./assets.ts";
import { reading } from "./authority.ts";
import { reserve, settle } from "./dispatch.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { pageReelReview, readPageReel, type PageReelReview } from "./page-reel-input.ts";
import { PageReelConflict, pageReelMetrics, verifyPageReel, type PageReelMetrics } from "./page-reel-proof.ts";
import { pageReelStorage, requirePageReelReceipt, type PageReelProgress as Progress } from "./page-reel-store.ts";
import { startPageReelsEmulator, type PageReelsScenario } from "./page-reels-emulator.ts";
import { id, label, type Action, type Tables } from "./records.ts";
import { SocialFlight, SocialWriteStopped } from "./social-flight.ts";
import { numberId, rehearsal } from "./social-network.ts";

const selection = S.Struct({id,fingerprint:id});
const release = S.Struct({
  ...selection.fields, path:label, intent:S.Literals(["rehearse","publish"]), reading:S.optionalKey(reading),
});
type Snapshot = ReturnType<Tables["simulation"]["find"]>;
export type PageReelTransport = {origin:string} | {scenario:PageReelsScenario};
export type PageReelResult = {
  action:Action; state:"confirmed"|"uncertain"; text:string; metrics:PageReelMetrics;
};

export function pageReelEvidence(w:Workspace, productId:string, key:string) {
  const row = w.tables(productId).actions.get(parse(id,key));
  const {attempts,latest} = pageReelStorage(w.store,productId);
  const attempt = attempts.get(key);
  requireThat(!row.erased && row.fingerprint === attempt.fingerprint,"Page Reel approval changed");
  return {attempt,latest:latest.find(key)};
}

function pending(review:PageReelReview, submittedAt:number, size:number, phase:Progress["phase"], videoId?:string):Progress {
  const prefix = "upload:page-reel:"+phase+":"+(videoId ?? "0")+":";
  const pendingReceipt = prefix+fingerprint([prefix,review,submittedAt,size]);
  return {fingerprint:review.fingerprint,submittedAt,size,phase,pendingReceipt,...(videoId ? {videoId} : {})};
}

const graph = "https://graph.facebook.com";
const upload = "https://rupload.facebook.com";
const version = "/v27.0/";
const reels = "me/video_reels";
const page = S.Struct({id:numberId,category:S.NonEmptyString.check(S.isTrimmed(),S.isMaxLength(256))});
const started = S.Struct({video_id:numberId,upload_url:S.optionalKey(S.String)});
const accepted = S.Struct({success:S.Literal(true)});
const tokenSchema = S.NonEmptyString.check(S.isMaxLength(8192),S.isPattern(/^[A-Za-z0-9._~+/-]+=*$/));
const enabled = () => process.env.AUTOGTM_SOCIAL_FACEBOOK_REELS === "publish";

function credentials(simulated:boolean) {
  if (simulated) return "rehearsal-page-reels";
  const token = process.env.AUTOGTM_SOCIAL_FACEBOOK_TOKEN;
  requireThat(S.is(tokenSchema)(token) && token !== "rehearsal-page-reels","Configure the selected Facebook Page access token");
  return token;
}

function uniqueFields(raw:string) {
  const scopes:Set<string>[] = [];
  for (const [part] of raw.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/g)) {
    if (part === "{") scopes.push(new Set());
    if (part === "}") scopes.pop();
    if (!part.endsWith(":")) continue;
    const key = parse(S.String,JSON.parse(part.slice(0,-1)));
    const keys = scopes.at(-1);
    requireThat(keys && !keys.has(key),"Ambiguous provider response");
    keys.add(key);
  }
}

async function response<T>(res:IncomingMessage, schema:S.Decoder<T>) {
  if (res.statusCode !== 200 || res.headersDistinct["content-type"]?.length !== 1 ||
    !/^application\/json(?:\s*;|$)/i.test(res.headers["content-type"] ?? "") ||
    Number(res.headers["content-length"]) > 262144) {
    res.destroy();
    throw new Error("Page Reels request not acknowledged");
  }
  const chunks:Buffer[] = [];
  let size = 0;
  for await (const chunk of res) {
    requireThat(Buffer.isBuffer(chunk) && (size += chunk.length) <= 262144,"Invalid Page Reels response size");
    chunks.push(chunk);
  }
  requireThat(res.complete,"Truncated Page Reels response");
  const raw = new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks));
  const value:unknown = JSON.parse(raw, (_key:string, field:unknown, context?:{source?:string}) => {
    if (typeof field === "number") {
      requireThat(Number.isSafeInteger(field) && /^(?:0|[1-9]\d*)$/.test(context?.source ?? ""),
        "Expected an exact nonnegative provider count");
    }
    return field;
  });
  uniqueFields(raw);
  return parse(schema,value);
}

function connection(token:string, local?:string) {
  const signal = AbortSignal.timeout(local ? 5000 : 30000);
  let instance:string|undefined;
  const address = (videoId:string) => (local ?? upload)+"/video-upload"+version+parse(numberId,videoId);
  async function request<T>(schema:S.Decoder<T>, path:string, write?:{flight:SocialFlight; body:string|Buffer}) {
    const binary = Buffer.isBuffer(write?.body);
    const health = path === "/health";
    const url = binary ? address(path) : (local ?? graph)+(health ? path : version+path);
    const headers:Record<string,string> = {accept:"application/json"};
    if (!health) headers.authorization = (binary ? "OAuth " : "Bearer ")+token;
    if (write) {
      headers["content-type"] = binary ? "application/octet-stream" : "application/x-www-form-urlencoded";
      headers["content-length"] = String(Buffer.byteLength(write.body));
      if (binary) {
        headers.offset = "0";
        headers.file_size = headers["content-length"];
      }
    }
    const send = () => new Promise<IncomingMessage>((resolve,reject) => {
      const options = {method:write ? "POST" : "GET",headers,agent:false,signal,rejectUnauthorized:true};
      const req = local ? http(url,options,resolve) : https(url,options,resolve);
      req.once("error",reject);
      req.end(write?.body);
    });
    const res = await (write ? SocialFlight.write(local,write.flight,send) : send());
    if (local) {
      const value = res.headers["x-autogtm-instance"];
      if (typeof value !== "string" || !/^[a-f0-9]{32}$/.test(value) || (instance && value !== instance)) {
        res.destroy();
        throw new PageReelConflict("Rehearsal instance changed");
      }
      instance = value;
    }
    return response(res,schema);
  }
  async function owner(expected:string) {
    const current = await request(page,"me?fields=id,category");
    if (current.id !== expected) throw new PageReelConflict("Page differs from the approved account");
  }
  async function identify() {
    requireThat(local,"Expected a rehearsal service");
    await request(S.Struct({service:S.Literal("page-reels")}),"/health");
    return fingerprint([local,instance]);
  }
  return {address,request,owner,identify};
}

async function service(w:Workspace, productId:string, key:string, local:PageReelTransport|undefined, saved?:Snapshot) {
  const token = credentials(w.simulated);
  const configured = process.env.PAGE_REELS_BASE_URL;
  if (!w.simulated) {
    requireThat(!local && configured === undefined && !saved,"A live Page Reel cannot use a rehearsal service");
    return {client:connection(token),origin:undefined,save:()=>{},close:async()=>{}};
  }
  const seed = saved?.state;
  const privateRun = local && "scenario" in local;
  requireThat(!saved || (!privateRun && (!seed || !local)),"Use the original Page Reels rehearsal");
  const managed = seed || privateRun ? undefined : (local && "origin" in local ? local.origin : configured);
  requireThat(!saved || !!seed || (saved.originHash && managed),"Missing original rehearsal");
  const own = managed === undefined ? await startPageReelsEmulator(0,
    100000+w.store.firstEvent(productId,"action",key)*16,seed,privateRun ? local.scenario : "success") : undefined;
  try {
    const origin = rehearsal(own ?? {origin:managed ?? ""});
    requireThat(origin,"Missing loopback address");
    const client = connection(token,origin);
    const originHash = await client.identify();
    requireThat(own || !saved || saved.originHash === originHash,"Rehearsal service changed");
    const table = w.tables(productId).simulation;
    let prior = saved;
    const save = (at:number) => {
      requireThat(fingerprint(table.find(key) ?? null) === fingerprint(prior ?? null),"Page Reel rehearsal changed");
      const data = own ? {state:parse(S.Json,own.snapshot())} : {originHash};
      prior = table.put(key,{at,...data},at,"Page Reel rehearsal");
    };
    return {client,origin,save,close:async()=>{ await own?.close(); }};
  } catch {
    await own?.close();
    throw new Error("Use the original Page Reels loopback service");
  }
}

type Service = Awaited<ReturnType<typeof service>>;
const manual = "Check this Reel in the reviewed Page account. Keep the original attempt and do not resubmit.";
const waiting = "Publication evidence is incomplete. Use read-only Page Reel tracking. Do not resubmit.";

function record(w:Workspace, productId:string, row:Action, original:Progress, remote:Service,
  checked:{point:Progress; plays:number|null}, token?:string):PageReelResult {
  const {point,plays} = checked;
  const key = row.packet.id;
  const tables = w.tables(productId);
  const storage = pageReelStorage(w.store,productId);
  const {attempts,latest,samples} = storage;
  return w.store.transaction(() => {
    const at = w.now();
    const current = tables.actions.get(key);
    requireThat(fingerprint(current) === fingerprint(row) && fingerprint(attempts.get(key)) === fingerprint(original),
      "Page Reel changed during verification");
    if (!token) {
      const account = tables.accounts.get(current.packet.accountId);
      requireThat(mayRecover(account.productId === productId,!account.suspended && !account.takeover,true),
        "Page account changed during verification");
    }
    remote.save(at);
    const known = current.state.phase === "Confirmed";
    if (plays === null) {
      attempts.put(key,point,at,"Page Reel evidence");
      if (known) return {action:current,state:"confirmed",text:"Prior confirmation retained. Fresh Reel plays unavailable.",
        metrics:pageReelMetrics(null)};
      const message = point.hold || point.phase !== "acknowledged" ? manual : waiting;
      if (current.state.phase === "Reserved") {
        const pending = settle(tables,{id:key,outcome:"uncertain",evidence:point.pendingReceipt,reviewer:"Page Reel verification"},at,token);
        tables.actions.put(key,{...pending,pendingReceipt:point.pendingReceipt,result:message},at,"pending Page Reel");
      }
      return {action:tables.actions.get(key),state:"uncertain",text:message,metrics:pageReelMetrics(null)};
    }
    requireThat(point.videoId && point.phase === "acknowledged" && !point.hold && point.createdAt,"Unverified Reel");
    const receipt = "page-reel:"+point.videoId;
    attempts.put(key,{...point,verifiedReceipt:receipt},at,"verified Page Reel evidence");
    requirePageReelReceipt(storage,current,receipt);
    let published = known ? current : settle(tables,{id:key,outcome:"confirmed",evidence:receipt,reviewer:"Page Reel verification"},at,token);
    requireThat(published.receipt === receipt,"Page Reel receipt changed");
    if (published.pendingReceipt) {
      const resolved = {...published};
      delete resolved.pendingReceipt;
      published = tables.actions.put(key,resolved,at,"resolved Page Reel");
    }
    const prior = latest.find(key);
    if (pageReelSample(published.state.phase === "Confirmed",prior?.observed ?? 0,at,plays)) {
      const sample = {receipt,fingerprint:point.fingerprint,observed:at,plays};
      measuredAsset(tables,published.packet,at);
      samples.put(fingerprint([key,at]),sample,at,"Facebook lifetime Reel plays");
      latest.put(key,sample,at,"latest Facebook lifetime Reel plays");
    }
    return {action:published,state:"confirmed",text:"Verified the published Page Reel.",metrics:pageReelMetrics(plays)};
  });
}

async function audit(remote:Service, review:PageReelReview, attempt:Progress) {
  const {client,origin} = remote;
  let point = attempt;
  let plays:number|null = null;
  if (!point.hold && point.videoId && (point.phase === "acknowledged" || point.phase === "finishing")) {
    try {
      await client.owner(review.pageId);
      plays = await verifyPageReel(client.request,review,point.videoId,point.submittedAt,point.size,!!origin,
        point.phase === "acknowledged",createdAt => {
          if (point.createdAt && point.createdAt !== createdAt) throw new PageReelConflict("Publication timestamp changed");
          point = {...point,createdAt};
        });
    } catch (error) {
      if (error instanceof PageReelConflict) point = {...point,hold:true};
    }
  }
  return {point,plays};
}

// spec/engine/index.md, "Story: Review one exact action before release"
export async function publishPageReel(w:Workspace, productId:string, input:unknown, local?:PageReelTransport):Promise<PageReelResult> {
  const args = parse(release,input);
  const key = args.id;
  const tables = w.tables(productId);
  const before = tables.actions.get(key);
  requireThat(w.simulated === (args.intent === "rehearse") && (w.simulated || enabled()),
    "Select rehearsal or explicitly enable live Page Reel publishing");
  requireThat(before.state.phase === "Approved" && before.reviewedBy && before.fingerprint === args.fingerprint,
    "Select one approved Page Reel. Do not resubmit.");
  const review = pageReelReview(tables,productId,before,w.simulated);
  const bytes = readPageReel(args.path,review,w.simulated);
  const remote = await service(w,productId,key,local);
  try {
    const {client,origin} = remote;
    const token = randomUUID();
    const flight = new SocialFlight(w,productId,args,token);
    SocialFlight.require(origin,flight);
    const {attempts} = pageReelStorage(w.store,productId);
    const submittedAt = Date.now();
    let point = pending(review,submittedAt,bytes.length,"reserved");
    const claimed = w.store.transaction(() => {
      const at = w.now();
      requireThat(!attempts.find(key),"Page Reel already attempted");
      const row = reserve(tables,productId,key,at,args.fingerprint,{token,reading:args.reading});
      attempts.put(key,point,at,"Page Reel reserved");
      remote.save(at);
      return row;
    });
    function save(phase:Progress["phase"], videoId = point.videoId) {
      point = w.store.transaction(() => {
        const at = w.now();
        requireThat(fingerprint(tables.actions.get(key)) === fingerprint(claimed) &&
          fingerprint(attempts.get(key)) === fingerprint(point),"Page Reel reservation changed");
        const next = pending(review,submittedAt,bytes.length,phase,videoId);
        remote.save(at);
        return attempts.put(key,next,at,"Page Reel "+phase);
      });
    }
    async function write<T>(schema:S.Decoder<T>, phase:"starting"|"uploading"|"finishing", path:string, body:string|Buffer) {
      await client.owner(review.pageId);
      const current = tables.actions.get(key);
      requireThat(pageReelWrite(point.phase,phase,!!origin || enabled(),!!current.reviewedBy,
        current.fingerprint === review.fingerprint && current.state.phase === "Reserved" && current.state.attempts === 1),
      "Page Reel write stopped");
      save(phase);
      return client.request(schema,path,{flight,body});
    }
    try {
      const start = await write(started,"starting",reels,"upload_phase=start");
      requireThat(start.video_id !== review.pageId,"Invalid Page Reel identity");
      save("started",start.video_id);
      requireThat(start.upload_url === client.address(start.video_id),"Unexpected upload destination");
      await write(accepted,"uploading",start.video_id,bytes);
      save("uploaded");
      const form = new URLSearchParams({
        video_id:start.video_id,upload_phase:"finish",video_state:"PUBLISHED",description:review.caption,
      });
      await write(accepted,"finishing",reels,form.toString());
      save("acknowledged");
    } catch (error) {
      const hold = error instanceof SocialWriteStopped || error instanceof PageReelConflict;
      return record(w,productId,claimed,point,remote,{point:hold ? {...point,hold:true} : point,plays:null},token);
    }
    const checked = await audit(remote,review,point);
    return record(w,productId,claimed,point,remote,checked,token);
  } finally { await remote.close(); }
}

// spec/engine/index.md, "Story: Produce and track marketing videos"
export async function pageReelPublication(w:Workspace, productId:string, input:unknown, local?:PageReelTransport):Promise<PageReelResult> {
  const args = parse(selection,input);
  const tables = w.tables(productId);
  const row = tables.actions.get(args.id);
  const account = tables.accounts.get(row.packet.accountId);
  const review = pageReelReview(tables,productId,row,w.simulated);
  const {attempt} = pageReelEvidence(w,productId,args.id);
  const phase = row.state.phase;
  const saved = tables.simulation.find(args.id);
  const expected = pending(review,attempt.submittedAt,attempt.size,attempt.phase,attempt.videoId);
  requireThat(args.fingerprint === review.fingerprint && row.reviewedBy && row.state.attempts === 1 &&
    mayRecover(account.productId === productId,!account.suspended && !account.takeover,true) &&
    attempt.pendingReceipt === expected.pendingReceipt && w.simulated === !!saved &&
    ((phase === "Reserved" && row.flight && row.flight.until <= w.now()) ||
      (phase === "Uncertain" && row.pendingReceipt === expected.pendingReceipt) ||
      (phase === "Confirmed" && attempt.phase === "acknowledged" && attempt.verifiedReceipt === row.receipt &&
        row.receipt === "page-reel:"+attempt.videoId)),
  "Select the exact pending or verified Page Reel after the flight ends");
  const remote = await service(w,productId,args.id,local,saved);
  try {
    const checked = await audit(remote,review,attempt);
    return record(w,productId,row,attempt,remote,checked);
  } finally { await remote.close(); }
}
