import { isPageReel } from "./page-reel-store.ts";
import { pageReelPublication, publishPageReel, type PageReelTransport } from "./page-reels.ts";
import { randomUUID } from "node:crypto";
import { checkAsset, media } from "./assets.ts";
import { active, reading } from "./authority.ts";
import { createInterface } from "node:readline/promises";
import { releasePublication, socialService, startOrganic, validatePublication } from "./organic.ts";
import { Schema as S } from "effect";
import { memberRelease, rehearse } from "../gen/engine.ts";
import { handoff, openRehearsal, type BrowserOutcome } from "./browser.ts";
import { readSocial, socialLookup } from "./social-recovery.ts";
import { reserve, settle } from "./dispatch.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { id, label, type Action, type Tables } from "./records.ts";
import { verifyPublicMedia } from "./research.ts";
import { creatorWrite, SocialFlight } from "./social-flight.ts";
import { rehearsalIdentity } from "./social-network.ts";
import { startSocialEmulator, type SocialOutcome } from "./social.ts";

type Browser = Awaited<ReturnType<typeof openRehearsal>>;
type Social = { origin:string };
export type Services = { browser?: Browser; social?: Social; pageReels?:PageReelTransport };

export function submission(row: Action, accountId: string | undefined, path?: string) {
  const p = row.packet;
  requireThat(accountId && p.kind === "post" && p.provider, "No linked provider account");
  const base = { channel: p.channel, accountId };
  if (p.channel === "youtube" || p.channel === "tiktok" || (p.channel === "x" && p.asset)) {
    requireThat(path && p.assetHash, "Provide the reviewed video file");
    const { bytes, digest, format } = media(path);
    requireThat(format === "video/mp4" && digest === p.assetHash, "Video differs from approved file");
    requireThat(bytes.length <= 16 * 1024 * 1024, "Provider uploads are limited to 16 MiB");
    const videoBase64 = bytes.toString("base64");
    if (p.channel === "x") return { ...base, videoBase64, original:p.original, assetHash:p.assetHash, text:p.body };
    return p.channel === "tiktok" ? { ...base, videoBase64 } : { ...base, videoBase64,
      title: p.subject, text:p.body, madeForKids:p.madeForKids, containsSyntheticMedia:p.synthetic, privacyStatus:p.privacy };
  }
  if (p.channel === "pinterest") {
    requireThat(path && p.assetHash,"Provide the approved Pin image");
    const {bytes,digest,format} = media(path);
    requireThat(["image/jpeg","image/png"].includes(format) && digest === p.assetHash && bytes.length <= 8 * 1024 * 1024,
      "Image differs from the approved Pin or exceeds 8 MiB");
    return { ...base, boardId:p.target, title:p.subject, altText:p.altText, text:p.body, link:p.link,
      original:p.original,assetHash:p.assetHash,imageBase64:bytes.toString("base64") };
  }
  if (p.channel === "instagram") {
    if (p.videoUrl) {
      requireThat(path && p.assetHash,"Provide the reviewed Reel file");
      const { bytes, digest, format } = media(path);
      requireThat(format === "video/mp4" && digest === p.assetHash && bytes.length <= 16 * 1024 * 1024,
        "Reel differs from approved file or exceeds 16 MiB");
      return { ...base,text:p.body,videoUrl:p.videoUrl,videoBase64:bytes.toString("base64") };
    }
    requireThat(path && p.assetHash && p.imageUrl, "Provide the reviewed JPEG and its public URL");
    const { bytes, digest, format } = media(path);
    requireThat(format === "image/jpeg" && digest === p.assetHash && bytes.length <= 8 * 1024 * 1024, "JPEG differs from approved file or exceeds 8 MiB");
    return { ...base, text:p.body, imageUrl:p.imageUrl };
  }
  requireThat(!path && !p.assetHash, "Use a supported provider media route");
  return { ...base, text:p.body };
}

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
export async function syncSocial(workspace: Workspace, productId: string, value: unknown, local?: Social) {
  const { id:key } = parse(socialLookup,value);
  const tables = workspace.tables(productId);
  const selected = tables.actions.get(key);
  const {channel} = selected.packet;
  if (isPageReel(selected.packet)) {
    parse(S.Struct({id}),value);
    const result = await pageReelPublication(workspace,productId,{id:key,fingerprint:selected.fingerprint},local);
    requireThat(result.state === "confirmed" && result.metrics.available,result.text);
    return result.metrics;
  }
  requireThat(workspace.simulated || channel !== "linkedin", "Review live member analytics on LinkedIn");
  const saved = tables.simulation.find(key);
  const origin = socialService(channel);
  const linked = local ?? (origin && workspace.simulated && !saved?.state ? {origin} : undefined);
  if (saved?.state) {
    requireThat(workspace.simulated && !local,"Keep the original private rehearsal");
    const service = await startOrganic(channel,100000,saved.state);
    try { return await readSocial(workspace,productId,value,service); }
    finally { await service.close(); }
  }
  if (workspace.simulated) requireThat(linked && saved?.originHash && fingerprint(await rehearsalIdentity(linked)) === saved.originHash,
    "Use the original rehearsal service");
  return readSocial(workspace,productId,value,linked,saved?.originHash);
}

// spec/engine/index.md, "Story: Rehearse channel actions in the browser"
export async function finishUpload(workspace:Workspace,productId:string,value:unknown) {
  requireThat(workspace.simulated, "Creator rehearsal is unavailable in live mode");
  const { id:key,reading:telemetry } = parse(S.Struct({id,reading:S.optionalKey(reading)}),value);
  const tables = workspace.tables(productId);
  const row = tables.actions.get(key);
  const channel = row.packet.channel;
  const saved = tables.simulation.get(key);
  requireThat(row.state.phase === "Uncertain" && row.pendingReceipt && saved.state &&
    (channel === "youtube" || channel === "tiktok"),"Select a pending local upload");
  requireThat(row.packet.privacy !== "private", "A private upload cannot be published in rehearsal");
  const service = await startSocialEmulator(0,100000,saved.state);
  try {
    const response = await creatorWrite(workspace,productId,row,saved,() => fetch(service.origin + "/_rehearsal/publish",{ method:"POST",redirect:"error",
      headers:{"content-type":"application/json",authorization:"Bearer rehearsal-"+channel},
      body:JSON.stringify({receipt:row.pendingReceipt}),signal:AbortSignal.timeout(10000) }),telemetry);
    await response.body?.cancel();
    requireThat(response.ok,"Local creator publication was refused");
    workspace.store.transaction(() => {
      const current = tables.actions.get(key);
      const at = workspace.now();
      requireThat(current.state.phase === "Uncertain" && current.pendingReceipt === row.pendingReceipt &&
        fingerprint(saved) === fingerprint(tables.simulation.get(key)), "Another worker reconciled this receipt");
      tables.simulation.put(key,{at,state:parse(S.Json,service.snapshot())},at,"creator rehearsal completed");
    });
    return await readSocial(workspace,productId,{id:key},service);
  } finally { await service.close(); }
}

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
function finish(workspace: Workspace, tables: Tables, actionId: string, result: BrowserOutcome | SocialOutcome, token:string, originHash?:string, state?:unknown) {
  return workspace.store.transaction(() => {
    const at = workspace.now();
    if (state || originHash) {
      requireThat(workspace.simulated, "Cannot store a rehearsal in live mode");
      tables.simulation.put(actionId,{at,...(state ? { state:parse(S.Json,state) } : { originHash })},at,"provider rehearsal");
    }
    const confirmed = result.state === "confirmed" && result.receipt;
    const receipt = result.receipt ?? tables.actions.get(actionId).pendingReceipt;
    const pending = !!receipt && !confirmed;
    const outcome = confirmed ? "confirmed" : pending ? "uncertain" : result.state === "takeover" ? "takeover" :
      result.state === "rejected" ? "cancelled" : "uncertain";
    const next = settle(tables, { id: actionId, outcome, evidence: receipt ?? result.text }, at, token);
    return tables.actions.put(actionId, { ...next, ...(pending && receipt ? {pendingReceipt:receipt} : {}), result: pending ? receipt + " " + result.text : result.text,
      ...("metrics" in result && result.metrics ? { metrics: result.metrics } : {}) }, at, "provider outcome");
  });
}

// spec/engine/index.md, "Story: Rehearse channel actions in the browser"
// spec/engine/index.md, "Story: Review one exact action before release"
// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
export async function deliver(workspace: Workspace, productId: string, input: unknown, services: Services = {}) {
  return issue(workspace, productId, input, services, false);
}

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
export async function shareMemberPost(workspace:Workspace,productId:string,input:unknown) {
  requireThat(!workspace.simulated && process.stdin.isTTY && process.stderr.isTTY, "Sign in and share directly at a terminal");
  const selection = parse(S.Struct({id,fingerprint:id,reading:S.optionalKey(reading)}),input);
  const tables = workspace.tables(productId);
  const action = tables.actions.get(selection.id);
  const { packet } = action;
  const account = tables.accounts.get(packet.accountId);
  requireThat(packet.provider && packet.channel === "linkedin" && packet.kind === "post" && packet.target === "public" &&
    !packet.dueAt && account.providerId && action.state.phase === "Approved" && active(tables,productId) &&
    action.fingerprint === selection.fingerprint && fingerprint(packet) === selection.fingerprint, "Select a current, reviewed member post");
  validatePublication(packet.channel,submission(action,account.providerId),false);
  const code = "Share " + randomUUID().slice(0,8);
  const ui = createInterface({input:process.stdin,output:process.stderr,terminal:true,historySize:0});
  try {
    const preview = JSON.stringify({ author:account.providerId, visibility:"PUBLIC", text:packet.body, fingerprint:selection.fingerprint },null,2);
    const answer = await ui.question(preview + "\nOnly the author may share this text now on LinkedIn. Type " + code +
      " to share or press Enter to cancel. ",{signal:AbortSignal.timeout(90000)});
    requireThat(answer === code,"Member did not confirm this post");
  } finally { ui.close(); }
  return issue(workspace,productId,{...selection,intent:"publish"},{},true);
}

// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
async function issue(workspace: Workspace, productId: string, input: unknown, services: Services, member:boolean) {
  const args = parse(S.Struct({ id, fingerprint:id, intent:S.Literals(["rehearse","handoff","publish"]), path:S.optionalKey(label), reading:S.optionalKey(reading) }), input);
  const tables = workspace.tables(productId);
  const action = tables.actions.get(args.id);
  const { packet } = action;
  requireThat(!packet.tracking, "Use mail-draft to render the approved tracked email");
  requireThat(!packet.community, "Community replies have a dedicated release path");
  const provider = !!packet.provider;
  const memberPost = provider && packet.channel === "linkedin";
  requireThat(!memberPost || memberRelease(workspace.simulated,true,!!packet.dueAt,member,action.fingerprint === args.fingerprint),
    "Only the author can share this post using member-share");
  requireThat(workspace.simulated === (args.intent === "rehearse") &&
    (workspace.simulated || ((args.intent === "publish") === provider)), "Delivery intent does not match workspace or provider");
  if (workspace.simulated) requireThat(rehearse(true, true, packet.channel === "craigslist", packet.kind !== "research"), "Cannot rehearse this action");
  else requireThat(!services.browser && !services.social && !services.pageReels, "Live workspace cannot import a rehearsal");
  if (isPageReel(packet)) {
    requireThat(!services.social && !services.browser, "Use the Page Reel transport for this post");
    const page = await publishPageReel(workspace,productId,input,services.pageReels);
    const replies:unknown[] = [];
    return {action:page.action,replies,stats:undefined,pageReel:page.metrics,guidance:page.text};
  }
  requireThat(!services.pageReels, "Page Reel transport requires an approved Facebook video");
  const request = provider ? submission(action, tables.accounts.get(packet.accountId).providerId, args.path) : undefined;
  if (request) validatePublication(packet.channel, request, workspace.simulated);
  if (!workspace.simulated && provider && packet.channel === "instagram") {
    const url = packet.videoUrl ?? packet.imageUrl;
    requireThat(action.state.phase === "Approved" && active(tables,productId) && action.fingerprint === args.fingerprint
      && url && packet.assetHash, "Confirm the exact Instagram post before fetching media");
    checkAsset(tables,packet);
    await verifyPublicMedia(url,packet.assetHash,packet.videoUrl ? "video/mp4" : "image/jpeg");
  }
  const base = process.env.MARKETING_BASE_URL;
  const ownBrowser = workspace.simulated && !provider && !services.browser ? await openRehearsal(base ? {origin:base, namespace:productId} : {}) : undefined;
  const origin = socialService(packet.channel);
  const managed = workspace.simulated && provider && origin ? {origin} : undefined;
  const ownSocial = workspace.simulated && provider && !services.social && !managed ? await startOrganic(packet.channel, 100000 + workspace.store.firstEvent(productId,"action",args.id) * 16) : undefined;
  const browser = services.browser ?? ownBrowser;
  const local = services.social ?? managed ?? ownSocial;
  try {
    requireThat(provider ? !!local === workspace.simulated : args.intent === "handoff" || browser, "Missing isolated service");
    const originHash = provider && local && !ownSocial ? fingerprint(await rehearsalIdentity(local)) : undefined;
    const token = randomUUID();
    const claimed = workspace.store.transaction(() => {
      const at = workspace.now();
      const row = reserve(tables, productId, args.id, at, args.fingerprint,
        { reading:args.reading, ...(args.intent !== "handoff" ? {token} : {}) });
      return provider && local ? tables.actions.put(args.id, { ...row, providerSubmittedAt:Date.now() }, at, "rehearsal submission clock") : row;
    });
    if (args.intent === "handoff") return { action: claimed, handoff: handoff(packet), replies: [] };
    let outcome: BrowserOutcome | SocialOutcome;
    try {
      if (provider) {
        const flight = new SocialFlight(workspace,productId,args,token,{originHash,snapshot:ownSocial?.snapshot});
        outcome = flight.outcome(await releasePublication(packet.channel,request,local,member,flight));
        if (originHash) requireThat(local && fingerprint(await rehearsalIdentity(local)) === originHash, "Rehearsal service changed");
        if (memberPost && !workspace.simulated && outcome.receipt) {
          process.stderr.write("Check this publication on LinkedIn before leaving this session. " + outcome.receipt + "\n");
          outcome = {...outcome, receipt:"local-" + fingerprint(outcome.receipt)};
        }
      } else {
        requireThat(browser && workspace.simulated, "Missing rehearsal browser");
        outcome = await browser.run(packet);
      }
    } catch {
      outcome = { state:"uncertain", text:"Interrupted before receipt. Inspect provider history." };
    }
    const done = finish(workspace,tables,args.id,outcome,token,originHash,ownSocial?.snapshot());
    const replies: unknown[] = [];
    if (done.state.phase === "Confirmed" && packet.contactId && browser && !provider) {
      const inbox = await browser.inbox(productId, packet.accountId);
      for (const row of inbox.filter(row => row.actionId === args.id)) replies.push(workspace.run(productId, "reply", row));
    }
    const stats = ownSocial && done.state.phase === "Confirmed"
      ? await readSocial(workspace, productId, { id: args.id }, ownSocial).catch(() => null) : undefined;
    return { action: done, replies, stats, ...("artifact" in outcome && outcome.artifact ? { artifact: outcome.artifact } : {}) };
  } finally {
    await ownBrowser?.close();
    await ownSocial?.close();
  }
}
